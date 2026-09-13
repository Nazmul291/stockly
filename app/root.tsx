import { Links, Meta, Outlet, Scripts, ScrollRestoration, useLoaderData, useLocation } from "react-router";

export const loader = () => {
  return { apiKey: process.env.SHOPIFY_API_KEY || "" };
};

export default function App() {
  const { apiKey } = useLoaderData<typeof loader>();
  const { pathname } = useLocation();
  // /admin and /auth are not rendered inside the Shopify admin iframe — only /app is.
  const isShopifyEmbedded = pathname.startsWith("/app");
  const wantsShopifyFont = isShopifyEmbedded || pathname.startsWith("/admin") || pathname.startsWith("/auth");

  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width,initial-scale=1" />
        <meta name="google-site-verification" content="5-9_d1tv8yexXd1d5-AHSJAx99eflFWtIh_7XJ6BoIM" />
        <meta name="trustpilot-one-time-domain-verification-id" content="4b08023f-1fc4-4f4c-a2f3-2f4541f0f674" />
        {/* Preconnect before the app-bridge script tag below so the TLS handshake to
            cdn.shopify.com overlaps with head parsing instead of starting only once
            the script is reached. */}
        {(isShopifyEmbedded || wantsShopifyFont) && (
          <>
            <link rel="preconnect" href="https://cdn.shopify.com/" crossOrigin="anonymous" />
            <link rel="dns-prefetch" href="https://cdn.shopify.com" />
          </>
        )}
        {isShopifyEmbedded && (
          <>
            <meta name="shopify-api-key" content={apiKey} />
            <link
              rel="preload"
              as="script"
              href="https://cdn.shopify.com/shopifycloud/app-bridge.js"
              crossOrigin="anonymous"
            />
            <script src="https://cdn.shopify.com/shopifycloud/app-bridge.js" />
          </>
        )}
        {wantsShopifyFont && (
          <link
            rel="stylesheet"
            href="https://cdn.shopify.com/static/fonts/inter/v4/styles.css"
          />
        )}
        <style
          dangerouslySetInnerHTML={{
            __html: `
              html, body {
                font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
                margin: 0;
                padding: 0;
                -webkit-font-smoothing: antialiased;
                text-rendering: optimizeLegibility;
              }
              @keyframes nav-spin { to { transform: rotate(360deg); } }
              @keyframes btn-spin { to { transform: rotate(360deg); } }
              @keyframes pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.45; } }

              .skeleton-text {
                color: transparent !important;
                background-color: #e5e7eb;
                border-radius: 4px;
                animation: pulse 1.5s ease-in-out infinite;
                display: inline-block;
                min-height: 1em;
              }
              .skeleton-text * { visibility: hidden; }
              .skeleton-text svg { display: none; }

              @media print {
                .no-print, .stockly-chat-widget, .sa-marketingChatWrapper {
                  display: none !important;
                  visibility: hidden !important;
                }
              }
            `,
          }}
        />
        <Meta />
        <Links />
      </head>
      <body>
        <Outlet />
        <ScrollRestoration />
        <Scripts />
      </body>
    </html>
  );
}
