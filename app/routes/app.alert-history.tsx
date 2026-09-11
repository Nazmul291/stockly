import { useEffect } from "react";
import type { LoaderFunctionArgs, ActionFunctionArgs, HeadersFunction } from "react-router";
import { useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { SSEErrorRetry } from "../components/Skeleton";
import { loadAlerts, type AlertsData } from "../lib/alert-history-data.server";
import { useSSECacheStore } from "../hooks/use-sse-cache-store";
import { useAlertHistoryStore, type AlertHistoryStore, AlertHistoryDataContext } from "../stores/alert-history-store";
import { AlertHistoryToolbar } from "../components/alert-history/AlertHistoryToolbar";
import { AlertsTable } from "../components/alert-history/AlertsTable";

// Filters come straight from the URL — available immediately, no DB needed —
// so they're returned synchronously. The actual alert rows load entirely in
// the background via api.alert-history-stream.ts (same filter params, passed
// through the query string) and stream to the client over SSE once ready.
// loadAlerts itself lives in app/lib/alert-history-data.server.ts, not here —
// see app._index.tsx's loader comment for why a plain exported function can't
// stay in a route file.
export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const url = new URL(request.url);

  const page = Math.max(1, parseInt(url.searchParams.get("page") ?? "1") || 1);
  const typeFilter = url.searchParams.get("type") ?? "all";
  const productSearch = url.searchParams.get("product") ?? "";

  const isDefaultView = page === 1 && typeFilter === "all" && !productSearch;
  const initialAlertsData = isDefaultView
    ? await loadAlerts({ shop, page, typeFilter, productSearch }).catch(() => null)
    : null;

  return { page, typeFilter, productSearch, initialAlertsData };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const form = await request.formData();
  const intent = form.get("intent") as string;

  if (intent === "delete_one") {
    const id = form.get("id") as string;
    if (id) await prisma.alertHistory.deleteMany({ where: { id, shop } });
    return { deleted: id };
  }

  if (intent === "clear_all") {
    await prisma.alertHistory.deleteMany({ where: { shop } });
    return { cleared: true };
  }

  return { error: "Unknown intent" };
};

export default function AlertHistoryPage() {
  const { typeFilter, productSearch, page, initialAlertsData } = useLoaderData<typeof loader>() as {
    typeFilter: string; productSearch: string; page: number; initialAlertsData?: AlertsData | null;
  };

  if (typeof window !== "undefined" && initialAlertsData && !useAlertHistoryStore.getState().data) {
    useAlertHistoryStore.setState({
      page,
      typeFilter,
      productSearch,
      data: initialAlertsData,
      lastKey: `${page}|${typeFilter}|${productSearch}`,
      lastFetchedAt: Date.now(),
    });
  }

  const setLoaderData = useAlertHistoryStore((s) => s.setLoaderData);
  useEffect(() => {
    setLoaderData({ page, typeFilter, productSearch, initialData: initialAlertsData });
  }, [page, typeFilter, productSearch, initialAlertsData, setLoaderData]);

  useSSECacheStore<AlertsData, AlertHistoryStore>(
    useAlertHistoryStore,
    `${page}|${typeFilter}|${productSearch}`,
    () => `/api/alert-history-stream?page=${page}&type=${encodeURIComponent(typeFilter)}&product=${encodeURIComponent(productSearch)}`,
    "alerts",
  );

  const storeError = useAlertHistoryStore((s) => s.error);
  const retry = useAlertHistoryStore((s) => s.retry);

  return (
    <AlertHistoryDataContext.Provider value={initialAlertsData ?? null}>
      <s-page heading="Alert History" sub-heading="Track every low-stock and back-in-stock alert">
        {/* @ts-expect-error — suppressHydrationWarning is valid at runtime but missing from Button's generated JSX type */}
        <s-button slot="primary-action" variant="primary" href="/app" suppressHydrationWarning>Back to Dashboard</s-button>

        <s-section heading="">
          <AlertHistoryToolbar />

          {storeError ? (
            <SSEErrorRetry message={storeError} onRetry={retry ?? (() => {})} />
          ) : (
            <AlertsTable />
          )}
        </s-section>
      </s-page>
    </AlertHistoryDataContext.Provider>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
