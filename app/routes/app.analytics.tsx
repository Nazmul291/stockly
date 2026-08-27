import type { LoaderFunctionArgs, HeadersFunction } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { SSEErrorRetry } from "../components/Skeleton";
import type { AnalyticsData } from "../lib/analytics-data.server";
import { useSSECacheStore } from "../hooks/use-sse-cache-store";
import { useAnalyticsStore, type AnalyticsStore } from "../stores/analytics-store";
import { AnalyticsStatCards } from "../components/analytics/AnalyticsStatCards";
import { AlertTypeBreakdown } from "../components/analytics/AlertTypeBreakdown";
import { ChannelBreakdown } from "../components/analytics/ChannelBreakdown";
import { DailyBarChart } from "../components/analytics/DailyBarChart";
import { TopProductsChart } from "../components/analytics/TopProductsChart";
import { StockHealthBar } from "../components/analytics/StockHealthBar";
import { CoreLimitedEditionBreakdown } from "../components/analytics/CoreLimitedEditionBreakdown";
import { DeadStockSection } from "../components/analytics/DeadStockSection";

// Only the auth check blocks the response — the analytics query runs entirely
// in the background via api.analytics-stream.ts (authenticated the same way
// as this loader, via App Bridge's automatic session-token fetch header) and
// is pushed to the client once it resolves.
export const loader = async ({ request }: LoaderFunctionArgs) => {
  await authenticate.admin(request);
  return {};
};

export default function AnalyticsPage() {
  useSSECacheStore<AnalyticsData, AnalyticsStore>(useAnalyticsStore, "", () => `/api/analytics-stream`, "analytics");

  // Gate on the store, not a local hook result — see the rule established
  // in dashboard-store.ts.
  const storeError = useAnalyticsStore((s) => s.error);
  const retry = useAnalyticsStore((s) => s.retry);

  return (
    <s-page heading="Analytics" sub-heading="Alert trends and inventory health over the last 30 days">
      {storeError ? (
        <SSEErrorRetry message={storeError} onRetry={retry ?? (() => {})} />
      ) : (
        <AnalyticsContent />
      )}
    </s-page>
  );
}

// Always renders the real layout — descendants read `loading` off the store
// themselves and apply the shared `.skeleton-text` class to just their
// dynamic value nodes, so there's a single markup tree for both states
// instead of a separate skeleton component to keep in sync.
function AnalyticsContent() {
  const loading = useAnalyticsStore((s) => s.data === null);
  const totalThisMonth = useAnalyticsStore((s) => s.data?.totalThisMonth) ?? 0;
  const topProducts = useAnalyticsStore((s) => s.data?.topProducts) ?? [];

  return (
    <>
      {/* Summary stat cards */}
      <AnalyticsStatCards />

      {/* Row 2: Type breakdown + Channel */}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16, marginBottom: 16 }}>
        <s-section heading="Alert Types">
          <AlertTypeBreakdown />
        </s-section>
        <s-section heading="Notification Channels">
          <ChannelBreakdown />
        </s-section>
      </div>

      {/* Daily volume chart */}
      <s-section heading="Daily Alert Volume — Last 30 Days">
        <DailyBarChart />
      </s-section>

      {/* Top products — held back until data confirms there actually are
          any, rather than reserving space on every load. */}
      {(!loading && topProducts.length > 0) && (
        <div style={{ marginTop: 16 }}>
          <s-section heading="Most Alerted Products">
            <TopProductsChart />
          </s-section>
        </div>
      )}

      {/* Stock health */}
      <div style={{ marginTop: 16 }}>
        <s-section heading="Current Stock Health">
          <StockHealthBar />
        </s-section>
      </div>

      {/* Enterprise-only — each section renders its own upsell card
          internally when the shop isn't entitled, so no gating needed here. */}
      <div style={{ marginTop: 16 }}>
        <s-section heading="Core vs. Limited-Edition">
          <CoreLimitedEditionBreakdown />
        </s-section>
      </div>
      <div style={{ marginTop: 16 }}>
        <s-section heading="Dead Stock">
          <DeadStockSection />
        </s-section>
      </div>

      {/* Genuinely-empty state — loading has its own visual state (the
          sections above render with placeholder/zeroed content), so this
          only appears once data has actually confirmed there's nothing. */}
      {!loading && totalThisMonth === 0 && (
        <div style={{ marginTop: 24, padding: "32px", textAlign: "center", background: "#f9fafb", border: "1px solid #e5e7eb", borderRadius: 10 }}>
          <div style={{ fontSize: 32, marginBottom: 12 }}>📊</div>
          <p style={{ fontWeight: 600, color: "#374151", marginBottom: 6 }}>No alerts yet</p>
          <p style={{ fontSize: 14, color: "#6b7280" }}>Analytics will appear once Stockly starts firing notifications.</p>
        </div>
      )}
    </>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
