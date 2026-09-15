import type { HeadersFunction, LoaderFunctionArgs, MetaFunction } from "react-router";
import { useLoaderData } from "react-router";

import { getAllBlogPosts, readingMinutes } from "../lib/blog-posts.server";

const TITLE = "Shopify Inventory & Stockout Prevention Blog | Stockly";
const DESCRIPTION =
  "Expert guides on Shopify inventory management, low stock alerts, back in stock customer notifications, demand forecasting, and automated purchase orders.";

// Static content — cache aggressively, same rationale as the landing page.
export const headers: HeadersFunction = () => ({
  "Cache-Control": "public, max-age=300, s-maxage=86400, stale-while-revalidate=604800",
});

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const appUrl = process.env.SHOPIFY_APP_URL || new URL(request.url).origin;
  const posts = getAllBlogPosts().map((post) => ({
    handle: post.handle,
    title: post.title,
    description: post.description,
    publishedAt: post.publishedAt,
    minutes: readingMinutes(post),
  }));
  return { appUrl, posts };
};

export const meta: MetaFunction<typeof loader> = ({ loaderData }) => {
  const appUrl = loaderData?.appUrl ?? "https://stockly.nazmulcodes.org";
  const url = `${appUrl}/blog`;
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
    { name: "twitter:card", content: "summary_large_image" },
    { name: "twitter:site", content: "@Stockly054" },
    { name: "twitter:title", content: TITLE },
    { name: "twitter:description", content: DESCRIPTION },
    { name: "twitter:image", content: ogImageUrl },
  ];
};

export default function BlogIndex() {
  const { appUrl, posts } = useLoaderData<typeof loader>();

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Blog",
    name: "Stockly Blog",
    description: DESCRIPTION,
    url: `${appUrl}/blog`,
    publisher: {
      "@type": "Organization",
      name: "Stockly",
      url: appUrl,
      logo: {
        "@type": "ImageObject",
        url: `${appUrl}/logo.png`,
      },
    },
    blogPost: posts.map((post) => ({
      "@type": "BlogPosting",
      headline: post.title,
      description: post.description,
      datePublished: post.publishedAt,
      url: `${appUrl}/blog/${post.handle}`,
    })),
  };

  const breadcrumbLd = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Home", item: appUrl },
      { "@type": "ListItem", position: 2, name: "Blog", item: `${appUrl}/blog` },
    ],
  };

  return (
    <>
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

      <div className="sa-blogHero">
        <h1>Stockly Blog</h1>
        <p>Inventory management, stockout prevention, and back-in-stock strategy for Shopify merchants.</p>
      </div>

      <div className="sa-blogList">
        {posts.map((post) => (
          <a key={post.handle} className="sa-blogCard" href={`/blog/${post.handle}`}>
            <h2>{post.title}</h2>
            <p>{post.description}</p>
            <span className="sa-blogCardMeta">
              {new Date(post.publishedAt).toLocaleDateString("en-US", {
                year: "numeric",
                month: "long",
                day: "numeric",
                timeZone: "UTC",
              })}
              {" · "}
              {post.minutes} min read
            </span>
          </a>
        ))}
      </div>
    </>
  );
}
