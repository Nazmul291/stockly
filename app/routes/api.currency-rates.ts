import type { LoaderFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import { getExchangeRates, getShopBaseCurrency } from "../lib/currency-exchange.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { admin, session } = await authenticate.admin(request);
  const shop = session.shop;

  const url = new URL(request.url);
  const baseParam = url.searchParams.get("base");

  const shopCurrency = await getShopBaseCurrency(admin, shop);
  const baseCurrency = baseParam ? baseParam.toUpperCase() : shopCurrency;
  const rates = await getExchangeRates(baseCurrency);

  return Response.json({
    success: true,
    shopCurrency,
    baseCurrency,
    rates,
    timestamp: Date.now(),
  });
};
