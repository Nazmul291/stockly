import prisma from "../../db.server";
import { createPurchaseOrder } from "../purchase-order.server";
import type { AdminApiContext } from "@shopify/shopify-app-react-router/server";

export interface ResolvedProduct {
  productId: string;
  variantId: string;
  productTitle: string;
  variantTitle: string | null;
  sku: string | null;
  currentQuantity: number;
  stockOutDays: number | null;
  avgDailySales: number | null;
  unitCost: number;
  imageUrl: string | null;
  supplier: {
    id: string;
    name: string;
    leadTimeDays: number;
    email: string | null;
  } | null;
}

export interface StagedPOPreview {
  status: "READY_FOR_CONFIRMATION" | "NEEDS_INFO" | "MULTIPLE_MATCHES";
  message: string;
  product?: ResolvedProduct;
  candidates?: Array<{ title: string; sku: string | null; variantId: string }>;
  missingField?: "supplier" | "product";
  supplierSuggestions?: string[];
  calculatedOrder?: {
    quantity: number;
    unitCost: number;
    totalCost: number;
    leadTimeDays: number;
    estimatedArrivalDays: number;
    supplierName: string;
    supplierId: string;
  };
}

/**
 * Fuzzy matches a product or SKU in InventoryTracking for the shop.
 */
export async function findProduct(shop: string, query: string): Promise<ResolvedProduct[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];

  // Search by SKU or title (case-insensitive)
  const rows = await prisma.inventoryTracking.findMany({
    where: {
      shop,
      isHidden: false,
      OR: [
        { sku: { equals: trimmed, mode: "insensitive" } },
        { productTitle: { contains: trimmed, mode: "insensitive" } },
        { variantTitle: { contains: trimmed, mode: "insensitive" } },
      ],
    },
    include: {
      supplier: true,
    },
    take: 5,
  });

  return rows.map((r) => ({
    productId: r.productId.toString(),
    variantId: r.variantId.toString(),
    productTitle: r.productTitle || "Untitled Product",
    variantTitle: r.variantTitle,
    sku: r.sku,
    currentQuantity: r.currentQuantity,
    stockOutDays: r.stockOutDays,
    avgDailySales: r.avgDailySales,
    unitCost: r.unitCost ?? 0,
    imageUrl: r.imageUrl,
    supplier: r.supplier
      ? {
          id: r.supplier.id,
          name: r.supplier.name,
          leadTimeDays: r.supplier.leadTimeDays ?? 7,
          email: r.supplier.email,
        }
      : null,
  }));
}

/**
 * Ensures a supplier exists for the shop. If not, creates one on the fly.
 * Then links this supplier to the given product in InventoryTracking for zero-manual effort going forward.
 */
export async function autoLinkSupplier(
  shop: string,
  variantId: string,
  supplierName: string,
  unitCost?: number,
): Promise<{ id: string; name: string; leadTimeDays: number; isNewlyCreated: boolean }> {
  const trimmed = supplierName.trim();
  let supplier = await prisma.supplier.findFirst({
    where: {
      shop,
      name: { equals: trimmed, mode: "insensitive" },
    },
  });

  let isNewlyCreated = false;
  if (!supplier) {
    supplier = await prisma.supplier.create({
      data: {
        shop,
        name: trimmed,
        leadTimeDays: 7, // Default 7 days lead time
        notes: "Auto-created by Shopify Sidekick Assistant",
      },
    });
    isNewlyCreated = true;
  }

  // Auto-link to product tracking
  const updateData: { supplierId: string; unitCost?: number } = { supplierId: supplier.id };
  if (typeof unitCost === "number" && unitCost > 0) {
    updateData.unitCost = unitCost;
  }

  await prisma.inventoryTracking.updateMany({
    where: {
      shop,
      variantId: BigInt(variantId),
    },
    data: updateData,
  });

  return {
    id: supplier.id,
    name: supplier.name,
    leadTimeDays: supplier.leadTimeDays ?? 7,
    isNewlyCreated,
  };
}

/**
 * Prepares a PO preview staging card or asks for missing parameters.
 */
export async function stagePurchaseOrder(params: {
  shop: string;
  productQuery: string;
  quantity?: number;
  supplierName?: string;
  unitCost?: number;
}): Promise<StagedPOPreview> {
  const { shop, productQuery, quantity, supplierName, unitCost } = params;

  const matches = await findProduct(shop, productQuery);

  if (matches.length === 0) {
    return {
      status: "NEEDS_INFO",
      message: `No product matching "${productQuery}" was found in your Stockly inventory. Please specify the exact product title or SKU.`,
      missingField: "product",
    };
  }

  if (matches.length > 1) {
    return {
      status: "MULTIPLE_MATCHES",
      message: `Found ${matches.length} matching products for "${productQuery}". Which one would you like to reorder?`,
      candidates: matches.map((m) => ({
        title: m.variantTitle ? `${m.productTitle} (${m.variantTitle})` : m.productTitle,
        sku: m.sku,
        variantId: m.variantId,
      })),
    };
  }

  const product = matches[0];

  // Resolve supplier: either already attached, or user specified one
  let activeSupplier = product.supplier;

  if (supplierName && supplierName.trim()) {
    const linked = await autoLinkSupplier(shop, product.variantId, supplierName, unitCost);
    activeSupplier = {
      id: linked.id,
      name: linked.name,
      leadTimeDays: linked.leadTimeDays,
      email: null,
    };
  }

  // If still no supplier attached:
  if (!activeSupplier) {
    const recentSuppliers = await prisma.supplier.findMany({
      where: { shop },
      take: 5,
      orderBy: { createdAt: "desc" },
      select: { name: true },
    });

    return {
      status: "NEEDS_INFO",
      message: `"${product.productTitle}" does not have an assigned supplier yet. Who is the supplier for this item?`,
      product,
      missingField: "supplier",
      supplierSuggestions: recentSuppliers.map((s) => s.name),
    };
  }

  // Calculate order quantity: either explicitly given or computed from velocity (default 30 days)
  let orderQty = quantity && quantity > 0 ? quantity : 0;
  if (!orderQty) {
    const daily = product.avgDailySales && product.avgDailySales > 0 ? product.avgDailySales : 1;
    orderQty = Math.max(10, Math.ceil(daily * 30));
  }

  const effectiveUnitCost = unitCost && unitCost > 0 ? unitCost : (product.unitCost || 0);
  const totalCost = Number((orderQty * effectiveUnitCost).toFixed(2));
  const leadTimeDays = activeSupplier.leadTimeDays || 7;

  return {
    status: "READY_FOR_CONFIRMATION",
    message: `Ready to create draft Purchase Order for ${orderQty} units of ${product.productTitle} from ${activeSupplier.name}. Estimated arrival in ${leadTimeDays} days. Total: $${totalCost.toLocaleString()}.`,
    product,
    calculatedOrder: {
      quantity: orderQty,
      unitCost: effectiveUnitCost,
      totalCost,
      leadTimeDays,
      estimatedArrivalDays: leadTimeDays,
      supplierName: activeSupplier.name,
      supplierId: activeSupplier.id,
    },
  };
}

/**
 * Commits the purchase order to the database.
 */
export async function commitPurchaseOrder(params: {
  shop: string;
  variantId: string;
  supplierId: string;
  quantity: number;
  unitCost: number;
  notes?: string;
  admin?: AdminApiContext;
}): Promise<{
  success: boolean;
  purchaseOrderId: string;
  poNumber: number;
  viewUrl: string;
  message: string;
  results?: Array<{
    type: string;
    uri: string;
    name: string;
    mimeType: string;
    url: string;
    _meta?: Record<string, any>;
  }>;
}> {
  const { shop, variantId, supplierId, quantity, unitCost, notes, admin } = params;

  const row = await prisma.inventoryTracking.findUnique({
    where: { shop_variantId: { shop, variantId: BigInt(variantId) } },
  });

  if (!row) {
    throw new Error("Product record not found in inventory tracking.");
  }

  const line = {
    productId: row.productId.toString(),
    variantId,
    productTitle: row.productTitle,
    variantTitle: row.variantTitle,
    sku: row.sku,
    quantityOrdered: quantity,
    unitCost,
  };

  const po = await createPurchaseOrder(shop, supplierId, [line], admin, {
    supplierNote: notes || "Created automatically via Shopify Sidekick Assistant",
  });

  const shopHandle = shop.replace(".myshopify.com", "");
  const apiKey = process.env.SHOPIFY_API_KEY || "";
  const viewUrl = apiKey
    ? `https://admin.shopify.com/store/${shopHandle}/apps/${apiKey}/app/purchase-orders/${po.purchaseOrderId}`
    : `/app/purchase-orders/${po.purchaseOrderId}`;

  return {
    success: true,
    purchaseOrderId: po.purchaseOrderId,
    poNumber: po.poNumber,
    viewUrl,
    results: [
      {
        type: "resource_link",
        uri: `gid://stockly/PurchaseOrder/${po.purchaseOrderId}`,
        name: `Purchase Order #PO-${po.poNumber} (${po.supplierName})`,
        mimeType: "application/purchase-order",
        url: viewUrl,
        _meta: {
          poNumber: po.poNumber,
          supplierName: po.supplierName,
          quantity,
          unitCost,
          totalCost: Number((quantity * unitCost).toFixed(2)),
          status: "draft",
        },
      },
    ],
    message: `Draft Purchase Order #PO-${po.poNumber} successfully created with ${quantity} units from ${po.supplierName}. Click the link below to open and review it directly in Stockly.`,
  };
}

/**
 * Discovers products at high risk of stockout.
 */
export async function getStockoutRisks(shop: string, daysAhead: number = 14) {
  const items = await prisma.inventoryTracking.findMany({
    where: {
      shop,
      isHidden: false,
      monitoringEnabled: true,
      stockOutDays: { not: null, lte: daysAhead },
    },
    include: {
      supplier: true,
    },
    orderBy: [{ stockOutDays: "asc" }, { avgDailySales: "desc" }],
    take: 10,
  });

  return items.map((i) => ({
    productId: i.productId.toString(),
    variantId: i.variantId.toString(),
    title: i.productTitle,
    sku: i.sku,
    currentStock: i.currentQuantity,
    avgDailySales: i.avgDailySales ? Number(i.avgDailySales.toFixed(2)) : 0,
    daysUntilStockout: i.stockOutDays,
    supplierName: i.supplier?.name || "Unassigned",
    suggestedReorderQuantity: Math.max(10, Math.ceil((i.avgDailySales || 1) * 30)),
  }));
}
