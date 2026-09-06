import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { SUPPORT_KNOWLEDGE } from "../lib/support-knowledge";
import { getOrCreateCache } from "../lib/gemini.server";

// ── Public Marketing Chat Assistant API ───────────────────────────────────────
// Stateless, zero-database endpoint for prospective merchants & visitors.
// Uses Gemini AI grounded strictly in Stockly's product knowledge & pre-sales FAQ.

const API_BASE = "https://generativelanguage.googleapis.com/v1beta";
const MODEL = process.env.GEMINI_MODEL ?? "gemini-3.6-flash";
const APP_STORE_URL = "https://apps.shopify.com/stock-alert-4";
const OFFICIAL_EMAIL = "info@nazmulcodes.org";

const MARKETING_SYSTEM_INSTRUCTION = `You are "Stockly AI", the official pre-sales and product specialist assistant for Stockly — the premier Shopify inventory management, low-stock alerts, and automated reorder planning app.

YOUR OBJECTIVES:
1. Answer visitor and merchant questions accurately, concisely, and helpfully using the provided knowledge base.
2. Help prospective merchants understand how Stockly solves stockouts, lost sales, multi-location inventory alerts, and supplier reordering.
3. Highlight that Stockly offers a 7-Day Free Trial starting at $3.99/month on Shopify.
4. When appropriate, provide direct markdown links to key resources:
   - Install App: [Start 7-Day Free Trial](${APP_STORE_URL})
   - Pricing: [/pricing](/pricing)
   - Docs & Guides: [/docs](/docs)
   - Blog: [/blog](/blog)
   - Official Support Email: [${OFFICIAL_EMAIL}](mailto:${OFFICIAL_EMAIL})

STRICT RULES:
- Never mention WhatsApp under any circumstances.
- Never use personal email (nazmul291@gmail.com). Only use ${OFFICIAL_EMAIL}.
- Answer in 2 to 4 clear, punchy sentences or concise bullet points.
- If asked in another language (e.g., Bengali, Spanish, French, German), answer fluently and accurately in that language.
- Be enthusiastic, professional, and trustworthy.`;

// In-memory sliding window rate limiter to prevent Gemini API quota abuse
const rateLimitMap = new Map<string, { count: number; resetAt: number }>();
const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000; // 10 minutes
const MAX_REQUESTS_PER_WINDOW = 12;

function checkRateLimit(ip: string): boolean {
  const now = Date.now();
  const entry = rateLimitMap.get(ip);

  if (!entry || now > entry.resetAt) {
    rateLimitMap.set(ip, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
    return true;
  }

  if (entry.count >= MAX_REQUESTS_PER_WINDOW) {
    return false;
  }

  entry.count += 1;
  return true;
}

// Clean up stale IP records every 30 minutes
setInterval(() => {
  const now = Date.now();
  for (const [ip, entry] of rateLimitMap.entries()) {
    if (now > entry.resetAt) {
      rateLimitMap.delete(ip);
    }
  }
}, 30 * 60 * 1000);

export const SUGGESTED_PROMPTS = [
  "How does the 7-day free trial work?",
  "Does Stockly support Slack & Email alerts?",
  "How does the Reorder Planner calculate POs?",
  "Does it support multi-location Shopify inventory?",
];

export const loader = async () => {
  return Response.json({
    enabled: !!process.env.GEMINI_API_KEY,
    suggestedPrompts: SUGGESTED_PROMPTS,
    appStoreUrl: APP_STORE_URL,
  });
};

type MarketingChatTurn = {
  role: "user" | "model";
  text: string;
};

export const action = async ({ request }: ActionFunctionArgs) => {
  if (request.method !== "POST") {
    return Response.json({ error: "Method not allowed" }, { status: 405 });
  }

  const clientIp =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    request.headers.get("cf-connecting-ip") ||
    "client-anon";

  if (!checkRateLimit(clientIp)) {
    return Response.json(
      {
        error: "Rate limit reached. Please wait a few minutes before sending more questions, or email us at " + OFFICIAL_EMAIL,
      },
      { status: 429 },
    );
  }

  const key = process.env.GEMINI_API_KEY;
  if (!key) {
    return Response.json(
      {
        reply: `Thanks for your interest in Stockly! Our automated AI assistant is currently offline for maintenance. You can explore our [Pricing](/pricing) and [Docs](/docs), or contact our team directly at [${OFFICIAL_EMAIL}](mailto:${OFFICIAL_EMAIL}). You can also [Install Stockly on Shopify](${APP_STORE_URL}) with a 7-day free trial!`,
      },
      { status: 200 },
    );
  }

  try {
    const body = (await request.json().catch(() => null)) as {
      messages?: MarketingChatTurn[];
      question?: string;
    } | null;

    let turns: MarketingChatTurn[] = [];

    if (body?.messages && Array.isArray(body.messages) && body.messages.length > 0) {
      turns = body.messages.slice(-6).map((m) => ({
        role: m.role === "model" ? "model" : "user",
        text: String(m.text || "").slice(0, 1000),
      }));
    } else if (body?.question) {
      turns = [{ role: "user", text: String(body.question).slice(0, 1000) }];
    }

    if (turns.length === 0) {
      return Response.json({ error: "No message provided" }, { status: 400 });
    }

    const cache = await getOrCreateCache();

    const reqBody: Record<string, unknown> = {
      contents: turns.map((t) => ({
        role: t.role,
        parts: [{ text: t.text }],
      })),
      generationConfig: {
        temperature: 0.25,
        maxOutputTokens: 1200,
      },
    };

    if (cache) {
      reqBody.cachedContent = cache.cacheName;
    } else {
      reqBody.systemInstruction = {
        parts: [
          {
            text: `${MARKETING_SYSTEM_INSTRUCTION}\n\n---\n\n## PRODUCT GROUNDING KNOWLEDGE:\n${SUPPORT_KNOWLEDGE}`,
          },
        ],
      };
    }

    const res = await fetch(`${API_BASE}/models/${MODEL}:generateContent?key=${encodeURIComponent(key)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(reqBody),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      console.error(`[MarketingChat] Gemini error (${res.status}):`, errText.slice(0, 300));
      return Response.json(
        {
          reply: `Stockly helps you prevent stockouts with real-time low-stock alerts (Email & Slack), automated supplier purchase orders, and customer back-in-stock notifications. Plans start at $3.99/mo with a **7-Day Free Trial**! [Start Free Trial on Shopify](${APP_STORE_URL}) or email [${OFFICIAL_EMAIL}](mailto:${OFFICIAL_EMAIL}).`,
        },
        { status: 200 },
      );
    }

    const data = await res.json();
    const replyText =
      data.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text ?? "").join("").trim() ||
      `Stockly is built for Shopify brands to eliminate stockouts. [Start 7-Day Free Trial on Shopify](${APP_STORE_URL}).`;

    return Response.json({
      reply: replyText,
      appStoreUrl: APP_STORE_URL,
    });
  } catch (error) {
    console.error("[MarketingChat] Unexpected error:", error);
    return Response.json(
      {
        reply: `Stockly monitors your Shopify inventory around the clock with instant Email & Slack alerts and automated POs. [Install Stockly on Shopify](${APP_STORE_URL}) with a 7-day free trial!`,
      },
      { status: 200 },
    );
  }
};
