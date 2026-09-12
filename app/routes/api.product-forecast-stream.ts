import type { LoaderFunctionArgs } from "react-router";
import { authenticatedSingleShotJSON } from "../lib/sse.server";
import { getCachedSession } from "../lib/shop-cache.server";
import { canUseFeature } from "../lib/plan-limits";
import prisma from "../db.server";
import { getProductSalesHistory, buildForecastCurves } from "../lib/sales-history.server";
import { computeStockOutDays } from "../lib/velocity.server";
import {
  analyzeProductDemandBatchWithGemini,
  classifyProductSeasonality,
  type ProductSalesData,
  type AIForecastPrediction,
  type SeasonalityClassification,
} from "../lib/ai-forecast-engine.server";

const HISTORY_DAYS = 30;
const FORECAST_CACHE_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours

type ForecastStreamResult = {
  history: ReturnType<typeof buildForecastCurves>["history"];
  forecast: ReturnType<typeof buildForecastCurves>["forecast"];
  stockOutDate: string | null;
  orderByDate: string | null;
  leadTimeDays: number;
  currentQuantity: number;
  avgDailySales: number | null;
  aiPrediction: AIForecastPrediction | null;
  seasonality: SeasonalityClassification;
};

// 2-hour in-memory cache per product forecast so opening/switching product
// pages does not trigger repeated Shopify Orders GraphQL or Gemini API round-trips.
const forecastCache = new Map<string, { data: ForecastStreamResult; expiresAt: number }>();

function pruneForecastCache() {
  const now = Date.now();
  for (const [k, entry] of forecastCache) {
    if (now > entry.expiresAt) forecastCache.delete(k);
  }
}

// Single-shot, modeled on api.product-detail-stream.ts — fetched lazily by
// DemandForecastSection only once mounted (Enterprise plans only), so the
// extra Orders round-trip never blocks the main product-detail page load.
export const loader = ({ request }: LoaderFunctionArgs) => {
  const url = new URL(request.url);
  const productId = url.searchParams.get("productId");

  return authenticatedSingleShotJSON(request, async ({ admin, shop }) => {
    if (!productId) throw new Error("Missing product id.");

    const storeSession = await getCachedSession(shop);
    const plan = storeSession?.plan ?? null;
    if (!canUseFeature(plan, "demandForecast")) {
      throw new Error("Demand forecasting is an Enterprise plan feature.");
    }

    const [rows, settings] = await Promise.all([
      prisma.inventoryTracking.findMany({
        where: { shop, productId: BigInt(productId) },
        select: {
          productTitle: true,
          sku: true,
          currentQuantity: true,
          avgDailySales: true,
          manualDailySales: true,
          tags: true,
          vendor: true,
          supplier: { select: { leadTimeDays: true } },
        },
      }),
      prisma.storeSettings.findUnique({
        where: { shop },
        select: { supplierLeadTimeDays: true, lowStockThreshold: true },
      }),
    ]);
    if (rows.length === 0) throw new Error("Product not found.");

    const currentQuantity = rows.reduce((sum, r) => sum + r.currentQuantity, 0);
    const avgDailySales = rows[0].manualDailySales ?? rows[0].avgDailySales ?? null;

    // Check cache before fetching sales history or calling Gemini
    const cacheKey = `${shop}:${productId}:${currentQuantity}:${avgDailySales}`;
    const cached = forecastCache.get(cacheKey);
    if (cached && Date.now() < cached.expiresAt) {
      return cached.data;
    }

    const productTitle = rows[0].productTitle || "Product";
    const sku = rows[0].sku || null;
    const assignedLeadTime = rows[0]?.supplier?.leadTimeDays ?? null;
    const leadTimeDays = (assignedLeadTime !== null && assignedLeadTime > 0)
      ? assignedLeadTime
      : (settings?.supplierLeadTimeDays ?? 7);
    const effectiveThreshold = settings?.lowStockThreshold ?? 5;

    const salesHistory = await getProductSalesHistory(admin, productId, HISTORY_DAYS);
    const { history, forecast, stockOutDate } = buildForecastCurves(currentQuantity, avgDailySales, salesHistory);

    // Compute AI Demand Prediction & Seasonality Classification
    const dailySalesLast30d = salesHistory.map((s) => s.units);
    const productSalesData: ProductSalesData = {
      productId,
      sku,
      productTitle,
      currentStock: currentQuantity,
      leadTimeDays,
      effectiveThreshold,
      dailySalesLast30d,
    };

    const [aiMap, seasonality] = await Promise.all([
      analyzeProductDemandBatchWithGemini([productSalesData]),
      classifyProductSeasonality(productTitle, rows[0].tags, rows[0].vendor),
    ]);

    const aiPrediction = aiMap.get(productId) ?? null;

    // AI Projected Dynamic Velocity and Stockout Days are the immutable single source of truth
    const hasManual = rows[0].manualDailySales !== null && rows[0].manualDailySales !== undefined;
    const effectiveVelocity = hasManual ? rows[0].manualDailySales : (aiPrediction?.dynamicVelocity ?? avgDailySales);
    const effectiveStockoutDays = hasManual
      ? (effectiveVelocity ? computeStockOutDays(currentQuantity, effectiveVelocity) : null)
      : (aiPrediction?.predictedStockoutDays ?? (effectiveVelocity ? computeStockOutDays(currentQuantity, effectiveVelocity) : null));

    // Dynamic Reorder By Date calculation: Today + Math.max(0, Days Left - Lead Time)
    const orderByDate = (() => {
      if (effectiveStockoutDays === null || effectiveStockoutDays === undefined) return null;
      const daysUntilOrder = Math.max(0, effectiveStockoutDays - leadTimeDays);
      const d = new Date();
      d.setDate(d.getDate() + daysUntilOrder);
      return d.toISOString().slice(0, 10);
    })();

    // Persist the AI projected dynamic velocity as the single source of truth in the DB
    // so the Products table, rollups, and subsequent loads display the exact same numbers
    if (aiPrediction && !hasManual) {
      await prisma.inventoryTracking.updateMany({
        where: { shop, productId: BigInt(productId) },
        data: {
          avgDailySales: aiPrediction.dynamicVelocity,
          stockOutDays: effectiveStockoutDays,
          velocityUpdatedAt: new Date(),
        },
      }).catch((err) => {
        console.error("[api.product-forecast-stream] Failed to persist AI velocity to DB:", err);
      });
    }

    const result: ForecastStreamResult = {
      history,
      forecast,
      stockOutDate,
      orderByDate,
      leadTimeDays,
      currentQuantity,
      avgDailySales: effectiveVelocity,
      aiPrediction,
      seasonality,
    };

    if (forecastCache.size > 200) pruneForecastCache();
    forecastCache.set(cacheKey, { data: result, expiresAt: Date.now() + FORECAST_CACHE_TTL_MS });

    return result;
  });
};

