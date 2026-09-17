async function callBackend(payload) {
  try {
    const response = await fetch("/api/sidekick/actions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!response.ok) {
      const errorText = await response.text().catch(() => "");
      return {
        results: [],
        pageInfo: { hasNextPage: false, hasPreviousPage: false, startCursor: null, endCursor: null },
        error: `Request failed with status ${response.status}: ${errorText}`,
      };
    }
    return await response.json();
  } catch (err) {
    return {
      results: [],
      pageInfo: { hasNextPage: false, hasPreviousPage: false, startCursor: null, endCursor: null },
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export default async function extension() {
  shopify.tools.register("search", async (input) => {
    return callBackend({ actionType: "search", ...input });
  });

  shopify.tools.register("get_reorder_recommendation", async (input) => {
    return callBackend({ actionType: "get_reorder_recommendation", ...input });
  });

  shopify.tools.register("check_stockout_risks", async (input) => {
    return callBackend({ actionType: "check_stockout_risks", ...input });
  });

  shopify.tools.register("find_transfer_recommendations", async (input) => {
    return callBackend({ actionType: "find_transfer_recommendations", ...input });
  });

  shopify.tools.register("get_low_stock_summary", async (input) => {
    return callBackend({ actionType: "get_low_stock_summary", ...input });
  });

  shopify.tools.register("search_back_in_stock_subscribers", async (input) => {
    return callBackend({ actionType: "search_back_in_stock_subscribers", ...input });
  });
}
