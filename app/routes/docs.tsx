import type { HeadersFunction, LoaderFunctionArgs, MetaFunction } from "react-router";
import { useLoaderData } from "react-router";

import { LandingHeader } from "../components/landing/LandingHeader";
import { LandingFooter } from "../components/landing/LandingFooter";
import { MarketingChatWidget } from "../components/landing/MarketingChatWidget";
import chromeCss from "../styles/site-chrome.css?raw";
import blogCss from "../styles/blog.css?raw";
import { TRIAL_DAYS } from "../lib/plan-limits";

const APP_NAME = "Stockly";
const APP_STORE_URL = "https://apps.shopify.com/stock-alert-4";
const TITLE = "Stockly Docs: Shopify Inventory Management Setup Guide";
const DESCRIPTION =
  "Step-by-step setup documentation for Stockly: low-stock thresholds, Slack/Email alerts, auto-hide, back in stock restock widget, and purchase orders.";
const pageCss = `${chromeCss}\n${blogCss}`;

// Static content — cache aggressively, same rationale as the landing page.
export const headers: HeadersFunction = () => ({
  "Cache-Control": "public, max-age=300, s-maxage=86400, stale-while-revalidate=604800",
});

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const appUrl = process.env.SHOPIFY_APP_URL || new URL(request.url).origin;
  return { appUrl };
};

export const meta: MetaFunction<typeof loader> = ({ loaderData }) => {
  const appUrl = loaderData?.appUrl ?? "https://stockly.nazmulcodes.org";
  const url = `${appUrl}/docs`;
  const ogImageUrl = `${appUrl}/marketing/08-stockly-multi-location-inventory-warehouse-banner.jpg`;

  return [
    { title: TITLE },
    { name: "description", content: DESCRIPTION },
    { name: "robots", content: "index, follow, max-snippet:-1, max-image-preview:large, max-video-preview:-1" },
    { tagName: "link", rel: "canonical", href: url },
    { property: "og:type", content: "article" },
    { property: "og:site_name", content: "Stockly" },
    { property: "og:locale", content: "en_US" },
    { property: "og:title", content: TITLE },
    { property: "og:description", content: DESCRIPTION },
    { property: "og:url", content: url },
    { property: "og:image", content: ogImageUrl },
    { property: "article:published_time", content: "2025-10-02T00:00:00+00:00" },
    { property: "article:modified_time", content: "2026-09-14T00:00:00+00:00" },
    { name: "twitter:card", content: "summary_large_image" },
    { name: "twitter:site", content: "@Stockly054" },
    { name: "twitter:title", content: TITLE },
    { name: "twitter:description", content: DESCRIPTION },
    { name: "twitter:image", content: ogImageUrl },
    { name: "keywords", content: "shopify inventory documentation, stockly setup guide, low stock alert setup, shopify po configuration" },
  ];
};

const SECTIONS = [
  { id: "getting-started", label: "Getting started" },
  { id: "plans-sync", label: "Plans & catalog sync" },
  { id: "thresholds", label: "Stock thresholds" },
  { id: "notifications", label: "Notification channels" },
  { id: "auto-hide", label: "Auto-hide & auto-republish" },
  { id: "back-in-stock", label: "Back-in-stock widget" },
  { id: "predictions", label: "Predictions & analytics" },
  { id: "integrations", label: "Integrations" },
  { id: "suppliers", label: "Suppliers & purchase orders" },
  { id: "multi-currency", label: "Multi-currency & exchange rates" },
  { id: "sourcing-platforms", label: "Marketplace sourcing (AliExpress, Alibaba)" },
  { id: "shipment-tracking", label: "Shipment tracking (2,400+ carriers)" },
  { id: "inbound-receiving", label: "Inbound receiving & GRN vouchers" },
  { id: "discrepancy-claims", label: "Discrepancies & supplier claims" },
  { id: "ai-extractor", label: "AI supplier & URL extractor" },
  { id: "faq", label: "FAQ" },
];

export default function Docs() {
  const { appUrl } = useLoaderData<typeof loader>();
  const url = `${appUrl}/docs`;
  const ogImageUrl = `${appUrl}/marketing/08-stockly-multi-location-inventory-warehouse-banner.jpg`;

  const techArticleLd = {
    "@context": "https://schema.org",
    "@type": "TechArticle",
    headline: "Stockly Documentation & Setup Guide",
    description: DESCRIPTION,
    url,
    image: ogImageUrl,
    inLanguage: "en-US",
    author: {
      "@type": "Organization",
      name: APP_NAME,
      url: appUrl,
    },
    publisher: {
      "@type": "Organization",
      name: APP_NAME,
      url: appUrl,
      logo: {
        "@type": "ImageObject",
        url: `${appUrl}/logo.png`,
      },
    },
  };

  const breadcrumbLd = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Home", item: appUrl },
      { "@type": "ListItem", position: 2, name: "Documentation", item: url },
    ],
  };

  const handleNavClick = (e: React.MouseEvent<HTMLAnchorElement>, id: string) => {
    e.preventDefault();
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
      window.history.pushState(null, "", `#${id}`);
    }
  };

  return (
    <div className="sa-blogPage">
      {/* eslint-disable-next-line react/no-danger */}
      <style dangerouslySetInnerHTML={{ __html: pageCss }} />
      <script
        type="application/ld+json"
        // eslint-disable-next-line react/no-danger
        dangerouslySetInnerHTML={{ __html: JSON.stringify(techArticleLd) }}
      />
      <script
        type="application/ld+json"
        // eslint-disable-next-line react/no-danger
        dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbLd) }}
      />

      <LandingHeader appName={APP_NAME} appStoreUrl={APP_STORE_URL} />

      <main>
        <article className="sa-blogArticle">
          <header className="sa-blogArticleHeader">
            <h1>Documentation & Setup Guide</h1>
          </header>
          <p className="sa-blogMeta">
            Everything you need to set up and get the most out of Stockly for Shopify.
          </p>

          <nav aria-label="On this page" className="sa-docsNav">
            <ul className="sa-docsNavList">
              {SECTIONS.map((s) => (
                <li key={s.id}>
                  <a
                    href={`#${s.id}`}
                    onClick={(e) => handleNavClick(e, s.id)}
                    className="sa-docsNavPill"
                  >
                    {s.label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>

          <div className="sa-blogBody">
            <h2 id="getting-started">Getting started</h2>
            <p>
              Install Stockly from the Shopify App Store to connect your store in seconds. Setup is straightforward and takes less than a minute:
            </p>

            <div style={{ position: "relative", paddingBottom: "56.25%", height: 0, overflow: "hidden", borderRadius: 12, margin: "20px 0 24px", boxShadow: "0 4px 20px rgba(0,0,0,0.08)", border: "1px solid rgba(0,0,0,0.06)" }}>
              <iframe
                src="https://www.youtube-nocookie.com/embed/aOxhZPBos6Q"
                title="How to Setup Stockly for Shopify in 30 Seconds"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                allowFullScreen
                style={{ position: "absolute", top: 0, left: 0, width: "100%", height: "100%", border: 0 }}
              />
            </div>

            <ol>
              <li>
                <strong>Install &amp; Approve Permissions:</strong> Click <strong>Add app</strong> on the Shopify App Store and approve the necessary inventory permissions.
              </li>
              <li>
                <strong>Accept Terms &amp; Conditions:</strong> Review and agree to the Terms of Service and Privacy Policy, then click <strong>Accept &amp; Continue</strong>.
              </li>
              <li>
                <strong>Verify Store Details:</strong> Confirm your store name, myshopify domain, and notification email address, then click <strong>Looks good, continue</strong>.
              </li>
              <li>
                <strong>Configure Inventory Defaults:</strong>
                <ul>
                  <li><strong>Low-Stock Threshold:</strong> Set your store-wide trigger level (e.g., 5 units) so alerts fire before stock runs out.</li>
                  <li><strong>Auto-Hide Sold-Out Products:</strong> Automatically hide depleted products from your storefront to prevent buyers from ordering out-of-stock items.</li>
                  <li><strong>Auto-Republish When Restocked:</strong> Instantly make items visible again the moment new inventory arrives.</li>
                </ul>
              </li>
              <li>
                <strong>Finish Setup:</strong> Click <strong>Finish setup</strong> to complete your primary onboarding and proceed to plan selection and product catalog sync.
              </li>
            </ol>

            <h2 id="plans-sync">Plans &amp; catalog sync</h2>
            <p>
              After completing initial onboarding, activate your store by claiming your <strong>14-day complimentary promotional full access</strong> or by selecting a subscription plan (which includes an additional <strong>{TRIAL_DAYS}-day free trial</strong>). Then, initiate a one-click catalog sync to import your entire inventory into Stockly:
            </p>

            <div style={{ position: "relative", paddingBottom: "56.25%", height: 0, overflow: "hidden", borderRadius: 12, margin: "20px 0 24px", boxShadow: "0 4px 20px rgba(0,0,0,0.08)", border: "1px solid rgba(0,0,0,0.06)" }}>
              <iframe
                src="https://www.youtube-nocookie.com/embed/AjpUapL7Oyk"
                title="How to Claim 14 Days Free Promotional Access &amp; 1-Click Sync Shopify Products"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                allowFullScreen
                style={{ position: "absolute", top: 0, left: 0, width: "100%", height: "100%", border: 0 }}
              />
            </div>

            <h3>1. Claim Your 14-Day Promotional Access or Choose a Plan</h3>
            <p>
              Stockly gives every new store a <strong>14-day promotional full-access gift</strong> with every Enterprise feature unlocked and <strong>no credit card required</strong>. You can test unlimited products, AI forecasts, and automated purchase orders risk-free.
            </p>
            <p>
              When you are ready to select a permanent subscription, each plan includes an additional <strong>{TRIAL_DAYS}-day Shopify free trial</strong>:
            </p>
            <ul>
              <li>
                <strong>Basic ($3.99/month):</strong> Up to 1,000 products and 3 suppliers. Includes store-wide global low-stock threshold monitoring, automated email alerts, auto-hiding sold-out products, daily inventory email digest, multi-location stock transfers, and manual purchase order creation.
              </li>
              <li>
                <strong>Professional ($9.99/month):</strong> Up to 10,000 products and 25 suppliers. Adds custom per-product threshold overrides, Smart Reorder Planner, 1-click Slack Connect &amp; Klaviyo integrations, white-label branded email styling with your store logo, multiple alert recipients, outbound webhooks (Zapier &amp; ERP), and automatic product republishing upon restock.
              </li>
              <li>
                <strong>Enterprise ($19.99/month):</strong> Unlimited products and unlimited suppliers. Built for scaling multi-location operations. Unlocks AI supplier &amp; URL extractor, sales velocity demand forecasting with custom seasonal rules, dead &amp; stagnant stock alerts, multi-location PO unit cost sync, real-time exchange rates across 160+ currencies, Goods Receipt Note (GRN) warehouse receiving vouchers, discrepancy claims QC workflows, and dedicated priority support.
              </li>
            </ul>

            <h3>2. 1-Click Shopify Product Catalog Sync</h3>
            <p>
              Once your plan or free trial is activated, your dashboard checklist will prompt you to sync your catalog:
            </p>
            <ol>
              <li>
                Navigate to your <strong>Stockly Dashboard</strong> and locate the <strong>Sync Products</strong> checklist action.
              </li>
              <li>
                Click <strong>Sync Products</strong>. Stockly communicates with Shopify&apos;s GraphQL Admin API to import your complete inventory:
                <ul>
                  <li>Product titles, handles, SKUs, and barcodes.</li>
                  <li>All variants and real-time available quantities across all your store locations.</li>
                  <li>High-resolution product images for visual identification across purchase orders and alerts.</li>
                </ul>
              </li>
              <li>
                <strong>Continuous Automated Webhook Sync:</strong> After the initial sync, Stockly automatically subscribes to Shopify real-time inventory and order webhooks. Any purchase, refund, or manual stock adjustment made in Shopify updates in Stockly instantaneously.
              </li>
            </ol>

            <h2 id="thresholds">Stock thresholds</h2>
            <p>
              Inventory doesn&apos;t sell at the same rate across your catalog. A low-stock threshold of 5 units might be plenty for slow-moving items, but dangerous for fast-selling bestsellers with longer supplier lead times. Stockly combines a store-wide global safety net with granular per-product overrides to keep your inventory protected:
            </p>

            <div style={{ position: "relative", paddingBottom: "56.25%", height: 0, overflow: "hidden", borderRadius: 12, margin: "20px 0 24px", boxShadow: "0 4px 20px rgba(0,0,0,0.08)", border: "1px solid rgba(0,0,0,0.06)" }}>
              <iframe
                src="https://www.youtube-nocookie.com/embed/RlVP8yKnxYo"
                title="How to Set Custom Low-Stock Thresholds for High-Demand Products"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                allowFullScreen
                style={{ position: "absolute", top: 0, left: 0, width: "100%", height: "100%", border: 0 }}
              />
            </div>

            <h3>1. Store-Wide Global Threshold (Every Plan)</h3>
            <p>
              Your global threshold acts as a baseline safety trigger applied to every product variant in your store. Configured in <strong>Settings &rarr; Inventory Defaults</strong>, Stockly automatically fires a low-stock alert the instant available stock drops to or below this number.
            </p>

            <h3>2. Custom Per-Product &amp; Variant Thresholds (Professional &amp; Enterprise)</h3>
            <p>
              For bestsellers, high-velocity items, or products sourced from overseas suppliers with long lead times, set custom threshold overrides:
            </p>
            <ol>
              <li>
                Navigate to <strong>Products</strong> from the Stockly sidebar.
              </li>
              <li>
                Search or filter for your target item, and click to open its <strong>Product Details</strong> panel.
              </li>
              <li>
                Enable <strong>Custom Low-Stock Threshold</strong> for the product or individual variants.
              </li>
              <li>
                Enter a tailored buffer quantity (e.g., 20 or 50 units instead of the global 5).
              </li>
              <li>
                Click <strong>Save Changes</strong>. Stockly will now prioritize alerts for this item based on your custom buffer, giving your procurement team ample time to reorder before stockouts occur.
              </li>
            </ol>

            <h3>3. Collection &amp; Tag-Based Scoping</h3>
            <p>
              On Professional and Enterprise plans, you can also filter and scope inventory monitoring to specific Shopify collections (e.g., <em>Core Collection</em>, <em>Holiday Specials</em>) or tags (e.g., <code>bestseller</code>, <code>high-margin</code>). This allows your warehouse and purchasing teams to focus their attention on items that generate the highest revenue.
            </p>

            <h2 id="notifications">Notification channels</h2>
            <p>
              Alerts go out the instant inventory crosses your threshold or during your scheduled daily batch, keeping your operations and procurement teams aligned before sales are lost:
            </p>

            <div style={{ position: "relative", paddingBottom: "56.25%", height: 0, overflow: "hidden", borderRadius: 12, margin: "20px 0 24px", boxShadow: "0 4px 20px rgba(0,0,0,0.08)", border: "1px solid rgba(0,0,0,0.06)" }}>
              <iframe
                src="https://www.youtube-nocookie.com/embed/OjKj4v56cE0"
                title="How to Setup Branded Email &amp; Slack Inventory Alerts in Shopify"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                allowFullScreen
                style={{ position: "absolute", top: 0, left: 0, width: "100%", height: "100%", border: 0 }}
              />
            </div>

            <h3>1. White-Label Branded Emails (Professional &amp; Enterprise)</h3>
            <p>
              Replace generic system notifications with custom-tailored alerts featuring your company&apos;s visual identity:
            </p>
            <ul>
              <li><strong>Store Logo:</strong> Paste your high-resolution logo URL to display directly in the email header.</li>
              <li><strong>Brand Accent Colors:</strong> Set custom hex colors matching your brand design system for buttons, headers, and threshold badges.</li>
              <li><strong>Custom Sender Identity:</strong> Configure sender names and footers so emails look and feel 100% native to your company.</li>
            </ul>

            <h3>2. 1-Click Slack Connect Integration (Professional &amp; Enterprise)</h3>
            <p>
              Send high-priority inventory alerts directly to your team&apos;s Slack channels (e.g. <code>#inventory-alerts</code> or <code>#supply-chain</code>):
            </p>
            <ul>
              <li><strong>Zero-Code Setup:</strong> Connect your Slack workspace or paste an Incoming Webhook URL in seconds.</li>
              <li><strong>Rich Message Cards:</strong> Receive interactive alert cards displaying product thumbnails, variant details, current stock vs threshold, and direct 1-click links to reorder planners or Shopify Admin.</li>
              <li><strong>Instant Team Visibility:</strong> Eliminate email inbox clutter by notifying your entire procurement and warehouse staff simultaneously in real time.</li>
            </ul>

            <h3>3. Scheduled Daily Batch Delivery &amp; Timezone Control</h3>
            <p>
              Keep your team focused without notification fatigue. In <strong>Notification Center &rarr; Alert Delivery</strong>:
            </p>
            <ul>
              <li><strong>Locked Daily Batch Mode:</strong> Consolidate low-stock and restock events into a single, comprehensive daily digest email.</li>
              <li><strong>Custom Dispatch Time:</strong> Choose the exact hour (e.g., <code>09:00 AM</code>) when your daily report should be sent.</li>
              <li><strong>Store Timezone Selector:</strong> Set your local warehouse or office timezone (e.g., <code>America/New_York</code>, <code>Europe/London</code>, <code>Asia/Dhaka</code>) so reports arrive right when your team begins their workday.</li>
            </ul>

            <h3>4. Multiple Recipients &amp; Granular Event Filtering</h3>
            <p>
              Route the right alerts to the right people across your organization:
            </p>
            <ul>
              <li><strong>Multiple Team Recipients:</strong> Add multiple email addresses (e.g., store owner, warehouse manager, purchasing agent) so everyone stays informed.</li>
              <li><strong>Event-Based Filtering:</strong> Choose which alerts to dispatch per recipient — <strong>Low Stock</strong> warnings, <strong>Out of Stock</strong> emergencies, or <strong>Restock</strong> confirmations.</li>
            </ul>

            <h2 id="auto-hide">Auto-hide & auto-republish</h2>
            <p>
              Sold-out products are automatically hidden from your storefront on every plan, so shoppers
              never land on a page they can't buy from. On Professional and Enterprise, Stockly also
              auto-republishes the product the instant it's restocked — no manual re-listing needed.
            </p>

            <h2 id="back-in-stock">Back-in-stock widget</h2>
            <p>
              Add the back-in-stock signup widget to any sold-out product page. Shoppers who opt in are
              emailed automatically the moment the product restocks — collected with explicit consent and
              used only for that single notification.
            </p>

            <h2 id="predictions">Predictions & analytics</h2>
            <p>
              The analytics dashboard tracks alert history, stock-out trends, and webhook delivery health
              across your catalog, and surfaces which products are projected to sell out within 7 days
              based on your real sales velocity. Daily or weekly digest emails summarize this for you
              without needing to check the dashboard.
            </p>

            <h2 id="integrations">Integrations</h2>
            <p>Available on Professional and Enterprise:</p>
            <ul>
              <li><strong>Klaviyo</strong> — send low-stock and back-in-stock events into Klaviyo to power marketing flows and segments.</li>
              <li><strong>Outbound webhooks</strong> — pipe every alert into Zapier, Make, or your own ERP.</li>
              <li><strong>Asana</strong> — automatically create a task for stock events you map.</li>
              <li><strong>Shopify Flow</strong> — native triggers on low-stock, out-of-stock, and restock events, no code required (included on every plan).</li>
            </ul>

            <h2 id="suppliers">Suppliers & purchase orders</h2>
            <p>
              Enterprise adds end-to-end supplier and purchase order management:
            </p>
            <ul>
              <li><strong>Vendor Lead Times & Reorder Planner</strong>: Set custom lead times per supplier and receive intelligent reorder recommendations before running out of stock.</li>
              <li><strong>Direct Vendor & Platform Orders</strong>: Manage both traditional suppliers with automated email confirmation loops and online sourcing platforms (AliExpress, Alibaba, 1688, Taobao).</li>
              <li><strong>Automated Cost Sync & Pricing Rules</strong>: When a purchase order is created or received, unit costs automatically sync to Shopify inventory items, and dynamic pricing rules (e.g. 2x markup) update store selling prices automatically.</li>
            </ul>

            <h2 id="multi-currency">Multi-currency & real-time exchange rates</h2>
            <p>
              Stockly connects to live currency exchange rate APIs covering 160+ world currencies (USD, CNY, BDT, EUR, GBP, CAD, AUD, INR, etc.):
            </p>
            <ul>
              <li><strong>Global Sourcing Flexibility</strong>: Create purchase orders in the supplier's native currency (e.g. Chinese Yuan ¥ or Bangladeshi Taka ৳) regardless of your store's primary base currency.</li>
              <li><strong>Margin-Safe Ceiling Rounding</strong>: Foreign currency unit costs are converted to your Shopify base currency using margin-safe ceiling calculations (<code>Math.ceil</code>), ensuring exchange rate fluctuations never erode your profit margins.</li>
              <li><strong>Dual-Currency Live Previews</strong>: Line item tables and pricing summaries display dual-currency breakdowns with live conversion ratios (<code>1 CNY ⇄ 0.1485 USD</code>) in real time.</li>
            </ul>

            <h2 id="sourcing-platforms">Marketplace sourcing (AliExpress, Alibaba, 1688)</h2>
            <p>
              For merchants who dropship or source from online marketplaces:
            </p>
            <ul>
              <li><strong>Single-Product Sourcing Mode</strong>: Easily order all variants of a product from a specific AliExpress or Alibaba listing.</li>
              <li><strong>1-Click Platform Access</strong>: Direct product links and platform order IDs are stored on each purchase order and synced to Shopify metafields.</li>
              <li><strong>Auto-Confirmation Workflow</strong>: Platform orders bypass supplier email confirmation loops and automatically progress straight to confirmed and trackable status.</li>
            </ul>

            <h2 id="shipment-tracking">Shipment tracking (2,400+ carriers)</h2>
            <p>
              Keep your entire logistics pipeline visible from dispatch to warehouse delivery:
            </p>
            <ul>
              <li><strong>Universal Tracker Support</strong>: Choose from universal multi-carrier trackers including 17TRACK, ParcelsApp, Ship24, AfterShip, and Postal Ninja.</li>
              <li><strong>Direct Express & Postal Couriers</strong>: Dedicated 1-click tracking for DHL Express, FedEx, UPS, USPS, Royal Mail, YunExpress, Cainiao, and 4PX.</li>
              <li><strong>Custom Carrier URLs</strong>: Enter proprietary courier links or private logistics tracking numbers with 1-click clipboard copy.</li>
            </ul>

            <h2 id="inbound-receiving">Inbound receiving & Goods Receipt Notes (GRN)</h2>
            <p>
              When a shipment arrives at your warehouse or retail location, Stockly provides a rigorous, audit-grade receiving workflow to inspect items before updating Shopify inventory:
            </p>
            <ul>
              <li><strong>Sequential GRN Numbering</strong>: Every inbound receiving batch automatically receives a permanent sequential Goods Receipt Note number (e.g. <code>GRN-1007-01</code>, <code>GRN-1007-02</code>) tied to the parent purchase order.</li>
              <li><strong>Multi-Location Destination Assignment</strong>: Receive variants across different fulfillment centers or warehouses, updating exact location-level stock on Shopify in real time.</li>
              <li><strong>Print-Ready Inbound Vouchers</strong>: Generate professional warehouse receiving vouchers with complete supplier information, destination facility, itemized breakdown, batch invoiced values, and dual signature lines for warehouse inspectors and authorized managers.</li>
              <li><strong>Clean Browser Printing</strong>: Automated print stylesheets suppress default browser page URLs and headers, delivering crisp, boardroom-ready documentation for your accounting department.</li>
              <li><strong>Reprinting & Batch History</strong>: Access the complete chronological history of every receiving batch and reprint original GRN vouchers at any time.</li>
            </ul>

            <h2 id="discrepancy-claims">Discrepancies & supplier claim resolution</h2>
            <p>
              Shipments rarely arrive 100% perfect. Stockly provides a dedicated Quality Control (QC) and discrepancy management system to ensure your store's sellable inventory remains accurate and protected:
            </p>
            <ul>
              <li><strong>Granular Discrepancy Logging</strong>: Categorize issues during physical intake into four distinct inspection classifications: <strong>📦 Damaged</strong>, <strong>⚠️ Defective</strong>, <strong>🔀 Wrong Item</strong>, and <strong>❓ Missing / Short-Shipped</strong>.</li>
              <li><strong>Zero-Pollution Inventory Quarantine</strong>: Units flagged with discrepancies are strictly excluded from your sellable Shopify stock. Only verified, accepted units are pushed to Shopify, completely preventing accidental overselling of damaged or missing inventory.</li>
              <li><strong>48-Hour Count Protection Window</strong>: Warehouse staff can safely adjust receiving counts within 48 hours to correct honest counting mistakes without disrupting historical audit logs.</li>
              <li><strong>1-Click Discrepancy Claim Reports</strong>: Instantly copy a professionally formatted shipment claim breakdown to your clipboard, or dispatch an automated discrepancy notification email directly to your supplier with itemized unit counts and inspection notes.</li>
              <li><strong>End-to-End Claim Lifecycle</strong>:
                <ul>
                  <li><strong>🚚 Replacement Expected</strong>: Log supplier replacement tracking numbers, courier, ETA, and expected units. Once delivered, click <strong>[Mark Replacement Received & Sync Stock]</strong> to increment Shopify stock and generate a replacement GRN voucher without reopening arrival inputs.</li>
                  <li><strong>💵 Refund Settled</strong>: Record cash refunds or supplier credit notes with settlement amounts and accounting reference codes.</li>
                  <li><strong>📁 Loss Absorbed</strong>: Officially record vendor write-offs and internal losses for your bookkeeping.</li>
                </ul>
              </li>
              <li><strong>Clean Separation of Status</strong>: Claim resolutions remain 100% self-contained within the Discrepancy section, keeping completed purchase orders marked as <code>received</code> without cluttering global action bars.</li>
            </ul>

            <h2 id="ai-extractor">Stockly AI supplier & metadata extractor</h2>
            <p>
              Powered by Stockly AI, Stockly can automatically parse product metafields, descriptions, and variant data to identify supplier names, platform URLs, and sourcing contacts in one click.
            </p>

            <h2 id="faq">FAQ</h2>
            <h3>Do I need a credit card to start my trial?</h3>
            <p>No — every plan includes a {TRIAL_DAYS}-day free trial with no credit card required to start it.</p>
            <h3>What happens to my data if I uninstall?</h3>
            <p>
              Shopify sends us a <code>shop/redact</code> webhook within 48 hours of uninstall, which
              permanently deletes all of your store's data from our systems — see the{" "}
              <a href="/privacy">Privacy Policy</a> for details.
            </p>
            <h3>Can I switch plans later?</h3>
            <p>Yes, you can upgrade or downgrade at any time from the app's Billing page.</p>
            <h3>Still have questions?</h3>
            <p>
              Contact us at <a href="mailto:info@nazmulcodes.org">info@nazmulcodes.org</a>.
            </p>
          </div>
        </article>
      </main>

      <LandingFooter appName={APP_NAME} year={new Date().getFullYear()} />
      <MarketingChatWidget />
    </div>
  );
}
