import { Prisma, type PurchaseOrderStatus } from "@prisma/client";
import type { AdminApiContext } from "@shopify/shopify-app-react-router/server";
import prisma from "../db.server";
import { setInventoryQuantities, activateInventoryAtLocation, getVariantInventoryItemIds, updateInventoryItemCost, updateVariantPrice, adjustInventoryQuantity } from "./shopify-inventory.server";
import { getPricingRuleConfigs, applyPricingRule } from "./pricing-rules.server";
import { storeForecastParams, computeReorderTargets, maxTriggerQuantity } from "./forecast-mode";
import { getForecastContext, resolveForRow } from "./forecast-context.server";
import { canReceive as canReceiveStatus } from "./purchase-order-status";
import type { PurchaseOrderReceiptLog, PurchaseOrderReceiptItemLog } from "./purchase-order-receive";
import { cleanPlatformUrl } from "./platform-orders";
import { convertCurrency, getShopBaseCurrency } from "./currency-exchange.server";

export type PreviewLine = {
  productId: string;
  variantId: string;
  productTitle: string | null;
  variantTitle: string | null;
  sku: string | null;
  imageUrl: string | null;
  imageAlt: string | null;
  currentQuantity: number;
  stockOutDays: number | null;
  avgDailySales: number | null;
  manualDailySales: number | null;
  unitCost: number | null;
  price: string | null;
  compareAtPrice: string | null;
  suggestedQuantity: number;
  // Which custom rule produced this line's numbers, surfaced in the Reorder
  // Planner so a merchant can see *why* a quantity is what it is. null in
  // smart/classic, or in custom when no rule matched.
  matchedRuleName: string | null;
  supplierUrl?: string | null;
  lastOrderType?: string | null;
  lastPlatformName?: string | null;
  lastCurrency?: string | null;
};

export type SupplierPreview = {
  supplierId: string;
  supplierName: string;
  leadTimeDays: number;
  isPlatform?: boolean;
  platformName?: string | null;
  platformUrl?: string | null;
  currency?: string | null;
  lines: PreviewLine[];
};

// (suggestReorderQuantity used to live here. It's been replaced by
// computeReorderTargets in forecast-mode.ts, which produces the identical
// result for the default "smart" mode with safetyStockDays 0, but also
// handles the fixed-stock-level basis that "classic" mode needs — its
// `avgDailySales <= 0 → 0` guard made it structurally unable to suggest a
// quantity for a product with no sales history. Deleted rather than kept
// alongside, so there's exactly one place reorder math lives.)

// Floors a client-submitted quantity to a safe non-negative integer.
// PurchaseOrderLineItem.quantityOrdered is an Int column — a fractional
// value (e.g. 2.7, from a hand-crafted request bypassing the UI's number
// input) would otherwise reach Prisma and throw a raw validation error
// mid-transaction instead of degrading to a clean, predictable quantity.
export function sanitizeQuantity(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.floor(value));
}

// Rejects a client-submitted unit cost that isn't a finite, non-negative
// number, falling back to null (the caller then falls back further to the
// product's own catalog cost) rather than persisting a negative/NaN cost
// that would silently corrupt totalCost and get emailed to the supplier.
export function sanitizeUnitCost(value: number | null | undefined): number | null {
  if (value == null || !Number.isFinite(value) || value < 0) return null;
  return value;
}

// Groups a shop's at-risk InventoryTracking rows by their assigned supplier or sourcing platform,
// using each supplier's own leadTimeDays (falling back to the shop's global
// StoreSettings.supplierLeadTimeDays) as the "at risk" cutoff. Does not
// persist anything — this is a preview for the merchant to review/edit
// before generatePurchaseOrder() actually creates a PO.
export async function previewPurchaseOrders(shop: string, supplierIds?: string[]): Promise<SupplierPreview[]> {
  const ctx = await getForecastContext(shop);
  const { effectiveThreshold } = ctx;
  // Widest quantity that could trigger a reorder anywhere in this shop —
  // lets the SQL below prefilter without needing to express per-row forecast
  // resolution in SQL. Deliberately over-selects: a row wrongly excluded
  // here can never be recovered by the exact per-row check in the loop.
  const maxQty = maxTriggerQuantity(ctx.defaults, effectiveThreshold, ctx.rules);

  const [suppliers, rows] = await Promise.all([
    prisma.supplier.findMany({
      where: { shop, ...(supplierIds ? { id: { in: supplierIds } } : {}) },
      orderBy: { name: "asc" },
    }),
    prisma.inventoryTracking.findMany({
      where: {
        shop,
        monitoringEnabled: true,
        OR: [
          { supplierId: { not: null, ...(supplierIds ? { in: supplierIds } : {}) } },
          { supplierUrl: { not: null } },
          { lastOrderType: "platform" },
        ],
        AND: [
          {
            OR: [
              { stockOutDays: { not: null } },
              { currentQuantity: { lte: 0 } },
              ...(maxQty !== null ? [{ currentQuantity: { lte: maxQty } }] : []),
            ],
          },
        ],
      },
    }),
  ]);

  const defaultLeadTime = ctx.defaults.leadTimeDays;
  const suppliersById = new Map(suppliers.map((s) => [s.id, s]));

  type GroupMeta = {
    supplierId: string;
    supplierName: string;
    leadTimeDays: number;
    isPlatform: boolean;
    platformName: string | null;
    platformUrl: string | null;
    currency: string | null;
  };

  const groupMetaById = new Map<string, GroupMeta>();
  const byGroup = new Map<string, PreviewLine[]>();

  for (const row of rows) {
    const isPlatformRow = row.lastOrderType === "platform" || (!row.supplierId && !!row.supplierUrl);
    let groupKey: string;
    let groupLeadTime = defaultLeadTime;
    let groupCurrency: string | null = row.lastCurrency ?? null;

    if (isPlatformRow) {
      const detectedName = row.lastPlatformName || (row.supplierUrl ? cleanPlatformUrl(row.supplierUrl).detectedPlatform : null) || "Platform";
      const cleanUrl = row.supplierUrl?.trim() || null;
      groupKey = cleanUrl ? `platform:${cleanUrl}` : `platform:${detectedName}:${row.productId}`;
      if (!groupMetaById.has(groupKey)) {
        groupMetaById.set(groupKey, {
          supplierId: groupKey,
          supplierName: `${detectedName} (Platform)`,
          leadTimeDays: defaultLeadTime,
          isPlatform: true,
          platformName: detectedName,
          platformUrl: cleanUrl,
          currency: groupCurrency,
        });
      }
    } else {
      const supplierId = row.supplierId as string;
      const supplier = suppliersById.get(supplierId);
      if (!supplier) continue; // filtered out by supplierIds or deleted
      groupKey = supplierId;
      groupLeadTime = supplier.leadTimeDays ?? defaultLeadTime;
      groupCurrency = row.lastCurrency ?? supplier.currency ?? null;

      if (!groupMetaById.has(groupKey)) {
        groupMetaById.set(groupKey, {
          supplierId,
          supplierName: supplier.name,
          leadTimeDays: groupLeadTime,
          isPlatform: false,
          platformName: null,
          platformUrl: null,
          currency: groupCurrency,
        });
      }
    }

    // Per-row rule resolution (custom mode only — a no-op otherwise).
    const resolved = resolveForRow(ctx, row);
    const leadTimeDays = resolved.matchedRule && resolved.params.leadTimeDays !== ctx.defaults.leadTimeDays
      ? resolved.params.leadTimeDays
      : groupLeadTime;

    const targets = computeReorderTargets(
      { ...resolved.params, leadTimeDays },
      {
        currentQuantity: row.currentQuantity,
        avgDailySales: row.avgDailySales,
        stockOutDays: row.stockOutDays,
        effectiveThreshold,
      },
    );
    if (!targets.shouldReorder) continue;

    const line: PreviewLine = {
      productId: row.productId.toString(),
      variantId: row.variantId.toString(),
      productTitle: row.productTitle,
      variantTitle: row.variantTitle,
      sku: row.sku,
      imageUrl: row.imageUrl,
      imageAlt: row.imageAlt,
      currentQuantity: row.currentQuantity,
      stockOutDays: row.stockOutDays,
      avgDailySales: row.avgDailySales,
      manualDailySales: row.manualDailySales,
      unitCost: row.unitCost,
      price: null,
      compareAtPrice: null,
      suggestedQuantity: targets.suggestedQuantity,
      matchedRuleName: resolved.matchedRule?.name ?? null,
      supplierUrl: row.supplierUrl ?? null,
      lastOrderType: row.lastOrderType ?? (isPlatformRow ? "platform" : "direct"),
      lastPlatformName: row.lastPlatformName ?? null,
      lastCurrency: row.lastCurrency ?? groupCurrency,
    };

    const list = byGroup.get(groupKey);
    if (list) list.push(line); else byGroup.set(groupKey, [line]);
  }

  return Array.from(byGroup.entries()).map(([groupId, lines]) => {
    const meta = groupMetaById.get(groupId)!;
    return {
      supplierId: meta.supplierId,
      supplierName: meta.supplierName,
      leadTimeDays: meta.leadTimeDays,
      isPlatform: meta.isPlatform,
      platformName: meta.platformName,
      platformUrl: meta.platformUrl,
      currency: meta.currency,
      lines,
    };
  });
}

export type SupervisedReorderGroup = {
  supplierId: string | null;
  supplierName: string;
  isUnassigned: boolean;
  isPlatform: boolean;
  platformName: string | null;
  platformUrl: string | null;
  leadTimeDays: number;
  currency: string | null;
  lines: PreviewLine[];
};

function isGiftCardOrVirtual(title?: string | null, productType?: string | null, isGiftCardFlag?: boolean): boolean {
  if (isGiftCardFlag === true) return true;
  const t = (title || "").toLowerCase();
  const pt = (productType || "").toLowerCase();
  if (pt.includes("gift card") || pt.includes("gift_card") || pt === "giftcard" || pt === "gift") return true;
  if (t.includes("gift card") || t.includes("gift-card") || t.includes("giftcard") || t.includes("gift voucher") || t.includes("e-gift")) return true;
  return false;
}

export async function getSupervisedReorderGroups(
  shop: string,
  admin?: AdminApiContext,
): Promise<SupervisedReorderGroup[]> {
  const [suppliers, rows, settings] = await Promise.all([
    prisma.supplier.findMany({ where: { shop }, orderBy: { name: "asc" } }),
    prisma.inventoryTracking.findMany({
      where: {
        shop,
        currentQuantity: { lt: 0 }, // Negative stock / oversold / backorders
        inventoryStatus: { not: "deactivated" },
      },
      orderBy: { currentQuantity: "asc" }, // Most negative first
    }),
    prisma.storeSettings.findUnique({ where: { shop } }),
  ]);

  const defaultLeadTime = settings?.supplierLeadTimeDays ?? 7;
  const suppliersById = new Map(suppliers.map((s) => [s.id, s]));

  // Pre-filter database rows that are obviously gift cards by title
  const candidateDbRows = rows.filter((r) => !isGiftCardOrVirtual(r.productTitle));
  const seenVariantIds = new Set<string>();

  const byGroup = new Map<string, { meta: SupervisedReorderGroup; lines: PreviewLine[] }>();
  const unassignedKey = "__unassigned__";

  // Helper to add a row to the appropriate group
  function addRowToGroup(line: PreviewLine, supplierId?: string | null, supplierUrl?: string | null, lastOrderType?: string | null, lastPlatformName?: string | null, lastCurrency?: string | null) {
    const isPlatform = lastOrderType === "platform" || (!supplierId && !!supplierUrl);
    const supplier = supplierId ? suppliersById.get(supplierId) : null;

    let groupKey: string;

    if (supplier) {
      groupKey = supplier.id;
      if (!byGroup.has(groupKey)) {
        byGroup.set(groupKey, {
          meta: {
            supplierId: supplier.id,
            supplierName: supplier.name,
            isUnassigned: false,
            isPlatform: false,
            platformName: null,
            platformUrl: null,
            leadTimeDays: supplier.leadTimeDays ?? defaultLeadTime,
            currency: lastCurrency ?? supplier.currency ?? null,
            lines: [],
          },
          lines: [],
        });
      }
    } else if (isPlatform) {
      const platformName = lastPlatformName || (supplierUrl ? cleanPlatformUrl(supplierUrl).detectedPlatform : null) || "Platform";
      const cleanUrl = supplierUrl?.trim() || null;
      groupKey = cleanUrl ? `platform:${cleanUrl}` : `platform:${platformName}:${line.productId}`;
      if (!byGroup.has(groupKey)) {
        byGroup.set(groupKey, {
          meta: {
            supplierId: groupKey,
            supplierName: `${platformName} (Platform)`,
            isUnassigned: false,
            isPlatform: true,
            platformName,
            platformUrl: cleanUrl,
            leadTimeDays: defaultLeadTime,
            currency: lastCurrency ?? null,
            lines: [],
          },
          lines: [],
        });
      }
    } else {
      groupKey = unassignedKey;
      if (!byGroup.has(groupKey)) {
        byGroup.set(groupKey, {
          meta: {
            supplierId: null,
            supplierName: "⚠️ Unassigned Supplier (Needs PO)",
            isUnassigned: true,
            isPlatform: false,
            platformName: null,
            platformUrl: null,
            leadTimeDays: defaultLeadTime,
            currency: null,
            lines: [],
          },
          lines: [],
        });
      }
    }

    byGroup.get(groupKey)!.lines.push(line);
  }

  // If admin is available, verify tracking & physical status with Shopify
  const untrackedVariantIds = new Set<string>();

  if (admin && candidateDbRows.length > 0) {
    const CHUNK_SIZE = 50;
    for (let i = 0; i < candidateDbRows.length; i += CHUNK_SIZE) {
      const chunk = candidateDbRows.slice(i, i + CHUNK_SIZE);
      const gids = chunk.map((r) => `gid://shopify/ProductVariant/${r.variantId}`);
      try {
        const verifyRes = await admin.graphql(
          `query VerifyVariants($ids: [ID!]!) {
            nodes(ids: $ids) {
              ... on ProductVariant {
                id
                product {
                  id
                  title
                  isGiftCard
                  productType
                }
                inventoryItem {
                  id
                  tracked
                  requiresShipping
                }
              }
            }
          }`,
          { variables: { ids: gids } },
        );
        const verifyJson = await verifyRes.json();
        for (const node of verifyJson.data?.nodes ?? []) {
          if (!node || !node.id) continue;
          const vId = node.id.split("/").pop();
          const isTracked = node.inventoryItem?.tracked === true;
          const requiresShipping = node.inventoryItem?.requiresShipping === true;
          const isGiftCard = isGiftCardOrVirtual(node.product?.title, node.product?.productType, node.product?.isGiftCard);

          if (!isTracked || !requiresShipping || isGiftCard) {
            untrackedVariantIds.add(String(vId));
          }
        }
      } catch (err) {
        console.warn("Failed to verify variant tracking status:", err);
      }
    }
  }

  // 1. Add valid tracked rows from DB
  for (const row of candidateDbRows) {
    const vIdStr = row.variantId.toString();
    // Skip if untracked in Shopify, digital, or gift card
    if (untrackedVariantIds.has(vIdStr)) continue;

    seenVariantIds.add(vIdStr);
    const deficit = Math.abs(row.currentQuantity);
    const isPlatform = row.lastOrderType === "platform" || (!row.supplierId && !!row.supplierUrl);

    const line: PreviewLine = {
      productId: row.productId.toString(),
      variantId: vIdStr,
      productTitle: row.productTitle,
      variantTitle: row.variantTitle,
      sku: row.sku,
      imageUrl: row.imageUrl,
      imageAlt: row.imageAlt,
      currentQuantity: row.currentQuantity,
      stockOutDays: 0,
      avgDailySales: row.avgDailySales,
      manualDailySales: row.manualDailySales,
      unitCost: row.unitCost,
      price: null,
      compareAtPrice: null,
      suggestedQuantity: deficit,
      matchedRuleName: "Oversold Backorder",
      supplierUrl: row.supplierUrl ?? null,
      lastOrderType: row.lastOrderType ?? (isPlatform ? "platform" : "direct"),
      lastPlatformName: row.lastPlatformName ?? null,
      lastCurrency: row.lastCurrency ?? null,
    };

    addRowToGroup(line, row.supplierId, row.supplierUrl, row.lastOrderType, row.lastPlatformName, row.lastCurrency);
  }

  // 2. Query live Shopify Admin GraphQL to catch any freshly oversold / negative inventory items
  if (admin) {
    const SHOPIFY_NEGATIVE_QUERY = `
      query GetLiveNegativeProducts($first: Int!) {
        products(first: $first, query: "status:active", sortKey: UPDATED_AT, reverse: true) {
          edges {
            node {
              id
              title
              isGiftCard
              productType
              featuredMedia { preview { image { url altText } } }
              variants(first: 30) {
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
                      inventoryLevels(first: 10) {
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
        }
      }
    `;

    try {
      const res = await admin.graphql(SHOPIFY_NEGATIVE_QUERY, { variables: { first: 30 } });
      const json = await res.json();

      for (const pEdge of json.data?.products?.edges ?? []) {
        const p = pEdge.node;
        // Strictly exclude gift cards or virtual items
        if (isGiftCardOrVirtual(p.title, p.productType, p.isGiftCard)) continue;

        const productId = p.id.split("/").pop() || p.id;
        const featuredImage = p.featuredMedia?.preview?.image?.url || null;
        const featuredAlt = p.featuredMedia?.preview?.image?.altText || null;

        for (const vEdge of p.variants?.edges ?? []) {
          const v = vEdge.node;

          // STRICT CHECK: MUST be tracked in Shopify AND MUST require shipping (physical product)
          if (v.inventoryItem?.tracked !== true || v.inventoryItem?.requiresShipping !== true) {
            continue;
          }

          const variantId = v.id.split("/").pop() || v.id;
          const rawQty = v.inventoryQuantity ?? 0;

          // Check if variant has negative available quantity across any location or total
          const locationLevels = (v.inventoryItem?.inventoryLevels?.edges ?? []).map((lEdge: any) => {
            const avail = lEdge.node.quantities?.find((q: any) => q.name === "available")?.quantity ?? 0;
            return avail;
          });
          const minLocQty = locationLevels.length > 0 ? Math.min(...locationLevels) : rawQty;
          const effectiveQty = Math.min(rawQty, minLocQty);

          if (effectiveQty < 0 && !seenVariantIds.has(String(variantId))) {
            seenVariantIds.add(String(variantId));
            const deficit = Math.abs(effectiveQty);
            const unitCostNum = parseFloat(v.inventoryItem?.unitCost?.amount ?? "");

            const line: PreviewLine = {
              productId: String(productId),
              variantId: String(variantId),
              productTitle: p.title || "Product",
              variantTitle: v.title !== "Default Title" ? v.title : null,
              sku: v.sku || null,
              imageUrl: v.image?.url || featuredImage,
              imageAlt: featuredAlt,
              currentQuantity: effectiveQty,
              stockOutDays: 0,
              avgDailySales: 0,
              manualDailySales: null,
              unitCost: isNaN(unitCostNum) ? null : unitCostNum,
              price: null,
              compareAtPrice: null,
              suggestedQuantity: deficit,
              matchedRuleName: "Oversold Backorder (Live)",
              supplierUrl: null,
              lastOrderType: "direct",
              lastPlatformName: null,
              lastCurrency: null,
            };

            addRowToGroup(line, null, null, null, null, null);

            // Sync to inventoryTracking in the background so it is persisted
            prisma.inventoryTracking.upsert({
              where: { shop_variantId: { shop, variantId: BigInt(variantId) } },
              create: {
                shop,
                productId: BigInt(productId),
                variantId: BigInt(variantId),
                productTitle: p.title || "Product",
                variantTitle: v.title !== "Default Title" ? v.title : null,
                sku: v.sku || null,
                imageUrl: v.image?.url || featuredImage,
                imageAlt: featuredAlt,
                currentQuantity: effectiveQty,
                inventoryStatus: "out_of_stock",
                monitoringEnabled: true,
              },
              update: {
                currentQuantity: effectiveQty,
                inventoryStatus: "out_of_stock",
              },
            }).catch((err) => console.warn("Background negative stock sync failed:", err));
          }
        }
      }
    } catch (err) {
      console.warn("Failed to check live negative inventory from Shopify:", err);
    }
  }

  return Array.from(byGroup.values()).map((g) => ({
    ...g.meta,
    lines: g.lines,
  }));
}

async function nextPoNumber(tx: Prisma.TransactionClient, shop: string): Promise<number> {
  const max = await tx.purchaseOrder.aggregate({ where: { shop }, _max: { poNumber: true } });
  const currentMax = max._max.poNumber ?? 0;
  return currentMax < 1000 ? 1000 : currentMax + 1;
}

export type ProductPickerRow = {
  productId: string;
  variantId: string;
  productTitle: string | null;
  variantTitle: string | null;
  sku: string | null;
  imageUrl: string | null;
  imageAlt: string | null;
  currentQuantity: number;
  stockOutDays: number | null;
  avgDailySales: number | null;
  unitCost: number | null;
  lastUnitCost?: number | null;
  price: string | null;
  compareAtPrice: string | null;
  supplierId: string | null;
  supplierUrl?: string | null;
  lastOrderType?: string | null;
  lastPlatformName?: string | null;
  lastCurrency?: string | null;
  suggestedQuantity: number;
};

// Any tracked product, independent of supplier assignment or at-risk status —
// the manual "search & add" side of PO creation. Forecast data is still
// attached (via the shop's forecast mode against its default lead time) so a
// manually-added line still gets a sane default quantity, but nothing here
// gates which products are searchable — unlike previewPurchaseOrders, a row
// is returned whether or not it's actually due for reorder, so
// shouldReorder is deliberately ignored and only the quantity is used.
export async function searchTrackedProducts(shop: string, opts: { search?: string; limit?: number } = {}): Promise<ProductPickerRow[]> {
  const search = (opts.search ?? "").trim();
  const limit = opts.limit ?? 25;

  const [settings, rows] = await Promise.all([
    prisma.storeSettings.findUnique({ where: { shop } }),
    prisma.inventoryTracking.findMany({
      where: {
        shop,
        ...(search
          ? {
              OR: [
                { productTitle: { contains: search, mode: "insensitive" } },
                { sku: { contains: search, mode: "insensitive" } },
                { variantTitle: { contains: search, mode: "insensitive" } },
                { tags: { contains: search, mode: "insensitive" } },
              ],
            }
          : {}),
      },
      take: limit,
      orderBy: { productTitle: "asc" },
    }),
  ]);

  const defaultLeadTime = settings?.supplierLeadTimeDays ?? 7;
  const effectiveThreshold = settings?.lowStockThreshold ?? 5;
  const forecastParams = storeForecastParams({
    forecastMode: settings?.forecastMode ?? "smart",
    supplierLeadTimeDays: defaultLeadTime,
    safetyStockDays: settings?.safetyStockDays ?? 0,
    minStockLevel: settings?.minStockLevel ?? null,
  });

  return rows.map((row) => ({
    productId: row.productId.toString(),
    variantId: row.variantId.toString(),
    productTitle: row.productTitle,
    variantTitle: row.variantTitle,
    sku: row.sku,
    imageUrl: row.imageUrl,
    imageAlt: row.imageAlt,
    currentQuantity: row.currentQuantity,
    stockOutDays: row.stockOutDays,
    avgDailySales: row.avgDailySales,
    unitCost: row.unitCost,
    lastUnitCost: row.unitCost ?? null,
    price: null,
    compareAtPrice: null,
    supplierId: row.supplierId,
    supplierUrl: row.supplierUrl ?? null,
    lastOrderType: row.lastOrderType ?? (row.supplierUrl ? "platform" : "direct"),
    lastPlatformName: row.lastPlatformName ?? null,
    lastCurrency: row.lastCurrency ?? null,
    suggestedQuantity: computeReorderTargets(forecastParams, {
      currentQuantity: row.currentQuantity,
      avgDailySales: row.avgDailySales,
      stockOutDays: row.stockOutDays,
      effectiveThreshold,
    }).suggestedQuantity,
  }));
}

export type CreatePurchaseOrderLine = {
  variantId: string;
  quantityOrdered: number;
  unitCost?: number | null;
  // Sourcing / Platform URL for this line item (e.g. 1688, AliExpress, Taobao, direct supplier link)
  supplierUrl?: string | null;
  // Merchant-supplied override for a variant with no SKU tracked yet — falls
  // back to InventoryTracking.sku (see resolvedLines below) when left blank,
  // never the other way around, so this can't blank out a real synced SKU.
  sku?: string | null;
  // Destination location for this line — only ever sent by the
  // product-detail page's Create Purchase Order flow, which asks for one
  // location for the whole PO and stamps it onto every included line.
  // Omitted (or null) by the general Purchase Orders page, which has no
  // location concept and keeps creating one location-less line per variant.
  locationId?: string | null;
  locationName?: string | null;
  // Optional metadata when ordering variants not yet in InventoryTracking
  // (e.g. newly created Shopify Draft products or webhook race conditions):
  productId?: string | null;
  productTitle?: string | null;
  variantTitle?: string | null;
  imageUrl?: string | null;
};

// Persists a PurchaseOrder from merchant-approved line items — forecast
// suggestions (previewPurchaseOrders) or manual search (searchTrackedProducts)
// both just feed this the same shape, so neither is a hard requirement to
// create a PO. Re-derives product/variant title, SKU, and a unitCost fallback
// from the DB rather than trusting whatever the client displayed, and keeps
// the poNumber transaction + P2002 collision retry from the previous
// forecast-only implementation.
//
// `admin` is only required when at least one line carries a locationId — it's
// used to verify that id is actually a real location for that variant before
// persisting (a client-supplied locationId isn't trustworthy on its own,
// same reasoning as the supplierId check below). The general PO flow never
// sends a locationId, so it never pays for this extra Shopify call.
export type CreatedPurchaseOrderLine = {
  id: string;
  variantId: string;
  variantTitle: string | null;
  sku: string | null;
  quantityOrdered: number;
  quantityReceived: number;
  unitCost: number | null;
  supplierUrl: string | null;
  locationId: string | null;
  locationName: string | null;
};

export type CreatedPurchaseOrder = {
  purchaseOrderId: string;
  poNumber: number;
  createdAt: string;
  orderType: string;
  currency: string | null;
  platformName: string | null;
  platformUrl: string | null;
  platformOrderId: string | null;
  supplierName: string | null;
  referenceNumber: string | null;
  supplierNote: string | null;
  terms: string | null;
  tags: string[];
  lineItems: CreatedPurchaseOrderLine[];
  // Non-fatal — the PO itself is already created by the time this is set,
  // so a Shopify cost-sync hiccup surfaces as a warning, not a failure.
  costSyncWarning: string | null;
};

// Merchant-facing fields mirroring Shopify's own native "Create purchase
// order" screen — see the matching comment on the Prisma model. All optional;
// `terms` falls back to the supplier's own paymentTerms when left blank.
export type CreatePurchaseOrderDetails = {
  orderType?: "direct" | "platform";
  currency?: string | null;
  platformName?: string | null;
  platformUrl?: string | null;
  platformOrderId?: string | null;
  referenceNumber?: string | null;
  supplierNote?: string | null;
  terms?: string | null;
  tags?: string[];
  expectedDeliveryAt?: Date | null;
  discountAmount?: number | null;
  shippingCost?: number | null;
  taxRate?: number | null;
  // Where the goods go. Snapshotted onto the order at creation — see the
  // Prisma model — so a later edit to a saved address can't rewrite what a
  // supplier was already told.
  shipTo?: CreatePurchaseOrderShipTo | null;
};

export type CreatePurchaseOrderShipTo = {
    locationId?: string | null;
    name?: string | null;
    contactName?: string | null;
    phone?: string | null;
    address1?: string | null;
    address2?: string | null;
    city?: string | null;
    province?: string | null;
    zip?: string | null;
    country?: string | null;
};

// Pushes each line's unit cost to Shopify's own "Cost per item" field on the
// variant, so placing a PO with a cost actually updates the product — not
// just our own PurchaseOrderLineItem row. Also sets the variant's selling
// price using that product's own pricing rule (see pricing-rules.server.ts
// — a per-product opt-in, configured on the product detail page's Configure
// card, not a store-wide default): once enabled, it's enforced on every PO
// with a unit cost, unconditionally overwriting whatever price Shopify
// currently has — not just when the price happens to be $0. Does nothing at
// all for a product with no pricing rule enabled. Returns a human-readable
// warning string (never throws) so a Shopify hiccup here doesn't undo the
// already-committed PO; the caller surfaces it alongside the success result.
async function syncLineCostsToShopify(
  admin: AdminApiContext,
  lineItems: { productId: bigint; variantId: bigint; unitCost: number | null; productTitle: string | null; sku: string | null }[],
  poCurrency?: string | null,
  shopName?: string,
): Promise<string | null> {
  const costedLines = lineItems.filter((li) => li.unitCost != null && li.variantId > 0n && li.productId > 0n);
  if (costedLines.length === 0) return null;

  try {
    const shopCurrency = await getShopBaseCurrency(admin, shopName);
    const fromCurrency = (poCurrency || shopCurrency).toUpperCase();

    const variantIds = costedLines.map((li) => li.variantId);
    const productIds = [...new Set(costedLines.map((li) => li.productId))];
    const [inventoryItemIds, pricingRules] = await Promise.all([
      getVariantInventoryItemIds(admin, variantIds),
      getPricingRuleConfigs(admin, productIds),
    ]);
    const failures: string[] = [];
    for (const li of costedLines) {
      const inventoryItemId = inventoryItemIds.get(li.variantId.toString());
      const label = li.productTitle ?? li.sku ?? li.variantId.toString();
      if (!inventoryItemId) {
        failures.push(label);
        continue;
      }

      // Convert from PO Currency to Store Base Currency with safe margin ceiling
      const { convertedAmount: convertedCost } = await convertCurrency(
        li.unitCost!,
        fromCurrency,
        shopCurrency,
        "ceil",
      );

      const { userErrors } = await updateInventoryItemCost(admin, inventoryItemId, convertedCost);
      if (userErrors.length > 0) {
        failures.push(`${label} (${userErrors.join(", ")})`);
        continue;
      }

      const rule = pricingRules.get(li.productId.toString());
      if (rule?.enabled) {
        // Apply pricing rule to the converted base cost in Store Currency
        const calculatedPrice = applyPricingRule(rule, convertedCost);
        const finalPrice = Math.ceil(calculatedPrice * 100) / 100;
        const { userErrors: priceErrors } = await updateVariantPrice(admin, li.productId.toString(), li.variantId.toString(), finalPrice);
        if (priceErrors.length > 0) failures.push(`${label} price (${priceErrors.join(", ")})`);
      }
    }
    if (failures.length === 0) return null;
    return `Purchase order created, but Shopify wasn't fully updated for: ${failures.join("; ")}.`;
  } catch (err) {
    return `Purchase order created, but syncing cost/price to Shopify failed: ${err instanceof Error ? err.message : String(err)}`;
  }
}

export async function createPurchaseOrder(
  shop: string,
  supplierId: string | null,
  lines: CreatePurchaseOrderLine[],
  admin?: AdminApiContext,
  details?: CreatePurchaseOrderDetails,
): Promise<CreatedPurchaseOrder> {
  const sanitizedLines = lines.map((l) => ({
    ...l,
    quantityOrdered: sanitizeQuantity(l.quantityOrdered),
    unitCost: sanitizeUnitCost(l.unitCost),
  }));
  const positiveLines = sanitizedLines.filter((l) => l.quantityOrdered > 0);
  if (positiveLines.length === 0) {
    throw new Error("Add at least one product with a quantity greater than zero.");
  }

  const isPlatform = details?.orderType === "platform";
  // Unlike the old forecast-only generatePurchaseOrder (which only ever saw
  // supplier IDs that previewPurchaseOrders itself had already scoped to
  // `shop`), supplierId here comes straight from the client — verify it's
  // actually this shop's supplier before attaching it to a new PO.
  const supplier = supplierId ? await prisma.supplier.findFirst({ where: { id: supplierId, shop } }) : null;
  if (!isPlatform && !supplier) {
    throw new Error("Select a supplier first.");
  }

  const cleanUrlInfo = details?.platformUrl ? cleanPlatformUrl(details.platformUrl) : null;
  const platformUrl = cleanUrlInfo?.cleanUrl || null;
  if (isPlatform && !platformUrl) {
    throw new Error("Product URL is required for platform orders.");
  }
  const platformName = details?.platformName?.trim() || cleanUrlInfo?.detectedPlatform || (isPlatform ? "Platform Order" : null);
  const platformOrderId = details?.platformOrderId?.trim() || null;

  const variantIds = positiveLines.map((l) => BigInt(l.variantId));
  const rows = await prisma.inventoryTracking.findMany({ where: { shop, variantId: { in: variantIds } } });
  const rowsByVariantId = new Map(rows.map((r) => [r.variantId.toString(), r]));

  const linesWithLocation = positiveLines.filter((l) => l.locationId);
  if (linesWithLocation.length > 0) {
    if (!admin) throw new Error("Cannot assign a location without an active Shopify session.");
    // Validated against the shop's real locations, not each variant's
    // already-activated ones — a PO is allowed to target a location a
    // variant isn't stocked at yet; receivePurchaseOrderItems activates it
    // in Shopify the first time stock is actually received there.
    const shopLocations = await getShopLocations(admin);
    const validLocationIds = new Set(shopLocations.map((loc) => loc.id));
    for (const l of linesWithLocation) {
      if (!validLocationIds.has(l.locationId!)) {
        throw new Error(`"${l.locationName ?? l.locationId}" is not a valid location for this store — refresh and try again.`);
      }
    }
  }

  // Any variants missing from local inventoryTracking (e.g. newly created Shopify Draft products,
  // untracked/archived items, or webhook purge race conditions). Excludes custom non-Shopify lines (variantId <= 0n):
  const missingVariantLines = positiveLines.filter((l) => !rowsByVariantId.has(l.variantId) && BigInt(l.variantId) > 0n);
  const fallbackDetailsByVariantId = new Map<string, {
    productId: bigint;
    productTitle: string | null;
    variantTitle: string | null;
    sku: string | null;
    imageUrl: string | null;
    unitCost: number | null;
  }>();

  if (missingVariantLines.length > 0 && admin) {
    try {
      const gids = missingVariantLines.map((l) => `gid://shopify/ProductVariant/${l.variantId}`);
      const res = await admin.graphql(
        `query getVariantsForPO($ids: [ID!]!) {
          nodes(ids: $ids) {
            ... on ProductVariant {
              id
              title
              sku
              inventoryItem {
                unitCost { amount }
              }
              product {
                id
                title
                featuredMedia {
                  preview {
                    image { url }
                  }
                }
              }
            }
          }
        }`,
        { variables: { ids: gids } }
      );
      const json: {
        data?: {
          nodes?: Array<{
            id?: string;
            title?: string | null;
            sku?: string | null;
            inventoryItem?: { unitCost?: { amount?: string } } | null;
            product?: {
              id?: string;
              title?: string;
              featuredMedia?: { preview?: { image?: { url?: string } } };
            } | null;
          } | null>;
        };
      } = await res.json();

      for (const node of json.data?.nodes ?? []) {
        if (!node?.id) continue;
        const vid = node.id.replace(/\D/g, "");
        const pid = node.product?.id ? node.product.id.replace(/\D/g, "") : "0";
        fallbackDetailsByVariantId.set(vid, {
          productId: BigInt(pid),
          productTitle: node.product?.title ?? null,
          variantTitle: node.title ?? null,
          sku: node.sku ?? null,
          imageUrl: node.product?.featuredMedia?.preview?.image?.url ?? null,
          unitCost: node.inventoryItem?.unitCost?.amount ? parseFloat(node.inventoryItem.unitCost.amount) : null,
        });
      }
    } catch (fetchErr) {
      console.warn("[PurchaseOrder] Could not fetch missing variants directly from Shopify:", fetchErr);
    }
  }

  const resolvedLines = positiveLines
    .map((l) => {
      const vid = BigInt(l.variantId);
      const isCustom = vid <= 0n || l.productId === "0";
      const row = rowsByVariantId.get(l.variantId);
      const fb = fallbackDetailsByVariantId.get(l.variantId);

      const productId = row?.productId ?? fb?.productId ?? (l.productId ? BigInt(l.productId) : (isCustom ? 0n : null));
      if (productId === null && !isCustom) {
        console.warn(`[PurchaseOrder] Could not resolve productId for variant ${l.variantId}`);
        return null;
      }

      return {
        productId: productId ?? 0n,
        variantId: vid,
        productTitle: row?.productTitle ?? fb?.productTitle ?? l.productTitle ?? (isCustom ? "Custom Product" : "Supplier Product"),
        variantTitle: row?.variantTitle ?? fb?.variantTitle ?? l.variantTitle ?? "Default Title",
        sku: l.sku?.trim() || row?.sku || fb?.sku || null,
        imageUrl: row?.imageUrl ?? fb?.imageUrl ?? l.imageUrl ?? null,
        supplierUrl: l.supplierUrl?.trim() || row?.supplierUrl || null,
        quantityOrdered: l.quantityOrdered,
        unitCost: l.unitCost ?? row?.unitCost ?? fb?.unitCost ?? null,
        locationId: l.locationId ?? null,
        locationName: l.locationName ?? null,
      };
    })
    .filter((l): l is NonNullable<typeof l> => l !== null);

  if (resolvedLines.length === 0) {
    throw new Error("None of the selected products could be found.");
  }

  const subtotal = resolvedLines.reduce((sum, l) => sum + l.quantityOrdered * (l.unitCost ?? 0), 0);
  const discount = details?.discountAmount ?? 0;
  const totalCost = Math.max(0, subtotal - discount);
  const referenceNumber = details?.referenceNumber?.trim() || null;
  const supplierNote = details?.supplierNote?.trim() || null;
  // Falls back to the supplier's own paymentTerms, same as Shopify's own
  // supplier form promising this ("This will auto populate the payment
  // information on the purchase order.") — still fully editable per-PO.
  const terms = details?.terms?.trim() || supplier?.paymentTerms || null;
  const tags = (details?.tags ?? []).map((t) => t.trim()).filter(Boolean);

  // When the caller named a Shopify location but gave no address, fill the
  // address in from that location so the printed Ship To block is complete.
  // The location list is already fetched above to validate line locations.
  let shipTo = details?.shipTo ?? null;
  if (shipTo?.locationId && !shipTo.address1 && admin) {
    const loc = (await getShopLocations(admin)).find((l) => l.id === shipTo!.locationId);
    if (loc) {
      shipTo = {
        ...shipTo,
        name: shipTo.name || loc.name,
        address1: loc.address?.address1 ?? null,
        address2: loc.address?.address2 ?? null,
        city: loc.address?.city ?? null,
        province: loc.address?.province ?? null,
        zip: loc.address?.zip ?? null,
        country: loc.address?.country ?? null,
        phone: shipTo.phone || loc.address?.phone || null,
      };
    }
  }

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const purchaseOrder = await prisma.$transaction(async (tx) => {
        const poNumber = await nextPoNumber(tx, shop);
        return tx.purchaseOrder.create({
          data: {
            shop,
            supplierId: supplier?.id ?? null,
            orderType: isPlatform ? "platform" : "direct",
            currency: details?.currency?.trim() || supplier?.currency || "USD",
            platformName,
            platformUrl,
            platformOrderId,
            poNumber,
            totalCost,
            generatedFromForecast: false,
            referenceNumber,
            supplierNote,
            terms,
            tags,
            expectedDeliveryAt: details?.expectedDeliveryAt ?? null,
            discountAmount: details?.discountAmount ?? null,
            shippingCost: details?.shippingCost ?? null,
            taxRate: details?.taxRate ?? null,
            shipToLocationId: shipTo?.locationId ?? null,
            shipToName: shipTo?.name ?? null,
            shipToContactName: shipTo?.contactName ?? null,
            shipToPhone: shipTo?.phone ?? null,
            shipToAddress1: shipTo?.address1 ?? null,
            shipToAddress2: shipTo?.address2 ?? null,
            shipToCity: shipTo?.city ?? null,
            shipToProvince: shipTo?.province ?? null,
            shipToZip: shipTo?.zip ?? null,
            shipToCountry: shipTo?.country ?? null,
            lineItems: { create: resolvedLines },
          },
          include: { lineItems: true },
        });
      });

      // Best-effort — the PO is already committed above, so a cost-sync
      // failure here is reported back as a warning rather than rolling back
      // or failing the whole creation. Only attempted for lines the merchant
      // actually gave a cost for, and only when there's a live Shopify
      // session to push it through.
      const costSyncWarning = admin ? await syncLineCostsToShopify(admin, purchaseOrder.lineItems, purchaseOrder.currency, shop) : null;

      const supplierDisplayName = supplier?.name ?? platformName ?? "Platform Order";

      return {
        purchaseOrderId: purchaseOrder.id,
        poNumber: purchaseOrder.poNumber,
        createdAt: purchaseOrder.createdAt.toISOString(),
        orderType: purchaseOrder.orderType,
        currency: purchaseOrder.currency,
        platformName: purchaseOrder.platformName,
        platformUrl: purchaseOrder.platformUrl,
        platformOrderId: purchaseOrder.platformOrderId,
        supplierName: supplierDisplayName,
        referenceNumber: purchaseOrder.referenceNumber,
        supplierNote: purchaseOrder.supplierNote,
        terms: purchaseOrder.terms,
        tags: purchaseOrder.tags,
        lineItems: purchaseOrder.lineItems.map((li) => ({
          id: li.id,
          variantId: li.variantId.toString(),
          variantTitle: li.variantTitle,
          sku: li.sku,
          quantityOrdered: li.quantityOrdered,
          quantityReceived: li.quantityReceived,
          unitCost: li.unitCost,
          supplierUrl: li.supplierUrl ?? null,
          locationId: li.locationId,
          locationName: li.locationName,
        })),
        costSyncWarning,
      };
    } catch (err) {
      const isPoNumberCollision = err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";
      if (isPoNumberCollision && attempt === 0) continue;
      throw err;
    }
  }

  throw new Error("Failed to allocate a purchase order number after multiple attempts.");
}

export function nextStatus(
  lineItems: {
    quantityOrdered: number;
    quantityReceived: number;
    quantityRejected?: number;
    quantityDamaged?: number;
    quantityDefective?: number;
    quantityWrongItem?: number;
    quantityMissing?: number;
  }[],
): PurchaseOrderStatus {
  return lineItems.every((li) => {
    const rejected =
      li.quantityRejected ??
      ((li.quantityDamaged ?? 0) +
        (li.quantityDefective ?? 0) +
        (li.quantityWrongItem ?? 0) +
        (li.quantityMissing ?? 0));
    return li.quantityReceived + rejected >= li.quantityOrdered;
  })
    ? "received"
    : "partially_received";
}

// Batched lookup — one call for every variant instead of one per line item,
// using Shopify's nodes(ids:) so the loader can show a location picker up
// front for multi-location variants, and receivePurchaseOrderItems can
// resolve+validate every receipt's chosen location in a single round trip.
const VARIANT_LOCATIONS_QUERY = `
  query getVariantLocations($ids: [ID!]!) {
    nodes(ids: $ids) {
      ... on ProductVariant {
        id
        inventoryItem {
          id
          inventoryLevels(first: 50) {
            edges {
              node {
                location { id name }
                quantities(names: ["available"]) { quantity }
              }
            }
          }
        }
      }
    }
  }
`;

type VariantLocationsResponse = {
  data?: {
    nodes: Array<{
      id?: string;
      inventoryItem?: {
        id: string;
        inventoryLevels: { edges: Array<{ node: { location: { id: string; name: string }; quantities: Array<{ quantity: number }> } }> };
      } | null;
    } | null>;
  };
  extensions?: { cost?: { throttleStatus?: { currentlyAvailable: number; restoreRate: number } } };
  errors?: Array<{ message: string }>;
};

export type VariantLocationLevel = { inventoryItemId: string; locationId: string; locationName: string; available: number };

// Keyed by variant id (as a plain string, matching InventoryTracking's
// variantId.toString() convention elsewhere in this file).
export async function getVariantLocationLevels(
  admin: AdminApiContext,
  variantIds: bigint[],
): Promise<Map<string, VariantLocationLevel[]>> {
  const map = new Map<string, VariantLocationLevel[]>();
  if (variantIds.length === 0) return map;

  const ids = variantIds.map((id) => `gid://shopify/ProductVariant/${id.toString()}`);
  const res = await admin.graphql(VARIANT_LOCATIONS_QUERY, { variables: { ids } });
  const json: VariantLocationsResponse = await res.json();
  if (json.errors?.length) throw new Error(`Failed to look up inventory locations: ${json.errors.map((e) => e.message).join("; ")}`);

  for (const node of json.data?.nodes ?? []) {
    if (!node?.id || !node.inventoryItem) continue;
    const variantId = node.id.split("/").pop() as string;
    const levels = node.inventoryItem.inventoryLevels.edges.map((e) => ({
      inventoryItemId: node.inventoryItem!.id,
      locationId: e.node.location.id,
      locationName: e.node.location.name,
      available: e.node.quantities[0]?.quantity ?? 0,
    }));
    map.set(variantId, levels);
  }
  return map;
}

export type ShopLocationAddress = {
  address1: string | null; address2: string | null; city: string | null;
  province: string | null; zip: string | null; country: string | null; phone: string | null;
};
export type ShopLocation = { id: string; name: string; address?: ShopLocationAddress | null };

const SHOP_LOCATIONS_QUERY = `
  query getShopLocations {
    locations(first: 50, sortKey: NAME) {
      # Address comes back with the location so a purchase order can print a
      # real Ship To block without a second round trip.
      edges { node { id name address { address1 address2 city province zip country phone } } }
    }
  }
`;

// Every location in the shop, regardless of whether any given variant is
// stocked there yet — getVariantLocationLevels only reports locations
// Shopify already has inventory levels for, which hides locations a
// merchant hasn't activated a product at but still wants to order stock for.
export async function getShopLocations(admin: AdminApiContext): Promise<ShopLocation[]> {
  const res = await admin.graphql(SHOP_LOCATIONS_QUERY);
  const json: {
    data?: { locations?: { edges: Array<{ node: { id: string; name: string; address?: ShopLocationAddress | null } }> } };
  } = await res.json();
  return (json.data?.locations?.edges ?? []).map((e) => e.node);
}

// Feeds the product-detail Create Purchase Order card and the PO-receiving
// location pickers: one entry per *shop* location for every variant (not
// just locations that variant already has inventory tracked at), with
// `available` filled in from real inventory levels where they exist, or 0
// where the variant isn't activated there yet. This is what lets a merchant
// target any of their locations as a PO's destination — receivePurchaseOrderItems
// activates it in Shopify automatically the first time stock is received there.
export async function getVariantLocationsForPicker(
  admin: AdminApiContext,
  variantIds: bigint[],
): Promise<Map<string, VariantLocationLevel[]>> {
  const map = new Map<string, VariantLocationLevel[]>();
  if (variantIds.length === 0) return map;

  const [shopLocations, activatedByVariant] = await Promise.all([
    getShopLocations(admin),
    getVariantLocationLevels(admin, variantIds),
  ]);

  for (const id of variantIds) {
    const key = id.toString();
    const activated = activatedByVariant.get(key) ?? [];
    map.set(
      key,
      shopLocations.map((loc) => {
        const match = activated.find((a) => a.locationId === loc.id);
        return {
          inventoryItemId: match?.inventoryItemId ?? "",
          locationId: loc.id,
          locationName: loc.name,
          available: match?.available ?? 0,
        };
      }),
    );
  }
  return map;
}

export type VariantPricing = {
  sku: string | null;
  price: string | null;
  compareAtPrice: string | null;
  unitCost: string | null;
  imageUrl: string | null;
};

const VARIANT_PRICING_QUERY = `
  query getVariantPricing($ids: [ID!]!) {
    nodes(ids: $ids) {
      ... on ProductVariant {
        id
        sku
        price
        compareAtPrice
        image { url }
        product {
          featuredImage { url }
        }
        inventoryItem {
          unitCost { amount }
        }
      }
    }
  }
`;

// Feeds the Price column on the product-detail Create Purchase Order card —
// merchants ordering stock want to see what the item actually sells for
// (and whether it's currently marked down) alongside the cost they're
// paying the supplier for it. unitCost is Shopify's own live "Cost per
// item" — the same field syncLineCostsToShopify pushes to on every PO — so
// it's used as the Unit Cost field's starting value too, instead of our own
// InventoryTracking.unitCost column, which nothing ever writes to. sku is
// fetched live for the same reason — InventoryTracking.sku is only as fresh
// as the last product webhook, and a PO's SKU field should default to
// whatever Shopify actually has right now, not a possibly-stale copy.
export async function getVariantPricing(admin: AdminApiContext, variantIds: bigint[]): Promise<Map<string, VariantPricing>> {
  const map = new Map<string, VariantPricing>();
  if (variantIds.length === 0) return map;

  const ids = variantIds.map((id) => `gid://shopify/ProductVariant/${id.toString()}`);
  const res = await admin.graphql(VARIANT_PRICING_QUERY, { variables: { ids } });
  const json: {
    data?: {
      nodes: Array<{
        id?: string;
        sku?: string | null;
        price?: string | null;
        compareAtPrice?: string | null;
        image?: { url: string } | null;
        product?: { featuredImage?: { url: string } | null } | null;
        inventoryItem?: { unitCost: { amount: string } | null } | null;
      } | null>;
    };
  } = await res.json();
  for (const node of json.data?.nodes ?? []) {
    if (!node?.id) continue;
    const variantId = node.id.split("/").pop() as string;
    const imageUrl = node.image?.url ?? node.product?.featuredImage?.url ?? null;
    map.set(variantId, {
      sku: node.sku ?? null,
      price: node.price ?? null,
      compareAtPrice: node.compareAtPrice ?? null,
      unitCost: node.inventoryItem?.unitCost?.amount ?? null,
      imageUrl,
    });
  }
  return map;
}

// Overlays Shopify's live SKU, "Cost per item", selling price, and
// compare-at price onto rows sourced from InventoryTracking (whose own
// unitCost column nothing ever writes to — every PO with a cost pushes it to
// Shopify instead, see syncLineCostsToShopify — and which never carried
// price at all; sku is only as fresh as the last product webhook). Used by
// both the product-detail page and the general Purchase Orders picker, so
// their SKU, Unit Cost, and Price columns default to whatever Shopify
// actually has right now instead of a possibly-stale synced copy.
export async function withLiveUnitCost<T extends { variantId: string; sku: string | null; unitCost: number | null; lastUnitCost?: number | null; price: string | null; compareAtPrice: string | null }>(
  admin: AdminApiContext,
  rows: T[],
): Promise<T[]> {
  if (rows.length === 0) return rows;
  const pricing = await getVariantPricing(admin, rows.map((r) => BigInt(r.variantId))).catch(() => new Map<string, VariantPricing>());
  return rows.map((r) => {
    const live = pricing.get(r.variantId);
    const liveCost = parseFloat(live?.unitCost ?? "");
    return {
      ...r,
      sku: live?.sku ?? r.sku,
      unitCost: isNaN(liveCost) ? r.unitCost : liveCost,
      lastUnitCost: r.lastUnitCost ?? r.unitCost ?? null,
      price: live?.price ?? r.price,
      compareAtPrice: live?.compareAtPrice ?? r.compareAtPrice,
    };
  });
}

// Receives quantities against an ordered, confirmed or part-received PO. Pushes the
// new absolute quantity to Shopify's location for each variant *before*
// touching the DB — if that call fails, nothing is recorded as received.
// Deliberately does not write InventoryTracking.currentQuantity directly:
// app.products.tsx documents that the inventory webhook is the sole source
// of truth for quantity/status, so this goes through Shopify the same way
// every other quantity change does, and lets webhooks.inventory.tsx pick up
// the resulting inventory_levels/update event.
// A variant stocked at more than one location has no way to know which
// location a shipment actually arrived at, so the caller (PurchaseOrderDetail's
// location picker, fed by the loader's getVariantLocationsForPicker call) must
// supply locationId explicitly for those — this only guesses "the" location
// when there's exactly one to guess. Never silently picks one out of several
// (e.g. "whichever location Shopify returns first"), which could credit the
// wrong warehouse. The chosen (or preset) location doesn't need to already
// be stocked — it's activated in Shopify on the fly if it isn't yet, since
// the picker now offers every shop location, not just ones already tracked.
export type PurchaseOrderReceiptItem = {
  lineItemId: string;
  quantityReceived?: number;
  quantityDamaged?: number;
  quantityDefective?: number;
  quantityWrongItem?: number;
  quantityMissing?: number;
  rejectionNote?: string;
  locationId?: string;
};

export async function receivePurchaseOrderItems(
  shop: string,
  purchaseOrderId: string,
  receipts: PurchaseOrderReceiptItem[],
  admin: AdminApiContext,
  options?: { syncCostsToShopify?: boolean },
): Promise<{ status: PurchaseOrderStatus; syncedCostsCount: number }> {
  const po = await prisma.purchaseOrder.findFirst({
    where: { id: purchaseOrderId, shop },
    include: { lineItems: true },
  });
  if (!po) throw new Error("Purchase order not found.");
  if (!canReceiveStatus(po.status)) {
    throw new Error("This purchase order is not awaiting receipt.");
  }

  const lineItemsById = new Map(po.lineItems.map((li) => [li.id, li]));
  type ValidPoReceipt = {
    line: (typeof po.lineItems)[number];
    quantityReceived: number;
    quantityDamaged: number;
    quantityDefective: number;
    quantityWrongItem: number;
    quantityMissing: number;
    quantityRejected: number;
    rejectionNote?: string;
    locationId?: string;
  };

  const validReceipts: ValidPoReceipt[] = [];
  for (const r of receipts) {
    const line = lineItemsById.get(r.lineItemId);
    if (!line) continue;
    const totalAccounted =
      line.quantityReceived +
      (line.quantityRejected ??
        (line.quantityDamaged + line.quantityDefective + line.quantityWrongItem + line.quantityMissing));
    const remaining = Math.max(0, line.quantityOrdered - totalAccounted);

    const rawRec = Math.max(0, r.quantityReceived || 0);
    const rawDamaged = Math.max(0, r.quantityDamaged || 0);
    const rawDefective = Math.max(0, r.quantityDefective || 0);
    const rawWrong = Math.max(0, r.quantityWrongItem || 0);
    const rawMissing = Math.max(0, r.quantityMissing || 0);
    const rawTotal = rawRec + rawDamaged + rawDefective + rawWrong + rawMissing;

    if (rawTotal <= 0 || remaining <= 0) continue;

    let rec = rawRec;
    let damaged = rawDamaged;
    let defective = rawDefective;
    let wrong = rawWrong;
    let missing = rawMissing;

    if (rawTotal > remaining) {
      rec = Math.min(remaining, rawRec);
      const rem1 = remaining - rec;
      damaged = Math.min(rem1, rawDamaged);
      const rem2 = rem1 - damaged;
      defective = Math.min(rem2, rawDefective);
      const rem3 = rem2 - defective;
      wrong = Math.min(rem3, rawWrong);
      const rem4 = rem3 - wrong;
      missing = Math.min(rem4, rawMissing);
    }

    const rejected = damaged + defective + wrong + missing;
    if (rec > 0 || rejected > 0) {
      validReceipts.push({
        line,
        quantityReceived: rec,
        quantityDamaged: damaged,
        quantityDefective: defective,
        quantityWrongItem: wrong,
        quantityMissing: missing,
        quantityRejected: rejected,
        rejectionNote: r.rejectionNote?.trim(),
        locationId: r.locationId,
      });
    }
  }

  if (validReceipts.length === 0) {
    throw new Error("No valid quantities to receive.");
  }

  // Update Shopify inventory ONLY for accepted (good) units that are linked to Shopify
  let syncedCostsCount = 0;
  const acceptedReceipts = validReceipts.filter((r) => r.quantityReceived > 0);
  const shopifyReceipts = acceptedReceipts.filter((r) => r.line.productId > 0n && r.line.variantId > 0n);
  if (shopifyReceipts.length > 0) {
    // Group accepted receipts by (variantId + targetLocationId) to avoid duplicate inventoryItemId/locationId
    const grouped = new Map<
      string,
      { line: (typeof acceptedReceipts)[0]["line"]; totalReceived: number; targetLocationId: string | null }
    >();
    for (const { line, quantityReceived, locationId: receiptLocationId } of shopifyReceipts) {
      const targetLocationId = line.locationId ?? receiptLocationId ?? null;
      const key = `${line.variantId.toString()}:::${targetLocationId ?? "default"}`;
      const existing = grouped.get(key);
      if (existing) {
        existing.totalReceived += quantityReceived;
      } else {
        grouped.set(key, { line, totalReceived: quantityReceived, targetLocationId });
      }
    }

    const uniqueVariantIds = Array.from(new Set(shopifyReceipts.map((r) => r.line.variantId)));
    const levelsByVariant = await getVariantLocationLevels(admin, uniqueVariantIds);

    const quantities: Array<{ inventoryItemId: string; locationId: string; quantity: number; changeFromQuantity: null }> = [];
    for (const { line, totalReceived, targetLocationId } of grouped.values()) {
      const levels = levelsByVariant.get(line.variantId.toString()) ?? [];
      const existing = targetLocationId ? levels.find((l) => l.locationId === targetLocationId) : undefined;

      let level: VariantLocationLevel;
      if (existing) {
        level = existing;
      } else if (targetLocationId) {
        const inventoryItemId = levels[0]?.inventoryItemId;
        if (!inventoryItemId) {
          throw new Error(`Could not find inventory item for ${line.productTitle ?? line.sku}.`);
        }
        const { userErrors: activateErrors } = await activateInventoryAtLocation(admin, inventoryItemId, targetLocationId);
        if (activateErrors.length > 0) {
          throw new Error(`${line.productTitle ?? line.sku}: couldn't activate "${line.locationName ?? targetLocationId}" — ${activateErrors.join(", ")}`);
        }
        level = { inventoryItemId, locationId: targetLocationId, locationName: line.locationName ?? targetLocationId, available: 0 };
      } else if (levels.length === 1) {
        level = levels[0];
      } else if (levels.length === 0) {
        throw new Error(`Could not find inventory location for ${line.productTitle ?? line.sku}.`);
      } else {
        throw new Error(`${line.productTitle ?? line.sku} is stocked at ${levels.length} locations — choose which location received this shipment.`);
      }

      quantities.push({
        inventoryItemId: level.inventoryItemId,
        locationId: level.locationId,
        quantity: level.available + totalReceived,
        changeFromQuantity: null,
      });
    }

    const { userErrors: invErrs } = await setInventoryQuantities(admin, quantities, "received");
    if (invErrs.length > 0) throw new Error(invErrs.join(", "));

    // Auto-sync true Landed Cost (or invoice unitCost) to Shopify's InventoryItem.cost
    const shouldSyncCosts = options?.syncCostsToShopify !== false;
    if (shouldSyncCosts) {
      const updatedItemIds = new Set<string>();
      for (const { line } of grouped.values()) {
        const levels = levelsByVariant.get(line.variantId.toString()) ?? [];
        const inventoryItemId = levels[0]?.inventoryItemId;
        if (!inventoryItemId || updatedItemIds.has(inventoryItemId)) continue;

        // Prefer calculated true Landed Cost, fallback to line unit cost
        const effectiveCost = line.landedUnitCost ?? line.unitCost;
        if (effectiveCost != null && effectiveCost > 0) {
          try {
            const { userErrors } = await updateInventoryItemCost(admin, inventoryItemId, effectiveCost);
            if (userErrors.length > 0) {
              console.warn(`[ReceivePO] Failed to sync cost for ${line.productTitle ?? line.sku}:`, userErrors.join(", "));
            } else {
              updatedItemIds.add(inventoryItemId);
              syncedCostsCount++;
            }
          } catch (err) {
            console.error(`[ReceivePO] Error syncing cost for ${line.productTitle ?? line.sku}:`, err);
          }
        }
      }
    }
  }

  const status = await prisma.$transaction(async (tx) => {
    for (const item of validReceipts) {
      await tx.purchaseOrderLineItem.update({
        where: { id: item.line.id },
        data: {
          quantityReceived: { increment: item.quantityReceived },
          quantityDamaged: { increment: item.quantityDamaged },
          quantityDefective: { increment: item.quantityDefective },
          quantityWrongItem: { increment: item.quantityWrongItem },
          quantityMissing: { increment: item.quantityMissing },
          quantityRejected: { increment: item.quantityRejected },
          ...(item.rejectionNote
            ? {
                rejectionNote: item.line.rejectionNote
                  ? `${item.line.rejectionNote}\n${item.rejectionNote}`.slice(0, 2000)
                  : item.rejectionNote.slice(0, 2000),
              }
            : {}),
        },
      });
    }
    const refreshedLines = await tx.purchaseOrderLineItem.findMany({ where: { purchaseOrderId } });
    const status = nextStatus(refreshedLines);
    const existingPo = await tx.purchaseOrder.findUnique({
      where: { id: purchaseOrderId },
      select: { confirmedAt: true, receiptHistory: true, poNumber: true },
    });
    const shouldSetConfirmedAt =
      !existingPo?.confirmedAt && (status === "partially_received" || status === "received");

    const rawHistory = Array.isArray(existingPo?.receiptHistory)
      ? (existingPo.receiptHistory as unknown as PurchaseOrderReceiptLog[])
      : [];
    const receiptNumber = rawHistory.length + 1;
    const poNum = existingPo?.poNumber ?? po.poNumber;
    const grnNumber = `GRN-${poNum}-${String(receiptNumber).padStart(2, "0")}`;

    const receiptItems: PurchaseOrderReceiptItemLog[] = validReceipts.map((vr) => ({
      lineItemId: vr.line.id,
      productId: vr.line.productId ? String(vr.line.productId) : null,
      variantId: vr.line.variantId ? String(vr.line.variantId) : null,
      productTitle: vr.line.productTitle,
      variantTitle: vr.line.variantTitle,
      sku: vr.line.sku,
      quantityReceived: vr.quantityReceived,
      quantityDamaged: vr.quantityDamaged,
      quantityDefective: vr.quantityDefective,
      quantityWrongItem: vr.quantityWrongItem,
      quantityMissing: vr.quantityMissing,
      quantityRejected: vr.quantityRejected,
      rejectionNote: vr.rejectionNote || null,
      locationId: vr.locationId || vr.line.locationId || null,
      locationName: vr.line.locationName || null,
      unitCost: vr.line.unitCost,
    }));

    const totalBatchReceived = receiptItems.reduce((sum, item) => sum + item.quantityReceived, 0);
    const totalBatchDamaged = receiptItems.reduce((sum, item) => sum + item.quantityDamaged, 0);
    const totalBatchRejected = receiptItems.reduce((sum, item) => sum + item.quantityRejected, 0);

    const newReceiptLog: PurchaseOrderReceiptLog = {
      id: typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `rcpt_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      receiptNumber,
      grnNumber,
      receivedAt: new Date().toISOString(),
      receivedBy: "Store Staff",
      note: null,
      totalUnitsReceived: totalBatchReceived,
      totalUnitsDamaged: totalBatchDamaged,
      totalUnitsRejected: totalBatchRejected,
      items: receiptItems,
    };

    const updatedReceiptHistory = [...rawHistory, newReceiptLog];

    await tx.purchaseOrder.update({
      where: { id: purchaseOrderId },
      data: {
        status,
        receiptHistory: updatedReceiptHistory as any,
        ...(status === "received" ? { receivedAt: new Date() } : {}),
        ...(shouldSetConfirmedAt ? { confirmedAt: new Date() } : {}),
      },
    });
    return status;
  });

  return { status, syncedCostsCount: typeof syncedCostsCount !== "undefined" ? syncedCostsCount : 0 };
}

export type AdjustLineReceiptInput = {
  shop: string;
  purchaseOrderId: string;
  lineItemId: string;
  newDamaged: number;
  newDefective: number;
  newWrongItem: number;
  newMissing: number;
  note?: string;
  admin: AdminApiContext;
};

/**
 * Adjusts line receipt breakdown (accepted vs damaged/defective/wrong/missing) post-receive.
 * Synchronizes delta to Shopify inventory via inventoryAdjustQuantities.
 * Appends an audit log into receiptHistory.
 */
export async function adjustPurchaseOrderLineReceipt({
  shop,
  purchaseOrderId,
  lineItemId,
  newDamaged,
  newDefective,
  newWrongItem,
  newMissing,
  note,
  admin,
}: AdjustLineReceiptInput): Promise<{
  success: boolean;
  delta: number;
  newAccepted: number;
  newRejected: number;
  status: PurchaseOrderStatus;
}> {
  const po = await prisma.purchaseOrder.findFirst({
    where: { id: purchaseOrderId, shop },
    include: { lineItems: true },
  });
  if (!po) throw new Error("Purchase order not found.");

  const line = po.lineItems.find((l) => l.id === lineItemId);
  if (!line) throw new Error("Line item not found.");

  const prevRejected =
    line.quantityRejected ??
    (line.quantityDamaged + line.quantityDefective + line.quantityWrongItem + line.quantityMissing);
  const currentTotalAccounted = line.quantityReceived + prevRejected;

  const validDamaged = Math.max(0, Math.floor(newDamaged));
  const validDefective = Math.max(0, Math.floor(newDefective));
  const validWrong = Math.max(0, Math.floor(newWrongItem));
  const validMissing = Math.max(0, Math.floor(newMissing));
  const newTotalRejected = validDamaged + validDefective + validWrong + validMissing;

  const newAccepted = Math.max(0, currentTotalAccounted - newTotalRejected);
  const delta = newAccepted - line.quantityReceived;

  // If Shopify stock delta changed and line has a tracked variant:
  if (delta !== 0 && line.variantId > 0n) {
    const targetLocationId = line.locationId || po.shipToLocationId;
    if (targetLocationId) {
      const levelsMap = await getVariantLocationsForPicker(admin, [line.variantId]).catch(() => new Map<string, VariantLocationLevel[]>());
      const levels = levelsMap.get(line.variantId.toString()) ?? [];
      const level = levels.find((l: VariantLocationLevel) => l.locationId === targetLocationId) || levels[0];

      if (level?.inventoryItemId) {
        const reason = delta < 0 ? (validDamaged > line.quantityDamaged ? "damaged" : "correction") : "correction";
        const { userErrors } = await adjustInventoryQuantity(
          admin,
          level.inventoryItemId,
          level.locationId,
          delta,
          reason,
          level.available,
        );
        if (userErrors.length > 0) {
          throw new Error(`Shopify Inventory Adjustment Error: ${userErrors.join(", ")}`);
        }
      }
    }
  }

  // Update in database transaction
  const status = await prisma.$transaction(async (tx) => {
    await tx.purchaseOrderLineItem.update({
      where: { id: line.id },
      data: {
        quantityReceived: newAccepted,
        quantityDamaged: validDamaged,
        quantityDefective: validDefective,
        quantityWrongItem: validWrong,
        quantityMissing: validMissing,
        quantityRejected: newTotalRejected,
        ...(note
          ? {
              rejectionNote: line.rejectionNote
                ? `${line.rejectionNote}\n[Adjustment: ${note}]`.slice(0, 2000)
                : `[Adjustment: ${note}]`.slice(0, 2000),
            }
          : {}),
      },
    });

    const refreshedLines = await tx.purchaseOrderLineItem.findMany({ where: { purchaseOrderId } });
    const updatedStatus = nextStatus(refreshedLines);

    const rawHistory = Array.isArray(po.receiptHistory)
      ? (po.receiptHistory as unknown as PurchaseOrderReceiptLog[])
      : [];

    // Filter out any previous ADJ- entries to maintain clean physical receipt batches
    const genuineBatches = rawHistory.filter((b) => !b.grnNumber?.startsWith("ADJ-"));

    // Locate the batch that received this line item (starting from latest batch)
    let targetBatchIndex = -1;
    for (let i = genuineBatches.length - 1; i >= 0; i--) {
      if (genuineBatches[i].items?.some((it) => it.lineItemId === line.id)) {
        targetBatchIndex = i;
        break;
      }
    }

    if (targetBatchIndex !== -1) {
      const targetBatch = { ...genuineBatches[targetBatchIndex] };
      const hoursSinceReceipt = (Date.now() - new Date(targetBatch.receivedAt).getTime()) / (1000 * 60 * 60);
      if (hoursSinceReceipt > 48) {
        throw new Error("The 48-hour adjustment window for this receipt batch has closed to maintain audit and inventory integrity.");
      }
      const updatedItems = (targetBatch.items || []).map((it) => {
        if (it.lineItemId === line.id) {
          return {
            ...it,
            quantityReceived: Math.max(0, it.quantityReceived + delta),
            quantityDamaged: Math.max(0, it.quantityDamaged + (validDamaged - line.quantityDamaged)),
            quantityDefective: Math.max(0, it.quantityDefective + (validDefective - line.quantityDefective)),
            quantityWrongItem: Math.max(0, it.quantityWrongItem + (validWrong - line.quantityWrongItem)),
            quantityMissing: Math.max(0, it.quantityMissing + (validMissing - line.quantityMissing)),
            quantityRejected: Math.max(0, it.quantityRejected + (newTotalRejected - prevRejected)),
            rejectionNote: note || it.rejectionNote || null,
          };
        }
        return it;
      });

      targetBatch.items = updatedItems;
      targetBatch.totalUnitsReceived = updatedItems.reduce((sum, it) => sum + (it.quantityReceived || 0), 0);
      targetBatch.totalUnitsDamaged = updatedItems.reduce((sum, it) => sum + (it.quantityDamaged || 0), 0);
      targetBatch.totalUnitsRejected = updatedItems.reduce((sum, it) => sum + (it.quantityRejected || 0), 0);
      if (note) {
        targetBatch.note = targetBatch.note ? `${targetBatch.note} • Recount: ${note}` : `Recount: ${note}`;
      }

      genuineBatches[targetBatchIndex] = targetBatch;
    } else {
      // Fallback: If no previous batch had this item or history was empty, create Batch #1
      const batchNumber = genuineBatches.length + 1;
      const grnNumber = `GRN-${po.poNumber}-${String(batchNumber).padStart(2, "0")}`;
      genuineBatches.push({
        id: typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `rcpt_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
        receiptNumber: batchNumber,
        grnNumber,
        receivedAt: new Date().toISOString(),
        receivedBy: "Store Staff",
        note: note ? `Recount: ${note}` : null,
        totalUnitsReceived: newAccepted,
        totalUnitsDamaged: validDamaged,
        totalUnitsRejected: newTotalRejected,
        items: [
          {
            lineItemId: line.id,
            productId: line.productId ? String(line.productId) : null,
            variantId: line.variantId ? String(line.variantId) : null,
            productTitle: line.productTitle,
            variantTitle: line.variantTitle,
            sku: line.sku,
            quantityReceived: newAccepted,
            quantityDamaged: validDamaged,
            quantityDefective: validDefective,
            quantityWrongItem: validWrong,
            quantityMissing: validMissing,
            quantityRejected: newTotalRejected,
            rejectionNote: note || null,
            locationId: line.locationId,
            locationName: line.locationName,
            unitCost: line.unitCost,
          },
        ],
      });
    }

    await tx.purchaseOrder.update({
      where: { id: purchaseOrderId },
      data: {
        status: updatedStatus,
        receiptHistory: genuineBatches as any,
      },
    });

    return updatedStatus;
  });

  return {
    success: true,
    delta,
    newAccepted,
    newRejected: newTotalRejected,
    status,
  };
}

/**
 * Handles receiving replacement units directly from the Discrepancy Claim section.
 * Automatically syncs received replacement units into Shopify available inventory,
 * creates a dedicated GRN replacement log, and updates claimResolution.
 */
export async function receivePurchaseOrderReplacements(
  shop: string,
  purchaseOrderId: string,
  admin: any,
  options?: { note?: string }
): Promise<{ success: boolean; receivedUnits: number; grnNumber: string }> {
  const po = await prisma.purchaseOrder.findFirst({
    where: { id: purchaseOrderId, shop },
    include: { lineItems: true },
  });
  if (!po) throw new Error("Purchase order not found.");

  const damagedLines = po.lineItems.filter((li) => (li.quantityRejected ?? 0) > 0);
  if (damagedLines.length === 0) {
    throw new Error("No rejected or damaged items found to replace on this purchase order.");
  }

  const existingClaim = (po.claimResolution as any) || {};
  const expectedUnits = existingClaim.replacement?.expectedUnits ?? damagedLines.reduce((sum, li) => sum + (li.quantityRejected ?? 0), 0);
  const unitsToReceive = expectedUnits;

  // Sync to Shopify inventory for variants linked to Shopify
  const shopifyLines = damagedLines.filter((li) => li.productId > 0n && li.variantId > 0n);
  if (shopifyLines.length > 0) {
    const uniqueVariantIds = Array.from(new Set(shopifyLines.map((li) => li.variantId)));
    const levelsByVariant = await getVariantLocationLevels(admin, uniqueVariantIds);

    const quantities: Array<{ inventoryItemId: string; locationId: string; quantity: number; changeFromQuantity: null }> = [];
    for (const line of shopifyLines) {
      const replacementQty = line.quantityRejected ?? 0;
      if (replacementQty <= 0) continue;
      const levels = levelsByVariant.get(line.variantId.toString()) ?? [];
      const targetLocationId = line.locationId ?? (levels[0]?.locationId || null);
      const existing = targetLocationId ? levels.find((l) => l.locationId === targetLocationId) : levels[0];
      if (existing) {
        quantities.push({
          inventoryItemId: existing.inventoryItemId,
          locationId: existing.locationId,
          quantity: existing.available + replacementQty,
          changeFromQuantity: null,
        });
      }
    }

    if (quantities.length > 0) {
      const { userErrors: invErrs } = await setInventoryQuantities(admin, quantities, "received");
      if (invErrs.length > 0) throw new Error(invErrs.join(", "));
    }
  }

  // Create new GRN receipt log for replacement delivery
  const rawHistory = Array.isArray(po.receiptHistory)
    ? (po.receiptHistory as unknown as PurchaseOrderReceiptLog[])
    : [];
  const receiptNumber = rawHistory.length + 1;
  const grnNumber = `GRN-${po.poNumber}-${String(receiptNumber).padStart(2, "0")}`;

  const receiptItems: PurchaseOrderReceiptItemLog[] = damagedLines.map((li) => ({
    lineItemId: li.id,
    productId: li.productId ? String(li.productId) : null,
    variantId: li.variantId ? String(li.variantId) : null,
    productTitle: li.productTitle,
    variantTitle: li.variantTitle,
    sku: li.sku,
    quantityReceived: li.quantityRejected ?? 0,
    quantityDamaged: 0,
    quantityDefective: 0,
    quantityWrongItem: 0,
    quantityMissing: 0,
    quantityRejected: 0,
    rejectionNote: "Replacement delivery received in good condition",
    locationId: li.locationId || null,
    locationName: li.locationName || null,
    unitCost: li.unitCost,
  }));

  const newReceiptLog: PurchaseOrderReceiptLog = {
    id: typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `rcpt_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
    receiptNumber,
    grnNumber,
    receivedAt: new Date().toISOString(),
    receivedBy: "Store Staff",
    note: options?.note || "Replacement delivery for previous discrepancies",
    totalUnitsReceived: unitsToReceive,
    totalUnitsDamaged: 0,
    totalUnitsRejected: 0,
    items: receiptItems,
  };

  const updatedClaimResolution = {
    ...existingClaim,
    status: "replacement_expected",
    replacement: {
      ...existingClaim.replacement,
      receivedUnits: (existingClaim.replacement?.receivedUnits ?? 0) + unitsToReceive,
      status: "fully_received",
    },
    resolutionNote: `${existingClaim.resolutionNote ? existingClaim.resolutionNote + " · " : ""}Replacement delivery of ${unitsToReceive} units received & synced to Shopify inventory.`,
  };

  await prisma.$transaction([
    ...damagedLines.map((li) =>
      prisma.purchaseOrderLineItem.update({
        where: { id: li.id },
        data: {
          quantityReceived: { increment: li.quantityRejected ?? 0 },
        },
      })
    ),
    prisma.purchaseOrder.update({
      where: { id: purchaseOrderId },
      data: {
        receiptHistory: [...rawHistory, newReceiptLog] as any,
        claimResolution: updatedClaimResolution,
        status: "received",
      },
    }),
  ]);

  return { success: true, receivedUnits: unitsToReceive, grnNumber };
}


