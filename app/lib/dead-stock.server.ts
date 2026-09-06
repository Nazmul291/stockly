import prisma from "../db.server";
import { Prisma } from "@prisma/client";
import { toPaginatedIds } from "./inventory-rollup.server";
import { isSeasonActive, monthDayInTimeZone, type ForecastRuleLike } from "./forecast-mode";
import { classifyProductSeasonality } from "./ai-forecast-engine.server";

// Distinct concern from inventory-rollup.server.ts's status classification —
// this is quantity + time-since-zero-velocity, not variant status rollup.
// zeroSalesSinceAt is written by velocity.server.ts's refreshShopVelocity.

export type DeadStockRow = {
  productId: string;
  productTitle: string | null;
  quantity: number;
  daysSinceZeroSales: number;
  isSeasonal?: boolean;
  seasonName?: string | null;
  seasonalStatus?: "off_season" | "in_season" | "failed_season" | "evergreen";
};

/**
 * Evaluates whether a product is currently off-season (and therefore protected from false dead-stock alerts).
 */
export async function evaluateProductSeasonality(
  shop: string,
  productId: string,
  productTitle: string | null,
  tags: string | null,
  rules: ForecastRuleLike[],
  timeZone = "UTC",
): Promise<{ isSeasonal: boolean; seasonName: string | null; isOffSeason: boolean }> {
  const currentMonthDay = monthDayInTimeZone(new Date(), timeZone);
  const currentMonth = new Date().getUTCMonth() + 1;

  // 1. Check matching merchant-defined ForecastRule with seasonal window
  const matchingRule = rules.find((r) => {
    if (!r.seasonStart || !r.seasonEnd) return false;
    if (r.scopeType === "product" && r.scopeValue === productId) return true;
    if (r.scopeType === "tag" && tags) {
      const want = r.scopeValue.trim().toLowerCase();
      return tags.split(",").some((t) => t.trim().toLowerCase() === want);
    }
    return false;
  });

  if (matchingRule) {
    const active = isSeasonActive(matchingRule, currentMonthDay);
    return {
      isSeasonal: true,
      seasonName: matchingRule.name,
      isOffSeason: !active,
    };
  }

  // 2. Semantic Keyword Classifier (AI / Heuristic)
  const classification = await classifyProductSeasonality(productTitle || "", tags, null);
  if (classification.isSeasonal) {
    const active = classification.activeMonths.includes(currentMonth);
    return {
      isSeasonal: true,
      seasonName: classification.seasonName,
      isOffSeason: !active,
    };
  }

  return { isSeasonal: false, seasonName: null, isOffSeason: false };
}

// Product-level (not per-variant): a product counts as dead stock if it has
// any stock left across its tracked variants and none of them have sold in
// at least thresholdDays. Only considers monitoring_enabled rows.
// Automatically filters out off-season seasonal items to prevent false positives.
export async function deadStockSummary(
  shop: string,
  thresholdDays: number,
  limit = 10,
): Promise<{ count: number; items: DeadStockRow[] }> {
  const [rows, rules, settings] = await Promise.all([
    prisma.$queryRaw<
      {
        product_id: bigint;
        product_title: string | null;
        quantity: number;
        zero_sales_since_at: Date;
        tags: string | null;
        total: bigint;
      }[]
    >`
      SELECT product_id, MAX(product_title) AS product_title, SUM(current_quantity)::int AS quantity,
             MIN(zero_sales_since_at) AS zero_sales_since_at,
             MAX(tags) AS tags,
             COUNT(*) OVER()::bigint AS total
      FROM inventory_tracking
      WHERE shop = ${shop} AND monitoring_enabled = true
      GROUP BY product_id
      HAVING SUM(current_quantity) > 0
         AND MIN(zero_sales_since_at) IS NOT NULL
         AND MIN(zero_sales_since_at) <= NOW() - (${thresholdDays} * INTERVAL '1 day')
      ORDER BY zero_sales_since_at ASC, product_id ASC
      LIMIT 100
    `,
    prisma.forecastRule.findMany({ where: { shop, enabled: true } }),
    prisma.storeSettings.findUnique({ where: { shop }, select: { digestTimezone: true } }),
  ]);

  const timeZone = settings?.digestTimezone || "UTC";
  const now = Date.now();
  const validDeadStock: DeadStockRow[] = [];

  for (const r of rows) {
    const pid = r.product_id.toString();
    const seasonality = await evaluateProductSeasonality(shop, pid, r.product_title, r.tags, rules, timeZone);

    // If product is seasonal and currently OFF-season, exclude from dead stock list!
    if (seasonality.isSeasonal && seasonality.isOffSeason) {
      continue;
    }

    validDeadStock.push({
      productId: pid,
      productTitle: r.product_title,
      quantity: r.quantity,
      daysSinceZeroSales: Math.floor((now - r.zero_sales_since_at.getTime()) / 86_400_000),
      isSeasonal: seasonality.isSeasonal,
      seasonName: seasonality.seasonName,
      seasonalStatus: seasonality.isSeasonal ? "failed_season" : "evergreen",
    });

    if (validDeadStock.length >= limit) break;
  }

  return {
    count: validDeadStock.length,
    items: validDeadStock,
  };
}

// Same dead-stock definition as deadStockSummary, but skip/take-paginated and
// returning bare product IDs for the Products page's "Dead Stock" tab.
export async function paginatedDeadStockProductIds(
  shop: string,
  thresholdDays: number,
  search: string,
  skip: number,
  take: number,
): Promise<{ productIds: bigint[]; total: number }> {
  const searchFilter = search ? Prisma.sql`AND product_title ILIKE ${"%" + search + "%"}` : Prisma.empty;

  const [rows, rules, settings] = await Promise.all([
    prisma.$queryRaw<{ product_id: bigint; product_title: string | null; tags: string | null }[]>`
      SELECT product_id, MAX(product_title) AS product_title, MAX(tags) AS tags FROM (
        SELECT product_id, product_title, tags, SUM(current_quantity)::int AS quantity, MIN(zero_sales_since_at) AS zero_sales_since_at
        FROM inventory_tracking
        WHERE shop = ${shop} AND monitoring_enabled = true ${searchFilter}
        GROUP BY product_id, product_title, tags
        HAVING SUM(current_quantity) > 0
           AND MIN(zero_sales_since_at) IS NOT NULL
           AND MIN(zero_sales_since_at) <= NOW() - (${thresholdDays} * INTERVAL '1 day')
      ) t
      GROUP BY product_id
      ORDER BY product_id ASC
    `,
    prisma.forecastRule.findMany({ where: { shop, enabled: true } }),
    prisma.storeSettings.findUnique({ where: { shop }, select: { digestTimezone: true } }),
  ]);

  const timeZone = settings?.digestTimezone || "UTC";
  const validPids: bigint[] = [];

  for (const r of rows) {
    const pid = r.product_id.toString();
    const seasonality = await evaluateProductSeasonality(shop, pid, r.product_title, r.tags, rules, timeZone);
    if (!seasonality.isSeasonal || !seasonality.isOffSeason) {
      validPids.push(r.product_id);
    }
  }

  const paginated = validPids.slice(skip, skip + take);
  return {
    productIds: paginated,
    total: validPids.length,
  };
}
