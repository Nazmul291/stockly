import nodemailer from "nodemailer";
import prisma from "../db.server";
import { getCachedShopEmail, getCachedShopName, invalidateShopCache } from "../lib/shop-cache.server";
import { deriveShopDisplayName } from "../lib/shop-display";
import {
  getTokenExpiryWarningEmailTemplate,
  htmlToPlainText,
} from "../lib/email-templates";
import {
  getPromotionalStatus,
  createManualPromotionalLead,
  sendPromoWelcomeEmail,
  sendAbandonedInstallPromoEmail,
  sendPromoExpiryReminderWithDigest,
  DEFAULT_PROMOTIONAL_DURATION_DAYS,
} from "./promotions.server";
import type { Plan } from "@prisma/client";

function getTransporter() {
  return nodemailer.createTransport({
    host: process.env.EMAIL_HOST,
    port: parseInt(process.env.EMAIL_PORT || "465", 10),
    secure: process.env.EMAIL_SECURE === "true",
    auth: { user: process.env.EMAIL_USER, pass: process.env.EMAIL_PASS },
  });
}

export type TokenStatus = "ACTIVE" | "EXPIRING_SOON" | "EXPIRED" | "NO_TOKEN";

export interface ShopAdminRow {
  id: string;
  shop: string;
  storeName: string;
  ownerEmail: string;
  plan: Plan | null;
  isPromotionalActive: boolean;
  promotionalDaysRemaining: number;
  hasAccessToken: boolean;
  hasRefreshToken: boolean;
  tokenStatus: TokenStatus;
  tokenExpiresAt: Date | null;
  refreshTokenExpiresAt: Date | null;
  tokenDaysRemaining: number | null;
  trackedProductsCount: number;
  alertsCount: number;
  installedAt: Date;
  updatedAt: Date;
}

/**
 * Returns list of installed stores with token status, plan, and inventory statistics.
 */
export async function getShopsAdmin(options?: {
  query?: string;
  planFilter?: "ALL" | "PAID" | "FREE" | "PROMO" | "BASIC" | "PRO" | "ENTERPRISE";
  tokenFilter?: "ALL" | "ACTIVE" | "EXPIRING_SOON" | "EXPIRED" | "NO_TOKEN";
  page?: number;
  pageSize?: number;
}) {
  const page = Math.max(1, options?.page ?? 1);
  const pageSize = Math.max(1, options?.pageSize ?? 30);
  const skip = (page - 1) * pageSize;
  const q = options?.query?.trim().toLowerCase();
  const planFilter = options?.planFilter ?? "ALL";
  const tokenFilter = options?.tokenFilter ?? "ALL";
  const now = new Date();
  const in7Days = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const where: any = {
    isOnline: false,
  };

  if (q) {
    where.OR = [
      { shop: { contains: q, mode: "insensitive" } },
      { email: { contains: q, mode: "insensitive" } },
      { storeSettings: { brandSenderName: { contains: q, mode: "insensitive" } } },
      { storeSettings: { notificationEmail: { contains: q, mode: "insensitive" } } },
    ];
  }

  if (planFilter === "PAID") {
    where.plan = { not: null };
  } else if (planFilter === "FREE") {
    where.plan = null;
  } else if (planFilter === "BASIC") {
    where.plan = "basic";
  } else if (planFilter === "PRO") {
    where.plan = "pro";
  } else if (planFilter === "ENTERPRISE") {
    where.plan = "enterprise";
  }

  if (tokenFilter === "NO_TOKEN") {
    where.OR = [{ accessToken: { equals: null } }, { accessToken: "" }];
  } else if (tokenFilter === "EXPIRED") {
    where.accessToken = { not: null, notIn: [""] };
    where.OR = [
      { refreshTokenExpires: { lte: now } },
      { AND: [{ refreshTokenExpires: { equals: null } }, { expires: { lte: now } }] },
    ];
  } else if (tokenFilter === "EXPIRING_SOON") {
    where.accessToken = { not: null, notIn: [""] };
    where.OR = [
      { refreshTokenExpires: { gt: now, lte: in7Days } },
      { AND: [{ refreshTokenExpires: { equals: null } }, { expires: { gt: now, lte: in7Days } }] },
    ];
  } else if (tokenFilter === "ACTIVE") {
    where.accessToken = { not: null, notIn: [""] };
    where.OR = [
      { refreshTokenExpires: { gt: in7Days } },
      {
        AND: [
          { refreshTokenExpires: { equals: null } },
          { OR: [{ expires: { equals: null } }, { expires: { gt: in7Days } }] },
        ],
      },
    ];
  }

  const [
    sessions,
    totalCount,
    totalShops,
    paidShopsCount,
    expiringTokensCount,
    expiredTokensCount,
    noTokenCount,
  ] = await Promise.all([
    prisma.session.findMany({
      where,
      include: {
        storeSettings: {
          select: {
            brandSenderName: true,
            notificationEmail: true,
            lowStockThreshold: true,
          },
        },
        _count: {
          select: {
            inventoryTracking: true,
            alertHistory: true,
          },
        },
      },
      orderBy: { createdAt: "desc" },
      skip,
      take: pageSize,
    }),
    prisma.session.count({ where }),
    prisma.session.count({ where: { isOnline: false } }),
    prisma.session.count({ where: { isOnline: false, plan: { not: null } } }),
    prisma.session.count({
      where: {
        isOnline: false,
        accessToken: { not: null, notIn: [""] },
        OR: [
          { refreshTokenExpires: { gt: now, lte: in7Days } },
          { AND: [{ refreshTokenExpires: { equals: null } }, { expires: { gt: now, lte: in7Days } }] },
        ],
      },
    }),
    prisma.session.count({
      where: {
        isOnline: false,
        accessToken: { not: null, notIn: [""] },
        OR: [
          { refreshTokenExpires: { lte: now } },
          { AND: [{ refreshTokenExpires: { equals: null } }, { expires: { lte: now } }] },
        ],
      },
    }),
    prisma.session.count({
      where: {
        isOnline: false,
        OR: [{ accessToken: { equals: null } }, { accessToken: "" }],
      },
    }),
  ]);

  // Enrich with promotional status and effective token expiry
  const enrichedRows: ShopAdminRow[] = await Promise.all(
    sessions.map(async (s) => {
      const promo = await getPromotionalStatus(s.shop);
      const storeName =
        s.storeSettings?.brandSenderName || promo.storeName || deriveShopDisplayName(s.shop);
      const ownerEmail =
        s.email || s.storeSettings?.notificationEmail || promo.ownerEmail || "";

      let tokenStatus: TokenStatus = "ACTIVE";
      let tokenDaysRemaining: number | null = null;

      // Effective connection expiration is governed by the 90-day refreshTokenExpires
      // (or fallback to expires if no refresh token).
      const effectiveExpiresAt = s.refreshTokenExpires ?? s.expires;

      if (!s.accessToken || s.accessToken.trim() === "") {
        tokenStatus = "NO_TOKEN";
      } else if (effectiveExpiresAt) {
        const expiresTime = new Date(effectiveExpiresAt).getTime();
        const diffMs = expiresTime - now.getTime();
        tokenDaysRemaining = Math.max(0, Math.ceil(diffMs / (1000 * 60 * 60 * 24)));

        if (diffMs <= 0) {
          tokenStatus = "EXPIRED";
        } else if (diffMs <= 7 * 24 * 60 * 60 * 1000) {
          tokenStatus = "EXPIRING_SOON";
        } else {
          tokenStatus = "ACTIVE";
        }
      } else {
        // Permanent token / No expiration set
        tokenStatus = "ACTIVE";
      }

      return {
        id: s.id,
        shop: s.shop,
        storeName,
        ownerEmail,
        plan: s.plan,
        isPromotionalActive: promo.isPromotionalActive,
        promotionalDaysRemaining: promo.daysRemaining,
        hasAccessToken: Boolean(s.accessToken && s.accessToken.trim() !== ""),
        hasRefreshToken: Boolean(s.refreshToken && s.refreshToken.trim() !== ""),
        tokenStatus,
        tokenExpiresAt: effectiveExpiresAt,
        refreshTokenExpiresAt: s.refreshTokenExpires,
        tokenDaysRemaining,
        trackedProductsCount: s._count.inventoryTracking,
        alertsCount: s._count.alertHistory,
        installedAt: s.createdAt,
        updatedAt: s.updatedAt,
      };
    })
  );

  return {
    shops: enrichedRows,
    totalCount,
    page,
    pageSize,
    totalPages: Math.ceil(totalCount / pageSize),
    stats: {
      totalShops,
      paidShopsCount,
      expiringTokensCount,
      expiredTokensCount,
      noTokenCount,
      activeTokensCount: totalShops - expiringTokensCount - expiredTokensCount - noTokenCount,
    },
  };
}

export interface CreateManualShopInput {
  shop: string;
  storeName?: string;
  ownerEmail?: string;
  accessToken?: string;
  plan?: Plan | null;
  promoDays?: number;
  sendWelcomeEmail?: boolean;
}

/**
 * Manually creates or registers a store session in the database (Admin tool).
 * Access token is optional.
 */
export async function createManualShop(
  input: CreateManualShopInput
): Promise<{ session: any; promoLead?: any; emailSent?: boolean; emailError?: string }> {
  let rawShop = (input.shop || "").trim().toLowerCase();
  rawShop = rawShop.replace(/^https?:\/\//i, "").replace(/\/+$/, "");
  if (!rawShop.includes(".")) {
    rawShop = `${rawShop}.myshopify.com`;
  }
  const shop = rawShop;

  if (!shop || !shop.includes(".")) {
    throw new Error("A valid store domain (e.g. store.myshopify.com) is required.");
  }

  const storeName = input.storeName?.trim() || deriveShopDisplayName(shop);
  const ownerEmail = input.ownerEmail?.trim() || `${shop}@shopify-merchant.com`;
  const cleanToken = input.accessToken?.trim() || null;
  const sessionId = `offline_${shop}`;

  const session = await prisma.session.upsert({
    where: { shop },
    update: {
      accessToken: cleanToken,
      email: ownerEmail,
      plan: input.plan ?? undefined,
    },
    create: {
      id: sessionId,
      shop,
      state: "manual_registered",
      isOnline: false,
      accessToken: cleanToken,
      email: ownerEmail,
      plan: input.plan || null,
    },
  });

  await prisma.storeSettings.upsert({
    where: { shop },
    update: {
      brandSenderName: storeName,
      notificationEmail: ownerEmail,
    },
    create: {
      shop,
      brandSenderName: storeName,
      notificationEmail: ownerEmail,
      lowStockThreshold: 5,
    },
  });

  let promoLead: any = null;
  let emailSent = false;
  let emailError: string | undefined;

  if (input.promoDays && input.promoDays > 0) {
    const promoRes = await createManualPromotionalLead({
      shop,
      storeName,
      ownerEmail,
      durationDays: input.promoDays,
      sendEmail: input.sendWelcomeEmail === true,
    });
    promoLead = promoRes.lead;
    emailSent = promoRes.emailSent;
    emailError = promoRes.emailError;
  }

  await invalidateShopCache(shop);

  return { session, promoLead, emailSent, emailError };
}

/**
 * Sends an access token expiry warning email with a 1-click renewal link.
 */
export async function sendTokenExpiryWarningEmail(data: {
  shop: string;
  storeName?: string | null;
  ownerEmail: string;
  tokenExpiresAt?: Date | null;
  daysRemaining?: number;
  isExpired?: boolean;
}): Promise<{ success: boolean; error?: string }> {
  try {
    if (!data.ownerEmail || !data.ownerEmail.includes("@") || data.ownerEmail.endsWith("@shopify-merchant.com")) {
      return { success: false, error: "Valid store owner email is required." };
    }

    const appHandle = process.env.SHOPIFY_API_KEY || "stock-alert";
    const cleanShop = data.shop.replace(".myshopify.com", "");
    const appUrl = `https://admin.shopify.com/store/${cleanShop}/apps/${appHandle}/app`;
    const storeName = data.storeName || (await getCachedShopName(data.shop)) || deriveShopDisplayName(data.shop);

    const expiryDateFormatted = data.tokenExpiresAt
      ? new Date(data.tokenExpiresAt).toLocaleDateString("en-US", {
          weekday: "short",
          month: "short",
          day: "numeric",
          year: "numeric",
          hour: "numeric",
          minute: "2-digit",
        })
      : "soon";

    const daysRemaining =
      data.daysRemaining !== undefined
        ? data.daysRemaining
        : data.tokenExpiresAt
        ? Math.max(0, Math.ceil((new Date(data.tokenExpiresAt).getTime() - Date.now()) / (1000 * 60 * 60 * 24)))
        : 7;

    const template = getTokenExpiryWarningEmailTemplate({
      storeName,
      shopDomain: data.shop,
      daysRemaining,
      expiryDateFormatted,
      appUrl,
      isExpired: data.isExpired || daysRemaining <= 0,
    });

    const senderEmail = process.env.EMAIL_FROM || process.env.EMAIL_USER || "support@stockly.app";
    const transporter = getTransporter();

    await transporter.sendMail({
      from: `"Stockly Security" <${senderEmail}>`,
      to: data.ownerEmail,
      subject: template.subject,
      html: template.html,
      text: htmlToPlainText(template.html),
    });

    console.log(`[TokenMonitor] Sent token expiry warning email to ${data.ownerEmail} for shop ${data.shop}`);
    return { success: true };
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    console.error(`[TokenMonitor] Failed to send token expiry email to ${data.ownerEmail}:`, errorMsg);
    return { success: false, error: errorMsg };
  }
}

/**
 * Checks for stores whose access token expires within 7 days or 24 hours and sends warning emails.
 */
export async function checkAndSendTokenExpiryReminders(): Promise<{
  warning7dSent: number;
  warning1dSent: number;
  errors: string[];
}> {
  const now = new Date();
  const in7Days = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
  const in24Hours = new Date(now.getTime() + 24 * 60 * 60 * 1000);

  let warning7dSent = 0;
  let warning1dSent = 0;
  const errors: string[] = [];

  // Query all active offline sessions with tokens
  const candidateSessions = await prisma.session.findMany({
    where: {
      isOnline: false,
      accessToken: { not: null, notIn: [""] },
      OR: [
        { refreshTokenExpires: { not: null } },
        { expires: { not: null } },
      ],
    },
  });

  for (const session of candidateSessions) {
    const effectiveExpiresAt = session.refreshTokenExpires ?? session.expires;
    if (!effectiveExpiresAt) continue;

    const diffMs = new Date(effectiveExpiresAt).getTime() - now.getTime();
    if (diffMs <= 0) continue; // Already expired

    // 1. Check 7-day token expiration warnings (> 24 hours and <= 7 days)
    if (diffMs > 24 * 60 * 60 * 1000 && diffMs <= 7 * 24 * 60 * 60 * 1000) {
      if (session.tokenExpiryWarning7dSentAt) continue; // already sent 7d warning

      try {
        const email =
          session.email && !session.email.endsWith("@shopify-merchant.com")
            ? session.email
            : await getCachedShopEmail(session.shop);

        if (!email || email.endsWith("@shopify-merchant.com")) continue;

        const storeName = (await getCachedShopName(session.shop)) || deriveShopDisplayName(session.shop);
        const daysRemaining = Math.max(1, Math.ceil(diffMs / (1000 * 60 * 60 * 24)));
        const res = await sendTokenExpiryWarningEmail({
          shop: session.shop,
          storeName,
          ownerEmail: email,
          tokenExpiresAt: effectiveExpiresAt,
          daysRemaining,
        });

        if (res.success) {
          await prisma.session.update({
            where: { shop: session.shop },
            data: { tokenExpiryWarning7dSentAt: now },
          });
          warning7dSent++;
        } else if (res.error) {
          errors.push(`[${session.shop}] 7d: ${res.error}`);
        }
      } catch (err) {
        errors.push(`[${session.shop}] 7d exception: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    // 2. Check 24-hour urgent token expiration warnings (<= 24 hours)
    if (diffMs <= 24 * 60 * 60 * 1000) {
      if (session.tokenExpiryWarning1dSentAt) continue; // already sent 1d warning

      try {
        const email =
          session.email && !session.email.endsWith("@shopify-merchant.com")
            ? session.email
            : await getCachedShopEmail(session.shop);

        if (!email || email.endsWith("@shopify-merchant.com")) continue;

        const storeName = (await getCachedShopName(session.shop)) || deriveShopDisplayName(session.shop);
        const res = await sendTokenExpiryWarningEmail({
          shop: session.shop,
          storeName,
          ownerEmail: email,
          tokenExpiresAt: effectiveExpiresAt,
          daysRemaining: 1,
        });

        if (res.success) {
          await prisma.session.update({
            where: { shop: session.shop },
            data: { tokenExpiryWarning1dSentAt: now },
          });
          warning1dSent++;
        } else if (res.error) {
          errors.push(`[${session.shop}] 1d: ${res.error}`);
        }
      } catch (err) {
        errors.push(`[${session.shop}] 1d exception: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  return { warning7dSent, warning1dSent, errors };
}

/**
 * Unified email sender with category selection for admin operations.
 */
export async function sendCategorizedShopEmail(input: {
  shop: string;
  category: "PROMOTIONAL" | "TOKEN_EXPIRY" | "STORE_HEALTH";
  emailType: string;
  overrideEmail?: string;
  durationDays?: number;
}): Promise<{ success: boolean; error?: string; recipient: string }> {
  const shop = input.shop;
  const [session, promo] = await Promise.all([
    prisma.session.findFirst({ where: { shop, isOnline: false } }),
    getPromotionalStatus(shop),
  ]);

  const [cachedName, cachedEmail] = await Promise.all([
    getCachedShopName(shop).catch(() => null),
    getCachedShopEmail(shop).catch(() => null),
  ]);

  const targetEmail =
    input.overrideEmail?.trim() ||
    (session?.email && !session.email.endsWith("@shopify-merchant.com") ? session.email : null) ||
    (promo.ownerEmail && !promo.ownerEmail.endsWith("@shopify-merchant.com") ? promo.ownerEmail : null) ||
    (cachedEmail && !cachedEmail.endsWith("@shopify-merchant.com") ? cachedEmail : null);

  if (!targetEmail || !targetEmail.includes("@")) {
    return {
      success: false,
      error: `No valid owner email found for ${shop}. Please enter a recipient email.`,
      recipient: "",
    };
  }

  const storeName = promo.storeName || cachedName || deriveShopDisplayName(shop);

  // 1. Promotional Category
  if (input.category === "PROMOTIONAL") {
    if (input.emailType === "free_access_offer") {
      const duration = input.durationDays && input.durationDays > 0 ? input.durationDays : DEFAULT_PROMOTIONAL_DURATION_DAYS;
      const res = await sendPromoWelcomeEmail({
        shop,
        storeName,
        ownerEmail: targetEmail,
        durationDays: duration,
        promotionalEndsAt: promo.promotionalEndsAt,
        isPendingClaim: promo.promotionalGrantedAt === null,
      });
      return { ...res, recipient: targetEmail };
    }

    if (input.emailType === "abandoned_install") {
      const res = await sendAbandonedInstallPromoEmail({
        shop,
        storeName,
        ownerEmail: targetEmail,
        durationDays: input.durationDays || promo.durationDays || DEFAULT_PROMOTIONAL_DURATION_DAYS,
      });
      return { ...res, recipient: targetEmail };
    }

    if (input.emailType === "promo_welcome") {
      const res = await sendPromoWelcomeEmail({
        shop,
        storeName,
        ownerEmail: targetEmail,
        durationDays: input.durationDays || promo.durationDays || DEFAULT_PROMOTIONAL_DURATION_DAYS,
        promotionalEndsAt: promo.promotionalEndsAt,
        isPendingClaim: promo.promotionalGrantedAt === null,
      });
      return { ...res, recipient: targetEmail };
    }
  }

  // 2. Token Expiry Category
  if (input.category === "TOKEN_EXPIRY") {
    let days = 7;
    let isExpired = false;

    if (input.emailType === "token_warning_24h") {
      days = 1;
    } else if (input.emailType === "token_expired") {
      days = 0;
      isExpired = true;
    }

    const res = await sendTokenExpiryWarningEmail({
      shop,
      storeName,
      ownerEmail: targetEmail,
      tokenExpiresAt: session?.expires,
      daysRemaining: days,
      isExpired,
    });
    return { ...res, recipient: targetEmail };
  }

  // 3. Store Health & Expiry Digest Category
  if (input.category === "STORE_HEALTH" || input.emailType === "expiry_reminder_health") {
    const res = await sendPromoExpiryReminderWithDigest({
      shop,
      storeName,
      ownerEmail: targetEmail,
      promotionalEndsAt: promo.promotionalEndsAt,
      daysRemaining: promo.daysRemaining || 1,
    });
    return { ...res, recipient: targetEmail };
  }

  return {
    success: false,
    error: `Unknown email category/type: ${input.category}/${input.emailType}`,
    recipient: targetEmail,
  };
}

/**
 * Deletes a store session and associated records (Admin only).
 */
export async function deleteShop(shop: string): Promise<void> {
  await prisma.session.deleteMany({
    where: { shop },
  });
  await prisma.promotionalLead.deleteMany({
    where: { shop },
  });
  await invalidateShopCache(shop);
}
