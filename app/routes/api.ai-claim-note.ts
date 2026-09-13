import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import { getCachedSession } from "../lib/shop-cache.server";
import { getShopAiDailyUsage, recordAiTokenUsage } from "../lib/ai-usage.server";

const API_BASE = "https://generativelanguage.googleapis.com/v1beta";
const MODEL = process.env.GEMINI_MODEL ?? "gemini-3.8-flash";

export type ClaimNoteRequest = {
  productTitle: string;
  variantTitle?: string | null;
  sku?: string | null;
  arrivalQuantity: number;
  damaged?: number;
  defective?: number;
  wrongItem?: number;
  missing?: number;
  poNumber?: string | null;
  supplierName?: string | null;
  platformName?: string | null;
  platformOrderId?: string | null;
};

import prisma from "../db.server";

async function getAuthShopAndPlan(request: Request): Promise<{ shop: string; plan: string | null }> {
  try {
    const { session } = await authenticate.admin(request);
    const storeSession = await getCachedSession(session.shop);
    return { shop: session.shop, plan: storeSession?.plan ?? null };
  } catch {
    const url = new URL(request.url);
    const shopParam = url.searchParams.get("shop");
    if (shopParam) {
      const storeSession = await getCachedSession(shopParam);
      return { shop: shopParam, plan: storeSession?.plan ?? null };
    }
    const session = await prisma.session.findFirst({
      orderBy: { id: "desc" },
      select: { shop: true, plan: true },
    });
    if (session) {
      return { shop: session.shop, plan: session.plan ?? null };
    }
    return { shop: "default.myshopify.com", plan: null };
  }
}

function buildFallbackNote(data: ClaimNoteRequest): string {
  const parts: string[] = [];
  const header = data.poNumber ? `[PO #${data.poNumber}] ` : "";
  const itemDesc = `${data.productTitle}${data.variantTitle && data.variantTitle !== "Default Title" ? ` (${data.variantTitle})` : ""}${data.sku ? ` [SKU: ${data.sku}]` : ""}`;
  
  parts.push(`${header}Inspection discrepancy report for ${itemDesc}.`);
  parts.push(`Total arrived: ${data.arrivalQuantity} units.`);

  const issues: string[] = [];
  if ((data.damaged ?? 0) > 0) issues.push(`${data.damaged} units damaged/crushed`);
  if ((data.defective ?? 0) > 0) issues.push(`${data.defective} units defective/QC failure`);
  if ((data.wrongItem ?? 0) > 0) issues.push(`${data.wrongItem} units incorrect item/SKU mismatch`);
  if ((data.missing ?? 0) > 0) issues.push(`${data.missing} units short-shipped/missing`);

  if (issues.length > 0) {
    parts.push(`Issues identified: ${issues.join(", ")}.`);
  }

  if (data.platformName) {
    parts.push(`Dispute filed on ${data.platformName}${data.platformOrderId ? ` (Order ID: ${data.platformOrderId})` : ""}. Requesting refund or replacement.`);
  } else if (data.supplierName) {
    parts.push(`Please provide a credit memo or replacement units for the affected quantity.`);
  } else {
    parts.push(`Requesting vendor credit or replacement for affected units.`);
  }

  return parts.join(" ");
}

/**
 * GET: Returns the current shop's daily token usage, limit, and percentage consumed.
 */
export async function loader({ request }: LoaderFunctionArgs) {
  const { shop, plan } = await getAuthShopAndPlan(request);
  const usage = await getShopAiDailyUsage(shop, plan);
  return Response.json({
    success: true,
    usage,
  });
}

/**
 * POST: Generates an AI claim note, checks daily quota, records tokens, and returns updated percentage.
 */
export async function action({ request }: ActionFunctionArgs) {
  if (request.method !== "POST") {
    return Response.json({ error: "Method not allowed" }, { status: 405 });
  }

  try {
    const { shop, plan } = await getAuthShopAndPlan(request);
    const currentUsage = await getShopAiDailyUsage(shop, plan);

    if (!currentUsage.canGenerate) {
      const message = currentUsage.dailyLimit === 0
        ? "AI features require an active Stockly subscription (Basic, Pro, or Enterprise)."
        : `Today's AI token quota (${currentUsage.dailyLimit.toLocaleString()} tokens) is 100% used. Resets at 00:00 UTC.`;
      return Response.json(
        {
          success: false,
          quotaExceeded: true,
          percentUsed: 100,
          usage: currentUsage,
          message,
        },
        { status: 429 },
      );
    }

    const data = (await request.json()) as ClaimNoteRequest;
    if (!data || !data.productTitle) {
      return Response.json({ error: "Invalid request payload" }, { status: 400 });
    }

    const key = process.env.GEMINI_API_KEY;
    if (!key) {
      return Response.json({
        success: true,
        note: buildFallbackNote(data),
        source: "template",
        usage: currentUsage,
      });
    }

    const prompt = `You are an expert supply chain & warehouse receiving specialist. Write a concise, professional claim note (2-3 sentences) for a supplier or carrier explaining shipment inspection discrepancies:
Product: ${data.productTitle} ${data.variantTitle && data.variantTitle !== "Default Title" ? `(${data.variantTitle})` : ""}
SKU: ${data.sku || "N/A"}
PO Number: ${data.poNumber || "N/A"}
Supplier: ${data.supplierName || "N/A"}
Platform: ${data.platformName || "Direct Supplier"}
Arrived: ${data.arrivalQuantity} units
Damaged: ${data.damaged || 0}
Defective: ${data.defective || 0}
Wrong Item: ${data.wrongItem || 0}
Missing: ${data.missing || 0}

Rules:
- State total arrived and list exact discrepancy quantities found.
- Request appropriate credit memo, refund, or replacement.
- Keep it under 500 characters, single paragraph or clean lines.
- Output ONLY the note text, no markdown bold/headers or conversational intro.`;

    const res = await fetch(`${API_BASE}/models/${MODEL}:generateContent?key=${encodeURIComponent(key)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.2,
          maxOutputTokens: 800,
        },
      }),
    });

    if (!res.ok) {
      console.warn(`[AIClaimNote] Gemini call failed (${res.status}), using smart fallback.`);
      return Response.json({
        success: true,
        note: buildFallbackNote(data),
        source: "fallback",
        usage: currentUsage,
      });
    }

    const json = (await res.json()) as {
      candidates?: { content?: { parts?: { text?: string }[] } }[];
      usageMetadata?: { totalTokenCount?: number };
    };

    const text = json.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
    const tokensConsumed = json.usageMetadata?.totalTokenCount || 250;

    // Record consumed tokens in store settings
    const updatedUsage = await recordAiTokenUsage(shop, tokensConsumed, plan);

    return Response.json({
      success: true,
      note: text || buildFallbackNote(data),
      source: "gemini",
      usage: updatedUsage,
    });
  } catch (err) {
    console.error("[AIClaimNote] Error processing claim note:", err);
    return Response.json({
      success: true,
      note: "Inspection discrepancy: Damaged/defective/missing units identified upon receipt. Requesting vendor credit or replacement.",
      source: "fallback",
    });
  }
}
