import { create, type StoreApi, type UseBoundStore } from "zustand";
import { createContext, useContext } from "react";
import type { AlertsData } from "../lib/alert-history-data.server";
import { assertClientOnly } from "./assert-client-only";
import { createSSECacheSlice, type SSECacheSlice } from "./sse-cache-slice";

export type AlertHistoryStore = SSECacheSlice<AlertsData> & {
  page: number;
  typeFilter: string;
  productSearch: string;
  setLoaderData: (fields: { page: number; typeFilter: string; productSearch: string; initialData?: AlertsData | null }) => void;
};

const rawAlertHistoryStore = create<AlertHistoryStore>()((set, get, api) => ({
  ...createSSECacheSlice<AlertsData, AlertHistoryStore>("useAlertHistoryStore")(set, get, api),
  page: 1,
  typeFilter: "all",
  productSearch: "",
  setLoaderData: (fields) => {
    assertClientOnly("useAlertHistoryStore", "setLoaderData");
    set((state) => ({
      page: fields.page,
      typeFilter: fields.typeFilter,
      productSearch: fields.productSearch,
      data: state.data ?? fields.initialData ?? null,
      lastKey: state.lastKey ?? (fields.initialData ? `${fields.page}|${fields.typeFilter}|${fields.productSearch}` : null),
      lastFetchedAt: state.lastFetchedAt || (fields.initialData ? Date.now() : 0),
    }));
  },
}));

export const AlertHistoryDataContext = createContext<AlertsData | null>(null);

// Enhanced useAlertHistoryStore: during SSR or client hydration, seamlessly uses initialData
// from AlertHistoryDataContext so the initial server HTML renders complete alert rows with zero skeleton flash.
export const useAlertHistoryStore = (<U>(selector?: (state: AlertHistoryStore) => U) => {
  const ssrData = useContext(AlertHistoryDataContext);
  return rawAlertHistoryStore((state) => {
    const effectiveState: AlertHistoryStore = (!state.data && ssrData)
      ? {
          ...state,
          data: ssrData,
          lastKey: `${state.page}|${state.typeFilter}|${state.productSearch}`,
          lastFetchedAt: Date.now(),
        }
      : state;
    return selector ? selector(effectiveState) : (effectiveState as unknown as U);
  });
}) as UseBoundStore<StoreApi<AlertHistoryStore>>;

useAlertHistoryStore.getState = rawAlertHistoryStore.getState;
useAlertHistoryStore.setState = rawAlertHistoryStore.setState;
useAlertHistoryStore.subscribe = rawAlertHistoryStore.subscribe;

// Pure — no store access. The route calls this with loader data directly
// (never the store's mirrored copy, which lags by one effect tick) to build
// the SSE URL; descendants call it with their own store-read filter state to
// build pagination/filter links.
export function buildAlertHistoryUrl(
  { typeFilter, productSearch, page }: { typeFilter: string; productSearch: string; page: number },
  overrides: Record<string, string | number | null>,
): string {
  const p = new URLSearchParams();
  if (typeFilter !== "all") p.set("type", typeFilter);
  if (productSearch) p.set("product", productSearch);
  if (page > 1) p.set("page", String(page));
  for (const [k, v] of Object.entries(overrides)) {
    if (v === null || v === "all" || v === 1) p.delete(k);
    else p.set(k, String(v));
  }
  const qs = p.toString();
  return `/app/alert-history${qs ? `?${qs}` : ""}`;
}
