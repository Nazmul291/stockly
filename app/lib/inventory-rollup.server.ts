import prisma from "../db.server";
import { Prisma } from "@prisma/client";

// Now that InventoryTracking has one row per variant, "product-level" status
// and counts have to be rolled up across a product's sibling variant rows.
// This module is the single place that classification logic lives, so the
// DB-driven and in-memory code paths (products-data.server.ts has both)
// always agree on what counts as "at risk".

export type RollupStatus = "in_stock" | "low_stock" | "out_of_stock" | "deactivated" | "requires_upgrade";

// Worst-case status across a product's variants:
// - "deactivated" only when every variant was manually turned off by the merchant.
// - "requires_upgrade" only when every variant was benched by plan-limit
//   enforcement (see plan-enforcement.ts) — distinct from "deactivated" so the
//   UI can tell "merchant turned this off" apart from "over the plan limit".
//   A product's variants are always moved between these together (grouped by
//   productId), so "every" is safe here — never a partial mix.
// - "out_of_stock" only when every other variant is out of stock — matches
//   the auto-hide semantics in webhooks.inventory.tsx (archiving only happens
//   when the whole product has nothing left to sell).
// - "low_stock" when any variant is low/out but not all are out.
// - "in_stock" otherwise.
export function classifyProductStatus(variantStatuses: string[]): RollupStatus {
  if (variantStatuses.length === 0) return "in_stock";
  if (variantStatuses.every((s) => s === "deactivated")) return "deactivated";
  if (variantStatuses.every((s) => s === "requires_upgrade")) return "requires_upgrade";

  const relevant = variantStatuses.filter((s) => s !== "deactivated" && s !== "requires_upgrade");
  if (relevant.every((s) => s === "out_of_stock")) return "out_of_stock";
  if (relevant.some((s) => s === "out_of_stock" || s === "low_stock")) return "low_stock";
  return "in_stock";
}

// Product-level status counts (dashboard tiles, analytics "stock health").
export async function rollupStatusCounts(shop: string): Promise<Map<RollupStatus, number>> {
  const rows = await prisma.$queryRaw<{ status: RollupStatus; count: number }[]>`
    SELECT status, COUNT(*)::int AS count FROM (
      SELECT product_id,
        CASE
          WHEN bool_and(inventory_status = 'deactivated') THEN 'deactivated'
          WHEN bool_and(inventory_status = 'requires_upgrade') THEN 'requires_upgrade'
          WHEN bool_and(inventory_status IN ('out_of_stock', 'deactivated', 'requires_upgrade')) THEN 'out_of_stock'
          WHEN bool_or(inventory_status IN ('out_of_stock', 'low_stock')) THEN 'low_stock'
          ELSE 'in_stock'
        END AS status
      FROM inventory_tracking
      WHERE shop = ${shop}
      GROUP BY product_id
    ) t
    GROUP BY status
  `;
  return new Map(rows.map((r) => [r.status, Number(r.count)]));
}

// Same product-level worst-case classification as rollupStatusCounts, split
// into two groups by whether the product carries the merchant-configured
// "Limited-Edition" tag (Enterprise's Core vs. Limited-Edition report). Tag
// match is case-insensitive and comma-token exact (not substring), so a tag
// like "limited" can't accidentally match "non-limited-edition".
export async function rollupStatusCountsByTagGroup(
  shop: string,
  tag: string,
): Promise<{ core: Map<RollupStatus, number>; limitedEdition: Map<RollupStatus, number> }> {
  const normalizedTag = tag.trim().toLowerCase();
  const rows = await prisma.$queryRaw<{ grp: "core" | "limited_edition"; status: RollupStatus; count: number }[]>`
    SELECT grp, status, COUNT(*)::int AS count FROM (
      SELECT product_id,
        CASE WHEN bool_or(',' || LOWER(COALESCE(tags, '')) || ',' LIKE '%,' || ${normalizedTag} || ',%')
             THEN 'limited_edition' ELSE 'core' END AS grp,
        CASE
          WHEN bool_and(inventory_status = 'deactivated') THEN 'deactivated'
          WHEN bool_and(inventory_status = 'requires_upgrade') THEN 'requires_upgrade'
          WHEN bool_and(inventory_status IN ('out_of_stock', 'deactivated', 'requires_upgrade')) THEN 'out_of_stock'
          WHEN bool_or(inventory_status IN ('out_of_stock', 'low_stock')) THEN 'low_stock'
          ELSE 'in_stock'
        END AS status
      FROM inventory_tracking
      WHERE shop = ${shop}
      GROUP BY product_id
    ) t
    GROUP BY grp, status
  `;
  const core = new Map<RollupStatus, number>();
  const limitedEdition = new Map<RollupStatus, number>();
  for (const r of rows) (r.grp === "core" ? core : limitedEdition).set(r.status, Number(r.count));
  return { core, limitedEdition };
}

// One representative row per at-risk product (its single worst variant) —
// used by the dashboard's "Products at Risk" widget and the digest email's
// at-risk list, so a product with several bad variants doesn't appear
// multiple times.
export async function atRiskRepresentativeRows(shop: string, limit: number, onlyMonitoringEnabled = false): Promise<{
  productId: bigint;
  productTitle: string | null;
  sku: string | null;
  currentQuantity: number;
  inventoryStatus: string;
  stockOutDays: number | null;
  imageUrl: string | null;
  imageAlt: string | null;
}[]> {
  const monitoringFilter = onlyMonitoringEnabled ? Prisma.sql`AND monitoring_enabled = true` : Prisma.empty;
  return prisma.$queryRaw`
    SELECT * FROM (
      SELECT DISTINCT ON (product_id)
        product_id AS "productId", product_title AS "productTitle", sku, current_quantity AS "currentQuantity", inventory_status AS "inventoryStatus", stock_out_days AS "stockOutDays", image_url AS "imageUrl", image_alt AS "imageAlt"
      FROM inventory_tracking
      WHERE shop = ${shop} AND inventory_status IN ('out_of_stock', 'low_stock') ${monitoringFilter}
      ORDER BY product_id,
        CASE inventory_status WHEN 'out_of_stock' THEN 0 WHEN 'low_stock' THEN 1 ELSE 2 END,
        current_quantity ASC
    ) t
    ORDER BY CASE "inventoryStatus" WHEN 'out_of_stock' THEN 0 WHEN 'low_stock' THEN 1 ELSE 2 END, "currentQuantity" ASC
    LIMIT ${limit}
  `;
}

// Distinct product count matching a filter — a product with N tracked
// variants must count once against the plan limit / "tracked" stat, not N times.
export async function countDistinctProducts(where: Prisma.InventoryTrackingWhereInput): Promise<number> {
  const groups = await prisma.inventoryTracking.groupBy({ by: ["productId"], where });
  return groups.length;
}

// Shared by every paginated-by-product-id query in this file and in
// dead-stock.server.ts: each of those runs a `COUNT(*) OVER()` windowed
// query (one round-trip for both the page and the total match count) and
// then needs this same null-safe extraction — `rows` is empty exactly when
// there's no match at all, not when the count happens to be zero, so `total`
// has to come from the first row rather than `rows.length`.
export function toPaginatedIds(rows: { product_id: bigint; total: bigint }[]): { productIds: bigint[]; total: number } {
  return {
    productIds: rows.map((r) => r.product_id),
    total: rows.length > 0 ? Number(rows[0].total) : 0,
  };
}

// Paginates distinct products by worst-case status (the same classification
// rollupStatusCounts uses), for the Products page's status-filter tabs — so
// a tab's results always match the dashboard tile counts. Returns the total
// matching-product count alongside the page via a window function, avoiding
// a second round-trip.
export async function paginatedProductIdsByStatus(
  shop: string,
  filter: RollupStatus | "tracked",
  search: string,
  skip: number,
  take: number,
): Promise<{ productIds: bigint[]; total: number }> {
  const searchFilter = search ? Prisma.sql`AND product_title ILIKE ${"%" + search + "%"}` : Prisma.empty;
  const statusFilter =
    filter === "tracked" ? Prisma.sql`status NOT IN ('deactivated', 'requires_upgrade')` : Prisma.sql`status = ${filter}`;

  const rows = await prisma.$queryRaw<{ product_id: bigint; total: bigint }[]>`
    SELECT product_id, COUNT(*) OVER()::bigint AS total FROM (
      SELECT product_id,
        CASE
          WHEN bool_and(inventory_status = 'deactivated') THEN 'deactivated'
          WHEN bool_and(inventory_status = 'requires_upgrade') THEN 'requires_upgrade'
          WHEN bool_and(inventory_status IN ('out_of_stock', 'deactivated', 'requires_upgrade')) THEN 'out_of_stock'
          WHEN bool_or(inventory_status IN ('out_of_stock', 'low_stock')) THEN 'low_stock'
          ELSE 'in_stock'
        END AS status
      FROM inventory_tracking
      WHERE shop = ${shop} ${searchFilter}
      GROUP BY product_id
    ) t
    WHERE ${statusFilter}
    ORDER BY product_id ASC
    LIMIT ${take} OFFSET ${skip}
  `;

  return toPaginatedIds(rows);
}

// Paginates distinct critical products (out_of_stock or low_stock) sorted by
// urgency (runout days ascending, velocity descending, current quantity ascending)
// for the Products page's "Critical" filter tab.
export async function paginatedCriticalProductIds(
  shop: string,
  search: string,
  skip: number,
  take: number,
): Promise<{ productIds: bigint[]; total: number }> {
  const searchFilter = search ? Prisma.sql`AND product_title ILIKE ${"%" + search + "%"}` : Prisma.empty;

  const rows = await prisma.$queryRaw<{ product_id: bigint; total: bigint }[]>`
    SELECT product_id, COUNT(*) OVER()::bigint AS total FROM (
      SELECT 
        product_id,
        MIN(current_quantity) AS min_qty,
        COALESCE(MIN(stock_out_days), 999) AS min_stock_out_days,
        COALESCE(MAX(COALESCE(manual_daily_sales, avg_daily_sales)), 0) AS max_sales
      FROM inventory_tracking
      WHERE shop = ${shop}
        AND inventory_status IN ('out_of_stock', 'low_stock')
        AND inventory_status NOT IN ('deactivated', 'requires_upgrade')
        ${searchFilter}
      GROUP BY product_id
    ) t
    ORDER BY 
      CASE 
        WHEN min_qty <= 0 AND max_sales > 0 THEN 0
        WHEN min_stock_out_days <= 3 AND max_sales > 0 THEN 1
        WHEN min_qty <= 0 THEN 2
        ELSE 3
      END ASC,
      min_stock_out_days ASC,
      max_sales DESC,
      min_qty ASC
    LIMIT ${take} OFFSET ${skip}
  `;

  return toPaginatedIds(rows);
}

// Returns the top critical items formatted for the daily inventory report email,
// ranked by stockout risk and sales velocity.
export async function getTopCriticalReportItems(shop: string, limit = 10): Promise<{
  criticalItems: Array<{
    productTitle: string | null;
    variantTitle?: string | null;
    sku: string | null;
    currentQuantity: number | null;
    reorderPoint?: number | null;
    imageUrl?: string | null;
    productUrl?: string | null;
    statusLabel?: string | null;
    urgencyLabel?: string | null;
  }>;
  totalCritical: number;
  outOfStockCount: number;
  lowStockCount: number;
}> {
  const counts = await rollupStatusCounts(shop);
  const outOfStockCount = counts.get("out_of_stock") ?? 0;
  const lowStockCount = counts.get("low_stock") ?? 0;
  const totalCritical = outOfStockCount + lowStockCount;

  // Query top critical representative variant rows
  const rows = await prisma.$queryRaw<Array<{
    productId: bigint;
    productTitle: string | null;
    variantTitle: string | null;
    sku: string | null;
    currentQuantity: number;
    inventoryStatus: string;
    stockOutDays: number | null;
    avgDailySales: number | null;
    manualDailySales: number | null;
    imageUrl: string | null;
  }>>`
    SELECT * FROM (
      SELECT DISTINCT ON (product_id)
        product_id AS "productId",
        product_title AS "productTitle",
        variant_title AS "variantTitle",
        sku,
        current_quantity AS "currentQuantity",
        inventory_status AS "inventoryStatus",
        stock_out_days AS "stockOutDays",
        avg_daily_sales AS "avgDailySales",
        manual_daily_sales AS "manualDailySales",
        image_url AS "imageUrl"
      FROM inventory_tracking
      WHERE shop = ${shop} 
        AND inventory_status IN ('out_of_stock', 'low_stock')
        AND inventory_status NOT IN ('deactivated', 'requires_upgrade')
      ORDER BY product_id,
        CASE inventory_status WHEN 'out_of_stock' THEN 0 WHEN 'low_stock' THEN 1 ELSE 2 END,
        current_quantity ASC
    ) t
    ORDER BY 
      CASE 
        WHEN "currentQuantity" <= 0 AND COALESCE("manualDailySales", "avgDailySales", 0) > 0 THEN 0
        WHEN COALESCE("stockOutDays", 999) <= 3 AND COALESCE("manualDailySales", "avgDailySales", 0) > 0 THEN 1
        WHEN "currentQuantity" <= 0 THEN 2
        ELSE 3
      END ASC,
      COALESCE("stockOutDays", 999) ASC,
      COALESCE("manualDailySales", "avgDailySales", 0) DESC,
      "currentQuantity" ASC
    LIMIT ${limit}
  `;

  const cleanShop = shop.replace(".myshopify.com", "");

  const criticalItems = rows.map((r) => {
    const isOut = r.currentQuantity <= 0;
    const dailyVelocity = r.manualDailySales ?? r.avgDailySales ?? 0;

    let urgencyLabel = "Attention Needed";
    if (isOut && dailyVelocity > 0) {
      urgencyLabel = "High Demand";
    } else if (r.stockOutDays != null && r.stockOutDays <= 2 && dailyVelocity > 0) {
      urgencyLabel = "~1-2 Days Left";
    } else if (r.stockOutDays != null && r.stockOutDays <= 7) {
      urgencyLabel = `~${r.stockOutDays} Days Left`;
    } else if (isOut) {
      urgencyLabel = "Sold Out";
    }

    return {
      productTitle: r.productTitle,
      variantTitle: r.variantTitle,
      sku: r.sku,
      currentQuantity: r.currentQuantity,
      imageUrl: r.imageUrl,
      productUrl: `https://${shop}/admin/products/${r.productId}`,
      statusLabel: isOut ? "Sold Out" : `${r.currentQuantity} Left`,
      urgencyLabel,
    };
  });

  return {
    criticalItems,
    totalCritical,
    outOfStockCount,
    lowStockCount,
  };
}
