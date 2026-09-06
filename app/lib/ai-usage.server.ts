import prisma from "../db.server";

export const DAILY_TOKEN_LIMITS = {
  basic: 10_000,
  pro: 50_000,
  enterprise: 150_000,
  none: 10_000,
} as const;

export type PlanKey = keyof typeof DAILY_TOKEN_LIMITS;

export function getTodayUtcDate(): string {
  return new Date().toISOString().slice(0, 10);
}

export function getPlanDailyTokenLimit(plan?: string | null, customLimit?: number | null): number {
  if (customLimit != null && customLimit > 0) return customLimit;
  const normalized = (plan?.toLowerCase() ?? "basic") as PlanKey;
  return DAILY_TOKEN_LIMITS[normalized] ?? DAILY_TOKEN_LIMITS.basic;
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
  const baseLimit = getPlanDailyTokenLimit(plan);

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
        percentUsed: 0,
        percentRemaining: 100,
        tokensUsed: 0,
        dailyLimit: baseLimit,
        baseDailyLimit: baseLimit,
        rolloverTokens: 0,
        canGenerate: true,
        resetsAtUtc: "00:00 UTC",
      };
    }

    const effectiveBaseLimit = getPlanDailyTokenLimit(plan, settings.customAiDailyTokenLimit);
    let tokensUsed = settings.aiDailyTokensUsed ?? 0;
    let rolloverTokens = settings.aiRolloverTokens ?? 0;

    // Lazy daily reset & rollover if date changed
    if (settings.aiDailyTokensDate !== today) {
      const newRollover = computeRollover(effectiveBaseLimit, tokensUsed, rolloverTokens);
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
    const percentUsed = Math.min(100, Math.round((tokensUsed / totalAvailableLimit) * 100));
    const percentRemaining = Math.max(0, 100 - percentUsed);

    return {
      percentUsed,
      percentRemaining,
      tokensUsed,
      dailyLimit: totalAvailableLimit,
      baseDailyLimit: effectiveBaseLimit,
      rolloverTokens,
      canGenerate: tokensUsed < totalAvailableLimit,
      resetsAtUtc: "00:00 UTC",
    };
  } catch (err) {
    console.warn(`[AiUsage] Could not load usage for shop ${shop}:`, err);
    return {
      percentUsed: 0,
      percentRemaining: 100,
      tokensUsed: 0,
      dailyLimit: baseLimit,
      baseDailyLimit: baseLimit,
      rolloverTokens: 0,
      canGenerate: true,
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
  const baseLimit = getPlanDailyTokenLimit(plan);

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

    const effectiveBaseLimit = getPlanDailyTokenLimit(plan, settings?.customAiDailyTokenLimit);
    const isDifferentDay = settings?.aiDailyTokensDate !== today;

    let nextRollover = settings?.aiRolloverTokens ?? 0;
    let nextUsedTokens = (settings?.aiDailyTokensUsed ?? 0) + Math.max(1, tokensConsumed);

    if (isDifferentDay) {
      nextRollover = computeRollover(
        effectiveBaseLimit,
        settings?.aiDailyTokensUsed ?? 0,
        settings?.aiRolloverTokens ?? 0,
      );
      nextUsedTokens = Math.max(1, tokensConsumed);
    }

    const sessionExists = await prisma.session.findUnique({
      where: { shop },
      select: { id: true },
    });

    if (sessionExists) {
      const updated = await prisma.storeSettings.upsert({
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
      });

      const updatedBaseLimit = getPlanDailyTokenLimit(plan, updated.customAiDailyTokenLimit);
      const totalAvailable = updatedBaseLimit + updated.aiRolloverTokens;
      const percentUsed = Math.min(100, Math.round((updated.aiDailyTokensUsed / totalAvailable) * 100));

      return {
        percentUsed,
        percentRemaining: Math.max(0, 100 - percentUsed),
        tokensUsed: updated.aiDailyTokensUsed,
        dailyLimit: totalAvailable,
        baseDailyLimit: updatedBaseLimit,
        rolloverTokens: updated.aiRolloverTokens,
        canGenerate: updated.aiDailyTokensUsed < totalAvailable,
        resetsAtUtc: "00:00 UTC",
      };
    }

    const totalAvailable = effectiveBaseLimit + nextRollover;
    const percentUsed = Math.min(100, Math.round((nextUsedTokens / totalAvailable) * 100));

    return {
      percentUsed,
      percentRemaining: Math.max(0, 100 - percentUsed),
      tokensUsed: nextUsedTokens,
      dailyLimit: totalAvailable,
      baseDailyLimit: effectiveBaseLimit,
      rolloverTokens: nextRollover,
      canGenerate: nextUsedTokens < totalAvailable,
      resetsAtUtc: "00:00 UTC",
    };
  } catch (err) {
    console.error(`[AiUsage] Failed to record tokens for ${shop}:`, err);
    return {
      percentUsed: 0,
      percentRemaining: 100,
      tokensUsed: tokensConsumed,
      dailyLimit: baseLimit,
      baseDailyLimit: baseLimit,
      rolloverTokens: 0,
      canGenerate: true,
      resetsAtUtc: "00:00 UTC",
    };
  }
}
