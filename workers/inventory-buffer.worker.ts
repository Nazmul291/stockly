/**
 * Inventory Buffer Worker (pg-boss — no Redis required)
 *
 * Uses the same PostgreSQL database as the rest of the app.
 * pg-boss manages job scheduling, locking, and retries inside Postgres.
 *
 * Run alongside the web server:
 *   npm run dev:worker        (development, auto-reloads)
 *   npm run start:worker      (production)
 */

// Identifies this process to db.server.ts so it skips web-only tasks (admin seed).
process.env.PROCESS_TYPE = "worker";

import "dotenv/config";
import { PgBoss, type Job } from "pg-boss";
import prisma from "../app/db.server.js";
import {
  sendLowStockAlert,
  sendOutOfStockAlert,
  sendDigestEmail,
  sendAlertBatchEmail,
  sendAlertBatchSlack,
} from "../app/lib/notifications.js";
import {
  QUEUE_NAME,
  INVENTORY_EVENT_QUEUE_NAME,
  DIGEST_QUEUE_NAME,
  VELOCITY_QUEUE_NAME,
  ALERT_BATCH_QUEUE_NAME,
  DASHBOARD_SNAPSHOT_QUEUE_NAME,
  FORECAST_COLLECTIONS_QUEUE_NAME,
  GEMINI_CACHE_QUEUE_NAME,
  CHAT_RETENTION_QUEUE_NAME,
  PROMOTIONS_CRON_QUEUE_NAME,
  PROMOTIONS_AUTOMATION_QUEUE_NAME,
  type BufferPayload,
  type InventoryBufferJobData,
  type InventoryEventJobData,
} from "../app/lib/queue.js";
import type { AlertBatchEmailData, AlertBatchEvent } from "../app/lib/email-templates.js";
import type { AlertType } from "@prisma/client";
import { atRiskRepresentativeRows, rollupStatusCounts, getTopCriticalReportItems } from "../app/lib/inventory-rollup.server.js";
import { refreshShopVelocity } from "../app/lib/velocity.server.js";
import { syncState } from "../app/lib/sync-state.server.js";
import { processInventoryEvent } from "../app/lib/inventory-event.server.js";
import { unauthenticated } from "../app/shopify.server.js";
import { shouldSendDigestNow, shouldSendAlertBatchNow } from "../app/lib/notification-schedule.js";
import { refreshForecastCollectionMembers } from "../app/lib/forecast-collections.server.js";
import { refreshCacheIfNeeded } from "../app/lib/gemini.server.js";
import { purgeExpiredConversations } from "../app/lib/chat.server.js";
import { getCachedShopName } from "../app/lib/shop-cache.server.js";
import {
  checkAndSendPromoExpiryReminders,
  checkAndRevokeExpiredPromoWebhooks,
  checkAndSendAbandonedInstallPromoOffers,
} from "../app/services/promotions.server.js";
import { checkAndSendTokenExpiryReminders } from "../app/services/shops.server.js";

// ── pg-boss instance ──────────────────────────────────────────────────────────
const boss = new PgBoss({ connectionString: process.env.DATABASE_URL! });

boss.on("error", (err) => {
  console.error("[Worker] pg-boss fatal error:", err.message);
  // Exit so Fly.io restarts the worker automatically rather than silently stalling.
  process.exit(1);
});

await boss.start();
await boss.createQueue(QUEUE_NAME);
await boss.createQueue(INVENTORY_EVENT_QUEUE_NAME);
await boss.createQueue(DIGEST_QUEUE_NAME);
await boss.createQueue(VELOCITY_QUEUE_NAME);
await boss.createQueue(ALERT_BATCH_QUEUE_NAME);
await boss.createQueue(DASHBOARD_SNAPSHOT_QUEUE_NAME);
await boss.createQueue(FORECAST_COLLECTIONS_QUEUE_NAME);
await boss.createQueue(GEMINI_CACHE_QUEUE_NAME);
await boss.createQueue(CHAT_RETENTION_QUEUE_NAME);
await boss.createQueue(PROMOTIONS_CRON_QUEUE_NAME);
await boss.createQueue(PROMOTIONS_AUTOMATION_QUEUE_NAME);
console.log("[Worker] pg-boss started. Listening on queues:", QUEUE_NAME, INVENTORY_EVENT_QUEUE_NAME, DIGEST_QUEUE_NAME, VELOCITY_QUEUE_NAME, ALERT_BATCH_QUEUE_NAME, DASHBOARD_SNAPSHOT_QUEUE_NAME, FORECAST_COLLECTIONS_QUEUE_NAME, GEMINI_CACHE_QUEUE_NAME, CHAT_RETENTION_QUEUE_NAME, PROMOTIONS_CRON_QUEUE_NAME, PROMOTIONS_AUTOMATION_QUEUE_NAME);

// ── Job handler ───────────────────────────────────────────────────────────────
// pg-boss v12 WorkHandler always receives Job<T>[] — an array.
// batchSize defaults to 1 so each call normally has exactly one job.
await boss.work<InventoryBufferJobData>(
  QUEUE_NAME,
  { localConcurrency: 5 }, // up to 5 handlers run in parallel on this node
  async (jobs: Job<InventoryBufferJobData>[]) => {
    for (const job of jobs) {
      await processJob(job);
    }
  },
);

// ── Inventory event handler ───────────────────────────────────────────────────
// The webhook now only verifies, guards on inventory_item_map and enqueues here;
// resolving the variant, classifying it, writing inventory_tracking and routing
// into the debounce buffer all happen in this process. Because the job is
// durable, a restart mid-flight retries the event rather than losing it — the
// old fire-and-forget promise after the webhook's 200 had no such guarantee.
await boss.work<InventoryEventJobData>(
  INVENTORY_EVENT_QUEUE_NAME,
  { localConcurrency: 5 },
  async (jobs: Job<InventoryEventJobData>[]) => {
    for (const job of jobs) {
      console.log(`[Worker] Processing inventory event ${job.id} — ${job.data.shop} item ${job.data.inventoryItemId}`);
      await processInventoryEvent(job.data);
    }
  },
);

async function processJob(job: Job<InventoryBufferJobData>): Promise<void> {
  const { eventKey } = job.data;
  console.log(`[Worker] Processing job ${job.id} — key: ${eventKey}`);

  // ── 1. Fetch the buffer row ───────────────────────────────────────────────
  const buffer = await prisma.inventoryBuffer.findUnique({ where: { eventKey } });

  if (!buffer) {
    console.log(`[Worker] Buffer row not found for ${eventKey} — already processed.`);
    return;
  }

  // ── 2. Fire the notification BEFORE deleting the buffer row ──────────────
  // If the send throws (e.g. SMTP down), pg-boss marks the job failed and
  // retries it. Because we haven't deleted the row yet, the retry will find
  // it and re-attempt the send.  Deleting first (the old order) meant a send
  // failure permanently lost the alert.
  const payload = buffer.payload as unknown as BufferPayload;
  console.log(`[Worker] Quiet window elapsed — firing ${payload.alertType} for ${eventKey}.`);

  if (payload.alertType === "out_of_stock") {
    await sendOutOfStockAlert(payload.storeCtx, payload.productCtx, payload.settingsCtx, payload.productCtx.variantTitle);
  } else {
    await sendLowStockAlert(
      payload.storeCtx,
      payload.productCtx,
      payload.newQty,
      payload.threshold,
      payload.settingsCtx,
      payload.productCtx.variantTitle,
    );
  }

  // ── 3. Claim the row using the exact updatedAt we read ───────────────────
  // If a new webhook arrived during the send and bumped updatedAt with a
  // fresher payload, this deleteMany matches 0 rows — leaving the new row
  // intact for its own scheduled job. No double-delete, no lost follow-up alert.
  const { count } = await prisma.inventoryBuffer.deleteMany({
    where: { eventKey, updatedAt: buffer.updatedAt },
  });

  if (count === 0) {
    console.log(`[Worker] Buffer ${eventKey} was superseded during send — leaving new row for next job.`);
  } else {
    console.log(`[Worker] Alert sent and buffer cleared for ${eventKey}.`);
  }
}

// ── Digest cron ──────────────────────────────────────────────────────────────
// Fires every hour, on the hour. Each shop picks its own send time via
// digestHour/digestTimezone (default 8am UTC) — the handler checks, per shop,
// whether it's currently their configured hour in *that* zone before
// sending, instead of every shop getting the digest at a single fixed UTC
// hour regardless of where they are.
// DIGEST_QUEUE_NAME retired in favor of the once-daily Critical Inventory Report (ALERT_BATCH_QUEUE_NAME).
await boss.work<Record<string, never>>(DIGEST_QUEUE_NAME, async () => {
  // No-op handler for any legacy queued jobs
});

// ── Velocity cron ─────────────────────────────────────────────────────────────
// Fires once per week at 5am UTC on Sunday, before the digest so it reflects
// freshly-refreshed stockOutDays. Pro/Enterprise only — recalculating avg
// daily sales requires an Orders API query per shop, so Basic shops (the
// large majority of installs) are skipped entirely rather than adding load
// for a plan that isn't gated on this data anyway.
await boss.schedule(VELOCITY_QUEUE_NAME, "0 5 * * 0", {});
console.log("[Worker] Velocity cron scheduled — fires weekly at 05:00 UTC on Sunday (Pro/Enterprise only)");

await boss.work<Record<string, never>>(VELOCITY_QUEUE_NAME, async () => {
  await processVelocityRefresh();
});

// ── Alert batch cron ───────────────────────────────────────────────────────────
// Fires every hour, on the hour — same pattern as the digest cron above.
// Each shop picks its own flush hour via alertBatchHour/digestTimezone
// (default 11pm UTC) instead of every shop flushing at one shared UTC
// instant. Only ever touches Email and Slack: in-app history, WhatsApp,
// Klaviyo, Asana, and Flow already fired instantly regardless of this
// setting (see sendLowStockAlert et al.).
await boss.schedule(ALERT_BATCH_QUEUE_NAME, "0 * * * *", {});
console.log("[Worker] Alert batch cron scheduled — fires hourly, flushes at each shop's configured local hour");

await boss.work<Record<string, never>>(ALERT_BATCH_QUEUE_NAME, async () => {
  await processAlertBatches();
});

// ── Dashboard snapshot cron ────────────────────────────────────────────────────
// Fires once daily at a fixed off-peak UTC hour — this is background
// bookkeeping (feeds the dashboard's week-over-week trend arrows), not
// merchant-facing-timing-sensitive like the digest/alert-batch crons above,
// so it doesn't need per-shop-timezone awareness. Scheduled ahead of the
// 5am velocity cron so the two don't contend for the same shops' rows.
await boss.schedule(DASHBOARD_SNAPSHOT_QUEUE_NAME, "0 3 * * *", {});
console.log("[Worker] Dashboard snapshot cron scheduled — fires daily at 03:00 UTC");

await boss.work<Record<string, never>>(DASHBOARD_SNAPSHOT_QUEUE_NAME, async () => {
  await processDashboardSnapshot();
});

// ── Forecast collection membership cron ────────────────────────────────────────
// Only does work for shops that actually have collection-scoped forecast
// rules; everyone else is a no-op costing one indexed query. Membership has
// to be materialized because rule evaluation happens in
// previewPurchaseOrders, which runs on every dashboard render with no admin
// context — and because Shopify emits no reliable per-product event when an
// automated collection's membership changes.
await boss.schedule(FORECAST_COLLECTIONS_QUEUE_NAME, "30 4 * * *", {});
console.log("[Worker] Forecast collection cron scheduled — fires daily at 04:30 UTC");

await boss.work<Record<string, never>>(FORECAST_COLLECTIONS_QUEUE_NAME, async () => {
  await processForecastCollections();
});

// ── Gemini context cache refresh ─────────────────────────────────────────
// The support knowledge base is uploaded to Gemini once and referenced by
// cache id on every chat turn, instead of resending the whole document. The
// cache carries a TTL, so this renews it daily and rebuilds it early if the
// knowledge text itself changed (detected by hash). A no-op when
// GEMINI_API_KEY isn't set. Runs before the 03:00 snapshot so a fresh cache
// is in place well ahead of the working day.
await boss.schedule(GEMINI_CACHE_QUEUE_NAME, "0 2 * * *", {});
console.log("[Worker] Gemini cache refresh scheduled — fires daily at 02:00 UTC");

await boss.work<Record<string, never>>(GEMINI_CACHE_QUEUE_NAME, async () => {
  try {
    const { created, reason } = await refreshCacheIfNeeded();
    console.log(`[GeminiCache] ${created ? "refreshed" : "no change"} — ${reason}`);
  } catch (err) {
    // Never fatal: chat falls back to inline knowledge if there's no cache.
    console.error("[GeminiCache] refresh failed:", err instanceof Error ? err.message : err);
  }
});

// ── Support chat retention ───────────────────────────────────────────────
// Retires conversations that are past the age limit or beyond the newest
// 500, measured from each conversation's last message rather than when it
// opened — see chat-retention.ts. Messages go with them via cascade. Runs at
// 03:30 UTC, off the hour so it doesn't contend with the other daily jobs.
await boss.schedule(CHAT_RETENTION_QUEUE_NAME, "30 3 * * *", {});
console.log("[Worker] Chat retention scheduled — fires daily at 03:30 UTC");

await boss.work<Record<string, never>>(CHAT_RETENTION_QUEUE_NAME, async () => {
  try {
    const plan = await purgeExpiredConversations();
    console.log(
      `[ChatRetention] purged ${plan.purgeIds.length} conversation(s) ` +
      `(${plan.expiredCount} past age limit, ${plan.overflowCount} over the cap), ${plan.keptCount} kept`,
    );
  } catch (err) {
    // Housekeeping must never take the worker down with it.
    console.error("[ChatRetention] purge failed:", err instanceof Error ? err.message : err);
  }
});

// ── Promotional trial monitor & reminder cron ────────────────────────────
// Runs hourly to:
// 1. Send 24-hour expiration reminder emails to subscribed merchants.
// 2. Revoke Shopify webhooks for expired, unpaid promotional trials.
await boss.schedule(PROMOTIONS_CRON_QUEUE_NAME, "0 * * * *", {});
console.log("[Worker] Promotions trial & reminder cron scheduled — fires hourly");

await boss.work<Record<string, never>>(PROMOTIONS_CRON_QUEUE_NAME, async () => {
  try {
    const reminderResult = await checkAndSendPromoExpiryReminders();
    const webhookResult = await checkAndRevokeExpiredPromoWebhooks();
    const tokenExpiryResult = await checkAndSendTokenExpiryReminders();
    if (
      reminderResult.sent > 0 ||
      webhookResult.revoked > 0 ||
      tokenExpiryResult.warning7dSent > 0 ||
      tokenExpiryResult.warning1dSent > 0
    ) {
      console.log(
        `[Promotions & Maintenance] Processed: ${reminderResult.sent} promo reminder(s), ${webhookResult.revoked} webhook(s) revoked, ${tokenExpiryResult.warning7dSent} token 7d warnings, ${tokenExpiryResult.warning1dSent} token 24h warnings`,
      );
    }
  } catch (err) {
    console.error("[Promotions & Maintenance] Worker task failed:", err instanceof Error ? err.message : err);
  }
});

// ── Promotional Marketing Automation (10-minute abandoned install offer) ──
// Runs every 5 minutes to detect stores installed >= 10m ago with no plan/promo claimed
await boss.schedule(PROMOTIONS_AUTOMATION_QUEUE_NAME, "*/5 * * * *", {});
console.log("[Worker] Promotions marketing automation scheduled — fires every 5 minutes");

await boss.work<Record<string, never>>(PROMOTIONS_AUTOMATION_QUEUE_NAME, async () => {
  try {
    const res = await checkAndSendAbandonedInstallPromoOffers();
    if (res.sent > 0) {
      console.log(`[Promotions:MarketingAutomation] Sent ${res.sent} abandoned install promo offer email(s)`);
    }
  } catch (err) {
    console.error("[Promotions:MarketingAutomation] Task failed:", err instanceof Error ? err.message : err);
  }
});

// Refreshes materialized collection membership for collection-scoped
// forecast rules. Scoped to shops that actually have at least one such rule,
// so the overwhelming majority of installs cost one indexed query and no
// Shopify calls at all.
async function processForecastCollections(): Promise<void> {
  console.log(`[ForecastCollections] Running daily refresh — ${new Date().toUTCString()}`);

  const shopsWithRules = await prisma.forecastRule.findMany({
    where: { enabled: true, scopeType: "collection" },
    select: { shop: true },
    distinct: ["shop"],
  });
  console.log(`[ForecastCollections] ${shopsWithRules.length} shop(s) with collection rules`);

  for (const { shop } of shopsWithRules) {
    try {
      const { admin } = await unauthenticated.admin(shop);
      const { collections, members } = await refreshForecastCollectionMembers(shop, admin);
      console.log(`[ForecastCollections] ${shop}: ${collections} collection(s), ${members} member(s)`);
    } catch (err) {
      console.error(`[ForecastCollections] Failed for ${shop}:`, err instanceof Error ? err.message : err);
    }
  }
}

async function processVelocityRefresh(): Promise<void> {
  const now = new Date();
  console.log(`[Velocity] Running weekly refresh — ${now.toUTCString()}`);

  const shops = await prisma.session.findMany({
    where: { isOnline: false, plan: { in: ["pro", "enterprise"] } },
    select: { shop: true },
  });

  console.log(`[Velocity] ${shops.length} Pro/Enterprise shop(s) eligible`);

  for (const { shop } of shops) {
    try {
      const { admin } = await unauthenticated.admin(shop);
      const { updatedProducts } = await refreshShopVelocity(shop, admin);
      await syncState.done(shop, updatedProducts);
      console.log(`[Velocity] ${shop}: refreshed ${updatedProducts} product(s)`);
    } catch (err) {
      console.error(`[Velocity] Failed for ${shop}:`, err instanceof Error ? err.message : err);
    }
  }
}

// Writes one DashboardSnapshot row per shop for today's UTC date — an
// upsert, not a create, so a worker restart mid-run (or a manual re-run)
// updates the existing row in place instead of failing on the
// [shop, date] unique constraint.
async function processDashboardSnapshot(): Promise<void> {
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  console.log(`[DashboardSnapshot] Running daily snapshot — ${today.toUTCString()}`);

  const shops = await prisma.session.findMany({ where: { isOnline: false }, select: { shop: true } });
  console.log(`[DashboardSnapshot] ${shops.length} shop(s) eligible`);

  for (const { shop } of shops) {
    try {
      const statusCounts = await rollupStatusCounts(shop);
      const inStock = statusCounts.get("in_stock") ?? 0;
      const lowStock = statusCounts.get("low_stock") ?? 0;
      const outOfStock = statusCounts.get("out_of_stock") ?? 0;
      await prisma.dashboardSnapshot.upsert({
        where: { shop_date: { shop, date: today } },
        update: { totalProducts: inStock + lowStock + outOfStock, inStock, lowStock, outOfStock },
        create: { shop, date: today, totalProducts: inStock + lowStock + outOfStock, inStock, lowStock, outOfStock },
      });
    } catch (err) {
      console.error(`[DashboardSnapshot] Failed for ${shop}:`, err instanceof Error ? err.message : err);
    }
  }
}

async function processDigests(): Promise<void> {
  const now = new Date();

  console.log(`[Digest] Running check — ${now.toUTCString()}`);

  const shops = await prisma.storeSettings.findMany({
    where: {
      digestEnabled: true,
      emailNotifications: true,
      notificationEmail: { not: null },
    },
    include: { session: { select: { plan: true } } },
  });

  console.log(`[Digest] ${shops.length} shop(s) eligible`);

  for (const settings of shops) {
    const shop = settings.shop;
    const plan = settings.session?.plan ?? "basic";
    const isDaily = plan === "pro" && settings.digestFrequency === "daily";

    if (!shouldSendDigestNow(settings, isDaily, now)) continue;

    // Skip if already sent in the last 20 hours (prevents double-fire on restart)
    if (settings.lastDigestSentAt) {
      const hoursSince = (now.getTime() - settings.lastDigestSentAt.getTime()) / 3_600_000;
      if (hoursSince < 20) {
        console.log(`[Digest] Skipping ${shop} — sent ${hoursSince.toFixed(1)}h ago`);
        continue;
      }
    }

    // One representative row per at-risk product (its worst variant) — a
    // product with several bad variants shouldn't appear multiple times.
    const atRisk = await atRiskRepresentativeRows(shop, 20, true);

    if (atRisk.length === 0) {
      console.log(`[Digest] ${shop} — nothing at risk, skipping`);
      continue;
    }

    const recipients = settings.notificationEmail!.split(",").map((e) => e.trim()).filter(Boolean);
    const frequency = isDaily ? "Daily" : "Weekly";

    // Product links point at the Shopify admin rather than this app: the
    // merchant reading the email wants to edit stock, and an app deep link
    // would bounce them through OAuth first.
    const productLink = (productId: bigint) => `https://${shop}/admin/products/${productId}`;
    const withLinks = (p: (typeof atRisk)[number]) => ({ ...p, productUrl: productLink(p.productId) });

    await sendDigestEmail(shop, recipients, {
      shop,
      frequency,
      storeName: await getCachedShopName(shop).catch(() => null) ?? shop.replace(".myshopify.com", ""),
      // The table is capped at 20 rows, so this is the real store-wide count
      // rather than the number of rows printed below it.
      totalNeedingAction: await prisma.inventoryTracking.count({
        where: { shop, inventoryStatus: { in: ["out_of_stock", "low_stock"] } },
      }),
      defaultReorderPoint: settings.lowStockThreshold,
      dashboardUrl: `https://${shop}/admin/apps`,
      outOfStock: atRisk.filter((p) => p.inventoryStatus === "out_of_stock").map(withLinks),
      lowStock: atRisk.filter((p) => p.inventoryStatus === "low_stock").map(withLinks),
    }, {
      logoUrl: settings.brandLogoUrl,
      color: settings.brandColor,
      senderName: settings.brandSenderName,
    });

    await prisma.storeSettings.update({
      where: { shop },
      data: { lastDigestSentAt: now },
    });

    console.log(`[Digest] ${frequency} digest → [${recipients.join(", ")}] for ${shop} — ${atRisk.length} products`);
  }
}

// Sources from AlertHistory (written unconditionally by logAlert whenever
// Email or Slack is configured at all — see sendLowStockAlert's comment)
// rather than a separate accumulation table: every deferred/instant event
// already has a row there, so this just picks up what hasn't been delivered
// yet. sentToEmail is the recipient address (or null if never sent);
// sentToSlack is a plain boolean — both null/false is exactly "logged but
// still owed a delivery."
async function processAlertBatches(): Promise<void> {
  const now = new Date();
  console.log(`[AlertBatch] Running check — ${now.toUTCString()}`);

  const shops = await prisma.storeSettings.findMany({
    where: {
      alertDeliveryMode: "daily",
      OR: [
        { emailNotifications: true },
        { slackNotifications: true, slackWebhookUrl: { not: null } },
      ],
    },
  });

  console.log(`[AlertBatch] ${shops.length} shop(s) on daily delivery`);

  for (const settings of shops) {
    const shop = settings.shop;

    if (!shouldSendAlertBatchNow(settings, now)) continue;

    // Skip if already flushed in the last 20 hours (restart-safety guard,
    // same pattern as processDigests above).
    if (settings.lastAlertBatchSentAt) {
      const hoursSince = (now.getTime() - settings.lastAlertBatchSentAt.getTime()) / 3_600_000;
      if (hoursSince < 20) {
        console.log(`[AlertBatch] Skipping ${shop} — sent ${hoursSince.toFixed(1)}h ago`);
        continue;
      }
    }

    const events = await prisma.alertHistory.findMany({
      where: {
        shop,
        sentAt: { gt: settings.lastAlertBatchSentAt ?? new Date(0) },
        sentToEmail: null,
        sentToSlack: false,
      },
      orderBy: { sentAt: "asc" },
    });

    // Re-checked here (flush time), not when each event originally fired —
    // an unmute between the event and tonight's flush is honored.
    const mutedTypes = new Set<AlertType>([
      ...(settings.lowStockMuted ? (["low_stock"] as const) : []),
      ...(settings.outOfStockMuted ? (["out_of_stock"] as const) : []),
      ...(settings.restockMuted ? (["restock"] as const) : []),
    ]);
    const eligible = events.filter((e) => e.alertType && !mutedTypes.has(e.alertType));

    if (eligible.length === 0) {
      console.log(`[AlertBatch] ${shop} — nothing to report, skipping`);
      continue;
    }

    // AlertHistory stores no SKU or image, so the rows are enriched from the
    // tracking table in one query keyed by variant. Previously the batch
    // email simply showed "—" for SKU while the instant alerts showed it.
    const variantIds = [...new Set(eligible.map((e) => e.variantId).filter((v): v is bigint => v != null))];
    const tracked = variantIds.length
      ? await prisma.inventoryTracking.findMany({
          where: { shop, variantId: { in: variantIds } },
          select: { variantId: true, productId: true, sku: true, imageUrl: true },
        })
      : [];
    const byVariant = new Map(tracked.map((t) => [t.variantId.toString(), t]));

    const toEvent = (e: (typeof eligible)[number]): AlertBatchEvent => {
      const t = e.variantId ? byVariant.get(e.variantId.toString()) : undefined;
      return {
        productTitle: e.productTitle,
        variantTitle: e.variantTitle,
        sku: t?.sku ?? null,
        quantityAtAlert: e.quantityAtAlert,
        thresholdTriggered: e.thresholdTriggered,
        imageUrl: t?.imageUrl ?? null,
        productUrl: t ? `https://${shop}/admin/products/${t.productId}` : null,
      };
    };

    const { criticalItems } = await getTopCriticalReportItems(shop, 10);
    const appHandle = process.env.SHOPIFY_API_KEY || "stockly";
    const cleanShop = shop.replace(".myshopify.com", "");
    const criticalUrl = `https://admin.shopify.com/store/${cleanShop}/apps/${appHandle}/app/products?filter=critical`;

    const data: AlertBatchEmailData = {
      shop,
      storeName: await getCachedShopName(shop).catch(() => null) ?? shop.replace(".myshopify.com", ""),
      dashboardUrl: `https://${shop}/admin/apps`,
      criticalUrl,
      criticalItems,
      outOfStock: eligible.filter((e) => e.alertType === "out_of_stock").map(toEvent),
      lowStock: eligible.filter((e) => e.alertType === "low_stock").map(toEvent),
      restock: eligible.filter((e) => e.alertType === "restock").map(toEvent),
    };

    if (settings.emailNotifications && settings.notificationEmail) {
      const recipients = settings.notificationEmail.split(",").map((e) => e.trim()).filter(Boolean);
      await sendAlertBatchEmail(shop, recipients, data, {
        logoUrl: settings.brandLogoUrl,
        color: settings.brandColor,
        senderName: settings.brandSenderName,
      });
    }

    if (settings.slackNotifications && settings.slackWebhookUrl) {
      await sendAlertBatchSlack(settings.slackWebhookUrl, data, shop.replace(".myshopify.com", ""));
    }

    await prisma.storeSettings.update({
      where: { shop },
      data: { lastAlertBatchSentAt: now },
    });

    console.log(`[AlertBatch] Sent for ${shop} — ${eligible.length} event(s)`);
  }
}

// ── Stale buffer cleanup ──────────────────────────────────────────────────────
// If a job exhausts all retries (send permanently fails), the buffer row is
// never deleted by the handler. Clean up rows older than 30 minutes to prevent
// orphaned accumulation. 30 min >> max retry window (60 + 120 + 240 = 7 min).
const bufferCleanupInterval = setInterval(async () => {
  try {
    const cutoff = new Date(Date.now() - 30 * 60 * 1000);
    const { count } = await prisma.inventoryBuffer.deleteMany({
      where: { updatedAt: { lt: cutoff } },
    });
    if (count > 0) {
      console.log(`[Worker] Cleaned up ${count} stale buffer row(s) older than 30 minutes`);
    }
  } catch (err) {
    console.error("[Worker] Buffer cleanup failed:", (err as Error).message);
  }
}, 15 * 60 * 1000); // every 15 minutes

// ── Supabase heartbeat ────────────────────────────────────────────────────────
// Supabase free tier pauses after inactivity; a periodic query keeps it alive.
const heartbeatInterval = setInterval(async () => {
  try {
    await prisma.$executeRaw`SELECT 1`;
    console.log("[Worker] Heartbeat OK");
  } catch (err) {
    console.error("[Worker] Heartbeat failed:", (err as Error).message);
  }
}, 5 * 60 * 1000); // every 5 minutes

// ── Graceful shutdown ─────────────────────────────────────────────────────────
async function shutdown() {
  console.log("[Worker] Shutting down...");
  clearInterval(bufferCleanupInterval);
  clearInterval(heartbeatInterval);
  await boss.stop({ graceful: true });
  await prisma.$disconnect();
  process.exit(0);
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
