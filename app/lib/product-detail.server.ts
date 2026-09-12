import type { AdminApiContext } from "@shopify/shopify-app-react-router/server";
import prisma from "../db.server";
import { getCachedSettings } from "./shop-cache.server";
import { canUseFeature } from "./plan-limits";
import { getVariantLocationsForPicker, getVariantPricing, type VariantLocationLevel, type VariantPricing } from "./purchase-order.server";
import { computeStockOutDays } from "./velocity.server";
import { storeForecastParams, computeReorderTargets, type ForecastParams } from "./forecast-mode";
import { parsePricingRuleConfig, type PricingRuleType } from "./pricing-rules.server";
import { buildTrackedProductRow } from "./products-data.server";
import { PRODUCT_INVENTORY_QUERY, PRODUCT_METAFIELDS_QUERY } from "./graphql";
import { realVariantTitle } from "./variant-display";
import type { ProductRow, VariantStatusRow } from "../components/products/ProductEditModal";
import { Prisma, type PurchaseOrderStatus, type TransferStatus } from "@prisma/client";

export type ProductDetailVariantForPo = {
  variantId: string;
  variantTitle: string | null;
  sku: string | null;
  currentQuantity: number;
  suggestedQuantity: number;
  unitCost: number | null;
  lastUnitCost?: number | null;
  lastCurrency?: string | null;
  // Live from Shopify (see getVariantPricing) — null only if that lookup
  // failed, in which case the Create Purchase Order card's Price column is
  // just left blank for that variant.
  price: string | null;
  compareAtPrice: string | null;
  // One entry per *shop* location (not just ones this variant already has
  // inventory tracked at) so the Create Purchase Order card can target any
  // location as a destination — see getVariantLocationsForPicker. Empty only
  // if the live Shopify lookup itself failed, in which case the card falls
  // back to one plain quantity field per variant with no location choice.
  locations: { locationId: string; locationName: string; available: number }[];
};

export type ProductHistoryEntry =
  | {
      type: "alert";
      at: string;
      alertType: string | null;
      quantityAtAlert: number | null;
      variantTitle: string | null;
    }
  | {
      type: "po";
      at: string;
      event: "created" | "sent" | "ordered" | "received";
      poId: string;
      poNumber: number;
      status: PurchaseOrderStatus;
      supplierName: string;
      quantityOrdered: number;
      quantityReceived: number;
      variantTitle: string | null;
    }
  | {
      type: "transfer";
      at: string;
      event: "created" | "shipped" | "received";
      transferId: string;
      transferNumber: string;
      status: TransferStatus;
      originLocationName: string;
      destinationLocationName: string;
      quantityTransfer: number;
      quantityReceived: number;
      variantTitle: string | null;
    };

export type ProductTransferRow = {
  id: string;
  transferNumber: string;
  status: TransferStatus;
  originLocationName: string;
  destinationLocationName: string;
  carrier: string | null;
  trackingNumber: string | null;
  trackingUrl: string | null;
  quantityTransfer: number;
  quantityReceived: number;
  createdAt: string;
};

export type ProductPurchaseOrderLineItemRow = {
  id: string;
  variantId: string;
  variantTitle: string | null;
  sku: string | null;
  quantityOrdered: number;
  quantityReceived: number;
  quantityDamaged: number;
  quantityDefective: number;
  quantityWrongItem: number;
  quantityMissing: number;
  quantityRejected: number;
  rejectionNote: string | null;
  unitCost: number | null;
  // Set when this line already has a fixed destination from creation time
  // (the product-detail page's per-location Create Purchase Order flow) —
  // when set, receiving shows this as plain text instead of a picker.
  locationId: string | null;
  locationName: string | null;
  // Only used (and only populated) when locationId is null — a variant
  // stocked at more than one location needs the merchant to pick which one
  // received the shipment (see receivePurchaseOrderItems for why this can't
  // be guessed).
  locations: { id: string; name: string; available: number }[];
};

export type ProductPurchaseOrderRow = {
  id: string;
  poNumber: number;
  status: PurchaseOrderStatus;
  orderType?: string;
  platformName?: string | null;
  platformUrl?: string | null;
  platformOrderId?: string | null;
  supplierId: string | null;
  supplierName: string;
  quantityOrdered: number;
  quantityReceived: number;
  createdAt: string;
  referenceNumber: string | null;
  supplierNote: string | null;
  terms: string | null;
  tags: string[];
  lineItems: ProductPurchaseOrderLineItemRow[];
};

export type ProductDetailConfigure = {
  autoHide: boolean | null;
  autoRepublish: boolean | null;
  customThreshold: string;
  customThresholdMetafieldId: string | null;
  // Per-product only — see pricing-rules.server.ts. No global/store default;
  // a product with no metafield set just has pricingRuleEnabled: false.
  pricingRuleEnabled: boolean;
  pricingRuleType: PricingRuleType;
  pricingRuleValue: string;
};

export type ProductDemandForecast = {
  // null in "classic" mode for a product with no sales history — the whole
  // point of that mode being that it still produces a recommendation.
  avgDailySales: number | null;
  stockOutDays: number | null;
  recommendedQuantity: number;
  orderByDate: string | null;
  leadTimeDays: number;
};

// Pure — no Shopify/Prisma calls — so it's unit-testable with plain fixture
// rows, independent of getProductDetail's live-Shopify-dependent branches.
//
// Two deliberately different aggregations, depending on the forecast basis:
//
// - velocity: ONE aggregate line for the whole product (total quantity, one
//   representative rate). Every variant row of a multi-variant product
//   carries an identical *product-level* avgDailySales (calcSalesVelocity
//   computes it per product; refreshShopVelocity copies it onto every
//   variant row — see velocity.server.ts), so summing per-variant
//   suggestions would over-suggest by roughly the variant count.
//
// - fixed: summed PER VARIANT, which is the exact inverse. A stock level is
//   a real per-variant quantity, so summing per-variant deficits
//   double-counts nothing — and comparing the aggregate instead would hide
//   a zeroed variant behind well-stocked siblings.
export function computeDemandForecast(
  rows: { currentQuantity: number; manualDailySales: number | null; avgDailySales: number | null }[],
  opts: { params: ForecastParams; effectiveThreshold: number; now?: Date },
): ProductDemandForecast | null {
  if (rows.length === 0) return null;
  const { params, effectiveThreshold } = opts;
  const now = opts.now ?? new Date();
  const leadTimeDays = params.leadTimeDays;

  const totalQuantity = rows.reduce((sum, r) => sum + r.currentQuantity, 0);
  const avgDailySales = rows[0].manualDailySales ?? rows[0].avgDailySales ?? null;
  const hasVelocity = avgDailySales !== null && avgDailySales > 0;
  const stockOutDays = hasVelocity ? computeStockOutDays(totalQuantity, avgDailySales) : null;
  // Informational either way — shown when there's a runway to project from,
  // omitted (not faked) when there isn't.
  const orderByDate = (() => {
    if (stockOutDays === null) return null;
    const daysUntilOrder = Math.max(0, stockOutDays - leadTimeDays);
    const d = new Date(now);
    d.setDate(d.getDate() + daysUntilOrder);
    return d.toISOString().slice(0, 10);
  })();

  if (params.basis === "fixed") {
    const level = params.minStockLevel ?? effectiveThreshold;
    const recommendedQuantity = rows.reduce((sum, r) => sum + Math.max(0, level - r.currentQuantity), 0);
    // Every variant already at or above its level — genuinely nothing to
    // recommend, which the caller renders as "no forecast" rather than a
    // zero-quantity suggestion.
    if (recommendedQuantity <= 0) return null;
    return { avgDailySales, stockOutDays, recommendedQuantity, orderByDate, leadTimeDays };
  }

  if (!hasVelocity) return null;
  const recommendedQuantity = computeReorderTargets(params, {
    currentQuantity: totalQuantity,
    avgDailySales,
    stockOutDays,
    effectiveThreshold,
  }).suggestedQuantity;

  return { avgDailySales, stockOutDays, recommendedQuantity, orderByDate, leadTimeDays };
}

export type ProductDetailData = {
  product: ProductRow;
  configure: ProductDetailConfigure;
  storeDefaults: { threshold: number; autoHideEnabled: boolean; autoRepublishEnabled: boolean };
  canManageSupplier: boolean;
  suppliers: { id: string; name: string }[];
  variantsForPo: ProductDetailVariantForPo[];
  purchaseOrders: ProductPurchaseOrderRow[];
  transfers: ProductTransferRow[];
  history: ProductHistoryEntry[];
  // null when not entitled (see plan-limits.ts's demandForecast flag) or
  // when there's no sales history to project from — never a zero-filled
  // placeholder, so the UI can tell "nothing to show" from "genuinely zero."
  demandForecast: ProductDemandForecast | null;
};

const HISTORY_LIMIT = 50;

type LiveShopifyProduct = {
  title: string;
  status: string;
  imageUrl: string | null;
  imageAlt: string | null;
  variants: { variantId: string; title: string | null; sku: string | null }[];
} | null;

// Live Shopify fetch — the sole source of a product's identity when it has
// no InventoryTracking rows yet (see the untracked-fallback branch below).
// Returns null on any GraphQL error or a genuinely nonexistent product id;
// the caller turns that into a 404.
async function fetchLiveProduct(admin: AdminApiContext, productId: string): Promise<LiveShopifyProduct> {
  const res = await admin.graphql(PRODUCT_INVENTORY_QUERY, { variables: { id: `gid://shopify/Product/${productId}` } });
  const json = (await res.json()) as {
    data?: {
      product?: {
        title: string;
        status: string;
        featuredMedia: { preview: { image: { url: string; altText: string | null } | null } | null } | null;
        variants: { edges: { node: { id: string; title: string; sku: string | null } }[] };
      } | null;
    };
    errors?: { message: string }[];
  };
  const p = json.data?.product;
  if (!p || json.errors?.length) return null;
  return {
    title: p.title,
    status: p.status,
    imageUrl: p.featuredMedia?.preview?.image?.url ?? null,
    imageAlt: p.featuredMedia?.preview?.image?.altText ?? null,
    variants: p.variants.edges.map((e) => ({
      variantId: e.node.id.split("/").pop() as string,
      title: e.node.title,
      sku: e.node.sku || null,
    })),
  };
}

// Combines a product's variant rows, supplier list, purchase orders, and its
// full activity timeline (stock alerts + PO events) for the product details
// page. Returns null only when productId doesn't resolve to a real Shopify
// product at all — a product with zero InventoryTracking rows (never
// tracked, or tracking was turned off) still renders, sourced live from
// Shopify instead of the DB, so the Configure tab can be used to start
// tracking it for the first time.
export async function getProductDetail(shop: string, productId: string, plan: string | null | undefined, admin: AdminApiContext): Promise<ProductDetailData | null> {
  const canManageSupplier = canUseFeature(plan, "purchaseOrders");
  let productIdBigInt: bigint;
  try {
    productIdBigInt = BigInt(productId);
  } catch {
    return null;
  }

  const [rows, settings, supplierRows, metafields] = await Promise.all([
    prisma.inventoryTracking.findMany({
      where: { shop, productId: productIdBigInt },
      include: { supplier: { select: { id: true, name: true, leadTimeDays: true } } },
    }),
    getCachedSettings(shop),
    canManageSupplier
      ? prisma.supplier.findMany({ where: { shop }, select: { id: true, name: true, leadTimeDays: true }, orderBy: { name: "asc" } })
      : Promise.resolve([]),
    admin.graphql(PRODUCT_METAFIELDS_QUERY, { variables: { id: `gid://shopify/Product/${productId}` } })
      .then((res) => res.json())
      .catch(() => null) as Promise<{
        data?: {
          product?: {
            customThreshold: { id: string; value: string } | null;
            customThresholdLegacy: { id: string; value: string } | null;
            autoHide: { id: string; value: string } | null;
            autoHideLegacy: { id: string; value: string } | null;
            autoRepublish: { id: string; value: string } | null;
            autoRepublishLegacy: { id: string; value: string } | null;
            pricingRule: { id: string; value: string } | null;
            pricingRuleLegacy: { id: string; value: string } | null;
          } | null;
        };
      } | null>,
  ]);

  const suppliersById = new Map(supplierRows.map((s) => [s.id, s.name]));

  let product: ProductRow;
  if (rows.length > 0) {
    if (!rows[0].imageUrl) {
      const live = await fetchLiveProduct(admin, productId);
      if (live?.imageUrl) {
        prisma.inventoryTracking.updateMany({
          where: { shop, productId: productIdBigInt },
          data: { imageUrl: live.imageUrl, imageAlt: live.imageAlt, productTitle: live.title },
        }).catch(() => {});
      }
      product = buildTrackedProductRow(
        productId,
        rows,
        live ? { imageUrl: live.imageUrl, imageAlt: live.imageAlt, shopifyStatus: live.status } : undefined,
        suppliersById,
      );
    } else {
      product = buildTrackedProductRow(productId, rows, undefined, suppliersById);
    }
  } else {
    const live = await fetchLiveProduct(admin, productId);
    if (!live) return null;
    const variants: VariantStatusRow[] = live.variants.map((v) => ({
      id: v.variantId,
      variantId: v.variantId,
      variantTitle: v.title,
      sku: v.sku,
      currentQuantity: 0,
      inventoryStatus: "not_tracked",
    }));
    product = {
      id: productId,
      productId,
      productTitle: live.title,
      sku: variants.length === 1 ? variants[0].sku : null,
      currentQuantity: 0,
      inventoryStatus: "not_tracked",
      isHidden: false,
      isTracked: false,
      monitoringEnabled: false,
      imageUrl: live.imageUrl,
      imageAlt: live.imageAlt ?? live.title,
      shopifyStatus: live.status,
      inventoryItemId: null,
      variants,
      variantCount: variants.length,
      variantsAtRiskCount: 0,
    };
  }

  const p = metafields?.data?.product;
  const rawPricingRule = p?.pricingRule?.value ?? p?.pricingRuleLegacy?.value;
  const pricingRule = parsePricingRuleConfig(rawPricingRule);
  const rawCustomThreshold = p?.customThreshold ?? p?.customThresholdLegacy;
  const rawAutoHide = p?.autoHide?.value ?? p?.autoHideLegacy?.value;
  const rawAutoRepublish = p?.autoRepublish?.value ?? p?.autoRepublishLegacy?.value;
  const configure: ProductDetailConfigure = {
    customThreshold: rawCustomThreshold?.value ?? "",
    customThresholdMetafieldId: rawCustomThreshold?.id ?? null,
    autoHide: rawAutoHide !== undefined ? rawAutoHide === "true" : null,
    autoRepublish: rawAutoRepublish !== undefined ? rawAutoRepublish === "true" : null,
    pricingRuleEnabled: pricingRule.enabled,
    pricingRuleType: pricingRule.type,
    pricingRuleValue: String(pricingRule.value),
  };

  const defaultLeadTime = settings?.supplierLeadTimeDays ?? 7;
  const assignedSupplierLeadTime = rows[0]?.supplier?.leadTimeDays ?? null;
  const effectiveLeadTime = (assignedSupplierLeadTime !== null && assignedSupplierLeadTime > 0)
    ? assignedSupplierLeadTime
    : defaultLeadTime;

  // Per-product custom_threshold (read into `configure` above) wins over the
  // store default, so "classic" mode honors a product's own threshold here
  // even though the Reorder Planner can't (see forecast-mode.ts).
  const effectiveThreshold = parseInt(configure.customThreshold) || settings?.lowStockThreshold || 5;
  const forecastParams: ForecastParams = storeForecastParams({
    forecastMode: settings?.forecastMode ?? "smart",
    supplierLeadTimeDays: effectiveLeadTime,
    safetyStockDays: settings?.safetyStockDays ?? 0,
    minStockLevel: settings?.minStockLevel ?? null,
  });
  // Query Shopify locations & pricing alongside database purchase order line items, transfer items & alert history
  const [locationsByVariant, pricingByVariant, lineItems, transferLineItems, alerts] = await Promise.all([
    canManageSupplier && rows.length > 0
      ? getVariantLocationsForPicker(admin, rows.map((r) => r.variantId)).catch(() => new Map<string, VariantLocationLevel[]>())
      : Promise.resolve(new Map<string, VariantLocationLevel[]>()),
    canManageSupplier && rows.length > 0
      ? getVariantPricing(admin, rows.map((r) => r.variantId)).catch(() => new Map<string, VariantPricing>())
      : Promise.resolve(new Map<string, VariantPricing>()),
    prisma.purchaseOrderLineItem.findMany({
      where: { productId: productIdBigInt, purchaseOrder: { shop } },
      include: { purchaseOrder: { include: { supplier: true } } },
      orderBy: { createdAt: "desc" },
    }),
    prisma.inventoryTransferLineItem.findMany({
      where: { productId: productIdBigInt, transfer: { shop } },
      include: { transfer: true },
      orderBy: { createdAt: "desc" },
    }),
    prisma.alertHistory.findMany({
      where: { shop, productId: productIdBigInt },
      orderBy: { sentAt: "desc" },
      take: HISTORY_LIMIT,
    }),
  ]);

  // Extract most recent historical purchase order line item per variant to preserve exact supplier currency & cost
  const latestPoLineByVariant = new Map<string, { unitCost: number; currency: string }>();
  for (const li of lineItems) {
    const vId = li.variantId.toString();
    if (!latestPoLineByVariant.has(vId) && li.unitCost != null && li.unitCost > 0) {
      latestPoLineByVariant.set(vId, {
        unitCost: li.unitCost,
        currency: li.purchaseOrder.currency || "USD",
      });
    }
  }

  const variantsForPo: ProductDetailVariantForPo[] = rows.map((r) => {
    const vId = r.variantId.toString();
    const liveUnitCost = parseFloat(pricingByVariant.get(vId)?.unitCost ?? "");
    const pastPo = latestPoLineByVariant.get(vId);
    return {
      variantId: vId,
      variantTitle: r.variantTitle,
      // Same live-Shopify-first pattern as unitCost/price below —
      // InventoryTracking.sku is only as fresh as the last product webhook.
      sku: pricingByVariant.get(vId)?.sku ?? r.sku,
      currentQuantity: r.currentQuantity,
      suggestedQuantity: computeReorderTargets(forecastParams, {
        currentQuantity: r.currentQuantity,
        avgDailySales: r.manualDailySales ?? r.avgDailySales,
        stockOutDays: r.stockOutDays,
        effectiveThreshold,
      }).suggestedQuantity,
      unitCost: !isNaN(liveUnitCost) ? liveUnitCost : (pastPo ? pastPo.unitCost : r.unitCost),
      lastUnitCost: pastPo ? pastPo.unitCost : null,
      lastCurrency: pastPo ? pastPo.currency : r.lastCurrency ?? null,
      price: pricingByVariant.get(vId)?.price ?? null,
      compareAtPrice: pricingByVariant.get(vId)?.compareAtPrice ?? null,
      locations: (locationsByVariant.get(vId) ?? []).map((l) => ({
        locationId: l.locationId,
        locationName: l.locationName,
        available: l.available,
      })),
    };
  });

  // No new Shopify call — rows/defaultLeadTime are already fetched above for
  // variantsForPo.
  const demandForecast = canUseFeature(plan, "demandForecast")
    ? computeDemandForecast(rows, { params: forecastParams, effectiveThreshold })
    : null;

  const alertEvents: ProductHistoryEntry[] = alerts.map((a) => ({
    type: "alert",
    at: a.sentAt.toISOString(),
    alertType: a.alertType,
    quantityAtAlert: a.quantityAtAlert,
    variantTitle: a.variantTitle,
  }));

  // PO timestamps (createdAt/sentToSupplierAt/orderedAt/receivedAt) live on
  // the parent PurchaseOrder, not the line item — group this product's line
  // items by PO first so a multi-variant product with several lines on the
  // same PO produces one "PO created"/"PO received" entry, not one per line,
  // and so the PO tab's list (below) shows one row per PO too.
  const lineItemsByPo = new Map<string, typeof lineItems>();
  for (const li of lineItems) {
    const list = lineItemsByPo.get(li.purchaseOrderId);
    if (list) list.push(li); else lineItemsByPo.set(li.purchaseOrderId, [li]);
  }

  const poEvents: ProductHistoryEntry[] = [];
  const purchaseOrders: ProductPurchaseOrderRow[] = [];
  for (const [poId, items] of lineItemsByPo) {
    const po = items[0].purchaseOrder;
    const quantityOrdered = items.reduce((sum, i) => sum + i.quantityOrdered, 0);
    const quantityReceived = items.reduce((sum, i) => sum + i.quantityReceived, 0);
    const variantTitle = items.map((i) => realVariantTitle(i.variantTitle)).filter(Boolean).join(", ") || null;
    const supplierName = po.supplier?.name ?? po.platformName ?? "Platform Order";
    const base = {
      poId,
      poNumber: po.poNumber,
      status: po.status,
      supplierName,
      quantityOrdered,
      quantityReceived,
      variantTitle,
    };
    poEvents.push({ type: "po", event: "created", at: po.createdAt.toISOString(), ...base });
    if (po.sentToSupplierAt) poEvents.push({ type: "po", event: "sent", at: po.sentToSupplierAt.toISOString(), ...base });
    if (po.orderedAt) poEvents.push({ type: "po", event: "ordered", at: po.orderedAt.toISOString(), ...base });
    if (po.receivedAt) poEvents.push({ type: "po", event: "received", at: po.receivedAt.toISOString(), ...base });

    purchaseOrders.push({
      id: poId,
      poNumber: po.poNumber,
      status: po.status,
      orderType: po.orderType ?? "direct",
      platformName: po.platformName,
      platformUrl: po.platformUrl,
      platformOrderId: po.platformOrderId,
      supplierId: po.supplierId,
      supplierName,
      quantityOrdered,
      quantityReceived,
      createdAt: po.createdAt.toISOString(),
      referenceNumber: po.referenceNumber,
      supplierNote: po.supplierNote,
      terms: po.terms,
      tags: po.tags,
      // locationsByVariant is the same lookup already built above for
      // variantsForPo — these line items are always this product's own
      // variants, so it covers them without a second Shopify call.
      lineItems: items.map((li) => ({
        id: li.id,
        variantId: li.variantId.toString(),
        variantTitle: li.variantTitle,
        sku: li.sku,
        quantityOrdered: li.quantityOrdered,
        quantityReceived: li.quantityReceived,
        quantityDamaged: li.quantityDamaged,
        quantityDefective: li.quantityDefective,
        quantityWrongItem: li.quantityWrongItem,
        quantityMissing: li.quantityMissing,
        quantityRejected: li.quantityRejected,
        rejectionNote: li.rejectionNote,
        unitCost: li.unitCost,
        locationId: li.locationId,
        locationName: li.locationName,
        locations: (locationsByVariant.get(li.variantId.toString()) ?? []).map((l) => ({
          id: l.locationId,
          name: l.locationName,
          available: l.available,
        })),
      })),
    });
  }
  purchaseOrders.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));

  // Transfers grouping and history
  const lineItemsByTransfer = new Map<string, typeof transferLineItems>();
  for (const tli of transferLineItems) {
    const list = lineItemsByTransfer.get(tli.transferId);
    if (list) list.push(tli); else lineItemsByTransfer.set(tli.transferId, [tli]);
  }

  const transferEvents: ProductHistoryEntry[] = [];
  const transfers: ProductTransferRow[] = [];
  for (const [tId, items] of lineItemsByTransfer) {
    const tr = items[0].transfer;
    const quantityTransfer = items.reduce((sum, i) => sum + i.quantityTransfer, 0);
    const quantityReceived = items.reduce((sum, i) => sum + i.quantityReceived, 0);
    const variantTitle = items.map((i) => realVariantTitle(i.variantTitle)).filter(Boolean).join(", ") || null;
    const base = {
      transferId: tId,
      transferNumber: tr.transferNumber,
      status: tr.status,
      originLocationName: tr.originLocationName,
      destinationLocationName: tr.destinationLocationName,
      quantityTransfer,
      quantityReceived,
      variantTitle,
    };
    transferEvents.push({ type: "transfer", event: "created", at: tr.createdAt.toISOString(), ...base });
    if (tr.shippedAt) transferEvents.push({ type: "transfer", event: "shipped", at: tr.shippedAt.toISOString(), ...base });
    if (tr.receivedAt) transferEvents.push({ type: "transfer", event: "received", at: tr.receivedAt.toISOString(), ...base });

    transfers.push({
      id: tId,
      transferNumber: tr.transferNumber,
      status: tr.status,
      originLocationName: tr.originLocationName,
      destinationLocationName: tr.destinationLocationName,
      carrier: tr.carrier,
      trackingNumber: tr.trackingNumber,
      trackingUrl: tr.trackingUrl,
      quantityTransfer,
      quantityReceived,
      createdAt: tr.createdAt.toISOString(),
    });
  }
  transfers.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));

  const history = [...alertEvents, ...poEvents, ...transferEvents]
    .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))
    .slice(0, HISTORY_LIMIT);

  return {
    product,
    configure,
    storeDefaults: {
      threshold: settings?.lowStockThreshold ?? 5,
      autoHideEnabled: settings?.autoHideEnabled ?? false,
      autoRepublishEnabled: settings?.autoRepublishEnabled ?? false,
    },
    canManageSupplier,
    suppliers: supplierRows,
    variantsForPo,
    purchaseOrders,
    transfers,
    history,
    demandForecast,
  };
}
