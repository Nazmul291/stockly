const BACKEND_URLS = [
  "https://dev.nazmulcodes.org/api/sidekick/actions",
  "https://stockly.nazmulcodes.org/api/sidekick/actions",
];

async function callBackend(payload) {
  let lastError = null;

  for (const url of BACKEND_URLS) {
    try {
      const headers = {
        "Content-Type": "application/json",
        Accept: "application/json",
      };

      // If available in the Shopify sandbox environment, acquire and attach the ID token
      if (typeof shopify !== "undefined" && shopify?.auth?.idToken) {
        try {
          const token = await shopify.auth.idToken();
          if (token) headers["Authorization"] = `Bearer ${token}`;
        } catch {}
      }

      const response = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        const errorText = await response.text().catch(() => "");
        // If primary url is not reachable (404/502/503), try fallback url
        if ((response.status === 404 || response.status >= 502) && url === BACKEND_URLS[0]) {
          lastError = `Status ${response.status}: ${errorText}`;
          continue;
        }
        return {
          results: [],
          pageInfo: { hasNextPage: false, hasPreviousPage: false, startCursor: null, endCursor: null },
          error: `Request failed with status ${response.status}: ${errorText}`,
        };
      }

      return await response.json();
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }

  return {
    results: [],
    pageInfo: { hasNextPage: false, hasPreviousPage: false, startCursor: null, endCursor: null },
    error: lastError || "Failed to reach Stock Alert backend",
  };
}

export default function extension() {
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

  shopify.tools.register("get_app_page_link", async (input) => {
    return callBackend({ actionType: "get_app_page_link", ...input });
  });
}
