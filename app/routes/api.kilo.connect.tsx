import type { LoaderFunctionArgs } from "react-router";
import { redirect } from "react-router";
import { authenticate } from "../shopify.server";
import { getKiloConnectUrl } from "../lib/kilo-oauth.server";
import { getCachedSession } from "../lib/shop-cache.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const storeSession = await getCachedSession(shop);

  const kiloUrl = getKiloConnectUrl({
    shop,
    name: storeSession?.shop,
    email: storeSession?.email,
    plan: storeSession?.plan,
  });

  return redirect(kiloUrl);
};
