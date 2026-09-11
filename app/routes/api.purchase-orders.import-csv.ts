import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import { getCachedSession, invalidateShopCache } from "../lib/shop-cache.server";
import { publishEvent } from "../lib/broadcast.server";
import { canUseFeature } from "../lib/plan-limits";
import {
  createPurchaseOrder,
  type CreatePurchaseOrderLine,
  type CreatePurchaseOrderShipTo,
} from "../lib/purchase-order.server";
import {
  reconcileCsvRows,
  createDraftProductsForUnmatched,
  type RawCsvRowInput,
  type DraftProductInput,
} from "../lib/purchase-order-import.server";

export const loader = () => new Response("Method Not Allowed", { status: 405 });

export const action = async ({ request }: ActionFunctionArgs) => {
  const { admin, session } = await authenticate.admin(request);
  const shop = session.shop;
  const storeSession = await getCachedSession(shop);
  const plan = storeSession?.plan ?? null;

  if (!canUseFeature(plan, "purchaseOrders")) {
    return Response.json({ success: false, error: "Your current plan does not include purchase orders." }, { status: 403 });
  }

  let body: Record<string, unknown> = {};
  const contentType = request.headers.get("content-type") || "";
  if (contentType.includes("application/json")) {
    body = await request.json();
  } else {
    const form = await request.formData();
    const payload = form.get("payload");
    if (typeof payload === "string") {
      try {
        body = JSON.parse(payload);
      } catch {
        body = {};
      }
    }
  }

  const intent = (body.intent as string) || "";

  // Intent 1: Reconcile parsed CSV rows against store products
  if (intent === "reconcile") {
    const rows = (body.rows as RawCsvRowInput[]) || [];
    if (!Array.isArray(rows) || rows.length === 0) {
      return Response.json({ success: false, error: "No CSV rows provided for reconciliation." });
    }

    try {
      const reconciliation = await reconcileCsvRows(shop, rows);
      return Response.json({ success: true, ...reconciliation });
    } catch (err) {
      console.error("[PO Import] Error during reconciliation:", err);
      return Response.json({ success: false, error: err instanceof Error ? err.message : "Reconciliation failed." });
    }
  }

  // Intent 2: Execute Import - create drafts (if any) + create Purchase Order
  if (intent === "execute_import") {
    const supplierId = (body.supplierId as string)?.trim() || null;
    if (!supplierId) {
      return Response.json({ success: false, error: "Select a supplier for this purchase order." });
    }

    const destinationLocationId = (body.destinationLocationId as string)?.trim() || null;
    const destinationLocationName = (body.destinationLocationName as string)?.trim() || null;
    const matchedLines = (body.matchedLines as Array<{
      productId?: string;
      variantId: string;
      productTitle?: string;
      variantTitle?: string;
      quantityOrdered: number;
      unitCost?: number | null;
      sku?: string | null;
      imageUrl?: string | null;
      locationId?: string | null;
      locationName?: string | null;
    }>) || [];

    const unmatchedDrafts = (body.unmatchedDrafts as DraftProductInput[]) || [];

    const allLines: CreatePurchaseOrderLine[] = [];

    // Add confirmed matched lines
    for (const line of matchedLines) {
      if (line.variantId && line.quantityOrdered > 0) {
        allLines.push({
          productId: line.productId,
          variantId: line.variantId,
          productTitle: line.productTitle,
          variantTitle: line.variantTitle,
          quantityOrdered: line.quantityOrdered,
          unitCost: line.unitCost ?? null,
          sku: line.sku ?? null,
          imageUrl: line.imageUrl ?? null,
          locationId: line.locationId || destinationLocationId,
          locationName: line.locationName || destinationLocationName,
        });
      }
    }

    // Auto-create draft products for unmatched items if merchant opted-in
    if (unmatchedDrafts.length > 0) {
      const draftResult = await createDraftProductsForUnmatched(
        admin,
        shop,
        unmatchedDrafts,
        destinationLocationId || undefined,
      );

      const createdMap = new Map(draftResult.created.map((c) => [c.rowId, c]));

      for (const draft of unmatchedDrafts) {
        const created = createdMap.get(draft.rowId);
        if (created) {
          const qty = (draft as unknown as { quantityOrdered?: number }).quantityOrdered ?? 1;
          allLines.push({
            productId: created.productId,
            variantId: created.variantId,
            productTitle: created.productTitle,
            variantTitle: "Default Title",
            quantityOrdered: qty > 0 ? qty : 1,
            unitCost: created.unitCost ?? null,
            sku: created.sku,
            locationId: destinationLocationId,
            locationName: destinationLocationName,
          });
        }
      }

      if (draftResult.errors.length > 0) {
        console.warn("[PO Import] Warnings during draft creation:", draftResult.errors);
      }
    }

    if (allLines.length === 0) {
      return Response.json({
        success: false,
        error: "No valid product lines to add to purchase order. Please match items or enable draft creation.",
      });
    }

    let shipTo: CreatePurchaseOrderShipTo | undefined;
    if (destinationLocationId) {
      shipTo = {
        locationId: destinationLocationId,
        name: destinationLocationName || undefined,
      };
    }

    const referenceNumber = (body.referenceNumber as string)?.trim() || "";
    const supplierNote = (body.supplierNote as string)?.trim() || "Imported from CSV";
    const currency = (body.currency as string)?.trim() || undefined;

    try {
      const po = await createPurchaseOrder(shop, supplierId, allLines, admin, {
        orderType: "direct",
        referenceNumber,
        supplierNote,
        currency,
        shipTo,
      });

      invalidateShopCache(shop);
      await publishEvent(shop, ["products", "product-detail", "dashboard", "purchase-orders"]).catch(() => {});

      return Response.json({
        success: true,
        purchaseOrderId: po.purchaseOrderId,
        createdCount: allLines.length,
      });
    } catch (err) {
      console.error("[PO Import] Failed to create purchase order:", err);
      return Response.json({
        success: false,
        error: err instanceof Error ? err.message : "Failed to create purchase order.",
      });
    }
  }

  return Response.json({ success: false, error: "Unknown action intent." }, { status: 400 });
};
