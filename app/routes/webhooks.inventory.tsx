import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import {
  getBoss,
  INVENTORY_EVENT_QUEUE_NAME,
  WEBHOOK_DEDUP_SECONDS,
  JOB_RETRY_LIMIT,
  JOB_RETRY_DELAY,
} from "../lib/queue";
import { syncState } from "../lib/sync-state.server";
import { shouldSkipInventoryEvent } from "../lib/inventory-item-map.server";
import { getCachedSession } from "../lib/shop-cache.server";
import { getPromotionalStatus } from "../services/promotions.server";
import { processInventoryEvent } from "../lib/inventory-event.server";

// Verify, one indexed read, enqueue. That's the whole route.
//
// It used to resolve the variant against the Shopify Admin API, classify it,
// write inventory_tracking and fan out every alert channel — all inside a
// promise fired *after* the 200 was returned, so a VM restart mid-flight
// silently dropped the event. All of that now lives in the worker behind a
// durable pg-boss job (app/lib/inventory-event.server.ts).
//
// Shopify's payload only carries inventory_item_id, and inventory_tracking is
// keyed by (shop, variantId) with no inventoryItemId column — which is why the
// old route had to call the Admin API before it could even tell whether the
// variant was tracked. inventory_item_map exists to answer that from one
// indexed row instead.

type InventoryLevelsUpdatePayload = {
  inventory_item_id?: number | string;
  location_id?: number | string;
  available?: number;
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const timestamp = new Date().toISOString();
  console.log(`\n[Webhook:Inventory] ==========================================`);
  console.log(`[Webhook:Inventory] Incoming webhook request at ${timestamp}`);

  const { topic, shop, payload } = await authenticate.webhook(request);

  if (topic !== "INVENTORY_LEVELS_UPDATE") {
    console.log(`[Webhook:Inventory] Ignored topic: ${topic}`);
    return new Response(null, { status: 200 });
  }

  // ── Guard 1: Drop & unsubscribe unknown or unpaid shops ─────────────────
  // Returning HTTP 410 Gone instructs Shopify to permanently delete the webhook
  // subscription for this store on Shopify's side, stopping future delivery attempts.
  const [session, promo] = await Promise.all([
    getCachedSession(shop),
    getPromotionalStatus(shop).catch(() => ({ isPromotionalActive: false })),
  ]);
  if (!session) {
    console.warn(`[Webhook:Inventory] ❌ Dropping event & responding 410 Gone for non-existent shop ${shop}`);
    return new Response(null, { status: 410 });
  }

  const isPaid = Boolean(
    (session.plan && ["basic", "pro", "enterprise"].includes(session.plan)) ||
    promo?.isPromotionalActive
  );
  if (!isPaid) {
    console.log(`[Webhook:Inventory] ❌ Dropping event & responding 410 Gone for unpaid shop ${shop} (plan: ${session.plan || "free"}, promo: ${promo?.isPromotionalActive})`);
    return new Response(null, { status: 410 });
  }

  const data = payload as InventoryLevelsUpdatePayload;
  const inventoryItemId = data?.inventory_item_id?.toString();
  if (!inventoryItemId) {
    console.warn(`[Webhook:Inventory] Missing inventory_item_id in payload:`, payload);
    return new Response(null, { status: 200 });
  }

  const locationId = data.location_id != null ? String(data.location_id) : null;
  console.log(`[Webhook:Inventory] Processing item=${inventoryItemId}, location=${locationId}, available=${data.available} for shop=${shop}`);

  // Track webhook health non-blocking
  syncState.webhookReceived(shop).catch(() => {});

  // ── Guard: skip work we already know is pointless, with zero Admin API calls ──
  // See shouldSkipInventoryEvent for why this fails open on a miss.
  const mapped = await prisma.inventoryItemMap.findUnique({
    where: { inventoryItemId: BigInt(inventoryItemId) },
  });
  if (shouldSkipInventoryEvent(mapped, shop)) {
    console.log(`[Webhook:Inventory] shouldSkipInventoryEvent returned true for item ${inventoryItemId} (monitoring disabled or unmonitored plan)`);
    return new Response(null, { status: 200 });
  }

  // ── Durable enqueue ────────────────────────────────────────────────────────
  try {
    const boss = await getBoss();
    await boss.send(
      INVENTORY_EVENT_QUEUE_NAME,
      { shop, inventoryItemId, locationId },
      {
        singletonKey: `${shop}_${inventoryItemId}_${locationId ?? 0}`,
        singletonSeconds: WEBHOOK_DEDUP_SECONDS,
        retryLimit: JOB_RETRY_LIMIT,
        retryDelay: JOB_RETRY_DELAY,
        retryBackoff: true,
      },
    );
    console.log(`[Webhook:Inventory] Enqueued pg-boss job for item ${inventoryItemId}`);
  } catch (err) {
    console.error("[Webhook:Inventory] Failed to enqueue inventory event:", err);
  }

  // Direct in-process execution fallback ensures instant DB update & SSE broadcast
  processInventoryEvent({ shop, inventoryItemId, locationId }).catch((err) => {
    console.error("[Webhook:Inventory] Direct processing error:", err);
  });

  return new Response(null, { status: 200 });
};
