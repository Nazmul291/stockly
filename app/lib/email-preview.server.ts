import prisma from "../db.server";
import { atRiskRepresentativeRows } from "./inventory-rollup.server";
import { getCachedShopName } from "./shop-cache.server";
import {
  getInventoryReportTemplate,
  getPurchaseOrderEmailTemplate,
  type BrandConfig,
  type InventoryReportItem,
  type PurchaseOrderEmailData,
} from "./email-templates";

// Preview sends for the two document emails.
//
// The point of a preview is to answer "what will my supplier actually see",
// so these build from the store's *real* data — real products, real images,
// real supplier, real branding — and render through the very same template
// functions a scheduled send uses. A preview that renders down its own code
// path is a preview of the wrong thing.
//
// Stores with nothing to show (a fresh install, or no at-risk stock today)
// fall back to representative placeholder rows, clearly labelled, so the
// merchant still sees a fully populated layout rather than an empty shell.

export type PreviewTemplate = "purchase_order" | "inventory_report";

const SAMPLE_LINES = [
  { productTitle: "Classic Leather Jacket", variantTitle: "Medium / Black", sku: "CLJ-001-M", quantityOrdered: 10, unitCost: 120 },
  { productTitle: "Wireless Headphones", variantTitle: "Black", sku: "WH-BLK-02", quantityOrdered: 20, unitCost: 85 },
  { productTitle: "Organic Cotton T-Shirt", variantTitle: "Large / White", sku: "OCT-WHT-L", quantityOrdered: 50, unitCost: 25 },
  { productTitle: "Stainless Water Bottle", variantTitle: "Silver / 750ml", sku: "SWB-SLV-01", quantityOrdered: 30, unitCost: 15 },
  { productTitle: "Canvas Backpack", variantTitle: "Green", sku: "CBP-GRN-01", quantityOrdered: 15, unitCost: 40 },
];

// Real catalogue rows, newest-with-images first so the preview shows
// thumbnails wherever the store actually has them.
async function sampleProducts(shop: string, limit: number) {
  const withImages = await prisma.inventoryTracking.findMany({
    where: { shop, imageUrl: { not: null } },
    select: { productId: true, productTitle: true, variantTitle: true, sku: true, imageUrl: true, currentQuantity: true },
    take: limit,
  });
  if (withImages.length >= limit) return withImages;
  const rest = await prisma.inventoryTracking.findMany({
    where: { shop, imageUrl: null },
    select: { productId: true, productTitle: true, variantTitle: true, sku: true, imageUrl: true, currentQuantity: true },
    take: limit - withImages.length,
  });
  return [...withImages, ...rest];
}

export async function buildPreviewPurchaseOrder(
  shop: string,
  storeName: string,
): Promise<PurchaseOrderEmailData> {
  const [supplier, products] = await Promise.all([
    prisma.supplier.findFirst({ where: { shop }, orderBy: { createdAt: "asc" } }),
    sampleProducts(shop, 5),
  ]);

  const lines = products.length
    ? products.map((p, i) => ({
        productTitle: p.productTitle,
        variantTitle: p.variantTitle,
        sku: p.sku,
        quantityOrdered: SAMPLE_LINES[i]?.quantityOrdered ?? 10,
        unitCost: SAMPLE_LINES[i]?.unitCost ?? 20,
        imageUrl: p.imageUrl,
      }))
    : SAMPLE_LINES.map((l) => ({ ...l, imageUrl: null }));

  const subtotal = lines.reduce((s, l) => s + (l.unitCost ?? 0) * l.quantityOrdered, 0);
  const shipping = 150;
  const today = new Date();
  const delivery = new Date(today.getTime() + 10 * 24 * 60 * 60 * 1000);

  return {
    // Deliberately not a real PO number: nothing about a preview should look
    // like an order the supplier could act on.
    poNumber: 0,
    storeName,
    currency: supplier?.currency ?? "USD",
    terms: supplier?.paymentTerms ?? "Net 30",
    referenceNumber: "PREVIEW",
    supplierNote: "This is a preview. No order has been placed.",
    orderDate: today,
    expectedDeliveryAt: delivery,
    discountAmount: 0,
    shippingCost: shipping,
    taxRate: 0,
    paymentMethod: "Bank Transfer",
    totalCost: subtotal + shipping,
    supplier: supplier
      ? {
          name: supplier.name,
          contactName: supplier.contactName,
          email: supplier.email,
          phone: supplier.phone,
          address1: supplier.address1,
          address2: supplier.address2,
          city: supplier.city,
          province: supplier.province,
          zip: supplier.zip,
          country: supplier.country,
        }
      : {
          name: "Global Supplies Inc.",
          contactName: "Supplier Team",
          email: "orders@example.com",
          address1: "456 Supply Lane",
          city: "Los Angeles",
          province: "CA",
          zip: "90001",
          country: "USA",
        },
    shipTo: {
      name: `${storeName} Warehouse`,
      address1: "789 Warehouse Road",
      city: "New York",
      province: "NY",
      zip: "10001",
      country: "USA",
    },
    lines,
  };
}

export async function buildPreviewInventoryReport(shop: string, storeName: string, threshold: number) {
  const atRisk = await atRiskRepresentativeRows(shop, 9, false);
  const link = (productId: bigint) => `https://${shop}/admin/products/${productId}`;

  const toItem = (r: { productId: bigint; productTitle: string | null; sku: string | null; imageUrl: string | null }, qty: number | null): InventoryReportItem => ({
    productTitle: r.productTitle,
    sku: r.sku,
    currentQuantity: qty,
    reorderPoint: threshold,
    imageUrl: r.imageUrl,
    productUrl: link(r.productId),
  });

  // Real at-risk stock is the ideal preview. Failing that, any catalogue rows
  // stand in — the merchant is checking layout, and empty tables show nothing.
  const source = atRisk.length ? atRisk : await sampleProducts(shop, 8).then((ps) =>
    ps.map((p) => ({ productId: p.productId, productTitle: p.productTitle, sku: p.sku, imageUrl: p.imageUrl, inventoryStatus: "low_stock", currentQuantity: p.currentQuantity })),
  );

  const out = source.filter((r) => r.inventoryStatus === "out_of_stock").slice(0, 3);
  const low = source.filter((r) => r.inventoryStatus === "low_stock").slice(0, 3);
  const back = source.filter((r) => r.inventoryStatus === "in_stock").slice(0, 2);

  // Guarantee every section is exercised, so the preview shows the whole
  // layout even on a store that happens to be perfectly stocked today.
  const fill = (arr: typeof source, want: number) =>
    arr.length ? arr : source.slice(0, want);

  return {
    storeName,
    reportDate: new Date(),
    frequency: "Daily" as const,
    totalNeedingAction: await prisma.inventoryTracking.count({
      where: { shop, inventoryStatus: { in: ["out_of_stock", "low_stock"] } },
    }),
    outOfStock: fill(out, 3).slice(0, 3).map((r) => toItem(r, 0)),
    lowStock: fill(low, 3).slice(0, 3).map((r, i) => toItem(r, [2, 4, 1][i] ?? 3)),
    backInStock: fill(back, 2).slice(0, 2).map((r) => toItem(r, r.currentQuantity ?? 25)),
    dashboardUrl: `https://${shop}/admin/apps`,
  };
}

// Renders a preview and hands back subject + html. Sending is the caller's
// job so the same builder can back an on-screen preview later.
export async function renderTemplatePreview(
  shop: string,
  template: PreviewTemplate,
  brand: BrandConfig,
  recipientName?: string | null,
): Promise<{ subject: string; html: string }> {
  const settings = await prisma.storeSettings.findUnique({ where: { shop } });
  const storeName =
    brand.senderName || (await getCachedShopName(shop).catch(() => null)) || shop.replace(".myshopify.com", "");

  if (template === "purchase_order") {
    return getPurchaseOrderEmailTemplate(await buildPreviewPurchaseOrder(shop, storeName), brand);
  }
  const data = await buildPreviewInventoryReport(shop, storeName, settings?.lowStockThreshold ?? 5);
  return getInventoryReportTemplate({ ...data, recipientName }, brand);
}
