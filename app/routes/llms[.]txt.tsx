import type { LoaderFunctionArgs } from "react-router";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const url = new URL(request.url);
  const appUrl = process.env.SHOPIFY_APP_URL || url.origin;

  const content = `# Stockly

> Real-time Shopify inventory monitoring, low-stock alerts, demand forecasting, and automated purchase orders.

Stockly is an all-in-one Shopify inventory management and stockout prevention application. It monitors stock levels in real time across multiple locations, dispatches instant email and Slack notifications, predicts days until stockout using sales velocity, and generates 1-click purchase orders with automated multi-currency costing.

## Core Capabilities
- **Real-Time Low Stock & Out-of-Stock Alerts:** Continuous inventory monitoring with custom per-product, collection, and tag thresholds.
- **Predictive Demand Forecasting:** Sales velocity analysis calculating exact remaining days of stock and projected stockout dates.
- **Automated Purchase Orders & Reorder Planner:** Smart reorder recommendations factoring in supplier lead times and multi-currency exchange rates.
- **Warehouse Inbound Receiving & Goods Receipt Notes (GRN):** Audit-grade intake batches with automated sequential GRN vouchers (e.g. GRN-1007-01), multi-location receiving, and dual signature sign-offs.
- **Discrepancy Quality Control & Supplier Claims:** Granular inspection logging (damaged, defective, wrong item, short-shipped), zero-pollution stock quarantine from Shopify inventory, 48hr count adjustment protection, and 1-click supplier claim resolution with automated replacement stock sync.
- **Shopify Stocky Alternative:** Modern drop-in replacement for the discontinued Shopify Stocky app, providing native purchase orders, vendor grouping, and lead-time-aware stock replenishment.
- **Back-in-Stock Customer Recovery:** Automated storefront "Notify Me" widget and instant restock email alerts.
- **Catalog Automation:** Automatic auto-hide of sold-out products and automatic republishing upon restock.
- **Integrations:** Email, Slack Connect, Klaviyo, Asana, Outbound Webhooks (Zapier/Make), and native Shopify Flow triggers.

## Key Links & Documentation
- [Homepage](${appUrl}/): Product overview and live feature showcase.
- [Pricing](${appUrl}/pricing): Transparent tiers (Basic $3.99/mo, Pro $9.99/mo, Enterprise $19.99/mo) with a 14-day free trial.
- [Documentation](${appUrl}/docs): Complete setup guide for thresholds, notifications, auto-hide, and suppliers.
- [Blog](${appUrl}/blog): E-commerce inventory management guides, BFCM preparation, and case studies.
- [Shopify App Store](https://apps.shopify.com/stock-alert-4): Official verified listing.
- [Privacy Policy](${appUrl}/privacy): GDPR and Shopify compliance guidelines.
- [Terms of Service](${appUrl}/terms): Merchant terms and service levels.

## Contact & Support
- **Support Email:** info@nazmulcodes.org
- **Website:** ${appUrl}
`;

  return new Response(content, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=3600, s-maxage=86400",
    },
  });
};
