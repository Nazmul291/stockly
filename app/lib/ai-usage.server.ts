import prisma from "../db.server";
import { getPromotionalStatus } from "../services/promotions.server";

export const DAILY_TOKEN_LIMITS = {
  basic: 10_000,
  pro: 50_000,
  enterprise: 150_000,
  none: 0,
} as const;

export type PlanKey = keyof typeof DAILY_TOKEN_LIMITS;

export function getTodayUtcDate(): string {
  return new Date().toISOString().slice(0, 10);
}

export function getPlanDailyTokenLimit(plan?: string | null, customLimit?: number | null): number {
  if (customLimit != null && customLimit > 0) return customLimit;
  const normalized = (plan?.toLowerCase() ?? "none") as PlanKey;
  return DAILY_TOKEN_LIMITS[normalized] ?? DAILY_TOKEN_LIMITS.none;
}

/**
 * Resolves the effective plan tier for a shop.
 * Priority:
 * 1. Explicitly passed plan if valid.
 * 2. Database session plan (`session.plan`).
 * 3. Active promotional trial -> grants Enterprise tier (150k tokens/day).
 * 4. Fallback -> "none" (0 tokens/day).
 */
export async function resolveShopPlan(shop: string, plan?: string | null): Promise<PlanKey> {
  const norm = plan?.toLowerCase();
  if (norm === "basic" || norm === "pro" || norm === "enterprise") {
    return norm;
  }

  try {
    const session = await prisma.session.findUnique({
      where: { shop },
      select: { plan: true },
    });
    if (session?.plan) {
      const dbPlan = session.plan.toLowerCase() as PlanKey;
      if (DAILY_TOKEN_LIMITS[dbPlan] !== undefined) {
        return dbPlan;
      }
    }
  } catch (err) {
    console.warn(`[AiUsage] Could not resolve session plan for ${shop}:`, err);
  }

  try {
    const promo = await getPromotionalStatus(shop);
    if (promo.isPromotionalActive) {
      return "enterprise";
    }
  } catch (err) {
    console.warn(`[AiUsage] Could not check promo status for ${shop}:`, err);
  }

  return "none";
}

export type ShopAiDailyUsage = {
  percentUsed: number;
  percentRemaining: number;
  tokensUsed: number;
  dailyLimit: number;
  baseDailyLimit: number;
  rolloverTokens: number;
  canGenerate: boolean;
  resetsAtUtc: string;
};

/**
 * Calculates rollover tokens with a 2x max capacity cap.
 * If base daily allocation is 10k, max rollover is 10k (total available cap: 20k).
 */
function computeRollover(
  baseLimit: number,
  prevTokensUsed: number,
  prevRollover: number,
): number {
  const prevEffectiveLimit = baseLimit + prevRollover;
  const prevUnused = Math.max(0, prevEffectiveLimit - prevTokensUsed);
  // Cap rollover to 1x baseLimit so (baseLimit + rollover) <= 2x baseLimit
  return Math.min(baseLimit, prevUnused);
}

/**
 * Retrieves the current shop's daily AI token usage and percentage consumption.
 * Automatically performs an atomic rollover of unused tokens (up to 2x daily cap) at 00:00 UTC.
 */
export async function getShopAiDailyUsage(shop: string, plan?: string | null): Promise<ShopAiDailyUsage> {
  const today = getTodayUtcDate();
  const effectivePlan = await resolveShopPlan(shop, plan);
  const baseLimit = getPlanDailyTokenLimit(effectivePlan);

  try {
    const settings = await prisma.storeSettings.findUnique({
      where: { shop },
      select: {
        aiDailyTokensUsed: true,
        aiDailyTokensDate: true,
        aiRolloverTokens: true,
        customAiDailyTokenLimit: true,
      },
    });

    if (!settings) {
      const sessionExists = await prisma.session.findUnique({
        where: { shop },
        select: { id: true },
      });

      if (sessionExists) {
        await prisma.storeSettings.create({
          data: {
            shop,
            aiDailyTokensUsed: 0,
            aiDailyTokensDate: today,
            aiRolloverTokens: 0,
          },
        });
      }

      return {
        percentUsed: baseLimit > 0 ? 0 : 100,
        percentRemaining: baseLimit > 0 ? 100 : 0,
        tokensUsed: 0,
        dailyLimit: baseLimit,
        baseDailyLimit: baseLimit,
        rolloverTokens: 0,
        canGenerate: baseLimit > 0,
        resetsAtUtc: "00:00 UTC",
      };
    }

    const effectiveBaseLimit = getPlanDailyTokenLimit(effectivePlan, settings.customAiDailyTokenLimit);
    let tokensUsed = settings.aiDailyTokensUsed ?? 0;
    let rolloverTokens = settings.aiRolloverTokens ?? 0;

    // Lazy daily reset & rollover if date changed
    if (settings.aiDailyTokensDate !== today) {
      // Only rollover if there was a recorded previous day; Day 1 initialization starts with 0 rollover
      const newRollover = settings.aiDailyTokensDate
        ? computeRollover(effectiveBaseLimit, tokensUsed, rolloverTokens)
        : 0;

      await prisma.storeSettings.update({
        where: { shop },
        data: {
          aiDailyTokensUsed: 0,
          aiDailyTokensDate: today,
          aiRolloverTokens: newRollover,
        },
      });
      tokensUsed = 0;
      rolloverTokens = newRollover;
    }

    const totalAvailableLimit = effectiveBaseLimit + rolloverTokens;
    const percentUsed = totalAvailableLimit > 0
      ? Math.min(100, Math.round((tokensUsed / totalAvailableLimit) * 100))
      : 100;
    const percentRemaining = Math.max(0, 100 - percentUsed);

    return {
      percentUsed,
      percentRemaining,
      tokensUsed,
      dailyLimit: totalAvailableLimit,
      baseDailyLimit: effectiveBaseLimit,
      rolloverTokens,
      canGenerate: totalAvailableLimit > 0 && tokensUsed < totalAvailableLimit,
      resetsAtUtc: "00:00 UTC",
    };
  } catch (err) {
    console.warn(`[AiUsage] Could not load usage for shop ${shop}:`, err);
    return {
      percentUsed: baseLimit > 0 ? 0 : 100,
      percentRemaining: baseLimit > 0 ? 100 : 0,
      tokensUsed: 0,
      dailyLimit: baseLimit,
      baseDailyLimit: baseLimit,
      rolloverTokens: 0,
      canGenerate: baseLimit > 0,
      resetsAtUtc: "00:00 UTC",
    };
  }
}

/**
 * Atomically records token usage after an AI request, handling rollovers seamlessly.
 */
export async function recordAiTokenUsage(
  shop: string,
  tokensConsumed: number,
  plan?: string | null,
): Promise<ShopAiDailyUsage> {
  const today = getTodayUtcDate();
  const effectivePlan = await resolveShopPlan(shop, plan);
  const baseLimit = getPlanDailyTokenLimit(effectivePlan);

  try {
    const settings = await prisma.storeSettings.findUnique({
      where: { shop },
      select: {
        aiDailyTokensUsed: true,
        aiDailyTokensDate: true,
        aiRolloverTokens: true,
        customAiDailyTokenLimit: true,
      },
    });

    const effectiveBaseLimit = getPlanDailyTokenLimit(effectivePlan, settings?.customAiDailyTokenLimit);
    const isDifferentDay = settings?.aiDailyTokensDate !== today;

    let nextRollover = settings?.aiRolloverTokens ?? 0;
    const addedTokens = Math.max(1, tokensConsumed);
    let nextUsedTokens = (settings?.aiDailyTokensUsed ?? 0) + addedTokens;

    if (isDifferentDay) {
      nextRollover = settings?.aiDailyTokensDate
        ? computeRollover(
            effectiveBaseLimit,
            settings?.aiDailyTokensUsed ?? 0,
            settings?.aiRolloverTokens ?? 0,
          )
        : 0;
      nextUsedTokens = addedTokens;
    }

    const sessionExists = await prisma.session.findUnique({
      where: { shop },
      select: { id: true },
    });

    if (sessionExists) {
      // If day changed, reset and apply new rollover.
      // If same day, use atomic increment to prevent race conditions on concurrent requests.
      const updated = isDifferentDay
        ? await prisma.storeSettings.upsert({
            where: { shop },
            create: {
              shop,
              aiDailyTokensUsed: nextUsedTokens,
              aiDailyTokensDate: today,
              aiRolloverTokens: nextRollover,
            },
            update: {
              aiDailyTokensUsed: nextUsedTokens,
              aiDailyTokensDate: today,
              aiRolloverTokens: nextRollover,
            },
            select: {
              aiDailyTokensUsed: true,
              aiRolloverTokens: true,
              customAiDailyTokenLimit: true,
            },
          })
        : await prisma.storeSettings.upsert({
            where: { shop },
            create: {
              shop,
              aiDailyTokensUsed: nextUsedTokens,
              aiDailyTokensDate: today,
              aiRolloverTokens: nextRollover,
            },
            update: {
              aiDailyTokensUsed: { increment: addedTokens },
              aiDailyTokensDate: today,
            },
            select: {
              aiDailyTokensUsed: true,
              aiRolloverTokens: true,
              customAiDailyTokenLimit: true,
            },
          });

      const updatedBaseLimit = getPlanDailyTokenLimit(effectivePlan, updated.customAiDailyTokenLimit);
      const totalAvailable = updatedBaseLimit + updated.aiRolloverTokens;
      const percentUsed = totalAvailable > 0
        ? Math.min(100, Math.round((updated.aiDailyTokensUsed / totalAvailable) * 100))
        : 100;

      return {
        percentUsed,
        percentRemaining: Math.max(0, 100 - percentUsed),
        tokensUsed: updated.aiDailyTokensUsed,
        dailyLimit: totalAvailable,
        baseDailyLimit: updatedBaseLimit,
        rolloverTokens: updated.aiRolloverTokens,
        canGenerate: totalAvailable > 0 && updated.aiDailyTokensUsed < totalAvailable,
        resetsAtUtc: "00:00 UTC",
      };
    }

    const totalAvailable = effectiveBaseLimit + nextRollover;
    const percentUsed = totalAvailable > 0
      ? Math.min(100, Math.round((nextUsedTokens / totalAvailable) * 100))
      : 100;

    return {
      percentUsed,
      percentRemaining: Math.max(0, 100 - percentUsed),
      tokensUsed: nextUsedTokens,
      dailyLimit: totalAvailable,
      baseDailyLimit: effectiveBaseLimit,
      rolloverTokens: nextRollover,
      canGenerate: totalAvailable > 0 && nextUsedTokens < totalAvailable,
      resetsAtUtc: "00:00 UTC",
    };
  } catch (err) {
    console.error(`[AiUsage] Failed to record tokens for ${shop}:`, err);
    return {
      percentUsed: baseLimit > 0 ? 0 : 100,
      percentRemaining: baseLimit > 0 ? 100 : 0,
      tokensUsed: tokensConsumed,
      dailyLimit: baseLimit,
      baseDailyLimit: baseLimit,
      rolloverTokens: 0,
      canGenerate: baseLimit > 0,
      resetsAtUtc: "00:00 UTC",
    };
  }
}
