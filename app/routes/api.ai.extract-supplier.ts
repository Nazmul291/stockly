import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { extractSupplierFromProductMetafields, type ExtractedSupplierData } from "../lib/ai-supplier-extractor.server";
import { linkSupplierToProduct } from "../lib/supplier-sync.server";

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

  // Case 1: Merchant directly approved/edited the supplier data and wants to apply it (no credit cost)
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

  // Case 2: Extract supplier / platform info via AI — check AI credits balance
  let settings = await prisma.storeSettings.findUnique({
    where: { shop },
    select: { aiCreditsBalance: true, aiCreditsUsed: true },
  });

  if (!settings) {
    settings = await prisma.storeSettings.create({
      data: { shop, aiCreditsBalance: 50, aiCreditsUsed: 0 },
      select: { aiCreditsBalance: true, aiCreditsUsed: true },
    });
  }

  const totalCredits = (settings.aiCreditsBalance || 0) + (settings.aiCreditsUsed || 0) || 50;
  const initialPercentUsed = Math.min(100, Math.round(((settings.aiCreditsUsed || 0) / totalCredits) * 100));

  if (settings.aiCreditsBalance <= 0) {
    return Response.json({
      success: false,
      hasSupplier: false,
      confidence: 0,
      matchedMetafields: [],
      supplier: null,
      remainingCredits: 0,
      creditsUsed: settings.aiCreditsUsed,
      creditsPercentUsed: 100,
      explanation: "You have used all available AI extraction credits (0 remaining). You can purchase additional credits or upgrade your plan in Billing.",
      error: "AI_CREDITS_EXHAUSTED",
    }, { status: 402 });
  }

  const extractionResult = await extractSupplierFromProductMetafields(admin, productId);

  if (!extractionResult.success || !extractionResult.hasSupplier || !extractionResult.supplier) {
    return Response.json({
      success: extractionResult.success,
      hasSupplier: extractionResult.hasSupplier,
      confidence: extractionResult.confidence,
      matchedMetafields: extractionResult.matchedMetafields,
      explanation: extractionResult.explanation,
      remainingCredits: settings.aiCreditsBalance,
      creditsUsed: settings.aiCreditsUsed,
      creditsPercentUsed: initialPercentUsed,
      error: extractionResult.error,
    });
  }

  // Atomically decrement 1 credit on successful extraction
  const updatedSettings = await prisma.storeSettings.update({
    where: { shop },
    data: {
      aiCreditsBalance: { decrement: 1 },
      aiCreditsUsed: { increment: 1 },
    },
    select: { aiCreditsBalance: true, aiCreditsUsed: true },
  });

  const newTotal = (updatedSettings.aiCreditsBalance || 0) + (updatedSettings.aiCreditsUsed || 0) || 50;
  const updatedPercentUsed = Math.min(100, Math.round(((updatedSettings.aiCreditsUsed || 0) / newTotal) * 100));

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
    explanation: extractionResult.explanation,
    remainingCredits: updatedSettings.aiCreditsBalance,
    creditsUsed: updatedSettings.aiCreditsUsed,
    creditsPercentUsed: updatedPercentUsed,
    applied: Boolean(linkInfo),
    linkInfo,
  });
};
