import nodemailer from "nodemailer";
import prisma from "../db.server";
import { getCachedShopEmail, getCachedShopName, invalidateShopCache } from "../lib/shop-cache.server";
import { deriveShopDisplayName } from "../lib/shop-display";
import { redis } from "../lib/redis.server";
import { unauthenticated } from "../shopify.server";
import { registerPaidWebhooks, revokePaidWebhooks } from "../lib/webhook-manager.server";
import {
  getPromoExpiryReminderEmailTemplate,
  getPromoExpiryWithDigestEmailTemplate,
  getPromoWelcomeEmailTemplate,
  getAbandonedInstallPromoEmailTemplate,
  htmlToPlainText,
} from "../lib/email-templates";
import type { PromotionalStatus, PromotionalLead } from "@prisma/client";

export const DEFAULT_PROMOTIONAL_DURATION_DAYS = 14;

const PROMO_CACHE_TTL_SECONDS = 30;
const memoryCache = new Map<string, { data: unknown; expiresAt: number }>();

function getTransporter() {
  return nodemailer.createTransport({
    host: process.env.EMAIL_HOST,
    port: parseInt(process.env.EMAIL_PORT || "465", 10),
    secure: process.env.EMAIL_SECURE === "true",
    auth: { user: process.env.EMAIL_USER, pass: process.env.EMAIL_PASS },
  });
}

async function readPromoCache<T>(key: string): Promise<T | undefined> {
  if (redis) {
    try {
      const raw = await redis.get(key);
      return raw === null ? undefined : (JSON.parse(raw) as T);
    } catch {
      return undefined;
    }
  }
  const entry = memoryCache.get(key);
  if (entry && Date.now() < entry.expiresAt) return entry.data as T;
  return undefined;
}

async function writePromoCache(key: string, data: unknown, ttlSeconds = PROMO_CACHE_TTL_SECONDS): Promise<void> {
  if (redis) {
    try {
      await redis.set(key, JSON.stringify(data), "EX", ttlSeconds);
    } catch {
      // cache is best-effort
    }
    return;
  }
  memoryCache.set(key, { data, expiresAt: Date.now() + ttlSeconds * 1000 });
}

export function invalidatePromoCache(shop: string): void {
  memoryCache.delete(`promo:${shop}`);
  if (redis) {
    redis.del(`promo:${shop}`).catch(() => {});
  }
}

export type PromotionalStatusInfo = {
  isPromotionalActive: boolean;
  isPromoConsumed: boolean;
  hasAvailablePromo: boolean;
  promotionalEndsAt: Date | null;
  promotionalGrantedAt: Date | null;
  daysRemaining: number;
  status: PromotionalStatus | null;
  storeName: string | null;
  ownerEmail: string | null;
  durationDays: number;
};

/**
 * Returns the current promotional trial status and lead info for a shop.
 */
export async function getPromotionalStatus(shop: string): Promise<PromotionalStatusInfo> {
  const cacheKey = `promo:${shop}`;
  const cached = await readPromoCache<{
    isPromotionalActive: boolean;
    isPromoConsumed: boolean;
    hasAvailablePromo: boolean;
    promotionalEndsAt: string | null;
    promotionalGrantedAt: string | null;
    daysRemaining: number;
    status: PromotionalStatus | null;
    storeName: string | null;
    ownerEmail: string | null;
    durationDays: number;
  }>(cacheKey);

  if (cached) {
    return {
      ...cached,
      promotionalEndsAt: cached.promotionalEndsAt ? new Date(cached.promotionalEndsAt) : null,
      promotionalGrantedAt: cached.promotionalGrantedAt ? new Date(cached.promotionalGrantedAt) : null,
    };
  }

  const [lead, session] = await Promise.all([
    prisma.promotionalLead.findUnique({
      where: { shop },
    }),
    prisma.session.findFirst({
      where: { shop, isOnline: false },
      select: { plan: true },
    }),
  ]);

  const hasPaidPlan = Boolean(session?.plan);
  const now = Date.now();
  const endsAtTime = lead?.promotionalEndsAt ? new Date(lead.promotionalEndsAt).getTime() : 0;
  const isPromotionalActive = Boolean(endsAtTime > now && !hasPaidPlan);
  // A promo is consumed if it was previously activated/granted and is now expired or overridden by paid plan
  const isPromoConsumed = Boolean(lead?.promotionalGrantedAt && (!isPromotionalActive || hasPaidPlan));
  // An available pending promo exists if lead is registered (e.g. by admin or marketing) and not yet claimed
  const hasAvailablePromo = Boolean(lead && lead.promotionalGrantedAt === null && !hasPaidPlan);
  const daysRemaining = (endsAtTime > now && !hasPaidPlan) ? Math.max(1, Math.ceil((endsAtTime - now) / (1000 * 60 * 60 * 24))) : 0;

  const result: PromotionalStatusInfo = {
    isPromotionalActive,
    isPromoConsumed,
    hasAvailablePromo,
    promotionalEndsAt: lead?.promotionalEndsAt ?? null,
    promotionalGrantedAt: lead?.promotionalGrantedAt ?? null,
    daysRemaining,
    status: lead?.status ?? null,
    storeName: lead?.storeName ?? null,
    ownerEmail: lead?.ownerEmail ?? null,
    durationDays: lead?.promotionalDurationDays ?? DEFAULT_PROMOTIONAL_DURATION_DAYS,
  };

  await writePromoCache(cacheKey, {
    ...result,
    promotionalEndsAt: result.promotionalEndsAt ? result.promotionalEndsAt.toISOString() : null,
    promotionalGrantedAt: result.promotionalGrantedAt ? result.promotionalGrantedAt.toISOString() : null,
  });

  return result;
}

/**
 * Dispatches a promotional welcome/invite email to a store owner.
 */
export async function sendPromoWelcomeEmail(data: {
  shop: string;
  storeName?: string | null;
  ownerEmail: string;
  durationDays: number;
  promotionalEndsAt?: Date | null;
  isPendingClaim?: boolean;
}): Promise<{ success: boolean; error?: string }> {
  try {
    if (!data.ownerEmail || !data.ownerEmail.includes("@") || data.ownerEmail.endsWith("@shopify-merchant.com")) {
      return { success: false, error: "Valid store owner email is required to send welcome message." };
    }

    const appHandle = process.env.SHOPIFY_API_KEY || "stock-alert";
    const cleanShop = data.shop.replace(".myshopify.com", "");
    const dashboardUrl = `https://admin.shopify.com/store/${cleanShop}/apps/${appHandle}/app`;

    const storeName = data.storeName || deriveShopDisplayName(data.shop);
    const isPending = data.isPendingClaim ?? (data.promotionalEndsAt == null);
    const expiryDateFormatted = data.promotionalEndsAt
      ? new Date(data.promotionalEndsAt).toLocaleDateString("en-US", {
          weekday: "short",
          month: "short",
          day: "numeric",
          year: "numeric",
        })
      : `${data.durationDays} days upon activation`;

    const template = getPromoWelcomeEmailTemplate({
      storeName,
      shopDomain: data.shop,
      durationDays: data.durationDays,
      expiryDateFormatted,
      dashboardUrl,
      isPendingClaim: isPending,
    });

    const senderEmail = process.env.EMAIL_FROM || process.env.EMAIL_USER || "support@stockly.app";
    const transporter = getTransporter();

    await transporter.sendMail({
      from: `"Stockly" <${senderEmail}>`,
      to: data.ownerEmail,
      subject: template.subject,
      html: template.html,
      text: htmlToPlainText(template.html),
    });

    console.log(`[Promotions] Sent promo ${isPending ? "offer" : "welcome"} email to ${data.ownerEmail} for shop ${data.shop}`);
    return { success: true };
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    console.error(`[Promotions] Failed to send welcome email to ${data.ownerEmail}:`, errorMsg);
    return { success: false, error: errorMsg };
  }
}

/**
 * Dispatches an automated 10-minute abandoned install promotional email.
 */
export async function sendAbandonedInstallPromoEmail(data: {
  shop: string;
  storeName?: string | null;
  ownerEmail: string;
  durationDays: number;
}): Promise<{ success: boolean; error?: string }> {
  try {
    if (!data.ownerEmail || !data.ownerEmail.includes("@") || data.ownerEmail.endsWith("@shopify-merchant.com")) {
      return { success: false, error: "Valid store owner email is required." };
    }

    const appHandle = process.env.SHOPIFY_API_KEY || "stock-alert";
    const cleanShop = data.shop.replace(".myshopify.com", "");
    const dashboardUrl = `https://admin.shopify.com/store/${cleanShop}/apps/${appHandle}/app`;

    const storeName = data.storeName || deriveShopDisplayName(data.shop);
    const template = getAbandonedInstallPromoEmailTemplate({
      storeName,
      shopDomain: data.shop,
      durationDays: data.durationDays,
      expiryDateFormatted: `${data.durationDays} days upon activation`,
      dashboardUrl,
      isPendingClaim: true,
    });

    const senderEmail = process.env.EMAIL_FROM || process.env.EMAIL_USER || "support@stockly.app";
    const transporter = getTransporter();

    await transporter.sendMail({
      from: `"Stockly" <${senderEmail}>`,
      to: data.ownerEmail,
      subject: template.subject,
      html: template.html,
      text: htmlToPlainText(template.html),
    });

    console.log(`[Promotions:MarketingAutomation] Sent 10-min abandoned install promo email to ${data.ownerEmail} for shop ${data.shop}`);
    return { success: true };
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    console.error(`[Promotions:MarketingAutomation] Failed to send abandoned install email to ${data.ownerEmail}:`, errorMsg);
    return { success: false, error: errorMsg };
  }
}

export interface CreateManualPromoInput {
  shop: string;
  storeName?: string;
  ownerEmail?: string;
  durationDays?: number;
  sendEmail?: boolean;
}

/**
 * Manually creates or grants promotional access for a store (Admin action).
 * Puts the lead into a pending-claim state (no session lookup required)
 * and sends an invitation/welcome email to the merchant.
 */
export async function createManualPromotionalLead(
  input: CreateManualPromoInput
): Promise<{
  lead: PromotionalLead;
  emailSent: boolean;
  emailError?: string;
}> {
  // Normalize and clean shop domain
  let rawShop = (input.shop || "").trim().toLowerCase();
  rawShop = rawShop.replace(/^https?:\/\//i, "").replace(/\/+$/, "");
  if (!rawShop.includes(".")) {
    rawShop = `${rawShop}.myshopify.com`;
  }
  const shop = rawShop;

  if (!shop || !shop.includes(".")) {
    throw new Error("A valid store domain (e.g. store.myshopify.com) is required.");
  }

  const duration =
    input.durationDays && input.durationDays > 0
      ? input.durationDays
      : DEFAULT_PROMOTIONAL_DURATION_DAYS;

  let storeName = input.storeName?.trim();
  if (!storeName) {
    storeName = (await getCachedShopName(shop)) || deriveShopDisplayName(shop);
  }

  let ownerEmail = input.ownerEmail?.trim();
  if (!ownerEmail) {
    ownerEmail = (await getCachedShopEmail(shop)) || "";
  }

  // Admin manually creates the offer in a pending-claim state (waitlist / offer sent).
  // The duration timer will only start when the merchant visits the app and claims it.
  const lead = await prisma.promotionalLead.upsert({
    where: { shop },
    update: {
      storeName: storeName || undefined,
      ownerEmail: ownerEmail || undefined,
      status: "SUBSCRIBED",
      promotionalDurationDays: duration,
      promotionalGrantedAt: null,
      promotionalEndsAt: null,
      promoExpiryReminderSentAt: null,
      webhooksRevokedAt: null,
      unsubscribedAt: null,
    },
    create: {
      shop,
      storeName: storeName || deriveShopDisplayName(shop),
      ownerEmail: ownerEmail || `${shop}@shopify-merchant.com`,
      status: "SUBSCRIBED",
      promotionalDurationDays: duration,
      promotionalGrantedAt: null,
      promotionalEndsAt: null,
    },
  });

  invalidatePromoCache(shop);
  await invalidateShopCache(shop);

  let emailSent = false;
  let emailError: string | undefined;

  const shouldSend = input.sendEmail !== false;
  const targetEmail =
    lead.ownerEmail && !lead.ownerEmail.endsWith("@shopify-merchant.com")
      ? lead.ownerEmail
      : "";

  if (shouldSend && targetEmail) {
    const mailResult = await sendPromoWelcomeEmail({
      shop: lead.shop,
      storeName: lead.storeName,
      ownerEmail: targetEmail,
      durationDays: lead.promotionalDurationDays,
      promotionalEndsAt: null,
      isPendingClaim: true,
    });
    emailSent = mailResult.success;
    emailError = mailResult.error;
  }

  return { lead, emailSent, emailError };
}

/**
 * Enrolls or activates promotional full access for a shop.
 * Collects Store Name, Domain, and Store Owner Email into the persistent database.
  * Also registers paid webhooks so live updates work during the promotional trial.
  */
export async function enrollPromotionalAccess(
  shop: string,
  options?: {
    durationDays?: number;
    storeName?: string;
    ownerEmail?: string;
  }
): Promise<PromotionalLead> {
  const duration = options?.durationDays || DEFAULT_PROMOTIONAL_DURATION_DAYS;
  const storeName = options?.storeName || (await getCachedShopName(shop)) || deriveShopDisplayName(shop);
  const ownerEmail = options?.ownerEmail || (await getCachedShopEmail(shop)) || "";

  const now = new Date();
  const endsAt = new Date(now.getTime() + duration * 24 * 60 * 60 * 1000);

  const lead = await prisma.promotionalLead.upsert({
    where: { shop },
    update: {
      storeName: storeName || undefined,
      ownerEmail: ownerEmail || undefined,
      status: "SUBSCRIBED",
      promotionalDurationDays: duration,
      promotionalGrantedAt: now,
      promotionalEndsAt: endsAt,
      promoExpiryReminderSentAt: null,
      webhooksRevokedAt: null,
      unsubscribedAt: null,
    },
    create: {
      shop,
      storeName: storeName || deriveShopDisplayName(shop),
      ownerEmail: ownerEmail || `${shop}@shopify-merchant.com`,
      status: "SUBSCRIBED",
      promotionalDurationDays: duration,
      promotionalGrantedAt: now,
      promotionalEndsAt: endsAt,
    },
  });

  // Register live webhooks for promotional trial
  try {
    const { admin } = await unauthenticated.admin(shop);
    await registerPaidWebhooks(admin, shop);
  } catch (err) {
    console.warn(`[Promotions] Could not register webhooks for ${shop} during promo enrollment:`, err);
  }

  invalidatePromoCache(shop);
  await invalidateShopCache(shop);

  // Note: Automatic promo welcome email is intentionally NOT sent upon claiming
  // inside the app to avoid redundant/spammy onboarding emails.

  return lead;
}

/**
 * Toggles a lead's marketing email subscription status (SUBSCRIBED / UNSUBSCRIBED).
 */
export async function togglePromotionalSubscription(
  shop: string,
  status: PromotionalStatus
): Promise<PromotionalLead> {
  const lead = await prisma.promotionalLead.update({
    where: { shop },
    data: {
      status,
      unsubscribedAt: status === "UNSUBSCRIBED" ? new Date() : null,
    },
  });

  invalidatePromoCache(shop);
  return lead;
}

/**
 * Extends or updates promotional access for a shop (Admin action).
 */
export async function extendPromotionalAccess(
  shop: string,
  extraDaysOrDate: number | Date
): Promise<PromotionalLead> {
  const currentLead = await prisma.promotionalLead.findUnique({ where: { shop } });
  const now = Date.now();

  let targetEndsAt: Date;
  let newDuration = currentLead?.promotionalDurationDays ?? DEFAULT_PROMOTIONAL_DURATION_DAYS;

  if (typeof extraDaysOrDate === "number") {
    const currentEnd = currentLead?.promotionalEndsAt
      ? Math.max(now, new Date(currentLead.promotionalEndsAt).getTime())
      : now;
    targetEndsAt = new Date(currentEnd + extraDaysOrDate * 24 * 60 * 60 * 1000);
    newDuration += extraDaysOrDate;
  } else {
    targetEndsAt = extraDaysOrDate;
  }

  const lead = await prisma.promotionalLead.upsert({
    where: { shop },
    update: {
      promotionalEndsAt: targetEndsAt,
      promotionalGrantedAt: currentLead?.promotionalGrantedAt ?? new Date(),
      promotionalDurationDays: newDuration,
      promoExpiryReminderSentAt: null,
      webhooksRevokedAt: null,
    },
    create: {
      shop,
      storeName: (await getCachedShopName(shop)) || deriveShopDisplayName(shop),
      ownerEmail: (await getCachedShopEmail(shop)) || `${shop}@shopify-merchant.com`,
      status: "SUBSCRIBED",
      promotionalDurationDays: newDuration,
      promotionalGrantedAt: new Date(),
      promotionalEndsAt: targetEndsAt,
    },
  });

  // Re-register webhooks if they were revoked previously
  try {
    const { admin } = await unauthenticated.admin(shop);
    await registerPaidWebhooks(admin, shop);
  } catch (err) {
    console.warn(`[Promotions] Could not re-register webhooks for ${shop}:`, err);
  }

  invalidatePromoCache(shop);
  await invalidateShopCache(shop);

  return lead;
}

/**
 * Sets specific remaining days or expiration date on a promotional lead (Admin testing tool).
 */
export async function setPromotionalRemainingDays(
  shop: string,
  days: number
): Promise<PromotionalLead> {
  const now = new Date();
  const targetEndsAt =
    days <= 0
      ? new Date(now.getTime() - 60 * 1000)
      : new Date(now.getTime() + days * 24 * 60 * 60 * 1000);

  const currentLead = await prisma.promotionalLead.findUnique({ where: { shop } });

  const lead = await prisma.promotionalLead.upsert({
    where: { shop },
    update: {
      promotionalGrantedAt: now,
      promotionalEndsAt: targetEndsAt,
      promotionalDurationDays: Math.max(1, days),
      promoExpiryReminderSentAt: null, // Reset so expiration warnings can be re-tested
      webhooksRevokedAt: days <= 0 ? new Date() : null,
    },
    create: {
      shop,
      storeName: (await getCachedShopName(shop)) || deriveShopDisplayName(shop),
      ownerEmail: (await getCachedShopEmail(shop)) || `${shop}@shopify-merchant.com`,
      status: "SUBSCRIBED",
      promotionalDurationDays: Math.max(1, days),
      promotionalGrantedAt: now,
      promotionalEndsAt: targetEndsAt,
    },
  });

  if (days > 0) {
    try {
      const { admin } = await unauthenticated.admin(shop);
      await registerPaidWebhooks(admin, shop);
    } catch (err) {
      console.warn(`[Promotions] Could not register webhooks for ${shop}:`, err);
    }
  }

  invalidatePromoCache(shop);
  await invalidateShopCache(shop);

  return lead;
}

/**
 * Fetches store stock health summary (counts and sample items) for digest/report emails.
 */
export async function fetchStoreStockHealthSummary(shop: string) {
  const [settings, outOfStockCount, lowStockCount, totalTrackedCount, sampleOut, sampleLow] =
    await Promise.all([
      prisma.storeSettings.findUnique({
        where: { shop },
        select: {
          brandColor: true,
          brandLogoUrl: true,
          brandSenderName: true,
          lowStockThreshold: true,
        },
      }),
      prisma.inventoryTracking.count({
        where: { shop, inventoryStatus: "out_of_stock", monitoringEnabled: true },
      }),
      prisma.inventoryTracking.count({
        where: { shop, inventoryStatus: "low_stock", monitoringEnabled: true },
      }),
      prisma.inventoryTracking.count({
        where: { shop, monitoringEnabled: true },
      }),
      prisma.inventoryTracking.findMany({
        where: { shop, inventoryStatus: "out_of_stock", monitoringEnabled: true },
        take: 5,
        orderBy: { updatedAt: "desc" },
        select: {
          productTitle: true,
          variantTitle: true,
          sku: true,
          currentQuantity: true,
          imageUrl: true,
          productId: true,
          variantId: true,
        },
      }),
      prisma.inventoryTracking.findMany({
        where: { shop, inventoryStatus: "low_stock", monitoringEnabled: true },
        take: 5,
        orderBy: { currentQuantity: "asc" },
        select: {
          productTitle: true,
          variantTitle: true,
          sku: true,
          currentQuantity: true,
          imageUrl: true,
          productId: true,
          variantId: true,
        },
      }),
    ]);

  return {
    settings,
    outOfStockCount,
    lowStockCount,
    totalTrackedCount,
    sampleOut,
    sampleLow,
  };
}

/**
 * Sends a promotional expiry warning email with a live store stock health report digest.
 */
export async function sendPromoExpiryReminderWithDigest(data: {
  shop: string;
  storeName?: string | null;
  ownerEmail: string;
  promotionalEndsAt?: Date | null;
  daysRemaining?: number;
}): Promise<{ success: boolean; error?: string }> {
  try {
    if (!data.ownerEmail || !data.ownerEmail.includes("@") || data.ownerEmail.endsWith("@shopify-merchant.com")) {
      return { success: false, error: "Valid store owner email is required." };
    }

    const appHandle = process.env.SHOPIFY_API_KEY || "stock-alert";
    const cleanShop = data.shop.replace(".myshopify.com", "");
    const billingUrl = `https://admin.shopify.com/store/${cleanShop}/apps/${appHandle}/app/billing`;
    const storeName = data.storeName || (await getCachedShopName(data.shop)) || deriveShopDisplayName(data.shop);

    const expiryDateFormatted = data.promotionalEndsAt
      ? new Date(data.promotionalEndsAt).toLocaleDateString("en-US", {
          weekday: "short",
          month: "short",
          day: "numeric",
          year: "numeric",
        })
      : "soon";

    const daysRemaining =
      data.daysRemaining !== undefined
        ? data.daysRemaining
        : data.promotionalEndsAt
        ? Math.max(1, Math.ceil((new Date(data.promotionalEndsAt).getTime() - Date.now()) / (1000 * 60 * 60 * 24)))
        : 1;

    const health = await fetchStoreStockHealthSummary(data.shop);

    const template = getPromoExpiryWithDigestEmailTemplate(
      {
        storeName,
        shopDomain: data.shop,
        billingUrl,
        expiryDateFormatted,
        daysRemaining,
        totalTrackedCount: health.totalTrackedCount,
        outOfStockCount: health.outOfStockCount,
        lowStockCount: health.lowStockCount,
        outOfStockItems: health.sampleOut.map((i) => ({
          productTitle: i.productTitle,
          variantTitle: i.variantTitle,
          sku: i.sku,
          currentQuantity: i.currentQuantity,
          imageUrl: i.imageUrl,
        })),
        lowStockItems: health.sampleLow.map((i) => ({
          productTitle: i.productTitle,
          variantTitle: i.variantTitle,
          sku: i.sku,
          currentQuantity: i.currentQuantity,
          imageUrl: i.imageUrl,
          threshold: health.settings?.lowStockThreshold ?? 5,
        })),
      },
      {
        color: health.settings?.brandColor ?? undefined,
        logoUrl: health.settings?.brandLogoUrl ?? undefined,
        senderName: health.settings?.brandSenderName ?? undefined,
      }
    );

    const senderEmail = process.env.EMAIL_FROM || process.env.EMAIL_USER || "support@stockly.app";
    const transporter = getTransporter();

    await transporter.sendMail({
      from: `"Stockly" <${senderEmail}>`,
      to: data.ownerEmail,
      subject: template.subject,
      html: template.html,
      text: htmlToPlainText(template.html),
    });

    console.log(`[Promotions] Sent promo expiry + stock digest email to ${data.ownerEmail} for shop ${data.shop}`);
    return { success: true };
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    console.error(`[Promotions] Failed to send promo expiry + digest email to ${data.ownerEmail}:`, errorMsg);
    return { success: false, error: errorMsg };
  }
}

/**
 * Sends a selected test promotional email to a store (Admin action).
 */
export async function sendTestPromotionalEmail(
  shop: string,
  emailType: "abandoned_install" | "promo_welcome" | "expiry_reminder_health",
  overrideEmail?: string
): Promise<{ success: boolean; error?: string; recipient: string }> {
  const lead = await prisma.promotionalLead.findUnique({ where: { shop } });
  const [cachedName, cachedEmail] = await Promise.all([
    getCachedShopName(shop).catch(() => null),
    getCachedShopEmail(shop).catch(() => null),
  ]);

  const targetEmail =
    overrideEmail?.trim() ||
    (lead?.ownerEmail && !lead.ownerEmail.endsWith("@shopify-merchant.com") ? lead.ownerEmail : null) ||
    (cachedEmail && !cachedEmail.endsWith("@shopify-merchant.com") ? cachedEmail : null);

  if (!targetEmail || !targetEmail.includes("@")) {
    return {
      success: false,
      error: `No valid owner email found for ${shop}. Please provide a recipient email.`,
      recipient: "",
    };
  }

  const storeName = lead?.storeName || cachedName || deriveShopDisplayName(shop);

  if (emailType === "abandoned_install") {
    const res = await sendAbandonedInstallPromoEmail({
      shop,
      storeName,
      ownerEmail: targetEmail,
      durationDays: lead?.promotionalDurationDays ?? DEFAULT_PROMOTIONAL_DURATION_DAYS,
    });
    return { ...res, recipient: targetEmail };
  }

  if (emailType === "promo_welcome") {
    const res = await sendPromoWelcomeEmail({
      shop,
      storeName,
      ownerEmail: targetEmail,
      durationDays: lead?.promotionalDurationDays ?? DEFAULT_PROMOTIONAL_DURATION_DAYS,
      promotionalEndsAt: lead?.promotionalEndsAt,
      isPendingClaim: lead?.promotionalGrantedAt === null,
    });
    return { ...res, recipient: targetEmail };
  }

  if (emailType === "expiry_reminder_health") {
    const res = await sendPromoExpiryReminderWithDigest({
      shop,
      storeName,
      ownerEmail: targetEmail,
      promotionalEndsAt: lead?.promotionalEndsAt,
      daysRemaining: lead?.promotionalEndsAt
        ? Math.max(1, Math.ceil((new Date(lead.promotionalEndsAt).getTime() - Date.now()) / 86400000))
        : 1,
    });
    return { ...res, recipient: targetEmail };
  }

  return { success: false, error: `Invalid email type: ${emailType}`, recipient: targetEmail };
}

/**
 * Checks for stores whose promo expires within 48 hours (1 to 2 days) and sends a warning email with live stock digest.
 */
export async function checkAndSendPromoExpiryReminders(): Promise<{ sent: number; errors: string[] }> {
  const now = new Date();
  const in48Hours = new Date(now.getTime() + 48 * 60 * 60 * 1000);

  // Leads expiring in <= 48 hours that haven't received reminder and are still SUBSCRIBED
  const expiringLeads = await prisma.promotionalLead.findMany({
    where: {
      status: "SUBSCRIBED",
      promoExpiryReminderSentAt: null,
      promotionalEndsAt: {
        gt: now,
        lte: in48Hours,
      },
    },
  });

  let sent = 0;
  const errors: string[] = [];

  for (const lead of expiringLeads) {
    try {
      // Check if store already upgraded to a paid plan
      const session = await prisma.session.findFirst({
        where: { shop: lead.shop, isOnline: false },
        select: { plan: true },
      });

      if (session?.plan) {
        // Already paid, stamp reminder as sent so we don't bother them
        await prisma.promotionalLead.update({
          where: { shop: lead.shop },
          data: { promoExpiryReminderSentAt: now },
        });
        continue;
      }

      const recipientEmail =
        lead.ownerEmail && !lead.ownerEmail.endsWith("@shopify-merchant.com")
          ? lead.ownerEmail
          : await getCachedShopEmail(lead.shop);

      if (!recipientEmail || recipientEmail.endsWith("@shopify-merchant.com")) {
        continue;
      }

      const result = await sendPromoExpiryReminderWithDigest({
        shop: lead.shop,
        storeName: lead.storeName,
        ownerEmail: recipientEmail,
        promotionalEndsAt: lead.promotionalEndsAt,
      });

      if (result.success) {
        await prisma.promotionalLead.update({
          where: { shop: lead.shop },
          data: { promoExpiryReminderSentAt: now },
        });
        sent++;
      } else if (result.error) {
        errors.push(`[${lead.shop}] ${result.error}`);
      }
    } catch (err) {
      const msg = `Failed to send reminder for ${lead.shop}: ${err instanceof Error ? err.message : String(err)}`;
      console.error(`[Promotions:Worker] ${msg}`);
      errors.push(msg);
    }
  }

  return { sent, errors };
}

/**
 * Checks for expired promotional access with NO paid subscription and revokes webhooks.
 */
export async function checkAndRevokeExpiredPromoWebhooks(): Promise<{ revoked: number; errors: string[] }> {
  const now = new Date();

  const expiredLeads = await prisma.promotionalLead.findMany({
    where: {
      promotionalEndsAt: { lte: now },
      webhooksRevokedAt: null,
    },
  });

  let revoked = 0;
  const errors: string[] = [];

  for (const lead of expiredLeads) {
    try {
      const session = await prisma.session.findFirst({
        where: { shop: lead.shop, isOnline: false },
        select: { plan: true },
      });

      if (session?.plan) {
        // Store has an active paid plan, keep webhooks active
        await prisma.promotionalLead.update({
          where: { shop: lead.shop },
          data: { webhooksRevokedAt: now },
        });
        continue;
      }

      // Unpaid & expired promo: unregister webhooks
      const { admin } = await unauthenticated.admin(lead.shop);
      const res = await revokePaidWebhooks(admin, lead.shop);

      await prisma.promotionalLead.update({
        where: { shop: lead.shop },
        data: { webhooksRevokedAt: now },
      });

      invalidatePromoCache(lead.shop);
      await invalidateShopCache(lead.shop);

      revoked++;
      console.log(`[Promotions:Worker] Revoked ${res.revoked.length} webhooks for expired promo shop ${lead.shop}`);
    } catch (err) {
      const msg = `Failed to revoke webhooks for ${lead.shop}: ${err instanceof Error ? err.message : String(err)}`;
      console.error(`[Promotions:Worker] ${msg}`);
      errors.push(msg);
    }
  }

  return { revoked, errors };
}

/**
 * Marketing Automation:
 * Scans for stores that installed the app >= 10 minutes ago, have no active plan,
 * have not yet claimed promo, and have not received the automated offer email.
 * Dispatches 14 days free Enterprise access offer.
 */
export async function checkAndSendAbandonedInstallPromoOffers(): Promise<{ sent: number; skipped: number; errors: string[] }> {
  const tenMinutesAgo = new Date(Date.now() - 10 * 60 * 1000);

  // Query offline sessions installed at least 10 minutes ago with no active plan
  const sessions = await prisma.session.findMany({
    where: {
      isOnline: false,
      plan: null,
      createdAt: { lte: tenMinutesAgo },
    },
    select: {
      shop: true,
      createdAt: true,
    },
    orderBy: { createdAt: "desc" },
    take: 100,
  });

  let sent = 0;
  let skipped = 0;
  const errors: string[] = [];

  for (const session of sessions) {
    const shop = session.shop;
    try {
      const lead = await prisma.promotionalLead.findUnique({
        where: { shop },
      });

      // Skip if promo was already claimed/active/expired, or if 10-min follow-up was already sent, or unsubscribed
      if (lead) {
        if (lead.promotionalGrantedAt !== null || lead.promoFollowupSentAt !== null || lead.status === "UNSUBSCRIBED") {
          skipped++;
          continue;
        }
      }

      const [storeName, ownerEmail] = await Promise.all([
        getCachedShopName(shop).catch(() => null),
        getCachedShopEmail(shop).catch(() => null),
      ]);

      const targetEmail = (lead?.ownerEmail && !lead.ownerEmail.endsWith("@shopify-merchant.com"))
        ? lead.ownerEmail
        : (ownerEmail && !ownerEmail.endsWith("@shopify-merchant.com"))
        ? ownerEmail
        : null;

      if (!targetEmail) {
        skipped++;
        continue;
      }

      const mailResult = await sendAbandonedInstallPromoEmail({
        shop,
        storeName: lead?.storeName || storeName || deriveShopDisplayName(shop),
        ownerEmail: targetEmail,
        durationDays: lead?.promotionalDurationDays ?? DEFAULT_PROMOTIONAL_DURATION_DAYS,
      });

      if (mailResult.success) {
        const now = new Date();
        await prisma.promotionalLead.upsert({
          where: { shop },
          update: {
            ownerEmail: targetEmail,
            promoFollowupSentAt: now,
            storeName: lead?.storeName || storeName || undefined,
          },
          create: {
            shop,
            storeName: storeName || deriveShopDisplayName(shop),
            ownerEmail: targetEmail,
            status: "SUBSCRIBED",
            promotionalDurationDays: DEFAULT_PROMOTIONAL_DURATION_DAYS,
            promotionalGrantedAt: null,
            promotionalEndsAt: null,
            promoFollowupSentAt: now,
          },
        });
        sent++;
      } else if (mailResult.error) {
        errors.push(`[${shop}] ${mailResult.error}`);
      }
    } catch (err) {
      const msg = `Failed abandoned install promo check for ${shop}: ${err instanceof Error ? err.message : String(err)}`;
      console.error(`[Promotions:MarketingAutomation] ${msg}`);
      errors.push(msg);
    }
  }

  return { sent, skipped, errors };
}

/**
 * Queries promotional leads for the admin panel with search, filters, and KPI stats.
 */
export async function getPromotionalLeadsAdmin(options?: {
  query?: string;
  statusFilter?: "ALL" | "SUBSCRIBED" | "UNSUBSCRIBED" | "PENDING_CLAIM" | "ACTIVE_PROMO" | "EXPIRED_PROMO";
  page?: number;
  pageSize?: number;
}) {
  const page = Math.max(1, options?.page ?? 1);
  const pageSize = Math.max(1, options?.pageSize ?? 50);
  const skip = (page - 1) * pageSize;
  const q = options?.query?.trim().toLowerCase();
  const filter = options?.statusFilter ?? "ALL";
  const now = new Date();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const where: any = {};

  if (q) {
    where.OR = [
      { shop: { contains: q, mode: "insensitive" } },
      { storeName: { contains: q, mode: "insensitive" } },
      { ownerEmail: { contains: q, mode: "insensitive" } },
    ];
  }

  if (filter === "SUBSCRIBED") {
    where.status = "SUBSCRIBED";
  } else if (filter === "UNSUBSCRIBED") {
    where.status = "UNSUBSCRIBED";
  } else if (filter === "PENDING_CLAIM") {
    where.promotionalGrantedAt = null;
  } else if (filter === "ACTIVE_PROMO") {
    where.promotionalGrantedAt = { not: null };
    where.promotionalEndsAt = { gt: now };
  } else if (filter === "EXPIRED_PROMO") {
    where.promotionalGrantedAt = { not: null };
    where.promotionalEndsAt = { lte: now };
  }

  const [
    leads,
    totalCount,
    totalLeads,
    subscribedCount,
    unsubscribedCount,
    pendingClaimCount,
    activePromoCount,
    expiredPromoCount,
  ] = await Promise.all([
    prisma.promotionalLead.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip,
      take: pageSize,
    }),
    prisma.promotionalLead.count({ where }),
    prisma.promotionalLead.count(),
    prisma.promotionalLead.count({ where: { status: "SUBSCRIBED" } }),
    prisma.promotionalLead.count({ where: { status: "UNSUBSCRIBED" } }),
    prisma.promotionalLead.count({ where: { promotionalGrantedAt: null } }),
    prisma.promotionalLead.count({ where: { promotionalGrantedAt: { not: null }, promotionalEndsAt: { gt: now } } }),
    prisma.promotionalLead.count({ where: { promotionalGrantedAt: { not: null }, promotionalEndsAt: { lte: now } } }),
  ]);

  return {
    leads,
    totalCount,
    page,
    pageSize,
    totalPages: Math.ceil(totalCount / pageSize),
    stats: {
      totalLeads,
      subscribedCount,
      unsubscribedCount,
      pendingClaimCount,
      activePromoCount,
      expiredPromoCount,
    },
  };
}

/**
 * Deletes a promotional lead record by shop domain (Admin only).
 * Clears cached promo state and shop cache.
 */
export async function deletePromotionalLead(shop: string): Promise<void> {
  await prisma.promotionalLead.deleteMany({
    where: { shop },
  });
  invalidatePromoCache(shop);
  await invalidateShopCache(shop);
}

/**
 * Returns list of all subscribed emails for copy / marketing integration.
 */
export async function getAllSubscribedLeadEmails(): Promise<{ email: string; storeName: string | null; shop: string }[]> {
  return prisma.promotionalLead.findMany({
    where: { status: "SUBSCRIBED", ownerEmail: { not: "" } },
    select: { ownerEmail: true, storeName: true, shop: true },
    orderBy: { createdAt: "desc" },
  }).then((rows) => rows.map((r) => ({ email: r.ownerEmail, storeName: r.storeName, shop: r.shop })));
}
