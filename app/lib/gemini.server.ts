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
const MODEL = process.env.GEMINI_MODEL ?? "gemini-3.8-flash";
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

/**
 * Resilient fetch with bounded exponential backoff & jitter for handling
 * temporary 503 (High Demand / Service Unavailable) and 429 (Rate Limit) spikes.
 */
async function fetchGeminiWithRetry(
  url: string,
  options: RequestInit,
  maxRetries = 3,
): Promise<Response | null> {
  const retryableStatuses = new Set([429, 500, 502, 503, 504]);
  let attempt = 0;

  while (attempt < maxRetries) {
    attempt++;
    try {
      const res = await fetch(url, options);
      if (res.ok) return res;

      if (retryableStatuses.has(res.status) && attempt < maxRetries) {
        // Exponential backoff: ~1.5s, ~3s, ~4.5s with random jitter
        const backoffMs = attempt * 1500 + Math.floor(Math.random() * 600);
        console.warn(`[Gemini] Request returned ${res.status}. Retrying in ${backoffMs}ms (attempt ${attempt}/${maxRetries})...`);
        await new Promise((r) => setTimeout(r, backoffMs));
        continue;
      }

      return res;
    } catch (networkErr) {
      if (attempt < maxRetries) {
        const backoffMs = attempt * 1500;
        console.warn(`[Gemini] Network glitch (${networkErr}). Retrying in ${backoffMs}ms (attempt ${attempt}/${maxRetries})...`);
        await new Promise((r) => setTimeout(r, backoffMs));
        continue;
      }
      console.error("[Gemini] Fetch failed after max retries:", networkErr);
      return null;
    }
  }

  return null;
}

// ── Cache lifecycle ──────────────────────────────────────────────────────────

async function createCache(): Promise<CacheRow | null> {
  const key = apiKey();
  if (!key) return null;

  const res = await fetchGeminiWithRetry(`${API_BASE}/cachedContents?key=${encodeURIComponent(key)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: `models/${MODEL}`,
      contents: [{ role: "user", parts: [{ text: SUPPORT_KNOWLEDGE }] }],
      systemInstruction: { parts: [{ text: SUPPORT_SYSTEM_INSTRUCTION }] },
      ttl: `${CACHE_TTL_SECONDS}s`,
      displayName: "stock-alert-support-kb",
    }),
  });

  if (!res || !res.ok) {
    const body = res ? await res.text().catch(() => "") : "network failure";
    console.warn(
      `[Gemini] Context cache unavailable for model "${MODEL}" (${res?.status ?? "no response"}). ` +
      `Falling back to inline knowledge on every request. ` +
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

export async function getOrCreateCache(): Promise<CacheRow | null> {
  if (!apiKey()) return null;
  if (!CACHE_ENABLED) return null;

  const current = await prisma.geminiCache.findFirst({
    where: {
      model: MODEL,
      knowledgeHash: knowledgeHash(),
      expiresAt: { gt: new Date(Date.now() + RENEW_MARGIN_MS) },
    },
    orderBy: { createdAt: "desc" },
  });
  if (current) return current;

  return createCache();
}

export async function refreshCacheIfNeeded(): Promise<{ created: boolean; reason?: string }> {
  return refreshCacheJob();
}

export async function refreshCacheJob(): Promise<{ created: boolean; reason?: string }> {
  if (!apiKey()) return { created: false, reason: "GEMINI_API_KEY not set" };
  if (!CACHE_ENABLED) return { created: false, reason: "caching disabled (set GEMINI_CACHE_ENABLED=true to enable)" };

  const existing = await prisma.geminiCache.findFirst({
    where: {
      model: MODEL,
      knowledgeHash: knowledgeHash(),
      expiresAt: { gt: new Date(Date.now() + RENEW_MARGIN_MS) },
    },
  });
  if (existing) return { created: false, reason: "existing cache still fresh" };

  await prisma.geminiCache.deleteMany({ where: { expiresAt: { lt: new Date(Date.now() - 24 * 60 * 60 * 1000) } } });

  const fresh = await createCache();
  return { created: !!fresh, reason: fresh ? undefined : "createCache returned null" };
}

// ── Content generation ───────────────────────────────────────────────────────

export type ChatTurn = { role: "user" | "model"; text: string };

const MAX_OUTPUT_TOKENS = parseInt(process.env.GEMINI_MAX_OUTPUT_TOKENS ?? "1200", 10);

export async function generateSupportReply(history: ChatTurn[]): Promise<string | null> {
  const key = apiKey();
  if (!key || history.length === 0) return null;

  const cache = await getOrCreateCache();
  const contents = history.map((t) => ({ role: t.role, parts: [{ text: t.text }] }));

  const body: Record<string, unknown> = {
    contents,
    generationConfig: { temperature: 0.3, maxOutputTokens: MAX_OUTPUT_TOKENS },
  };

  if (cache) {
    body.cachedContent = cache.cacheName;
  } else {
    body.systemInstruction = {
      parts: [{ text: `${SUPPORT_SYSTEM_INSTRUCTION}\n\n---\n\n${SUPPORT_KNOWLEDGE}` }],
    };
  }

  const res = await fetchGeminiWithRetry(`${API_BASE}/models/${MODEL}:generateContent?key=${encodeURIComponent(key)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  if (!res || !res.ok) {
    const detail = res ? await res.text().catch(() => "") : "network failure";
    if (cache && res && (res.status === 400 || res.status === 403 || res.status === 404)) {
      console.warn(`[Gemini] Cache ${cache.cacheName} rejected (${res.status}) — dropping it and retrying uncached.`);
      await prisma.geminiCache.deleteMany({ where: { cacheName: cache.cacheName } });
      delete body.cachedContent;
      body.systemInstruction = { parts: [{ text: `${SUPPORT_SYSTEM_INSTRUCTION}\n\n---\n\n${SUPPORT_KNOWLEDGE}` }] };
      const retry = await fetchGeminiWithRetry(`${API_BASE}/models/${MODEL}:generateContent?key=${encodeURIComponent(key)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!retry || !retry.ok) {
        console.error(`[Gemini] Retry failed (${retry?.status ?? "no response"}): ${(await retry?.text().catch(() => ""))?.slice(0, 300)}`);
        return null;
      }
      return extractText(await retry.json());
    }
    console.error(`[Gemini] generateContent failed (${res?.status ?? "no response"}): ${detail.slice(0, 300)}`);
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

export type GeminiJsonResponseWithUsage<T> = {
  data: T | null;
  totalTokens: number;
};

export async function generateJSONResponseWithUsage<T>(
  prompt: string,
  systemInstruction?: string,
): Promise<GeminiJsonResponseWithUsage<T>> {
  const key = apiKey();
  if (!key) return { data: null, totalTokens: 0 };

  const body: Record<string, unknown> = {
    contents: [{ role: "user", parts: [{ text: prompt }] }],
    generationConfig: {
      temperature: 0.1,
      responseMimeType: "application/json",
      maxOutputTokens: 4096,
    },
  };

  if (systemInstruction) {
    body.systemInstruction = { parts: [{ text: systemInstruction }] };
  }

  const res = await fetchGeminiWithRetry(`${API_BASE}/models/${MODEL}:generateContent?key=${encodeURIComponent(key)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  if (!res || !res.ok) {
    console.error(`[Gemini] generateJSONResponse failed (${res?.status ?? "no response"}): ${await res?.text().catch(() => "")}`);
    return { data: null, totalTokens: 0 };
  }

  const resJson = (await res.json()) as {
    candidates?: { content?: { parts?: { text?: string }[] } }[];
    usageMetadata?: { totalTokenCount?: number };
  };

  const rawText = extractText(resJson);
  const totalTokens = resJson.usageMetadata?.totalTokenCount ?? 0;
  if (!rawText) return { data: null, totalTokens };

  let cleaned = rawText.trim();
  if (cleaned.startsWith("```json")) {
    cleaned = cleaned.slice(7);
  } else if (cleaned.startsWith("```")) {
    cleaned = cleaned.slice(3);
  }
  if (cleaned.endsWith("```")) {
    cleaned = cleaned.slice(0, -3);
  }
  cleaned = cleaned.trim();

  try {
    return { data: JSON.parse(cleaned) as T, totalTokens };
  } catch (err) {
    console.error("[Gemini] Failed to parse JSON response:", rawText);
    return { data: null, totalTokens };
  }
}

export async function generateJSONResponse<T>(prompt: string, systemInstruction?: string): Promise<T | null> {
  const result = await generateJSONResponseWithUsage<T>(prompt, systemInstruction);
  return result.data;
}
