import { create, type StoreApi, type UseBoundStore } from "zustand";
import { createContext, useContext } from "react";
import type { DashboardData } from "../lib/dashboard-data.server";
import { assertClientOnly } from "./assert-client-only";
import { createSSECacheSlice, type SSECacheSlice } from "./sse-cache-slice";

export type DashboardStore = SSECacheSlice<DashboardData> & {
  shop: string | null;
  setLoaderData: (fields: { shop: string; initialData?: DashboardData | null }) => void;
};

const rawDashboardStore = create<DashboardStore>()((set, get, api) => ({
  ...createSSECacheSlice<DashboardData, DashboardStore>("useDashboardStore")(set, get, api),
  shop: null,
  setLoaderData: (fields) => {
    assertClientOnly("useDashboardStore", "setLoaderData");
    set((state) => ({
      shop: fields.shop,
      data: state.data ?? fields.initialData ?? null,
      lastKey: state.lastKey ?? (fields.initialData ? "" : null),
      lastFetchedAt: state.lastFetchedAt || (fields.initialData ? Date.now() : 0),
    }));
  },
}));

export const DashboardDataContext = createContext<DashboardData | null>(null);

// Enhanced useDashboardStore: during SSR (or client hydration before store write),
// seamlessly uses initialData from DashboardDataContext so the initial server HTML
// renders complete real metrics with zero skeleton flash and zero cross-tenant leak.
export const useDashboardStore = (<U>(selector?: (state: DashboardStore) => U) => {
  const ssrData = useContext(DashboardDataContext);
  return rawDashboardStore((state) => {
    const effectiveState: DashboardStore = (!state.data && ssrData)
      ? {
          ...state,
          data: ssrData,
          lastKey: "",
          lastFetchedAt: Date.now(),
        }
      : state;
    return selector ? selector(effectiveState) : (effectiveState as unknown as U);
  });
}) as UseBoundStore<StoreApi<DashboardStore>>;

useDashboardStore.getState = rawDashboardStore.getState;
useDashboardStore.setState = rawDashboardStore.setState;
useDashboardStore.subscribe = rawDashboardStore.subscribe;

