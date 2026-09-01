import type { AdminApiContext } from "@shopify/shopify-app-react-router/server";

// Fallback rates against USD in case the external API is unreachable.
const FALLBACK_RATES_FROM_USD: Record<string, number> = {
  USD: 1,
  EUR: 0.92,
  GBP: 0.79,
  CAD: 1.36,
  AUD: 1.53,
  JPY: 154.5,
  CNY: 7.24,
  INR: 83.5,
  BDT: 119.5,
  SGD: 1.35,
  NZD: 1.66,
  CHF: 0.91,
  HKD: 7.82,
  AED: 3.67,
  SAR: 3.75,
  BRL: 5.42,
  MXN: 18.2,
};

type CachedRates = {
  baseCurrency: string;
  rates: Record<string, number>;
  fetchedAt: number;
};

// In-memory cache for exchange rates with a 1-hour TTL
const ratesCache = new Map<string, CachedRates>();
const CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour

/**
 * Fetches real-time exchange rates for a given base currency.
 * Uses open.er-api.com (100% free, no API key required, 99.99% uptime with global edge CDN).
 */
export async function getExchangeRates(baseCurrency = "USD"): Promise<Record<string, number>> {
  const base = baseCurrency.toUpperCase();
  const cached = ratesCache.get(base);
  const now = Date.now();

  if (cached && now - cached.fetchedAt < CACHE_TTL_MS) {
    return cached.rates;
  }

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4000);
    const res = await fetch(`https://open.er-api.com/v6/latest/${encodeURIComponent(base)}`, {
      signal: controller.signal,
      headers: { Accept: "application/json" },
    });
    clearTimeout(timeout);

    if (res.ok) {
      const data = (await res.json()) as { result?: string; rates?: Record<string, number> };
      if (data.result === "success" && data.rates && typeof data.rates === "object") {
        ratesCache.set(base, { baseCurrency: base, rates: data.rates, fetchedAt: now });
        return data.rates;
      }
    }
  } catch (err) {
    console.warn(`[CurrencyExchange] Failed to fetch live rates for ${base}, falling back:`, err);
  }

  // Fallback conversion using USD base relative ratios
  if (base === "USD") {
    return FALLBACK_RATES_FROM_USD;
  }

  const baseRateInUsd = FALLBACK_RATES_FROM_USD[base] || 1;
  const derived: Record<string, number> = {};
  for (const [curr, rate] of Object.entries(FALLBACK_RATES_FROM_USD)) {
    derived[curr] = rate / baseRateInUsd;
  }
  return derived;
}

export type RoundMode = "ceil" | "round" | "ceil_half" | "exact";

/**
 * Converts an amount from one currency to another with margin-safe rounding.
 */
export async function convertCurrency(
  amount: number,
  fromCurrency: string,
  toCurrency: string,
  roundMode: RoundMode = "ceil",
): Promise<{ convertedAmount: number; rate: number; rawAmount: number }> {
  const from = fromCurrency.toUpperCase().trim();
  const to = toCurrency.toUpperCase().trim();

  if (from === to || !amount || isNaN(amount)) {
    return { convertedAmount: amount || 0, rate: 1, rawAmount: amount || 0 };
  }

  const rates = await getExchangeRates(from);
  let rate = rates[to];

  if (!rate || isNaN(rate)) {
    // If target rate not found directly, derive via USD
    const usdRates = await getExchangeRates("USD");
    const fromToUsd = usdRates[from] ? 1 / usdRates[from] : 1;
    const usdToTarget = usdRates[to] || 1;
    rate = fromToUsd * usdToTarget;
  }

  const rawAmount = amount * rate;
  let convertedAmount = rawAmount;

  switch (roundMode) {
    case "ceil":
      // Round up to 2 decimal places to protect merchant margin from FX dips
      convertedAmount = Math.ceil(rawAmount * 100) / 100;
      break;
    case "ceil_half":
      // Round up to nearest 0.50 (e.g. 1.12 -> 1.50, 1.55 -> 2.00)
      convertedAmount = Math.ceil(rawAmount * 2) / 2;
      break;
    case "round":
      convertedAmount = Math.round(rawAmount * 100) / 100;
      break;
    case "exact":
      convertedAmount = Number(rawAmount.toFixed(4));
      break;
  }

  return { convertedAmount, rate, rawAmount };
}

const SHOP_CURRENCY_QUERY = `#graphql
  query getShopCurrency {
    shop {
      currencyCode
    }
  }
`;

// In-memory cache for store base currency (changes very rarely)
const shopCurrencyCache = new Map<string, { currency: string; fetchedAt: number }>();

/**
 * Resolves the primary base currency of the Shopify store (e.g. "USD", "EUR", "CAD").
 */
export async function getShopBaseCurrency(admin: AdminApiContext, shopName = "default"): Promise<string> {
  const cached = shopCurrencyCache.get(shopName);
  if (cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
    return cached.currency;
  }

  try {
    const res = await admin.graphql(SHOP_CURRENCY_QUERY);
    const json = (await res.json()) as { data?: { shop?: { currencyCode?: string } } };
    const currency = json.data?.shop?.currencyCode || "USD";
    shopCurrencyCache.set(shopName, { currency, fetchedAt: Date.now() });
    return currency;
  } catch (err) {
    console.warn("[CurrencyExchange] Failed to query shop currencyCode:", err);
    return "USD";
  }
}
