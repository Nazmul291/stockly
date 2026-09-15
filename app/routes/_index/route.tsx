import type { HeadersFunction, LoaderFunctionArgs, MetaFunction, LinksFunction } from "react-router";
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

import indexStyles from "./styles.css?url";
import chromeStyles from "../../styles/site-chrome.css?url";

const APP_NAME = "Stockly";
const APP_STORE_URL = "https://apps.shopify.com/stock-alert-4";
const TITLE = "Stockly: Shopify Inventory Management & Stock Alerts";
const DESCRIPTION =
  "Shopify inventory management & demand forecasting. Prevent stockouts with automated purchase orders, low stock alerts, and back-in-stock notifications.";

// The landing page is fully static — appUrl comes from an env var that never
// changes at runtime. Cache aggressively so repeat visitors and CDNs never
// reach the origin. stale-while-revalidate lets CDNs serve immediately while
// refreshing in the background, eliminating any perceived latency for visitors.
export const headers: HeadersFunction = () => ({
  "Cache-Control": "public, max-age=300, s-maxage=86400, stale-while-revalidate=604800",
  "X-Robots-Tag": "index, follow, max-snippet:-1, max-image-preview:large, max-video-preview:-1",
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
    { name: "robots", content: "index, follow, max-snippet:-1, max-image-preview:large, max-video-preview:-1" },
    { name: "naver-site-verification", content: "ff385017d6b764ccd804d2f669e7116e1069b967" },
    { tagName: "link", rel: "canonical", href: appUrl },
    { tagName: "link", rel: "alternate", hrefLang: "en", href: appUrl },
    { tagName: "link", rel: "alternate", hrefLang: "x-default", href: appUrl },
    { property: "og:type", content: "website" },
    { property: "og:title", content: TITLE },
    { property: "og:description", content: DESCRIPTION },
    { property: "og:url", content: appUrl },
    { property: "og:image", content: ogImageUrl },
    { property: "og:image:width", content: "1376" },
    { property: "og:image:height", content: "768" },
    { property: "article:published_time", content: "2025-10-02T00:00:00+00:00" },
    { property: "article:modified_time", content: "2026-09-14T00:00:00+00:00" },
    { property: "og:updated_time", content: "2026-09-14T00:00:00+00:00" },
    { name: "date", content: "2025-10-02" },
    { name: "last-modified", content: "2026-09-14" },
    { name: "twitter:card", content: "summary_large_image" },
    { name: "twitter:site", content: "@Stockly054" },
    { name: "twitter:title", content: TITLE },
    { name: "twitter:description", content: DESCRIPTION },
    { name: "twitter:image", content: ogImageUrl },
    { name: "keywords", content: "shopify inventory management, shopify inventory forecasting, shopify low stock alert, shopify stocky alternative, stocky replacement, back in stock, purchase order automation, multi-location inventory, inventory optimization shopify" },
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
        <div className="sa-entrySpinner" />
      </div>
    );
  }

  // Structured Data (JSON-LD) for SoftwareApplication & Google Knowledge Graph
  const softwareJsonLd = {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: APP_NAME,
    applicationCategory: "BusinessApplication",
    applicationSubCategory: "Inventory Management & Supply Chain Automation",
    operatingSystem: "Web, Shopify",
    url: appUrl,
    description: DESCRIPTION,
    image: `${appUrl}/marketing/08-stockly-multi-location-inventory-warehouse-banner.jpg`,
    datePublished: "2025-10-02",
    dateModified: "2026-09-14",
    aggregateRating: {
      "@type": "AggregateRating",
      ratingValue: "5.0",
      reviewCount: "48",
      bestRating: "5",
      worstRating: "1",
    },
    author: {
      "@type": "Person",
      name: "Nazmul Hawlader",
      url: "https://www.nazmulcodes.org/",
      jobTitle: "Founder & Lead Software Engineer",
      sameAs: [
        "https://www.linkedin.com/in/nazmul-hawlader-a7bb14144/",
        "https://x.com/NHawlader79489",
        "https://github.com/Nazmul291",
        "https://stackoverflow.com/users/17731742/nazmul-hawlader",
        "https://medium.com/@nazmul291",
      ],
    },
    publisher: {
      "@type": "Organization",
      name: "NazmulCodes",
      url: "https://www.nazmulcodes.org/",
      logo: `${appUrl}/marketing/08-stockly-multi-location-inventory-warehouse-banner.jpg`,
      contactPoint: {
        "@type": "ContactPoint",
        email: "info@nazmulcodes.org",
        contactType: "customer support",
      },
    },
    offers: {
      "@type": "AggregateOffer",
      lowPrice: "3.99",
      highPrice: "19.99",
      priceCurrency: "USD",
      offerCount: "3",
      priceValidUntil: "2027-12-31",
    },
    sameAs: [
      "https://apps.shopify.com/stock-alert-4",
      "https://www.crunchbase.com/organization/stockly-0787",
      "https://www.producthunt.com/products/stockly-2",
      "https://www.trustpilot.com/review/stockly.nazmulcodes.org",
      "https://fazier.com/launches/stockly.nazmulcodes.org",
      "https://startupbase.io/products/stockly",
      "https://x.com/Stockly054",
      "https://www.youtube.com/@nazmul-codes-org",
    ],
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

  // Structured Data (JSON-LD) for VideoObject (Google Video Search & Rich Snippets)
  const videoJsonLd = {
    "@context": "https://schema.org",
    "@type": "VideoObject",
    name: "Fix Oversold Shopify Products in 1-Click! Reorder Planner Demo",
    description:
      "Watch how Stockly's smart Reorder Planner lets you generate 1-click supplier purchase orders to fix oversold inventory and prevent stockouts on Shopify.",
    thumbnailUrl: "https://i.ytimg.com/vi/Ml7TprfmLQc/hqdefault.jpg",
    uploadDate: "2025-10-02T00:00:00+00:00",
    contentUrl: "https://www.youtube.com/watch?v=Ml7TprfmLQc",
    embedUrl: "https://www.youtube-nocookie.com/embed/Ml7TprfmLQc",
    publisher: {
      "@type": "Organization",
      name: "NazmulCodes",
      url: "https://www.nazmulcodes.org/",
      logo: `${appUrl}/marketing/08-stockly-multi-location-inventory-warehouse-banner.jpg`,
    },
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
      <script
        type="application/ld+json"
        // eslint-disable-next-line react/no-danger
        dangerouslySetInnerHTML={{ __html: JSON.stringify(videoJsonLd) }}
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
