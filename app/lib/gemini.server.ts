import { createHash } from "node:crypto";
import prisma from "../db.server";
import { SUPPORT_KNOWLEDGE, SUPPORT_SYSTEM_INSTRUCTION } from "./support-knowledge";

// Gemini-backed support replies.
//
// Two paths exist. The default one sends the system instruction and the
// knowledge document inline with every request. The other uploads the
// knowledge once via explicit context caching and has later turns reference
// the returned cache id instead of resending it.
//
// Caching is OFF by default (GEMINI_CACHE_ENABLED) because it requires a
// billed Google Cloud project. On a free-tier key every create attempt fails
// with 429 TotalCachedContentStorageTokensPerModelFreeTier ... limit=0, and
// since a reply asks for a cache first, that cost one wasted round trip and
// one alarming log line per message.
//
// Replies are identical on both paths — only token cost differs — so leaving
// caching off changes nothing a merchant can see.
//
// Before switching it on, note the per-model minimum cacheable token count:
// 2,048 on Gemini 2.5, 4,096 on Gemini 3.x. Google measured this knowledge
// document at ~3,277 tokens, which clears 2.5's bar but not 3.x's, so on a
// 3.x model the document must also grow past 4,096 tokens before a cache can
// be created. The inline path stays as the fallback either way.

const API_BASE = "https://generativelanguage.googleapis.com/v1beta";

// gemini-2.0-flash was retired — the API now answers requests for it with
// "no longer available, use models/gemini-3.6-flash". Overridable so a future
// model swap is a config change, not a code change.
const MODEL = process.env.GEMINI_MODEL ?? "gemini-3.6-flash";
const CACHE_TTL_SECONDS = parseInt(process.env.GEMINI_CACHE_TTL_SECONDS ?? "86400", 10); // 24h

// See the header note. Everything below (create, persist, reuse, daily
// refresh) is built and tested; flipping this to "true" is the only change
// needed once the project is billed.
const CACHE_ENABLED = process.env.GEMINI_CACHE_ENABLED === "true";
// Renew a little before expiry so a chat never races the cache lapsing.
const RENEW_MARGIN_MS = 30 * 60 * 1000;

function apiKey(): string | null {
  return process.env.GEMINI_API_KEY ?? null;
}

export function geminiEnabled(): boolean {
  return !!apiKey();
}

export function knowledgeHash(): string {
  return createHash("sha256").update(`${MODEL}\n${SUPPORT_SYSTEM_INSTRUCTION}\n${SUPPORT_KNOWLEDGE}`).digest("hex");
}

type CacheRow = { cacheName: string; model: string; expiresAt: Date; knowledgeHash: string; tokenCount: number };

// ── Cache lifecycle ──────────────────────────────────────────────────────────

async function createCache(): Promise<CacheRow | null> {
  const key = apiKey();
  if (!key) return null;

  const res = await fetch(`${API_BASE}/cachedContents?key=${encodeURIComponent(key)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: `models/${MODEL}`,
      // The knowledge lives in contents (cacheable); the behavioral rules go
      // in systemInstruction so they're never mistaken for merchant input.
      contents: [{ role: "user", parts: [{ text: SUPPORT_KNOWLEDGE }] }],
      systemInstruction: { parts: [{ text: SUPPORT_SYSTEM_INSTRUCTION }] },
      ttl: `${CACHE_TTL_SECONDS}s`,
      displayName: "stock-alert-support-kb",
    }),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    // The overwhelmingly likely cause is the document being under the model's
    // minimum cacheable token count, or the model not supporting explicit
    // caching at all. Neither is fatal — say so clearly and degrade.
    console.warn(
      `[Gemini] Context cache unavailable for model "${MODEL}" (${res.status}). ` +
      `Falling back to inline knowledge on every request — replies still work, they just cost more tokens. ` +
      `Detail: ${body.slice(0, 400)}`,
    );
    return null;
  }

  const json = (await res.json()) as { name?: string; expireTime?: string; usageMetadata?: { totalTokenCount?: number } };
  if (!json.name) return null;

  const row = {
    cacheName: json.name,
    model: MODEL,
    knowledgeHash: knowledgeHash(),
    tokenCount: json.usageMetadata?.totalTokenCount ?? 0,
    expiresAt: json.expireTime ? new Date(json.expireTime) : new Date(Date.now() + CACHE_TTL_SECONDS * 1000),
  };
  await prisma.geminiCache.create({ data: row });
  console.log(`[Gemini] Created context cache ${row.cacheName} (${row.tokenCount} tokens, expires ${row.expiresAt.toISOString()})`);
  return row;
}

// Returns a usable cache, creating one if needed. Null means "run without a
// cache" — never an error, so a caching problem can't take chat down.
export async function getOrCreateCache(): Promise<CacheRow | null> {
  if (!apiKey()) return null;
  // Checked before the DB read, not just before createCache(): with caching
  // off there is nothing to find and nothing to make, so a reply should not
  // pay for a query on its way to the inline path.
  if (!CACHE_ENABLED) return null;

  const current = await prisma.geminiCache.findFirst({
    where: {
      model: MODEL,
      knowledgeHash: knowledgeHash(),
      // Must outlive the request we're about to make.
      expiresAt: { gt: new Date(Date.now() + RENEW_MARGIN_MS) },
    },
    orderBy: { createdAt: "desc" },
  });
  if (current) return current;

  return createCache();
}

// Called by the refresh cron. Creates a fresh cache when the knowledge changed
// or the current one is close to expiring, and prunes anything long expired.
export async function refreshCacheIfNeeded(): Promise<{ created: boolean; reason: string }> {
  if (!apiKey()) return { created: false, reason: "GEMINI_API_KEY not set" };
  if (!CACHE_ENABLED) return { created: false, reason: "caching disabled (set GEMINI_CACHE_ENABLED=true to enable)" };

  const existing = await prisma.geminiCache.findFirst({
    where: { model: MODEL, knowledgeHash: knowledgeHash(), expiresAt: { gt: new Date(Date.now() + RENEW_MARGIN_MS) } },
    orderBy: { createdAt: "desc" },
  });

  // Keep recently-expired rows for a day: an in-flight request may still hold
  // a previous id, and deleting it immediately would turn that into an error.
  await prisma.geminiCache.deleteMany({ where: { expiresAt: { lt: new Date(Date.now() - 24 * 60 * 60 * 1000) } } });

  if (existing) return { created: false, reason: `current cache valid until ${existing.expiresAt.toISOString()}` };
  const created = await createCache();
  return created
    ? { created: true, reason: `created ${created.cacheName} (${created.tokenCount} tokens)` }
    : { created: false, reason: "cache creation unavailable — using inline knowledge" };
}

// ── Reply generation ─────────────────────────────────────────────────────────

export type ChatTurn = { role: "user" | "model"; text: string };

// Conciseness comes from the system instruction ("2-3 sentences"), NOT from a
// tight token cap. Gemini 3.x models spend part of the output budget on
// internal reasoning before emitting any text, so a small ceiling doesn't
// produce a short answer — it produces a truncated one, cut mid-sentence.
// Verified: at 300 the reply stopped at "...the Reorder Planner is empty is
// that"; at 1200 the same question returned a complete two-sentence answer.
const MAX_OUTPUT_TOKENS = parseInt(process.env.GEMINI_MAX_OUTPUT_TOKENS ?? "1200", 10);

export async function generateSupportReply(turns: ChatTurn[]): Promise<string | null> {
  const key = apiKey();
  if (!key) return null;
  if (turns.length === 0) return null;

  const cache = await getOrCreateCache();

  const body: Record<string, unknown> = {
    contents: turns.map((t) => ({ role: t.role, parts: [{ text: t.text }] })),
    generationConfig: { temperature: 0.3, maxOutputTokens: MAX_OUTPUT_TOKENS },
  };

  if (cache) {
    // With a cache, the knowledge and system instruction come from it —
    // resending either here would be rejected as conflicting.
    body.cachedContent = cache.cacheName;
  } else {
    body.systemInstruction = {
      parts: [{ text: `${SUPPORT_SYSTEM_INSTRUCTION}\n\n---\n\n${SUPPORT_KNOWLEDGE}` }],
    };
  }

  const res = await fetch(`${API_BASE}/models/${MODEL}:generateContent?key=${encodeURIComponent(key)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    // A stale/deleted cache id is the one failure worth auto-recovering from:
    // drop the row and retry once without it, so a merchant isn't left hanging.
    if (cache && (res.status === 400 || res.status === 403 || res.status === 404)) {
      console.warn(`[Gemini] Cache ${cache.cacheName} rejected (${res.status}) — dropping it and retrying uncached.`);
      await prisma.geminiCache.deleteMany({ where: { cacheName: cache.cacheName } });
      delete body.cachedContent;
      body.systemInstruction = { parts: [{ text: `${SUPPORT_SYSTEM_INSTRUCTION}\n\n---\n\n${SUPPORT_KNOWLEDGE}` }] };
      const retry = await fetch(`${API_BASE}/models/${MODEL}:generateContent?key=${encodeURIComponent(key)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!retry.ok) {
        console.error(`[Gemini] Retry failed (${retry.status}): ${(await retry.text().catch(() => "")).slice(0, 300)}`);
        return null;
      }
      return extractText(await retry.json());
    }
    console.error(`[Gemini] generateContent failed (${res.status}): ${detail.slice(0, 300)}`);
    return null;
  }

  return extractText(await res.json());
}

type GenerateContentResponse = {
  candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[];
  usageMetadata?: { cachedContentTokenCount?: number; totalTokenCount?: number };
};

function extractText(json: unknown): string | null {
  const parsed = json as GenerateContentResponse;
  const parts = parsed.candidates?.[0]?.content?.parts ?? [];
  const text = parts.map((p) => p.text ?? "").join("").trim();
  if (!text) return null;
  const cached = parsed.usageMetadata?.cachedContentTokenCount;
  if (cached) console.log(`[Gemini] reply served with ${cached} cached tokens`);
  return text;
}

export async function generateJSONResponse<T>(prompt: string, systemInstruction?: string): Promise<T | null> {
  const key = apiKey();
  if (!key) return null;

  const body: Record<string, unknown> = {
    contents: [{ role: "user", parts: [{ text: prompt }] }],
    generationConfig: {
      temperature: 0.1,
      responseMimeType: "application/json",
      maxOutputTokens: 1500,
    },
  };

  if (systemInstruction) {
    body.systemInstruction = { parts: [{ text: systemInstruction }] };
  }

  const res = await fetch(`${API_BASE}/models/${MODEL}:generateContent?key=${encodeURIComponent(key)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    console.error(`[Gemini] generateJSONResponse failed (${res.status}): ${await res.text().catch(() => "")}`);
    return null;
  }

  const text = extractText(await res.json());
  if (!text) return null;
  try {
    return JSON.parse(text) as T;
  } catch (err) {
    console.error("[Gemini] Failed to parse JSON response:", text);
    return null;
  }
}

