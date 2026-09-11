import { create, type StoreApi, type UseBoundStore } from "zustand";
import { createContext, useContext } from "react";
import type { SettingsData } from "../lib/settings-data.server";
import { createSSECacheSlice, type SSECacheSlice } from "./sse-cache-slice";

export type SettingsStore = SSECacheSlice<SettingsData>;

const rawSettingsStore = create<SettingsStore>()(createSSECacheSlice("useSettingsStore"));

export const SettingsDataContext = createContext<SettingsData | null>(null);

// Enhanced useSettingsStore: during SSR or client hydration before store write,
// seamlessly uses initialData from SettingsDataContext so the initial server HTML
// renders complete real settings values with zero skeleton flash.
export const useSettingsStore = (<U>(selector?: (state: SettingsStore) => U) => {
  const ssrData = useContext(SettingsDataContext);
  return rawSettingsStore((state) => {
    const effectiveState: SettingsStore = (!state.data && ssrData)
      ? {
          ...state,
          data: ssrData,
          lastKey: "",
          lastFetchedAt: Date.now(),
        }
      : state;
    return selector ? selector(effectiveState) : (effectiveState as unknown as U);
  });
}) as UseBoundStore<StoreApi<SettingsStore>>;

useSettingsStore.getState = rawSettingsStore.getState;
useSettingsStore.setState = rawSettingsStore.setState;
useSettingsStore.subscribe = rawSettingsStore.subscribe;

