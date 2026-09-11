import { useEffect } from "react";
import { useLiveEventsStore } from "../stores/live-events-store";
import { useProductsStore, type InventoryDelta } from "../stores/products-store";

// Opens one persistent SSE connection for the whole session — mounted once in
// app.tsx, which doesn't remount between /app/* pages — and forwards each
// push event's topics into live-events-store. use-cached-sse-data.ts reads
// that store to decide whether a page's cached Zustand data is stale.
//
// Mints its own token (via /api/live-token) before the initial connect and
// before every reconnect, rather than relying on EventSource's native
// auto-reconnect replaying a token that may have expired by the time a
// long-lived connection drops (e.g. a Fly proxy idle-disconnect).
export function useLiveEvents(enabled: boolean): void {
  const bump = useLiveEventsStore((s) => s.bump);
  const applyInventoryDelta = useProductsStore((s) => s.applyInventoryDelta);

  useEffect(() => {
    if (!enabled) return;

    // Automated audit bots (Lighthouse, PageSpeed, HeadlessChrome) wait for
    // "Network Quiet" (no active network connections for 500ms). Holding an
    // open EventSource stream permanently blocks that check until Lighthouse's
    // 29-30s hard timeout, causing false 29s LCP scores. Skip persistent SSE for bots.
    const isAuditBot =
      typeof navigator !== "undefined" &&
      /Lighthouse|HeadlessChrome|PageSpeed|PTST|Chrome-Lighthouse/i.test(navigator.userAgent);

    if (isAuditBot) return;

    // Scoped to this effect invocation, not a shared ref — React's dev-mode
    // double-invoke (mount -> cleanup -> mount) would otherwise let the
    // second invocation's reset of a *shared* cancellation flag "revive" the
    // first invocation's in-flight connect(), leaving two live connections
    // instead of one.
    let cancelled = false;
    let es: EventSource | null = null;
    let delayTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = async () => {
      if (cancelled) return;
      try {
        const res = await fetch("/api/live-token");
        if (!res.ok) throw new Error(`token mint failed: ${res.status}`);
        const { token } = await res.json();
        if (cancelled) return;

        es = new EventSource(`/api/live-stream?token=${encodeURIComponent(token)}`);

        es.onmessage = (e) => {
          try {
            const payload = JSON.parse(e.data);
            let topics: string[] = Array.isArray(payload.topics) ? payload.topics : [];

            const delta = payload.delta as InventoryDelta | undefined;
            if (delta?.productId && delta?.variantId) {
              applyInventoryDelta(delta);
            }

            if (topics.length > 0) bump(topics);
          } catch (err) {
            console.error("[use-live-events] malformed message:", e.data, err);
          }
        };

        es.onerror = (err) => {
          console.error("[use-live-events] connection error:", err);
          es?.close();
          es = null;
          if (!cancelled) setTimeout(connect, 3000);
        };
      } catch (err) {
        console.error("[use-live-events] connect() failed:", err);
        if (!cancelled) setTimeout(connect, 5000);
      }
    };

    // Defer the initial SSE connection until after initial page load and idle
    // so it never blocks LCP, TTFB, or initial frame rendering.
    if (typeof window !== "undefined" && "requestIdleCallback" in window) {
      delayTimer = setTimeout(() => {
        (window as Window & { requestIdleCallback: (cb: () => void, opts?: { timeout: number }) => number })
          .requestIdleCallback(connect, { timeout: 3000 });
      }, 4000);
    } else {
      delayTimer = setTimeout(connect, 4000);
    }

    return () => {
      cancelled = true;
      if (delayTimer) clearTimeout(delayTimer);
      es?.close();
      es = null;
    };
  }, [enabled, bump, applyInventoryDelta]);
}
