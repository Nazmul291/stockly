import type { LoaderFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";

const TRANSFER_PRODUCTS_QUERY = `
  query GetTransferCandidateProducts($first: Int!, $variantsFirst: Int!, $inventoryLevelsFirst: Int!, $query: String) {
    products(first: $first, query: $query, sortKey: UPDATED_AT, reverse: true) {
      edges {
        node {
          id
          title
          status
          featuredMedia {
            preview {
              image {
                url
                altText
              }
            }
          }
          variants(first: $variantsFirst) {
            edges {
              node {
                id
                title
                sku
                inventoryQuantity
                image {
                  url
                }
                inventoryItem {
                  id
                  inventoryLevels(first: $inventoryLevelsFirst) {
                    edges {
                      node {
                        location {
                          id
                          name
                        }
                        quantities(names: ["available"]) {
                          name
                          quantity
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
  }
`;

function normalizeLocId(id?: string | null): string {
  if (!id) return "";
  return id.replace(/^gid:\/\/shopify\/Location\//, "").trim();
}

export type TransferProductCandidate = {
  productId: string;
  variantId: string;
  productTitle: string;
  variantTitle: string | null;
  sku: string | null;
  imageUrl: string | null;
  imageAlt?: string | null;
  currentQuantity: number;
  originAvailable: number;
  hasStockAtOrigin: boolean;
  locations: Array<{ locationId: string; locationName: string; available: number }>;
};

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { admin, session } = await authenticate.admin(request);
  const shop = session.shop;
  const url = new URL(request.url);

  const originLocationId = url.searchParams.get("originLocationId") || "";
  const search = (url.searchParams.get("search") ?? "").trim();
  const first = Math.min(25, Math.max(1, parseInt(url.searchParams.get("first") || "20", 10)));

  // If search is empty, query without filter to return all store catalog products
  let graphqlQuery: string | undefined = undefined;
  if (search) {
    graphqlQuery = `title:*${search}* OR sku:*${search}*`;
  }

  try {
    const res = await admin.graphql(TRANSFER_PRODUCTS_QUERY, {
      variables: {
        first,
        variantsFirst: 25,
        inventoryLevelsFirst: 10,
        query: graphqlQuery,
      },
    });
    const json = await res.json();
    const edges = json.data?.products?.edges ?? [];

    const candidates: TransferProductCandidate[] = [];

    for (const pEdge of edges) {
      const p = pEdge.node;
      const productId = p.id.split("/").pop() || p.id;
      const featuredImage = p.featuredMedia?.preview?.image?.url || null;
      const featuredAlt = p.featuredMedia?.preview?.image?.altText || null;

      for (const vEdge of p.variants?.edges ?? []) {
        const v = vEdge.node;
        const variantId = v.id.split("/").pop() || v.id;
        const imageUrl = v.image?.url || featuredImage;

        const locations = (v.inventoryItem?.inventoryLevels?.edges ?? []).map((lEdge: any) => {
          const loc = lEdge.node.location;
          const avail = lEdge.node.quantities?.find((q: any) => q.name === "available")?.quantity ?? 0;
          return {
            locationId: loc?.id ? String(loc.id) : "",
            locationName: loc?.name ?? "",
            available: avail,
          };
        });

        const match = locations.find((l: any) => normalizeLocId(l.locationId) === normalizeLocId(originLocationId));
        const originAvailable = match ? match.available : (originLocationId ? 0 : v.inventoryQuantity ?? 0);

        candidates.push({
          productId: String(productId),
          variantId: String(variantId),
          productTitle: p.title || "Untitled Product",
          variantTitle: v.title !== "Default Title" ? v.title : null,
          sku: v.sku || null,
          imageUrl,
          imageAlt: featuredAlt,
          currentQuantity: v.inventoryQuantity ?? 0,
          originAvailable,
          hasStockAtOrigin: originAvailable > 0,
          locations,
        });
      }
    }

    // Sort: prioritize items that have available stock at the selected origin location first!
    candidates.sort((a, b) => {
      if (a.hasStockAtOrigin && !b.hasStockAtOrigin) return -1;
      if (!a.hasStockAtOrigin && b.hasStockAtOrigin) return 1;
      return b.originAvailable - a.originAvailable;
    });

    return Response.json({ success: true, products: candidates });
  } catch (error) {
    console.error("Failed to query transfer candidate products:", error);

    // Fallback to database inventory_tracking if Shopify GraphQL has issues
    try {
      const dbRows = await prisma.inventoryTracking.findMany({
        where: {
          shop,
          ...(search
            ? {
                OR: [
                  { productTitle: { contains: search, mode: "insensitive" } },
                  { sku: { contains: search, mode: "insensitive" } },
                ],
              }
            : {}),
        },
        take: first,
        orderBy: { currentQuantity: "desc" },
      });

      const fallbackCandidates: TransferProductCandidate[] = dbRows.map((r) => ({
        productId: r.productId.toString(),
        variantId: r.variantId.toString(),
        productTitle: r.productTitle || "Product",
        variantTitle: r.variantTitle,
        sku: r.sku,
        imageUrl: r.imageUrl,
        imageAlt: r.imageAlt,
        currentQuantity: r.currentQuantity,
        originAvailable: r.currentQuantity,
        hasStockAtOrigin: r.currentQuantity > 0,
        locations: [],
      }));

      return Response.json({ success: true, products: fallbackCandidates });
    } catch (dbErr) {
      return Response.json(
        { success: false, error: error instanceof Error ? error.message : "Failed to load products", products: [] },
        { status: 500 },
      );
    }
  }
};
