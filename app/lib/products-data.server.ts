import prisma from "../db.server";
import { getMaxProducts, canUseFeature } from "./plan-limits";
import { getCachedSession } from "./shop-cache.server";
import { syncState } from "./sync-state.server";
import { classifyProductStatus, countDistinctProducts, paginatedProductIdsByStatus, paginatedCriticalProductIds } from "./inventory-rollup.server";
import type { RollupStatus } from "./inventory-rollup.server";
import { paginatedDeadStockProductIds } from "./dead-stock.server";
import type { ProductRow, VariantStatusRow } from "../components/products/ProductEditModal";
import type { InventoryTracking } from "@prisma/client";
import type { AdminApiContext } from "@shopify/shopify-app-react-router/server";

type ProductsQueryVariantEdge = {
  node: {
    sku: string | null;
    inventoryQuantity: number | null;
    inventoryItem: { id: string; tracked: boolean } | null;
  };
};
type ProductsQueryEdge = {
  node: {
    id: string;
    title: string;
    status: string;
    featuredMedia: { preview: { image: { url: string; altText: string | null } | null } | null } | null;
    variants: { edges: ProductsQueryVariantEdge[] };
  };
};
type ProductsQueryResponse = {
  data?: {
    products: { edges: ProductsQueryEdge[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } };
  };
};

const PRODUCTS_GRAPHQL = `
  query getProducts($first: Int!, $after: String, $query: String) {
    products(first: $first, after: $after, query: $query) {
      edges {
        node {
          id title status
          featuredMedia { preview { image { url altText } } }
          variants(first: 100) {
            edges {
              node {
                sku inventoryQuantity
                inventoryItem { id tracked }
              }
            }
          }
        }
      }
      pageInfo { hasNextPage endCursor }
    }
  }
`;

const STATUS_FILTERS = new Set(["out_of_stock", "low_stock", "in_stock"]);
// Filters answered straight from the DB (see the loadProductsData branch
// below) — "all" (every tracked product) and "dead_stock" join the plain
// status filters here so that branch's guard is a single Set lookup instead
// of an `||` chain repeating "all"/"dead_stock" as separate literals.
const DB_FILTERS = new Set([...STATUS_FILTERS, "all", "dead_stock", "critical"]);

export type ProductsData = {
  shop: string;
  plan: string;
  // null means unlimited (Enterprise). Infinity itself can't cross the SSE
  // wire — JSON.stringify(Infinity) silently serializes to `null` already,
  // so this makes that the explicit, intentional representation instead of
  // an accident the client has to guess about.
  maxProducts: number | null;
  trackedCount: number;
  threshold: number;
  products: ProductRow[];
  pageInfo: { hasNextPage: boolean; endCursor: string | null };
  syncRunning: boolean;
  lastSyncCompletedAt: string | null;
  lastSyncCount: number | null;
  autoHideEnabled: boolean;
  autoRepublishEnabled: boolean;
  supplierLeadTimeDays: number;
  monitoringFilter: string;
  monitoringCollectionId: string | null;
  monitoringTags: string | null;
  suppliers: { id: string; name: string }[];
};

// Assembles a product-level row from its sibling variant tracking rows —
// shared by both branches below so the "all" tab and the status-filter tabs
// always agree on what a product's rolled-up status/quantity looks like.
// imageUrl/imageAlt/shopifyStatus can be overridden with fresher live-Shopify
// data where available (the live-paginated branch has it; the DB-only branch
// doesn't need to call Shopify at all).
export function buildTrackedProductRow(
  productId: string,
  rows: InventoryTracking[],
  overrides?: { imageUrl?: string | null; imageAlt?: string | null; shopifyStatus?: string },
  suppliersById?: Map<string, string>,
): ProductRow {
  const first = rows[0];
  const statuses = rows.map((r) => r.inventoryStatus as string);
  const stockOutDaysValues = rows.map((r) => r.stockOutDays).filter((d): d is number => d != null);
  // avgDailySales/manualDailySales are already product-level: Shopify order
  // line items only carry a product id (not a variant id), so velocity.server.ts
  // can only compute one rate per product and writes that same value onto every
  // variant's row (same for manualDailySales, set identically across variants by
  // app.products.$productId.tsx). So any row's value already represents the
  // whole product — summing across rows would multiply it by variant count.

  const variants: VariantStatusRow[] = rows.map((r) => ({
    id: r.id,
    variantId: r.variantId.toString(),
    variantTitle: r.variantTitle,
    sku: r.sku,
    currentQuantity: r.currentQuantity,
    inventoryStatus: r.inventoryStatus as string,
    stockOutDays: r.stockOutDays,
    expectedRestockDate: r.expectedRestockDate?.toISOString().slice(0, 10) ?? null,
  }));

  return {
    id: first.id,
    productId,
    productTitle: first.productTitle ?? "Unknown",
    sku: rows.length === 1 ? first.sku : null,
    currentQuantity: rows.reduce((sum, r) => sum + r.currentQuantity, 0),
    inventoryStatus: classifyProductStatus(statuses),
    isHidden: first.isHidden,
    isTracked: true,
    monitoringEnabled: first.monitoringEnabled,
    imageUrl: overrides?.imageUrl ?? first.imageUrl,
    imageAlt: overrides?.imageAlt ?? first.imageAlt ?? first.productTitle ?? "Product",
    shopifyStatus: overrides?.shopifyStatus ?? "ACTIVE",
    inventoryItemId: null,
    stockOutDays: stockOutDaysValues.length > 0 ? Math.min(...stockOutDaysValues) : null,
    avgDailySales: first.manualDailySales ?? first.avgDailySales ?? null,
    manualDailySales: first.manualDailySales ?? null,
    expectedRestockDate: first.expectedRestockDate?.toISOString().slice(0, 10) ?? null,
    supplierId: first.supplierId,
    supplierName: first.supplierId ? suppliersById?.get(first.supplierId) ?? null : null,
    supplierUrl: first.supplierUrl ?? null,
    lastOrderType: first.lastOrderType ?? (first.supplierUrl ? "platform" : "direct"),
    lastPlatformName: first.lastPlatformName ?? null,
    lastCurrency: first.lastCurrency ?? null,
    unitCost: first.unitCost ?? null,
    variants,
    variantCount: rows.length,
    variantsAtRiskCount: statuses.filter((s) => s === "low_stock" || s === "out_of_stock").length,
  };
}

export async function loadProductsData({ admin, shop, search, after, filter: rawFilter }: {
  admin: AdminApiContext; shop: string; search: string; after: string | null; filter: string;
}): Promise<ProductsData> {
  // "tracked" was the "All Products" tab's filter value before it was
  // renamed to "all" — normalized here so a stale bookmark/browser-history
  // entry from before that rename still gets the tracked-only list it used
  // to, instead of silently falling through to the unfiltered live-Shopify
  // branch at the bottom of this function.
  const filter = rawFilter === "tracked" ? "all" : rawFilter;
  const pageSize = 50;

  // storeSession fetched first so the supplier query below can be skipped
  // entirely for plans that can never use it, instead of unconditionally
  // querying suppliers on every products-page load regardless of plan.
  const storeSession = await getCachedSession(shop);
  const plan = storeSession?.plan ?? "none";
  const canManageSupplier = canUseFeature(plan, "purchaseOrders");

  const [settings, shopSyncState, supplierRows] = await Promise.all([
    prisma.storeSettings.findUnique({ where: { shop } }),
    syncState.get(shop),
    canManageSupplier
      ? prisma.supplier.findMany({ where: { shop }, select: { id: true, name: true }, orderBy: { name: "asc" } })
      : Promise.resolve([]),
  ]);

  const maxProductsRaw = getMaxProducts(plan);
  const maxProducts = Number.isFinite(maxProductsRaw) ? maxProductsRaw : null;
  const threshold = settings?.lowStockThreshold ?? 5;
  const suppliersById = new Map(supplierRows.map((s) => [s.id, s.name]));

  // Status/all/dead-stock filters are answered straight from the DB — it
  // holds the status (and now the cached image) for every tracked product
  // regardless of catalog size, whereas the Shopify products() query below
  // only returns one page at a time. Filtering that single page client-side
  // (as this used to do) made the counts depend on which page Shopify
  // happened to return, e.g. showing "0 out of stock" when the true
  // out-of-stock products just weren't on the fetched page. No live Shopify
  // call is needed here at all: the webhook handlers delete a row the moment
  // a product leaves ACTIVE, so any row still present in inventoryTracking is
  // guaranteed to be active, and imageUrl/imageAlt are kept in sync by sync +
  // the product webhooks.
  //
  // "all" means every *tracked* product (not-tracked products are their own
  // tab) — it reuses paginatedProductIdsByStatus's "tracked" classification,
  // which is "not deactivated / not benched by plan limits" rather than a
  // literal status. Pagination happens on distinct products (via
  // paginatedProductIdsByStatus, which applies the same worst-case-per-product
  // classification used for the dashboard tiles), not on tracking rows — a
  // product with several variants must count once, not once per variant.
  if (DB_FILTERS.has(filter)) {
    const skip = after ? parseInt(after, 10) : 0;

    let productIds: bigint[];
    let total: number;
    if (filter === "dead_stock") {
      // Gated before the query, not just in the toolbar's tab list — a
      // downgraded shop hitting this filter directly via URL must not get a
      // dead-stock page back just because the tab happens to be hidden.
      const canDeadStock = canUseFeature(plan, "deadStockAlerts");
      ({ productIds, total } = canDeadStock
        ? await paginatedDeadStockProductIds(shop, settings?.deadStockThresholdDays ?? 60, search, skip, pageSize)
        : { productIds: [], total: 0 });
    } else if (filter === "critical") {
      ({ productIds, total } = await paginatedCriticalProductIds(shop, search, skip, pageSize));
    } else {
      ({ productIds, total } = await paginatedProductIdsByStatus(shop, filter === "all" ? "tracked" : (filter as RollupStatus), search, skip, pageSize));
    }

    const [rows, trackedCountDb] = await Promise.all([
      productIds.length > 0
        ? prisma.inventoryTracking.findMany({ where: { shop, productId: { in: productIds } } })
        : Promise.resolve([]),
      countDistinctProducts({ shop, inventoryStatus: { notIn: ["deactivated", "requires_upgrade"] } }),
    ]);

    const rowsByProduct = new Map<string, InventoryTracking[]>();
    for (const r of rows) {
      const key = r.productId.toString();
      if (!rowsByProduct.has(key)) rowsByProduct.set(key, []);
      rowsByProduct.get(key)!.push(r);
    }

    const products: ProductRow[] = productIds
      .map((pid) => rowsByProduct.get(pid.toString()))
      .filter((rowsForProduct): rowsForProduct is InventoryTracking[] => !!rowsForProduct && rowsForProduct.length > 0)
      .map((rowsForProduct) => buildTrackedProductRow(rowsForProduct[0].productId.toString(), rowsForProduct, undefined, suppliersById));

    const nextSkip = skip + productIds.length;
    return {
      shop, plan, maxProducts, trackedCount: trackedCountDb, threshold, products,
      pageInfo: { hasNextPage: nextSkip < total, endCursor: nextSkip < total ? String(nextSkip) : null },
      syncRunning: shopSyncState?.running ?? false,
      lastSyncCompletedAt: shopSyncState?.completedAt?.toISOString() ?? null,
      lastSyncCount: shopSyncState?.syncedCount ?? null,
      autoHideEnabled: settings?.autoHideEnabled ?? false,
      autoRepublishEnabled: settings?.autoRepublishEnabled ?? false,
      supplierLeadTimeDays: settings?.supplierLeadTimeDays ?? 7,
      monitoringFilter: settings?.monitoringFilter ?? "all",
      monitoringCollectionId: settings?.monitoringCollectionId ?? null,
      monitoringTags: settings?.monitoringTags ?? null,
      suppliers: supplierRows,
    };
  }

  let shopifyEdges: ProductsQueryEdge[] = [];
  let pageInfo = { hasNextPage: false, endCursor: null as string | null };

  try {
    const shopifyQuery = search ? `status:active AND title:*${search}*` : "status:active";
    const gqlResponse = await admin.graphql(PRODUCTS_GRAPHQL, {
      variables: { first: pageSize, after, query: shopifyQuery },
    });
    const gqlJson: ProductsQueryResponse = await gqlResponse.json();
    const productsData = gqlJson.data?.products;
    if (productsData) {
      shopifyEdges = productsData.edges;
      pageInfo = { hasNextPage: productsData.pageInfo.hasNextPage, endCursor: productsData.pageInfo.endCursor };
    }
  } catch {
    // Fall back gracefully
  }

  const productIds = shopifyEdges.map((e) => BigInt(e.node.id.split("/").pop() as string));
  const [trackingRecords, trackedCount] = await Promise.all([
    productIds.length > 0
      ? prisma.inventoryTracking.findMany({ where: { shop, productId: { in: productIds } } })
      : Promise.resolve([]),
    countDistinctProducts({ shop, inventoryStatus: { not: "deactivated" } }),
  ]);

  const trackingMap = new Map<string, InventoryTracking[]>();
  for (const t of trackingRecords) {
    const key = t.productId.toString();
    if (!trackingMap.has(key)) trackingMap.set(key, []);
    trackingMap.get(key)!.push(t);
  }

  const allProducts = shopifyEdges.map((e) => {
    const p = e.node;
    const productId = p.id.split("/").pop() as string;
    const trackingRows = trackingMap.get(productId) ?? [];

    let totalQty = 0;
    const skus: string[] = [];
    let allVariantsUntracked = true;

    for (const ve of p.variants.edges) {
      const v = ve.node;
      if (v.inventoryItem?.tracked !== false) allVariantsUntracked = false;
      totalQty += v.inventoryQuantity ?? 0;
      if (v.sku) skus.push(v.sku);
    }

    const imageUrl: string | null = p.featuredMedia?.preview?.image?.url ?? null;
    const imageAlt: string = p.featuredMedia?.preview?.image?.altText ?? (p.title as string);
    const shopifyStatus: string = p.status;

    if (allVariantsUntracked) {
      return {
        id: trackingRows[0]?.id ?? productId,
        productId,
        productTitle: trackingRows[0]?.productTitle ?? (p.title as string),
        sku: trackingRows[0]?.sku ?? (skus.join(", ") || null),
        currentQuantity: 0,
        inventoryStatus: "not_tracked" as string,
        isHidden: false,
        isTracked: false,
        monitoringEnabled: false,
        imageUrl,
        imageAlt,
        shopifyStatus,
        inventoryItemId: null as string | null,
      };
    }

    if (trackingRows.length > 0) {
      return buildTrackedProductRow(productId, trackingRows, { imageUrl, imageAlt, shopifyStatus }, suppliersById);
    }

    return {
      id: productId,
      productId,
      productTitle: p.title as string,
      sku: skus.join(", ") || null,
      currentQuantity: totalQty,
      inventoryStatus: "not_tracked" as string,
      isHidden: false,
      isTracked: false,
      monitoringEnabled: false,
      imageUrl,
      imageAlt,
      shopifyStatus,
      inventoryItemId: null as string | null,
    };
  });

  // Status/all/dead-stock filters are handled by the DB-driven branch above
  // and return early — only "not_tracked" (plus title search) falls through
  // to here, since discovering untracked products means asking Shopify
  // directly rather than the DB, which only ever holds tracked rows.
  const products = filter === "not_tracked" ? allProducts.filter((p) => !p.isTracked) : allProducts;

  return {
    shop, plan, maxProducts, trackedCount, threshold, products: products as ProductRow[], pageInfo,
    syncRunning: shopSyncState?.running ?? false,
    lastSyncCompletedAt: shopSyncState?.completedAt?.toISOString() ?? null,
    lastSyncCount: shopSyncState?.syncedCount ?? null,
    autoHideEnabled: settings?.autoHideEnabled ?? false,
    autoRepublishEnabled: settings?.autoRepublishEnabled ?? false,
    supplierLeadTimeDays: settings?.supplierLeadTimeDays ?? 7,
    monitoringFilter: settings?.monitoringFilter ?? "all",
    monitoringCollectionId: settings?.monitoringCollectionId ?? null,
    monitoringTags: settings?.monitoringTags ?? null,
    suppliers: supplierRows,
  };
}
