import type { HeadersFunction, LoaderFunctionArgs, ShouldRevalidateFunctionArgs } from "react-router";
import { Outlet, useLoaderData, useRouteError, useNavigation, isRouteErrorResponse } from "react-router";
import { useEffect } from "react";
import { ChatWidget } from "../components/chat/ChatWidget";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { AppProvider } from "@shopify/shopify-app-react-router/react";

import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { useShopAwareNavigate } from "../lib/use-shop-aware-navigate";
import { useLiveEvents } from "../hooks/use-live-events";
import { getWizardProgress } from "../lib/wizard-progress.server";
import { useWizardProgressStore } from "../stores/wizard-progress-store";
import { TRIAL_DAYS } from "../lib/plan-limits";

const todayUTC = () => {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  return d;
};

// Wizard progress and the alerts count are both plain, cached DB reads (see
// wizard-progress.server.ts) — no Shopify Admin API calls — unlike the old
// billing/onboarding gate this replaced, which needed a background SSE
// stream (api.app-gate-stream.ts) specifically to keep a slow
// billing.check() call off the critical path of every /app/* page load.
// Computed synchronously here instead so the nav menu's hidden/shown state
// (see hideNav below) is correct on first paint, on every page, rather than
// flashing in after a client-side redirect.
export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;

  const [progress, alertsToday] = await Promise.all([
    getWizardProgress(shop),
    prisma.alertHistory.count({ where: { shop, sentAt: { gte: todayUTC() } } }),
  ]);

  return { shop, progress, alertsToday };
};




function NavigationLoadingOverlay() {
  return (
    <div style={{
      position: "fixed",
      top: 0, left: 0, right: 0, bottom: 0,
      backgroundColor: "rgba(255, 255, 255, 0.75)",
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      zIndex: 9999,
    }}>
      <div style={{ textAlign: "center" }}>
        <div style={{
          width: "36px",
          height: "36px",
          border: "3px solid #e4e5e7",
          borderTopColor: "#008060",
          borderRadius: "50%",
          animation: "nav-spin 0.8s linear infinite",
        }} />
        <div style={{ marginTop: "10px", fontSize: "13px", color: "#6d7175" }}>Loading…</div>
      </div>
    </div>
  );
}

export default function App() {
  const { shop, progress: loaderProgress, alertsToday } = useLoaderData<typeof loader>();

  const navigation = useNavigation();
  const isNavigating = navigation.state === "loading";

  // App Bridge (loaded once in app/root.tsx's <head>) dispatches this event when
  // s-link / s-app-nav components are clicked, so React Router can navigate
  // client-side instead of doing a full page reload.
  const navigate = useShopAwareNavigate();
  useEffect(() => {
    const handleNavigate = (event: Event) => {
      const href = (event.target as HTMLElement | null)?.getAttribute("href");
      if (href) navigate(href);
    };
    document.addEventListener("shopify:navigate", handleNavigate);
    return () => document.removeEventListener("shopify:navigate", handleNavigate);
  }, [navigate]);

  // One persistent push connection for the whole session — not per page —
  // since this component doesn't remount between /app/* pages (see
  // shouldRevalidate below). Feeds live-events-store, which every page's
  // useCachedSSEData call reads to decide whether its cached data is stale.
  useLiveEvents(true);

  // Hydrate the shared store from this route's own loader data (dashboard-store's
  // pattern). app._index.tsx hydrates the same store from its own copy of this
  // same DB-only progress check, so a step completed on one route (e.g. accepting
  // terms) is reflected in the other's render (here, hideNav) as soon as that
  // route's own action revalidates — no separate round trip needed.
  const setProgress = useWizardProgressStore((s) => s.setProgress);
  useEffect(() => { setProgress(loaderProgress); }, [loaderProgress, setProgress]);
  const storeProgress = useWizardProgressStore((s) => s.progress);
  const progress = storeProgress ?? loaderProgress;

  // Nav stays hidden on every /app/* page — not just the index route — until
  // the merchant has accepted terms, finished onboarding, and picked a plan.
  // app._index.tsx is the only place that flow is actually shown.
  const hideNav = !progress.termsAccepted || !progress.onboardingDone || !progress.hasPlan;

  return (
    <AppProvider embedded={false}>
      {isNavigating && <NavigationLoadingOverlay />}
      {!hideNav && (
        <s-app-nav>
          <s-link href="/app">Dashboard</s-link>
          <s-link href="/app/products">Products</s-link>
          <s-link href="/app/alert-history">
            {alertsToday > 0 ? `Alert History (${alertsToday})` : "Alert History"}
          </s-link>
          <s-link href="/app/back-in-stock">Back in Stock</s-link>
          <s-link href="/app/suppliers">Suppliers</s-link>
          <s-link href="/app/purchase-orders">Purchase Orders</s-link>
          <s-link href="/app/transfers">Transfers</s-link>
          <s-link href="/app/reorder-planner">Reorder Planner</s-link>
          <s-link href="/app/forecast-rules">Forecast Rules</s-link>
          {/* <s-link href="/app/analytics">Analytics</s-link> */}
          <s-link href="/app/integrations">Integrations</s-link>
          <s-link href="/app/notification-center">Notification Center</s-link>
          <s-link href="/app/settings">Settings</s-link>
          <s-link href="/app/billing">Billing</s-link>
        </s-app-nav>
      )}
      {progress.isPromotionalActive && (
        <div style={{
          background: "linear-gradient(90deg, #ecfdf5 0%, #f0fdf4 100%)",
          borderBottom: "1px solid #a7f3d0",
          padding: "9px 20px",
          minHeight: 40,
          boxSizing: "border-box",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          fontSize: "13px",
          color: "#065f46",
          fontWeight: 500,
          flexWrap: "wrap",
          gap: "8px",
        }}>
          <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
            <span style={{ fontSize: "15px" }}>🎁</span>
            <span>
              <strong>Promotional Full Access Active:</strong> All Enterprise features are unlocked for free ({progress.promotionalDaysRemaining ?? 14} days remaining).
            </span>
          </div>
          <s-link href="/app/billing">
            Upgrade anytime (includes {TRIAL_DAYS}-day Shopify trial) →
          </s-link>
        </div>
      )}
      <Outlet />
      <ChatWidget shop={shop} />
      <div style={{ marginTop: 48, paddingTop: 16, borderTop: "1px solid #f3f4f6", textAlign: "center" }}>
        <p style={{ fontSize: 12, color: "#d1d5db", margin: 0 }}>
          <a href="/privacy" target="_blank" rel="noopener noreferrer" style={{ color: "#d1d5db", textDecoration: "none" }}>Privacy Policy</a>
          {" · "}
          <a href="/terms" target="_blank" rel="noopener noreferrer" style={{ color: "#d1d5db", textDecoration: "none" }}>Terms of Service</a>
          {" · "}
          <a href="mailto:info@nazmulcodes.org" style={{ color: "#d1d5db", textDecoration: "none" }}>Support</a>
        </p>
      </div>
    </AppProvider>
  );
}

function AuthRetry() {
  useEffect(() => { window.location.reload(); }, []);
  return null;
}

export function ErrorBoundary() {
  const error = useRouteError();
  const isNetworkError =
    error instanceof Error &&
    (error.message.includes("fetch failed") ||
      error.message.includes("no response available") ||
      error.message.includes("NetworkError") ||
      error.message.includes("Failed to fetch") ||
      error.message.includes("ECONNREFUSED") ||
      error.message.includes("ENOTFOUND"));
  if (isNetworkError) {
    return (
      <div style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", padding: 32, background: "#f9fafb" }}>
        <div style={{ maxWidth: 480, width: "100%", background: "#fff", borderRadius: 12, boxShadow: "0 4px 24px rgba(0,0,0,0.08)", padding: "40px 32px", textAlign: "center" }}>
          <div style={{ fontSize: 48, marginBottom: 16 }}>⚠️</div>
          <h2 style={{ margin: "0 0 8px", fontSize: 20, fontWeight: 700, color: "#111827" }}>Connection Error</h2>
          <p style={{ margin: "0 0 24px", fontSize: 14, color: "#6b7280" }}>
            Unable to reach Shopify. This is usually a temporary network issue.
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            style={{ padding: "10px 24px", borderRadius: 8, border: "none", background: "#008060", color: "#fff", fontSize: 14, fontWeight: 600, cursor: "pointer" }}
          >
            Retry
          </button>
          <details style={{ marginTop: 20, textAlign: "left" }}>
            <summary style={{ fontSize: 12, color: "#9ca3af", cursor: "pointer" }}>Error details</summary>
            <pre style={{ fontSize: 11, color: "#6b7280", marginTop: 8, overflowX: "auto", whiteSpace: "pre-wrap", wordBreak: "break-all" }}>
              {error.message}
            </pre>
          </details>
        </div>
      </div>
    );
  }

  // The Shopify library throws an empty Response (status 401/500, no body) when
  // session-token exchange fails — typically a race between two parallel first-load
  // requests after install. boundary.error() would show the literal string
  // "Handling response" in that case. A page reload retries the auth flow and
  // succeeds on the next attempt.
  // useEffect so the reload only runs in the browser — window is undefined during SSR.
  if (isRouteErrorResponse(error) && !error.data) {
    return <AuthRetry />;
  }

  return boundary.error(error);
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);

// Skip re-running the billing/alerts check when the user clicks between pages
// inside the app. The layout re-validates only after form actions (billing or
// settings might have changed) or when entering /app from somewhere outside it.
export function shouldRevalidate({ actionResult, currentUrl, nextUrl, defaultShouldRevalidate }: ShouldRevalidateFunctionArgs) {
  if (actionResult !== undefined) return true;
  if (currentUrl.pathname.startsWith("/app/") && nextUrl.pathname.startsWith("/app/")) {
    return false;
  }
  return defaultShouldRevalidate;
}
