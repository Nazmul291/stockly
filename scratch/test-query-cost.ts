import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

async function test() {
  const session = await prisma.session.findFirst();
  if (!session) {
    console.log("No session found");
    return;
  }
  console.log("Shop:", session.shop);

  const UNFULFILLED_ORDERS_QUERY = `
    query GetUnfulfilledOrders($query: String!, $first: Int!) {
      orders(first: $first, query: $query, sortKey: CREATED_AT, reverse: true) {
        edges {
          node {
            id
            name
            createdAt
            displayFulfillmentStatus
            customer {
              displayName
            }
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

  const res = await fetch(`https://${session.shop}/admin/api/2026-04/graphql.json`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Shopify-Access-Token": session.accessToken,
    },
    body: JSON.stringify({
      query: UNFULFILLED_ORDERS_QUERY,
      variables: {
        query: "fulfillment_status:unfulfilled OR fulfillment_status:partial",
        first: 25,
      },
    }),
  });

  const json = await res.json();
  console.log("Response status:", res.status);
  console.log("GraphQL extensions cost:", json.extensions?.cost);
  if (json.errors) {
    console.log("Errors:", JSON.stringify(json.errors, null, 2));
  } else {
    console.log("Orders count:", json.data?.orders?.edges?.length);
  }
}

test().finally(() => prisma.$disconnect());
