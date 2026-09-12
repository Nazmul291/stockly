import type { LoaderFunctionArgs, ActionFunctionArgs, HeadersFunction } from "react-router";
import { useLoaderData, useRevalidator } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import {
  getCachedShopName,
  getCachedShopEmail,
  getCachedShopAddress,
} from "../lib/shop-cache.server";
import {
  getInventoryTransferDetail,
  shipInventoryTransfer,
  receiveInventoryTransferItems,
  cancelInventoryTransfer,
} from "../lib/inventory-transfer.server";
import { TransferDetail, type TransferDetailData } from "../components/transfers/TransferDetail";

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const shop = session.shop;
  const transferId = params.id;

  if (!transferId) {
    throw new Response("Transfer ID required", { status: 400 });
  }

  const [detail, shopName, shopEmail, shopAddress, settings] = await Promise.all([
    getInventoryTransferDetail(shop, transferId, admin),
    getCachedShopName(shop).catch(() => null),
    getCachedShopEmail(shop).catch(() => null),
    getCachedShopAddress(shop).catch(() => null),
    prisma.storeSettings.findUnique({ where: { shop } }).catch(() => null),
  ]);

  if (!detail || !detail.transfer) {
    throw new Response("Transfer not found", { status: 404 });
  }

  const storeName = settings?.brandSenderName || shopName || shop.replace('.myshopify.com', '');
  const storeEmail = shopEmail || settings?.notificationEmail || null;
  const storePhone = shopAddress?.phone || null;

  const t = detail.transfer;
  const transferData: TransferDetailData = {
    id: t.id,
    transferNumber: t.transferNumber,
    transferType: t.transferType || "product_based",
    status: t.status,
    originLocationId: t.originLocationId,
    originLocationName: t.originLocationName,
    destinationLocationId: t.destinationLocationId,
    destinationLocationName: t.destinationLocationName,
    carrier: t.carrier,
    trackingNumber: t.trackingNumber,
    trackingUrl: t.trackingUrl,
    expectedArrivalAt: t.expectedArrivalAt?.toISOString() ?? null,
    shippedAt: t.shippedAt?.toISOString() ?? null,
    receivedAt: t.receivedAt?.toISOString() ?? null,
    note: t.note,
    referenceNumber: t.referenceNumber,
    tags: t.tags,
    createdAt: t.createdAt.toISOString(),
    updatedAt: t.updatedAt.toISOString(),
    lineItems: t.lineItems.map((li) => ({
      id: li.id,
      productId: li.productId.toString(),
      variantId: li.variantId.toString(),
      productTitle: li.productTitle,
      variantTitle: li.variantTitle,
      sku: li.sku,
      imageUrl: li.imageUrl,
      orderId: li.orderId,
      orderName: li.orderName,
      customerName: li.customerName,
      quantityTransfer: li.quantityTransfer,
      quantityReceived: li.quantityReceived,
      quantityDamaged: li.quantityDamaged ?? 0,
      quantityDefective: li.quantityDefective ?? 0,
      quantityWrongItem: li.quantityWrongItem ?? 0,
      quantityMissing: li.quantityMissing ?? 0,
      quantityRejected: li.quantityRejected ?? 0,
      rejectionNote: li.rejectionNote ?? null,
    })),
  };

  return {
    transfer: transferData,
    store: {
      name: storeName,
      email: storeEmail,
      phone: storePhone,
    },
  };
};

export const action = async ({ request, params }: ActionFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const shop = session.shop;
  const transferId = params.id;

  if (!transferId) {
    return Response.json({ success: false, error: "Transfer ID is required" }, { status: 400 });
  }

  const formData = await request.formData();
  const intent = formData.get("intent");

  try {
    if (intent === "ship") {
      const carrier = (formData.get("carrier") as string)?.trim() || null;
      const trackingNumber = (formData.get("trackingNumber") as string)?.trim() || null;
      const expectedArrivalAt = formData.get("expectedArrivalAt") ? new Date(formData.get("expectedArrivalAt") as string) : null;

      await shipInventoryTransfer(shop, transferId, { carrier, trackingNumber, expectedArrivalAt }, admin);
      return Response.json({ success: true });
    }

    if (intent === "receive") {
      const rawReceipts = (formData.get("receipts") as string) || "[]";
      const receipts = JSON.parse(rawReceipts);
      await receiveInventoryTransferItems(shop, transferId, receipts, admin);
      return Response.json({ success: true });
    }

    if (intent === "cancel") {
      await cancelInventoryTransfer(shop, transferId, admin);
      return Response.json({ success: true });
    }

    return Response.json({ success: false, error: "Unknown action" }, { status: 400 });
  } catch (error) {
    return Response.json(
      { success: false, error: error instanceof Error ? error.message : "Action failed" },
      { status: 400 },
    );
  }
};

export default function TransferDetailPage() {
  const { transfer, store } = useLoaderData<typeof loader>();
  const revalidator = useRevalidator();

  return (
    <div style={{ minHeight: "100vh", backgroundColor: "#f8fafc" }}>
      <TransferDetail
        transfer={transfer}
        store={store}
        onRefresh={() => revalidator.revalidate()}
      />
    </div>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};

export function ErrorBoundary() {
  return boundary.error(null);
}
