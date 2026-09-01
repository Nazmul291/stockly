import type { TransferStatus } from "@prisma/client";
import type { AdminApiContext } from "@shopify/shopify-app-react-router/server";
import prisma from "../db.server";
import {
  setInventoryQuantities,
  activateInventoryAtLocation,
} from "./shopify-inventory.server";
import {
  getShopLocations,
  getVariantLocationLevels,
  type VariantLocationLevel,
} from "./purchase-order.server";

export type CreateTransferLine = {
  productId: string;
  variantId: string;
  productTitle?: string | null;
  variantTitle?: string | null;
  sku?: string | null;
  imageUrl?: string | null;
  quantityTransfer: number;
  orderId?: string | null;
  orderName?: string | null;
  customerName?: string | null;
};

export type CreateTransferInput = {
  transferType?: string;
  originLocationId: string;
  originLocationName?: string | null;
  destinationLocationId: string;
  destinationLocationName?: string | null;
  carrier?: string | null;
  trackingNumber?: string | null;
  trackingUrl?: string | null;
  expectedArrivalAt?: Date | null;
  note?: string | null;
  referenceNumber?: string | null;
  tags?: string[];
  lines: CreateTransferLine[];
  autoShip?: boolean;
};

export function serializeTransfer<T extends { lineItems?: any[] }>(transfer: T): any {
  if (!transfer) return transfer;
  return {
    ...transfer,
    lineItems: transfer.lineItems?.map((li) => ({
      ...li,
      productId: li.productId ? li.productId.toString() : null,
      variantId: li.variantId ? li.variantId.toString() : null,
    })),
  };
}

export function buildTrackingUrl(carrier: string | null | undefined, trackingNumber: string | null | undefined): string | null {
  const num = (trackingNumber ?? "").trim();
  if (!num) return null;
  const c = (carrier ?? "").toLowerCase().trim();

  if (c.includes("fedex")) return `https://www.fedex.com/fedextrack/?trknbr=${encodeURIComponent(num)}`;
  if (c.includes("dhl")) return `https://www.dhl.com/en/express/tracking.html?AWB=${encodeURIComponent(num)}`;
  if (c.includes("ups")) return `https://www.ups.com/track?tracknum=${encodeURIComponent(num)}`;
  if (c.includes("usps")) return `https://tools.usps.com/go/TrackConfirmAction?tLabels=${encodeURIComponent(num)}`;
  if (c.includes("yunexpress") || c.includes("yun")) return `https://www.yuntrack.com/parcelTracking?pNumbers=${encodeURIComponent(num)}`;
  if (c.includes("4px")) return `https://track.4px.com/#/result/0/${encodeURIComponent(num)}`;
  if (c.includes("cainiao")) return `https://global.cainiao.com/newDetail.html?mailNoList=${encodeURIComponent(num)}`;
  if (c.includes("china post") || c.includes("chinapost")) return `https://t.17track.net/en#nums=${encodeURIComponent(num)}`;

  // Default universal multi-carrier tracking
  return `https://t.17track.net/en#nums=${encodeURIComponent(num)}`;
}

export async function syncOrderTransferMetafields(
  admin: AdminApiContext,
  orderIds: string[],
  status: "in_transit" | "completed" | "draft" | "cancelled",
  transferNumber?: string,
) {
  if (!orderIds || orderIds.length === 0) return;
  const uniqueOrderIds = Array.from(new Set(orderIds.filter(Boolean)));
  const metafields = uniqueOrderIds.map((id) => {
    const ownerId = id.startsWith("gid://shopify/Order/") ? id : `gid://shopify/Order/${id}`;
    return {
      ownerId,
      namespace: "stock_alert",
      key: "transfer_status",
      value: status,
      type: "single_line_text_field",
    };
  });

  const mutation = `
    mutation setOrderTransferMetafields($metafields: [MetafieldsSetInput!]!) {
      metafieldsSet(metafields: $metafields) {
        userErrors {
          field
          message
        }
      }
    }
  `;

  try {
    await admin.graphql(mutation, { variables: { metafields } });
  } catch (err) {
    console.warn("Failed to set Shopify order transfer metafields:", err);
  }
}

export async function nextTransferNumber(
  tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0],
  shop: string,
): Promise<string> {
  const latest = await tx.inventoryTransfer.findFirst({
    where: { shop },
    orderBy: { createdAt: "desc" },
    select: { transferNumber: true },
  });

  if (!latest) return "TR-1001";
  const match = latest.transferNumber.match(/(\d+)$/);
  if (!match) return `TR-${Date.now().toString().slice(-4)}`;
  const nextNum = parseInt(match[1], 10) + 1;
  return `TR-${nextNum}`;
}

export async function createInventoryTransfer(
  shop: string,
  input: CreateTransferInput,
  admin?: AdminApiContext,
) {
  const {
    originLocationId,
    destinationLocationId,
    lines,
    carrier,
    trackingNumber,
    expectedArrivalAt,
    note,
    referenceNumber,
    tags = [],
    autoShip = false,
  } = input;

  if (!originLocationId || !destinationLocationId) {
    throw new Error("Please select both origin and destination locations.");
  }
  if (originLocationId === destinationLocationId) {
    throw new Error("Origin and destination locations cannot be the same.");
  }

  const positiveLines = lines.filter((l) => l.quantityTransfer > 0);
  if (positiveLines.length === 0) {
    throw new Error("Add at least one product with a transfer quantity greater than zero.");
  }

  let originLocationName = input.originLocationName?.trim() || "";
  let destinationLocationName = input.destinationLocationName?.trim() || "";

  if (admin && (!originLocationName || !destinationLocationName)) {
    const shopLocs = await getShopLocations(admin).catch(() => []);
    const oLoc = shopLocs.find((l) => l.id === originLocationId);
    const dLoc = shopLocs.find((l) => l.id === destinationLocationId);
    if (oLoc) originLocationName = oLoc.name;
    if (dLoc) destinationLocationName = dLoc.name;
  }

  const variantIds = positiveLines.map((l) => BigInt(l.variantId));
  const trackingRows = await prisma.inventoryTracking.findMany({
    where: { shop, variantId: { in: variantIds } },
  });
  const trackingMap = new Map(trackingRows.map((r) => [r.variantId.toString(), r]));

  const resolvedLines = positiveLines.map((l) => {
    const tracking = trackingMap.get(l.variantId);
    return {
      productId: BigInt(l.productId || tracking?.productId?.toString() || "0"),
      variantId: BigInt(l.variantId),
      productTitle: l.productTitle || tracking?.productTitle || null,
      variantTitle: l.variantTitle || tracking?.variantTitle || null,
      sku: l.sku || tracking?.sku || null,
      imageUrl: l.imageUrl || tracking?.imageUrl || null,
      orderId: l.orderId?.trim() || null,
      orderName: l.orderName?.trim() || null,
      customerName: l.customerName?.trim() || null,
      quantityTransfer: l.quantityTransfer,
      quantityReceived: 0,
    };
  });

  const finalTrackingUrl = input.trackingUrl?.trim() || buildTrackingUrl(carrier, trackingNumber);

  const transfer = await prisma.$transaction(async (tx) => {
    const transferNumber = await nextTransferNumber(tx, shop);
    return tx.inventoryTransfer.create({
      data: {
        shop,
        transferNumber,
        transferType: input.transferType || (resolvedLines.some((l) => l.orderName) ? "order_based" : "product_based"),
        status: autoShip ? "in_transit" : "draft",
        originLocationId,
        originLocationName: originLocationName || originLocationId,
        destinationLocationId,
        destinationLocationName: destinationLocationName || destinationLocationId,
        carrier: carrier?.trim() || null,
        trackingNumber: trackingNumber?.trim() || null,
        trackingUrl: finalTrackingUrl,
        expectedArrivalAt: expectedArrivalAt ?? null,
        shippedAt: autoShip ? new Date() : null,
        note: note?.trim() || null,
        referenceNumber: referenceNumber?.trim() || null,
        tags: tags.map((t) => t.trim()).filter(Boolean),
        lineItems: { create: resolvedLines },
      },
      include: { lineItems: true },
    });
  });

  // If autoShip requested and admin session is available, adjust origin inventory in Shopify
  if (autoShip && admin) {
    await deductOriginInventory(admin, transfer.originLocationId, resolvedLines).catch((err) => {
      console.warn("Failed to automatically deduct origin inventory in Shopify:", err);
    });
  }

  // Sync Shopify order metafields for order-based items
  if (admin) {
    const orderIds = resolvedLines.map((l) => l.orderId).filter(Boolean) as string[];
    if (orderIds.length > 0) {
      await syncOrderTransferMetafields(admin, orderIds, autoShip ? "in_transit" : "draft", transfer.transferNumber);
    }
  }

  return transfer;
}

// Deducts stock from origin location when transfer is marked in transit
async function deductOriginInventory(
  admin: AdminApiContext,
  originLocationId: string,
  lines: Array<{ variantId: bigint; quantityTransfer: number }>,
) {
  const levelsByVariant = await getVariantLocationLevels(admin, lines.map((l) => l.variantId));
  const quantities: Array<{ inventoryItemId: string; locationId: string; quantity: number; changeFromQuantity: null }> = [];

  for (const line of lines) {
    const levels = levelsByVariant.get(line.variantId.toString()) ?? [];
    const originLevel = levels.find((l) => l.locationId === originLocationId);
    if (originLevel && originLevel.inventoryItemId) {
      const newQty = Math.max(0, originLevel.available - line.quantityTransfer);
      quantities.push({
        inventoryItemId: originLevel.inventoryItemId,
        locationId: originLocationId,
        quantity: newQty,
        changeFromQuantity: null,
      });
    }
  }

  if (quantities.length > 0) {
    await setInventoryQuantities(admin, quantities, "movement_created");
  }
}

// Adds stock to destination location when transfer items are received
async function addDestinationInventory(
  admin: AdminApiContext,
  destinationLocationId: string,
  destinationLocationName: string,
  receipts: Array<{ variantId: bigint; quantityReceived: number; productTitle?: string | null; sku?: string | null }>,
  reason: "movement_received" | "movement_canceled" | "received" | "restock" = "movement_received",
) {
  const levelsByVariant = await getVariantLocationLevels(admin, receipts.map((r) => r.variantId));
  const quantities: Array<{ inventoryItemId: string; locationId: string; quantity: number; changeFromQuantity: null }> = [];

  for (const { variantId, quantityReceived, productTitle, sku } of receipts) {
    const levels = levelsByVariant.get(variantId.toString()) ?? [];
    let destLevel = levels.find((l) => l.locationId === destinationLocationId);

    if (!destLevel) {
      const inventoryItemId = levels[0]?.inventoryItemId;
      if (!inventoryItemId) continue;
      const { userErrors } = await activateInventoryAtLocation(admin, inventoryItemId, destinationLocationId);
      if (userErrors.length > 0) {
        throw new Error(`${productTitle ?? sku ?? "Product"}: couldn't activate "${destinationLocationName}" — ${userErrors.join(", ")}`);
      }
      destLevel = { inventoryItemId, locationId: destinationLocationId, locationName: destinationLocationName, available: 0 };
    }

    quantities.push({
      inventoryItemId: destLevel.inventoryItemId,
      locationId: destinationLocationId,
      quantity: destLevel.available + quantityReceived,
      changeFromQuantity: null,
    });
  }

  if (quantities.length > 0) {
    const { userErrors } = await setInventoryQuantities(admin, quantities, reason);
    if (userErrors.length > 0) throw new Error(userErrors.join(", "));
  }
}

function isUuid(str: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(str.trim());
}

function buildTransferWhere(shop: string, transferIdOrNumber: string) {
  return isUuid(transferIdOrNumber)
    ? { id: transferIdOrNumber.trim(), shop }
    : { transferNumber: transferIdOrNumber.trim(), shop };
}

export async function shipInventoryTransfer(
  shop: string,
  transferIdOrNumber: string,
  opts: { carrier?: string | null; trackingNumber?: string | null; trackingUrl?: string | null; expectedArrivalAt?: Date | null },
  admin?: AdminApiContext,
) {
  const transfer = await prisma.inventoryTransfer.findFirst({
    where: buildTransferWhere(shop, transferIdOrNumber),
    include: { lineItems: true },
  });
  if (!transfer) throw new Error("Transfer not found.");
  if (transfer.status !== "draft") throw new Error("Only draft transfers can be marked as in transit.");

  const carrier = opts.carrier !== undefined ? opts.carrier?.trim() || null : transfer.carrier;
  const trackingNumber = opts.trackingNumber !== undefined ? opts.trackingNumber?.trim() || null : transfer.trackingNumber;
  const trackingUrl = opts.trackingUrl !== undefined ? opts.trackingUrl?.trim() || null : buildTrackingUrl(carrier, trackingNumber);

  if (admin) {
    await deductOriginInventory(admin, transfer.originLocationId, transfer.lineItems);
    const orderIds = transfer.lineItems.map((l) => l.orderId).filter(Boolean) as string[];
    if (orderIds.length > 0) {
      await syncOrderTransferMetafields(admin, orderIds, "in_transit", transfer.transferNumber);
    }
  }

  return prisma.inventoryTransfer.update({
    where: { id: transfer.id },
    data: {
      status: "in_transit",
      shippedAt: new Date(),
      carrier,
      trackingNumber,
      trackingUrl,
      expectedArrivalAt: opts.expectedArrivalAt !== undefined ? opts.expectedArrivalAt : transfer.expectedArrivalAt,
    },
    include: { lineItems: true },
  });
}

export async function receiveInventoryTransferItems(
  shop: string,
  transferIdOrNumber: string,
  receipts: Array<{ lineItemId: string; quantityReceived: number }>,
  admin: AdminApiContext,
) {
  const transfer = await prisma.inventoryTransfer.findFirst({
    where: buildTransferWhere(shop, transferIdOrNumber),
    include: { lineItems: true },
  });
  if (!transfer) throw new Error("Transfer not found.");
  if (transfer.status === "completed" || transfer.status === "cancelled") {
    throw new Error("This transfer is already completed or cancelled.");
  }

  const lineItemsById = new Map(transfer.lineItems.map((li) => [li.id, li]));
  const validReceipts = receipts
    .map((r) => {
      const line = lineItemsById.get(r.lineItemId);
      if (!line) return null;
      const remaining = line.quantityTransfer - line.quantityReceived;
      const quantityReceived = Math.max(0, Math.min(r.quantityReceived, remaining));
      return quantityReceived > 0 ? { line, quantityReceived } : null;
    })
    .filter((x): x is { line: (typeof transfer.lineItems)[number]; quantityReceived: number } => x !== null);

  if (validReceipts.length === 0) {
    throw new Error("No valid quantities to receive.");
  }

  // Update Shopify inventory at Destination Location
  await addDestinationInventory(
    admin,
    transfer.destinationLocationId,
    transfer.destinationLocationName,
    validReceipts.map((r) => ({
      variantId: r.line.variantId,
      quantityReceived: r.quantityReceived,
      productTitle: r.line.productTitle,
      sku: r.line.sku,
    })),
  );

  // Update database records in transaction
  return prisma.$transaction(async (tx) => {
    for (const { line, quantityReceived } of validReceipts) {
      await tx.inventoryTransferLineItem.update({
        where: { id: line.id },
        data: { quantityReceived: { increment: quantityReceived } },
      });
    }

    const refreshedLines = await tx.inventoryTransferLineItem.findMany({ where: { transferId: transfer.id } });
    const allReceived = refreshedLines.every((l) => l.quantityReceived >= l.quantityTransfer);
    const anyReceived = refreshedLines.some((l) => l.quantityReceived > 0);

    const nextStatus: TransferStatus = allReceived
      ? "completed"
      : anyReceived
        ? "partially_received"
        : transfer.status;

    if (nextStatus === "completed" && admin) {
      const orderIds = transfer.lineItems.map((l) => l.orderId).filter(Boolean) as string[];
      if (orderIds.length > 0) {
        await syncOrderTransferMetafields(admin, orderIds, "completed", transfer.transferNumber);
      }
    }

    return tx.inventoryTransfer.update({
      where: { id: transfer.id },
      data: {
        status: nextStatus,
        ...(nextStatus === "completed" ? { receivedAt: new Date() } : {}),
      },
      include: { lineItems: true },
    });
  });
}

export async function cancelInventoryTransfer(
  shop: string,
  transferIdOrNumber: string,
  admin?: AdminApiContext,
) {
  const transfer = await prisma.inventoryTransfer.findFirst({
    where: buildTransferWhere(shop, transferIdOrNumber),
    include: { lineItems: true },
  });
  if (!transfer) throw new Error("Transfer not found.");
  if (transfer.status === "completed" || transfer.status === "cancelled") {
    throw new Error("This transfer is already completed or cancelled.");
  }

  // If already shipped (in_transit or partially_received), restore remaining unreceived stock back to origin in Shopify
  if ((transfer.status === "in_transit" || transfer.status === "partially_received") && admin) {
    const unreceivedLines = transfer.lineItems
      .map((l) => ({
        variantId: l.variantId,
        quantityReceived: l.quantityTransfer - l.quantityReceived,
      }))
      .filter((l) => l.quantityReceived > 0);

    if (unreceivedLines.length > 0) {
      await addDestinationInventory(
        admin,
        transfer.originLocationId,
        transfer.originLocationName,
        unreceivedLines,
        "movement_canceled",
      ).catch((err) => console.warn("Failed to restore cancelled transfer stock to origin:", err));
    }
  }

  if (admin) {
    const orderIds = transfer.lineItems.map((l) => l.orderId).filter(Boolean) as string[];
    if (orderIds.length > 0) {
      await syncOrderTransferMetafields(admin, orderIds, "cancelled", transfer.transferNumber);
    }
  }

  return prisma.inventoryTransfer.update({
    where: { id: transfer.id },
    data: { status: "cancelled" },
    include: { lineItems: true },
  });
}

export async function getInventoryTransfersList(
  shop: string,
  opts: {
    status?: string | null;
    search?: string | null;
    locationId?: string | null;
    limit?: number;
    offset?: number;
  } = {},
) {
  const limit = opts.limit ?? 50;
  const offset = opts.offset ?? 0;
  const search = (opts.search ?? "").trim();
  const status = opts.status as TransferStatus | undefined;
  const locationId = (opts.locationId ?? "").trim() || undefined;

  const where = {
    shop,
    ...(status ? { status } : {}),
    ...(locationId ? { OR: [{ originLocationId: locationId }, { destinationLocationId: locationId }] } : {}),
    ...(search
      ? {
          OR: [
            { transferNumber: { contains: search, mode: "insensitive" as const } },
            { trackingNumber: { contains: search, mode: "insensitive" as const } },
            { carrier: { contains: search, mode: "insensitive" as const } },
            { originLocationName: { contains: search, mode: "insensitive" as const } },
            { destinationLocationName: { contains: search, mode: "insensitive" as const } },
            { referenceNumber: { contains: search, mode: "insensitive" as const } },
            { lineItems: { some: { orderName: { contains: search, mode: "insensitive" as const } } } },
          ],
        }
      : {}),
  };

  const [transfers, totalCount, statsCounts] = await Promise.all([
    prisma.inventoryTransfer.findMany({
      where,
      include: { lineItems: true },
      orderBy: { createdAt: "desc" },
      take: limit,
      skip: offset,
    }),
    prisma.inventoryTransfer.count({ where }),
    prisma.inventoryTransfer.groupBy({
      by: ["status"],
      where: { shop },
      _count: true,
    }),
  ]);

  const stats = {
    all: statsCounts.reduce((sum, s) => sum + s._count, 0),
    draft: statsCounts.find((s) => s.status === "draft")?._count ?? 0,
    in_transit: statsCounts.find((s) => s.status === "in_transit")?._count ?? 0,
    partially_received: statsCounts.find((s) => s.status === "partially_received")?._count ?? 0,
    completed: statsCounts.find((s) => s.status === "completed")?._count ?? 0,
    cancelled: statsCounts.find((s) => s.status === "cancelled")?._count ?? 0,
  };

  return { transfers, totalCount, stats };
}

export async function getInventoryTransferDetail(
  shop: string,
  transferIdOrNumber: string,
  admin?: AdminApiContext,
) {
  const transfer = await prisma.inventoryTransfer.findFirst({
    where: buildTransferWhere(shop, transferIdOrNumber),
    include: { lineItems: true },
  });
  if (!transfer) return null;

  let locationLevels = new Map<string, VariantLocationLevel[]>();
  if (admin && transfer.lineItems.length > 0) {
    locationLevels = await getVariantLocationLevels(
      admin,
      transfer.lineItems.map((li) => li.variantId),
    ).catch(() => new Map());
  }

  return { transfer, locationLevels };
}
