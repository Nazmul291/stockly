import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { extensionCorsPreflight, extensionJSON } from "../lib/extension-cors.server";
import {
  stagePurchaseOrder,
  commitPurchaseOrder,
  getStockoutRisks,
  autoLinkSupplier,
} from "../lib/sidekick/sidekick-resolver.server";
import { getCachedSession } from "../lib/shop-cache.server";
import { canUseFeature } from "../lib/plan-limits";
import { publishEvent } from "../lib/broadcast.server";

export const loader = ({ request }: LoaderFunctionArgs) => {
  if (request.method === "OPTIONS") return extensionCorsPreflight();
  return new Response("Method Not Allowed", { status: 405 });
};

export const action = ({ request }: ActionFunctionArgs) =>
  extensionJSON(request, async ({ admin, shop }) => {
    const storeSession = await getCachedSession(shop);
    const plan = storeSession?.plan ?? null;

    let body: any = {};
    try {
      body = await request.json();
    } catch {
      return { success: false, error: "Invalid JSON payload" };
    }

    console.log(`\n========================================`);
    console.log(`🤖 [STOCKLY-SIDEKICK-ACTION] Invoked from shop: ${shop}`);
    console.log(`📦 Action Payload:`, JSON.stringify(body, null, 2));
    console.log(`========================================\n`);

    const { actionType, productQuery, quantity, supplierName, unitCost, confirm, variantId, supplierId, notes, daysAhead } = body;

    switch (actionType) {
      case "get_reorder_recommendation":
      case "create_purchase_order_draft": {
        if (!canUseFeature(plan, "purchaseOrders")) {
          return {
            success: false,
            status: "PLAN_UPGRADE_REQUIRED",
            message: "Purchase Orders and Supplier Management require an Enterprise Plan.",
          };
        }

        // If merchant explicitly confirmed the staging preview card
        if (confirm === true) {
          if (!variantId || !supplierId) {
            return {
              success: false,
              error: "Missing variantId or supplierId for confirmation.",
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
          };
        }

        // Otherwise, run staging & autonomous validation
        if (!productQuery) {
          return {
            success: false,
            status: "NEEDS_INFO",
            message: "Please specify the product title or SKU you want to reorder.",
            missingField: "product",
          };
        }

        const staging = await stagePurchaseOrder({
          shop,
          productQuery: String(productQuery),
          quantity: quantity ? Number(quantity) : undefined,
          supplierName: supplierName ? String(supplierName) : undefined,
          unitCost: unitCost ? Number(unitCost) : undefined,
        });

        return {
          success: true,
          ...staging,
        };
      }

      case "check_stockout_risks": {
        const risks = await getStockoutRisks(shop, daysAhead ? Number(daysAhead) : 14);
        return {
          success: true,
          status: "SUCCESS",
          count: risks.length,
          forecastDays: daysAhead || 14,
          risks,
          message:
            risks.length > 0
              ? `Found ${risks.length} products at imminent risk of stockout within the next ${daysAhead || 14} days.`
              : `Great news! No products are currently projected to stock out within the next ${daysAhead || 14} days.`,
        };
      }

      case "find_transfer_recommendations":
      case "suggest_inventory_transfer": {
        const risks = await getStockoutRisks(shop, 14);
        return {
          success: true,
          status: "SUCCESS",
          recommendations: risks.slice(0, 5).map((r) => ({
            product: r.title,
            sku: r.sku,
            currentStock: r.currentStock,
            recommendedTransferUnits: Math.max(10, r.suggestedReorderQuantity),
            note: "Rebalance stock from central warehouse to location facing stockout.",
          })),
          message: "Analyzed inventory distribution across store locations.",
        };
      }

      case "get_low_stock_summary": {
        const risks = await getStockoutRisks(shop, 7);
        return {
          success: true,
          status: "SUCCESS",
          items: risks,
          message: `Found ${risks.length} low-stock products needing attention.`,
        };
      }

      case "auto_link_supplier": {
        if (!variantId || !supplierName) {
          return { success: false, error: "variantId and supplierName are required." };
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
          message: `Successfully linked supplier "${linked.name}" to product. Future reorders will be automated.`,
        };
      }

      default:
        return {
          success: false,
          error: `Unknown actionType "${actionType}".`,
        };
    }
  });
