import type { AdminApiContext } from "@shopify/shopify-app-react-router/server";
import { generateJSONResponse, geminiEnabled } from "./gemini.server";

export type ExtractedSupplierData = {
  name: string;
  email?: string | null;
  phone?: string | null;
  leadTimeDays?: number | null;
  contactName?: string | null;
  website?: string | null;
  platformUrl?: string | null;
  platformName?: string | null;
  paymentTerms?: string | null;
  notes?: string | null;
};

export type MetafieldExtractionResult = {
  success: boolean;
  hasSupplier: boolean;
  confidence: number;
  matchedMetafields: Array<{ namespace: string; key: string; value: string }>;
  supplier: ExtractedSupplierData | null;
  explanation: string;
  remainingCredits?: number;
  error?: string;
};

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

const PRODUCT_ALL_METAFIELDS_QUERY = `
  query getProductMetafields($id: ID!) {
    product(id: $id) {
      id
      title
      vendor
      descriptionHtml
      metafields(first: 60) {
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
   - Supplier Company Name (e.g. from keys like 'supplier_name', 'vendor_details', 'manufacturer', 'source_factory', or JSON values)
   - Sourcing Platform Product URL (e.g. AliExpress, Alibaba, 1688, Amazon, Taobao, Temu, or direct supplier URLs from 'supplier_url', 'source_url', 'product_url', 'vendor_link', etc.)
   - Sourcing Platform Name (e.g. 'AliExpress', 'Alibaba', '1688', 'Amazon', 'Taobao', etc.)
   - Contact Person Name
   - Email address for orders/inquiries
   - Phone number
   - Supplier lead time (expressed in days or weeks; convert weeks to days: 2 weeks = 14)
   - Payment terms (e.g. 'Net 30', 'Prepaid', 'Due on receipt')
   - Website or catalogue URL
   - Relevant supplier notes or reference codes
3. If no specific supplier metafield exists but the product has a distinct 'vendor' (which is not just the store's own brand name), you may infer that vendor as the supplier name with moderate confidence (0.6).
4. Return strict JSON matching this exact structure:
{
  "hasSupplier": boolean,
  "confidence": number, // 0.0 to 1.0
  "matchedMetafields": [ { "namespace": string, "key": string, "value": string } ],
  "supplier": {
    "name": string,
    "email": string | null,
    "phone": string | null,
    "leadTimeDays": number | null,
    "contactName": string | null,
    "website": string | null,
    "platformUrl": string | null,
    "platformName": string | null,
    "paymentTerms": string | null,
    "notes": string | null
  } | null,
  "explanation": string
}
`;

export async function extractSupplierFromProductMetafields(
  admin: AdminApiContext,
  productId: string,
): Promise<MetafieldExtractionResult> {
  if (!geminiEnabled()) {
    return {
      success: false,
      hasSupplier: false,
      confidence: 0,
      matchedMetafields: [],
      supplier: null,
      explanation: "Stockly AI service is not configured. Please set GEMINI_API_KEY.",
      error: "STOCKLY_AI_NOT_CONFIGURED",
    };
  }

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

  const prompt = `
Analyze the following product metadata and metafields to detect supplier/manufacturer information:

Product Title: "${product.title}"
Product Vendor: "${product.vendor || ""}"
Shopify Product ID: "${numericProductId}"

Metafields Found (${rawMetafields.length}):
${JSON.stringify(rawMetafields, null, 2)}
`;

  try {
    const aiResult = await generateJSONResponse<{
      hasSupplier: boolean;
      confidence: number;
      matchedMetafields: Array<{ namespace: string; key: string; value: string }>;
      supplier: ExtractedSupplierData | null;
      explanation: string;
    }>(prompt, EXTRACTION_SYSTEM_INSTRUCTION);

    if (!aiResult) {
      return {
        success: false,
        hasSupplier: false,
        confidence: 0,
        matchedMetafields: [],
        supplier: null,
        explanation: "AI model did not return a response.",
        error: "AI_EMPTY_RESPONSE",
      };
    }

    // Clean up and clamp leadTimeDays
    if (aiResult.supplier && typeof aiResult.supplier.leadTimeDays === "number") {
      aiResult.supplier.leadTimeDays = Math.max(1, Math.min(180, Math.round(aiResult.supplier.leadTimeDays)));
    }

    return {
      success: true,
      hasSupplier: Boolean(aiResult.hasSupplier && aiResult.supplier?.name),
      confidence: aiResult.confidence ?? 0,
      matchedMetafields: aiResult.matchedMetafields ?? [],
      supplier: aiResult.hasSupplier ? aiResult.supplier : null,
      explanation: aiResult.explanation ?? "Extraction completed.",
    };
  } catch (err) {
    return {
      success: false,
      hasSupplier: false,
      confidence: 0,
      matchedMetafields: [],
      supplier: null,
      explanation: `AI processing failed: ${err instanceof Error ? err.message : String(err)}`,
      error: "AI_PROCESSING_ERROR",
    };
  }
}
