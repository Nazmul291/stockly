export type PlatformOption =
  | "AliExpress"
  | "Alibaba"
  | "1688"
  | "Amazon"
  | "Taobao"
  | "Temu"
  | "eBay"
  | "Walmart"
  | "Shein"
  | "Other";

export const PLATFORM_OPTIONS: PlatformOption[] = [
  "AliExpress",
  "Alibaba",
  "1688",
  "Amazon",
  "Taobao",
  "Temu",
  "eBay",
  "Walmart",
  "Shein",
  "Other",
];

export const PLATFORM_THEME: Record<string, { bg: string; color: string; border: string }> = {
  AliExpress: { bg: "#fef2f2", color: "#dc2626", border: "#fecaca" },
  Alibaba:    { bg: "#fff7ed", color: "#ea580c", border: "#fed7aa" },
  "1688":     { bg: "#fff7ed", color: "#c2410c", border: "#ffedd5" },
  Amazon:     { bg: "#fffbeb", color: "#d97706", border: "#fde68a" },
  Taobao:     { bg: "#fff1f2", color: "#e11d48", border: "#ffe4e6" },
  Temu:       { bg: "#fff7ed", color: "#d97706", border: "#fed7aa" },
  eBay:       { bg: "#eff6ff", color: "#2563eb", border: "#bfdbfe" },
  Walmart:    { bg: "#f0fdf4", color: "#16a34a", border: "#bbf7d0" },
  Shein:      { bg: "#faf5ff", color: "#9333ea", border: "#e9d5ff" },
  Other:      { bg: "#f3f4f6", color: "#4b5563", border: "#e5e7eb" },
};

// Tracking and affiliate query parameters to strip across all platforms
const TRACKING_QUERY_PARAMS = new Set([
  // General & Ad trackers
  "utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content",
  "fbclid", "gclid", "dclid", "msclkid", "ttclid", "twclid", "wbraid", "gbraid",
  "ref", "ref_", "referrer", "aff_fcid", "aff_fsk", "aff_platform", "aff_trace_key",
  // AliExpress trackers
  "spm", "scm", "tracelog", "pdp_npi", "pdp_ext_f", "sourceType", "algo_pvid",
  "algo_exp_id", "btsid", "ws_ab_test", "sku_id", "_rand", "spreadType",
  // Alibaba trackers
  "src", "track", "lead", "cna",
  // Amazon trackers
  "keywords", "qid", "sr", "crid", "sprefix", "dib", "dib_tag",
  // Generic pagination / session junk
  "_t", "timestamp", "session_id", "sid",
]);

/**
 * Parses, cleans, and canonicalizes an e-commerce platform product URL.
 * Automatically removes tracking, session, and affiliate query parameters.
 */
export function cleanPlatformUrl(rawUrl: string): {
  cleanUrl: string;
  detectedPlatform: PlatformOption | null;
  platformLabel: string;
} {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { cleanUrl: "", detectedPlatform: null, platformLabel: "" };
  }

  let formatted = trimmed;
  if (!/^https?:\/\//i.test(formatted)) {
    formatted = `https://${formatted}`;
  }

  try {
    const url = new URL(formatted);
    const host = url.hostname.toLowerCase();

    // 1. Detect platform from hostname
    let detectedPlatform: PlatformOption | null = null;
    if (host.includes("aliexpress.")) detectedPlatform = "AliExpress";
    else if (host.includes("alibaba.")) detectedPlatform = "Alibaba";
    else if (host.includes("1688.")) detectedPlatform = "1688";
    else if (host.includes("amazon.")) detectedPlatform = "Amazon";
    else if (host.includes("taobao.")) detectedPlatform = "Taobao";
    else if (host.includes("temu.")) detectedPlatform = "Temu";
    else if (host.includes("ebay.")) detectedPlatform = "eBay";
    else if (host.includes("walmart.")) detectedPlatform = "Walmart";
    else if (host.includes("shein.")) detectedPlatform = "Shein";
    else detectedPlatform = "Other";

    // 2. Specific platform path cleanups
    if (detectedPlatform === "AliExpress") {
      // Keep only /item/<id>.html path
      const itemMatch = url.pathname.match(/\/item\/(\d+)\.html/i);
      if (itemMatch) {
        return {
          cleanUrl: `https://${url.hostname}/item/${itemMatch[1]}.html`,
          detectedPlatform: "AliExpress",
          platformLabel: "AliExpress",
        };
      }
    } else if (detectedPlatform === "Amazon") {
      // Keep canonical /dp/<asin> path
      const asinMatch = url.pathname.match(/\/(?:dp|gp\/product)\/([A-Z0-9]{10})/i);
      if (asinMatch) {
        return {
          cleanUrl: `https://${url.hostname}/dp/${asinMatch[1]}`,
          detectedPlatform: "Amazon",
          platformLabel: "Amazon",
        };
      }
    }

    // 3. Generic query param cleaning
    const paramsToDelete: string[] = [];
    url.searchParams.forEach((_, key) => {
      const lowerKey = key.toLowerCase();
      if (TRACKING_QUERY_PARAMS.has(lowerKey) || lowerKey.startsWith("utm_") || lowerKey.startsWith("spm_")) {
        paramsToDelete.push(key);
      }
    });

    for (const key of paramsToDelete) {
      url.searchParams.delete(key);
    }

    // Clean hash if empty or tracking
    if (url.hash && (url.hash.startsWith("#utm") || url.hash.startsWith("#ref"))) {
      url.hash = "";
    }

    const cleanResult = url.toString().replace(/\/+$/, "");
    return {
      cleanUrl: cleanResult,
      detectedPlatform,
      platformLabel: detectedPlatform || "Platform / Marketplace",
    };
  } catch {
    // If URL parsing fails, return trimmed string
    return {
      cleanUrl: trimmed,
      detectedPlatform: null,
      platformLabel: "",
    };
  }
}
