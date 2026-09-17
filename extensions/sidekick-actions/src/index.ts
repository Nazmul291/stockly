declare const shopify: any;

export default () => {
  shopify.tools.register("get_reorder_recommendation", async (params: any) => {
    const response = await fetch("/api/sidekick/actions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ actionType: "get_reorder_recommendation", ...params }),
    });
    return response.json();
  });

  shopify.tools.register("check_stockout_risks", async (params: any) => {
    const response = await fetch("/api/sidekick/actions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ actionType: "check_stockout_risks", ...params }),
    });
    return response.json();
  });

  shopify.tools.register("find_transfer_recommendations", async (params: any) => {
    const response = await fetch("/api/sidekick/actions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ actionType: "find_transfer_recommendations", ...params }),
    });
    return response.json();
  });

  shopify.tools.register("get_low_stock_summary", async (params: any) => {
    const response = await fetch("/api/sidekick/actions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ actionType: "get_low_stock_summary", ...params }),
    });
    return response.json();
  });
};
