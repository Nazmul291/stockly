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
  | "Daraz"
  | "DHgate"
  | "CJ Dropshipping"
  | "Made-in-China"
  | "Etsy"
  | "Target"
  | "Costco"
  | "Other"
  | (string & {});

export const PLATFORM_OPTIONS: string[] = [
  "AliExpress",
  "Alibaba",
  "1688",
  "Amazon",
  "Taobao",
  "Temu",
  "eBay",
  "Walmart",
  "Shein",
  "Daraz",
  "DHgate",
  "CJ Dropshipping",
  "Made-in-China",
  "Etsy",
  "Target",
  "Costco",
  "Other",
];

export const PLATFORM_THEME: Record<string, { bg: string; color: string; border: string }> = {
  AliExpress:        { bg: "#fef2f2", color: "#dc2626", border: "#fecaca" },
  Alibaba:           { bg: "#fff7ed", color: "#ea580c", border: "#fed7aa" },
  "1688":            { bg: "#fff7ed", color: "#c2410c", border: "#ffedd5" },
  Amazon:            { bg: "#fffbeb", color: "#d97706", border: "#fde68a" },
  Taobao:            { bg: "#fff1f2", color: "#e11d48", border: "#ffe4e6" },
  Temu:              { bg: "#fff7ed", color: "#d97706", border: "#fed7aa" },
  eBay:              { bg: "#eff6ff", color: "#2563eb", border: "#bfdbfe" },
  Walmart:           { bg: "#f0fdf4", color: "#16a34a", border: "#bbf7d0" },
  Shein:             { bg: "#faf5ff", color: "#9333ea", border: "#e9d5ff" },
  Daraz:             { bg: "#fff7ed", color: "#ea580c", border: "#fed7aa" },
  DHgate:            { bg: "#fff7ed", color: "#c2410c", border: "#fed7aa" },
  "CJ Dropshipping": { bg: "#ecfdf5", color: "#047857", border: "#a7f3d0" },
  "Made-in-China":   { bg: "#eff6ff", color: "#1d4ed8", border: "#bfdbfe" },
  Etsy:              { bg: "#fff7ed", color: "#d97706", border: "#fed7aa" },
  Target:            { bg: "#fef2f2", color: "#dc2626", border: "#fecaca" },
  Costco:            { bg: "#eff6ff", color: "#1d4ed8", border: "#bfdbfe" },
  Other:             { bg: "#f1f5f9", color: "#334155", border: "#cbd5e1" },
};

/**
 * Extracts the clean domain name (e.g., 'daraz.com.bd', 'dhgate.com', 'factory-direct.co.uk') from a hostname.
 */
export function extractCleanDomain(hostname: string): string {
  const clean = hostname.toLowerCase().replace(/^www\./i, "");
  const parts = clean.split(".");
  if (parts.length >= 3) {
    const sld = parts[parts.length - 2];
    const tld = parts[parts.length - 1];
    // If second-to-last part is a common second-level domain (com, co, net, org, edu, gov, ac, etc.)
    // and the last part is a 2-letter country code (bd, uk, in, pk, au, jp, etc.)
    const commonSlds = new Set(["com", "co", "net", "org", "edu", "gov", "ac", "biz", "info", "gen"]);
    if (commonSlds.has(sld) && tld.length === 2) {
      return parts.slice(-3).join(".");
    }
  }
  if (parts.length >= 2) {
    return parts.slice(-2).join(".");
  }
  return clean;
}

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

// File extensions that represent media or documents rather than product pages
export const IGNORED_MEDIA_DOC_EXTENSIONS = new Set([
  // Images
  "jpg", "jpeg", "png", "gif", "webp", "svg", "bmp", "ico", "tiff", "avif",
  // Video / Audio
  "mp4", "mov", "avi", "webm", "mkv", "wmv", "m4v", "flv", "mp3", "wav", "ogg", "aac",
  // Documents / Archives / Assets
  "pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "csv", "txt", "rtf",
  "zip", "rar", "7z", "tar", "gz", "json", "xml", "js", "css",
]);

/**
 * Returns true if a URL points to a static media file, video, or document instead of an e-commerce product page.
 */
export function isMediaOrDocumentUrl(rawUrl: string): boolean {
  if (!rawUrl || typeof rawUrl !== "string") return false;
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;

  try {
    const formatted = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const url = new URL(formatted);
    const pathname = url.pathname.toLowerCase();

    // 1. Check file extension at end of path (before query params)
    const lastSlash = pathname.lastIndexOf("/");
    const filename = lastSlash !== -1 ? pathname.slice(lastSlash + 1) : pathname;
    const lastDot = filename.lastIndexOf(".");
    if (lastDot !== -1) {
      const ext = filename.slice(lastDot + 1).split(/[?#]/)[0].toLowerCase();
      if (IGNORED_MEDIA_DOC_EXTENSIONS.has(ext)) {
        return true;
      }
    }

    // 2. Check known static asset / image CDNs
    const host = url.hostname.toLowerCase();
    if (host.includes("cdn.shopify.com") && (pathname.includes("/files/") || pathname.includes("/products/"))) {
      return true;
    }
    if (host.includes("alicdn.com") || host.includes("images-amazon.com") || host.includes("m.media-amazon.com")) {
      return true;
    }

    return false;
  } catch {
    return false;
  }
}

/**
 * Parses, cleans, and canonicalizes an e-commerce platform product URL.
 * Automatically removes tracking, session, and affiliate query parameters.
 * Rejects media, video, or document URLs.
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

  // Reject static media files, videos, and document downloads
  if (isMediaOrDocumentUrl(trimmed)) {
    return { cleanUrl: "", detectedPlatform: null, platformLabel: "" };
  }

  let formatted = trimmed;
  if (!/^https?:\/\//i.test(formatted)) {
    formatted = `https://${formatted}`;
  }

  try {
    const url = new URL(formatted);
    const host = url.hostname.toLowerCase();

    // Reject internal browser / script schemes
    if (!["http:", "https:"].includes(url.protocol.toLowerCase())) {
      return { cleanUrl: "", detectedPlatform: null, platformLabel: "" };
    }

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
    else if (host.includes("daraz.")) detectedPlatform = "Daraz";
    else if (host.includes("dhgate.")) detectedPlatform = "DHgate";
    else if (host.includes("cjdropshipping.")) detectedPlatform = "CJ Dropshipping";
    else if (host.includes("made-in-china.")) detectedPlatform = "Made-in-China";
    else if (host.includes("etsy.")) detectedPlatform = "Etsy";
    else if (host.includes("target.")) detectedPlatform = "Target";
    else if (host.includes("costco.")) detectedPlatform = "Costco";
    else {
      detectedPlatform = extractCleanDomain(host) || "Other";
    }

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
