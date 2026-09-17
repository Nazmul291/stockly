import prisma from "../../db.server";
import { createPurchaseOrder } from "../purchase-order.server";
import type { AdminApiContext } from "@shopify/shopify-app-react-router/server";
import { canUseFeature } from "../plan-limits";

export interface ResolvedProduct {
  productId: string;
  variantId: string;
  productTitle: string;
  variantTitle: string | null;
  sku: string | null;
  currentQuantity: number;
  stockOutDays: number | null;
  avgDailySales: number | null;
  unitCost: number;
  imageUrl: string | null;
  supplier: {
    id: string;
    name: string;
    leadTimeDays: number;
    email: string | null;
  } | null;
}

export interface StagedPOPreview {
  status: "READY_FOR_CONFIRMATION" | "NEEDS_INFO" | "MULTIPLE_MATCHES";
  message: string;
  product?: ResolvedProduct;
  candidates?: Array<{ title: string; sku: string | null; variantId: string }>;
  missingField?: "supplier" | "product";
  supplierSuggestions?: string[];
  calculatedOrder?: {
    quantity: number;
    unitCost: number;
    totalCost: number;
    leadTimeDays: number;
    estimatedArrivalDays: number;
    supplierName: string;
    supplierId: string;
  };
}

/**
 * Fuzzy matches a product or SKU in InventoryTracking for the shop.
 */
export async function findProduct(shop: string, query: string): Promise<ResolvedProduct[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];

  // Search by SKU or title (case-insensitive)
  const rows = await prisma.inventoryTracking.findMany({
    where: {
      shop,
      isHidden: false,
      OR: [
        { sku: { equals: trimmed, mode: "insensitive" } },
        { productTitle: { contains: trimmed, mode: "insensitive" } },
        { variantTitle: { contains: trimmed, mode: "insensitive" } },
      ],
    },
    include: {
      supplier: true,
    },
    take: 5,
  });

  return rows.map((r) => ({
    productId: r.productId.toString(),
    variantId: r.variantId.toString(),
    productTitle: r.productTitle || "Untitled Product",
    variantTitle: r.variantTitle,
    sku: r.sku,
    currentQuantity: r.currentQuantity,
    stockOutDays: r.stockOutDays,
    avgDailySales: r.avgDailySales,
    unitCost: r.unitCost ?? 0,
    imageUrl: r.imageUrl,
    supplier: r.supplier
      ? {
          id: r.supplier.id,
          name: r.supplier.name,
          leadTimeDays: r.supplier.leadTimeDays ?? 7,
          email: r.supplier.email,
        }
      : null,
  }));
}

/**
 * Ensures a supplier exists for the shop. If not, creates one on the fly.
 * Then links this supplier to the given product in InventoryTracking for zero-manual effort going forward.
 */
export async function autoLinkSupplier(
  shop: string,
  variantId: string,
  supplierName: string,
  unitCost?: number,
): Promise<{ id: string; name: string; leadTimeDays: number; isNewlyCreated: boolean }> {
  const trimmed = supplierName.trim();
  let supplier = await prisma.supplier.findFirst({
    where: {
      shop,
      name: { equals: trimmed, mode: "insensitive" },
    },
  });

  let isNewlyCreated = false;
  if (!supplier) {
    supplier = await prisma.supplier.create({
      data: {
        shop,
        name: trimmed,
        leadTimeDays: 7, // Default 7 days lead time
        notes: "Auto-created by Shopify Sidekick Assistant",
      },
    });
    isNewlyCreated = true;
  }

  // Auto-link to product tracking
  const updateData: { supplierId: string; unitCost?: number } = { supplierId: supplier.id };
  if (typeof unitCost === "number" && unitCost > 0) {
    updateData.unitCost = unitCost;
  }

  await prisma.inventoryTracking.updateMany({
    where: {
      shop,
      variantId: BigInt(variantId),
    },
    data: updateData,
  });

  return {
    id: supplier.id,
    name: supplier.name,
    leadTimeDays: supplier.leadTimeDays ?? 7,
    isNewlyCreated,
  };
}

/**
 * Prepares a PO preview staging card or asks for missing parameters.
 */
export async function stagePurchaseOrder(params: {
  shop: string;
  productQuery: string;
  quantity?: number;
  supplierName?: string;
  unitCost?: number;
}): Promise<StagedPOPreview> {
  const { shop, productQuery, quantity, supplierName, unitCost } = params;

  const matches = await findProduct(shop, productQuery);

  if (matches.length === 0) {
    return {
      status: "NEEDS_INFO",
      message: `No product matching "${productQuery}" was found in your Stockly inventory. Please specify the exact product title or SKU.`,
      missingField: "product",
    };
  }

  if (matches.length > 1) {
    return {
      status: "MULTIPLE_MATCHES",
      message: `Found ${matches.length} matching products for "${productQuery}". Which one would you like to reorder?`,
      candidates: matches.map((m) => ({
        title: m.variantTitle ? `${m.productTitle} (${m.variantTitle})` : m.productTitle,
        sku: m.sku,
        variantId: m.variantId,
      })),
    };
  }

  const product = matches[0];

  // Resolve supplier: either already attached, or user specified one
  let activeSupplier = product.supplier;

  if (supplierName && supplierName.trim()) {
    const linked = await autoLinkSupplier(shop, product.variantId, supplierName, unitCost);
    activeSupplier = {
      id: linked.id,
      name: linked.name,
      leadTimeDays: linked.leadTimeDays,
      email: null,
    };
  }

  // If still no supplier attached:
  if (!activeSupplier) {
    const recentSuppliers = await prisma.supplier.findMany({
      where: { shop },
      take: 5,
      orderBy: { createdAt: "desc" },
      select: { name: true },
    });

    return {
      status: "NEEDS_INFO",
      message: `"${product.productTitle}" does not have an assigned supplier yet. Who is the supplier for this item?`,
      product,
      missingField: "supplier",
      supplierSuggestions: recentSuppliers.map((s) => s.name),
    };
  }

  // Calculate order quantity: either explicitly given or computed from velocity (default 30 days)
  let orderQty = quantity && quantity > 0 ? quantity : 0;
  if (!orderQty) {
    const daily = product.avgDailySales && product.avgDailySales > 0 ? product.avgDailySales : 1;
    orderQty = Math.max(10, Math.ceil(daily * 30));
  }

  const effectiveUnitCost = unitCost && unitCost > 0 ? unitCost : (product.unitCost || 0);
  const totalCost = Number((orderQty * effectiveUnitCost).toFixed(2));
  const leadTimeDays = activeSupplier.leadTimeDays || 7;

  return {
    status: "READY_FOR_CONFIRMATION",
    message: `Ready to create draft Purchase Order for ${orderQty} units of ${product.productTitle} from ${activeSupplier.name}. Estimated arrival in ${leadTimeDays} days. Total: $${totalCost.toLocaleString()}.`,
    product,
    calculatedOrder: {
      quantity: orderQty,
      unitCost: effectiveUnitCost,
      totalCost,
      leadTimeDays,
      estimatedArrivalDays: leadTimeDays,
      supplierName: activeSupplier.name,
      supplierId: activeSupplier.id,
    },
  };
}

/**
 * Commits the purchase order to the database.
 */
export async function commitPurchaseOrder(params: {
  shop: string;
  variantId: string;
  supplierId: string;
  quantity: number;
  unitCost: number;
  notes?: string;
  admin?: AdminApiContext;
}): Promise<{
  success: boolean;
  purchaseOrderId: string;
  poNumber: number;
  viewUrl: string;
  message: string;
  results?: Array<{
    type: string;
    uri: string;
    name: string;
    mimeType: string;
    url: string;
    _meta?: Record<string, any>;
  }>;
}> {
  const { shop, variantId, supplierId, quantity, unitCost, notes, admin } = params;

  const row = await prisma.inventoryTracking.findUnique({
    where: { shop_variantId: { shop, variantId: BigInt(variantId) } },
  });

  if (!row) {
    throw new Error("Product record not found in inventory tracking.");
  }

  const line = {
    productId: row.productId.toString(),
    variantId,
    productTitle: row.productTitle,
    variantTitle: row.variantTitle,
    sku: row.sku,
    quantityOrdered: quantity,
    unitCost,
  };

  const po = await createPurchaseOrder(shop, supplierId, [line], admin, {
    supplierNote: notes || "Created automatically via Shopify Sidekick Assistant",
  });

  const shopHandle = shop.replace(".myshopify.com", "");
  const apiKey = process.env.SHOPIFY_API_KEY || "";
  const viewUrl = apiKey
    ? `https://admin.shopify.com/store/${shopHandle}/apps/${apiKey}/app/purchase-orders/${po.purchaseOrderId}`
    : `/app/purchase-orders/${po.purchaseOrderId}`;

  return {
    success: true,
    purchaseOrderId: po.purchaseOrderId,
    poNumber: po.poNumber,
    viewUrl,
    results: [
      {
        type: "resource_link",
        uri: `gid://stockly/PurchaseOrder/${po.purchaseOrderId}`,
        name: `Purchase Order #PO-${po.poNumber} (${po.supplierName})`,
        mimeType: "application/purchase-order",
        url: viewUrl,
        _meta: {
          poNumber: po.poNumber,
          supplierName: po.supplierName,
          quantity,
          unitCost,
          totalCost: Number((quantity * unitCost).toFixed(2)),
          status: "draft",
        },
      },
    ],
    message: `Draft Purchase Order #PO-${po.poNumber} successfully created with ${quantity} units from ${po.supplierName}. Click the link below to open and review it directly in Stockly.`,
  };
}

/**
 * Discovers products at high risk of stockout.
 */
export async function getStockoutRisks(shop: string, daysAhead: number = 14) {
  const items = await prisma.inventoryTracking.findMany({
    where: {
      shop,
      isHidden: false,
      monitoringEnabled: true,
      OR: [
        { currentQuantity: { lte: 5 } },
        { stockOutDays: { not: null, lte: daysAhead } },
      ],
    },
    include: {
      supplier: true,
    },
    orderBy: [{ currentQuantity: "asc" }, { stockOutDays: "asc" }, { avgDailySales: "desc" }],
    take: 15,
  });

  return items.map((i) => {
    const daysUntilStockout =
      i.currentQuantity <= 0
        ? 0
        : (i.stockOutDays ?? Math.max(1, Math.floor(i.currentQuantity / (i.avgDailySales || 1))));
    return {
      productId: i.productId.toString(),
      variantId: i.variantId.toString(),
      title: i.productTitle,
      sku: i.sku,
      currentStock: i.currentQuantity,
      avgDailySales: i.avgDailySales ? Number(i.avgDailySales.toFixed(2)) : 0,
      daysUntilStockout,
      supplierName: i.supplier?.name || "Unassigned",
      suggestedReorderQuantity: Math.max(10, Math.ceil((i.avgDailySales || 1) * 30)),
    };
  });
}

/**
 * Creates a standard Subscription Upgrade Required card for Sidekick.
 */
export function createUpgradeCard(
  shop: string,
  featureName: string,
  requiredPlan: "Basic" | "Professional" | "Enterprise",
  price: string,
  currentPlan?: string | null,
) {
  const shopHandle = shop.replace(".myshopify.com", "");
  const apiKey = process.env.SHOPIFY_API_KEY || "stockly";
  const billingUrl = `https://admin.shopify.com/store/${shopHandle}/apps/${apiKey}/app/billing`;

  return {
    id: `upgrade-${featureName.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
    type: "Subscription Upgrade Required",
    title: `🔒 Upgrade to ${requiredPlan} Plan Required`,
    url: billingUrl,
    description: `Your store is currently on the ${currentPlan ? currentPlan.toUpperCase() : "FREE"} tier. ${featureName} requires the ${requiredPlan} Plan (${price}/mo). Click here to upgrade in Stockly and unlock this capability immediately.`,
  };
}

/**
 * Search subscribers waiting for restock alerts.
 */
export async function searchSubscribers(shop: string, query?: string, first: number = 10) {
  const shopHandle = shop.replace(".myshopify.com", "");
  const apiKey = process.env.SHOPIFY_API_KEY || "stockly";
  const backInStockUrl = `https://admin.shopify.com/store/${shopHandle}/apps/${apiKey}/app/back-in-stock`;

  const cleanedQuery = (query || "")
    .replace(/\b(subscribers?|waiting|for|restock|alerts?|lists?|show|me|get|find|all)\b/gi, "")
    .trim();

  const totalCount = await prisma.backInStockSubscriber.count({ where: { shop } });

  const subscribers = await prisma.backInStockSubscriber.findMany({
    where: {
      shop,
      ...(cleanedQuery
        ? {
            OR: [
              { email: { contains: cleanedQuery, mode: "insensitive" } },
              { productTitle: { contains: cleanedQuery, mode: "insensitive" } },
            ],
          }
        : {}),
    },
    take: first || 10,
    orderBy: { subscribedAt: "desc" },
  });

  const cards: any[] = [
    {
      id: "page-back-in-stock-preview",
      type: "Back in Stock Registry",
      title: `📋 Open Back in Stock Registry (${totalCount} Total Waiting)`,
      url: backInStockUrl,
      description:
        totalCount > 0
          ? `You have ${totalCount} customer(s) waiting for back-in-stock notifications. Click here to open and manage your subscriber registry in Stockly.`
          : "No customers are currently waiting for restocks. Click here to open the Back in Stock Registry and check your alert settings.",
    },
  ];

  for (const s of subscribers) {
    cards.push({
      id: `subscriber-${s.id}`,
      type: "Subscriber Record",
      title: `${s.email} — ${s.productTitle || "Product"}`,
      url: backInStockUrl,
      description: `Subscribed: ${new Date(s.subscribedAt).toLocaleDateString()}. Status: ${s.notifiedAt ? "Restock Alert Delivered" : "Waiting for Restock"}.`,
    });
  }

  return cards;
}

/**
 * Summarizes low stock products at or below threshold.
 */
export async function getLowStockSummary(shop: string, limit: number = 10) {
  const shopHandle = shop.replace(".myshopify.com", "");
  const apiKey = process.env.SHOPIFY_API_KEY || "stockly";
  const productsUrl = `https://admin.shopify.com/store/${shopHandle}/apps/${apiKey}/app/products`;

  const items = await prisma.inventoryTracking.findMany({
    where: {
      shop,
      isHidden: false,
      monitoringEnabled: true,
      OR: [
        { currentQuantity: { lte: 5 } },
        { stockOutDays: { not: null, lte: 7 } },
      ],
    },
    include: { supplier: true },
    orderBy: [{ currentQuantity: "asc" }, { stockOutDays: "asc" }],
    take: limit || 10,
  });

  const cards: any[] = [
    {
      id: "page-low-stock-preview",
      type: "Low Stock Alert Center",
      title: `⚠️ Open Low Stock Inventory (${items.length} Products Needing Attention)`,
      url: productsUrl,
      description: "Click here to view all inventory levels, set custom thresholds, and trigger restock actions in Stockly.",
    },
  ];

  for (const item of items) {
    cards.push({
      id: `lowstock-${item.variantId}`,
      type: "Low Stock Alert",
      title: `${item.productTitle || "Product"} ${item.variantTitle ? `(${item.variantTitle})` : ""}`,
      url: productsUrl,
      description: `Stock: ${item.currentQuantity} units | Velocity: ${item.avgDailySales ? item.avgDailySales.toFixed(1) : "0"}/day | Supplier: ${item.supplier?.name || "Unassigned"}`,
    });
  }

  return cards;
}

/**
 * Discovers transfer recommendations across store locations.
 */
export async function getTransferRecommendations(shop: string, productQuery?: string) {
  const shopHandle = shop.replace(".myshopify.com", "");
  const apiKey = process.env.SHOPIFY_API_KEY || "stockly";
  const transfersUrl = `https://admin.shopify.com/store/${shopHandle}/apps/${apiKey}/app/transfers`;

  const risks = await getStockoutRisks(shop, 14);
  const trimmed = (productQuery || "").trim().toLowerCase();
  const filtered = trimmed
    ? risks.filter(
        (r) =>
          (r.title && r.title.toLowerCase().includes(trimmed)) ||
          (r.sku && r.sku.toLowerCase().includes(trimmed)),
      )
    : risks;

  const cards: any[] = [
    {
      id: "page-transfers-preview",
      type: "Inventory Transfers",
      title: `🔄 Open Multi-Location Transfers in Stockly`,
      url: transfersUrl,
      description: "Click here to review location inventory distribution and create warehouse transfer orders.",
    },
  ];

  for (const r of filtered.slice(0, 5)) {
    cards.push({
      id: `transfer-${r.variantId}`,
      type: "Transfer Recommendation",
      title: `Transfer Recommendation: ${r.title || "Product"}`,
      url: transfersUrl,
      description: `Stock is critical (${r.currentStock} units). Recommended transfer: ${Math.max(10, r.suggestedReorderQuantity)} units from central warehouse.`,
    });
  }

  return cards;
}

export interface NavigationCard {
  id: string;
  type: string;
  title: string;
  url: string;
  description: string;
}

/**
 * Returns deep-link navigation cards for Stock Alert pages.
 * Strictly excludes billing page.
 */
export function getAppNavigationCards(shop: string, pageKey: string = ""): NavigationCard[] {
  const shopHandle = shop.replace(".myshopify.com", "");
  const apiKey = process.env.SHOPIFY_API_KEY || "stockly";
  const baseUrl = `https://admin.shopify.com/store/${shopHandle}/apps/${apiKey}`;
  const key = pageKey.trim().toLowerCase();

  const PAGE_MAP: Record<string, NavigationCard> = {
    notifications: {
      id: "nav-notification-center",
      type: "App Navigation",
      title: "🔔 Open Stock Alert Notification Center",
      url: `${baseUrl}/app/notification-center`,
      description: "Configure low-stock alert channels (Email, Slack, WhatsApp), delivery frequency, and threshold alerts.",
    },
    settings: {
      id: "nav-settings",
      type: "App Navigation",
      title: "⚙️ Open Stock Alert Settings",
      url: `${baseUrl}/app/settings`,
      description: "Manage global low-stock thresholds, default safety buffers, sender email, and store preferences.",
    },
    integrations: {
      id: "nav-integrations",
      type: "App Navigation",
      title: "🔌 Open Stock Alert Integrations",
      url: `${baseUrl}/app/integrations`,
      description: "Connect with Kilo Smart Image Optimization, Slack, WhatsApp, Klaviyo, Asana, and Shopify Flow.",
    },
    suppliers: {
      id: "nav-suppliers",
      type: "App Navigation",
      title: "🏭 Open Supplier Directory",
      url: `${baseUrl}/app/suppliers`,
      description: "Manage vendor contacts, supplier lead times, minimum order quantities (MOQ), and payment terms.",
    },
    forecast_rules: {
      id: "nav-forecast-rules",
      type: "App Navigation",
      title: "📊 Open Demand Forecast & Velocity Rules",
      url: `${baseUrl}/app/forecast-rules`,
      description: "Customize sales velocity calculations, safety stock buffers, and seasonal trend multipliers.",
    },
    reorder_planner: {
      id: "nav-reorder-planner",
      type: "App Navigation",
      title: "📋 Open Smart Reorder Planner",
      url: `${baseUrl}/app/reorder-planner`,
      description: "Review AI-recommended restock quantities, runout timelines, and generate purchase orders.",
    },
    purchase_orders: {
      id: "nav-purchase-orders",
      type: "App Navigation",
      title: "📦 Open Purchase Orders",
      url: `${baseUrl}/app/purchase-orders`,
      description: "Create, track, and receive vendor purchase orders and incoming inventory shipments.",
    },
    transfers: {
      id: "nav-transfers",
      type: "App Navigation",
      title: "🚚 Open Multi-Location Transfers",
      url: `${baseUrl}/app/transfers`,
      description: "Balance inventory across retail stores and warehouses with guided transfer suggestions.",
    },
    back_in_stock: {
      id: "nav-back-in-stock",
      type: "App Navigation",
      title: "📧 Open Back in Stock Registry",
      url: `${baseUrl}/app/back-in-stock`,
      description: "View customer restock waitlists, subscriber signups, and automated notification delivery logs.",
    },
    products: {
      id: "nav-products",
      type: "App Navigation",
      title: "🏷️ Open Inventory Catalog & Tracking",
      url: `${baseUrl}/app/products`,
      description: "Track inventory across variants, adjust individual safety thresholds, and monitor stock velocity.",
    },
    alert_history: {
      id: "nav-alert-history",
      type: "App Navigation",
      title: "📜 Open Alert History & Logs",
      url: `${baseUrl}/app/alert-history`,
      description: "Inspect chronological logs of low-stock alerts, out-of-stock triggers, and customer restock emails.",
    },
    analytics: {
      id: "nav-analytics",
      type: "App Navigation",
      title: "📈 Open Inventory Analytics & Reports",
      url: `${baseUrl}/app/analytics`,
      description: "Analyze dead stock capital, stockout velocity curves, sell-through rates, and turnover.",
    },
    dashboard: {
      id: "nav-dashboard",
      type: "App Navigation",
      title: "🏠 Open Stock Alert Dashboard",
      url: `${baseUrl}/app`,
      description: "View store stock health overview, urgent alerts, and operational inventory metrics.",
    },
  };

  // Check direct key match
  if (PAGE_MAP[key]) {
    return [PAGE_MAP[key]];
  }

  // Check synonyms / aliases
  if (
    key.includes("notification") ||
    key.includes("alert setting") ||
    key.includes("configure alert") ||
    key.includes("configure notification") ||
    key.includes("slack") ||
    key.includes("whatsapp channel") ||
    key.includes("email alert")
  ) {
    return [PAGE_MAP.notifications];
  }

  if (key.includes("setting") || key.includes("preference") || key.includes("threshold setting")) {
    return [PAGE_MAP.settings];
  }

  if (key.includes("integration") || key.includes("kilo") || key.includes("connect app")) {
    return [PAGE_MAP.integrations];
  }

  if (key.includes("reorder") || key.includes("restock plan") || key.includes("planner")) {
    return [PAGE_MAP.reorder_planner];
  }

  if (key.includes("supplier") || key.includes("vendor")) {
    return [PAGE_MAP.suppliers];
  }

  if (key.includes("purchase order") || key.includes("po ") || key === "po") {
    return [PAGE_MAP.purchase_orders];
  }

  if (key.includes("transfer") || key.includes("location") || key.includes("rebalance")) {
    return [PAGE_MAP.transfers];
  }

  if (key.includes("back in stock") || key.includes("subscriber") || key.includes("waitlist")) {
    return [PAGE_MAP.back_in_stock];
  }

  if (key.includes("history") || key.includes("log")) {
    return [PAGE_MAP.alert_history];
  }

  if (key.includes("analytics") || key.includes("report") || key.includes("turnover")) {
    return [PAGE_MAP.analytics];
  }

  if (key.includes("dashboard") || key.includes("home")) {
    return [PAGE_MAP.dashboard];
  }

  // Default: return essential navigation hub cards (excluding billing)
  return [
    PAGE_MAP.notifications,
    PAGE_MAP.settings,
    PAGE_MAP.integrations,
    PAGE_MAP.reorder_planner,
    PAGE_MAP.dashboard,
  ];
}

/**
 * Universal search router that queries across Stockly inventory, POs, suppliers, and subscribers
 * while enforcing plan limits.
 */
export async function searchStocklyData(
  shop: string,
  plan: string | null | undefined,
  query: string = "",
  first: number = 10,
) {
  const q = query.trim().toLowerCase();
  const shopHandle = shop.replace(".myshopify.com", "");
  const apiKey = process.env.SHOPIFY_API_KEY || "stockly";
  const baseUrl = `https://admin.shopify.com/store/${shopHandle}/apps/${apiKey}`;

  // 0. Check for Direct Navigation / Notification Configuration queries
  if (
    q.includes("notification") ||
    q.includes("alert setting") ||
    q.includes("configure alert") ||
    q.includes("configure notification") ||
    q.includes("whatsapp channel") ||
    q.includes("slack") ||
    q.includes("email alert")
  ) {
    return getAppNavigationCards(shop, "notifications");
  }

  if (q.includes("inventory setting") || q.includes("threshold setting") || q === "settings" || q === "setting") {
    return getAppNavigationCards(shop, "settings");
  }

  if (q.includes("integration") || q.includes("kilo") || q.includes("connect app")) {
    return getAppNavigationCards(shop, "integrations");
  }

  if (q.includes("reorder planner") || q.includes("restock suggestion")) {
    return getAppNavigationCards(shop, "reorder_planner");
  }

  // 1. Check for Demand Forecast query
  if (q.includes("forecast") || q.includes("prediction") || q.includes("predict")) {
    if (!canUseFeature(plan, "demandForecast")) {
      return [
        createUpgradeCard(
          shop,
          "AI Demand Forecasting & Predictive Stockout Modeling",
          "Enterprise",
          "$19.99",
          plan,
        ),
      ];
    }
    const risks = await getStockoutRisks(shop, 30);
    const cards: any[] = [
      {
        id: "page-forecast-preview",
        type: "Demand Forecasting",
        title: "📈 Open Demand Forecast & Velocity Rules",
        url: `${baseUrl}/app/forecast-rules`,
        description: "Click here to customize seasonal trends, sales velocity algorithms, and forecast rules.",
      },
    ];
    for (const r of risks) {
      cards.push({
        id: `forecast-${r.variantId}`,
        type: "Demand Forecast",
        title: `Forecast: ${r.title || "Product"}`,
        url: `${baseUrl}/app/forecast-rules`,
        description: `Projected Stockout: ${r.daysUntilStockout} days | Sales Velocity: ${r.avgDailySales}/day | Recommended Order: ${r.suggestedReorderQuantity} units`,
      });
    }
    return cards;
  }

  // 2. Check for Dead Stock query
  if (q.includes("dead stock") || q.includes("stagnant") || q.includes("slow moving")) {
    if (!canUseFeature(plan, "deadStockAlerts")) {
      return [
        createUpgradeCard(
          shop,
          "Dead Stock & Stagnant Inventory Analytics",
          "Enterprise",
          "$19.99",
          plan,
        ),
      ];
    }
    const deadItems = await prisma.inventoryTracking.findMany({
      where: { shop, isHidden: false, currentQuantity: { gt: 20 }, avgDailySales: { lte: 0.1 } },
      take: first || 5,
    });
    const cards: any[] = [
      {
        id: "page-analytics-preview",
        type: "Dead Stock Analytics",
        title: "📊 Open Dead Stock Analytics in Stockly",
        url: `${baseUrl}/app/analytics`,
        description: "Click here to see products with tied up capital and zero movement over 30+ days.",
      },
    ];
    for (const d of deadItems) {
      cards.push({
        id: `deadstock-${d.variantId}`,
        type: "Dead Stock Alert",
        title: `Stagnant Stock: ${d.productTitle || "Product"}`,
        url: `${baseUrl}/app/analytics`,
        description: `Current Stock: ${d.currentQuantity} units | Velocity: 0 sales/day | Capital tied up.`,
      });
    }
    return cards;
  }

  // 3. Check for Back in Stock Subscribers query
  if (
    q.includes("subscriber") ||
    q.includes("waitlist") ||
    q.includes("restock alert") ||
    q.includes("waiting") ||
    q.includes("back in stock")
  ) {
    return searchSubscribers(shop, q, first);
  }

  // 4. Check for Purchase Order query
  if (q.includes("purchase order") || q.includes("po ") || q === "po") {
    if (!canUseFeature(plan, "purchaseOrders")) {
      return [
        createUpgradeCard(
          shop,
          "Purchase Orders & Supplier Management",
          "Basic",
          "$3.99",
          plan,
        ),
      ];
    }
    const pos = await prisma.purchaseOrder.findMany({
      where: { shop },
      include: { supplier: true, lineItems: true },
      orderBy: { poNumber: "desc" },
      take: first || 5,
    });

    const cards: any[] = [
      {
        id: "page-po-preview",
        type: "Purchase Orders",
        title: "📦 Open Purchase Orders in Stockly",
        url: `${baseUrl}/app/purchase-orders`,
        description: "Click here to create purchase orders, manage supplier POs, and receive stock.",
      },
    ];

    for (const p of pos) {
      const supplierName = p.supplier?.name || "Direct Supplier";
      const totalUnits = p.lineItems.reduce((acc, item) => acc + item.quantityOrdered, 0);
      cards.push({
        id: `po-${p.id}`,
        type: "Purchase Order",
        title: `PO #${p.poNumber} — ${supplierName} (${p.status.toUpperCase()})`,
        url: `${baseUrl}/app/purchase-orders/${p.id}`,
        description: `Total: $${(p.totalCost || 0).toFixed(2)} | Ordered Units: ${totalUnits} units`,
      });
    }
    return cards;
  }

  // 5. Check for Suppliers query
  if (q.includes("supplier") || q.includes("vendor")) {
    const suppliers = await prisma.supplier.findMany({
      where: { shop },
      orderBy: { name: "asc" },
      take: first || 5,
    });
    const cards: any[] = [
      {
        id: "page-suppliers-preview",
        type: "Suppliers",
        title: "🏢 Open Supplier Directory in Stockly",
        url: `${baseUrl}/app/suppliers`,
        description: "Click here to add new suppliers, edit lead times, and view supplier performance.",
      },
    ];
    for (const s of suppliers) {
      cards.push({
        id: `supplier-${s.id}`,
        type: "Supplier",
        title: `Supplier: ${s.name}`,
        url: `${baseUrl}/app/suppliers`,
        description: `Lead Time: ${s.leadTimeDays || 7} days | Contact: ${s.email || "No email"} | Net Terms: ${s.paymentTerms || "Standard"}`,
      });
    }
    return cards;
  }

  // 6. Default: Search inventory items
  const matchedProducts = await prisma.inventoryTracking.findMany({
    where: {
      shop,
      isHidden: false,
      ...(q
        ? {
            OR: [
              { productTitle: { contains: q, mode: "insensitive" } },
              { variantTitle: { contains: q, mode: "insensitive" } },
              { sku: { contains: q, mode: "insensitive" } },
            ],
          }
        : { currentQuantity: { lte: 10 } }),
    },
    include: { supplier: true },
    orderBy: [{ currentQuantity: "asc" }],
    take: first || 10,
  });

  const cards: any[] = [
    {
      id: "page-inventory-preview",
      type: "Product Inventory",
      title: "📦 Open Inventory & Stock Alerts in Stockly",
      url: `${baseUrl}/app/products`,
      description: "Click here to see all products, threshold levels, and restock alerts.",
    },
  ];

  for (const p of matchedProducts) {
    cards.push({
      id: `item-${p.variantId}`,
      type: "Inventory Item",
      title: `${p.productTitle || "Product"} ${p.variantTitle ? `(${p.variantTitle})` : ""}`,
      url: `${baseUrl}/app/products/${p.productId}`,
      description: `Stock: ${p.currentQuantity} units | Velocity: ${p.avgDailySales ? p.avgDailySales.toFixed(1) : "0"}/day | SKU: ${p.sku || "N/A"} | Supplier: ${p.supplier?.name || "None"}`,
    });
  }

  return cards;
}

