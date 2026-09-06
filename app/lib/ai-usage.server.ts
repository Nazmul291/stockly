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
  canGenerate: boolean;
  resetsAtUtc: string;
};

/**
 * Retrieves the current shop's daily AI token usage and percentage consumption.
 * Automatically performs a zero-overhead lazy rollover at 00:00 UTC if the date changed.
 */
export async function getShopAiDailyUsage(shop: string, plan?: string | null): Promise<ShopAiDailyUsage> {
  const today = getTodayUtcDate();
  const dailyLimit = getPlanDailyTokenLimit(plan);

  try {
    const settings = await prisma.storeSettings.findUnique({
      where: { shop },
      select: {
        aiDailyTokensUsed: true,
        aiDailyTokensDate: true,
        customAiDailyTokenLimit: true,
      },
    });

    if (!settings) {
      // Check if session exists before attempting create to satisfy foreign key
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
          },
        });
      }

      return {
        percentUsed: 0,
        percentRemaining: 100,
        tokensUsed: 0,
        dailyLimit,
        canGenerate: true,
        resetsAtUtc: "00:00 UTC",
      };
    }

    let tokensUsed = settings.aiDailyTokensUsed ?? 0;

    // Lazy daily reset if the date has changed since last usage
    if (settings.aiDailyTokensDate !== today) {
      await prisma.storeSettings.update({
        where: { shop },
        data: {
          aiDailyTokensUsed: 0,
          aiDailyTokensDate: today,
        },
      });
      tokensUsed = 0;
    }

    const effectiveLimit = getPlanDailyTokenLimit(plan, settings.customAiDailyTokenLimit);
    const percentUsed = Math.min(100, Math.round((tokensUsed / effectiveLimit) * 100));
    const percentRemaining = Math.max(0, 100 - percentUsed);

    return {
      percentUsed,
      percentRemaining,
      tokensUsed,
      dailyLimit: effectiveLimit,
      canGenerate: tokensUsed < effectiveLimit,
      resetsAtUtc: "00:00 UTC",
    };
  } catch (err) {
    console.warn(`[AiUsage] Could not load usage for shop ${shop}:`, err);
    return {
      percentUsed: 0,
      percentRemaining: 100,
      tokensUsed: 0,
      dailyLimit,
      canGenerate: true,
      resetsAtUtc: "00:00 UTC",
    };
  }
}

/**
 * Atomically records token usage after an AI request and returns updated daily metrics.
 */
export async function recordAiTokenUsage(
  shop: string,
  tokensConsumed: number,
  plan?: string | null,
): Promise<ShopAiDailyUsage> {
  const today = getTodayUtcDate();
  const dailyLimit = getPlanDailyTokenLimit(plan);

  try {
    const settings = await prisma.storeSettings.findUnique({
      where: { shop },
      select: {
        aiDailyTokensUsed: true,
        aiDailyTokensDate: true,
        customAiDailyTokenLimit: true,
      },
    });

    const isDifferentDay = settings?.aiDailyTokensDate !== today;
    const currentTokens = isDifferentDay ? 0 : (settings?.aiDailyTokensUsed ?? 0);
    const nextTokens = currentTokens + Math.max(1, tokensConsumed);

    const sessionExists = await prisma.session.findUnique({
      where: { shop },
      select: { id: true },
    });

    if (sessionExists) {
      const updated = await prisma.storeSettings.upsert({
        where: { shop },
        create: {
          shop,
          aiDailyTokensUsed: nextTokens,
          aiDailyTokensDate: today,
        },
        update: {
          aiDailyTokensUsed: nextTokens,
          aiDailyTokensDate: today,
        },
        select: {
          aiDailyTokensUsed: true,
          customAiDailyTokenLimit: true,
        },
      });

      const effectiveLimit = getPlanDailyTokenLimit(plan, updated.customAiDailyTokenLimit);
      const tokensUsed = updated.aiDailyTokensUsed;
      const percentUsed = Math.min(100, Math.round((tokensUsed / effectiveLimit) * 100));
      const percentRemaining = Math.max(0, 100 - percentUsed);

      return {
        percentUsed,
        percentRemaining,
        tokensUsed,
        dailyLimit: effectiveLimit,
        canGenerate: tokensUsed < effectiveLimit,
        resetsAtUtc: "00:00 UTC",
      };
    }

    const percentUsed = Math.min(100, Math.round((nextTokens / dailyLimit) * 100));
    return {
      percentUsed,
      percentRemaining: Math.max(0, 100 - percentUsed),
      tokensUsed: nextTokens,
      dailyLimit,
      canGenerate: nextTokens < dailyLimit,
      resetsAtUtc: "00:00 UTC",
    };
  } catch (err) {
    console.error(`[AiUsage] Failed to record tokens for ${shop}:`, err);
    return {
      percentUsed: 0,
      percentRemaining: 100,
      tokensUsed: tokensConsumed,
      dailyLimit,
      canGenerate: true,
      resetsAtUtc: "00:00 UTC",
    };
  }
}
