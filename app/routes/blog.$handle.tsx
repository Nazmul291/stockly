import type { HeadersFunction, LoaderFunctionArgs, MetaFunction } from "react-router";
import { redirect, useLoaderData } from "react-router";

import { BlogContent } from "../components/blog/BlogContent";
import { getBlogPost, readingMinutes } from "../lib/blog-posts.server";

const APP_NAME = "Stockly";
const APP_STORE_URL = "https://apps.shopify.com/stock-alert-4";

export const headers: HeadersFunction = () => ({
  "Cache-Control": "public, max-age=300, s-maxage=86400, stale-while-revalidate=604800",
});

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  if (params.handle === "email-alerts-not-enough-slack-whatsapp-inventory") {
    return redirect("/blog/email-alerts-not-enough-slack-team-inventory", { status: 301 });
  }

  const appUrl = process.env.SHOPIFY_APP_URL || new URL(request.url).origin;
  const post = getBlogPost(params.handle ?? "");

  if (!post) {
    throw new Response("Not Found", { status: 404 });
  }

  return { appUrl, post, minutes: readingMinutes(post) };
};

export const meta: MetaFunction<typeof loader> = ({ data }) => {
  if (!data) {
    return [{ title: "Post Not Found — Stockly" }, { name: "robots", content: "noindex" }];
  }
  const { appUrl, post } = data;
  const url = `${appUrl}/blog/${post.handle}`;
  const title = `${post.title} | Stockly`;
  const ogImageUrl = `${appUrl}/marketing/08-stockly-multi-location-inventory-warehouse-banner.jpg`;

  return [
    { title },
    { name: "description", content: post.description },
    { name: "robots", content: "index, follow, max-snippet:-1, max-image-preview:large, max-video-preview:-1" },
    { tagName: "link", rel: "canonical", href: url },
    { property: "og:type", content: "article" },
    { property: "og:site_name", content: "Stockly" },
    { property: "og:locale", content: "en_US" },
    { property: "og:title", content: post.title },
    { property: "og:description", content: post.description },
    { property: "og:url", content: url },
    { property: "og:image", content: ogImageUrl },
    { property: "article:published_time", content: post.publishedAt },
    { property: "article:modified_time", content: post.updatedAt },
    { property: "article:section", content: "Shopify Inventory Management" },
    { name: "twitter:card", content: "summary_large_image" },
    { name: "twitter:site", content: "@Stockly054" },
    { name: "twitter:title", content: post.title },
    { name: "twitter:description", content: post.description },
    { name: "twitter:image", content: ogImageUrl },
  ];
};

export default function BlogPost() {
  const { appUrl, post, minutes } = useLoaderData<typeof loader>();
  const url = `${appUrl}/blog/${post.handle}`;
  const ogImageUrl = `${appUrl}/marketing/08-stockly-multi-location-inventory-warehouse-banner.jpg`;

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "BlogPosting",
    headline: post.title,
    description: post.description,
    datePublished: post.publishedAt,
    dateModified: post.updatedAt,
    mainEntityOfPage: { "@type": "WebPage", "@id": url },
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
      { "@type": "ListItem", position: 2, name: "Blog", item: `${appUrl}/blog` },
      { "@type": "ListItem", position: 3, name: post.title, item: url },
    ],
  };

  return (
    <article className="sa-blogArticle">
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

      <a className="sa-blogBack" href="/blog">
        ← Back to Blog
      </a>

      <div className="sa-blogArticleHeader">
        <h1>{post.title}</h1>
        <div className="sa-blogMeta">
          <time dateTime={post.publishedAt}>
            {new Date(post.publishedAt).toLocaleDateString("en-US", {
              year: "numeric",
              month: "long",
              day: "numeric",
              timeZone: "UTC",
            })}
          </time>
          {" · "}
          {minutes} min read
        </div>
      </div>

      <div className="sa-blogBody">
        <BlogContent blocks={post.blocks} />
      </div>

      <div className="sa-blogCta">
        <p>Stop losing sales to stockouts — get instant alerts the moment inventory runs low.</p>
        <a className="sa-blogCtaButton" href={APP_STORE_URL} target="_blank" rel="noopener noreferrer">
          Add Stockly to Shopify
        </a>
      </div>
    </article>
  );
}

export function ErrorBoundary() {
  return (
    <div className="sa-blogNotFound">
      <h1>Post not found</h1>
      <p>The article you're looking for doesn't exist or may have been moved.</p>
      <a className="sa-blogCtaButton" href="/blog">
        Back to Blog
      </a>
    </div>
  );
}
