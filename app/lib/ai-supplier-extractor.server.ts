import type { AdminApiContext } from "@shopify/shopify-app-react-router/server";
import { generateJSONResponse, generateJSONResponseWithUsage, geminiEnabled } from "./gemini.server";
import { cleanPlatformUrl, type PlatformOption } from "./platform-orders";

export type CandidatePlatformUrl = {
  url: string;
  platformName?: string | null;
  label?: string;
};

export type ExtractedSupplierData = {
  name: string;
  email?: string | null;
  phone?: string | null;
  leadTimeDays?: number | null;
  contactName?: string | null;
  website?: string | null;
  platformUrl?: string | null;
  platformName?: string | null;
  candidateUrls?: CandidatePlatformUrl[];
  paymentTerms?: string | null;
  notes?: string | null;
};

export type ExtractedSupplierResult = {
  success: boolean;
  hasSupplier: boolean;
  confidence: number;
  matchedMetafields: Array<{ namespace: string; key: string; value: string }>;
  supplier: ExtractedSupplierData | null;
  explanation: string;
  remainingCredits?: number;
  creditsUsed?: number;
  creditsPercentUsed?: number;
  usedAi?: boolean;
  tokensConsumed?: number;
  error?: string;
};

export type MetafieldExtractionResult = ExtractedSupplierResult;

type ProductMetafieldsQueryResponse = {
  data?: {
    product: {
      id: string;
      title: string;
      vendor: string | null;
      descriptionHtml?: string | null;
      metafields: {
        edges: Array<{
          node: {
            id: string;
            namespace: string;
            key: string;
            type: string;
            value: string;
            description: string | null;
          };
        }>;
      };
    } | null;
  };
  errors?: Array<{ message: string }>;
};

const PRODUCT_ALL_METAFIELDS_QUERY = `#graphql
  query getProductMetafields($id: ID!) {
    product(id: $id) {
      id
      title
      vendor
      descriptionHtml
      metafields(first: 50) {
        edges {
          node {
            id
            namespace
            key
            type
            value
            description
          }
        }
      }
    }
  }
`;

const EXTRACTION_SYSTEM_INSTRUCTION = `
You are an expert e-commerce inventory and supply chain assistant.
Your task is to analyze Shopify product metadata and metafields to accurately identify and extract Supplier / Vendor / Manufacturer / Sourcing Platform information.

Rules:
1. Examine all provided metafields (namespace, key, value, description) as well as the product's title, default vendor, and description.
2. Look for explicit or implicit supplier & sourcing data:
   - Sourcing Platform Product URL or link (e.g. from keys like 'product', 'product_url', 'source_url', 'supplier_url', 'vendor_link', 'url', 'link', 'item_url', 'aliexpress', etc., or any value containing an HTTP/HTTPS URL).
   - CRITICAL URL FILTER RULE: Do NOT extract media or document asset URLs (e.g. ending in .jpg, .jpeg, .png, .webp, .svg, .mp4, .mov, .pdf, .docx, .xls, or files from cdn.shopify.com). Only extract actual e-commerce product sourcing/purchasing page links (e.g., AliExpress, Alibaba, 1688, Amazon, Taobao, Temu, eBay, Shein, Walmart, or supplier vendor product pages).
   - If multiple valid product sourcing URLs are found in metafields or description, list all of them in "candidateUrls": [ { "url": string, "platformName": string | null } ], and pick the primary/best one for "platformUrl".
   - If a URL is found, extract it into "platformUrl" (or "website"), and set "platformName" to the detected platform (e.g. 'AliExpress', 'Alibaba', '1688', 'Amazon', 'Taobao', 'Temu', 'Other').
   - Supplier Company Name (e.g. from keys like 'supplier_name', 'vendor_details', 'manufacturer', 'source_factory', or JSON values). If no explicit supplier name is provided but a product URL or platform URL is found, name the supplier after the platform (e.g. "AliExpress Supplier", "Alibaba Supplier", or the product's vendor name) rather than leaving it empty.
   - Contact Person Name, Email, Phone number, Supplier lead time (days), Payment terms, Notes.
3. Even if only a product sourcing URL is present in the metafields, set "hasSupplier": true with high confidence (0.9 - 1.0).
4. CRITICAL DEDUPLICATION RULE:
   - Do NOT return duplicate metafields or multiple entries with the exact same value or URL in "matchedMetafields".
   - Pick ONLY ONE distinct, canonical metafield per unique link/value (maximum 3 total distinct metafields).
   - Never output repetitive or redundant entries in "matchedMetafields".
5. Return strict JSON matching this exact structure:
{
  "hasSupplier": boolean,
  "confidence": number, // 0.0 to 1.0
  "matchedMetafields": [ { "namespace": string, "key": string, "value": string } ], // Include only distinct, non-duplicate matching metafields (up to 3)
  "supplier": {
    "name": string,
    "email": string | null,
    "phone": string | null,
    "leadTimeDays": number | null,
    "contactName": string | null,
    "website": string | null,
    "platformUrl": string | null,
    "platformName": string | null,
    "candidateUrls": [ { "url": string, "platformName": string | null } ],
    "paymentTerms": string | null,
    "notes": string | null
  } | null,
  "explanation": string
}
`;

function dedupeMatchedMetafields(
  items: Array<{ namespace: string; key: string; value: string }>,
): Array<{ namespace: string; key: string; value: string }> {
  const seenValues = new Set<string>();
  const seenKeys = new Set<string>();
  const result: Array<{ namespace: string; key: string; value: string }> = [];

  for (const m of items) {
    if (!m || !m.value) continue;
    const normVal = m.value.trim().toLowerCase();
    const keyId = `${m.namespace}:${m.key}`.toLowerCase();

    // If we've already matched this exact value/URL or this exact namespace:key, skip duplicate
    if (seenValues.has(normVal) || seenKeys.has(keyId)) continue;

    seenValues.add(normVal);
    seenKeys.add(keyId);
    result.push({
      namespace: m.namespace,
      key: m.key,
      value: m.value,
    });
  }

  return result.slice(0, 3);
}

function findDirectSupplierData(
  product: { title: string; vendor: string | null; descriptionHtml?: string | null },
  rawMetafields: Array<{ namespace: string; key: string; type: string; value: string; description: string | null }>,
): {
  matchedMetafields: Array<{ namespace: string; key: string; value: string }>;
  supplier: ExtractedSupplierData | null;
} | null {
  const urlRegex = /(https?:\/\/[^\s"'<>]+)/gi;
  const emailRegex = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,7}\b/gi;
  const matchedMetafields: Array<{ namespace: string; key: string; value: string }> = [];
  let foundUrl: string | null = null;
  let foundPlatform: PlatformOption | null = null;
  let foundSupplierName: string | null = null;
  let foundEmail: string | null = null;
  let foundPhone: string | null = null;
  let foundContactName: string | null = null;
  let foundWebsite: string | null = null;
  let foundLeadTime: number | null = null;
  let foundTerms: string | null = null;
  let foundNotes: string | null = null;

  const addMatchedMetafield = (item: { namespace: string; key: string; value: string }) => {
    const normVal = item.value.trim().toLowerCase();
    const keyId = `${item.namespace}:${item.key}`.toLowerCase();
    const exists = matchedMetafields.some(
      (m) =>
        m.value.trim().toLowerCase() === normVal ||
        `${m.namespace}:${m.key}`.toLowerCase() === keyId,
    );
    if (!exists) {
      matchedMetafields.push(item);
    }
  };

  const candidateUrlsMap = new Map<string, { url: string; platformName: PlatformOption | null }>();

  const registerCandidateUrl = (
    rawCandidate: string,
    metaSource?: { namespace: string; key: string; value: string },
  ) => {
    if (!rawCandidate) return;
    const { cleanUrl, detectedPlatform } = cleanPlatformUrl(rawCandidate);
    if (cleanUrl) {
      if (!candidateUrlsMap.has(cleanUrl)) {
        candidateUrlsMap.set(cleanUrl, { url: cleanUrl, platformName: detectedPlatform });
      }
      if (metaSource) {
        addMatchedMetafield(metaSource);
      }
    }
  };

  for (const m of rawMetafields) {
    const keyLower = m.key.toLowerCase();
    const val = (m.value || "").trim();
    if (!val) continue;

    // 1. Check for email in key or value
    if (!foundEmail) {
      const emailMatches = val.match(emailRegex);
      if (emailMatches && emailMatches.length > 0) {
        foundEmail = emailMatches[0].trim();
        addMatchedMetafield({ namespace: m.namespace, key: m.key, value: m.value });
      } else if ((keyLower.includes("email") || keyLower.includes("mail")) && val.includes("@")) {
        foundEmail = val.replace(/["'<>]/g, "").trim();
        addMatchedMetafield({ namespace: m.namespace, key: m.key, value: m.value });
      }
    }

    // 2. Check for phone in key
    if (!foundPhone && (keyLower.includes("phone") || keyLower.includes("tel") || keyLower.includes("mobile"))) {
      if (!val.startsWith("http")) {
        foundPhone = val;
        addMatchedMetafield({ namespace: m.namespace, key: m.key, value: m.value });
      }
    }

    // 3. Check for contact person
    if (!foundContactName && (keyLower.includes("contact_name") || keyLower.includes("contact_person") || keyLower.includes("rep_name"))) {
      if (!val.startsWith("http") && !val.includes("@")) {
        foundContactName = val;
        addMatchedMetafield({ namespace: m.namespace, key: m.key, value: m.value });
      }
    }

    // 4. Check for lead time
    if (foundLeadTime === null && (keyLower.includes("lead_time") || keyLower.includes("leadtime") || keyLower.includes("delivery_days"))) {
      const num = parseInt(val, 10);
      if (!isNaN(num) && num > 0 && num <= 180) {
        foundLeadTime = num;
        addMatchedMetafield({ namespace: m.namespace, key: m.key, value: m.value });
      }
    }

    // 5. Check for payment terms
    if (!foundTerms && (keyLower.includes("payment_terms") || keyLower.includes("terms"))) {
      foundTerms = val;
      addMatchedMetafield({ namespace: m.namespace, key: m.key, value: m.value });
    }

    // 6. Check if key is indicative of a supplier name
    if (
      keyLower.includes("supplier_name") ||
      keyLower.includes("vendor_name") ||
      keyLower.includes("manufacturer") ||
      keyLower === "supplier" ||
      keyLower === "vendor"
    ) {
      if (!val.startsWith("http") && !val.includes("@") && val.length > 0) {
        foundSupplierName = val;
        addMatchedMetafield({ namespace: m.namespace, key: m.key, value: m.value });
      }
    }

    // 7. Check for URLs in value
    const matches = val.match(urlRegex);
    if (matches && matches.length > 0) {
      for (const candidateUrl of matches) {
        registerCandidateUrl(candidateUrl, { namespace: m.namespace, key: m.key, value: m.value });
      }
    } else if (
      (keyLower.includes("product") ||
        keyLower.includes("url") ||
        keyLower.includes("link") ||
        keyLower.includes("source") ||
        keyLower.includes("supplier") ||
        keyLower.includes("item")) &&
      (val.startsWith("http://") ||
        val.startsWith("https://") ||
        val.includes("aliexpress") ||
        val.includes("alibaba") ||
        val.includes("1688") ||
        val.includes("taobao") ||
        val.includes("temu") ||
        val.includes("amazon") ||
        val.includes("ebay") ||
        val.includes("shein") ||
        val.includes("walmart"))
    ) {
      registerCandidateUrl(val, { namespace: m.namespace, key: m.key, value: m.value });
    }

    // 8. Check if value is JSON containing supplier/url/email info
    if (val.startsWith("{") && val.endsWith("}")) {
      try {
        const parsed = JSON.parse(val);
        if (typeof parsed === "object" && parsed !== null) {
          for (const [k, v] of Object.entries(parsed)) {
            const kLower = k.toLowerCase();
            if (typeof v === "string" && v.trim().length > 0) {
              const vTrim = v.trim();
              if (
                kLower.includes("email") ||
                kLower.includes("mail") ||
                vTrim.match(emailRegex)
              ) {
                const em = vTrim.match(emailRegex)?.[0] || vTrim;
                if (!foundEmail && em.includes("@")) {
                  foundEmail = em;
                  addMatchedMetafield({ namespace: m.namespace, key: `${m.key}.${k}`, value: em });
                }
              }
              if (
                !foundPhone &&
                (kLower.includes("phone") || kLower.includes("tel") || kLower.includes("mobile"))
              ) {
                foundPhone = vTrim;
                addMatchedMetafield({ namespace: m.namespace, key: `${m.key}.${k}`, value: vTrim });
              }
              if (
                !foundContactName &&
                (kLower.includes("contact") || kLower.includes("rep") || kLower.includes("manager"))
              ) {
                foundContactName = vTrim;
                addMatchedMetafield({ namespace: m.namespace, key: `${m.key}.${k}`, value: vTrim });
              }
              if (
                kLower.includes("url") ||
                kLower.includes("link") ||
                kLower.includes("source") ||
                kLower.includes("supplier")
              ) {
                registerCandidateUrl(vTrim, { namespace: m.namespace, key: m.key, value: vTrim });
              }
              if (
                (kLower.includes("supplier_name") ||
                  kLower.includes("vendor_name") ||
                  kLower.includes("company") ||
                  kLower === "name") &&
                !vTrim.startsWith("http")
              ) {
                foundSupplierName = vTrim;
                addMatchedMetafield({ namespace: m.namespace, key: m.key, value: vTrim });
              }
              if (kLower.includes("website") && vTrim.startsWith("http")) {
                registerCandidateUrl(vTrim);
                foundWebsite = vTrim;
              }
            } else if (typeof v === "number" && (kLower.includes("lead_time") || kLower.includes("leadtime"))) {
              if (foundLeadTime === null && v > 0 && v <= 180) {
                foundLeadTime = Math.round(v);
              }
            }
          }
        }
      } catch {
        // Not valid JSON, ignore
      }
    }
  }

  // Also check product descriptionHtml
  if (product.descriptionHtml) {
    const descMatches = product.descriptionHtml.match(urlRegex);
    if (descMatches) {
      for (const rawUrl of descMatches) {
        registerCandidateUrl(rawUrl);
      }
    }
    if (!foundEmail) {
      const descEmail = product.descriptionHtml.match(emailRegex);
      if (descEmail && descEmail.length > 0) {
        foundEmail = descEmail[0].trim();
      }
    }
  }

  const sortedCandidates = Array.from(candidateUrlsMap.values()).sort((a, b) => {
    const isKnownA = a.platformName && a.platformName !== "Other" ? 1 : 0;
    const isKnownB = b.platformName && b.platformName !== "Other" ? 1 : 0;
    return isKnownB - isKnownA;
  });

  foundUrl = sortedCandidates[0]?.url || null;
  foundPlatform = sortedCandidates[0]?.platformName || null;

  if (foundUrl || foundSupplierName || foundEmail) {
    const name =
      foundSupplierName ||
      (foundPlatform && foundPlatform !== "Other" ? `${foundPlatform} Supplier` : product.vendor || "Supplier");
    return {
      matchedMetafields: dedupeMatchedMetafields(matchedMetafields),
      supplier: {
        name,
        email: foundEmail,
        phone: foundPhone,
        contactName: foundContactName,
        leadTimeDays: foundLeadTime,
        paymentTerms: foundTerms,
        notes: foundNotes,
        platformUrl: foundUrl,
        platformName: foundPlatform ?? null,
        candidateUrls: sortedCandidates,
        website: foundWebsite || (!foundPlatform && foundUrl ? foundUrl : null),
      },
    };
  }

  return null;
}

export async function extractSupplierFromProductMetafields(
  admin: AdminApiContext,
  productId: string,
): Promise<MetafieldExtractionResult> {
  const numericProductId = productId.split("/").pop() ?? productId;
  const productGid = `gid://shopify/Product/${numericProductId}`;

  let productData: ProductMetafieldsQueryResponse["data"] = undefined;
  try {
    const res = await admin.graphql(PRODUCT_ALL_METAFIELDS_QUERY, {
      variables: { id: productGid },
    });
    const json: ProductMetafieldsQueryResponse = await res.json();
    if (json.errors && json.errors.length > 0) {
      return {
        success: false,
        hasSupplier: false,
        confidence: 0,
        matchedMetafields: [],
        supplier: null,
        explanation: `Shopify GraphQL error: ${json.errors.map((e) => e.message).join(", ")}`,
        error: "SHOPIFY_API_ERROR",
      };
    }
    productData = json.data;
  } catch (err) {
    return {
      success: false,
      hasSupplier: false,
      confidence: 0,
      matchedMetafields: [],
      supplier: null,
      explanation: `Failed to query product: ${err instanceof Error ? err.message : String(err)}`,
      error: "FETCH_FAILED",
    };
  }

  const product = productData?.product;
  if (!product) {
    return {
      success: false,
      hasSupplier: false,
      confidence: 0,
      matchedMetafields: [],
      supplier: null,
      explanation: "Product not found in Shopify.",
      error: "NOT_FOUND",
    };
  }

  const rawMetafields = product.metafields.edges.map((e) => ({
    namespace: e.node.namespace,
    key: e.node.key,
    type: e.node.type,
    value: e.node.value,
    description: e.node.description,
  }));

  const directResult = findDirectSupplierData(product, rawMetafields);

  // HEURISTICS-FIRST: If high-confidence link or supplier data with email/contact is already directly available,
  // or if AI is not enabled, return immediately with 0 AI token usage and instant response time!
  if (
    directResult?.supplier &&
    (directResult.supplier.email ||
      rawMetafields.length === 0 ||
      (!directResult.supplier.platformUrl && directResult.supplier.name && directResult.supplier.name !== "Supplier")) &&
    (!geminiEnabled() || directResult.supplier.email)
  ) {
    return {
      success: true,
      hasSupplier: true,
      confidence: directResult.supplier.platformUrl ? 0.95 : 0.85,
      matchedMetafields: dedupeMatchedMetafields(directResult.matchedMetafields),
      supplier: directResult.supplier,
      explanation: directResult.supplier.platformUrl
        ? `Instant Detection: Identified ${directResult.supplier.platformName || "sourcing"} link directly from product metadata.`
        : `Instant Detection: Identified supplier "${directResult.supplier.name}" directly from product metadata.`,
      usedAi: false,
      tokensConsumed: 0,
    };
  }

  if (!geminiEnabled()) {
    if (directResult?.supplier) {
      return {
        success: true,
        hasSupplier: true,
        confidence: 0.8,
        matchedMetafields: dedupeMatchedMetafields(directResult.matchedMetafields),
        supplier: directResult.supplier,
        explanation: "Detected product link and supplier from product metafields.",
        usedAi: false,
        tokensConsumed: 0,
      };
    }
    return {
      success: false,
      hasSupplier: false,
      confidence: 0,
      matchedMetafields: [],
      supplier: null,
      explanation: "Stockly AI service is not configured. Please set GEMINI_API_KEY.",
      usedAi: false,
      tokensConsumed: 0,
      error: "STOCKLY_AI_NOT_CONFIGURED",
    };
  }

  // Deduplicate rawMetafields to avoid sending identical URLs or redundant keys to Gemini
  const namespacePriority: Record<string, number> = {
    stockly: 1,
    custom: 2,
    global: 3,
    stock_alert: 4,
  };

  const seenValues = new Map<string, (typeof rawMetafields)[0]>();
  for (const mf of rawMetafields) {
    const trimmedVal = (mf.value || "").trim();
    if (!trimmedVal) continue;

    const existing = seenValues.get(trimmedVal);
    if (existing) {
      const existingPrio = namespacePriority[existing.namespace.toLowerCase()] ?? 99;
      const currentPrio = namespacePriority[mf.namespace.toLowerCase()] ?? 99;
      if (currentPrio < existingPrio) {
        seenValues.set(trimmedVal, mf);
      }
    } else {
      seenValues.set(trimmedVal, mf);
    }
  }

  const seenKeys = new Set<string>();
  const promptMetafields: typeof rawMetafields = [];
  for (const mf of seenValues.values()) {
    const keyId = `${mf.namespace}:${mf.key}`.toLowerCase();
    if (!seenKeys.has(keyId)) {
      seenKeys.add(keyId);
      promptMetafields.push(mf);
    }
  }

  const cleanDescription = (product.descriptionHtml || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 1000);

  const prompt = `
Analyze the following product metadata, description, and metafields to accurately detect supplier/manufacturer, sourcing platform link, contact person, and email address:

Product Title: "${product.title}"
Product Vendor: "${product.vendor || ""}"
Shopify Product ID: "${numericProductId}"
Product Description Snippet: "${cleanDescription}"

Metafields Found (${promptMetafields.length}):
${JSON.stringify(promptMetafields, null, 2)}
`;

  try {
    const aiResultWithUsage = await generateJSONResponseWithUsage<{
      hasSupplier: boolean;
      confidence: number;
      matchedMetafields: Array<{ namespace: string; key: string; value: string }>;
      supplier: ExtractedSupplierData | null;
      explanation: string;
    }>(prompt, EXTRACTION_SYSTEM_INSTRUCTION);

    const aiResult = aiResultWithUsage.data;
    const tokensConsumed = aiResultWithUsage.totalTokens;

    if (!aiResult) {
      if (directResult?.supplier) {
        return {
          success: true,
          hasSupplier: true,
          confidence: 0.9,
          matchedMetafields: dedupeMatchedMetafields(directResult.matchedMetafields),
          supplier: directResult.supplier,
          explanation: "Detected product sourcing link from product metafields.",
          usedAi: false,
          tokensConsumed: 0,
        };
      }
      return {
        success: false,
        hasSupplier: false,
        confidence: 0,
        matchedMetafields: [],
        supplier: null,
        explanation: "AI model did not return a response.",
        usedAi: false,
        tokensConsumed: 0,
        error: "AI_EMPTY_RESPONSE",
      };
    }

    // Clean up and clamp leadTimeDays
    if (aiResult.supplier && typeof aiResult.supplier.leadTimeDays === "number") {
      aiResult.supplier.leadTimeDays = Math.max(1, Math.min(180, Math.round(aiResult.supplier.leadTimeDays)));
    }

    // Merge direct heuristic findings with AI result so no details (email, phone, etc.) are lost
    let finalSupplier = aiResult.supplier;
    if (!finalSupplier && directResult?.supplier) {
      finalSupplier = directResult.supplier;
    } else if (finalSupplier && directResult?.supplier) {
      if (!finalSupplier.platformUrl && directResult.supplier.platformUrl) {
        finalSupplier.platformUrl = directResult.supplier.platformUrl;
        finalSupplier.platformName = finalSupplier.platformName || directResult.supplier.platformName;
      }
      if (!finalSupplier.name && directResult.supplier.name) {
        finalSupplier.name = directResult.supplier.name;
      }
      if (!finalSupplier.email && directResult.supplier.email) {
        finalSupplier.email = directResult.supplier.email;
      }
      if (!finalSupplier.phone && directResult.supplier.phone) {
        finalSupplier.phone = directResult.supplier.phone;
      }
      if (!finalSupplier.contactName && directResult.supplier.contactName) {
        finalSupplier.contactName = directResult.supplier.contactName;
      }
      if (!finalSupplier.website && directResult.supplier.website) {
        finalSupplier.website = directResult.supplier.website;
      }
      if (!finalSupplier.paymentTerms && directResult.supplier.paymentTerms) {
        finalSupplier.paymentTerms = directResult.supplier.paymentTerms;
      }
      if (finalSupplier.leadTimeDays == null && directResult.supplier.leadTimeDays != null) {
        finalSupplier.leadTimeDays = directResult.supplier.leadTimeDays;
      }
    }

    // Merge candidate URLs from both direct heuristic scan and AI result
    const mergedCandidatesMap = new Map<string, CandidatePlatformUrl>();
    for (const c of directResult?.supplier?.candidateUrls ?? []) {
      if (!c?.url) continue;
      const { cleanUrl, detectedPlatform } = cleanPlatformUrl(c.url);
      if (cleanUrl && !mergedCandidatesMap.has(cleanUrl)) {
        mergedCandidatesMap.set(cleanUrl, { url: cleanUrl, platformName: detectedPlatform });
      }
    }
    for (const c of finalSupplier?.candidateUrls ?? []) {
      if (!c?.url) continue;
      const { cleanUrl, detectedPlatform } = cleanPlatformUrl(c.url);
      if (cleanUrl && !mergedCandidatesMap.has(cleanUrl)) {
        mergedCandidatesMap.set(cleanUrl, { url: cleanUrl, platformName: detectedPlatform });
      }
    }
    if (finalSupplier?.platformUrl) {
      const { cleanUrl, detectedPlatform } = cleanPlatformUrl(finalSupplier.platformUrl);
      if (cleanUrl && !mergedCandidatesMap.has(cleanUrl)) {
        mergedCandidatesMap.set(cleanUrl, { url: cleanUrl, platformName: detectedPlatform });
      }
    }
    if (finalSupplier?.website) {
      const { cleanUrl, detectedPlatform } = cleanPlatformUrl(finalSupplier.website);
      if (cleanUrl && !mergedCandidatesMap.has(cleanUrl)) {
        mergedCandidatesMap.set(cleanUrl, { url: cleanUrl, platformName: detectedPlatform });
      }
    }

    const mergedCandidates = Array.from(mergedCandidatesMap.values()).sort((a, b) => {
      const isKnownA = a.platformName && a.platformName !== "Other" ? 1 : 0;
      const isKnownB = b.platformName && b.platformName !== "Other" ? 1 : 0;
      return isKnownB - isKnownA;
    });

    if (finalSupplier) {
      finalSupplier.candidateUrls = mergedCandidates;
      if (!finalSupplier.platformUrl && mergedCandidates.length > 0) {
        finalSupplier.platformUrl = mergedCandidates[0].url;
        finalSupplier.platformName = mergedCandidates[0].platformName ?? finalSupplier.platformName;
      }
    }

    if (finalSupplier && !finalSupplier.name) {
      finalSupplier.name =
        finalSupplier.platformName && finalSupplier.platformName !== "Other"
          ? `${finalSupplier.platformName} Supplier`
          : product.vendor || "Supplier";
    }

    const hasValidSupplier = Boolean(
      aiResult.hasSupplier ||
        directResult?.supplier ||
        (finalSupplier && (finalSupplier.name || finalSupplier.platformUrl || finalSupplier.website)),
    );

    const rawMatched =
      aiResult.matchedMetafields && aiResult.matchedMetafields.length > 0
        ? aiResult.matchedMetafields
        : directResult?.matchedMetafields ?? [];

    const matchedMetafields = dedupeMatchedMetafields(rawMatched);

    return {
      success: true,
      hasSupplier: hasValidSupplier,
      confidence: hasValidSupplier ? Math.max(0.7, aiResult.confidence ?? 0.8) : (aiResult.confidence ?? 0),
      matchedMetafields,
      supplier: hasValidSupplier ? finalSupplier : null,
      explanation: aiResult.explanation || (hasValidSupplier ? "Detected supplier data from product metafields." : "No supplier found in product metafields."),
      usedAi: true,
      tokensConsumed: tokensConsumed > 0 ? tokensConsumed : 350,
    };
  } catch (err) {
    if (directResult?.supplier) {
      return {
        success: true,
        hasSupplier: true,
        confidence: 0.9,
        matchedMetafields: dedupeMatchedMetafields(directResult.matchedMetafields),
        supplier: directResult.supplier,
        explanation: "Detected product sourcing link from product metafields.",
        usedAi: false,
        tokensConsumed: 0,
      };
    }
    return {
      success: false,
      hasSupplier: false,
      confidence: 0,
      matchedMetafields: [],
      supplier: null,
      explanation: `AI processing failed: ${err instanceof Error ? err.message : String(err)}`,
      usedAi: false,
      tokensConsumed: 0,
      error: "AI_PROCESSING_ERROR",
    };
  }
}
