declare const shopify: any;

export default () => {
  shopify.tools.register("create_purchase_order_draft", async (params: any) => {
    const response = await fetch("/api/sidekick/actions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ actionType: "create_purchase_order_draft", ...params }),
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

  shopify.tools.register("suggest_inventory_transfer", async (params: any) => {
    const response = await fetch("/api/sidekick/actions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ actionType: "suggest_inventory_transfer", ...params }),
    });
    return response.json();
  });

  shopify.tools.register("update_inventory_threshold", async (params: any) => {
    const response = await fetch("/api/sidekick/actions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ actionType: "update_inventory_threshold", ...params }),
    });
    return response.json();
  });
};
