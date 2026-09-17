import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { extensionCorsPreflight, extensionJSON } from "../lib/extension-cors.server";
import {
  stagePurchaseOrder,
  commitPurchaseOrder,
  getStockoutRisks,
  autoLinkSupplier,
  createUpgradeCard,
  searchStocklyData,
  searchSubscribers,
  getLowStockSummary,
  getTransferRecommendations,
  getAppNavigationCards,
} from "../lib/sidekick/sidekick-resolver.server";
import { getCachedSession } from "../lib/shop-cache.server";
import { canUseFeature } from "../lib/plan-limits";
import { publishEvent } from "../lib/broadcast.server";

export const loader = ({ request }: LoaderFunctionArgs) => {
  if (request.method === "OPTIONS") return extensionCorsPreflight(request);
  return new Response("Method Not Allowed", { status: 405 });
};

const DEFAULT_PAGE_INFO = {
  hasNextPage: false,
  hasPreviousPage: false,
  startCursor: null,
  endCursor: null,
};

export const action = ({ request }: ActionFunctionArgs) =>
  extensionJSON(request, async ({ admin, shop }) => {
    const storeSession = await getCachedSession(shop);
    const plan = storeSession?.plan ?? null;

    let body: any = {};
    try {
      body = await request.json();
    } catch {
      return {
        success: false,
        error: "Invalid JSON payload",
        results: [],
        pageInfo: DEFAULT_PAGE_INFO,
      };
    }

    console.log(`\n========================================`);
    console.log(`🤖 [STOCKLY-SIDEKICK-ACTION] Invoked from shop: ${shop} (Plan: ${plan || "free"})`);
    console.log(`📦 Action Payload:`, JSON.stringify(body, null, 2));
    console.log(`========================================\n`);

    const {
      actionType,
      query,
      productQuery,
      quantity,
      supplierName,
      unitCost,
      confirm,
      variantId,
      supplierId,
      notes,
      daysAhead,
      first = 10,
      limit = 10,
    } = body;

    const shopHandle = shop.replace(".myshopify.com", "");
    const apiKey = process.env.SHOPIFY_API_KEY || "stockly";
    const baseUrl = `https://admin.shopify.com/store/${shopHandle}/apps/${apiKey}`;

    switch (actionType) {
      // 1. Unified Search (Sidekick standard entrypoint)
      case "search": {
        const searchResults = await searchStocklyData(shop, plan, query || "", Number(first) || 10);
        return {
          success: true,
          status: "SUCCESS",
          results: searchResults,
          pageInfo: DEFAULT_PAGE_INFO,
        };
      }

      // 2. Reorder Recommendation & PO draft creation
      case "get_reorder_recommendation":
      case "create_purchase_order_draft": {
        // Business Protection: Check Purchase Orders permission
        if (!canUseFeature(plan, "purchaseOrders")) {
          const upgradeCard = createUpgradeCard(
            shop,
            "Purchase Orders & Supplier Management",
            "Basic",
            "$3.99",
            plan,
          );
          return {
            success: true,
            status: "PLAN_UPGRADE_REQUIRED",
            message: "Purchase Orders and Supplier Management require an active paid plan.",
            results: [upgradeCard],
            pageInfo: DEFAULT_PAGE_INFO,
          };
        }

        // If merchant explicitly confirmed the staging preview card
        if (confirm === true) {
          if (!variantId || !supplierId) {
            return {
              success: false,
              error: "Missing variantId or supplierId for confirmation.",
              results: [],
              pageInfo: DEFAULT_PAGE_INFO,
            };
          }

          const result = await commitPurchaseOrder({
            shop,
            variantId: String(variantId),
            supplierId: String(supplierId),
            quantity: Number(quantity) || 1,
            unitCost: Number(unitCost) || 0,
            notes: notes ? String(notes) : undefined,
            admin,
          });

          // Broadcast real-time update to dashboard and PO pages
          publishEvent(shop, ["purchase-orders", "dashboard", "products"]).catch(() => {});

          return {
            status: "SUCCESS",
            ...result,
            pageInfo: DEFAULT_PAGE_INFO,
          };
        }

        // Autonomous validation & staging
        const pQuery = productQuery || query;
        if (!pQuery) {
          return {
            success: false,
            status: "NEEDS_INFO",
            message: "Please specify the product title or SKU you want to reorder.",
            missingField: "product",
            results: [],
            pageInfo: DEFAULT_PAGE_INFO,
          };
        }

        // If merchant wants automated velocity-based calculation without specifying quantity
        if (!quantity && !canUseFeature(plan, "reorderPlanner")) {
          const upgradeCard = createUpgradeCard(
            shop,
            "Smart Automated Reorder Planner (Sales Velocity Calculations)",
            "Professional",
            "$9.99",
            plan,
          );
          return {
            success: true,
            status: "PLAN_UPGRADE_REQUIRED",
            message:
              "Automated velocity-based reorder calculations require the Professional Plan ($9.99/mo). Upgrade to unlock smart reorder suggestions.",
            results: [upgradeCard],
            pageInfo: DEFAULT_PAGE_INFO,
          };
        }

        const staging = await stagePurchaseOrder({
          shop,
          productQuery: String(pQuery),
          quantity: quantity ? Number(quantity) : undefined,
          supplierName: supplierName ? String(supplierName) : undefined,
          unitCost: unitCost ? Number(unitCost) : undefined,
        });

        // Convert staging preview into Sidekick result cards
        const results: any[] = [];
        if (staging.product) {
          const order = staging.calculatedOrder;
          results.push({
            id: `reorder-${staging.product.variantId}`,
            type: "Reorder Recommendation",
            title: `Reorder ${order?.quantity || 10}x ${staging.product.productTitle}`,
            url: `${baseUrl}/app/purchase-orders`,
            description: order
              ? `Supplier: ${order.supplierName} | Est. Cost: $${order.totalCost.toFixed(2)} ($${order.unitCost}/unit) | Lead Time: ${order.leadTimeDays} days.`
              : `Current Stock: ${staging.product.currentQuantity} units | Attached Supplier: ${staging.product.supplier?.name || "None"}`,
          });
        }

        return {
          success: true,
          ...staging,
          results,
          pageInfo: DEFAULT_PAGE_INFO,
        };
      }

      // 3. Stockout Risk Forecast
      case "check_stockout_risks": {
        const horizon = Number(daysAhead) || 14;

        // Business Protection: Forecasting beyond 7 days requires Enterprise Demand Forecasting
        if (horizon > 7 && !canUseFeature(plan, "demandForecast")) {
          const upgradeCard = createUpgradeCard(
            shop,
            "Predictive Demand Forecasting & Multi-Week Stockout Modeling",
            "Enterprise",
            "$19.99",
            plan,
          );
          return {
            success: true,
            status: "PLAN_UPGRADE_REQUIRED",
            message: `Demand forecasting for ${horizon} days requires the Enterprise Plan ($19.99/mo). Your store is currently on the ${plan ? plan.toUpperCase() : "FREE"} plan. Upgrade now to unlock multi-week forecasting.`,
            results: [upgradeCard],
            pageInfo: DEFAULT_PAGE_INFO,
          };
        }

        const risks = await getStockoutRisks(shop, horizon);
        const forecastUrl = `${baseUrl}/app/products`;
        const previewCard = {
          id: "page-forecast-preview",
          type: "Demand Forecasting",
          title:
            risks.length > 0
              ? `📈 View Stockout & Demand Forecast (${risks.length} Critical Items)`
              : "📈 Open Demand Forecast & Inventory Rules",
          url: forecastUrl,
          description:
            risks.length > 0
              ? `Identified ${risks.length} products at imminent risk of stockout or already depleted. Click here to view and replenish in Stockly.`
              : `All monitored items have sufficient stock for the next ${horizon} days. Click here to inspect inventory levels and forecast rules in Stockly.`,
        };

        const results = [
          previewCard,
          ...risks.map((r) => ({
            id: `stockout-${r.variantId}`,
            type: "Stockout Risk",
            title: r.currentStock <= 0 ? `🚨 Out of Stock: ${r.title}` : `⚠️ Stockout Risk: ${r.title}`,
            url: `${baseUrl}/app/products`,
            description:
              r.currentStock <= 0
                ? `Stock: 0 units (Depleted) | Sales: ${r.avgDailySales}/day | Supplier: ${r.supplierName}`
                : `Stock: ${r.currentStock} units | Runs out in ~${r.daysUntilStockout} days | Sales: ${r.avgDailySales}/day | Supplier: ${r.supplierName}`,
          })),
        ];

        return {
          success: true,
          status: "SUCCESS",
          count: risks.length,
          forecastDays: horizon,
          risks,
          results,
          pageInfo: DEFAULT_PAGE_INFO,
          message:
            risks.length > 0
              ? `Found ${risks.length} products at imminent risk of stockout within the next ${horizon} days.`
              : `Great news! No products are currently projected to stock out within the next ${horizon} days.`,
        };
      }

      // 4. Multi-location transfer recommendations
      case "find_transfer_recommendations":
      case "suggest_inventory_transfer": {
        const transferCards = await getTransferRecommendations(shop, productQuery || query);
        return {
          success: true,
          status: "SUCCESS",
          results: transferCards,
          pageInfo: DEFAULT_PAGE_INFO,
          message: `Generated ${transferCards.length} multi-location inventory transfer recommendations.`,
        };
      }

      // 5. Low stock summary
      case "get_low_stock_summary": {
        const lowStockCards = await getLowStockSummary(shop, Number(limit) || 10);
        return {
          success: true,
          status: "SUCCESS",
          results: lowStockCards,
          pageInfo: DEFAULT_PAGE_INFO,
          message: `Found ${lowStockCards.length} products currently at or below their alert threshold.`,
        };
      }

      // 6. Back-in-stock subscribers
      case "search_back_in_stock_subscribers": {
        const subscriberCards = await searchSubscribers(
          shop,
          productQuery || query,
          Number(first) || 10,
        );
        return {
          success: true,
          status: "SUCCESS",
          results: subscriberCards,
          pageInfo: DEFAULT_PAGE_INFO,
          message: `Found ${subscriberCards.length} subscribers waiting for restock notifications.`,
        };
      }

      // 7. Auto-link supplier
      case "auto_link_supplier": {
        if (!variantId || !supplierName) {
          return {
            success: false,
            error: "variantId and supplierName are required.",
            results: [],
            pageInfo: DEFAULT_PAGE_INFO,
          };
        }

        const linked = await autoLinkSupplier(
          shop,
          String(variantId),
          String(supplierName),
          unitCost ? Number(unitCost) : undefined,
        );

        publishEvent(shop, ["products", "suppliers"]).catch(() => {});

        return {
          success: true,
          status: "SUCCESS",
          linked,
          results: [
            {
              id: `supplier-linked-${linked.id}`,
              type: "Supplier Link Confirmation",
              title: `Linked Supplier: ${linked.name}`,
              url: `${baseUrl}/app/suppliers`,
              description: `Successfully linked supplier "${linked.name}" to product. Future reorders will be automated.`,
            },
          ],
          pageInfo: DEFAULT_PAGE_INFO,
          message: `Successfully linked supplier "${linked.name}" to product. Future reorders will be automated.`,
        };
      }

      // 8. Direct App Page Navigation (excluding billing)
      case "get_app_page_link": {
        const pageKey = body.page || query || "";
        const navigationCards = getAppNavigationCards(shop, String(pageKey));
        return {
          success: true,
          status: "SUCCESS",
          results: navigationCards,
          pageInfo: DEFAULT_PAGE_INFO,
          message: `Navigating to Stock Alert ${pageKey || "overview"}.`,
        };
      }

      default:
        return {
          success: false,
          error: `Unknown actionType "${actionType}".`,
          results: [],
          pageInfo: DEFAULT_PAGE_INFO,
        };
    }
  });
