import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import {
  shipInventoryTransfer,
  receiveInventoryTransferItems,
  cancelInventoryTransfer,
  buildTrackingUrl,
  serializeTransfer,
} from "../lib/inventory-transfer.server";
import prisma from "../db.server";

export const action = async ({ request, params }: ActionFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const shop = session.shop;
  const transferId = params.id;

  if (!transferId) {
    return Response.json({ success: false, error: "Transfer ID is required" }, { status: 400 });
  }

  let body: any = {};
  try {
    const contentType = request.headers.get("Content-Type") || "";
    if (contentType.includes("application/json")) {
      body = await request.json();
    } else {
      const formData = await request.formData();
      body = Object.fromEntries(formData.entries());
      if (body.receipts && typeof body.receipts === "string") {
        try { body.receipts = JSON.parse(body.receipts); } catch {}
      }
    }

    const { action: actionType } = body;

    if (actionType === "ship") {
      const carrier = body.carrier ? String(body.carrier).trim() : null;
      const trackingNumber = body.trackingNumber ? String(body.trackingNumber).trim() : null;
      const trackingUrl = body.trackingUrl ? String(body.trackingUrl).trim() : buildTrackingUrl(carrier, trackingNumber);
      const expectedArrivalAt = body.expectedArrivalAt ? new Date(body.expectedArrivalAt) : null;

      const transfer = await shipInventoryTransfer(
        shop,
        transferId,
        { carrier, trackingNumber, trackingUrl, expectedArrivalAt },
        admin,
      );
      return Response.json({ success: true, transfer: serializeTransfer(transfer) });
    }

    if (actionType === "receive") {
      const receipts = Array.isArray(body.receipts)
        ? body.receipts.map((r: any) => ({
            lineItemId: String(r.lineItemId),
            quantityReceived: parseInt(String(r.quantityReceived), 10) || 0,
            quantityDamaged: parseInt(String(r.quantityDamaged), 10) || 0,
            quantityDefective: parseInt(String(r.quantityDefective), 10) || 0,
            quantityWrongItem: parseInt(String(r.quantityWrongItem), 10) || 0,
            quantityMissing: parseInt(String(r.quantityMissing), 10) || 0,
            rejectionNote: r.rejectionNote ? String(r.rejectionNote).slice(0, 2000) : undefined,
          }))
        : [];

      const transfer = await receiveInventoryTransferItems(
        shop,
        transferId,
        receipts,
        admin,
      );
      return Response.json({ success: true, transfer: serializeTransfer(transfer) });
    }

    if (actionType === "cancel") {
      const transfer = await cancelInventoryTransfer(shop, transferId, admin);
      return Response.json({ success: true, transfer: serializeTransfer(transfer) });
    }

    if (actionType === "update_tracking") {
      const carrier = body.carrier !== undefined ? (String(body.carrier).trim() || null) : undefined;
      const trackingNumber = body.trackingNumber !== undefined ? (String(body.trackingNumber).trim() || null) : undefined;
      const trackingUrl = body.trackingUrl !== undefined ? (String(body.trackingUrl).trim() || null) : undefined;
      const expectedArrivalAt = body.expectedArrivalAt !== undefined ? (body.expectedArrivalAt ? new Date(body.expectedArrivalAt) : null) : undefined;

      const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(transferId.trim());
      const existing = await prisma.inventoryTransfer.findFirst({
        where: isUuid ? { id: transferId.trim(), shop } : { transferNumber: transferId.trim(), shop },
      });
      if (!existing) {
        return Response.json({ success: false, error: "Transfer not found" }, { status: 404 });
      }

      if (existing.status === "completed" || existing.status === "cancelled") {
        return Response.json(
          { success: false, error: "Tracking details cannot be modified once the transfer is received or canceled." },
          { status: 400 },
        );
      }

      const updated = await prisma.inventoryTransfer.update({
        where: { id: existing.id },
        data: {
          ...(carrier !== undefined ? { carrier } : {}),
          ...(trackingNumber !== undefined ? { trackingNumber } : {}),
          ...(trackingUrl !== undefined ? { trackingUrl } : (trackingNumber ? { trackingUrl: buildTrackingUrl(carrier, trackingNumber) } : {})),
          ...(expectedArrivalAt !== undefined ? { expectedArrivalAt } : {}),
        },
        include: { lineItems: true },
      });
      return Response.json({ success: true, transfer: serializeTransfer(updated) });
    }

    return Response.json({ success: false, error: "Invalid action type" }, { status: 400 });
  } catch (error) {
    console.error(`Failed to perform ${body?.action} on transfer ${transferId}:`, error);
    return Response.json(
      { success: false, error: error instanceof Error ? error.message : "Operation failed" },
      { status: 400 },
    );
  }
};
