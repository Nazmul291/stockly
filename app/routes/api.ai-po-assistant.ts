import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import { getCachedSession } from "../lib/shop-cache.server";
import { getShopAiDailyUsage, recordAiTokenUsage } from "../lib/ai-usage.server";
import prisma from "../db.server";

const API_BASE = "https://generativelanguage.googleapis.com/v1beta";
const MODEL = process.env.GEMINI_MODEL ?? "gemini-3.8-flash";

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

function cleanGeneratedSupplierNote(rawText: string | undefined | null, fallback: string): string {
  if (!rawText || !rawText.trim()) return fallback;

  let text = rawText.trim();

  // Strip leading/trailing surrounding quotes
  text = text.replace(/^["'“”«»]+|["'“”«»]+$/g, "").trim();

  // Strip markdown headers like #, ##, ###
  text = text.replace(/^#+\s*.*$/gm, "");

  // Strip meta labels / prefixes like "Note:", "Supplier Note:", "Count & Requirements:", "Requirements:", "Sentences:"
  text = text.replace(/^(?:Note(?:\s*to\s*Supplier)?|Supplier\s*Note|PO\s*Note|Here\s*is\s*the\s*note|Instructions?|Checklist|Overview|Count\s*&\s*Requirements?|Requirements?|Sentences?)\s*:?\s*/gim, "");

  // Strip lines that are bullet points of meta-requirements or instructions
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  const filteredLines = lines.filter((l) => {
    if (/^[\*\-\•\d\.]+\s*(?:Count|Requirements?|Sentences?|Instructions?|Word\s*count|Note|Checklist|Quality|Step)\b/i.test(l)) {
      return false;
    }
    return true;
  });

  text = filteredLines.join(" ");

  // Remove leftover asterisks or markdown bold/italics
  text = text.replace(/[\*_~`#]/g, "");

  // Collapse extra spaces
  text = text.replace(/\s+/g, " ").trim();

  // If the result degraded or is too short (< 25 chars), safely use fallback
  if (text.length < 25) {
    return fallback;
  }

  // Guard against broken/clipped words at the end of generation:
  // If text does not end with terminal punctuation (. ! ? " '),
  // trim back to the last complete sentence ending if available.
  if (!/[.!?]["'“”]?$/.test(text)) {
    const lastPunctuation = Math.max(text.lastIndexOf("."), text.lastIndexOf("!"), text.lastIndexOf("?"));
    if (lastPunctuation > 25) {
      text = text.slice(0, lastPunctuation + 1).trim();
    } else {
      // If no earlier punctuation exists and last word might be chopped, ensure it ends cleanly
      text = text.replace(/\s+[a-zA-Z]{1,4}$/, ""); // remove trailing tiny broken fragment
      text = text.trim() + ".";
    }
  }

  return text;
}

function buildFallbackSupplierNote(data: PoAssistantRequest): string {
  const items = data.items ?? [];
  const totalUnits = items.reduce((sum, i) => sum + (i.quantity || 0), 0);
  const supplier = data.supplierName?.trim() || data.platformName || "Supplier";
  const termsText = data.terms?.trim() ? ` Payment terms are ${data.terms.trim()}.` : "";
  const refText = data.referenceNumber?.trim() ? ` Please reference PO #${data.referenceNumber.trim()} on all shipping documents and commercial invoices.` : "";

  if (items.length === 0) {
    return `Please confirm receipt and processing for this purchase order.${termsText}${refText} Kindly perform standard quality inspection, ensure secure packaging with scannable barcode labels, and confirm your estimated dispatch date.`;
  }

  const lineDescriptions = items
    .slice(0, 3)
    .map((i) => `${i.quantity}x ${i.title}${i.variantTitle && i.variantTitle !== "Default Title" ? ` (${i.variantTitle})` : ""}`)
    .join(", ");
  const extraCount = items.length > 3 ? ` and ${items.length - 3} additional line item(s)` : "";

  return `Please confirm receipt and processing for ${totalUnits} unit(s) (${lineDescriptions}${extraCount}). Kindly perform standard quality control inspection and ensure secure packaging with scannable barcode labels prior to dispatch.${termsText}${refText} Please reply with your estimated fulfillment timeline and dispatch date.`;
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
              maxOutputTokens: 500,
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
    const totalUnits = (payload.items || []).reduce((sum, i) => sum + (i.quantity || 0), 0);
    const supplier = payload.supplierName || payload.platformName || "Supplier";
    const terms = payload.terms || "Standard payment terms";
    const refNum = payload.referenceNumber || "N/A";
    const orderType = payload.orderType || "direct";

    const prompt = `Draft a direct, professional Purchase Order note for the supplier with the following specifications:
Supplier: ${supplier}
Order Type: ${orderType}
Payment Terms: ${terms}
PO Reference: ${refNum}
Total Units: ${totalUnits} units across ${(payload.items || []).length} line items
Line Items:
${itemsSummary || "Inventory reorder"}

Requirements:
- Write 2 to 4 clear, courteous, and professional sentences addressed directly to the supplier.
- Mention receipt confirmation, estimated production/fulfillment timeline, and dispatch date.
- Explicitly instruct quality inspection (QC) and proper packaging with scannable barcode labels.
- Reference the payment terms and PO reference if provided.
- CRITICAL: Always output complete, grammatically sound sentences. Never truncate or stop mid-word or mid-sentence. Always end with proper terminal punctuation.
- Do NOT include any email salutations (e.g. 'Dear Supplier'), sign-offs (e.g. 'Sincerely'), bullet points, markdown formatting, or meta-commentary. Output ONLY the note body.`;

    const systemInstruction = {
      parts: [
        {
          text: "You are a professional B2B procurement specialist drafting formal Purchase Order notes to suppliers. You always write clear, polite, complete, and actionable business notes in standard plain English. Never output reasoning, task checklists, headers, bullet lists, markdown asterisks, or meta commentary (e.g. never say 'Count & Requirements:', 'Sentences:', or 'Note:'). Never leave broken or unfinished sentences or words. Output strictly and solely the final plain text note.",
        },
      ],
    };

    try {
      const res = await fetch(`${API_BASE}/models/${MODEL}:generateContent?key=${encodeURIComponent(key)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          system_instruction: systemInstruction,
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.25,
            maxOutputTokens: 1200,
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

      const rawNoteText = json.candidates?.[0]?.content?.parts?.[0]?.text;
      const cleanedNote = cleanGeneratedSupplierNote(rawNoteText, buildFallbackSupplierNote(payload));
      const tokensConsumed = json.usageMetadata?.totalTokenCount || 450;
      const updatedUsage = await recordAiTokenUsage(shop, tokensConsumed, plan);

      return Response.json({
        success: true,
        note: cleanedNote,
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
