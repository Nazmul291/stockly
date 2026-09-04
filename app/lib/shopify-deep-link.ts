/**
 * Builds an embedded Shopify Admin deep link to navigate within the Shopify embedded frame.
 * Format: https://admin.shopify.com/store/{storeName}/apps/{appHandle}{path}
 *
 * Example:
 * buildShopifyAppDeepLink("/app/products/123456?openPO=1", { shop: "my-store.myshopify.com", apiKey: "xyz" })
 * => "https://admin.shopify.com/store/my-store/apps/xyz/app/products/123456?openPO=1"
 */
export function buildShopifyAppDeepLink(
  path: string,
  options?: {
    shop?: string | null;
    apiKey?: string | null;
  }
): string {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;

  let shop = options?.shop;
  if (!shop && typeof window !== "undefined") {
    const params = new URLSearchParams(window.location.search);
    shop = params.get("shop");
    if (!shop) {
      const host = params.get("host");
      if (host) {
        try {
          const decoded = atob(host); // e.g. "admin.shopify.com/store/my-store"
          const match = decoded.match(/admin\.shopify\.com\/store\/([^/]+)/);
          if (match) {
            shop = match[1];
          }
        } catch {
          // ignore
        }
      }
    }
  }

  let apiKey = options?.apiKey;
  if (!apiKey && typeof document !== "undefined") {
    const metaKey = document.querySelector('meta[name="shopify-api-key"]')?.getAttribute("content");
    if (metaKey) {
      apiKey = metaKey;
    } else if (typeof window !== "undefined" && (window as any).shopify?.config?.apiKey) {
      apiKey = (window as any).shopify.config.apiKey;
    }
  }

  if (shop && apiKey) {
    const cleanStore = shop
      .replace(/^https?:\/\//i, "")
      .replace(/\.myshopify\.com$/i, "")
      .split("/")[0]
      .trim();
    return `https://admin.shopify.com/store/${cleanStore}/apps/${apiKey}${normalizedPath}`;
  }

  return normalizedPath;
}
