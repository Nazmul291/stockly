// Shared by ManagePurchaseOrderModal.tsx (product-detail page) and
// PurchaseOrderDetail.tsx (Purchase Orders page) — both render a "Receive
// Items" control for the same PurchaseOrder record, and used to each carry
// their own copy of this payload-building/validation logic. Client-safe
// (imported by both browser components), not a .server.ts file.

export type ReceivableLineItem = {
  id: string;
  quantityOrdered: number;
  quantityReceived: number;
  quantityDamaged?: number;
  quantityDefective?: number;
  quantityWrongItem?: number;
  quantityMissing?: number;
  quantityRejected?: number;
  rejectionNote?: string | null;
  locationId: string | null;
  locations: { id: string; name: string; available: number }[];
};

export type ReceiptDraft = {
  lineItemId: string;
  quantityReceived: number;
  quantityDamaged?: number;
  quantityDefective?: number;
  quantityWrongItem?: number;
  quantityMissing?: number;
  rejectionNote?: string;
  locationId?: string;
};

export type RejectionInput = {
  damaged?: string;
  defective?: string;
  wrongItem?: string;
  missing?: string;
  note?: string;
};

// Calculate the total discrepancy count from a rejection input draft
export function getRejectionTotal(rej?: RejectionInput): number {
  if (!rej) return 0;
  const d = Math.max(0, parseInt(rej.damaged || "0", 10) || 0);
  const def = Math.max(0, parseInt(rej.defective || "0", 10) || 0);
  const w = Math.max(0, parseInt(rej.wrongItem || "0", 10) || 0);
  const m = Math.max(0, parseInt(rej.missing || "0", 10) || 0);
  return d + def + w + m;
}

// Compute the auto-reduced accepted quantity based on arrival and entered discrepancies
export function computeAutoAccepted(arrivalQty: number | string, rej?: RejectionInput): number {
  const arrival = typeof arrivalQty === "number" ? arrivalQty : (parseInt(arrivalQty || "0", 10) || 0);
  return Math.max(0, arrival - getRejectionTotal(rej));
}

// Total units already accounted for (received + rejected/damaged/defective/missing)
export function totalAccounted(li: {
  quantityReceived: number;
  quantityRejected?: number;
  quantityDamaged?: number;
  quantityDefective?: number;
  quantityWrongItem?: number;
  quantityMissing?: number;
}): number {
  const rejected =
    li.quantityRejected ??
    ((li.quantityDamaged ?? 0) +
      (li.quantityDefective ?? 0) +
      (li.quantityWrongItem ?? 0) +
      (li.quantityMissing ?? 0));
  return (li.quantityReceived || 0) + rejected;
}

// How many units of a line are still outstanding. Never negative: the server
// clamps receipts to the remainder, but a line edited down after a receipt
// could otherwise report a negative remainder to the UI.
export function remainingToReceive(
  li: {
    quantityOrdered: number;
    quantityReceived: number;
    quantityRejected?: number;
    quantityDamaged?: number;
    quantityDefective?: number;
    quantityWrongItem?: number;
    quantityMissing?: number;
  },
  claimResolution?: { status?: string } | null
): number {
  if (claimResolution?.status === "replacement_expected") {
    return Math.max(0, li.quantityOrdered - li.quantityReceived);
  }
  return Math.max(0, li.quantityOrdered - totalAccounted(li));
}

// A line that's accounted for in full. Both receive screens use this to show a
// "Received / Completed" state instead of an input — offering a box that can only be
// ignored (the server clamps to the remainder) invites the merchant to type
// a number that silently does nothing.
export function isLineFullyReceived(
  li: {
    quantityOrdered: number;
    quantityReceived: number;
    quantityRejected?: number;
    quantityDamaged?: number;
    quantityDefective?: number;
    quantityWrongItem?: number;
    quantityMissing?: number;
  },
  claimResolution?: { status?: string } | null
): boolean {
  return li.quantityOrdered > 0 && remainingToReceive(li, claimResolution) === 0;
}

// A variant stocked at more than one location needs the merchant to pick
// which one received the shipment when the line has no fixed locationId
// from creation time (see receivePurchaseOrderItems in purchase-order.server.ts
// for why this can't be guessed). True when at least one line with a pending
// receive quantity is missing that choice.
export function isReceiveLocationMissing(
  lineItems: ReceivableLineItem[],
  quantities: Record<string, string>,
  locationEdits: Record<string, string>,
): boolean {
  return lineItems.some((li) => {
    if (isLineFullyReceived(li)) return false;
    const qty = Math.max(0, parseInt(quantities[li.id] ?? "0") || 0);
    return qty > 0 && !li.locationId && li.locations.length > 1 && !locationEdits[li.id];
  });
}

// Builds the receipts payload the "receive_items" action expects — one entry
// per line item with accepted or rejected quantities entered.
export function buildReceiptDrafts(
  lineItems: ReceivableLineItem[],
  quantities: Record<string, string>,
  locationEdits: Record<string, string>,
  rejections?: Record<string, RejectionInput>,
  claimResolution?: { status?: string } | null,
): ReceiptDraft[] {
  return lineItems
    .map((li) => {
      const remaining = remainingToReceive(li, claimResolution);
      const rawRec = Math.max(0, parseInt(quantities[li.id] ?? "0") || 0);
      const rej = rejections?.[li.id];
      const rawDamaged = Math.max(0, parseInt(rej?.damaged ?? "0") || 0);
      const rawDefective = Math.max(0, parseInt(rej?.defective ?? "0") || 0);
      const rawWrong = Math.max(0, parseInt(rej?.wrongItem ?? "0") || 0);
      const rawMissing = Math.max(0, parseInt(rej?.missing ?? "0") || 0);
      const rawTotal = rawRec + rawDamaged + rawDefective + rawWrong + rawMissing;

      let rec = rawRec;
      let damaged = rawDamaged;
      let defective = rawDefective;
      let wrong = rawWrong;
      let missing = rawMissing;

      // Cap at remaining total
      if (rawTotal > remaining && rawTotal > 0) {
        rec = Math.min(remaining, rawRec);
        const rem1 = remaining - rec;
        damaged = Math.min(rem1, rawDamaged);
        const rem2 = rem1 - damaged;
        defective = Math.min(rem2, rawDefective);
        const rem3 = rem2 - defective;
        wrong = Math.min(rem3, rawWrong);
        const rem4 = rem3 - wrong;
        missing = Math.min(rem4, rawMissing);
      }

      return {
        lineItemId: li.id,
        quantityReceived: rec,
        quantityDamaged: damaged > 0 ? damaged : undefined,
        quantityDefective: defective > 0 ? defective : undefined,
        quantityWrongItem: wrong > 0 ? wrong : undefined,
        quantityMissing: missing > 0 ? missing : undefined,
        rejectionNote: rej?.note?.trim() || undefined,
        locationId: locationEdits[li.id] || undefined,
      };
    })
    .filter(
      (r) =>
        r.quantityReceived > 0 ||
        (r.quantityDamaged ?? 0) > 0 ||
        (r.quantityDefective ?? 0) > 0 ||
        (r.quantityWrongItem ?? 0) > 0 ||
        (r.quantityMissing ?? 0) > 0,
    );
}

export interface PurchaseOrderReceiptItemLog {
  lineItemId: string;
  productId?: string | null;
  variantId?: string | null;
  productTitle: string | null;
  variantTitle: string | null;
  sku: string | null;
  quantityReceived: number;
  quantityDamaged: number;
  quantityDefective: number;
  quantityWrongItem: number;
  quantityMissing: number;
  quantityRejected: number;
  rejectionNote?: string | null;
  locationId?: string | null;
  locationName?: string | null;
  unitCost?: number | null;
}

export interface PurchaseOrderReceiptLog {
  id: string;
  receiptNumber: number;
  grnNumber: string;
  receivedAt: string; // ISO string
  receivedBy?: string | null;
  note?: string | null;
  totalUnitsReceived: number;
  totalUnitsDamaged: number;
  totalUnitsRejected: number;
  items: PurchaseOrderReceiptItemLog[];
}

