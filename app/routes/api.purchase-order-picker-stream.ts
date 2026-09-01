import type { LoaderFunctionArgs } from "react-router";
import { authenticatedSingleShotJSON } from "../lib/sse.server";
import { previewPurchaseOrders, searchTrackedProducts, withLiveUnitCost, getShopLocations, getVariantLocationsForPicker } from "../lib/purchase-order.server";
import prisma from "../db.server";
import { getCachedSession } from "../lib/shop-cache.server";
import { canUseFeature } from "../lib/plan-limits";

// Backs the general Purchase Orders page's Create Purchase Order modal —
// deliberately its own resource route (no default export / UI component),
// not query params on app.purchase-orders._index.tsx's own loader. A plain
// fetch() to a route that *does* have a component gets treated as a normal
// document request and returns full rendered HTML instead of data (that's
// what a raw fetch() to the page route was doing before this route existed
// — "Unexpected token '<'" trying to JSON.parse the HTML). Routes with no
// component always just return whatever the loader returns, however
// they're requested, which is what makes them safe for both useFetcher()
// and useSSEData's plain fetch() alike.
export const loader = ({ request }: LoaderFunctionArgs) =>
  authenticatedSingleShotJSON(request, async ({ admin, shop }) => {
    const url = new URL(request.url);
    const intent = url.searchParams.get("intent");

    // Suppliers + shop locations for the Create Purchase Order modal —
    // fetched lazily on this route only when the modal actually opens
    // (e.g. from the Products page's toolbar button), rather than on every
    // page's own loader. Products page loads product data in the
    // background already (api.products-stream.ts) and stays fast for
    // merchants who never touch purchase orders — this keeps that true.
    if (intent === "context") {
      const [suppliers, locations] = await Promise.all([
        prisma.supplier.findMany({ where: { shop }, select: { id: true, name: true, paymentTerms: true }, orderBy: { name: "asc" } }),
        getShopLocations(admin).catch(() => []),
      ]);
      return { suppliers, locations };
    }

    if (intent === "search_products") {
      const search = (url.searchParams.get("search") ?? "").trim();
      const products = await searchTrackedProducts(shop, { search });

      if (products.length > 0) {
        const variantIds = products.map((p) => BigInt(p.variantId));
        const [pricing, variantLocations] = await Promise.all([
          withLiveUnitCost(admin, products),
          getVariantLocationsForPicker(admin, variantIds).catch(() => new Map()),
        ]);

        const withLocations = pricing.map((p) => ({
          ...p,
          locations: variantLocations.get(p.variantId) || [],
        }));

        return { products: withLocations };
      }

      // Fallback to direct Shopify GraphQL catalog search if DB has no tracked items matching
      const gqlQuery = search ? `title:*${search}* OR sku:*${search}*` : "status:active";
      const CATALOG_QUERY = `
        query SearchShopifyCatalog($query: String!) {
          products(first: 25, query: $query) {
            edges {
              node {
                id
                title
                featuredMedia { preview { image { url altText } } }
                variants(first: 50) {
                  edges {
                    node {
                      id
                      title
                      sku
                      price
                      compareAtPrice
                      image { url }
                      inventoryQuantity
                      inventoryItem {
                        id
                        unitCost { amount }
                        inventoryLevels(first: 25) {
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
              }
            }
          }
        }
      `;

      try {
        const res = await admin.graphql(CATALOG_QUERY, { variables: { query: gqlQuery } });
        const json = await res.json();
        const catalogProducts: any[] = [];

        for (const pEdge of json.data?.products?.edges ?? []) {
          const p = pEdge.node;
          const productId = p.id.split("/").pop() || "";
          const pImage = p.featuredMedia?.preview?.image?.url || null;
          const pAlt = p.featuredMedia?.preview?.image?.altText || null;

          for (const vEdge of p.variants?.edges ?? []) {
            const v = vEdge.node;
            const variantId = v.id.split("/").pop() || "";
            const vImage = v.image?.url || pImage;

            const locations = (v.inventoryItem?.inventoryLevels?.edges ?? []).map((lEdge: any) => ({
              inventoryItemId: v.inventoryItem?.id || "",
              locationId: lEdge.node.location.id,
              locationName: lEdge.node.location.name,
              available: lEdge.node.quantities?.[0]?.quantity ?? 0,
            }));

            const unitCostNum = parseFloat(v.inventoryItem?.unitCost?.amount ?? "");

            catalogProducts.push({
              productId,
              variantId,
              productTitle: p.title,
              variantTitle: v.title !== "Default Title" ? v.title : null,
              sku: v.sku || null,
              imageUrl: vImage,
              imageAlt: pAlt,
              currentQuantity: v.inventoryQuantity ?? 0,
              stockOutDays: null,
              avgDailySales: null,
              unitCost: isNaN(unitCostNum) ? null : unitCostNum,
              lastUnitCost: isNaN(unitCostNum) ? null : unitCostNum,
              price: v.price || null,
              compareAtPrice: v.compareAtPrice || null,
              supplierId: null,
              suggestedQuantity: 10,
              locations,
            });
          }
        }

        return { products: catalogProducts };
      } catch (err) {
        console.warn("Shopify catalog fallback query error:", err);
        return { products: [] };
      }
    }

    // Default: suggested_lines.
    //
    // Gated where "context" and "search_products" are not: every plan can
    // build a purchase order by hand, so they need the supplier list and
    // product search. What the Reorder Planner adds — the app working out
    // which products are due and how many to order — is the Professional
    // and Enterprise feature, so an unsubscribed caller gets an empty
    // preview rather than the suggestions.
    const storeSession = await getCachedSession(shop);
    if (!canUseFeature(storeSession?.plan ?? null, "reorderPlanner")) {
      return { preview: [] };
    }

    const supplierId = url.searchParams.get("supplierId");
    const preview = await previewPurchaseOrders(shop, supplierId ? [supplierId] : undefined);
    const withLiveCosts = await Promise.all(
      preview.map(async (group) => ({ ...group, lines: await withLiveUnitCost(admin, group.lines) })),
    );
    return { preview: withLiveCosts };
  });
