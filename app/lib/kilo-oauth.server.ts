import crypto from "crypto";

export interface KiloTokenPayload {
  shop: string;
  name?: string | null;
  email?: string | null;
  plan?: string | null;
  source: "stockly";
  iat: number;
  exp: number;
}

function base64UrlEncode(str: string): string {
  return Buffer.from(str)
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

/**
 * Mints an HMAC-SHA256 signed JWT token for single sign-on handoff to Kilo (kilo.nazmulcodes.org).
 * Signed with the app's SHOPIFY_API_SECRET.
 */
export function mintKiloAuthToken(params: {
  shop: string;
  name?: string | null;
  email?: string | null;
  plan?: string | null;
  ttlSeconds?: number;
}): string {
  const secret = process.env.SHOPIFY_API_SECRET || "kilo-stockly-shared-secret";
  const now = Math.floor(Date.now() / 1000);
  const ttl = params.ttlSeconds ?? 86400; // 24 hours validity for active working sessions

  const header = {
    alg: "HS256",
    typ: "JWT",
  };

  const payload: KiloTokenPayload = {
    shop: params.shop,
    name: params.name ?? null,
    email: params.email ?? null,
    plan: params.plan ?? null,
    source: "stockly",
    iat: now,
    exp: now + ttl,
  };

  const encodedHeader = base64UrlEncode(JSON.stringify(header));
  const encodedPayload = base64UrlEncode(JSON.stringify(payload));
  const dataToSign = `${encodedHeader}.${encodedPayload}`;

  const signature = crypto
    .createHmac("sha256", secret)
    .update(dataToSign)
    .digest("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");

  return `${dataToSign}.${signature}`;
}

/**
 * Builds the complete redirection URL to authenticate into Kilo Image Optimization.
 */
export function getKiloConnectUrl(params: {
  shop: string;
  name?: string | null;
  email?: string | null;
  plan?: string | null;
}): string {
  const token = mintKiloAuthToken({
    shop: params.shop,
    name: params.name,
    email: params.email,
    plan: params.plan,
  });

  const kiloBaseUrl = (process.env.KILO_APP_URL || "https://kilo.nazmulcodes.org").replace(/\/+$/, "");
  const url = new URL(`${kiloBaseUrl}/auth/shopify`);
  url.searchParams.set("shop", params.shop);
  url.searchParams.set("token", token);
  url.searchParams.set("source", "stockly");
  return url.toString();
}

/**
 * Validates HMAC-SHA256 signed JWT token from Kilo requests.
 */
export function verifyKiloAuthToken(token: string): KiloTokenPayload | null {
  if (!token) return null;

  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;

    const [headerB64, payloadB64, signature] = parts;
    const secret = process.env.SHOPIFY_API_SECRET || "kilo-stockly-shared-secret";
    const dataToSign = `${headerB64}.${payloadB64}`;

    const expectedSignature = crypto
      .createHmac("sha256", secret)
      .update(dataToSign)
      .digest("base64")
      .replace(/=/g, "")
      .replace(/\+/g, "-")
      .replace(/\//g, "_");

    if (
      signature.length !== expectedSignature.length ||
      !crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expectedSignature))
    ) {
      return null;
    }

    const payloadJson = Buffer.from(payloadB64, "base64").toString("utf8");
    const payload = JSON.parse(payloadJson) as KiloTokenPayload;

    const now = Math.floor(Date.now() / 1000);
    if (payload.exp && payload.exp < now) {
      return null; // Expired
    }

    return payload;
  } catch {
    return null;
  }
}
