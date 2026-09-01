import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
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

  // Case 1: Merchant directly approved/edited the supplier data and wants to apply it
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

  // Case 2: Extract supplier from product metafields via AI
  const extractionResult = await extractSupplierFromProductMetafields(admin, productId);

  if (!extractionResult.success || !extractionResult.hasSupplier || !extractionResult.supplier) {
    return Response.json({
      success: extractionResult.success,
      hasSupplier: extractionResult.hasSupplier,
      confidence: extractionResult.confidence,
      matchedMetafields: extractionResult.matchedMetafields,
      explanation: extractionResult.explanation,
      error: extractionResult.error,
    });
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
    explanation: extractionResult.explanation,
    applied: Boolean(linkInfo),
    linkInfo,
  });
};
