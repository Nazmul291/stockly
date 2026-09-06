import {
  computeStatisticalForecastFallback,
  classifyProductSeasonality,
  isMonthInSeason,
  type ProductSalesData,
} from "../app/lib/ai-forecast-engine.server";

async function runTests() {
  console.log("=== Testing Stockly AI Demand & Seasonality Engine ===\n");

  // Test 1: Intermittent / Burst Pattern (7 active days, gaps of 0s)
  const burstProduct: ProductSalesData = {
    productId: "prod_001",
    sku: "HOODIE-BLK",
    productTitle: "Heavyweight Winter Hoodie",
    currentStock: 30,
    leadTimeDays: 7,
    effectiveThreshold: 5,
    dailySalesLast30d: [
      5, 6, 7, 5, 0, 0, 0, 0, 4, 6, 8, 5, 0, 0, 0, 0, 6, 7, 8, 4, 0, 0, 0, 0, 5, 6, 7, 0, 0, 0,
    ],
  };

  const burstForecast = computeStatisticalForecastFallback(burstProduct);
  console.log("Test 1: Burst Demand Result ->", {
    pattern: burstForecast.pattern,
    dynamicVelocity: burstForecast.dynamicVelocity,
    safetyBufferDays: burstForecast.safetyBufferDays,
    predictedStockoutDays: burstForecast.predictedStockoutDays,
    recommendedReorderQty: burstForecast.recommendedReorderQty,
    insight: burstForecast.insight,
  });

  if (burstForecast.pattern !== "burst" || burstForecast.safetyBufferDays <= 0) {
    throw new Error("Test 1 Failed: Expected burst pattern with safety buffer!");
  }
  console.log("✔ Test 1 Passed: Correctly identified burst demand with safety buffer.\n");

  // Test 2: Surging Product (Sales accelerating over last 7 days)
  const surgingProduct: ProductSalesData = {
    productId: "prod_002",
    sku: "TRENDING-TEE",
    productTitle: "Summer Floral Tee",
    currentStock: 50,
    leadTimeDays: 5,
    effectiveThreshold: 10,
    dailySalesLast30d: [
      1, 1, 2, 1, 1, 2, 2, 1, 2, 2, 1, 2, 2, 3, 3, 4, 5, 6, 7, 8, 9, 10, 12, 15, 14, 16, 18, 20, 22, 25,
    ],
  };

  const surgingForecast = computeStatisticalForecastFallback(surgingProduct);
  console.log("Test 2: Surging Demand Result ->", {
    pattern: surgingForecast.pattern,
    velocityMultiplier: surgingForecast.velocityMultiplier,
    dynamicVelocity: surgingForecast.dynamicVelocity,
    insight: surgingForecast.insight,
  });

  if (surgingForecast.pattern !== "surging" || surgingForecast.velocityMultiplier <= 1.0) {
    throw new Error("Test 2 Failed: Expected surging pattern with multiplier > 1.0!");
  }
  console.log("✔ Test 2 Passed: Correctly identified sales surge & growth multiplier.\n");

  // Test 3: Seasonality Classification
  const winterClass = await classifyProductSeasonality("Men's Down Winter Puffer Jacket", ["winter", "outerwear"]);
  console.log("Test 3a: Winter Classification ->", winterClass);
  if (!winterClass.isSeasonal || winterClass.seasonName !== "Winter") {
    throw new Error("Test 3a Failed: Expected Winter classification!");
  }

  const summerClass = await classifyProductSeasonality("Beach Swimsuit Bikini", ["summer", "swimwear"]);
  console.log("Test 3b: Summer Classification ->", summerClass);
  if (!summerClass.isSeasonal || summerClass.seasonName !== "Summer") {
    throw new Error("Test 3b Failed: Expected Summer classification!");
  }
  console.log("✔ Test 3 Passed: Semantic seasonality classification works accurately.\n");

  // Test 4: Off-Season Safe Guard Validation
  // Month 7 is July (Summer). A Winter product (active months [10,11,12,1,2]) is OFF-season in July.
  const isJulyInWinter = isMonthInSeason(7, winterClass.activeMonths);
  console.log(`Test 4: Is July (Month 7) in Winter Season (${winterClass.activeMonths.join(",")})? ->`, isJulyInWinter);
  if (isJulyInWinter) {
    throw new Error("Test 4 Failed: July should NOT be in winter season!");
  }
  console.log("✔ Test 4 Passed: July correctly identified as Off-Season for Winter products (Dead-stock protected!).\n");

  console.log("🎉 ALL TESTS PASSED SUCCESSFULLY!");
}

runTests().catch((e) => {
  console.error("Test execution failed:", e);
  process.exit(1);
});
