import { computeKinematicMetrics, type KinematicMetrics } from "./kinematic-forecast";

export type ProductSalesData = {
  productId: string;
  sku: string | null;
  productTitle: string;
  currentStock: number;
  leadTimeDays: number;
  effectiveThreshold: number;
  dailySalesLast30d: number[];
};

export type AIForecastPrediction = {
  productId: string;
  dynamicVelocity: number;
  velocityMultiplier: number;
  pattern: "steady" | "burst" | "surging" | "declining" | "dormant";
  confidence: "high" | "medium" | "low";
  safetyBufferDays: number;
  predictedStockoutDays: number;
  recommendedReorderQty: number;
  insight: string;
  acceleration?: number;
  baselineVelocity?: number;
};

export type SeasonalityClassification = {
  isSeasonal: boolean;
  seasonName: string | null;
  activeMonths: number[]; // 1-12
  reason: string;
};

/**
 * Pure Kinematic Demand Forecasting Engine (Calculus dv/dt & d²v/dt²).
 * Replaces external LLM calls with instant, zero-cost deterministic mathematics.
 */
export function computeKinematicForecast(item: ProductSalesData): AIForecastPrediction {
  const metrics: KinematicMetrics = computeKinematicMetrics(
    item.dailySalesLast30d,
    item.currentStock,
    item.leadTimeDays,
    item.effectiveThreshold,
  );

  return {
    productId: item.productId,
    dynamicVelocity: metrics.dynamicVelocity,
    velocityMultiplier: metrics.velocityMultiplier,
    pattern: metrics.pattern,
    confidence: metrics.confidence,
    safetyBufferDays: metrics.safetyBufferDays,
    predictedStockoutDays: metrics.predictedStockoutDays,
    recommendedReorderQty: metrics.recommendedReorderQty,
    insight: metrics.insight,
    acceleration: metrics.acceleration,
    baselineVelocity: metrics.baselineVelocity,
  };
}

/**
 * Backward-compatible alias for existing callers.
 */
export function computeStatisticalForecastFallback(item: ProductSalesData): AIForecastPrediction {
  return computeKinematicForecast(item);
}

/**
 * High-efficiency batched demand analysis.
 * Runs 100% locally via Kinematic Calculus in microseconds with $0 API expense.
 */
export async function analyzeProductDemandBatchWithGemini(
  items: ProductSalesData[],
): Promise<Map<string, AIForecastPrediction>> {
  const results = new Map<string, AIForecastPrediction>();
  for (const item of items) {
    results.set(item.productId, computeKinematicForecast(item));
  }
  return results;
}


/**
 * Semantic Seasonality Classifier
 * Fast heuristic classification with AI fallback for ambiguous products.
 */
export async function classifyProductSeasonality(
  title: string,
  tags: string | string[] | null,
  vendor?: string | null,
): Promise<SeasonalityClassification> {
  const combinedText = `${title} ${Array.isArray(tags) ? tags.join(" ") : tags ?? ""} ${vendor ?? ""}`.toLowerCase();

  // 1. Fast Regex Heuristics
  const winterKeywords = ["winter", "jacket", "coat", "hoodie", "sweater", "fleece", "beanie", "snow", "scarf", "thermal"];
  const summerKeywords = ["summer", "swimwear", "bikini", "swimsuit", "beach", "sunglasses", "shorts", "tank top", "sunscreen", "sandals"];
  const holidayKeywords = ["christmas", "xmas", "holiday", "halloween", "santa", "easter", "valentine", "festive", "bfcm", "black friday"];
  const springKeywords = ["spring", "raincoat", "umbrella", "floral"];

  if (winterKeywords.some((w) => combinedText.includes(w))) {
    return {
      isSeasonal: true,
      seasonName: "Winter",
      activeMonths: [10, 11, 12, 1, 2], // Oct - Feb
      reason: "Classified as Winter seasonal apparel based on product keywords.",
    };
  }

  if (summerKeywords.some((w) => combinedText.includes(w))) {
    return {
      isSeasonal: true,
      seasonName: "Summer",
      activeMonths: [5, 6, 7, 8], // May - Aug
      reason: "Classified as Summer seasonal product based on product keywords.",
    };
  }

  if (holidayKeywords.some((w) => combinedText.includes(w))) {
    return {
      isSeasonal: true,
      seasonName: "Holiday / Festive",
      activeMonths: [10, 11, 12], // Oct - Dec
      reason: "Classified as Holiday seasonal merchandise based on event keywords.",
    };
  }

  if (springKeywords.some((w) => combinedText.includes(w))) {
    return {
      isSeasonal: true,
      seasonName: "Spring",
      activeMonths: [3, 4, 5], // Mar - May
      reason: "Classified as Spring seasonal merchandise.",
    };
  }

  const autumnKeywords = ["autumn", "fall", "halloween", "thanksgiving"];
  if (autumnKeywords.some((w) => combinedText.includes(w))) {
    return {
      isSeasonal: true,
      seasonName: "Autumn / Fall",
      activeMonths: [9, 10, 11], // Sep - Nov
      reason: "Classified as Autumn / Fall seasonal merchandise.",
    };
  }

  if (combinedText.includes("seasonal")) {
    return {
      isSeasonal: true,
      seasonName: "Seasonal",
      activeMonths: [10, 11, 12, 1], // Q4 holiday & peak seasonal
      reason: "Classified as Seasonal merchandise from tags/title.",
    };
  }

  return {
    isSeasonal: false,
    seasonName: null,
    activeMonths: [],
    reason: "Standard evergreen product with year-round demand.",
  };
}

/**
 * Checks if a given month (1-12) falls within an active seasonal window.
 */
export function isMonthInSeason(month: number, activeMonths: number[]): boolean {
  if (!activeMonths || activeMonths.length === 0) return true;
  return activeMonths.includes(month);
}
