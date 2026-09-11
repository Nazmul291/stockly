import type { AdminApiContext } from "@shopify/shopify-app-react-router/server";
import prisma from "../db.server";
import { activateInventoryAtLocation } from "./shopify-inventory.server";

export type RawCsvRowInput = {
  rowId: string;
  sku?: string;
  barcode?: string;
  title?: string;
  quantity?: number;
  unitCost?: number;
  location?: string;
  vendor?: string;
  tags?: string;
};

export type ReconciledItem = {
  rowId: string;
  rawSku: string;
  rawBarcode: string;
  rawTitle: string;
  rawVendor?: string | null;
  rawTags?: string | null;
  quantity: number;
  unitCost: number | null;
  locationName: string | null;
  status: "matched" | "ambiguous" | "unmatched";
  matchedProduct?: {
    productId: string;
    variantId: string;
    productTitle: string;
    variantTitle: string | null;
    sku: string | null;
    barcode: string | null;
    imageUrl: string | null;
    currentQuantity: number;
    unitCost: number | null;
  };
  candidates?: Array<{
    productId: string;
    variantId: string;
    productTitle: string;
    variantTitle: string | null;
    sku: string | null;
    imageUrl: string | null;
  }>;
};

export type ReconciliationResult = {
  items: ReconciledItem[];
  summary: {
    total: number;
    matched: number;
    ambiguous: number;
    unmatched: number;
  };
};

/**
 * Reconciles parsed CSV items against Stockly's store database (InventoryTracking).
 * Performs exact SKU matching, Barcode matching, and title search fallback.
 */
export async function reconcileCsvRows(
  shop: string,
  rows: RawCsvRowInput[],
  admin?: AdminApiContext,
): Promise<ReconciliationResult> {
  const cleanRows = rows.map((r, idx) => ({
    rowId: r.rowId || `row_${idx + 1}`,
    sku: (r.sku ?? "").trim(),
    barcode: (r.barcode ?? "").trim(),
    title: (r.title ?? "").trim(),
    quantity: Math.max(1, Math.round(r.quantity ?? 1)),
    unitCost: typeof r.unitCost === "number" && !Number.isNaN(r.unitCost) && r.unitCost >= 0 ? r.unitCost : null,
    location: (r.location ?? "").trim() || null,
    vendor: (r.vendor ?? "").trim() || null,
    tags: (r.tags ?? "").trim() || null,
  }));

  // Collect unique non-empty SKUs and Barcodes for fast batch querying
  const skus = Array.from(new Set(cleanRows.map((r) => r.sku).filter(Boolean)));

  const matchedBySku = skus.length > 0
    ? await prisma.inventoryTracking.findMany({
        where: {
          shop,
          sku: { in: skus, mode: "insensitive" },
        },
      })
    : [];

  const skuMap = new Map<string, (typeof matchedBySku)[0]>();
  for (const m of matchedBySku) {
    if (m.sku) {
      skuMap.set(m.sku.toLowerCase(), m);
    }
  }

  type ShopifyMatchedVariant = {
    productId: string;
    variantId: string;
    productTitle: string;
    variantTitle: string | null;
    sku: string | null;
    barcode: string | null;
    imageUrl: string | null;
    currentQuantity: number;
    unitCost: number | null;
    productStatus: string;
  };

  const shopifyVariantsBySku = new Map<string, ShopifyMatchedVariant>();
  const shopifyVariantsByBarcode = new Map<string, ShopifyMatchedVariant>();

  // If admin context is provided, fetch missing items directly from Shopify GraphQL (including DRAFT products)
  const remainingRows = cleanRows.filter((r) => {
    const skuKey = r.sku ? r.sku.toLowerCase() : "";
    return !skuKey || !skuMap.has(skuKey);
  });

  if (admin && remainingRows.length > 0) {
    const missingSkus = Array.from(new Set(remainingRows.map((r) => r.sku).filter(Boolean)));
    const missingBarcodes = Array.from(new Set(remainingRows.map((r) => r.barcode).filter(Boolean)));

    const CHUNK_SIZE = 25;
    const allSearchItems: Array<{ type: "sku" | "barcode"; value: string }> = [
      ...missingSkus.map((s) => ({ type: "sku" as const, value: s })),
      ...missingBarcodes.map((b) => ({ type: "barcode" as const, value: b })),
    ];

    for (let i = 0; i < allSearchItems.length; i += CHUNK_SIZE) {
      const chunk = allSearchItems.slice(i, i + CHUNK_SIZE);
      const queryClauses = chunk.map((item) => `${item.type}:"${item.value.replace(/["\\]/g, "")}"`);
      const queryString = queryClauses.join(" OR ");

      try {
        const res = await admin.graphql(
          `query getVariantsForReconciliation($query: String!) {
            productVariants(first: 50, query: $query) {
              edges {
                node {
                  id
                  title
                  sku
                  barcode
                  inventoryQuantity
                  inventoryItem {
                    unitCost { amount }
                  }
                  product {
                    id
                    title
                    status
                    featuredMedia {
                      preview {
                        image { url }
                      }
                    }
                  }
                }
              }
            }
          }`,
          { variables: { query: queryString } },
        );

        const json: {
          data?: {
            productVariants?: {
              edges?: Array<{
                node?: {
                  id?: string;
                  title?: string | null;
                  sku?: string | null;
                  barcode?: string | null;
                  inventoryQuantity?: number | null;
                  inventoryItem?: { unitCost?: { amount?: string } } | null;
                  product?: {
                    id?: string;
                    title?: string;
                    status?: string;
                    featuredMedia?: { preview?: { image?: { url?: string } } };
                  } | null;
                } | null;
              }>;
            };
          };
        } = await res.json();

        for (const edge of json.data?.productVariants?.edges ?? []) {
          const node = edge?.node;
          if (!node?.id || !node.product?.id) continue;
          const rawVariantId = node.id.replace(/\D/g, "");
          const rawProductId = node.product.id.replace(/\D/g, "");
          const costAmount = node.inventoryItem?.unitCost?.amount;
          const unitCost = costAmount && !isNaN(parseFloat(costAmount)) ? parseFloat(costAmount) : null;

          const matchObj: ShopifyMatchedVariant = {
            productId: rawProductId,
            variantId: rawVariantId,
            productTitle: node.product.title ?? "Untitled Product",
            variantTitle: node.title ?? null,
            sku: node.sku ?? null,
            barcode: node.barcode ?? null,
            imageUrl: node.product.featuredMedia?.preview?.image?.url ?? null,
            currentQuantity: node.inventoryQuantity ?? 0,
            unitCost,
            productStatus: node.product.status ?? "ACTIVE",
          };

          if (node.sku) {
            shopifyVariantsBySku.set(node.sku.toLowerCase(), matchObj);
          }
          if (node.barcode) {
            shopifyVariantsByBarcode.set(node.barcode.toLowerCase(), matchObj);
          }
        }
      } catch (err) {
        console.warn("[PO Import] Failed to fetch Shopify variants for reconciliation:", err);
      }
    }
  }

  const items: ReconciledItem[] = [];

  for (const r of cleanRows) {
    const skuKey = r.sku ? r.sku.toLowerCase() : "";
    const barcodeKey = r.barcode ? r.barcode.toLowerCase() : "";
    const directSkuMatch = skuKey ? skuMap.get(skuKey) : undefined;

    if (directSkuMatch) {
      items.push({
        rowId: r.rowId,
        rawSku: r.sku,
        rawBarcode: r.barcode,
        rawTitle: r.title,
        rawVendor: r.vendor,
        rawTags: r.tags,
        quantity: r.quantity,
        unitCost: r.unitCost ?? directSkuMatch.unitCost ?? null,
        locationName: r.location,
        status: "matched",
        matchedProduct: {
          productId: directSkuMatch.productId.toString(),
          variantId: directSkuMatch.variantId.toString(),
          productTitle: directSkuMatch.productTitle ?? "Untitled Product",
          variantTitle: directSkuMatch.variantTitle ?? null,
          sku: directSkuMatch.sku ?? null,
          barcode: null,
          imageUrl: directSkuMatch.imageUrl ?? null,
          currentQuantity: directSkuMatch.currentQuantity,
          unitCost: directSkuMatch.unitCost ?? null,
        },
      });
      continue;
    }

    // Match from Shopify GraphQL (includes DRAFT products and products not yet in local tracking table)
    const shopifyMatch = (skuKey ? shopifyVariantsBySku.get(skuKey) : undefined)
      ?? (barcodeKey ? shopifyVariantsByBarcode.get(barcodeKey) : undefined);

    if (shopifyMatch) {
      items.push({
        rowId: r.rowId,
        rawSku: r.sku,
        rawBarcode: r.barcode,
        rawTitle: r.title,
        rawVendor: r.vendor,
        rawTags: r.tags,
        quantity: r.quantity,
        unitCost: r.unitCost ?? shopifyMatch.unitCost ?? null,
        locationName: r.location,
        status: "matched",
        matchedProduct: {
          productId: shopifyMatch.productId,
          variantId: shopifyMatch.variantId,
          productTitle: shopifyMatch.productTitle,
          variantTitle: shopifyMatch.variantTitle,
          sku: shopifyMatch.sku,
          barcode: shopifyMatch.barcode,
          imageUrl: shopifyMatch.imageUrl,
          currentQuantity: shopifyMatch.currentQuantity,
          unitCost: shopifyMatch.unitCost,
        },
      });
      continue;
    }

    // If no direct SKU match, try title fuzzy search if title exists
    let titleCandidates: typeof matchedBySku = [];
    if (r.title && r.title.length >= 3) {
      titleCandidates = await prisma.inventoryTracking.findMany({
        where: {
          shop,
          OR: [
            { productTitle: { contains: r.title, mode: "insensitive" } },
            { variantTitle: { contains: r.title, mode: "insensitive" } },
          ],
        },
        take: 5,
      });
    }

    if (titleCandidates.length === 1) {
      // High confidence match by title if only 1 exists and no explicit SKU conflict
      const cand = titleCandidates[0];
      const isSkuConflict = Boolean(r.sku && cand.sku && r.sku.toLowerCase() !== cand.sku.toLowerCase());
      const status: "matched" | "ambiguous" = isSkuConflict ? "ambiguous" : "matched";
      items.push({
        rowId: r.rowId,
        rawSku: r.sku,
        rawBarcode: r.barcode,
        rawTitle: r.title,
        rawVendor: r.vendor,
        rawTags: r.tags,
        quantity: r.quantity,
        unitCost: r.unitCost ?? cand.unitCost ?? null,
        locationName: r.location,
        status,
        matchedProduct: {
          productId: cand.productId.toString(),
          variantId: cand.variantId.toString(),
          productTitle: cand.productTitle ?? "Untitled Product",
          variantTitle: cand.variantTitle ?? null,
          sku: r.sku || cand.sku || null,
          barcode: null,
          imageUrl: cand.imageUrl ?? null,
          currentQuantity: cand.currentQuantity,
          unitCost: cand.unitCost ?? null,
        },
        candidates: titleCandidates.map((c) => ({
          productId: c.productId.toString(),
          variantId: c.variantId.toString(),
          productTitle: c.productTitle ?? "Untitled Product",
          variantTitle: c.variantTitle ?? null,
          sku: c.sku ?? null,
          imageUrl: c.imageUrl ?? null,
        })),
      });
    } else if (titleCandidates.length > 1) {
      // Ambiguous multiple choices
      items.push({
        rowId: r.rowId,
        rawSku: r.sku,
        rawBarcode: r.barcode,
        rawTitle: r.title,
        rawVendor: r.vendor,
        rawTags: r.tags,
        quantity: r.quantity,
        unitCost: r.unitCost,
        locationName: r.location,
        status: "ambiguous",
        candidates: titleCandidates.map((c) => ({
          productId: c.productId.toString(),
          variantId: c.variantId.toString(),
          productTitle: c.productTitle ?? "Untitled Product",
          variantTitle: c.variantTitle ?? null,
          sku: c.sku ?? null,
          imageUrl: c.imageUrl ?? null,
        })),
      });
    } else {
      // Unmatched row
      items.push({
        rowId: r.rowId,
        rawSku: r.sku,
        rawBarcode: r.barcode,
        rawTitle: r.title,
        rawVendor: r.vendor,
        rawTags: r.tags,
        quantity: r.quantity,
        unitCost: r.unitCost,
        locationName: r.location,
        status: "unmatched",
      });
    }
  }

  const summary = {
    total: items.length,
    matched: items.filter((i) => i.status === "matched").length,
    ambiguous: items.filter((i) => i.status === "ambiguous").length,
    unmatched: items.filter((i) => i.status === "unmatched").length,
  };

  return { items, summary };
}

const PRODUCT_CREATE_MUTATION = `
  mutation createDraftProduct($product: ProductCreateInput!) {
    productCreate(product: $product) {
      product {
        id
        title
        variants(first: 5) {
          nodes {
            id
            sku
            barcode
            inventoryItem {
              id
            }
          }
        }
      }
      userErrors {
        field
        message
      }
    }
  }
`;

const PRODUCT_VARIANTS_BULK_UPDATE_MUTATION = `
  mutation productVariantsBulkUpdate($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
    productVariantsBulkUpdate(productId: $productId, variants: $variants) {
      productVariants {
        id
        sku
        barcode
        inventoryItem {
          id
        }
      }
      userErrors {
        field
        message
      }
    }
  }
`;

export type DraftProductInput = {
  rowId: string;
  title: string;
  sku: string;
  barcode?: string;
  unitCost?: number | null;
  vendor?: string | null;
  tags?: string | null;
};

export type CreatedDraftProductResult = {
  rowId: string;
  productId: string;
  variantId: string;
  inventoryItemId?: string;
  productTitle: string;
  sku: string;
  unitCost?: number | null;
};

/**
 * Creates Draft products in Shopify for items in the CSV that do not exist yet.
 * Sets status to DRAFT, assigns SKU, cost, vendor, tags, and tracking.
 * Automatically saves new records in local InventoryTracking so createPurchaseOrder
 * finds them instantly and receiving works with zero friction.
 */
export async function createDraftProductsForUnmatched(
  admin: AdminApiContext,
  shop: string,
  items: DraftProductInput[],
  targetLocationId?: string,
): Promise<{ created: CreatedDraftProductResult[]; errors: string[] }> {
  const created: CreatedDraftProductResult[] = [];
  const errors: string[] = [];

  for (const item of items) {
    const productTitle = item.title.trim() || item.sku.trim() || "New Supplier Product";
    const sku = item.sku.trim() || `SKU-${Date.now().toString().slice(-6)}`;

    try {
      // 1. Create Draft Product
      const res = await admin.graphql(PRODUCT_CREATE_MUTATION, {
        variables: {
          product: {
            title: productTitle,
            status: "DRAFT",
            vendor: item.vendor?.trim() || undefined,
            tags: item.tags ? item.tags.split(",").map((t) => t.trim()).filter(Boolean) : undefined,
          },
        },
      });

      const json: {
        data?: {
          productCreate?: {
            product?: {
              id: string;
              title: string;
              variants: {
                nodes: Array<{
                  id: string;
                  sku: string | null;
                  barcode: string | null;
                  inventoryItem: { id: string } | null;
                }>;
              };
            };
            userErrors?: Array<{ message: string }>;
          };
        };
      } = await res.json();

      const userErrors = json.data?.productCreate?.userErrors ?? [];
      if (userErrors.length > 0 || !json.data?.productCreate?.product) {
        errors.push(`Failed to create product "${productTitle}": ${userErrors.map((e) => e.message).join(", ")}`);
        continue;
      }

      const product = json.data.productCreate.product;
      const defaultVariant = product.variants.nodes[0];

      if (!defaultVariant) {
        errors.push(`Created product "${productTitle}" but found no default variant.`);
        continue;
      }

      // 2. Update variant with SKU, barcode, cost & inventory tracking
      // Note: In Shopify GraphQL 2024-04+, `sku` belongs in `inventoryItem.sku`, while `barcode` is directly on `ProductVariantsBulkInput`.
      const updateRes = await admin.graphql(PRODUCT_VARIANTS_BULK_UPDATE_MUTATION, {
        variables: {
          productId: product.id,
          variants: [
            {
              id: defaultVariant.id,
              barcode: item.barcode?.trim() || undefined,
              inventoryItem: {
                sku,
                cost: typeof item.unitCost === "number" && item.unitCost > 0 ? item.unitCost.toFixed(2) : undefined,
                tracked: true,
              },
            },
          ],
        },
      });

      const updateJson: {
        data?: {
          productVariantsBulkUpdate?: {
            productVariants?: Array<{
              id: string;
              sku: string | null;
              inventoryItem: { id: string } | null;
            }>;
            userErrors?: Array<{ message: string }>;
          };
        };
      } = await updateRes.json();

      const updateErrors = updateJson.data?.productVariantsBulkUpdate?.userErrors ?? [];
      if (updateErrors.length > 0) {
        console.warn(`[PO Import] Variant update warning for "${sku}":`, updateErrors);
      }

      const updatedVariant = updateJson.data?.productVariantsBulkUpdate?.productVariants?.[0] || defaultVariant;
      const rawProductId = product.id.replace(/\D/g, "");
      const rawVariantId = updatedVariant.id.replace(/\D/g, "");
      const inventoryItemId = updatedVariant.inventoryItem?.id;

      // 3. Activate at target location if specified
      if (targetLocationId && inventoryItemId) {
        try {
          await activateInventoryAtLocation(admin, inventoryItemId, targetLocationId);
        } catch (actErr) {
          console.warn(`[PO Import] Could not pre-activate inventory at location:`, actErr);
        }
      }

      // 4. Save to local InventoryTracking table
      await prisma.inventoryTracking.upsert({
        where: {
          shop_variantId: {
            shop,
            variantId: BigInt(rawVariantId),
          },
        },
        create: {
          shop,
          productId: BigInt(rawProductId),
          variantId: BigInt(rawVariantId),
          productTitle,
          variantTitle: "Default Title",
          sku,
          currentQuantity: 0,
          unitCost: item.unitCost ?? null,
          vendor: item.vendor?.trim() || null,
          tags: item.tags?.trim() || null,
          monitoringEnabled: true,
        },
        update: {
          productTitle,
          sku,
          unitCost: item.unitCost ?? null,
          vendor: item.vendor?.trim() || undefined,
          tags: item.tags?.trim() || undefined,
        },
      });

      created.push({
        rowId: item.rowId,
        productId: rawProductId,
        variantId: rawVariantId,
        inventoryItemId,
        productTitle,
        sku,
        unitCost: item.unitCost,
      });
    } catch (err) {
      console.error(`[PO Import] Error creating draft product for "${sku}":`, err);
      errors.push(`Error creating product for "${sku}": ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  return { created, errors };
}
