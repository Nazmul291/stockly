import prisma from "../db.server";
import type { AdminApiContext } from "@shopify/shopify-app-react-router/server";
import { syncState } from "./sync-state.server";
import { computeKinematicMetrics } from "./kinematic-forecast";
import { gapFillDailySales } from "./sales-history.server";

type OrdersQueryResponse = {
  data?: {
    orders: {
      edges: Array<{
        node: {
          createdAt?: string;
          lineItems: {
            edges: Array<{ node: { quantity: number; product: { legacyResourceId: string } | null } }>;
          } | null;
        };
      }>;
      pageInfo: { hasNextPage: boolean; endCursor: string | null };
    };
  };
  extensions?: { cost?: { throttleStatus?: { currentlyAvailable: number; restoreRate: number } } };
};

const ORDERS_QUERY = `
  query GetOrderItems($query: String!, $after: String) {
    orders(first: 250, query: $query, after: $after) {
      edges {
        node {
          createdAt
          lineItems(first: 100) {
            edges {
              node {
                quantity
                product { legacyResourceId }
              }
            }
          }
        }
      }
      pageInfo { hasNextPage endCursor }
    }
  }
`;

const WINDOW_DAYS = 30;
const MAX_ORDERS = 2000;

/**
 * Fetches the last 30 days of orders from Shopify and computes the AI projected
 * kinematic velocity (dynamicVelocity) for each product. This serves as the
 * single source of truth across the entire app.
 */
export async function calcSalesVelocity(
  admin: AdminApiContext,
): Promise<Map<string, number>> {
  const since = new Date(Date.now() - WINDOW_DAYS * 24 * 60 * 60 * 1000);
  const queryStr = `created_at:>'${since.toISOString()}' -status:cancelled`;

  const unitsByDateByProduct = new Map<string, Map<string, number>>();
  let cursor: string | null = null;
  let total = 0;

  while (total < MAX_ORDERS) {
    const res = await admin.graphql(ORDERS_QUERY, {
      variables: { query: queryStr, ...(cursor ? { after: cursor } : {}) },
    });
    const json: OrdersQueryResponse = await res.json();

    const throttle = json.extensions?.cost?.throttleStatus;
    if (throttle && throttle.currentlyAvailable < throttle.restoreRate * 1.5) {
      const needed = throttle.restoreRate * 1.5 - throttle.currentlyAvailable;
      await new Promise((r) => setTimeout(r, Math.ceil((needed / throttle.restoreRate) * 1000)));
    }

    const page = json.data?.orders;
    if (!page) break;

    for (const { node: order } of page.edges) {
      const dateStr = order.createdAt ? order.createdAt.slice(0, 10) : "";
      for (const { node: item } of order.lineItems?.edges ?? []) {
        const pid: string | undefined = item.product?.legacyResourceId;
        if (pid && item.quantity > 0) {
          let dateMap = unitsByDateByProduct.get(pid);
          if (!dateMap) {
            dateMap = new Map<string, number>();
            unitsByDateByProduct.set(pid, dateMap);
          }
          dateMap.set(dateStr, (dateMap.get(dateStr) ?? 0) + item.quantity);
        }
      }
      total++;
    }

    if (!page.pageInfo.hasNextPage) break;
    cursor = page.pageInfo.endCursor;
  }

  const velocity = new Map<string, number>();
  for (const [pid, dateMap] of unitsByDateByProduct) {
    const daily = gapFillDailySales(dateMap, WINDOW_DAYS);
    const dailyUnits = daily.map((d) => d.units);
    const metrics = computeKinematicMetrics(dailyUnits, 0);
    velocity.set(pid, metrics.dynamicVelocity);
  }
  return velocity;
}

export function computeStockOutDays(qty: number, avgDailySales: number | null | undefined): number | null {
  if (!avgDailySales || avgDailySales <= 0) return null;
  if (qty <= 0) return 0;
  return Math.min(999, Math.ceil(qty / avgDailySales));
}

// Recomputes every tracked variant's avgDailySales/stockOutDays for a shop in
// one pass — the shared implementation behind both the manual "Sync" action
// and the daily velocity cron (see workers/inventory-buffer.worker.ts).
// Reads current rows from the DB rather than taking a caller-supplied list,
// so both callers get identical behavior without duplicating the update loop.
export async function refreshShopVelocity(shop: string, admin: AdminApiContext): Promise<{ updatedProducts: number }> {
  const velocity = await calcSalesVelocity(admin);
  const rows = await prisma.inventoryTracking.findMany({
    where: { shop },
    select: { id: true, productId: true, currentQuantity: true, zeroSalesSinceAt: true, manualDailySales: true },
  });
  if (rows.length === 0) return { updatedProducts: 0 };

  const now = new Date();
  const CHUNK = 100;
  for (let i = 0; i < rows.length; i += CHUNK) {
    const chunk = rows.slice(i, i + CHUNK);
    await prisma.$transaction(
      chunk.map((r) => {
        // A product absent from the map had zero orders in the window — that's
        // written explicitly (not skipped) so a product that's gone dead
        // actually reflects that instead of keeping a stale number from the
        // last time it sold.
        const avg = velocity.get(r.productId.toString()) ?? 0;
        const effectiveVelocity = r.manualDailySales ?? avg;
        // Dead-stock detection (Enterprise reporting): preserve the original
        // transition-to-zero timestamp across repeated zero readings rather
        // than resetting it every sync, so "days since zero sales" actually
        // measures elapsed time. Cleared the instant velocity recovers.
        const zeroSalesSinceAt = avg > 0 ? null : (r.zeroSalesSinceAt ?? now);
        return prisma.inventoryTracking.update({
          where: { id: r.id },
          data: {
            avgDailySales: avg,
            velocityUpdatedAt: now,
            stockOutDays: computeStockOutDays(r.currentQuantity, effectiveVelocity),
            zeroSalesSinceAt,
          },
        });
      }),
    );
  }

  return { updatedProducts: new Set(rows.map((r) => r.productId.toString())).size };
}

/**
 * Re-syncs a single product directly from Shopify:
 * 1. Pulls live variants, inventory levels across locations, SKU, costs, and tracking status.
 * 2. Recalculates exact 30-day historical sales velocity (avgDailySales) from Shopify orders.
 * 3. Computes days left until stockout (stockOutDays).
 * 4. Upserts inventoryTracking rows in database, recovering any lost or desynced data.
 */
export async function syncSingleProduct(
  shop: string,
  admin: AdminApiContext,
  productId: string,
): Promise<{ success: boolean; variantsSynced: number; avgDailySales: number; productTitle: string }> {
  const PRODUCT_FULL_QUERY = `
    query GetProductForSync($id: ID!) {
      product(id: $id) {
        id
        title
        status
        isGiftCard
        productType
        featuredMedia { preview { image { url altText } } }
        variants(first: 100) {
          edges {
            node {
              id
              title
              sku
              inventoryQuantity
              image { url }
              inventoryItem {
                id
                tracked
                requiresShipping
                unitCost { amount }
                inventoryLevels(first: 20) {
                  edges {
                    node {
                      location { id name }
                      quantities(names: ["available"]) { name quantity }
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  `;

  const [prodRes, velocityMap, settings] = await Promise.all([
    admin.graphql(PRODUCT_FULL_QUERY, { variables: { id: `gid://shopify/Product/${productId}` } }),
    calcSalesVelocity(admin),
    prisma.storeSettings.findUnique({ where: { shop } }),
  ]);

  const prodJson = await prodRes.json();
  const product = prodJson.data?.product;
  if (!product) throw new Error("Product not found in Shopify catalog");

  const productIdClean = product.id.split("/").pop() || productId;
  const featuredImage = product.featuredMedia?.preview?.image?.url || null;
  const featuredAlt = product.featuredMedia?.preview?.image?.altText || null;
  const threshold = settings?.lowStockThreshold ?? 5;

  const existingRows = await prisma.inventoryTracking.findMany({
    where: { shop, productId: BigInt(productIdClean) },
    select: { variantId: true, manualDailySales: true },
  });
  const manualSalesMap = new Map(existingRows.map((r) => [r.variantId.toString(), r.manualDailySales]));

  const avgSales = velocityMap.get(productIdClean) ?? 0;
  let variantsSynced = 0;

  const edges = product.variants?.edges ?? [];
  for (const { node: v } of edges) {
    const variantId = v.id.split("/").pop() || v.id;
    const inventoryItemId = v.inventoryItem?.id?.split("/").pop() || null;
    const isTracked = v.inventoryItem?.tracked === true;
    const unitCostNum = parseFloat(v.inventoryItem?.unitCost?.amount ?? "");
    const unitCost = isNaN(unitCostNum) ? null : unitCostNum;

    // Calculate total available inventory across locations
    const levels = v.inventoryItem?.inventoryLevels?.edges ?? [];
    let qty = v.inventoryQuantity ?? 0;
    if (levels.length > 0) {
      qty = levels.reduce((sum: number, le: any) => {
        const avail = (le.node.quantities ?? []).find((q: any) => q.name === "available");
        return sum + (avail?.quantity ?? 0);
      }, 0);
    }

    const inventoryStatus: "in_stock" | "low_stock" | "out_of_stock" =
      qty <= 0 ? "out_of_stock" : qty <= threshold ? "low_stock" : "in_stock";

    const manualSales = manualSalesMap.get(variantId) ?? null;
    const effectiveSales = manualSales ?? avgSales;
    const stockOutDays = computeStockOutDays(qty, effectiveSales);

    await prisma.inventoryTracking.upsert({
      where: {
        shop_variantId: { shop, variantId: BigInt(variantId) },
      },
      create: {
        shop,
        productId: BigInt(productIdClean),
        variantId: BigInt(variantId),
        productTitle: product.title,
        variantTitle: v.title !== "Default Title" ? v.title : null,
        sku: v.sku || null,
        imageUrl: v.image?.url || featuredImage,
        imageAlt: featuredAlt,
        currentQuantity: qty,
        inventoryStatus,
        monitoringEnabled: isTracked,
        avgDailySales: avgSales,
        stockOutDays,
        velocityUpdatedAt: new Date(),
        unitCost,
      },
      update: {
        productTitle: product.title,
        variantTitle: v.title !== "Default Title" ? v.title : null,
        sku: v.sku || null,
        imageUrl: v.image?.url || featuredImage,
        imageAlt: featuredAlt,
        currentQuantity: qty,
        inventoryStatus,
        monitoringEnabled: isTracked,
        avgDailySales: avgSales,
        stockOutDays,
        velocityUpdatedAt: new Date(),
        ...(unitCost != null ? { unitCost } : {}),
      },
    });

    variantsSynced++;
  }

  await syncState.recordProductSynced(shop).catch(() => {});

  return { success: true, variantsSynced, avgDailySales: avgSales, productTitle: product.title };
}

