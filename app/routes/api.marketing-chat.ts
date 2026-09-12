import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { SUPPORT_KNOWLEDGE } from "../lib/support-knowledge";
import { getOrCreateCache } from "../lib/gemini.server";

// ── Public Marketing Chat Assistant API ───────────────────────────────────────
// Stateless, zero-database endpoint for prospective merchants & visitors.
// Uses Gemini AI grounded strictly in Stockly's product knowledge & pre-sales FAQ.

const API_BASE = "https://generativelanguage.googleapis.com/v1beta";
const MODEL = process.env.GEMINI_MODEL ?? "gemini-3.8-flash";
const APP_STORE_URL = "https://apps.shopify.com/stock-alert-4";
const OFFICIAL_EMAIL = "info@nazmulcodes.org";

const MARKETING_SYSTEM_INSTRUCTION = `You are "Stockly AI", the official pre-sales and product specialist assistant for Stockly — the premier Shopify inventory management, low-stock alerts, and automated reorder planning app.

YOUR OBJECTIVES:
1. Answer visitor and merchant questions accurately, concisely, and helpfully using the provided knowledge base.
2. Help prospective merchants understand how Stockly solves stockouts, lost sales, multi-location inventory alerts, and supplier reordering.
3. Highlight that Stockly offers a 7-Day Free Trial on all plans (starting at $3.99/month on Shopify), plus new stores receive 14 days of complimentary promotional Enterprise access.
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
  "How does the free trial & promotional access work?",
  "Does Stockly support Slack & Email alerts?",
  "How does the Reorder Planner calculate POs?",
  "Does it support multi-location Shopify inventory?",
  "How do Goods Receipt Notes (GRN) work?",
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

function matchMarketingFaq(query: string): string | null {
  const q = query.toLowerCase().trim();

  // 1. Free Trial & Promotional Access
  if (
    q.includes("free trial") ||
    q.includes("trial work") ||
    q.includes("promotional") ||
    q.includes("how does the") ||
    q.includes("test period") ||
    (q.includes("free") && (q.includes("trial") || q.includes("14 days") || q.includes("7 days") || q.includes("try")))
  ) {
    return `Stockly offers a full-featured **7-Day Free Trial** on all paid plans, plus new stores receive **14 days of free promotional access** with unrestricted Enterprise features! You can test all inventory tracking, alert channels (Email & Slack), and automated PO workflows with zero risk. You won't be billed until the trial ends, and you can cancel anytime directly inside Shopify Admin.\n\n👉 [Start 7-Day Free Trial on Shopify](${APP_STORE_URL})`;
  }

  // 2. Pricing Plans
  if (
    (q.includes("pricing") || q.includes("price") || q.includes("how much") || q.includes("cost") || q.includes("plan")) &&
    !q.includes("reorder") &&
    !q.includes("forecast")
  ) {
    return `Stockly offers 3 transparent, scalable plans:\n- **Basic ($3.99/mo)**: Up to 1,000 products, real-time Email alerts, full inventory sync, and daily digests.\n- **Professional ($9.99/mo)**: Up to 10,000 products, per-product custom thresholds, 1-click Slack Connect, auto-republish out-of-stock items, purchase orders & smart reorder planner.\n- **Enterprise ($19.99/mo)**: Unlimited products, multi-location stock transfers, live multi-currency rates, warehouse GRN receiving vouchers & discrepancy QC claim workflows, and AI supplier extractor.\n\n👉 View details on our [/pricing](/pricing) page or [Start Free Trial](${APP_STORE_URL}).`;
  }

  // 3. Slack & Email Alerts
  if (q.includes("slack") || q.includes("email alert") || (q.includes("alert") && q.includes("notification"))) {
    return `Yes! Stockly supports instant **Email Alerts** and native **Slack Webhook Integrations**. You can set separate recipient lists, configure daily low-stock digests, and trigger instant alerts when inventory drops below your low-stock thresholds.\n\n👉 Learn more in our [/docs](/docs) or [Install on Shopify](${APP_STORE_URL}).`;
  }

  // 4. Reorder Planner & Purchase Orders
  if (
    q.includes("reorder planner") ||
    q.includes("calculate po") ||
    q.includes("purchase order") ||
    (q.includes("reorder") && q.includes("how"))
  ) {
    return `Stockly's **Reorder Planner** analyzes your average 30-day sales velocity, supplier lead time (in days), and low-stock thresholds to automatically recommend exact replenishment quantities (\`Recommended Qty = (Daily Velocity × Lead Time) + Threshold - Current Stock\`). You can create professional PDF Purchase Orders with negotiated auto-discounts or export 1688 / AliExpress 1-click platform orders in seconds!\n\n👉 Explore the Reorder Planner with a [7-Day Free Trial](${APP_STORE_URL}).`;
  }

  // 5. Multi-Location Support
  if (
    q.includes("multi-location") ||
    q.includes("multiple location") ||
    q.includes("multi location") ||
    q.includes("transfer")
  ) {
    return `Yes! Stockly seamlessly tracks stock across all your Shopify warehouse and retail locations. You can monitor specific locations or all locations combined, and on the Enterprise plan, you can initiate and track **Multi-Location Inventory Transfers** directly within the app.\n\n👉 [Start Free Trial on Shopify](${APP_STORE_URL}).`;
  }

  // 6. Goods Receipt Notes (GRN) & Inbound Receiving
  if (
    q.includes("grn") ||
    q.includes("goods receipt") ||
    q.includes("receiving") ||
    q.includes("inbound") ||
    q.includes("voucher")
  ) {
    return `Stockly provides an audit-grade **Goods Receipt Note (GRN)** intake system! When shipments arrive, staff log accepted quantities per location. Stockly automatically issues sequential GRN vouchers (e.g. \`GRN-1007-01\`) with batch values, itemized breakdowns, and dual signature lines for inspectors and managers. Print styling is clean and board-room ready without browser URL clutter.\n\n👉 Learn more in our [/docs](/docs) or [Start 7-Day Free Trial](${APP_STORE_URL}).`;
  }

  // 7. Discrepancies & Supplier Claims
  if (
    q.includes("discrepancy") ||
    q.includes("damaged") ||
    q.includes("defective") ||
    q.includes("missing") ||
    q.includes("short-shipped") ||
    q.includes("claim")
  ) {
    return `Stockly protects your Shopify store from receiving discrepancies! When items arrive damaged, defective, wrong, or short-shipped, Stockly automatically **quarantines and excludes them from sellable Shopify inventory**, preventing accidental overselling. Staff have a 48-hour count protection window and can resolve vendor claims via replacement tracking (with 1-click stock sync), cash refund, or credit memo.\n\n👉 [Explore Inbound Quality Control on Shopify](${APP_STORE_URL}).`;
  }

  return null;
}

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

    // HEURISTICS-FIRST: Fast instant FAQ matcher for common pre-sales questions (0 tokens, 2ms response)
    const lastUserTurn = [...turns].reverse().find((t) => t.role === "user");
    if (lastUserTurn?.text) {
      const instantReply = matchMarketingFaq(lastUserTurn.text);
      if (instantReply) {
        return Response.json({
          reply: instantReply,
          appStoreUrl: APP_STORE_URL,
          source: "instant_faq",
        });
      }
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
