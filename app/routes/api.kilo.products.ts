import type { LoaderFunctionArgs } from "react-router";
import { unauthenticated, authenticate } from "../shopify.server";
import { verifyKiloAuthToken } from "../lib/kilo-oauth.server";
import { extensionCorsPreflight, getCorsHeaders } from "../lib/extension-cors.server";

const KILO_PRODUCTS_QUERY = `#graphql
  query GetKiloProducts($first: Int!, $after: String, $query: String) {
    products(first: $first, after: $after, query: $query) {
      pageInfo {
        hasNextPage
        endCursor
      }
      nodes {
        id
        title
        handle
        status
        featuredMedia {
          ... on MediaImage {
            image {
              url
              width
              height
            }
          }
        }
        media(first: 25) {
          nodes {
            id
            mediaContentType
            status
            alt
            ... on MediaImage {
              image {
                url
                width
                height
              }
            }
          }
        }
        metafield(namespace: "stockly", key: "kilo_media_backup") {
          value
        }
      }
    }
  }
`;

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const corsHeaders = getCorsHeaders(request);

  if (request.method === "OPTIONS") {
    return extensionCorsPreflight(request);
  }

  let adminClient: any = null;
  let shop = "";

  // 1. Bearer token from Kilo (HMAC-SHA256 JWT)
  const authHeader = request.headers.get("Authorization") || "";
  const token = authHeader.replace(/^Bearer\s+/i, "").trim();

  if (token) {
    const payload = verifyKiloAuthToken(token);
    if (payload?.shop) {
      shop = payload.shop;
      const unauth = await unauthenticated.admin(shop);
      adminClient = unauth.admin;
    }
  }

  // 2. Fallback to Shopify Admin session
  if (!adminClient) {
    try {
      const auth = await authenticate.admin(request);
      adminClient = auth.admin;
      shop = auth.session.shop;
    } catch {}
  }

  if (!adminClient) {
    return Response.json(
      { success: false, error: "Unauthorized: Invalid or expired Kilo session token" },
      { status: 401, headers: corsHeaders }
    );
  }

  try {
    const url = new URL(request.url);
    const limit = Math.min(Math.max(parseInt(url.searchParams.get("limit") || "20", 10), 1), 50);
    const cursor = url.searchParams.get("cursor") || null;
    const query = url.searchParams.get("query") || null;

    const response = await adminClient.graphql(KILO_PRODUCTS_QUERY, {
      variables: {
        first: limit,
        after: cursor,
        query,
      },
    });

    const json = await response.json();
    const productNodes = json.data?.products?.nodes || [];
    const pageInfo = json.data?.products?.pageInfo || { hasNextPage: false, endCursor: null };

    const products = productNodes.map((p: any) => {
      let backupData: any = null;
      if (p.metafield?.value) {
        try {
          backupData = JSON.parse(p.metafield.value);
        } catch {}
      }

      const isOptimized = backupData?.status === "optimized";

      const images = (p.media?.nodes || [])
        .filter((m: any) => m.mediaContentType === "IMAGE" && m.image?.url)
        .map((m: any) => ({
          mediaId: m.id,
          url: m.image.url,
          alt: m.alt ?? null,
          width: m.image.width ?? null,
          height: m.image.height ?? null,
        }));

      const featuredUrl =
        p.featuredMedia && "image" in p.featuredMedia && p.featuredMedia.image?.url
          ? p.featuredMedia.image.url
          : images[0]?.url || null;

      const plainId = p.id.replace("gid://shopify/Product/", "");

      return {
        id: plainId,
        gid: p.id,
        title: p.title,
        handle: p.handle,
        status: p.status,
        featuredImageUrl: featuredUrl,
        mediaCount: images.length,
        optimized: isOptimized,
        savingsPercent: isOptimized ? backupData?.savingsPercent ?? 0 : null,
        mode: isOptimized ? backupData?.mode ?? "replace" : null,
        lastOptimizedAt: isOptimized ? backupData?.lastOptimizedAt ?? null : null,
        images,
      };
    });

    return Response.json(
      {
        success: true,
        shop,
        pageInfo,
        products,
      },
      { headers: corsHeaders }
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return Response.json({ success: false, error: message }, { status: 500, headers: corsHeaders });
  }
};
