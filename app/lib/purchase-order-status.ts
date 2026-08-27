// One definition of the purchase-order lifecycle, shared by every screen.
//
// The status union was previously written out by hand in five places
// (detail, list, filters, the product-page modal, the route action). Adding
// `confirmed` broke all of them at once, which is exactly the argument for
// keeping it in one file — client-safe, so the UI can import it too.

export const PO_STATUSES = [
  "draft",
  "ordered",
  "confirmed",
  "partially_received",
  "received",
  "cancelled",
] as const;

export type PurchaseOrderStatusValue = (typeof PO_STATUSES)[number];

export const PO_STATUS_LABELS: Record<PurchaseOrderStatusValue, string> = {
  draft: "Draft",
  ordered: "Ordered",
  confirmed: "Confirmed",
  partially_received: "Partially Received",
  received: "Received",
  cancelled: "Cancelled",
};

// Progress order for the timeline. `cancelled` is deliberately absent: it's
// an exit, not a step, and rendering it as one would imply every order passes
// through it.
export const PO_TIMELINE: PurchaseOrderStatusValue[] = [
  "draft",
  "ordered",
  "confirmed",
  "partially_received",
  "received",
];

// Stock can arrive against an order that's been placed, acknowledged, or
// part-delivered. A draft hasn't been ordered yet and a cancelled one never
// will be.
export function canReceive(status: string): boolean {
  return status === "ordered" || status === "confirmed" || status === "partially_received";
}

// A purchase order the supplier can still be sent (or re-sent) a copy of.
// Includes `confirmed`: acknowledging an order doesn't stop the supplier
// losing the email and asking for another copy.
export function canSendToSupplier(status: string): boolean {
  return status === "draft" || status === "ordered" || status === "confirmed";
}

// Still outstanding — used to decide whether a product already has stock on
// the way before suggesting another reorder.
export function isPendingStatus(status: string): boolean {
  return status === "draft" || status === "ordered" || status === "confirmed" || status === "partially_received";
}

// Where a status sits on the timeline; -1 for cancelled or anything unknown.
export function timelineIndex(status: string): number {
  return PO_TIMELINE.indexOf(status as PurchaseOrderStatusValue);
}
