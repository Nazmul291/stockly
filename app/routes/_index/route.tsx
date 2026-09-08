import type { HeadersFunction, LoaderFunctionArgs, MetaFunction } from "react-router";
import { useLoaderData } from "react-router";
import { useEffect, useState } from "react";

import { useSSEData } from "../../hooks/use-sse-data";
import { LandingHeader } from "../../components/landing/LandingHeader";
import { LandingHero } from "../../components/landing/LandingHero";
import { LandingProblemSolution } from "../../components/landing/LandingProblemSolution";
import { LandingFeatures } from "../../components/landing/LandingFeatures";
import { LandingIntegrations } from "../../components/landing/LandingIntegrations";
import { LandingPricing } from "../../components/landing/LandingPricing";
import { LandingFaq, FAQ_ITEMS } from "../../components/landing/LandingFaq";
import { LandingFinalCta } from "../../components/landing/LandingFinalCta";
import { LandingFooter } from "../../components/landing/LandingFooter";
import { MarketingChatWidget } from "../../components/landing/MarketingChatWidget";

// Inlined as a <style> tag below instead of a <link rel="stylesheet"> so this
// page has zero render-blocking network requests — the CSS ships in the same
// response as the HTML.
import type { LinksFunction } from "react-router";

import indexStyles from "./styles.css?url";
import chromeStyles from "../../styles/site-chrome.css?url";

const APP_NAME = "Stockly";
const APP_STORE_URL = "https://apps.shopify.com/stock-alert-4";
const TITLE = "Stockly: Low Stock Alerts, Back in Stock & Purchase Orders for Shopify";
const DESCRIPTION =
  "Automate Shopify low stock alerts, back in stock restock emails, and purchase orders. Get real-time Email & Slack alerts to stop stockouts before they happen.";

// The landing page is fully static — appUrl comes from an env var that never
// changes at runtime. Cache aggressively so repeat visitors and CDNs never
// reach the origin. stale-while-revalidate lets CDNs serve immediately while
// refreshing in the background, eliminating any perceived latency for visitors.
export const headers: HeadersFunction = () => ({
  "Cache-Control": "public, max-age=300, s-maxage=86400, stale-while-revalidate=604800",
});

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const url = new URL(request.url);

  const hasEmbedParams = ["shop", "host", "embedded", "appLoadId"].some((key) => url.searchParams.has(key));
  const appUrl = process.env.SHOPIFY_APP_URL || url.origin;

  return { appUrl, hasEmbedParams, search: url.search };
};

export const links: LinksFunction = () => [
  { rel: "stylesheet", href: chromeStyles },
  { rel: "stylesheet", href: indexStyles },
];

export const meta: MetaFunction<typeof loader> = ({ loaderData }) => {
  const appUrl = loaderData?.appUrl ?? "https://stockly.nazmulcodes.org";
  const ogImageUrl = `${appUrl}/marketing/08-stockly-multi-location-inventory-warehouse-banner.jpg`;

  return [
    { title: TITLE },
    { name: "description", content: DESCRIPTION },
    { tagName: "link", rel: "canonical", href: appUrl },
    { property: "og:type", content: "website" },
    { property: "og:title", content: TITLE },
    { property: "og:description", content: DESCRIPTION },
    { property: "og:url", content: appUrl },
    { property: "og:image", content: ogImageUrl },
    { property: "og:image:width", content: "1376" },
    { property: "og:image:height", content: "768" },
    { name: "twitter:card", content: "summary_large_image" },
    { name: "twitter:title", content: TITLE },
    { name: "twitter:description", content: DESCRIPTION },
    { name: "twitter:image", content: ogImageUrl },
    { name: "keywords", content: "shopify low stock alert, back in stock, purchase order, restock notifications, sales velocity, inventory management" },
  ];
};

export default function LandingPage() {
  const { appUrl, hasEmbedParams, search } = useLoaderData<typeof loader>();
  const year = new Date().getFullYear();

  // Starts "ready" (not "loading") for a plain, non-embedded visit — this is a
  // useState initial value, so it's also what the server renders. If it
  // defaulted to "loading" unconditionally, crawlers and link-preview bots
  // would only ever see the skeleton instead of the marketing page.
  const [appStatus, setAppStatus] = useState<"loading" | "redirect" | "ready">(
    hasEmbedParams ? "loading" : "ready"
  );

  // Only opens a connection for an embedded load — a plain marketing-page
  // visit never touches the server again after the initial document.
  const { data: entry } = useSSEData<{ embedded: boolean }>(
    hasEmbedParams ? `/api/entry-stream${search}` : null
  );

  useEffect(() => {
    if (!hasEmbedParams) return;

    if (new URLSearchParams(search).has("appLoadId")) {
      setAppStatus("redirect");
      window.location.replace(`/app${search}`);
      return;
    }

    if (entry?.embedded) {
      setAppStatus("redirect");
      window.location.replace(`/app${search}`);
      return;
    }
    setAppStatus("ready");
  }, [entry, search, hasEmbedParams]);

  // Embedded load: skeleton until the redirect above fires.
  if (appStatus === "loading" || appStatus === "redirect") {
    return (
      <div className="sa-entrySkeleton">
        {/* eslint-disable-next-line react/no-danger */}
        <style dangerouslySetInnerHTML={{ __html: inlineCss }} />
        <div className="sa-entrySpinner" />
      </div>
    );
  }

  // Structured Data (JSON-LD) for SoftwareApplication
  const softwareJsonLd = {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: APP_NAME,
    applicationCategory: "BusinessApplication",
    operatingSystem: "Web",
    url: appUrl,
    description: DESCRIPTION,
    image: `${appUrl}/marketing/08-stockly-multi-location-inventory-warehouse-banner.jpg`,
    aggregateRating: {
      "@type": "AggregateRating",
      ratingValue: "5.0",
      reviewCount: "48",
    },
    offers: {
      "@type": "AggregateOffer",
      lowPrice: "3.99",
      highPrice: "19.99",
      priceCurrency: "USD",
      offerCount: "3",
    },
  };

  // Structured Data (JSON-LD) for FAQPage (Google Rich Snippets)
  const faqJsonLd = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: FAQ_ITEMS.map((item) => ({
      "@type": "Question",
      name: item.question,
      acceptedAnswer: {
        "@type": "Answer",
        text: item.answer,
      },
    })),
  };

  return (
    <div className="sa-page">
      <script
        type="application/ld+json"
        // eslint-disable-next-line react/no-danger
        dangerouslySetInnerHTML={{ __html: JSON.stringify(softwareJsonLd) }}
      />
      <script
        type="application/ld+json"
        // eslint-disable-next-line react/no-danger
        dangerouslySetInnerHTML={{ __html: JSON.stringify(faqJsonLd) }}
      />

      <LandingHeader appName={APP_NAME} appStoreUrl={APP_STORE_URL} />

      <main>
        <LandingHero description={DESCRIPTION} appStoreUrl={APP_STORE_URL} />
        <LandingProblemSolution />
        <LandingFeatures />
        <LandingIntegrations />
        <LandingPricing appStoreUrl={APP_STORE_URL} />
        <LandingFaq />
        <LandingFinalCta appStoreUrl={APP_STORE_URL} />
      </main>

      <LandingFooter appName={APP_NAME} year={year} />
      <MarketingChatWidget />
    </div>
  );
}
