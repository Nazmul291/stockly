import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import { getCachedSession } from "../lib/shop-cache.server";
import { getShopAiDailyUsage, recordAiTokenUsage } from "../lib/ai-usage.server";
import prisma from "../db.server";

const API_BASE = "https://generativelanguage.googleapis.com/v1beta";
const MODEL = process.env.GEMINI_MODEL ?? "gemini-3.6-flash";

export type PoItemSummary = {
  title: string;
  variantTitle?: string | null;
  sku?: string | null;
  quantity: number;
  unitCost?: number | null;
};

export type PoAssistantRequest = {
  action: "generate_note" | "suggest_tags";
  supplierName?: string | null;
  terms?: string | null;
  referenceNumber?: string | null;
  orderType?: "direct" | "platform" | null;
  platformName?: string | null;
  currency?: string | null;
  totalCost?: number | null;
  items?: PoItemSummary[];
};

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

function buildFallbackSupplierNote(data: PoAssistantRequest): string {
  const items = data.items ?? [];
  const totalUnits = items.reduce((sum, i) => sum + (i.quantity || 0), 0);
  const supplier = data.supplierName?.trim() || data.platformName || "Supplier";
  const termsText = data.terms?.trim() ? ` Payment terms: ${data.terms.trim()}.` : "";
  const refText = data.referenceNumber?.trim() ? ` Reference: ${data.referenceNumber.trim()}.` : "";

  if (items.length === 0) {
    return `Please fulfill this Purchase Order for ${supplier}.${termsText}${refText} Please confirm receipt and estimated shipping date.`;
  }

  const lineDescriptions = items
    .slice(0, 3)
    .map((i) => `${i.quantity}x ${i.title}${i.variantTitle && i.variantTitle !== "Default Title" ? ` (${i.variantTitle})` : ""}`)
    .join(", ");
  const extraCount = items.length > 3 ? ` and ${items.length - 3} other item(s)` : "";

  return `Please confirm receipt and processing for ${totalUnits} unit(s) (${lineDescriptions}${extraCount}). Ensure standard packaging with scannable barcode labels and QC inspection prior to dispatch.${termsText}${refText}`;
}

function buildFallbackTags(data: PoAssistantRequest): string[] {
  const tags: string[] = ["PO"];
  const items = data.items ?? [];
  const totalUnits = items.reduce((sum, i) => sum + (i.quantity || 0), 0);
  const totalCost = data.totalCost ?? items.reduce((sum, i) => sum + (i.quantity || 0) * (i.unitCost || 0), 0);

  if (data.orderType === "platform") {
    tags.push(data.platformName || "Platform Sourced");
  } else if (data.supplierName) {
    tags.push(data.supplierName.slice(0, 20).trim());
  }

  if (totalUnits >= 200) tags.push("Bulk Order");
  else if (totalUnits >= 50) tags.push("Restock (50+)");
  else if (totalUnits > 0 && totalUnits < 10) tags.push("Sample / Low Qty");
  else if (totalUnits > 0) tags.push("Restock");

  if (totalCost >= 1000) tags.push("High Value");

  if (data.terms) {
    const tLower = data.terms.toLowerCase();
    if (tLower.includes("net 30") || tLower.includes("net-30")) tags.push("Net-30");
    else if (tLower.includes("net 60") || tLower.includes("net-60")) tags.push("Net-60");
    else if (tLower.includes("net 15") || tLower.includes("net-15")) tags.push("Net-15");
    else if (tLower.includes("upfront") || tLower.includes("50%")) tags.push("Split Payment");
    else if (tLower.includes("cod")) tags.push("COD");
    else if (tLower.includes("receipt")) tags.push("Due on Receipt");
  }

  if (items.length > 3) tags.push(`Multi-SKU (${items.length} lines)`);
  if (data.referenceNumber) tags.push(`Ref #${data.referenceNumber.slice(0, 10)}`);

  return Array.from(new Set(tags)).slice(0, 4);
}

/**
 * GET: Returns shop daily AI quota usage
 */
export async function loader({ request }: LoaderFunctionArgs) {
  const { shop, plan } = await getAuthShopAndPlan(request);
  const usage = await getShopAiDailyUsage(shop, plan);
  return Response.json({ success: true, usage });
}

/**
 * POST: Generates AI Supplier Notes or Suggests Tags, enforcing strict plan token deduction.
 */
export async function action({ request }: ActionFunctionArgs) {
  if (request.method !== "POST") {
    return Response.json({ error: "Method not allowed" }, { status: 405 });
  }

  try {
    const { shop, plan } = await getAuthShopAndPlan(request);
    const currentUsage = await getShopAiDailyUsage(shop, plan);

    if (!currentUsage.canGenerate) {
      return Response.json(
        {
          success: false,
          quotaExceeded: true,
          percentUsed: 100,
          usage: currentUsage,
          message: `Today's AI token quota (${currentUsage.dailyLimit.toLocaleString()} tokens) is 100% used. Resets at 00:00 UTC.`,
        },
        { status: 429 },
      );
    }

    const payload = (await request.json()) as PoAssistantRequest;
    const actionType = payload.action || "generate_note";
    const key = process.env.GEMINI_API_KEY;

    // Fallback if API key is not configured
    if (!key) {
      const updatedUsage = await recordAiTokenUsage(shop, 80, plan);
      if (actionType === "suggest_tags") {
        return Response.json({
          success: true,
          tags: buildFallbackTags(payload),
          source: "template",
          usage: updatedUsage,
        });
      }
      return Response.json({
        success: true,
        note: buildFallbackSupplierNote(payload),
        source: "template",
        usage: updatedUsage,
      });
    }

    const itemsSummary = (payload.items || [])
      .map(
        (i) =>
          `- ${i.title}${i.variantTitle && i.variantTitle !== "Default Title" ? ` [${i.variantTitle}]` : ""}${i.sku ? ` (SKU: ${i.sku})` : ""}: ${i.quantity} units${i.unitCost ? ` @ ${i.unitCost} ${payload.currency || ""}` : ""}`,
      )
      .join("\n");

    if (actionType === "suggest_tags") {
      const prompt = `You are an expert inventory procurement AI. Suggest 3 to 5 concise, actionable tags for this Purchase Order:
Supplier: ${payload.supplierName || payload.platformName || "General Supplier"}
Order Type: ${payload.orderType || "direct"}
Payment Terms: ${payload.terms || "Standard"}
Reference: ${payload.referenceNumber || "None"}
Line Items:
${itemsSummary || "General inventory replenishment"}

Respond ONLY with a JSON array of short string tags (1-2 words each, e.g. ["Rush Restock", "Q4 Apparel", "Net-30", "High Volume"]). No markdown wrappers or explanation.`;

      try {
        const res = await fetch(`${API_BASE}/models/${MODEL}:generateContent?key=${encodeURIComponent(key)}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ role: "user", parts: [{ text: prompt }] }],
            generationConfig: {
              temperature: 0.2,
              responseMimeType: "application/json",
              maxOutputTokens: 200,
            },
          }),
        });

        if (!res.ok) {
          console.warn(`[AIPoAssistant] Gemini tag generation failed (${res.status}), using template fallback.`);
          const updatedUsage = await recordAiTokenUsage(shop, 80, plan);
          return Response.json({
            success: true,
            tags: buildFallbackTags(payload),
            source: "fallback",
            usage: updatedUsage,
          });
        }

        const json = (await res.json()) as {
          candidates?: { content?: { parts?: { text?: string }[] } }[];
          usageMetadata?: { totalTokenCount?: number };
        };

        const rawText = json.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || "[]";
        const tokensConsumed = json.usageMetadata?.totalTokenCount || 250;
        const updatedUsage = await recordAiTokenUsage(shop, tokensConsumed, plan);

        let parsedTags: string[] = [];
        try {
          parsedTags = JSON.parse(rawText);
          if (!Array.isArray(parsedTags)) parsedTags = buildFallbackTags(payload);
        } catch {
          parsedTags = buildFallbackTags(payload);
        }

        return Response.json({
          success: true,
          tags: parsedTags,
          source: "gemini",
          usage: updatedUsage,
        });
      } catch (err) {
        console.error("[AIPoAssistant] Tag generation exception:", err);
        const updatedUsage = await recordAiTokenUsage(shop, 80, plan);
        return Response.json({
          success: true,
          tags: buildFallbackTags(payload),
          source: "fallback",
          usage: updatedUsage,
        });
      }
    }

    // Action: generate_note
    const prompt = `You are a procurement specialist creating a clear, professional Note to Supplier for a Shopify store Purchase Order.
Supplier: ${payload.supplierName || payload.platformName || "Supplier"}
Payment Terms: ${payload.terms || "Standard terms"}
Reference Number: ${payload.referenceNumber || "N/A"}
Order Type: ${payload.orderType || "direct"}
Total Items: ${(payload.items || []).reduce((sum, i) => sum + (i.quantity || 0), 0)} units
Line Items:
${itemsSummary || "Inventory reorder"}

Instructions:
- Write a 2-3 sentence professional, polite, and precise note for the supplier.
- Include instructions to verify quantities and inspect product quality prior to dispatch.
- Mention packaging/labeling expectations and request confirmation of estimated dispatch date.
- Reference payment terms if specified.
- Output ONLY the plain text note without headers, salutations, or markdown formatting.`;

    try {
      const res = await fetch(`${API_BASE}/models/${MODEL}:generateContent?key=${encodeURIComponent(key)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.3,
            maxOutputTokens: 400,
          },
        }),
      });

      if (!res.ok) {
        console.warn(`[AIPoAssistant] Gemini note generation failed (${res.status}), using template fallback.`);
        const updatedUsage = await recordAiTokenUsage(shop, 100, plan);
        return Response.json({
          success: true,
          note: buildFallbackSupplierNote(payload),
          source: "fallback",
          usage: updatedUsage,
        });
      }

      const json = (await res.json()) as {
        candidates?: { content?: { parts?: { text?: string }[] } }[];
        usageMetadata?: { totalTokenCount?: number };
      };

      const noteText = json.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
      const tokensConsumed = json.usageMetadata?.totalTokenCount || 450;
      const updatedUsage = await recordAiTokenUsage(shop, tokensConsumed, plan);

      return Response.json({
        success: true,
        note: noteText || buildFallbackSupplierNote(payload),
        source: "gemini",
        usage: updatedUsage,
      });
    } catch (err) {
      console.error("[AIPoAssistant] Note generation exception:", err);
      const updatedUsage = await recordAiTokenUsage(shop, 100, plan);
      return Response.json({
        success: true,
        note: buildFallbackSupplierNote(payload),
        source: "fallback",
        usage: updatedUsage,
      });
    }
  } catch (err) {
    console.error("[AIPoAssistant] Action failed:", err);
    return Response.json({ error: "Failed to process request" }, { status: 500 });
  }
}
