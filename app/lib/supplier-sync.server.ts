import type { AdminApiContext } from "@shopify/shopify-app-react-router/server";
import prisma from "../db.server";
import { publishEvent } from "./broadcast.server";
import type { ExtractedSupplierData } from "./ai-supplier-extractor.server";

const METAFIELDS_SET_MUTATION = `
  mutation metafieldsSet($metafields: [MetafieldsSetInput!]!) {
    metafieldsSet(metafields: $metafields) {
      metafields { id namespace key value }
      userErrors { field message }
    }
  }
`;

export async function linkSupplierToProduct(
  shop: string,
  productId: string,
  supplierData: ExtractedSupplierData,
  admin?: AdminApiContext,
): Promise<{ success: boolean; supplierId: string; supplierName: string; updatedVariantsCount: number; error?: string }> {
  const numericProductId = productId.split("/").pop() ?? productId;
  const productBigInt = BigInt(numericProductId);

  // 1. Check if a supplier with this name or email already exists for this shop
  let supplier = await prisma.supplier.findFirst({
    where: {
      shop,
      OR: [
        { name: { equals: supplierData.name.trim(), mode: "insensitive" as const } },
        ...(supplierData.email ? [{ email: { equals: supplierData.email.trim(), mode: "insensitive" as const } }] : []),
      ],
    },
  });

  if (!supplier) {
    supplier = await prisma.supplier.create({
      data: {
        shop,
        name: supplierData.name.trim(),
        email: supplierData.email?.trim() || null,
        phone: supplierData.phone?.trim() || null,
        leadTimeDays: supplierData.leadTimeDays ?? 7,
        contactName: supplierData.contactName?.trim() || null,
        website: supplierData.website?.trim() || null,
        paymentTerms: supplierData.paymentTerms?.trim() || null,
        notes: supplierData.notes?.trim() || "Extracted from product metafields via AI",
      },
    });
  } else {
    // Optionally update missing fields on existing supplier
    const updateData: Record<string, unknown> = {};
    if (!supplier.email && supplierData.email) updateData.email = supplierData.email.trim();
    if (!supplier.phone && supplierData.phone) updateData.phone = supplierData.phone.trim();
    if (!supplier.contactName && supplierData.contactName) updateData.contactName = supplierData.contactName.trim();
    if (!supplier.paymentTerms && supplierData.paymentTerms) updateData.paymentTerms = supplierData.paymentTerms.trim();
    if (!supplier.website && supplierData.website) updateData.website = supplierData.website.trim();

    if (Object.keys(updateData).length > 0) {
      supplier = await prisma.supplier.update({
        where: { id: supplier.id },
        data: updateData,
      });
    }
  }

  // 2. Link all variants of this product in inventory_tracking
  const { count: updatedCount } = await prisma.inventoryTracking.updateMany({
    where: { shop, productId: productBigInt },
    data: { supplierId: supplier.id },
  });

  // 3. Write standardized App Metafield back to Shopify
  if (admin) {
    try {
      const productGid = `gid://shopify/Product/${numericProductId}`;
      await admin.graphql(METAFIELDS_SET_MUTATION, {
        variables: {
          metafields: [
            {
              ownerId: productGid,
              namespace: "stock_alert",
              key: "supplier_id",
              value: supplier.id,
              type: "single_line_text_field",
            },
            {
              ownerId: productGid,
              namespace: "stock_alert",
              key: "supplier_name",
              value: supplier.name,
              type: "single_line_text_field",
            },
          ],
        },
      });
    } catch (err) {
      console.warn(`[SupplierSync] Failed to write Shopify app metafield for product ${numericProductId}:`, err);
    }
  }

  // 4. Publish real-time event to refresh UI
  publishEvent(shop, ["products", "product-detail", "dashboard", "purchase-orders"]).catch(() => {});

  return {
    success: true,
    supplierId: supplier.id,
    supplierName: supplier.name,
    updatedVariantsCount: updatedCount,
  };
}
