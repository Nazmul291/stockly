import type { LoaderFunctionArgs } from "react-router";
import { getAllBlogPosts } from "../lib/blog-posts.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const url = new URL(request.url);
  const appUrl = process.env.SHOPIFY_APP_URL || url.origin;
  const today = new Date().toISOString().split("T")[0];

  const pages: { path: string; lastmod?: string; changefreq?: string; priority?: string }[] = [
    { path: "/", lastmod: today, changefreq: "daily", priority: "1.0" },
    { path: "/pricing", lastmod: today, changefreq: "weekly", priority: "0.9" },
    { path: "/docs", lastmod: today, changefreq: "weekly", priority: "0.9" },
    { path: "/blog", lastmod: today, changefreq: "daily", priority: "0.8" },
    ...getAllBlogPosts().map((post) => ({
      path: `/blog/${post.handle}`,
      lastmod: post.updatedAt || post.publishedAt,
      changefreq: "monthly",
      priority: "0.8",
    })),
    { path: "/privacy", lastmod: "2026-09-01", changefreq: "monthly", priority: "0.4" },
    { path: "/terms", lastmod: "2026-09-01", changefreq: "monthly", priority: "0.4" },
  ];

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${pages
  .map(
    ({ path, lastmod, changefreq, priority }) => `  <url>
    <loc>${appUrl}${path}</loc>${lastmod ? `\n    <lastmod>${lastmod}</lastmod>` : ""}${changefreq ? `\n    <changefreq>${changefreq}</changefreq>` : ""}${priority ? `\n    <priority>${priority}</priority>` : ""}
  </url>`,
  )
  .join("\n")}
</urlset>
`;

  return new Response(xml, {
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
      "Cache-Control": "public, max-age=3600, s-maxage=86400",
    },
  });
};
