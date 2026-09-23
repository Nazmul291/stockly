import type { HeadersFunction, LoaderFunctionArgs, MetaFunction } from "react-router";
import { useLoaderData } from "react-router";

import { LandingHeader } from "../components/landing/LandingHeader";
import { LandingFooter } from "../components/landing/LandingFooter";
import { MarketingChatWidget } from "../components/landing/MarketingChatWidget";
import chromeCss from "../styles/site-chrome.css?raw";
import blogCss from "../styles/blog.css?raw";

const APP_NAME = "Stockly";
const APP_STORE_URL = "https://apps.shopify.com/stock-alert-4";
const TITLE = "Stockly Terms of Service: Merchant Agreement & Usage";
const DESCRIPTION = "The terms that govern your use of the Stockly Shopify app, including store protection, data isolation, and service guidelines.";
const contactEmail = "info@nazmulcodes.org";
const lastUpdated = "September 4, 2026";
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
  const url = `${appUrl}/terms`;
  return [
    { title: TITLE },
    { name: "description", content: DESCRIPTION },
    { tagName: "link", rel: "canonical", href: url },
    { property: "og:type", content: "website" },
    { property: "og:title", content: TITLE },
    { property: "og:description", content: DESCRIPTION },
    { property: "og:url", content: url },
  ];
};

export default function TermsOfService() {
  useLoaderData<typeof loader>();

  return (
    <div className="sa-blogPage">
      {/* eslint-disable-next-line react/no-danger */}
      <style dangerouslySetInnerHTML={{ __html: pageCss }} />

      <LandingHeader appName={APP_NAME} appStoreUrl={APP_STORE_URL} />

      <main>
        <article className="sa-blogArticle">
          <header className="sa-blogArticleHeader">
            <h1>Terms of Service</h1>
          </header>
          <p className="sa-blogMeta">Stockly · Last updated {lastUpdated}</p>

          <div className="sa-blogBody">
            <p>
              These Terms of Service ("Terms") constitute a legally binding agreement between you ("Merchant", "you", or "your")
              and Nazmul Codes ("we", "us", "our"), the operator of the Stockly Shopify application ("Stockly" or the "Service").
              By installing, accessing, or using Stockly, you acknowledge that you have read, understood, and agree to be bound by these Terms.
            </p>

            <h2>1. Description of Service</h2>
            <p>
              Stockly provides inventory level monitoring, multi-channel stock notifications (Email, Slack, and Webhooks),
              automated purchase order drafting, supplier relationship management, inventory transfers, shipment tracking,
              sales velocity estimation, and demand forecasting tools for Shopify merchants. Features vary depending on your selected subscription plan
              (Basic, Professional, Enterprise, or promotional access).
            </p>

            <h2>2. Merchant Store Protection &amp; Non-Destructive Operations</h2>
            <p>
              We are committed to the highest standards of safety, stability, and data integrity for your Shopify store:
            </p>
            <ul>
              <li>
                <strong>Read-Mostly, Non-Invasive Architecture:</strong> Core monitoring functions—including stock-level tracking, threshold checks,
                digest summaries, and sales velocity calculations—are purely observational and read-only. Stockly does not modify product descriptions,
                pricing, product images, customer information, checkout flows, or storefront theme code.
              </li>
              <li>
                <strong>Isolated &amp; Explicit Write Actions:</strong> Stockly only modifies store inventory quantities or product visibility when you explicitly
                trigger an action (such as receiving an inventory transfer, executing an inventory adjustment, or deliberately enabling optional features like "Auto-hide out-of-stock products").
              </li>
              <li>
                <strong>Namespaced Metadata Isolation:</strong> All custom data stored on your Shopify products or variants (such as supplier links, custom reorder points,
                and purchase order references) is written strictly within Stockly's dedicated, isolated metafield namespace (<code>stockly</code>).
                This ensures complete isolation with zero risk of conflicting with your store's theme, custom liquid code, or other third-party apps.
              </li>
              <li>
                <strong>Shopify API Leaky-Bucket Protection:</strong> All API requests, background synchronizations, and webhook processors operate with rate-limiting guards
                to ensure Stockly never exhausts your Shopify API rate limits or impairs your store's admin or checkout performance.
              </li>
            </ul>

            <h2>3. Eligibility &amp; Authority</h2>
            <p>
              You must have an active Shopify store in good standing to install and use Stockly. You represent and warrant that you
              have the full legal right, power, and authority to bind your business or store entity to these Terms.
            </p>

            <h2>4. Subscriptions, Free Trials, and Billing</h2>
            <ul>
              <li>
                <strong>In-App Subscription Plans:</strong> Stockly offers Basic, Professional, and Enterprise plans billed on a recurring 30-day cycle
                processed entirely through Shopify's official Billing API.
              </li>
              <li>
                <strong>Promotional &amp; Trial Access:</strong> Complimentary promotional trials grant full plan access for a specified duration without upfront credit card charges.
                Upon promotional expiration, store monitoring transitions to the free tier unless you choose to upgrade.
              </li>
              <li>
                <strong>Cancellation:</strong> You may cancel your subscription at any time simply by uninstalling the app from your Shopify admin.
                Charges and credits are handled per Shopify's standard billing policies.
              </li>
            </ul>

            <h2>5. Shopify API, Permissions &amp; Access Tokens</h2>
            <p>
              Stockly connects to your store via Shopify's official OAuth mechanism. We request only the minimum scopes necessary to monitor inventory and fulfill app features.
              In accordance with Shopify's security framework:
            </p>
            <ul>
              <li>Offline access tokens and 90-day refresh tokens are encrypted at rest and rotated securely.</li>
              <li>If an access token is approaching expiration, Stockly provides automated reminders for 1-click renewal via your Shopify admin.</li>
              <li>Uninstalling the application immediately revokes all OAuth permissions and terminates active webhook listeners.</li>
            </ul>

            <h2>6. Advisory Nature of Analytics &amp; Forecasting</h2>
            <p>
              Stockly's reorder recommendations, days-of-stock estimates, demand forecasts, and lead-time calculations are computational estimates intended for operational guidance only.
              You acknowledge and agree that:
            </p>
            <ul>
              <li>Actual customer demand, seasonal spikes, supplier production speeds, and shipping transit times are subject to external market conditions outside our control.</li>
              <li>You remain solely responsible for reviewing and confirming all purchase orders, inventory counts, and supplier agreements prior to execution.</li>
            </ul>

            <h2>7. Third-Party Integrations &amp; Courier Tracking</h2>
            <p>
              Stockly allows optional connections to third-party services—including Slack, Asana, Klaviyo, Shopify Flow, foreign exchange rate providers, and international courier tracking APIs (e.g., DHL, FedEx, USPS, 17TRACK).
              You acknowledge that:
            </p>
            <ul>
              <li>We do not control and are not responsible for the uptime, tracking precision, carrier status delays, or data policies of independent third-party platforms.</li>
              <li>Exchange rates for multi-currency purchase orders are sourced from public financial feeds for estimation purposes; actual bank settlement rates may vary.</li>
            </ul>

            <h2>8. Acceptable Use Policy</h2>
            <p>You agree that you will not:</p>
            <ul>
              <li>Use the Service in violation of any applicable laws, regulations, or Shopify's Partner and Merchant Terms of Service.</li>
              <li>Attempt to reverse-engineer, decompile, compromise, or bypass any security features or rate limiters of the Service.</li>
              <li>Use the notification features to transmit unsolicited commercial spam or defamatory material.</li>
              <li>Interfere with or disrupt the integrity or performance of the Service or its related systems.</li>
            </ul>

            <h2>9. Data Privacy, GDPR &amp; Multi-Tenant Isolation</h2>
            <p>
              Your store's data is strictly partitioned by your unique Shopify store domain in an isolated multi-tenant architecture.
              We do not sell, rent, or monetize your store, inventory, supplier, or customer data.
              For complete details regarding our data collection, encryption, and GDPR compliance (including <code>customers/data_request</code>,
              <code>customers/redact</code>, and <code>shop/redact</code> handling), please review our{" "}
              <a href="/privacy">Privacy Policy</a>.
            </p>

            <h2>10. Availability &amp; Service Level Disclaimer</h2>
            <p>
              While we strive for 99.9% application uptime and reliable notifications, Stockly is provided on an "AS IS" and "AS AVAILABLE" basis.
              We are not liable for delayed, queued, or missed notifications resulting from:
            </p>
            <ul>
              <li>Shopify platform downtime, API outages, or webhook delivery backlogs;</li>
              <li>Third-party email provider outages, spam filtering, or network disruptions;</li>
              <li>Internet routing failures or telecommunication outages.</li>
            </ul>

            <h2>11. Disclaimer of Warranties</h2>
            <p>
              TO THE MAXIMUM EXTENT PERMITTED BY APPLICABLE LAW, WE EXPRESSLY DISCLAIM ALL WARRANTIES OF ANY KIND, WHETHER EXPRESS, IMPLIED, STATUTORY, OR OTHERWISE,
              INCLUDING BUT NOT LIMITED TO THE IMPLIED WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE, TITLE, AND NON-INFRINGEMENT.
              WE DO NOT GUARANTEE THAT THE SERVICE WILL BE UNINTERRUPTED, TIMELY, SECURE, OR COMPLETELY ERROR-FREE.
            </p>

            <h2>12. Limitation of Liability</h2>
            <p>
              TO THE MAXIMUM EXTENT PERMITTED BY LAW, IN NO EVENT SHALL NAZMUL CODES, ITS AFFILIATES, OFFICERS, DIRECTORS, EMPLOYEES, OR AGENTS BE LIABLE TO YOU OR ANY THIRD PARTY FOR:
            </p>
            <ul>
              <li>ANY INDIRECT, INCIDENTAL, SPECIAL, PUNITIVE, COVER, OR CONSEQUENTIAL DAMAGES;</li>
              <li>ANY LOSS OF PROFITS, REVENUE, SALES, GOODWILL, USE, CONTENT, OR BUSINESS OPPORTUNITIES;</li>
              <li>ANY LOSS OF INVENTORY VALUE, OUT-OF-STOCK OCCURRENCES, OVERSTOCK COSTS, OR SUPPLIER DISPUTES, REGARDLESS OF CAUSE OR THEORY OF LIABILITY.</li>
            </ul>
            <p>
              OUR TOTAL AGGREGATE LIABILITY ARISING OUT OF OR RELATING TO THESE TERMS OR THE SERVICE SHALL NOT EXCEED THE TOTAL AMOUNT ACTUALLY PAID BY YOU TO US
              FOR THE USE OF STOCKLY DURING THE THREE (3) MONTHS IMMEDIATELY PRECEDING THE EVENT GIVING RISE TO THE CLAIM.
            </p>

            <h2>13. Indemnification</h2>
            <p>
              You agree to defend, indemnify, and hold harmless Nazmul Codes and its affiliates from and against any third-party claims, damages, liabilities, costs,
              and expenses (including reasonable attorneys' fees) arising out of or related to your breach of these Terms, your store's operations, or your misuse of the Service.
            </p>

            <h2>14. Termination &amp; Data Erasure</h2>
            <p>
              Either party may terminate this agreement at any time. You may terminate immediately by uninstalling Stockly from your Shopify store.
              Upon uninstallation or receipt of Shopify's <code>shop/redact</code> webhook, all stored sessions, cached inventory records, alert histories,
              and configuration settings associated with your store will be permanently purged in accordance with our Privacy Policy.
            </p>

            <h2>15. Modifications to Terms</h2>
            <p>
              We reserve the right to revise these Terms at any time. When changes are made, we will update the "Last updated" date at the top of this page.
              Your continued installation or use of Stockly following any modification constitutes your acceptance of the updated Terms.
            </p>

            <h2>16. Governing Law &amp; Dispute Resolution</h2>
            <p>
              These Terms shall be governed by and construed in accordance with the applicable laws of the jurisdiction in which Nazmul Codes operates,
              without regard to conflict of law principles. Any dispute arising out of or relating to these Terms shall be resolved through good-faith mutual negotiation
              prior to seeking formal legal remedies.
            </p>

            <h2>17. Contact Information</h2>
            <p>
              If you have any questions, feedback, or concerns regarding these Terms, please reach out to our legal and support team at:{" "}
              <a href={`mailto:${contactEmail}`}>{contactEmail}</a>
            </p>
          </div>
        </article>
      </main>

      <LandingFooter appName={APP_NAME} year={new Date().getFullYear()} />
      <MarketingChatWidget />
    </div>
  );
}
