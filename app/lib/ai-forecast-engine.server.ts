import { generateJSONResponse, geminiEnabled } from "./gemini.server";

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
};

export type SeasonalityClassification = {
  isSeasonal: boolean;
  seasonName: string | null;
  activeMonths: number[]; // 1-12
  reason: string;
};

const FORECAST_SYSTEM_INSTRUCTION = `You are Stockly's Enterprise Inventory Demand Forecasting Engine.
Your role is to analyze 30-day time-series daily sales data for Shopify merchant products and predict future demand velocity, pattern classification, stockout risk, and safety replenishment quantities.

Key Principles:
1. Handle 'burst' (intermittent) demand intelligently: When products sell strongly for several days then dip for 3-4 days, identify this cycle rather than dragging velocity down with zero-sales days. Suggest appropriate safety_buffer_days (2-7 days).
2. Handle 'surging' products: Detect recent momentum acceleration and provide a forward-looking multiplier (> 1.0).
3. Handle 'declining' or 'dormant' products accurately.
4. Keep insights concise, actionable, and executive (1 sentence max).
Output strictly valid JSON matching the requested structure.`;

/**
 * Statistical fallback engine implementing Croston's intermittent velocity
 * heuristics and moving averages when AI is offline or rate-limited.
 */
export function computeStatisticalForecastFallback(item: ProductSalesData): AIForecastPrediction {
  const sales = item.dailySalesLast30d;
  const totalUnits = sales.reduce((sum, n) => sum + n, 0);
  const nonZeroDays = sales.filter((n) => n > 0);
  const activeDayCount = nonZeroDays.length;

  if (totalUnits === 0 || activeDayCount === 0) {
    return {
      productId: item.productId,
      dynamicVelocity: 0,
      velocityMultiplier: 1.0,
      pattern: "dormant",
      confidence: "high",
      safetyBufferDays: 0,
      predictedStockoutDays: 999,
      recommendedReorderQty: 0,
      insight: "Zero sales recorded over the past 30 days.",
    };
  }

  const standardAvgVelocity = totalUnits / Math.max(1, sales.length);
  const activeDayAvg = nonZeroDays.reduce((sum, n) => sum + n, 0) / activeDayCount;
  const dutyCycle = activeDayCount / Math.max(1, sales.length);

  // Recent 7 days vs prior 14 days momentum
  const recent7Units = sales.slice(-7).reduce((sum, n) => sum + n, 0);
  const recent7Velocity = recent7Units / 7;
  const prior14Units = sales.slice(0, 14).reduce((sum, n) => sum + n, 0);
  const prior14Velocity = prior14Units / 14;

  let pattern: AIForecastPrediction["pattern"] = "steady";
  let multiplier = 1.0;
  let safetyBufferDays = 0;
  let insight = "Consistent daily sales velocity detected.";

  if (dutyCycle < 0.65 && activeDayCount >= 3) {
    pattern = "burst";
    multiplier = 1.15;
    safetyBufferDays = Math.max(2, Math.ceil(item.leadTimeDays * 0.25));
    insight = `Intermittent burst pattern detected (${activeDayCount}/30 active days). Added +${safetyBufferDays}d safety buffer for lead time protection.`;
  } else if (recent7Velocity > prior14Velocity * 1.4 && recent7Units >= 5) {
    pattern = "surging";
    multiplier = Math.min(2.0, Math.round((recent7Velocity / Math.max(0.1, prior14Velocity)) * 100) / 100);
    safetyBufferDays = Math.max(1, Math.ceil(item.leadTimeDays * 0.15));
    insight = `Sales surging +${Math.round((multiplier - 1) * 100)}% over the last 7 days. Early replenishment recommended.`;
  } else if (prior14Velocity > recent7Velocity * 1.5 && prior14Units >= 5) {
    pattern = "declining";
    multiplier = 0.85;
    insight = "Sales velocity slowing down compared to earlier weeks.";
  }

  const dynamicVelocity = Math.max(0.01, Math.round(standardAvgVelocity * multiplier * 100) / 100);
  const stockoutDays = item.currentStock <= 0 ? 0 : Math.min(999, Math.ceil(item.currentStock / dynamicVelocity));
  const coverDays = item.leadTimeDays + safetyBufferDays;
  const targetStock = Math.ceil(dynamicVelocity * coverDays) + item.effectiveThreshold;
  const recommendedQty = Math.max(0, targetStock - item.currentStock);

  return {
    productId: item.productId,
    dynamicVelocity,
    velocityMultiplier: multiplier,
    pattern,
    confidence: "medium",
    safetyBufferDays,
    predictedStockoutDays: stockoutDays,
    recommendedReorderQty: recommendedQty,
    insight,
  };
}

/**
 * Executes a high-efficiency batched Gemini AI demand analysis for up to 50 products.
 * Falls back transparently to statistical Croston's forecasting if AI is disabled or fails.
 */
export async function analyzeProductDemandBatchWithGemini(
  items: ProductSalesData[],
): Promise<Map<string, AIForecastPrediction>> {
  const results = new Map<string, AIForecastPrediction>();
  if (items.length === 0) return results;

  // HEURISTICS-FIRST: Automatically resolve dormant (0 sales) products statistically
  // without wasting Gemini API tokens.
  const activeItems: ProductSalesData[] = [];
  for (const item of items) {
    const totalUnits = item.dailySalesLast30d.reduce((sum, n) => sum + n, 0);
    if (totalUnits === 0) {
      results.set(item.productId, computeStatisticalForecastFallback(item));
    } else {
      activeItems.push(item);
    }
  }

  if (activeItems.length === 0 || !geminiEnabled()) {
    for (const item of activeItems) {
      results.set(item.productId, computeStatisticalForecastFallback(item));
    }
    return results;
  }

  // Chunk into batches of up to 50 active items to optimize token size and response latency
  const CHUNK_SIZE = 50;
  for (let i = 0; i < activeItems.length; i += CHUNK_SIZE) {
    const chunk = activeItems.slice(i, i + CHUNK_SIZE);
    const compactPayload = chunk.map((c) => ({
      id: c.productId,
      sku: c.sku || "N/A",
      stock: c.currentStock,
      lead_time: c.leadTimeDays,
      threshold: c.effectiveThreshold,
      sales_30d: c.dailySalesLast30d,
    }));

    const prompt = `Analyze the 30-day sales time-series of these ${chunk.length} products:
${JSON.stringify(compactPayload)}

Respond with a JSON object containing an "items" array where each element has:
- "productId": string
- "dynamicVelocity": number (predicted units/day)
- "velocityMultiplier": number (e.g. 1.0, 1.25)
- "pattern": "steady" | "burst" | "surging" | "declining" | "dormant"
- "confidence": "high" | "medium" | "low"
- "safetyBufferDays": number (extra days buffer for burst/surge)
- "predictedStockoutDays": number
- "recommendedReorderQty": number
- "insight": string (1 concise sentence)`;

    try {
      const response = await generateJSONResponse<{ items: AIForecastPrediction[] }>(
        prompt,
        FORECAST_SYSTEM_INSTRUCTION,
      );

      if (response?.items && Array.isArray(response.items)) {
        for (const pred of response.items) {
          if (pred?.productId) {
            results.set(pred.productId, pred);
          }
        }
      }
    } catch (err) {
      console.warn("[AIForecastEngine] Gemini batch forecast failed, using statistical fallback:", err);
    }

    // Fill any missing items in this chunk with statistical fallback
    for (const item of chunk) {
      if (!results.has(item.productId)) {
        results.set(item.productId, computeStatisticalForecastFallback(item));
      }
    }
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

  // 2. Ambiguous semantic check via Gemini if AI is enabled and explicitly tagged with "seasonal"
  if (geminiEnabled() && combinedText.includes("seasonal")) {
    const prompt = `Classify the seasonality of this product:
Title: "${title}"
Tags: "${Array.isArray(tags) ? tags.join(", ") : tags ?? ""}"
Vendor: "${vendor ?? ""}"

Respond with JSON:
{
  "isSeasonal": boolean,
  "seasonName": string or null,
  "activeMonths": number[] (1-12),
  "reason": string
}`;

    try {
      const aiClassification = await generateJSONResponse<SeasonalityClassification>(prompt);
      if (aiClassification && typeof aiClassification.isSeasonal === "boolean") {
        return aiClassification;
      }
    } catch {
      // ignore
    }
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
