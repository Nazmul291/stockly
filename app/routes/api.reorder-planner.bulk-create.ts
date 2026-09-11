import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import { createPurchaseOrder, type CreatePurchaseOrderLine } from "../lib/purchase-order.server";
import { invalidateShopCache } from "../lib/shop-cache.server";
import { publishEvent } from "../lib/broadcast.server";

export interface BulkCreateOrderPayload {
  supplierId: string;
  locationId?: string | null;
  locationName?: string | null;
  lines: {
    variantId: string;
    quantityOrdered: number;
    unitCost?: number | null;
    locationId?: string | null;
    locationName?: string | null;
  }[];
}

export const action = async ({ request }: ActionFunctionArgs) => {
  if (request.method !== "POST") {
    return Response.json({ success: false, error: "Method not allowed" }, { status: 405 });
  }

  const { admin, session } = await authenticate.admin(request);
  const shop = session.shop;

  try {
    let payload: { orders?: BulkCreateOrderPayload[] } = {};

    const contentType = request.headers.get("content-type") || "";
    if (contentType.includes("application/json")) {
      payload = await request.json();
    } else {
      const formData = await request.formData();
      const rawOrders = formData.get("orders");
      if (rawOrders) {
        payload = { orders: JSON.parse(String(rawOrders)) };
      }
    }

    const orders = payload.orders;
    if (!orders || !Array.isArray(orders) || orders.length === 0) {
      return Response.json({ success: false, error: "No orders provided for bulk drafting." }, { status: 400 });
    }

    const createdPOs: { id: string; poNumber: number; supplierName: string | null }[] = [];
    const errors: { supplierId: string; error: string }[] = [];

    for (const order of orders) {
      const validLines: CreatePurchaseOrderLine[] = (order.lines || [])
        .filter((l) => l.quantityOrdered > 0)
        .map((l) => ({
          variantId: l.variantId,
          quantityOrdered: l.quantityOrdered,
          unitCost: l.unitCost ?? null,
          locationId: l.locationId || order.locationId || null,
          locationName: l.locationName || order.locationName || null,
        }));

      if (validLines.length === 0) continue;

      try {
        const po = await createPurchaseOrder(
          shop,
          order.supplierId,
          validLines,
          admin,
          order.locationId
            ? {
                shipTo: {
                  locationId: order.locationId,
                  name: order.locationName ?? null,
                  contactName: null,
                  phone: null,
                  address1: null,
                  address2: null,
                  city: null,
                  province: null,
                  zip: null,
                  country: null,
                },
              }
            : undefined,
        );

        createdPOs.push({
          id: po.purchaseOrderId,
          poNumber: po.poNumber,
          supplierName: po.supplierName,
        });
      } catch (err) {
        console.error(`[BulkCreatePO] Failed for supplier ${order.supplierId}:`, err);
        errors.push({
          supplierId: order.supplierId,
          error: err instanceof Error ? err.message : "Failed to create PO",
        });
      }
    }

    if (createdPOs.length === 0 && errors.length > 0) {
      return Response.json(
        { success: false, error: errors.map((e) => e.error).join("; ") },
        { status: 400 },
      );
    }

    await invalidateShopCache(shop);
    await publishEvent(shop, ["purchase-orders", "dashboard"]);

    return Response.json({
      success: true,
      count: createdPOs.length,
      created: createdPOs,
      errors: errors.length > 0 ? errors : undefined,
    });
  } catch (error) {
    console.error("[BulkCreatePO:Fatal]", error);
    return Response.json(
      { success: false, error: error instanceof Error ? error.message : "Internal error creating purchase orders." },
      { status: 500 },
    );
  }
};
