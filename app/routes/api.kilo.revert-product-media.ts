import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { unauthenticated, authenticate } from "../shopify.server";
import { verifyKiloAuthToken } from "../lib/kilo-oauth.server";
import { revertKiloMediaOptimization } from "../lib/kilo-sync.server";
import { extensionCorsPreflight, getCorsHeaders } from "../lib/extension-cors.server";

export const loader = ({ request }: LoaderFunctionArgs) => {
  if (request.method === "OPTIONS") return extensionCorsPreflight(request);
  return new Response("Method Not Allowed", { status: 405, headers: getCorsHeaders(request) });
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const corsHeaders = getCorsHeaders(request);

  if (request.method === "OPTIONS") {
    return extensionCorsPreflight(request);
  }

  if (request.method !== "POST") {
    return Response.json({ success: false, error: "Method not allowed" }, { status: 405, headers: corsHeaders });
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
    const body = await request.json();
    const { productId } = body;

    if (!productId) {
      return Response.json(
        { success: false, error: "Missing required parameter: productId" },
        { status: 400, headers: corsHeaders }
      );
    }

    const result = await revertKiloMediaOptimization(adminClient, productId);

    return Response.json(
      {
        shop,
        productId,
        ...result,
      },
      { headers: corsHeaders }
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return Response.json({ success: false, error: message }, { status: 500, headers: corsHeaders });
  }
};
