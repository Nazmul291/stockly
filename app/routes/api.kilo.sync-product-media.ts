import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { unauthenticated, authenticate } from "../shopify.server";
import { verifyKiloAuthToken } from "../lib/kilo-oauth.server";
import { applyKiloMediaOptimization } from "../lib/kilo-sync.server";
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

  // 1. Try Bearer token from Kilo (HMAC-SHA256 JWT)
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

  // 2. Fallback to Shopify Admin session (e.g. called from extension or admin)
  if (!adminClient) {
    try {
      const auth = await authenticate.admin(request);
      adminClient = auth.admin;
      shop = auth.session.shop;
    } catch {}
  }

  if (!adminClient) {
    return Response.json(
      { success: false, error: "Unauthorized: Invalid or expired Kilo session token" },
      { status: 401, headers: corsHeaders }
    );
  }

  try {
    const body = await request.json();
    const {
      productId,
      mode = "replace",
      optimizedImages = [],
      savingsPercent = 0,
      totalOriginalBytes,
      totalOptimizedBytes,
    } = body;

    if (!productId) {
      return Response.json(
        { success: false, error: "Missing required parameter: productId" },
        { status: 400, headers: corsHeaders }
      );
    }

    if (!Array.isArray(optimizedImages) || optimizedImages.length === 0) {
      return Response.json(
        { success: false, error: "No optimized images provided" },
        { status: 400, headers: corsHeaders }
      );
    }

    const hasInvalidImage = optimizedImages.some(
      (img: any) => !img || (!img.url && !img.base64)
    );
    if (hasInvalidImage) {
      return Response.json(
        {
          success: false,
          error: "Each image in 'optimizedImages' must provide either a 'base64' data string or an accessible 'url'",
        },
        { status: 400, headers: corsHeaders }
      );
    }

    const result = await applyKiloMediaOptimization(adminClient, productId, {
      mode: mode === "keep_both" ? "keep_both" : "replace",
      optimizedImages,
      savingsPercent: Number(savingsPercent) || 0,
      totalOriginalBytes: totalOriginalBytes ? Number(totalOriginalBytes) : undefined,
      totalOptimizedBytes: totalOptimizedBytes ? Number(totalOptimizedBytes) : undefined,
    });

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
