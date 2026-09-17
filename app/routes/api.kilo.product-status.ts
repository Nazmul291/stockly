import type { LoaderFunctionArgs } from "react-router";
import { unauthenticated, authenticate } from "../shopify.server";
import { verifyKiloAuthToken } from "../lib/kilo-oauth.server";
import { getProductKiloStatus } from "../lib/kilo-sync.server";
import { extensionCorsPreflight, getCorsHeaders } from "../lib/extension-cors.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const corsHeaders = getCorsHeaders(request);

  if (request.method === "OPTIONS") {
    return extensionCorsPreflight(request);
  }

  const url = new URL(request.url);
  const productId = url.searchParams.get("productId");

  if (!productId) {
    return Response.json(
      { success: false, error: "Missing required query parameter: productId" },
      { status: 400, headers: corsHeaders }
    );
  }

  let adminClient: any = null;
  let shop = "";

  // 1. Try Shopify Admin extension session
  try {
    const auth = await authenticate.admin(request);
    adminClient = auth.admin;
    shop = auth.session.shop;
  } catch {}

  // 2. Fallback to Bearer token from Kilo
  if (!adminClient) {
    const authHeader = request.headers.get("Authorization") || "";
    const token = authHeader.replace(/^Bearer\s+/i, "").trim();
    if (token) {
      const payload = verifyKiloAuthToken(token);
      if (payload?.shop) {
        shop = payload.shop;
        const unauth = await unauthenticated.admin(shop);
        adminClient = unauth.admin;
      }
    }
  }

  if (!adminClient) {
    return Response.json({ success: false, error: "Unauthorized" }, { status: 401, headers: corsHeaders });
  }

  try {
    const status = await getProductKiloStatus(adminClient, productId);
    return Response.json(
      {
        success: true,
        shop,
        productId,
        ...status,
      },
      { headers: corsHeaders }
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return Response.json({ success: false, error: message }, { status: 500, headers: corsHeaders });
  }
};
