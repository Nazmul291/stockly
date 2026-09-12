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
const TITLE = "Documentation & Setup Guide for Shopify Inventory | Stockly";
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
    { name: "twitter:card", content: "summary_large_image" },
    { name: "twitter:title", content: TITLE },
    { name: "twitter:description", content: DESCRIPTION },
    { name: "twitter:image", content: ogImageUrl },
  ];
};

const SECTIONS = [
  { id: "getting-started", label: "Getting started" },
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
              Install Stockly from the Shopify App Store and it starts syncing your product and
              inventory data immediately. Every plan includes a {TRIAL_DAYS}-day free trial and no credit card is
              required to start it.
            </p>
            <ol>
              <li>Click <strong>Add to Shopify</strong> and approve the requested permissions.</li>
              <li>Pick a plan (Basic, Professional, or Enterprise) — you can change this later from the app's Billing page.</li>
              <li>Set a store-wide low-stock threshold, or leave the default while your sales data syncs.</li>
              <li>Choose which channels should receive alerts: email and (on Professional+) Slack.</li>
            </ol>

            <h2 id="thresholds">Stock thresholds</h2>
            <p>
              A global threshold applies to every product by default — once available inventory drops to
              or below that number, Stockly fires a low-stock alert. On Professional and Enterprise
              plans you can override the threshold per product, or scope monitoring to specific
              collections and tags, instead of applying one number store-wide.
            </p>

            <h2 id="notifications">Notification channels</h2>
            <p>
              Alerts go out the instant inventory crosses your threshold, before the sale is lost:
            </p>
            <ul>
              <li><strong>Email</strong> — included on every plan.</li>
              <li><strong>Slack</strong> — one-click Slack Connect, available on Professional and Enterprise.</li>
              <li><strong>Multiple recipients</strong> and <strong>white-label branded emails</strong> — available on Professional and Enterprise.</li>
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
