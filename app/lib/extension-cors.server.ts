import type { AdminApiContext } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";

// Admin UI extensions render in a Shopify-hosted sandbox iframe, not this
// app's own origin — every fetch() call they make to these routes is a
// genuine cross-origin request from the browser's perspective, even though
// Shopify auto-attaches the same kind of session-token Authorization header
// App Bridge uses for the embedded app's own (same-origin) fetches. Every
// response — including error responses — needs these headers, or the
// browser discards it before the extension's JS ever sees the status/body.
// "*" is safe here (rather than reflecting the request's Origin) because
// these routes never rely on cookies — auth is entirely via the bearer
// token, which "*" doesn't expose to credentialed requests.
const ALLOWED_ORIGIN_PATTERNS = [
  /^https:\/\/extensions\.shopifycdn\.com$/,
  /^https:\/\/admin\.shopify\.com$/,
  /^https:\/\/[a-z0-9-]+\.myshopify\.com$/,
  /^https:\/\/dev\.nazmulcodes\.org$/,
  /^https:\/\/stockly\.nazmulcodes\.org$/,
  /^https:\/\/kilo\.nazmulcodes\.org$/,
  /^http:\/\/localhost:\d+$/,
];

export function getCorsHeaders(request?: Request): Record<string, string> {
  const origin = request?.headers.get("origin");

  if (origin && origin !== "null") {
    const isAllowed = ALLOWED_ORIGIN_PATTERNS.some((p) => p.test(origin));
    if (isAllowed) {
      return {
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Headers": "Authorization, Content-Type, Accept, X-Requested-With, X-Shopify-Access-Token",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Credentials": "true",
        "Access-Control-Max-Age": "86400",
        Vary: "Origin",
      };
    }
  }

  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Authorization, Content-Type, Accept, X-Requested-With, X-Shopify-Access-Token",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Max-Age": "86400",
  };
}

// React Router routes a request to `loader` unless its method is one of
// POST/PUT/PATCH/DELETE (see react-router's isMutationMethod) — OPTIONS
// preflight requests land on `loader` even for POST-only routes, so every
// extension-facing route needs to export a loader that calls this first.
export function extensionCorsPreflight(request?: Request): Response {
  return new Response(null, { status: 204, headers: getCorsHeaders(request) });
}

// Thin wrapper for the three extension-facing API routes: authenticates the
// same way every other route in this app does, runs `compute()`, and always
// attaches CORS headers — including on the 401 Response authenticate.admin()
// throws for an expired session token. use-sse-data.ts has to preserve that
// 401's retry header untouched for App Bridge's patched fetch to catch it;
// there's no such convention for extensions (they manage their own token
// refresh via auth.idToken()), so this only needs to make sure the response
// is actually readable cross-origin, not preserve any particular status.
import fs from "fs";

function logToFile(msg: string) {
  try {
    fs.appendFileSync("/tmp/sidekick_auth.log", `[${new Date().toISOString()}] ${msg}\n`);
  } catch {}
}

export async function extensionJSON<T>(
  request: Request,
  compute: (ctx: { admin: AdminApiContext; shop: string }) => Promise<T>,
): Promise<Response> {
  const authHeader = request.headers.get("authorization") || "NONE";
  logToFile(`Incoming request ${request.method} ${request.url} - Auth: ${authHeader.slice(0, 30)}...`);

  try {
    const { admin, session } = await authenticate.admin(request);
    logToFile(`Auth successful for shop: ${session.shop}`);
    const data = await compute({ admin, shop: session.shop });
    return Response.json(data, { headers: getCorsHeaders(request) });
  } catch (err) {
    const corsHeaders = getCorsHeaders(request);
    if (err instanceof Response) {
      logToFile(`Auth failed with Response status ${err.status}: ${err.statusText}`);
      const headers = new Headers(err.headers);
      for (const [key, value] of Object.entries(corsHeaders)) headers.set(key, value);
      return new Response(err.body, { status: err.status, statusText: err.statusText, headers });
    }
    logToFile(`Auth failed with Error: ${err instanceof Error ? err.stack : String(err)}`);
    return Response.json(
      { error: err instanceof Error ? err.message : "Internal error" },
      { status: 500, headers: corsHeaders },
    );
  }
}
