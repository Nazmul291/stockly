import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import { createInventoryTransfer, serializeTransfer, type CreateTransferLine } from "../lib/inventory-transfer.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const shop = session.shop;

  if (request.method !== "POST") {
    return Response.json({ success: false, error: "Method not allowed" }, { status: 405 });
  }

  try {
    const contentType = request.headers.get("Content-Type") || "";
    let body: any = {};
    if (contentType.includes("application/json")) {
      body = await request.json();
    } else {
      const formData = await request.formData();
      body = {
        transferType: formData.get("transferType"),
        originLocationId: formData.get("originLocationId"),
        originLocationName: formData.get("originLocationName"),
        destinationLocationId: formData.get("destinationLocationId"),
        destinationLocationName: formData.get("destinationLocationName"),
        carrier: formData.get("carrier"),
        trackingNumber: formData.get("trackingNumber"),
        trackingUrl: formData.get("trackingUrl"),
        expectedArrivalAt: formData.get("expectedArrivalAt") ? new Date(formData.get("expectedArrivalAt") as string) : null,
        note: formData.get("note"),
        referenceNumber: formData.get("referenceNumber"),
        tags: (formData.get("tags") as string)?.split(",").map((t) => t.trim()).filter(Boolean) ?? [],
        lines: JSON.parse((formData.get("lines") as string) || "[]"),
        autoShip: formData.get("autoShip") === "true",
      };
    }

    const {
      transferType,
      originLocationId,
      originLocationName,
      destinationLocationId,
      destinationLocationName,
      carrier,
      trackingNumber,
      trackingUrl,
      expectedArrivalAt,
      note,
      referenceNumber,
      tags = [],
      lines = [],
      autoShip = false,
    } = body;

    const transfer = await createInventoryTransfer(
      shop,
      {
        transferType: transferType ? String(transferType).trim() : undefined,
        originLocationId: String(originLocationId || "").trim(),
        originLocationName: originLocationName ? String(originLocationName).trim() : null,
        destinationLocationId: String(destinationLocationId || "").trim(),
        destinationLocationName: destinationLocationName ? String(destinationLocationName).trim() : null,
        carrier: carrier ? String(carrier).trim() : null,
        trackingNumber: trackingNumber ? String(trackingNumber).trim() : null,
        trackingUrl: trackingUrl ? String(trackingUrl).trim() : null,
        expectedArrivalAt: expectedArrivalAt ? new Date(expectedArrivalAt) : null,
        note: note ? String(note).trim() : null,
        referenceNumber: referenceNumber ? String(referenceNumber).trim() : null,
        tags: Array.isArray(tags) ? tags : [],
        lines: (lines as CreateTransferLine[]).map((l) => ({
          productId: String(l.productId),
          variantId: String(l.variantId),
          productTitle: l.productTitle ?? null,
          variantTitle: l.variantTitle ?? null,
          sku: l.sku ?? null,
          imageUrl: l.imageUrl ?? null,
          orderId: l.orderId ? String(l.orderId).trim() : null,
          orderName: l.orderName ? String(l.orderName).trim() : null,
          customerName: l.customerName ? String(l.customerName).trim() : null,
          quantityTransfer: parseInt(String(l.quantityTransfer), 10) || 0,
        })),
        autoShip: Boolean(autoShip),
      },
      admin,
    );

    return Response.json({ success: true, transfer: serializeTransfer(transfer) });
  } catch (error) {
    console.error("Failed to create inventory transfer:", error);
    return Response.json(
      { success: false, error: error instanceof Error ? error.message : "Failed to create transfer" },
      { status: 400 },
    );
  }
};
