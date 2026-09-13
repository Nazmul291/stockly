import { Resend } from 'resend';
import { IncomingWebhook } from '@slack/webhook';
import prisma from '../db.server';
import {
  getLowStockEmailTemplate,
  getOutOfStockEmailTemplate,
  getRestockEmailTemplate,
  getDigestEmailTemplate,
  getAlertBatchEmailTemplate,
  getBackInStockCustomerTemplate,
  getPurchaseOrderEmailTemplate,
  type PurchaseOrderEmailData,
  htmlToPlainText,
  type DigestEmailData,
  type AlertBatchEmailData,
  type AlertBatchEvent,
  type BrandConfig,
} from './email-templates';
import { unauthenticated } from '../shopify.server';
import { fireFlowTrigger } from './flow-trigger.server';
import { sendKlaviyoEvent } from './klaviyo.server';
import { sendWhatsAppTemplate } from './whatsapp.server';
import { publishEvent } from './broadcast.server';
import { getValidAsanaAccessToken, createAsanaTask, createAsanaSubtask, AsanaApiError } from './asana.server';
import { realVariantTitle } from './variant-display';
import { renderTemplatePreview, type PreviewTemplate } from "./email-preview.server";
import { purchaseOrderConfirmUrl, confirmationDeadline, DEFAULT_CONFIRM_DAYS } from "./po-confirm.server";
import { generatePurchaseOrderPdf } from "./purchase-order-pdf.server";

// Resend HTTP API — sends over port 443 (HTTPS), immune to VPS firewall
// blocks on SMTP ports 465/587. RESEND_API_KEY set in Coolify env vars.
const resend = new Resend(process.env.RESEND_API_KEY);
const FROM_ADDRESS = process.env.EMAIL_FROM || 'stockly@nazmulcodes.org';

// Thin wrapper that maps nodemailer-style options to Resend's API so every
// call site reads identically to the old transporter.sendMail() calls.
async function sendMail(opts: {
  from?: { name: string; address: string } | string;
  to: string | string[];
  replyTo?: string;
  bcc?: string;
  subject: string;
  html: string;
  text?: string;
  attachments?: Array<{
    filename: string;
    content: Buffer | string;
  }>;
}): Promise<void> {
  const fromStr =
    typeof opts.from === 'string'
      ? opts.from
      : opts.from
        ? `${opts.from.name} <${opts.from.address}>`
        : `Stockly <${FROM_ADDRESS}>`;
  const { error } = await resend.emails.send({
    from: fromStr,
    to: Array.isArray(opts.to) ? opts.to : [opts.to],
    replyTo: opts.replyTo,
    bcc: opts.bcc ? [opts.bcc] : undefined,
    subject: opts.subject,
    html: opts.html,
    text: opts.text,
    attachments: opts.attachments,
  });
  if (error) throw new Error(error.message);
}

interface StoreContext {
  shop: string;
  plan: string | null;
  email: string | null;
}

interface SettingsContext {
  emailNotifications: boolean;
  slackNotifications: boolean;
  notificationEmail: string | null;
  slackWebhookUrl: string | null;
  brandLogoUrl?: string | null;
  brandColor?: string | null;
  brandSenderName?: string | null;
  whatsappNotifications?: boolean;
  whatsappPhone?: string | null;
  whatsappPhoneVerified?: boolean;
  klaviyoEnabled?: boolean;
  klaviyoApiKey?: string | null;
  asanaEnabled?: boolean;
  asanaAccessToken?: string | null;
  asanaWorkspaceGid?: string | null;
  // Email + Slack cadence/mute for low_stock/out_of_stock/restock only — every
  // other channel above (WhatsApp/Klaviyo/Asana) plus the Flow trigger and
  // AlertHistory logging are unaffected by these two fields.
  alertDeliveryMode?: string;
  lowStockMuted?: boolean;
  outOfStockMuted?: boolean;
  restockMuted?: boolean;
}

const ASANA_EVENT_LABELS: Record<'low_stock' | 'out_of_stock' | 'restock', string> = {
  low_stock: 'Low Stock',
  out_of_stock: 'Out of Stock',
  restock: 'Restock',
};

// Sentinel stored in currentTaskGid while a parent task is being created in
// Asana, so concurrent events for the same shop/eventType can tell "no
// parent yet" apart from "someone's already creating one" (see
// claimAsanaParentTask below). Never a real Asana gid (those are numeric).
const ASANA_PENDING_TASK_GID = '__pending__';
const ASANA_PENDING_STALE_MS = 15_000;

// Atomically claims the right to create today's (or the lifetime) parent
// task for a shop/eventType, so a burst of near-simultaneous events (e.g.
// several products going low-stock in the same sync) can't each read
// currentTaskGid as null and each create their own parent task. The
// conditional updateMany acts as a compare-and-swap: only one concurrent
// caller's WHERE clause can match, since the winner's write immediately
// makes every other caller's WHERE clause stop matching.
async function claimAsanaParentTask(
  shop: string,
  eventType: 'low_stock' | 'out_of_stock' | 'restock',
  mode: 'daily' | 'lifetime',
  today: string,
): Promise<boolean> {
  const staleCutoff = new Date(Date.now() - ASANA_PENDING_STALE_MS);
  const result = await prisma.asanaEventMapping.updateMany({
    where: {
      shop,
      eventType,
      OR: [
        { currentTaskGid: null },
        ...(mode === 'daily' ? [{ currentTaskDate: { not: today } }] : []),
        // Recover if a previous claimant crashed before finishing creation.
        { currentTaskGid: ASANA_PENDING_TASK_GID, updatedAt: { lt: staleCutoff } },
      ],
    },
    data: { currentTaskGid: ASANA_PENDING_TASK_GID, currentTaskDate: mode === 'daily' ? today : null },
  });
  return result.count === 1;
}

// Resolves the shared parent task's gid for "daily"/"lifetime" modes,
// creating it in Asana exactly once even under concurrent callers.
async function getOrCreateAsanaParentTask(
  shop: string,
  eventType: 'low_stock' | 'out_of_stock' | 'restock',
  mode: 'daily' | 'lifetime',
  projectGid: string,
  sectionGid: string | null,
  accessToken: string,
  workspaceGid: string,
): Promise<string> {
  const today = new Date().toISOString().slice(0, 10); // UTC "YYYY-MM-DD"
  const parentName = mode === 'daily'
    ? `${ASANA_EVENT_LABELS[eventType]} - ${new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })}`
    : ASANA_EVENT_LABELS[eventType];

  for (let round = 0; round < 3; round++) {
    const won = await claimAsanaParentTask(shop, eventType, mode, today);
    if (won) {
      try {
        const gid = await createAsanaTask(accessToken, workspaceGid, projectGid, sectionGid, parentName, '');
        await prisma.asanaEventMapping.update({ where: { shop_eventType: { shop, eventType } }, data: { currentTaskGid: gid } });
        return gid;
      } catch (err) {
        // Creation failed — release the claim so the next event can retry
        // instead of being stuck on the pending sentinel forever.
        await prisma.asanaEventMapping.updateMany({
          where: { shop, eventType, currentTaskGid: ASANA_PENDING_TASK_GID },
          data: { currentTaskGid: null, currentTaskDate: null },
        });
        throw err;
      }
    }

    // Someone else is creating it (or already has) — poll briefly for the gid.
    for (let attempt = 0; attempt < 15; attempt++) {
      const row = await prisma.asanaEventMapping.findUnique({ where: { shop_eventType: { shop, eventType } } });
      if (row?.currentTaskGid && row.currentTaskGid !== ASANA_PENDING_TASK_GID) {
        if (mode !== 'daily' || row.currentTaskDate === today) return row.currentTaskGid;
        break; // stale daily task from a previous day — fall through to reclaim
      }
      await new Promise((r) => setTimeout(r, 300));
    }
  }

  throw new Error(`[Asana] Timed out waiting for parent task (shop=${shop}, eventType=${eventType})`);
}

// Looked up directly (matches the existing direct-Prisma convention already
// used in this file — see logAlert's $transaction and
// sendBackInStockNotifications' subscriber lookup below) rather than being
// threaded through SettingsContext, since mappings are per-event, not a flat
// setting. Never throws — a missing/failed mapping just means no task, same
// contract as every other channel here.
//
// taskMode controls how the event lands in Asana:
//  - "multi_task" (default): a standalone task per event, same as always.
//  - "daily": one task per calendar day (UTC) named "<Label> - <date>", with
//    each event appended as a subtask.
//  - "lifetime": one task ever, named "<Label>" (no date), reused forever
//    with each event appended as a subtask.
async function createAsanaTaskForEvent(
  shop: string,
  eventType: 'low_stock' | 'out_of_stock' | 'restock',
  workspaceGid: string,
  name: string,
  notes: string,
): Promise<void> {
  const mapping = await prisma.asanaEventMapping.findUnique({ where: { shop_eventType: { shop, eventType } } });
  if (!mapping) return;

  const accessToken = await getValidAsanaAccessToken(shop);
  if (!accessToken) return;

  if (mapping.taskMode !== 'daily' && mapping.taskMode !== 'lifetime') {
    await createAsanaTask(accessToken, workspaceGid, mapping.projectGid, mapping.sectionGid, name, notes);
    return;
  }
  const mode = mapping.taskMode;

  let parentTaskGid = await getOrCreateAsanaParentTask(shop, eventType, mode, mapping.projectGid, mapping.sectionGid, accessToken, workspaceGid);

  try {
    await createAsanaSubtask(accessToken, parentTaskGid, name, notes);
  } catch (err) {
    // The merchant may have deleted/archived the parent task in Asana out
    // from under us — reset the mapping and recreate it once rather than
    // silently failing every event until someone notices.
    if (!(err instanceof AsanaApiError) || err.status !== 404) throw err;
    await prisma.asanaEventMapping.updateMany({
      where: { shop, eventType, currentTaskGid: parentTaskGid },
      data: { currentTaskGid: null, currentTaskDate: null },
    });
    parentTaskGid = await getOrCreateAsanaParentTask(shop, eventType, mode, mapping.projectGid, mapping.sectionGid, accessToken, workspaceGid);
    await createAsanaSubtask(accessToken, parentTaskGid, name, notes);
  }
}

// Stock alerts are proactive/business-initiated, so WhatsApp requires sending
// through a pre-approved Message Template rather than free text (free text
// only works within 24h of the recipient messaging first). "stock_alert" is
// created once, manually, on Stockly's own shared WhatsApp Business
// number — see app/lib/whatsapp.server.ts. Its single BODY component takes 3
// params: title line, detail line, url — same three pieces of content every
// call site below already builds.
function sendWhatsAppMessage(to: string, titleLine: string, detailLine: string, url: string): Promise<void> {
  return sendWhatsAppTemplate(to, "stock_alert", [titleLine, detailLine, url]);
}

// Deep-links to the specific variant's admin page when known, matching
// email-templates.ts's productAdminUrl, so Slack/WhatsApp links land on the
// exact variant instead of the product's default one.
function adminProductUrl(shop: string, productId: string, variantId?: string): string {
  const base = `https://${shop}/admin/products/${productId}`;
  return variantId ? `${base}/variants/${variantId}` : base;
}

function fromAddress(settings: SettingsContext): { name: string; address: string } {
  return {
    name: settings.brandSenderName || 'Stockly',
    address: FROM_ADDRESS,
  };
}

function toBrand(settings: SettingsContext): BrandConfig {
  return {
    logoUrl: settings.brandLogoUrl,
    color: settings.brandColor,
    senderName: settings.brandSenderName,
  };
}

async function logAlert(
  shop: string,
  productId: string,
  variantId: string,
  productTitle: string,
  variantTitle: string | null | undefined,
  alertType: 'low_stock' | 'out_of_stock' | 'restock',
  quantityAtAlert: number | null,
  thresholdTriggered: number | null,
  sentToEmail: string | null,
  sentToSlack: boolean,
) {
  const now = new Date();
  try {
    await prisma.$transaction([
      prisma.alertHistory.create({
        data: {
          shop,
          productId: BigInt(productId),
          variantId: BigInt(variantId),
          productTitle,
          variantTitle,
          alertType,
          quantityAtAlert,
          thresholdTriggered,
          sentToEmail,
          sentToSlack,
        },
      }),
      // Scoped to this one variant — a product-wide updateMany here would
      // stamp every sibling variant row and defeat the per-variant 24h
      // cooldown check in webhooks.inventory.tsx.
      prisma.inventoryTracking.updateMany({
        where: { shop, variantId: BigInt(variantId) },
        data: { lastAlertSentAt: now, lastAlertType: alertType },
      }),
    ]);
    publishEvent(shop, ['alerts', 'dashboard', 'analytics', 'product-detail']).catch(() => {});
  } catch (err) {
    console.error('[Notifications] Failed to log alert:', err);
  }
}

export async function sendLowStockAlert(
  store: StoreContext,
  product: { id: string; title: string; sku?: string | null; imageUrl?: string | null; variantId?: string },
  currentQuantity: number,
  threshold: number,
  settings: SettingsContext,
  variantTitle?: string | null,
) {
  const productId = product.id.includes('/') ? product.id.split('/').pop()! : product.id;
  const storeName = store.shop.replace('.myshopify.com', '');
  const template = getLowStockEmailTemplate({
    storeName,
    shopDomain: store.shop,
    productTitle: product.title,
    productId,
    variantId: product.variantId,
    sku: product.sku,
    currentQuantity,
    threshold,
    variantTitle,
    imageUrl: product.imageUrl,
  }, toBrand(settings));

  let sentToEmail: string | null = null;
  let sentToSlack = false;

  // Email/Slack cadence + mute — every other channel below is unaffected.
  const emailConfigured = settings.emailNotifications;
  const slackConfigured = !!(settings.slackNotifications && settings.slackWebhookUrl);
  const sendEmailSlackNow = settings.alertDeliveryMode !== "daily" && !settings.lowStockMuted;

  // Per-event instant email alerts are retired in favor of the once-daily Critical Inventory Report.
  // Events are queued into AlertHistory and delivered in the morning briefing to prevent inbox spam.
  // Instant alerts continue on Slack, in-app history, WhatsApp, and Shopify Flow.

  if (slackConfigured && sendEmailSlackNow) {
    try {
      const webhook = new IncomingWebhook(settings.slackWebhookUrl!);
      await webhook.send({
        text: `⚠️ Low Stock: ${product.title} (${currentQuantity} remaining) — ${store.shop}`,
        blocks: [
          { type: 'header', text: { type: 'plain_text', text: '⚠️ Low Stock Alert' } },
          {
            type: 'section',
            fields: [
              { type: 'mrkdwn', text: `*Product:*\n${product.title}` },
              { type: 'mrkdwn', text: `*Current Stock:*\n${currentQuantity} units` },
              { type: 'mrkdwn', text: `*Threshold:*\n${threshold} units` },
              { type: 'mrkdwn', text: `*Store:*\n${storeName}` },
            ],
          },
          {
            type: 'actions',
            elements: [{ type: 'button', text: { type: 'plain_text', text: 'View in Shopify' }, url: adminProductUrl(store.shop, productId, product.variantId) }],
          },
        ],
      });
      sentToSlack = true;
    } catch (err) {
      console.error('[Notifications] Low stock Slack failed:', err);
    }
  }

  if (settings.whatsappNotifications && settings.whatsappPhoneVerified && settings.whatsappPhone) {
    try {
      const variantSuffix = variantTitle ? ` (${variantTitle})` : '';
      await sendWhatsAppMessage(
        settings.whatsappPhone,
        '⚠️ Low Stock Alert',
        `${product.title}${variantSuffix} has only ${currentQuantity} units left (threshold: ${threshold}).`,
        adminProductUrl(store.shop, productId, product.variantId),
      );
      console.log(`[Notifications] Low stock WhatsApp sent for ${product.title}`);
    } catch (err) {
      console.error('[Notifications] Low stock WhatsApp failed:', err);
    }
  }

  if (settings.asanaEnabled && settings.asanaAccessToken && settings.asanaWorkspaceGid) {
    try {
      const variantSuffix = variantTitle ? ` (${variantTitle})` : '';
      await createAsanaTaskForEvent(
        store.shop,
        'low_stock',
        settings.asanaWorkspaceGid,
        `Low Stock: ${product.title}${variantSuffix}`,
        `Only ${currentQuantity} units left (threshold: ${threshold}).\n\n${adminProductUrl(store.shop, productId, product.variantId)}`,
      );
    } catch (err) {
      console.error('[Notifications] Low stock Asana task failed:', err);
    }
  }

  // Flow is its own independent notification channel — fire it regardless of
  // whether email/Slack are configured or succeeded.
  await fireFlowTrigger(store.shop, 'low-stock', {
    product_id: Number(productId),
    'Product title': product.title,
    'SKU': product.sku ?? '',
    'Current quantity': currentQuantity,
    'Threshold': threshold,
  });

  if (settings.klaviyoEnabled && settings.klaviyoApiKey && store.email) {
    await sendKlaviyoEvent(settings.klaviyoApiKey, 'Low Stock Alert', { email: store.email }, {
      product_id: productId,
      product_title: product.title,
      sku: product.sku ?? '',
      current_quantity: currentQuantity,
      threshold,
    });
  }

  // Deliberately gated on "is email/Slack configured at all", not on
  // sentToEmail/sentToSlack — the in-app AlertHistory record (and the
  // dashboard's Recent Alerts) must appear exactly as it did before the
  // daily-batch/mute settings existed, regardless of whether this particular
  // event's Email/Slack send was deferred or muted.
  if (emailConfigured || slackConfigured) {
    await logAlert(store.shop, productId, product.variantId ?? productId, product.title, variantTitle, 'low_stock', currentQuantity, threshold, sentToEmail, sentToSlack);
  }
}

export async function sendOutOfStockAlert(
  store: StoreContext,
  product: { id: string; title: string; sku?: string | null; imageUrl?: string | null; variantId?: string },
  settings: SettingsContext,
  variantTitle?: string | null,
) {
  const productId = product.id.includes('/') ? product.id.split('/').pop()! : product.id;
  const storeName = store.shop.replace('.myshopify.com', '');
  const template = getOutOfStockEmailTemplate({
    storeName,
    shopDomain: store.shop,
    productTitle: product.title,
    productId,
    variantId: product.variantId,
    sku: product.sku,
    variantTitle,
    imageUrl: product.imageUrl,
  }, toBrand(settings));

  let sentToEmail: string | null = null;
  let sentToSlack = false;

  const emailConfigured = settings.emailNotifications;
  const slackConfigured = !!(settings.slackNotifications && settings.slackWebhookUrl);
  const sendEmailSlackNow = settings.alertDeliveryMode !== "daily" && !settings.outOfStockMuted;

  // Per-event instant email alerts are retired in favor of the once-daily Critical Inventory Report.
  // Events are queued into AlertHistory and delivered in the morning briefing to prevent inbox spam.
  // Instant alerts continue on Slack, in-app history, WhatsApp, and Shopify Flow.

  if (slackConfigured && sendEmailSlackNow) {
    try {
      const webhook = new IncomingWebhook(settings.slackWebhookUrl!);
      await webhook.send({
        text: `❌ Out of Stock: ${product.title} — ${store.shop}`,
        blocks: [
          { type: 'header', text: { type: 'plain_text', text: '❌ Out of Stock Alert' } },
          {
            type: 'section',
            fields: [
              { type: 'mrkdwn', text: `*Product:*\n${product.title}` },
              { type: 'mrkdwn', text: `*Status:*\n⚠️ Sold Out` },
              { type: 'mrkdwn', text: `*Store:*\n${storeName}` },
            ],
          },
          {
            type: 'actions',
            elements: [{ type: 'button', text: { type: 'plain_text', text: 'View in Shopify' }, url: adminProductUrl(store.shop, productId, product.variantId) }],
          },
        ],
      });
      sentToSlack = true;
    } catch (err) {
      console.error('[Notifications] Out of stock Slack failed:', err);
    }
  }

  if (settings.whatsappNotifications && settings.whatsappPhoneVerified && settings.whatsappPhone) {
    try {
      const variantSuffix = variantTitle ? ` (${variantTitle})` : '';
      await sendWhatsAppMessage(
        settings.whatsappPhone,
        '❌ Out of Stock',
        `${product.title}${variantSuffix} is now sold out.`,
        adminProductUrl(store.shop, productId, product.variantId),
      );
    } catch (err) {
      console.error('[Notifications] Out of stock WhatsApp failed:', err);
    }
  }

  if (settings.asanaEnabled && settings.asanaAccessToken && settings.asanaWorkspaceGid) {
    try {
      const variantSuffix = variantTitle ? ` (${variantTitle})` : '';
      await createAsanaTaskForEvent(
        store.shop,
        'out_of_stock',
        settings.asanaWorkspaceGid,
        `Out of Stock: ${product.title}${variantSuffix}`,
        `This product is now sold out.\n\n${adminProductUrl(store.shop, productId, product.variantId)}`,
      );
    } catch (err) {
      console.error('[Notifications] Out of stock Asana task failed:', err);
    }
  }

  await fireFlowTrigger(store.shop, 'out-of-stock', {
    product_id: Number(productId),
    'Product title': product.title,
    'SKU': product.sku ?? '',
  });

  if (settings.klaviyoEnabled && settings.klaviyoApiKey && store.email) {
    await sendKlaviyoEvent(settings.klaviyoApiKey, 'Out of Stock Alert', { email: store.email }, {
      product_id: productId,
      product_title: product.title,
      sku: product.sku ?? '',
    });
  }

  // See sendLowStockAlert's identical comment — gated on channel configuration,
  // not on whether this event's send was deferred/muted, so in-app history
  // behavior is unchanged.
  if (emailConfigured || slackConfigured) {
    await logAlert(store.shop, productId, product.variantId ?? productId, product.title, variantTitle, 'out_of_stock', 0, null, sentToEmail, sentToSlack);
  }
}

export async function sendTestNotification(
  store: StoreContext,
  settings: SettingsContext,
): Promise<{
  email?: { sent: boolean; to?: string; error?: string };
  slack?: { sent: boolean; error?: string };
  whatsapp?: { sent: boolean; error?: string };
  klaviyo?: { sent: boolean; error?: string };
}> {
  const result: {
    email?: { sent: boolean; to?: string; error?: string };
    slack?: { sent: boolean; error?: string };
    whatsapp?: { sent: boolean; error?: string };
    klaviyo?: { sent: boolean; error?: string };
  } = {};
  const storeName = store.shop.replace('.myshopify.com', '');

  if (settings.emailNotifications) {
    const rawEmail = settings.notificationEmail || store.email;
    if (rawEmail) {
      const recipients = rawEmail.split(',').map((e) => e.trim()).filter(Boolean);
      const succeeded: string[] = [];
      const failed: string[] = [];
      for (const recipient of recipients) {
        try {
          await sendMail({
            from: fromAddress(settings),
            to: recipient,
            subject: `[Test] Stockly is connected — ${storeName}`,
            html: `
              <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;max-width:560px;margin:0 auto;padding:32px 24px;background:#fff;">
                <div style="background:linear-gradient(135deg,#667eea,#764ba2);padding:24px;border-radius:8px 8px 0 0;text-align:center;color:#fff;font-size:20px;font-weight:700;">
                  Stockly — Test Notification
                </div>
                <div style="padding:28px 24px;border:1px solid #e5e7eb;border-top:0;border-radius:0 0 8px 8px;">
                  <p style="margin:0 0 12px;font-size:15px;color:#111827;">Your email notifications are working correctly.</p>
                  <p style="margin:0;font-size:14px;color:#6b7280;">
                    Real alerts will be sent to <strong>${recipient}</strong> when inventory thresholds are triggered for <strong>${storeName}</strong>.
                  </p>
                </div>
              </div>`,
          });
          succeeded.push(recipient);
        } catch (err) {
          failed.push(recipient);
        }
      }
      if (succeeded.length > 0) {
        result.email = { sent: true, to: succeeded.join(', ') };
      } else {
        result.email = { sent: false, error: `Failed to send to: ${failed.join(', ')}` };
      }
    } else {
      result.email = { sent: false, error: 'No recipient email configured. Add a notification email in Settings.' };
    }
  }

  if (settings.slackNotifications && settings.slackWebhookUrl) {
    try {
      const webhook = new IncomingWebhook(settings.slackWebhookUrl);
      await webhook.send({
        text: `[Test] Stockly is connected — ${storeName}`,
        blocks: [
          { type: 'header', text: { type: 'plain_text', text: 'Stockly — Test Notification' } },
          {
            type: 'section',
            text: {
              type: 'mrkdwn',
              text: `Your Slack notifications are working correctly.\nReal alerts for *${storeName}* will appear in this channel when inventory thresholds are triggered.`,
            },
          },
        ],
      });
      result.slack = { sent: true };
    } catch (err) {
      result.slack = { sent: false, error: err instanceof Error ? err.message : 'Unknown error' };
    }
  }

  if (settings.whatsappNotifications && settings.whatsappPhoneVerified && settings.whatsappPhone) {
    try {
      console.log(`[Notifications] Sending WhatsApp test to ${settings.whatsappPhone}`);
      await sendWhatsAppMessage(
        settings.whatsappPhone,
        '✅ Test Notification',
        `Stockly is connected for ${storeName}. You'll receive WhatsApp alerts when inventory thresholds are triggered.`,
        `https://${store.shop}/admin`,
      );
      console.log(`[Notifications] WhatsApp test sent OK`);
      result.whatsapp = { sent: true };
    } catch (err) {
      console.error(`[Notifications] WhatsApp test failed:`, err);
      result.whatsapp = { sent: false, error: err instanceof Error ? err.message : 'Unknown error' };
    }
  } else {
    console.log(`[Notifications] WhatsApp test skipped — enabled:${settings.whatsappNotifications} phone:${!!settings.whatsappPhone} verified:${!!settings.whatsappPhoneVerified}`);
  }

  if (settings.klaviyoEnabled && settings.klaviyoApiKey) {
    if (store.email) {
      const klaviyoResult = await sendKlaviyoEvent(settings.klaviyoApiKey, 'Test Notification', { email: store.email }, {
        message: `Stockly is connected for ${storeName}.`,
      });
      result.klaviyo = klaviyoResult.ok ? { sent: true } : { sent: false, error: klaviyoResult.error };
    } else {
      result.klaviyo = { sent: false, error: 'No store email on file to attach the Klaviyo profile to.' };
    }
  }

  return result;
}

export async function sendRestockAlert(
  store: StoreContext,
  product: { id: string; title: string; sku?: string | null; imageUrl?: string | null; variantId?: string },
  currentQuantity: number,
  settings: SettingsContext,
  variantTitle?: string | null,
) {
  const productId = product.id.includes('/') ? product.id.split('/').pop()! : product.id;
  const storeName = store.shop.replace('.myshopify.com', '');
  const template = getRestockEmailTemplate({
    storeName,
    shopDomain: store.shop,
    productTitle: product.title,
    productId,
    variantId: product.variantId,
    sku: product.sku,
    currentQuantity,
    variantTitle,
    imageUrl: product.imageUrl,
  }, toBrand(settings));

  let sentToEmail: string | null = null;
  let sentToSlack = false;

  const emailConfigured = settings.emailNotifications;
  const slackConfigured = !!(settings.slackNotifications && settings.slackWebhookUrl);
  const sendEmailSlackNow = settings.alertDeliveryMode !== "daily" && !settings.restockMuted;

  if (emailConfigured && sendEmailSlackNow) {
    const rawEmail = settings.notificationEmail || store.email;
    if (rawEmail) {
      const recipients = rawEmail.split(",").map((e) => e.trim()).filter(Boolean);
      const succeeded: string[] = [];
      for (const recipient of recipients) {
        try {
          await sendMail({
            from: fromAddress(settings),
            to: recipient,
            subject: template.subject,
            html: template.html,
          });
          succeeded.push(recipient);
        } catch (err) {
          console.error(`[Notifications] Restock email failed to ${recipient}:`, err);
        }
      }
      if (succeeded.length > 0) sentToEmail = succeeded.join(", ");
    }
  }

  if (slackConfigured && sendEmailSlackNow) {
    try {
      const webhook = new IncomingWebhook(settings.slackWebhookUrl!);
      await webhook.send({
        text: `🎉 Back in Stock: ${product.title} (${currentQuantity} units) — ${store.shop}`,
        blocks: [
          { type: 'header', text: { type: 'plain_text', text: '🎉 Back in Stock' } },
          {
            type: 'section',
            fields: [
              { type: 'mrkdwn', text: `*Product:*\n${product.title}` },
              { type: 'mrkdwn', text: `*Current Stock:*\n${currentQuantity} units` },
              { type: 'mrkdwn', text: `*Store:*\n${storeName}` },
            ],
          },
          {
            type: 'actions',
            elements: [{ type: 'button', text: { type: 'plain_text', text: 'View in Shopify' }, url: adminProductUrl(store.shop, productId, product.variantId) }],
          },
        ],
      });
      sentToSlack = true;
    } catch (err) {
      console.error('[Notifications] Restock Slack failed:', err);
    }
  }

  if (settings.whatsappNotifications && settings.whatsappPhoneVerified && settings.whatsappPhone) {
    try {
      const variantSuffix = variantTitle ? ` (${variantTitle})` : '';
      await sendWhatsAppMessage(
        settings.whatsappPhone,
        '🎉 Back in Stock',
        `${product.title}${variantSuffix} is back with ${currentQuantity} units.`,
        adminProductUrl(store.shop, productId, product.variantId),
      );
    } catch (err) {
      console.error('[Notifications] Restock WhatsApp failed:', err);
    }
  }

  if (settings.asanaEnabled && settings.asanaAccessToken && settings.asanaWorkspaceGid) {
    try {
      const variantSuffix = variantTitle ? ` (${variantTitle})` : '';
      await createAsanaTaskForEvent(
        store.shop,
        'restock',
        settings.asanaWorkspaceGid,
        `Restock: ${product.title}${variantSuffix}`,
        `Back in stock with ${currentQuantity} units.\n\n${adminProductUrl(store.shop, productId, product.variantId)}`,
      );
    } catch (err) {
      console.error('[Notifications] Restock Asana task failed:', err);
    }
  }

  await fireFlowTrigger(store.shop, 'restock', {
    product_id: Number(productId),
    'Product title': product.title,
    'SKU': product.sku ?? '',
    'Current quantity': currentQuantity,
  });

  if (settings.klaviyoEnabled && settings.klaviyoApiKey && store.email) {
    await sendKlaviyoEvent(settings.klaviyoApiKey, 'Restock Alert', { email: store.email }, {
      product_id: productId,
      product_title: product.title,
      sku: product.sku ?? '',
      current_quantity: currentQuantity,
    });
  }

  // See sendLowStockAlert's identical comment.
  if (emailConfigured || slackConfigured) {
    await logAlert(store.shop, productId, product.variantId ?? productId, product.title, variantTitle, 'restock', currentQuantity, null, sentToEmail, sentToSlack);
  }
}

export async function sendBackInStockNotifications(
  shop: string,
  productId: string,
  productTitle: string,
  shopDomain: string,
  appUrl: string,
  brand: BrandConfig = {},
  productHandle?: string | null,
  klaviyo?: { enabled: boolean; apiKey: string | null },
): Promise<number> {
  const storeName = (brand.senderName) || shopDomain.replace('.myshopify.com', '');
  const productUrl = productHandle
    ? `https://${shopDomain}/products/${productHandle}`
    : undefined;
  const subscribers = await prisma.backInStockSubscriber.findMany({
    where: { shop, productId: BigInt(productId), notifiedAt: null },
    select: { id: true, email: true, firstName: true },
  });

  if (subscribers.length === 0) return 0;

  let sent = 0;
  for (const sub of subscribers) {
    const unsubscribeUrl = `${appUrl}/api/back-in-stock/unsubscribe?id=${sub.id}`;
    const { subject, html } = getBackInStockCustomerTemplate({
      storeName,
      shopDomain,
      productTitle,
      productId,
      productUrl,
      unsubscribeUrl,
      firstName: sub.firstName ?? null,
    }, brand);
    try {
      await sendMail({
        // Same "{Store} via Stockly" disclosure as sendPurchaseOrderEmail
        // — this is the one email in this file that reaches an actual shop
        // customer rather than the merchant or a supplier, so it's exactly
        // as exposed to a recipient-side "Unconfirmed Sender" warning when
        // the display name (the merchant's store) doesn't match the sending
        // domain (nazmulcodes.org).
        from: { name: `${storeName} via Stockly`, address: FROM_ADDRESS },
        to: sub.email,
        subject,
        html,
        text: htmlToPlainText(html),
      });
      await prisma.backInStockSubscriber.update({
        where: { id: sub.id },
        data: { notifiedAt: new Date() },
      });
      sent++;

      // Customer-facing Klaviyo sync — separate from the merchant's own
      // "Restock Alert" event above; this one is keyed to the subscriber's
      // profile so the merchant can build a real marketing flow/campaign
      // off actual shopper back-in-stock signups.
      if (klaviyo?.enabled && klaviyo.apiKey) {
        await sendKlaviyoEvent(klaviyo.apiKey, 'Back in Stock', { email: sub.email, first_name: sub.firstName ?? undefined }, {
          product_id: productId,
          product_title: productTitle,
          product_url: productUrl ?? '',
        });
      }
    } catch (err) {
      console.error(`[Notifications] Back-in-stock email failed to ${sub.email}:`, err);
    }
  }

  console.log(`[Notifications] Back-in-stock: notified ${sent}/${subscribers.length} subscribers for ${productTitle} (${shop})`);
  if (sent > 0) publishEvent(shop, ['back-in-stock']).catch(() => {});
  return sent;
}

export async function sendDigestEmail(shop: string, recipients: string[], data: DigestEmailData, brand: BrandConfig = {}): Promise<void> {
  const { subject, html } = getDigestEmailTemplate(data, brand);
  const senderName = brand.senderName || 'Stockly';
  for (const recipient of recipients) {
    try {
      await sendMail({
        from: { name: senderName, address: FROM_ADDRESS },
        to: recipient,
        subject,
        html,
      });
      console.log(`[Notifications] Digest sent to ${recipient} for ${shop}`);
    } catch (err) {
      console.error(`[Notifications] Digest failed to ${recipient} for ${shop}:`, err);
    }
  }
}

// Once-daily batched summary for shops on alertDeliveryMode "daily" — see
// processAlertBatches in workers/inventory-buffer.worker.ts, the orchestrator
// that gathers the day's AlertHistory events and calls this (and/or
// sendAlertBatchSlack below). Mirrors sendDigestEmail's shape exactly; kept
// separate since it's a different feature (see AlertBatchEmailData's comment).
export async function sendAlertBatchEmail(shop: string, recipients: string[], data: AlertBatchEmailData, brand: BrandConfig = {}): Promise<void> {
  const { subject, html } = getAlertBatchEmailTemplate(data, brand);
  const senderName = brand.senderName || 'Stockly';
  for (const recipient of recipients) {
    try {
      await sendMail({
        from: { name: senderName, address: FROM_ADDRESS },
        to: recipient,
        subject,
        html,
      });
      console.log(`[Notifications] Alert batch email sent to ${recipient} for ${shop}`);
    } catch (err) {
      console.error(`[Notifications] Alert batch email failed to ${recipient} for ${shop}:`, err);
    }
  }
}

// Slack counterpart to sendAlertBatchEmail — one message per shop per day,
// grouped by event type, capped at 10 listed products per type (a "…and N
// more" line covers the rest) so a busy day's message stays within Slack's
// practical block-size limits.
export async function sendAlertBatchSlack(webhookUrl: string, data: AlertBatchEmailData, storeName: string): Promise<boolean> {
  const total = data.outOfStock.length + data.lowStock.length + data.restock.length;
  if (total === 0) return false;

  const listSection = (label: string, events: AlertBatchEvent[]): string | null => {
    if (events.length === 0) return null;
    const lines = events.slice(0, 10).map((e) => {
      const suffix = realVariantTitle(e.variantTitle) ? ` — ${realVariantTitle(e.variantTitle)}` : '';
      const qty = e.quantityAtAlert != null ? ` (${e.quantityAtAlert} units)` : '';
      return `• ${e.productTitle ?? 'Unknown'}${suffix}${qty}`;
    });
    if (events.length > 10) lines.push(`…and ${events.length - 10} more`);
    return `*${label} (${events.length}):*\n${lines.join('\n')}`;
  };

  const sections = [
    listSection('❌ Out of Stock', data.outOfStock),
    listSection('⚠️ Low Stock', data.lowStock),
    listSection('🎉 Back in Stock', data.restock),
  ].filter((s): s is string => s !== null);

  try {
    const webhook = new IncomingWebhook(webhookUrl);
    await webhook.send({
      text: `🔔 Daily Alert Summary: ${total} alert${total !== 1 ? 's' : ''} — ${storeName}`,
      blocks: [
        { type: 'header', text: { type: 'plain_text', text: '🔔 Daily Alert Summary' } },
        { type: 'section', text: { type: 'mrkdwn', text: `${total} alert${total !== 1 ? 's' : ''} today for *${storeName}*` } },
        ...sections.map((text) => ({ type: 'section' as const, text: { type: 'mrkdwn' as const, text } })),
      ],
    });
    return true;
  } catch (err) {
    console.error(`[Notifications] Alert batch Slack failed for ${storeName}:`, err);
    return false;
  }
}

// Re-fetches the PO fresh from Prisma rather than taking already-assembled
// data, since this runs detached from the request that triggered it (see
// app.purchase-orders.$id.tsx's "send_to_supplier" intent) — the request
// context that could have assembled the data may be long gone by the time
// this resolves.
// Real Shopify shop name/email, for the "sent as the merchant's own business"
// framing below — best-effort only. A supplier-facing PO email should never
// look like it's from a third-party app the supplier has no relationship
// with, so this always prefers the merchant's actual business identity over
// the generic "Stockly" fallback the other (merchant-facing) email types
// in this file use. Falls back to the shop domain if the API call fails or
// the store hasn't set a shop name/email (e.g. a fresh dev store).
type ShopIdentity = {
  name: string | null;
  email: string | null;
  url: string | null;
  address: {
    address1: string | null; address2: string | null; city: string | null;
    province: string | null; zip: string | null; country: string | null; phone: string | null;
  } | null;
};

async function getShopIdentity(shop: string): Promise<ShopIdentity> {
  const empty: ShopIdentity = { name: null, email: null, url: null, address: null };
  try {
    const { admin } = await unauthenticated.admin(shop);
    // billingAddress is the merchant's own business address — the "From
    // (Buyer)" block on the purchase order. Requested alongside identity so
    // a PO send stays a single Shopify round trip.
    const res = await admin.graphql(`#graphql
      query ShopIdentity {
        shop {
          name email url
          billingAddress { address1 address2 city provinceCode zip country phone }
        }
      }
    `);
    const json = await res.json() as {
      data?: { shop?: {
        name: string | null; email: string | null; url: string | null;
        billingAddress?: {
          address1: string | null; address2: string | null; city: string | null;
          provinceCode: string | null; zip: string | null; country: string | null; phone: string | null;
        } | null;
      } };
    };
    const sh = json.data?.shop;
    if (!sh) return empty;
    const a = sh.billingAddress;
    return {
      name: sh.name ?? null,
      email: sh.email ?? null,
      url: sh.url ?? null,
      address: a
        ? { address1: a.address1, address2: a.address2, city: a.city,
            province: a.provinceCode, zip: a.zip, country: a.country, phone: a.phone }
        : null,
    };
  } catch (err) {
    console.error(`[Notifications] Failed to fetch shop identity for ${shop}:`, err);
    return empty;
  }
}

// Sends a fully-populated preview of one of the document emails to the
// merchant's own notification address.
//
// Subject is prefixed [Preview] and the PO carries no real number, so a copy
// forwarded by mistake can't be taken for a live order.
export async function sendTemplatePreviewEmail(
  shop: string,
  template: PreviewTemplate,
  recipientsRaw?: string | null,
): Promise<{ success: boolean; to?: string[]; error?: string }> {
  const settings = await prisma.storeSettings.findUnique({ where: { shop } });
  const raw = recipientsRaw || settings?.notificationEmail;
  if (!raw) return { success: false, error: 'No notification email set — add one and save first.' };

  const recipients = raw.split(',').map((e) => e.trim()).filter(Boolean);
  if (recipients.length === 0) return { success: false, error: 'No valid recipient address.' };

  const brand = settings ? toBrand(settings) : {};
  try {
    const { subject, html } = await renderTemplatePreview(shop, template, brand);
    await sendMail({
      from: settings ? fromAddress(settings) : { name: 'Stockly', address: FROM_ADDRESS },
      to: recipients.join(', '),
      subject: `[Preview] ${subject}`,
      html,
      text: htmlToPlainText(html),
    });
    console.log(`[Notifications] ${template} preview sent to ${recipients.join(', ')} for ${shop}`);
    return { success: true, to: recipients };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to send preview.';
    console.error(`[Notifications] ${template} preview failed for ${shop}:`, err);
    return { success: false, error: message };
  }
}

// Emails the supplier the one-time code that completes a confirmation.
//
// Sent to the address on the supplier record, never to anything supplied by
// whoever opened the link — that is the entire security property.
export async function sendSupplierConfirmCodeEmail(
  shop: string,
  to: string,
  poNumber: number,
  code: string,
  expiresAt: Date,
): Promise<boolean> {
  const settings = await prisma.storeSettings.findUnique({ where: { shop } });
  const storeName = settings?.brandSenderName || shop.replace('.myshopify.com', '');
  const cleanStoreName = storeName.replace(/[<>&"]/g, '');
  const minutes = Math.max(1, Math.round((expiresAt.getTime() - Date.now()) / (60 * 1000)));

  try {
    await sendMail({
      from: settings ? fromAddress(settings) : { name: 'Stockly', address: FROM_ADDRESS },
      to,
      subject: `Confirmation code for Purchase Order PO-${poNumber}`,
      html: `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1.0">
<title>PO Confirmation Code</title>
</head>
<body style="margin:0;padding:0;background-color:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f8fafc;padding:32px 16px;">
  <tr>
    <td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:500px;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e2e8f0;box-shadow:0 4px 12px rgba(0,0,0,0.05);">
        <tr>
          <td style="padding:28px 32px;background:#4f46e5;color:#ffffff;">
            <div style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:0.08em;opacity:0.85;margin-bottom:6px;">Purchase Order Verification</div>
            <div style="font-size:22px;font-weight:800;letter-spacing:-0.02em;">Confirm PO-${poNumber}</div>
          </td>
        </tr>
        <tr>
          <td style="padding:28px 32px 20px;">
            <p style="margin:0 0 16px;font-size:14.5px;color:#1e293b;line-height:1.6;">Enter this verification code to confirm purchase order <strong>PO-${poNumber}</strong> from <strong>${cleanStoreName}</strong>:</p>
            <div style="font-size:32px;font-weight:800;letter-spacing:0.2em;color:#0f172a;background:#f1f5f9;border:1px dashed #cbd5e1;border-radius:8px;padding:18px;text-align:center;margin:16px 0;">${code}</div>
            <p style="margin:16px 0 0;font-size:13px;color:#64748b;line-height:1.5;">This code expires in <strong>${minutes} minutes</strong>. If you did not request it, you can safely ignore this email.</p>
          </td>
        </tr>
        <tr>
          <td style="padding:20px 32px;background:#f8fafc;border-top:1px solid #e2e8f0;text-align:center;font-size:12px;color:#94a3b8;line-height:1.5;">
            Sent by Stockly on behalf of ${cleanStoreName} &middot; <a href="mailto:info@nazmulcodes.org" style="color:#6366f1;text-decoration:none;">Support</a>
          </td>
        </tr>
      </table>
    </td>
  </tr>
</table>
</body>
</html>`,
      text: `Your confirmation code for PO-${poNumber} from ${cleanStoreName} is ${code}. It expires in ${minutes} minutes.`,
    });
    return true;
  } catch (err) {
    console.error(`[Notifications] Confirm code send failed for PO ${poNumber}:`, err);
    return false;
  }
}

// Maps a stored purchase order onto the email's data contract.
//
// Exported so the "send me a test" path renders through exactly the same
// function as a real send — a preview that goes down its own code path is a
// preview of the wrong thing.
export function buildPurchaseOrderEmailData(
  po: {
    poNumber: number; totalCost: number | null; terms: string | null;
    referenceNumber: string | null; supplierNote: string | null; createdAt: Date;
    expectedDeliveryAt: Date | null; discountAmount: number | null; shippingCost: number | null;
    taxRate: number | null; taxAmount: number | null;
    shipToName: string | null; shipToContactName: string | null; shipToPhone: string | null;
    shipToAddress1: string | null; shipToAddress2: string | null; shipToCity: string | null;
    shipToProvince: string | null; shipToZip: string | null; shipToCountry: string | null;
    supplier: {
      name: string; email: string | null; phone: string | null; contactName: string | null;
      currency: string | null; address1: string | null; address2: string | null; city: string | null;
      province: string | null; zip: string | null; country: string | null;
    } | null;
    lineItems: {
      productTitle: string | null; variantTitle: string | null; sku: string | null;
      quantityOrdered: number; unitCost: number | null; imageUrl: string | null;
      supplierUrl?: string | null;
    }[];
  },
  storeName: string,
  shopIdentity: ShopIdentity,
  confirmUrl?: string | null,
  confirm?: { days: number; deadline: Date } | null,
): PurchaseOrderEmailData {
  const addr = shopIdentity.address;
  return {
    poNumber: po.poNumber,
    storeName,
    totalCost: po.totalCost,
    currency: po.supplier?.currency ?? "USD",
    terms: po.terms,
    referenceNumber: po.referenceNumber,
    supplierNote: po.supplierNote,
    orderDate: po.createdAt,
    expectedDeliveryAt: po.expectedDeliveryAt,
    discountAmount: po.discountAmount,
    shippingCost: po.shippingCost,
    taxRate: po.taxRate,
    taxAmount: po.taxAmount,
    storeWebsite: shopIdentity.url,
    confirmUrl: confirmUrl ?? null,
    confirmDays: confirm?.days ?? null,
    confirmDeadline: confirm?.deadline ?? null,
    buyer: {
      name: storeName,
      email: shopIdentity.email,
      phone: addr?.phone ?? null,
      address1: addr?.address1 ?? null,
      address2: addr?.address2 ?? null,
      city: addr?.city ?? null,
      province: addr?.province ?? null,
      zip: addr?.zip ?? null,
      country: addr?.country ?? null,
    },
    supplier: po.supplier ? {
      name: po.supplier.name,
      contactName: po.supplier.contactName,
      email: po.supplier.email,
      phone: po.supplier.phone,
      address1: po.supplier.address1,
      address2: po.supplier.address2,
      city: po.supplier.city,
      province: po.supplier.province,
      zip: po.supplier.zip,
      country: po.supplier.country,
    } : {
      name: "Platform Order",
      contactName: null,
      email: null,
      phone: null,
      address1: null,
      address2: null,
      city: null,
      province: null,
      zip: null,
      country: null,
    },
    // Only rendered once a destination has actually been chosen — an empty
    // Ship To card is worse than none at all.
    shipTo: po.shipToName || po.shipToAddress1
      ? {
          name: po.shipToName || storeName,
          contactName: po.shipToContactName,
          phone: po.shipToPhone,
          address1: po.shipToAddress1,
          address2: po.shipToAddress2,
          city: po.shipToCity,
          province: po.shipToProvince,
          zip: po.shipToZip,
          country: po.shipToCountry,
        }
      : null,
    lines: po.lineItems.map((li) => ({
      productTitle: li.productTitle,
      variantTitle: li.variantTitle,
      sku: li.sku,
      quantityOrdered: li.quantityOrdered,
      unitCost: li.unitCost,
      imageUrl: li.imageUrl,
      supplierUrl: li.supplierUrl ?? null,
    })),
  };
}

export async function sendPurchaseOrderEmail(shop: string, purchaseOrderId: string): Promise<{ success: boolean; error?: string }> {
  const [po, settings, shopIdentity] = await Promise.all([
    prisma.purchaseOrder.findFirst({
      where: { id: purchaseOrderId, shop },
      include: { supplier: true, lineItems: true },
    }),
    prisma.storeSettings.findUnique({ where: { shop } }),
    getShopIdentity(shop),
  ]);
  if (!po) return { success: false, error: 'Purchase order not found.' };
  if (!po.supplier) {
    return {
      success: false,
      error: 'Platform purchase orders cannot be sent via supplier email. Order directly on the platform and click Mark as Ordered.',
    };
  }
  if (!po.supplier.email) {
    // The PO detail page hides the send button in this case and offers the
    // supplier's website instead, so this is a guard rather than a path a
    // merchant normally reaches.
    return {
      success: false,
      error: po.supplier.website
        ? 'Supplier has no email on file — order from their website instead.'
        : 'Supplier has no email or website on file. Add one to the supplier record.',
    };
  }

  // Merchant-set branding wins if they've configured it; otherwise the real
  // Shopify shop name reads far better to a supplier than the raw
  // ".myshopify.com" domain, which is the last-resort fallback.
  const storeName = settings?.brandSenderName || shopIdentity.name || shop.replace('.myshopify.com', '');
  // So a supplier hitting "Reply" reaches the merchant directly instead of
  // this app's own noreply-style inbox.
  const replyTo = shopIdentity.email || settings?.notificationEmail || undefined;
  // The merchant gets a copy of every PO sent to a supplier, same address
  // their own stock alerts already go to.
  const bcc = settings?.notificationEmail || undefined;

  const brand = settings ? toBrand(settings) : {};
  // The confirmation window is stamped now, at send time, and frozen on the
  // order: the supplier is told a specific date in the email, so a later
  // change to the store setting must not move it under them. Re-sending
  // deliberately issues a fresh window.
  const confirmDays = settings?.supplierConfirmDays ?? DEFAULT_CONFIRM_DAYS;
  const deadline = confirmationDeadline(new Date(), confirmDays);

  const { subject, html } = getPurchaseOrderEmailTemplate(
    // The confirm link turns "reply and tell us" into one click, and is what
    // moves the order to `confirmed` without the merchant chasing anyone.
    buildPurchaseOrderEmailData(
      po,
      storeName,
      shopIdentity,
      purchaseOrderConfirmUrl(po.id, po.supplier.email),
      { days: confirmDays, deadline },
    ),
    brand,
  );

  let attachments: Array<{ filename: string; content: Buffer }> | undefined;
  try {
    const pdfBuffer = await generatePurchaseOrderPdf({
      poNumber: po.poNumber,
      referenceNumber: po.referenceNumber,
      status: po.status,
      orderType: po.orderType ?? "direct",
      platformName: (po as any).platformName ?? null,
      platformUrl: (po as any).platformUrl ?? null,
      platformOrderId: (po as any).platformOrderId ?? null,
      trackingNumber: (po as any).trackingNumber ?? null,
      trackingUrl: (po as any).trackingUrl ?? null,
      carrier: (po as any).carrier ?? null,
      currency: po.currency || po.supplier.currency || "USD",
      createdAt: po.createdAt,
      expectedDeliveryAt: po.expectedDeliveryAt,
      terms: po.terms || po.supplier.paymentTerms,
      supplierNote: po.supplierNote,
      totalCost: po.totalCost ?? 0,
      discountAmount: po.discountAmount,
      shippingCost: po.shippingCost,
      taxAmount: po.taxAmount,
      store: {
        name: storeName,
        email: replyTo,
        address: shopIdentity.address,
        phone: (shopIdentity.address as any)?.phone || null,
        brandSenderName: settings?.brandSenderName,
      },
      supplier: po.supplier,
      shipTo: {
        name: po.shipToName,
        contactName: po.shipToContactName,
        phone: po.shipToPhone,
        address1: po.shipToAddress1,
        address2: po.shipToAddress2,
        city: po.shipToCity,
        province: po.shipToProvince,
        zip: po.shipToZip,
        country: po.shipToCountry,
      },
      lineItems: po.lineItems.map((li) => ({
        productTitle: li.productTitle,
        variantTitle: li.variantTitle,
        sku: li.sku,
        quantityOrdered: li.quantityOrdered,
        unitCost: li.unitCost,
        locationName: li.locationName,
        supplierUrl: li.supplierUrl ?? null,
      })),
    });

    attachments = [
      {
        filename: `PO-${String(po.poNumber).padStart(4, "0")}.pdf`,
        content: pdfBuffer,
      },
    ];
  } catch (pdfErr) {
    console.warn(`[Notifications] Could not generate PDF attachment for PO #${po.poNumber}:`, pdfErr);
  }

  try {
    await sendMail({
      // Self-discloses that this is sent on the merchant's behalf by this
      // app, rather than letting the mismatch between the display name
      // (the merchant's store) and the sending domain (nazmulcodes.org) look
      // undisclosed — Zoho and other providers flag exactly that mismatch as
      // an "Unconfirmed Sender" warning otherwise, even though SPF/DKIM/DMARC
      // all pass for this domain. Same pattern as "Acme Inc via DocuSign".
      from: { name: `${storeName} via Stockly`, address: FROM_ADDRESS },
      to: po.supplier.email,
      replyTo,
      bcc,
      subject,
      html,
      text: htmlToPlainText(html),
      attachments,
    });
    console.log(`[Notifications] PO #${po.poNumber} sent to ${po.supplier.email} for ${shop}${bcc ? ` (bcc: ${bcc})` : ''}`);
    await prisma.purchaseOrder.update({
      where: { id: po.id },
      data: { confirmationExpiresAt: deadline, sentToSupplierAt: new Date() },
    });
    return { success: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to send email.';
    console.error(`[Notifications] PO #${po.poNumber} send failed for ${shop}:`, err);
    return { success: false, error: message };
  }
}

export type DiscrepancyClaimData = {
  purchaseOrderId: string;
  lineItemId?: string;
  productTitle: string;
  variantTitle?: string | null;
  sku?: string | null;
  arrivalQuantity: number;
  quantityDamaged?: number;
  quantityDefective?: number;
  quantityWrongItem?: number;
  quantityMissing?: number;
  rejectionNote?: string | null;
};

export async function sendDiscrepancyClaimEmail(
  shop: string,
  data: DiscrepancyClaimData,
): Promise<{ success: boolean; error?: string }> {
  const [po, settings, shopIdentity] = await Promise.all([
    prisma.purchaseOrder.findFirst({
      where: { id: data.purchaseOrderId, shop },
      include: { supplier: true },
    }),
    prisma.storeSettings.findUnique({ where: { shop } }),
    getShopIdentity(shop),
  ]);

  if (!po) return { success: false, error: "Purchase order not found." };
  if (!po.supplier) {
    return {
      success: false,
      error: "Platform purchase orders cannot be sent via supplier email. Please submit a dispute directly on the platform.",
    };
  }
  if (!po.supplier.email) {
    return {
      success: false,
      error: "Supplier has no email on file. Add one to the supplier record.",
    };
  }

  const storeName = settings?.brandSenderName || shopIdentity.name || shop.replace(".myshopify.com", "");
  const replyTo = shopIdentity.email || settings?.notificationEmail || undefined;
  const bcc = settings?.notificationEmail || undefined;

  const totalIssues =
    (data.quantityDamaged || 0) +
    (data.quantityDefective || 0) +
    (data.quantityWrongItem || 0) +
    (data.quantityMissing || 0);

  const subject = `[Discrepancy / Damage Claim] PO #${po.poNumber} — ${data.productTitle} (${totalIssues} unit${totalIssues !== 1 ? "s" : ""} affected)`;

  const itemDetailsHtml = `
    <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:16px; margin:20px 0;">
      <h3 style="margin:0 0 10px 0; color:#0f172a; font-size:16px;">Product Information</h3>
      <p style="margin:4px 0; font-size:14px; color:#334155;"><strong>Product:</strong> ${data.productTitle}</p>
      ${data.variantTitle && data.variantTitle !== "Default Title" ? `<p style="margin:4px 0; font-size:14px; color:#334155;"><strong>Variant:</strong> ${data.variantTitle}</p>` : ""}
      ${data.sku ? `<p style="margin:4px 0; font-size:14px; color:#334155;"><strong>SKU:</strong> ${data.sku}</p>` : ""}
      <p style="margin:4px 0; font-size:14px; color:#334155;"><strong>Total Arrived:</strong> ${data.arrivalQuantity} units</p>
    </div>

    <div style="background:#fffbeb; border:1px solid #fde68a; border-radius:8px; padding:16px; margin:20px 0;">
      <h3 style="margin:0 0 10px 0; color:#92400e; font-size:16px;">Reported Discrepancies (${totalIssues} units)</h3>
      <table style="width:100%; border-collapse:collapse; font-size:13.5px;">
        ${(data.quantityDamaged || 0) > 0 ? `<tr><td style="padding:4px 0; color:#92400e; font-weight:600;">📦 Damaged / Crushed:</td><td style="padding:4px 0; text-align:right; font-weight:700; color:#92400e;">${data.quantityDamaged} units</td></tr>` : ""}
        ${(data.quantityDefective || 0) > 0 ? `<tr><td style="padding:4px 0; color:#991b1b; font-weight:600;">⚠️ Defective / QC Failed:</td><td style="padding:4px 0; text-align:right; font-weight:700; color:#991b1b;">${data.quantityDefective} units</td></tr>` : ""}
        ${(data.quantityWrongItem || 0) > 0 ? `<tr><td style="padding:4px 0; color:#5b21b6; font-weight:600;">🔀 Wrong Item / SKU Mismatch:</td><td style="padding:4px 0; text-align:right; font-weight:700; color:#5b21b6;">${data.quantityWrongItem} units</td></tr>` : ""}
        ${(data.quantityMissing || 0) > 0 ? `<tr><td style="padding:4px 0; color:#475569; font-weight:600;">❓ Missing / Short-Shipped:</td><td style="padding:4px 0; text-align:right; font-weight:700; color:#475569;">${data.quantityMissing} units</td></tr>` : ""}
      </table>
    </div>

    ${data.rejectionNote ? `
      <div style="background:#f1f5f9; border-left:4px solid #4f46e5; border-radius:4px; padding:14px 16px; margin:20px 0;">
        <h4 style="margin:0 0 6px 0; color:#1e293b; font-size:14px;">Inspection & Claim Notes:</h4>
        <p style="margin:0; font-size:13.5px; color:#334155; line-height:1.6; white-space:pre-wrap;">${data.rejectionNote}</p>
      </div>
    ` : ""}

    <p style="font-size:14px; color:#334155; line-height:1.6; margin-top:20px;">
      Please review these shipment discrepancies and advise on the next steps (credit memo, refund, or replacement shipment for the affected units).
    </p>
  `;

  const html = `
    <!DOCTYPE html>
    <html>
      <head>
        <meta charset="utf-8">
        <style>
          body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #1e293b; background-color: #f8fafc; margin: 0; padding: 20px; }
          .container { max-width: 600px; margin: 0 auto; background: #ffffff; border-radius: 8px; border: 1px solid #e2e8f0; padding: 24px; }
          .header { border-bottom: 2px solid #e2e8f0; padding-bottom: 16px; margin-bottom: 20px; }
          .footer { margin-top: 30px; padding-top: 16px; border-top: 1px solid #e2e8f0; font-size: 12px; color: #64748b; text-align: center; }
        </style>
      </head>
      <body>
        <div class="container">
          <div class="header">
            <h2 style="margin:0; color:#0f172a; font-size:20px;">${storeName}</h2>
            <p style="margin:4px 0 0 0; color:#64748b; font-size:13px;">Receiving Inspection Discrepancy Notice · PO #${po.poNumber}</p>
          </div>
          <p style="font-size:14.5px; color:#334155;">Hello ${po.supplier.name || "Supplier Team"},</p>
          <p style="font-size:14px; color:#334155; line-height:1.6;">
            During the warehouse receiving inspection for <strong>Purchase Order #${po.poNumber}</strong>, issues were identified with the following line item:
          </p>
          ${itemDetailsHtml}
          <div class="footer">
            <p style="margin:0;">Sent on behalf of ${storeName} by Stockly Inventory Management.</p>
          </div>
        </div>
      </body>
    </html>
  `;

  try {
    await sendMail({
      from: { name: `${storeName} via Stockly`, address: FROM_ADDRESS },
      to: po.supplier.email,
      replyTo,
      bcc,
      subject,
      html,
      text: htmlToPlainText(html),
    });
    console.log(`[Notifications] Discrepancy claim for PO #${po.poNumber} sent to ${po.supplier.email} for ${shop}`);
    return { success: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to send claim email.';
    console.error(`[Notifications] Discrepancy claim for PO #${po.poNumber} failed:`, err);
    return { success: false, error: message };
  }
}

export async function sendFullDiscrepancyReportEmail(
  shop: string,
  purchaseOrderId: string,
  options?: { customNote?: string }
): Promise<{ success: boolean; error?: string; recipientEmail?: string }> {
  const [po, settings, shopIdentity] = await Promise.all([
    prisma.purchaseOrder.findFirst({
      where: { id: purchaseOrderId, shop },
      include: { supplier: true, lineItems: true },
    }),
    prisma.storeSettings.findUnique({ where: { shop } }),
    getShopIdentity(shop),
  ]);

  if (!po) return { success: false, error: "Purchase order not found." };
  if (!po.supplier || po.orderType === "platform") {
    return {
      success: false,
      error: "Platform purchase orders cannot be sent via supplier email. Please copy the report and submit directly through the platform.",
    };
  }
  if (!po.supplier.email) {
    return {
      success: false,
      error: "Supplier has no email on file. Please add an email to the supplier record.",
    };
  }

  const discrepantLines = po.lineItems.filter(
    (li) =>
      (li.quantityRejected ?? 0) > 0 ||
      (li.quantityDamaged ?? 0) > 0 ||
      (li.quantityDefective ?? 0) > 0 ||
      (li.quantityWrongItem ?? 0) > 0 ||
      (li.quantityMissing ?? 0) > 0
  );

  if (discrepantLines.length === 0) {
    return { success: false, error: "No discrepancy items recorded on this purchase order." };
  }

  const totalRejectedUnits = discrepantLines.reduce((acc, li) => acc + (li.quantityRejected ?? 0), 0);
  const totalDamaged = discrepantLines.reduce((acc, li) => acc + (li.quantityDamaged ?? 0), 0);
  const totalDefective = discrepantLines.reduce((acc, li) => acc + (li.quantityDefective ?? 0), 0);
  const totalWrongItem = discrepantLines.reduce((acc, li) => acc + (li.quantityWrongItem ?? 0), 0);
  const totalMissing = discrepantLines.reduce((acc, li) => acc + (li.quantityMissing ?? 0), 0);
  const totalLoss = discrepantLines.reduce(
    (acc, li) => acc + (li.quantityRejected ?? 0) * (li.unitCost ?? 0),
    0
  );

  const storeName = settings?.brandSenderName || shopIdentity.name || shop.replace(".myshopify.com", "");
  const replyTo = shopIdentity.email || settings?.notificationEmail || undefined;
  const bcc = settings?.notificationEmail || undefined;

  const currency = po.currency || "USD";
  const currencySymbol =
    currency === "EUR" ? "€" : currency === "GBP" ? "£" : currency === "JPY" || currency === "CNY" ? "¥" : currency === "BDT" ? "৳" : currency === "INR" ? "₹" : "$";

  const claimResolution = (po.claimResolution as any) || {};
  let resolutionSummary = "";
  if (claimResolution.status === "replacement_expected") {
    resolutionSummary = `
      <div style="background:#eff6ff; border:1px solid #bfdbfe; border-radius:6px; padding:12px; margin:16px 0; color:#1e3a8a;">
        <strong>Proposed Resolution:</strong> Replacement delivery of ${claimResolution.replacement?.expectedUnits ?? totalRejectedUnits} units requested.
        ${claimResolution.resolutionNote ? `<br><span style="font-size:12.5px; color:#3b82f6;">Note: ${claimResolution.resolutionNote}</span>` : ""}
      </div>
    `;
  } else if (claimResolution.status === "refund_settled") {
    resolutionSummary = `
      <div style="background:#f0fdf4; border:1px solid #bbf7d0; border-radius:6px; padding:12px; margin:16px 0; color:#166534;">
        <strong>Settlement:</strong> ${claimResolution.refund?.type === "cash_refund" ? "Cash Refund" : "Credit Note"} (${currencySymbol}${(claimResolution.refund?.amount ?? totalLoss).toFixed(2)}).
      </div>
    `;
  }

  const tableRows = discrepantLines
    .map((li) => {
      const issues = [];
      if ((li.quantityDamaged ?? 0) > 0) issues.push(`📦 ${li.quantityDamaged} Damaged`);
      if ((li.quantityDefective ?? 0) > 0) issues.push(`⚠️ ${li.quantityDefective} Defective`);
      if ((li.quantityWrongItem ?? 0) > 0) issues.push(`🔀 ${li.quantityWrongItem} Wrong Item`);
      if ((li.quantityMissing ?? 0) > 0) issues.push(`❓ ${li.quantityMissing} Missing`);

      return `
        <tr style="border-bottom: 1px solid #e2e8f0;">
          <td style="padding: 10px 8px; vertical-align: top;">
            <strong style="color: #0f172a; font-size: 13px;">${li.productTitle ?? "Product"}</strong>
            ${li.variantTitle && li.variantTitle !== "Default Title" ? `<div style="color: #64748b; font-size: 12px;">${li.variantTitle}</div>` : ""}
            ${li.sku ? `<div style="color: #94a3b8; font-size: 11px;">SKU: ${li.sku}</div>` : ""}
          </td>
          <td style="padding: 10px 8px; text-align: center; vertical-align: top; font-size: 13px; color: #334155;">
            ${li.quantityOrdered}
          </td>
          <td style="padding: 10px 8px; text-align: center; vertical-align: top; font-size: 13px; color: #16a34a; font-weight: 600;">
            ${li.quantityReceived}
          </td>
          <td style="padding: 10px 8px; text-align: center; vertical-align: top; font-size: 13px; color: #dc2626; font-weight: 700;">
            ${li.quantityRejected ?? 0}
          </td>
          <td style="padding: 10px 8px; vertical-align: top; font-size: 12px; color: #b45309;">
            <div>${issues.join("<br>")}</div>
            ${li.rejectionNote ? `<div style="margin-top:4px; font-style:italic; color:#64748b;">${li.rejectionNote}</div>` : ""}
          </td>
          <td style="padding: 10px 8px; text-align: right; vertical-align: top; font-size: 13px; color: #334155; font-weight: 600;">
            ${currencySymbol}${((li.quantityRejected ?? 0) * (li.unitCost ?? 0)).toFixed(2)}
          </td>
        </tr>
      `;
    })
    .join("");

  const subject = `[Discrepancy Claim Report] PO #${po.poNumber} — ${totalRejectedUnits} unit${totalRejectedUnits !== 1 ? "s" : ""} discrepancy noted`;

  const html = `
    <!DOCTYPE html>
    <html>
      <head>
        <meta charset="utf-8">
        <style>
          body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #1e293b; background-color: #f8fafc; margin: 0; padding: 20px; }
          .container { max-width: 650px; margin: 0 auto; background: #ffffff; border-radius: 8px; border: 1px solid #e2e8f0; padding: 24px; }
          .header { border-bottom: 2px solid #e2e8f0; padding-bottom: 16px; margin-bottom: 20px; }
          .footer { margin-top: 30px; padding-top: 16px; border-top: 1px solid #e2e8f0; font-size: 12px; color: #64748b; text-align: center; }
        </style>
      </head>
      <body>
        <div class="container">
          <div class="header">
            <h2 style="margin:0; color:#0f172a; font-size:20px;">${storeName}</h2>
            <p style="margin:4px 0 0 0; color:#64748b; font-size:13px;">Receiving Inspection & Discrepancy Claim Report · PO #${po.poNumber}</p>
          </div>

          <p style="font-size:14px; color:#334155;">Hello ${po.supplier.name || "Supplier Team"},</p>
          <p style="font-size:13.5px; color:#334155; line-height:1.6;">
            Please find below the receiving inspection discrepancy report recorded for <strong>Purchase Order #${po.poNumber}</strong> (Inspection Date: ${new Date().toLocaleDateString()}).
          </p>

          ${
            options?.customNote
              ? `
            <div style="background:#f1f5f9; border-left:4px solid #3b82f6; border-radius:4px; padding:12px 14px; margin:16px 0;">
              <strong style="font-size:12.5px; color:#1e293b;">Message from Merchant:</strong>
              <p style="margin:4px 0 0 0; font-size:13px; color:#334155; white-space:pre-wrap;">${options.customNote}</p>
            </div>
          `
              : ""
          }

          <table style="width:100%; border-collapse:collapse; margin:16px 0; background:#f8fafc; border:1px solid #e2e8f0; border-radius:6px;">
            <tr>
              <td style="padding:10px; text-align:center; border-right:1px solid #e2e8f0;">
                <div style="font-size:11px; color:#64748b; font-weight:600; text-transform:uppercase;">Total Rejected</div>
                <div style="font-size:16px; font-weight:800; color:#dc2626;">${totalRejectedUnits} units</div>
              </td>
              <td style="padding:10px; text-align:center; border-right:1px solid #e2e8f0;">
                <div style="font-size:11px; color:#64748b; font-weight:600; text-transform:uppercase;">Damaged / Defective</div>
                <div style="font-size:16px; font-weight:800; color:#b45309;">${totalDamaged + totalDefective} units</div>
              </td>
              <td style="padding:10px; text-align:center; border-right:1px solid #e2e8f0;">
                <div style="font-size:11px; color:#64748b; font-weight:600; text-transform:uppercase;">Wrong / Missing</div>
                <div style="font-size:16px; font-weight:800; color:#475569;">${totalWrongItem + totalMissing} units</div>
              </td>
              <td style="padding:10px; text-align:center;">
                <div style="font-size:11px; color:#64748b; font-weight:600; text-transform:uppercase;">Financial Impact</div>
                <div style="font-size:16px; font-weight:800; color:#0f172a;">${currencySymbol}${totalLoss.toFixed(2)}</div>
              </td>
            </tr>
          </table>

          ${resolutionSummary}

          <table style="width:100%; border-collapse:collapse; margin:20px 0; font-size:12.5px;">
            <thead>
              <tr style="background:#f1f5f9; border-bottom:2px solid #cbd5e1; text-align:left;">
                <th style="padding:8px; color:#475569; font-weight:700;">Item</th>
                <th style="padding:8px; text-align:center; color:#475569; font-weight:700;">Ordered</th>
                <th style="padding:8px; text-align:center; color:#475569; font-weight:700;">Accepted</th>
                <th style="padding:8px; text-align:center; color:#dc2626; font-weight:700;">Rejected</th>
                <th style="padding:8px; color:#475569; font-weight:700;">Discrepancy Details</th>
                <th style="padding:8px; text-align:right; color:#475569; font-weight:700;">Est. Impact</th>
              </tr>
            </thead>
            <tbody>
              ${tableRows}
            </tbody>
          </table>

          <p style="font-size:13.5px; color:#334155; line-height:1.6; margin-top:20px;">
            Please review the above discrepancies and advise on next steps (replacement shipment, credit note, or refund).
          </p>

          <div class="footer">
            <p style="margin:0;">Sent on behalf of ${storeName} by Stockly Inventory Management.</p>
            ${replyTo ? `
              <p style="margin:4px 0 0 0; font-size:11px; color:#94a3b8;">
                Store Contact: <a href="mailto:${replyTo}" style="color:#64748b;">${replyTo}</a>
              </p>
            ` : ""}
          </div>
        </div>
      </body>
    </html>
  `;

  try {
    await sendMail({
      from: { name: `${storeName} via Stockly`, address: FROM_ADDRESS },
      to: po.supplier.email,
      replyTo,
      bcc,
      subject,
      html,
      text: htmlToPlainText(html),
    });
    console.log(`[Notifications] Full discrepancy claim report for PO #${po.poNumber} sent to ${po.supplier.email} for ${shop}`);
    return { success: true, recipientEmail: po.supplier.email };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to send claim report email.";
    console.error(`[Notifications] Full discrepancy claim report for PO #${po.poNumber} failed:`, err);
    return { success: false, error: message };
  }
}


