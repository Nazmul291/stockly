import type { LoaderFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";

const UNFULFILLED_ORDERS_QUERY = `
  query GetUnfulfilledOrders($query: String!, $first: Int!) {
    orders(first: $first, query: $query, sortKey: CREATED_AT, reverse: true) {
      edges {
        node {
          id
          name
          createdAt
          displayFulfillmentStatus
          lineItems(first: 10) {
            edges {
              node {
                id
                name
                title
                quantity
                currentQuantity
                unfulfilledQuantity
                sku
                image {
                  url
                }
                product {
                  id
                  legacyResourceId
                  title
                }
                variant {
                  id
                  legacyResourceId
                  title
                  sku
                  image {
                    url
                  }
                  inventoryItem {
                    id
                    inventoryLevels(first: 5) {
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
  }
`;

export type UnfulfilledOrderCandidate = {
  id: string;
  name: string;
  createdAt: string;
  customerName: string | null;
  displayFulfillmentStatus: string;
  transferStatus?: string | null;
  activeTransferNumber?: string | null;
  activeTransferId?: string | null;
  lineItems: Array<{
    lineItemId: string;
    productId: string;
    variantId: string;
    productTitle: string;
    variantTitle: string | null;
    sku: string | null;
    imageUrl: string | null;
    quantity: number;
    locations?: Array<{ locationId: string; locationName: string; available: number }>;
  }>;
};

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { admin, session } = await authenticate.admin(request);
  const shop = session.shop;
  const url = new URL(request.url);
  const search = (url.searchParams.get("search") ?? "").trim();
  const first = Math.min(25, Math.max(1, parseInt(url.searchParams.get("first") || "25", 10)));

  let graphqlQuery = "fulfillment_status:unfulfilled OR fulfillment_status:partial";
  if (search) {
    graphqlQuery = `(${graphqlQuery}) AND (name:*${search}* OR id:${search})`;
  }

  try {
    const [res, activeTransferItems] = await Promise.all([
      admin.graphql(UNFULFILLED_ORDERS_QUERY, {
        variables: { query: graphqlQuery, first },
      }),
      prisma.inventoryTransferLineItem.findMany({
        where: {
          orderId: { not: null },
          transfer: {
            shop,
            status: { in: ["draft", "in_transit", "partially_received", "completed"] },
          },
        },
        select: {
          orderId: true,
          orderName: true,
          transfer: {
            select: {
              id: true,
              transferNumber: true,
              status: true,
            },
          },
        },
      }),
    ]);

    const activeOrderTransfersMap = new Map<string, { transferId: string; transferNumber: string; status: string }>();
    for (const item of activeTransferItems) {
      if (item.orderId) {
        const cleanId = item.orderId.replace(/^gid:\/\/shopify\/Order\//, "").trim();
        activeOrderTransfersMap.set(cleanId, {
          transferId: item.transfer.id,
          transferNumber: item.transfer.transferNumber,
          status: item.transfer.status,
        });
      }
      if (item.orderName) {
        const cleanName = item.orderName.replace(/^#/, "").trim().toLowerCase();
        activeOrderTransfersMap.set(cleanName, {
          transferId: item.transfer.id,
          transferNumber: item.transfer.transferNumber,
          status: item.transfer.status,
        });
      }
    }

    const json = await res.json();
    const edges = json.data?.orders?.edges ?? [];

    const orders: UnfulfilledOrderCandidate[] = edges.map(({ node }: any) => {
      const rawOrderId = String(node.id).replace(/^gid:\/\/shopify\/Order\//, "").trim();
      const rawOrderName = String(node.name || "").replace(/^#/, "").trim().toLowerCase();
      const existingTransfer = activeOrderTransfersMap.get(rawOrderId) || activeOrderTransfersMap.get(rawOrderName) || null;

      const lineItems = (node.lineItems?.edges ?? [])
        .map(({ node: li }: any) => {
          const qty = li.unfulfilledQuantity > 0 ? li.unfulfilledQuantity : li.currentQuantity > 0 ? li.currentQuantity : li.quantity;
          if (qty <= 0) return null;

          const productId = li.product?.legacyResourceId || (li.product?.id ? li.product.id.split("/").pop() : "0");
          const variantId = li.variant?.legacyResourceId || (li.variant?.id ? li.variant.id.split("/").pop() : "0");
          const imageUrl = li.variant?.image?.url || li.image?.url || null;

          const locationLevels = (li.variant?.inventoryItem?.inventoryLevels?.edges ?? []).map(({ node: lvl }: any) => {
            const locId = lvl.location?.id ? String(lvl.location.id) : "";
            const avail = lvl.quantities?.find((q: any) => q.name === "available")?.quantity ?? 0;
            return {
              locationId: locId,
              locationName: lvl.location?.name ?? "",
              available: avail,
            };
          });

          return {
            lineItemId: li.id,
            productId: String(productId),
            variantId: String(variantId),
            productTitle: li.product?.title || li.title || li.name || "Product",
            variantTitle: li.variant?.title !== "Default Title" ? (li.variant?.title ?? null) : null,
            sku: li.variant?.sku || li.sku || null,
            imageUrl,
            quantity: qty,
            locations: locationLevels,
          };
        })
        .filter(Boolean);

      return {
        id: node.id,
        name: node.name,
        createdAt: node.createdAt,
        customerName: null,
        displayFulfillmentStatus: node.displayFulfillmentStatus,
        transferStatus: existingTransfer?.status ?? null,
        activeTransferNumber: existingTransfer?.transferNumber ?? null,
        activeTransferId: existingTransfer?.transferId ?? null,
        lineItems,
      };
    }).filter((o: UnfulfilledOrderCandidate) => o.lineItems.length > 0);

    return Response.json({ success: true, orders });
  } catch (error) {
    console.error("Failed to fetch unfulfilled orders for transfer:", error);
    return Response.json(
      { success: false, error: error instanceof Error ? error.message : "Failed to query orders", orders: [] },
      { status: 500 },
    );
  }
};
