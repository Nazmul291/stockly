import type { HeadersFunction, LoaderFunctionArgs, MetaFunction } from "react-router";
import { useLoaderData } from "react-router";

import { LandingHeader } from "../components/landing/LandingHeader";
import { LandingPricing } from "../components/landing/LandingPricing";
import { LandingFooter } from "../components/landing/LandingFooter";
import { MarketingChatWidget } from "../components/landing/MarketingChatWidget";
import { BillingFeatureComparisonTable } from "../components/billing/BillingFeatureComparisonTable";
import chromeCss from "../styles/site-chrome.css?raw";
import blogCss from "../styles/blog.css?raw";
import { TRIAL_DAYS } from "../lib/plan-limits";

const APP_NAME = "Stockly";
const APP_STORE_URL = "https://apps.shopify.com/stock-alert-4";
const TITLE = "Stockly Pricing: Shopify Inventory Management & POs";
const DESCRIPTION =
  `Transparent pricing for Stockly Shopify inventory management and stock alerts. 14-day promotional access plus a ${TRIAL_DAYS}-day free trial on all plans.`;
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
  const url = `${appUrl}/pricing`;
  const ogImageUrl = `${appUrl}/marketing/08-stockly-multi-location-inventory-warehouse-banner.jpg`;

  return [
    { title: TITLE },
    { name: "description", content: DESCRIPTION },
    { name: "robots", content: "index, follow, max-snippet:-1, max-image-preview:large, max-video-preview:-1" },
    { tagName: "link", rel: "canonical", href: url },
    { property: "og:type", content: "website" },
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
    { name: "keywords", content: "shopify inventory pricing, shopify stock alert plans, purchase order cost, stocky pricing alternative" },
  ];
};

export default function Pricing() {
  const { appUrl } = useLoaderData<typeof loader>();
  const url = `${appUrl}/pricing`;

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: "Stockly: Low Stock Alerts & Inventory Automation for Shopify",
    description: DESCRIPTION,
    image: `${appUrl}/marketing/08-stockly-multi-location-inventory-warehouse-banner.jpg`,
    brand: {
      "@type": "Brand",
      name: "Stockly",
    },
    offers: {
      "@type": "AggregateOffer",
      lowPrice: "3.99",
      highPrice: "19.99",
      priceCurrency: "USD",
      offerCount: "3",
    },
  };

  const breadcrumbLd = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Home", item: appUrl },
      { "@type": "ListItem", position: 2, name: "Pricing", item: url },
    ],
  };

  return (
    <div className="sa-blogPage">
      {/* eslint-disable-next-line react/no-danger */}
      <style dangerouslySetInnerHTML={{ __html: pageCss }} />
      <script
        type="application/ld+json"
        // eslint-disable-next-line react/no-danger
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      <script
        type="application/ld+json"
        // eslint-disable-next-line react/no-danger
        dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbLd) }}
      />

      <LandingHeader appName={APP_NAME} appStoreUrl={APP_STORE_URL} />

      <main>
        <LandingPricing appStoreUrl={APP_STORE_URL} headingLevel="h1" planHeadingLevel="h2" />

        <section className="sa-compare">
          <h2 className="sa-sectionHeading">Compare Every Feature</h2>
          <p className="sa-sectionSub">Everything each plan includes, side by side.</p>
          <BillingFeatureComparisonTable />
        </section>

        <p className="sa-trialNote">
          Every plan starts with a {TRIAL_DAYS}-day free trial — no charge until the trial ends. Cancel
          anytime before the trial expires and you won't be billed.
        </p>
      </main>

      <LandingFooter appName={APP_NAME} year={new Date().getFullYear()} />
      <MarketingChatWidget />
    </div>
  );
}
