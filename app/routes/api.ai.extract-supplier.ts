import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { extractSupplierFromProductMetafields, type ExtractedSupplierData } from "../lib/ai-supplier-extractor.server";
import { linkSupplierToProduct } from "../lib/supplier-sync.server";
import { getShopAiDailyUsage, recordAiTokenUsage } from "../lib/ai-usage.server";
import { getCachedSession } from "../lib/shop-cache.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  const { admin, session } = await authenticate.admin(request);
  const shop = session.shop;

  if (request.method !== "POST") {
    return Response.json({ success: false, error: "Method not allowed" }, { status: 405 });
  }

  let body: {
    productId?: string;
    apply?: boolean;
    manualSupplier?: ExtractedSupplierData;
  };

  try {
    const contentType = request.headers.get("content-type") ?? "";
    if (contentType.includes("application/json")) {
      body = await request.json();
    } else {
      const formData = await request.formData();
      const rawProduct = formData.get("productId") as string;
      const rawApply = formData.get("apply") === "true";
      const rawSupplier = formData.get("manualSupplier") as string;
      body = {
        productId: rawProduct,
        apply: rawApply,
        manualSupplier: rawSupplier ? JSON.parse(rawSupplier) : undefined,
      };
    }
  } catch {
    return Response.json({ success: false, error: "Invalid request payload" }, { status: 400 });
  }

  const productId = body.productId;
  if (!productId) {
    return Response.json({ success: false, error: "productId is required" }, { status: 400 });
  }

  // Case 1: Merchant directly approved/edited the supplier data and wants to apply it (no token/credit cost)
  if (body.manualSupplier) {
    const linkRes = await linkSupplierToProduct(shop, productId, body.manualSupplier, admin);
    return Response.json({
      success: linkRes.success,
      applied: true,
      supplier: {
        id: linkRes.supplierId,
        name: linkRes.supplierName,
        updatedVariantsCount: linkRes.updatedVariantsCount,
      },
    });
  }

  // Case 2: Extract supplier / platform info via AI — uses unified daily token quota + rollover
  const storeSession = await getCachedSession(shop);
  const plan = storeSession?.plan ?? null;
  const currentUsage = await getShopAiDailyUsage(shop, plan);

  if (!currentUsage.canGenerate) {
    const explanation = currentUsage.dailyLimit === 0
      ? "AI supplier extraction requires an active Stockly subscription (Basic, Pro, or Enterprise)."
      : `Today's AI token limit (${currentUsage.dailyLimit.toLocaleString()} tokens) is reached. It will reset at 00:00 UTC.`;
    return Response.json(
      {
        success: false,
        hasSupplier: false,
        quotaExceeded: true,
        confidence: 0,
        matchedMetafields: [],
        supplier: null,
        usage: currentUsage,
        percentUsed: 100,
        explanation,
        error: currentUsage.dailyLimit === 0 ? "AI_PLAN_REQUIRED" : "AI_DAILY_LIMIT_REACHED",
      },
      { status: 429 },
    );
  }

  const extractionResult = await extractSupplierFromProductMetafields(admin, productId);

  if (!extractionResult.success || !extractionResult.hasSupplier || !extractionResult.supplier) {
    return Response.json({
      success: extractionResult.success,
      hasSupplier: extractionResult.hasSupplier,
      confidence: extractionResult.confidence,
      matchedMetafields: extractionResult.matchedMetafields,
      explanation: extractionResult.explanation,
      usage: currentUsage,
      error: extractionResult.error,
    });
  }

  // Only record token usage if generative Gemini AI was actually invoked (Heuristic detection is 0-token / free)
  const tokensToDeduct = extractionResult.usedAi ? (extractionResult.tokensConsumed || 350) : 0;
  const updatedUsage = tokensToDeduct > 0
    ? await recordAiTokenUsage(shop, tokensToDeduct, plan)
    : currentUsage;

  // Check if the extracted supplier matches an existing supplier in the DB
  const existingSuppliers = await prisma.supplier.findMany({
    where: { shop },
    select: {
      id: true,
      name: true,
      email: true,
      phone: true,
      contactName: true,
      website: true,
      leadTimeDays: true,
      paymentTerms: true,
      currency: true,
    },
  });

  const extractedName = extractionResult.supplier.name?.trim().toLowerCase() || "";
  const extractedDomain = extractionResult.supplier.website || extractionResult.supplier.platformUrl
    ? (() => {
        try {
          const raw = extractionResult.supplier.website || extractionResult.supplier.platformUrl || "";
          const u = new URL(raw.startsWith("http") ? raw : `https://${raw}`);
          return u.hostname.replace(/^www\./, "").toLowerCase();
        } catch {
          return "";
        }
      })()
    : "";

  let matchedExistingSupplier: (typeof existingSuppliers)[0] | null = null;

  for (const s of existingSuppliers) {
    const sName = s.name.trim().toLowerCase();
    // 1. Exact name match (case insensitive)
    if (sName === extractedName) {
      matchedExistingSupplier = s;
      break;
    }
    // 2. Matching email
    if (
      s.email &&
      extractionResult.supplier.email &&
      s.email.trim().toLowerCase() === extractionResult.supplier.email.trim().toLowerCase()
    ) {
      matchedExistingSupplier = s;
      break;
    }
    // 3. Domain match
    if (extractedDomain && s.website) {
      try {
        const sDomain = new URL(s.website.startsWith("http") ? s.website : `https://${s.website}`).hostname.replace(/^www\./, "").toLowerCase();
        if (sDomain === extractedDomain) {
          matchedExistingSupplier = s;
          break;
        }
      } catch {}
    }
    // 4. Substring name match if meaningful length (> 4 chars)
    if (
      extractedName.length > 4 &&
      (sName.includes(extractedName) || extractedName.includes(sName))
    ) {
      matchedExistingSupplier = s;
      break;
    }
  }

  // If auto-apply was requested
  let linkInfo: { supplierId: string; supplierName: string; updatedVariantsCount: number } | null = null;
  if (body.apply) {
    const linkRes = await linkSupplierToProduct(shop, productId, extractionResult.supplier, admin);
    if (linkRes.success) {
      linkInfo = {
        supplierId: linkRes.supplierId,
        supplierName: linkRes.supplierName,
        updatedVariantsCount: linkRes.updatedVariantsCount,
      };
    }
  }

  return Response.json({
    success: true,
    hasSupplier: true,
    confidence: extractionResult.confidence,
    matchedMetafields: extractionResult.matchedMetafields,
    supplier: extractionResult.supplier,
    isExisting: Boolean(matchedExistingSupplier),
    matchedExistingSupplier,
    explanation: matchedExistingSupplier
      ? `Detected existing supplier "${matchedExistingSupplier.name}" from your database.`
      : extractionResult.explanation,
    usage: updatedUsage,
    applied: Boolean(linkInfo),
    linkInfo,
  });
};
