import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { getCachedSession } from "../lib/shop-cache.server";
import { canUseFeature } from "../lib/plan-limits";
import { getProductSalesHistory } from "../lib/sales-history.server";
import {
  analyzeProductDemandBatchWithGemini,
  classifyProductSeasonality,
  type ProductSalesData,
  type AIForecastPrediction,
} from "../lib/ai-forecast-engine.server";

const HISTORY_DAYS = 30;

// Simple in-memory 6-hour cache to avoid duplicate calls if user clicks refresh rapidly
const memoryCache = new Map<string, { timestamp: number; prediction: AIForecastPrediction }>();
const CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { admin, session } = await authenticate.admin(request);
  const shop = session.shop;

  const url = new URL(request.url);
  const productId = url.searchParams.get("productId");
  if (!productId) {
    return new Response(JSON.stringify({ error: "Missing productId" }), { status: 400 });
  }

  const storeSession = await getCachedSession(shop);
  if (!canUseFeature(storeSession?.plan, "demandForecast")) {
    return new Response(JSON.stringify({ error: "Enterprise feature required." }), { status: 403 });
  }

  const cacheKey = `${shop}_${productId}`;
  const cached = memoryCache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
    return new Response(JSON.stringify({ prediction: cached.prediction, cached: true }), {
      headers: { "Content-Type": "application/json" },
    });
  }

  const [rows, settings] = await Promise.all([
    prisma.inventoryTracking.findMany({
      where: { shop, productId: BigInt(productId) },
      select: {
        productTitle: true,
        sku: true,
        currentQuantity: true,
        tags: true,
        vendor: true,
      },
    }),
    prisma.storeSettings.findUnique({
      where: { shop },
      select: { supplierLeadTimeDays: true, lowStockThreshold: true },
    }),
  ]);

  if (rows.length === 0) {
    return new Response(JSON.stringify({ error: "Product not found" }), { status: 404 });
  }

  const currentQuantity = rows.reduce((sum, r) => sum + r.currentQuantity, 0);
  const productTitle = rows[0].productTitle || "Unknown Product";
  const sku = rows[0].sku || null;
  const leadTimeDays = settings?.supplierLeadTimeDays ?? 7;
  const effectiveThreshold = settings?.lowStockThreshold ?? 5;

  const salesHistory = await getProductSalesHistory(admin, productId, HISTORY_DAYS);
  const dailySalesLast30d = salesHistory.map((s) => s.units);

  const productData: ProductSalesData = {
    productId,
    sku,
    productTitle,
    currentStock: currentQuantity,
    leadTimeDays,
    effectiveThreshold,
    dailySalesLast30d,
  };

  const results = await analyzeProductDemandBatchWithGemini([productData]);
  const prediction = results.get(productId);

  if (prediction) {
    memoryCache.set(cacheKey, { timestamp: Date.now(), prediction });
  }

  const seasonality = await classifyProductSeasonality(productTitle, rows[0].tags, rows[0].vendor);

  return new Response(JSON.stringify({ prediction, seasonality, cached: false }), {
    headers: { "Content-Type": "application/json" },
  });
};

export const action = async ({ request }: ActionFunctionArgs) => {
  return loader({ request, params: {}, context: {} } as LoaderFunctionArgs);
};
