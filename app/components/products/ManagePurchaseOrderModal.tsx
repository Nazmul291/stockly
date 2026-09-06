import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useFetcher } from "react-router";
import { STATUS_STYLE } from "../purchase-orders/PurchaseOrderList";
import type { ProductPurchaseOrderRow } from "../../lib/product-detail.server";
import { useProductDetailStore } from "../../stores/product-detail-store";
import { StatusPill } from "../StatusPill";
import { PLATFORM_THEME } from "../../lib/platform-orders";
import {
  totalAccounted,
  remainingToReceive,
  isLineFullyReceived,
  isReceiveLocationMissing,
  buildReceiptDrafts,
  getRejectionTotal,
  computeAutoAccepted,
  type RejectionInput,
} from "../../lib/purchase-order-receive";

type ActionResult = { success: boolean; error?: string; intent?: string };

// One modal for every PO-lifecycle action, opened from a single "Edit"
// button per row instead of a cluttered row of separate buttons.
//
// A draft can still be edited here (quantity/unit cost/supplier) via "Save
// Changes", which keeps it in draft. "Order Now" saves whatever is currently
// in the form AND places the order in one step — it used to take two
// separate clicks ("Send to Supplier" then "Mark as Ordered"); this
// consolidates both into the single action a merchant actually wants
// ("just order it"), sending the supplier email automatically instead of
// requiring a second manual step.
//
// For platform orders (AliExpress, Alibaba...), "Mark as Ordered" is provided
// along with a direct "Open on Platform ↗" button without firing supplier emails.
export function ManagePurchaseOrderModal({
  po,
  suppliers,
  productTitle,
  onClose,
  onChanged,
}: {
  po: ProductPurchaseOrderRow;
  suppliers: { id: string; name: string }[];
  productTitle: string;
  onClose: () => void;
  onChanged: () => void;
}) {
  const editFetcher = useFetcher<ActionResult>();
  const actionFetcher = useFetcher<ActionResult>();
  const updatePurchaseOrder = useProductDetailStore((s) => s.updatePurchaseOrder);
  const busy = editFetcher.state !== "idle" || actionFetcher.state !== "idle";
  const lastActionIntent = actionFetcher.data?.intent;

  const isPlatform = po.orderType === "platform";
  const isDraft = po.status === "draft";
  const canResend = !isPlatform && po.status === "ordered";
  const canReceive = po.status === "ordered" || po.status === "confirmed" || po.status === "partially_received";

  const [lineEdits, setLineEdits] = useState<Record<string, { quantityOrdered: string; unitCost: string }>>(() =>
    Object.fromEntries(po.lineItems.map((li) => [li.id, { quantityOrdered: String(li.quantityOrdered), unitCost: li.unitCost != null ? String(li.unitCost) : "" }])),
  );
  const [supplierId, setSupplierId] = useState(po.supplierId ?? "");
  const [referenceNumber, setReferenceNumber] = useState(po.referenceNumber ?? "");
  const [supplierNote, setSupplierNote] = useState(po.supplierNote ?? "");
  const [terms, setTerms] = useState(po.terms ?? "");
  const [tagsInput, setTagsInput] = useState(po.tags.join(", "));

  const [arrivalEdits, setArrivalEdits] = useState<Record<string, string>>(() =>
    Object.fromEntries(po.lineItems.map((li) => [li.id, String(remainingToReceive(li))])),
  );
  const [quantities, setQuantities] = useState<Record<string, string>>(() =>
    Object.fromEntries(po.lineItems.map((li) => [li.id, String(remainingToReceive(li))])),
  );
  const [rejectionEdits, setRejectionEdits] = useState<Record<string, RejectionInput>>({});
  const [openDiscrepancyFor, setOpenDiscrepancyFor] = useState<Record<string, boolean>>({});
  const [copiedClaim, setCopiedClaim] = useState(false);
  const [locationEdits, setLocationEdits] = useState<Record<string, string>>(() =>
    Object.fromEntries(po.lineItems.map((li) => [li.id, li.locations.length === 1 ? li.locations[0].id : ""])),
  );

  function handleArrivalChange(lineId: string, val: string, max: number) {
    setArrivalEdits((prev) => ({ ...prev, [lineId]: val }));
    const arrival = val.trim() === "" ? 0 : Math.max(0, parseInt(val, 10) || 0);
    const rej = rejectionEdits[lineId];
    const autoAccept = computeAutoAccepted(arrival, rej);
    setQuantities((prev) => ({ ...prev, [lineId]: String(autoAccept) }));
  }

  function handleRejectionChange(
    lineId: string,
    field: "damaged" | "defective" | "wrongItem" | "missing" | "note",
    val: string,
    max: number,
  ) {
    setRejectionEdits((prev) => {
      const current = prev[lineId] || {};
      const updated = { ...current, [field]: val };

      if (field !== "note") {
        const arrivalVal = arrivalEdits[lineId];
        const arrival = arrivalVal !== undefined && arrivalVal.trim() !== ""
          ? Math.max(0, parseInt(arrivalVal, 10) || 0)
          : max;
        const autoAccept = computeAutoAccepted(arrival, updated);
        setQuantities((rPrev) => ({
          ...rPrev,
          [lineId]: String(autoAccept),
        }));
      }

      return { ...prev, [lineId]: updated };
    });
  }

  // Builds the same lineItems/supplier patch Save Changes and Order Now both
  // submit to the server, and applies it straight to the store so the row
  // beneath (and this still-open modal, via its `po` prop) reflect it
  // immediately instead of waiting on onChanged()'s background refetch.
  function currentTags() {
    return tagsInput.split(",").map((t: string) => t.trim()).filter(Boolean);
  }

  function draftPatch() {
    const supplierName = isPlatform
      ? (po.platformName ?? "Platform Order")
      : (suppliers.find((s) => s.id === supplierId)?.name ?? po.supplierName);
    const lineItems = po.lineItems.map((li) => ({
      ...li,
      quantityOrdered: Math.max(0, parseInt(lineEdits[li.id]?.quantityOrdered ?? "0") || 0),
      unitCost: lineEdits[li.id]?.unitCost.trim() ? parseFloat(lineEdits[li.id].unitCost) : null,
    }));
    return {
      supplierId: isPlatform ? null : supplierId,
      supplierName,
      lineItems,
      quantityOrdered: lineItems.reduce((sum, li) => sum + li.quantityOrdered, 0),
      referenceNumber: referenceNumber.trim() || null,
      supplierNote: supplierNote.trim() || null,
      terms: terms.trim() || null,
      tags: currentTags(),
    };
  }

  useEffect(() => {
    if (editFetcher.state !== "idle" || !editFetcher.data?.success) return;
    updatePurchaseOrder(po.id, draftPatch());
    onChanged();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editFetcher.state, editFetcher.data]);

  useEffect(() => {
    if (actionFetcher.state !== "idle" || !actionFetcher.data?.success) return;
    if (actionFetcher.data.intent === "order_now") {
      updatePurchaseOrder(po.id, { ...draftPatch(), status: "ordered" });
    } else if (actionFetcher.data.intent === "mark_ordered") {
      updatePurchaseOrder(po.id, { ...draftPatch(), status: isPlatform ? "confirmed" : "ordered" });
    }
    onChanged();
    if (actionFetcher.data.intent === "receive_items") onClose();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [actionFetcher.state, actionFetcher.data]);

  const hasValidLine = Object.values(lineEdits).some((e) => (parseInt(e.quantityOrdered) || 0) > 0);

  function saveChanges() {
    const patch = draftPatch();
    editFetcher.submit(
      {
        intent: "update_line_items",
        lineItems: JSON.stringify(patch.lineItems.map((li) => ({ id: li.id, quantityOrdered: li.quantityOrdered, unitCost: li.unitCost }))),
        supplierId: isPlatform ? "" : supplierId,
        referenceNumber,
        supplierNote,
        terms,
        tags: JSON.stringify(patch.tags),
      },
      { method: "post", action: `/app/purchase-orders/${po.id}` },
    );
  }

  function orderNow() {
    const patch = draftPatch();
    actionFetcher.submit(
      {
        intent: "order_now",
        lineItems: JSON.stringify(patch.lineItems.map((li) => ({ id: li.id, quantityOrdered: li.quantityOrdered, unitCost: li.unitCost }))),
        supplierId: isPlatform ? "" : supplierId,
        referenceNumber,
        supplierNote,
        terms,
        tags: JSON.stringify(patch.tags),
      },
      { method: "post", action: `/app/purchase-orders/${po.id}` },
    );
  }

  function markPlatformOrdered() {
    const patch = draftPatch();
    actionFetcher.submit(
      {
        intent: "mark_ordered",
        lineItems: JSON.stringify(patch.lineItems.map((li) => ({ id: li.id, quantityOrdered: li.quantityOrdered, unitCost: li.unitCost }))),
        referenceNumber,
        supplierNote,
        tags: JSON.stringify(patch.tags),
      },
      { method: "post", action: `/app/purchase-orders/${po.id}` },
    );
  }

  function act(intent: string) {
    actionFetcher.submit({ intent }, { method: "post", action: `/app/purchase-orders/${po.id}` });
  }

  const locationMissing = isReceiveLocationMissing(po.lineItems, quantities, locationEdits);

  function handleReceive() {
    const receipts = buildReceiptDrafts(po.lineItems, quantities, locationEdits, rejectionEdits);
    if (receipts.length === 0) return;
    actionFetcher.submit(
      { intent: "receive_items", receipts: JSON.stringify(receipts) },
      { method: "post", action: `/app/purchase-orders/${po.id}` },
    );
  }

  const s = STATUS_STYLE[po.status];

  // Portal to <body> — this modal is triggered from inside a <table> row
  // (ProductPurchaseOrdersList), and a fixed-position overlay div isn't
  // valid as a direct child of a <tr>. Font is set explicitly here because
  // the portal escapes <s-page>'s DOM subtree, where the admin's Inter font
  // is actually applied — without this it silently falls back to the
  // browser default serif/sans-serif instead of matching the rest of the app.
  return createPortal(
    <div
      style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)", zIndex: 1000, display: "flex", alignItems: "center", justifyContent: "center", padding: 16, fontFamily: "Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif" }}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div style={{ background: "#fff", borderRadius: 12, width: "100%", maxWidth: 580, maxHeight: "88vh", display: "flex", flexDirection: "column", boxShadow: "0 20px 60px rgba(0,0,0,0.2)", overflow: "hidden" }}>
        <div style={{ padding: "20px 24px 16px", borderBottom: "1px solid #f3f4f6", display: "flex", alignItems: "center", justifyContent: "space-between", flexShrink: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <p style={{ margin: 0, fontWeight: 700, fontSize: 16, color: "#111827" }}>PO #{po.poNumber}</p>
            {isPlatform && (
              <span
                style={{
                  fontSize: 11,
                  fontWeight: 600,
                  padding: "2px 8px",
                  borderRadius: 12,
                  background: PLATFORM_THEME[po.platformName ?? ""]?.bg ?? "#f3f4f6",
                  color: PLATFORM_THEME[po.platformName ?? ""]?.color ?? "#4b5563",
                  border: `1px solid ${PLATFORM_THEME[po.platformName ?? ""]?.border ?? "#e5e7eb"}`,
                }}
              >
                🌐 {po.platformName ?? "Platform"}
              </span>
            )}
            <StatusPill label={s.label} bg={s.bg} color={s.color} />
          </div>
          <button onClick={onClose} style={{ background: "none", border: "none", cursor: "pointer", color: "#9ca3af", fontSize: 20, lineHeight: 1, padding: 4 }}>
            ✕
          </button>
        </div>

        <div style={{ overflowY: "auto", flex: 1, padding: "16px 24px" }}>
          {((editFetcher.data && !editFetcher.data.success) || (actionFetcher.data && !actionFetcher.data.success)) && (
            <div style={{ background: "#fee2e2", border: "1px solid #fca5a5", borderRadius: 6, padding: "8px 12px", marginBottom: 16, color: "#991b1b", fontSize: 13 }}>
              {editFetcher.data?.error || actionFetcher.data?.error}
            </div>
          )}

          {isDraft && (
            <>
              {isPlatform ? (
                <div style={{ background: "#f9fafb", border: "1px solid #e5e7eb", borderRadius: 8, padding: "10px 12px", marginBottom: 14 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
                    <span style={{ fontSize: 12, fontWeight: 600, color: "#374151" }}>
                      Platform: {po.platformName ?? "Marketplace"}
                    </span>
                    {po.platformUrl && (
                      <a
                        href={po.platformUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{ fontSize: 12, color: "#2563eb", fontWeight: 600, textDecoration: "none" }}
                      >
                        Open on {po.platformName ?? "Platform"} ↗
                      </a>
                    )}
                  </div>
                  {po.platformUrl && (
                    <div style={{ fontSize: 11, color: "#6b7280", wordBreak: "break-all" }}>
                      {po.platformUrl}
                    </div>
                  )}
                </div>
              ) : (
                <>
                  <label htmlFor="manage-po-supplier" style={{ display: "block", fontSize: 12, fontWeight: 500, color: "#6b7280", marginBottom: 4 }}>Supplier</label>
                  <select
                    id="manage-po-supplier"
                    value={supplierId}
                    onChange={(e) => setSupplierId(e.target.value)}
                    style={{ width: "100%", border: "1px solid #d1d5db", borderRadius: 6, padding: "7px 10px", fontSize: 13, marginBottom: 14 }}
                  >
                    {suppliers.map((sOpt) => (
                      <option key={sOpt.id} value={sOpt.id}>{sOpt.name}</option>
                    ))}
                  </select>
                </>
              )}

              <div style={{ display: "flex", flexDirection: "column", gap: 10, marginBottom: 14 }}>
                <div>
                  <label style={{ display: "block", fontSize: 12, color: "#6b7280", marginBottom: 4 }}>Reference number</label>
                  <input
                    type="text" maxLength={255} value={referenceNumber} onChange={(e) => setReferenceNumber(e.target.value)}
                    style={{ width: "100%", border: "1px solid #d1d5db", borderRadius: 6, padding: "6px 10px", fontSize: 13, boxSizing: "border-box" }}
                  />
                </div>
                <div>
                  <label style={{ display: "block", fontSize: 12, color: "#6b7280", marginBottom: 4 }}>Note to supplier</label>
                  <textarea
                    rows={2} maxLength={5000} value={supplierNote} onChange={(e) => setSupplierNote(e.target.value)}
                    style={{ width: "100%", border: "1px solid #d1d5db", borderRadius: 6, padding: "6px 10px", fontSize: 13, boxSizing: "border-box", resize: "vertical" }}
                  />
                </div>
                <div style={{ display: "flex", gap: 10 }}>
                  <div style={{ flex: 1 }}>
                    <label style={{ display: "block", fontSize: 12, color: "#6b7280", marginBottom: 4 }}>Terms</label>
                    <input
                      type="text" value={terms} onChange={(e) => setTerms(e.target.value)}
                      style={{ width: "100%", border: "1px solid #d1d5db", borderRadius: 6, padding: "6px 10px", fontSize: 13, boxSizing: "border-box" }}
                    />
                  </div>
                  <div style={{ flex: 1 }}>
                    <label style={{ display: "block", fontSize: 12, color: "#6b7280", marginBottom: 4 }}>Tags</label>
                    <input
                      type="text" placeholder="Comma separated" value={tagsInput} onChange={(e) => setTagsInput(e.target.value)}
                      style={{ width: "100%", border: "1px solid #d1d5db", borderRadius: 6, padding: "6px 10px", fontSize: 13, boxSizing: "border-box" }}
                    />
                  </div>
                </div>
              </div>

              <div style={{ display: "flex", flexDirection: "column", gap: 10, marginBottom: 20 }}>
                {po.lineItems.map((li) => (
                  <div key={li.id} style={{ border: "1px solid #f3f4f6", borderRadius: 8, padding: "10px 12px" }}>
                    <p style={{ margin: "0 0 8px", fontSize: 13, fontWeight: 600, color: "#111827" }}>
                      {productTitle}{li.variantTitle && li.variantTitle !== "Default Title" ? ` — ${li.variantTitle}` : ""}
                      {li.sku && <span style={{ fontWeight: 400, color: "#9ca3af" }}> · {li.sku}</span>}
                      {li.locationName && <span style={{ fontWeight: 400, color: "#9ca3af" }}> — {li.locationName}</span>}
                    </p>
                    <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
                      <label style={{ fontSize: 12, color: "#6b7280" }}>
                        Quantity
                        <input
                          type="number" min={0}
                          value={lineEdits[li.id]?.quantityOrdered ?? "0"}
                          onChange={(e) => setLineEdits((prev) => ({ ...prev, [li.id]: { ...prev[li.id], quantityOrdered: e.target.value } }))}
                          style={{ display: "block", width: 80, marginTop: 4, border: "1px solid #d1d5db", borderRadius: 6, padding: "5px 8px", fontSize: 13 }}
                        />
                      </label>
                      <label style={{ fontSize: 12, color: "#6b7280" }}>
                        Unit cost
                        <input
                          type="number" min={0} step={0.01}
                          value={lineEdits[li.id]?.unitCost ?? ""}
                          onChange={(e) => setLineEdits((prev) => ({ ...prev, [li.id]: { ...prev[li.id], unitCost: e.target.value } }))}
                          style={{ display: "block", width: 90, marginTop: 4, border: "1px solid #d1d5db", borderRadius: 6, padding: "5px 8px", fontSize: 13 }}
                        />
                      </label>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}

          {canReceive && (
            <>
              {po.lineItems.some((li) => (li.quantityRejected ?? 0) > 0) && (
                <div
                  style={{
                    marginBottom: 16,
                    padding: "12px 14px",
                    background: "#fffbeb",
                    border: "1px solid #fde68a",
                    borderRadius: 8,
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
                    <div>
                      <div style={{ fontSize: 12.5, fontWeight: 700, color: "#92400e" }}>
                        ⚠️ Discrepancies & Rejections Recorded
                      </div>
                      <div style={{ fontSize: 11.5, color: "#78350f", marginTop: 2 }}>
                        Total Rejected / Damaged:{" "}
                        <strong>
                          {po.lineItems.reduce((sum, li) => sum + (li.quantityRejected ?? 0), 0)} units
                        </strong>{" "}
                        (Excluded from sellable inventory).
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const lines = po.lineItems
                          .filter((li) => (li.quantityRejected ?? 0) > 0)
                          .map((li) => {
                            const parts = [];
                            if ((li.quantityDamaged ?? 0) > 0) parts.push(`${li.quantityDamaged} Damaged in transit`);
                            if ((li.quantityDefective ?? 0) > 0) parts.push(`${li.quantityDefective} Defective (QC Failed)`);
                            if ((li.quantityWrongItem ?? 0) > 0) parts.push(`${li.quantityWrongItem} Wrong Item Sent`);
                            if ((li.quantityMissing ?? 0) > 0) parts.push(`${li.quantityMissing} Missing / Shortage`);
                            return `• ${productTitle}${li.variantTitle && li.variantTitle !== "Default Title" ? ` — ${li.variantTitle}` : ""} (SKU: ${li.sku ?? "—"}): Ordered ${li.quantityOrdered}, Accepted ${li.quantityReceived}, Issues: ${parts.join(", ")}${li.rejectionNote ? ` | Note: ${li.rejectionNote}` : ""}`;
                          })
                          .join("\n");

                        const claimText = `DISCREPANCY & REJECTION INSPECTION REPORT\nPurchase Order: #${po.poNumber}\nVendor/Supplier: ${po.supplierName || "Supplier"}\nDate: ${new Date().toLocaleDateString()}\n\nItem Discrepancies:\n${lines}\n\nPlease issue a credit note, refund, or replacement shipment for the rejected items.`;
                        navigator.clipboard.writeText(claimText);
                        setCopiedClaim(true);
                        setTimeout(() => setCopiedClaim(false), 3000);
                      }}
                      style={{
                        padding: "5px 10px",
                        background: "#ffffff",
                        border: "1px solid #d97706",
                        borderRadius: 6,
                        color: "#92400e",
                        fontSize: 11.5,
                        fontWeight: 600,
                        cursor: "pointer",
                      }}
                    >
                      {copiedClaim ? "✓ Copied Claim Report!" : "📋 Copy Claim Report"}
                    </button>
                  </div>
                </div>
              )}

              <p style={{ margin: "0 0 10px", fontWeight: 600, fontSize: 13, color: "#374151" }}>Receive items</p>
              <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                {po.lineItems.map((li) => {
                  const remaining = remainingToReceive(li);
                  const isFullyReceived = isLineFullyReceived(li);
                  const hasDiscrepancy = (li.quantityRejected ?? 0) > 0;

                  return (
                    <div key={li.id} style={{ border: "1px solid #f3f4f6", borderRadius: 8, padding: "10px 12px" }}>
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: 8 }}>
                        <span style={{ fontSize: 13, fontWeight: 600, color: "#111827" }}>
                          {productTitle}{li.variantTitle && li.variantTitle !== "Default Title" ? ` — ${li.variantTitle}` : ""}
                          {li.sku && <span style={{ fontWeight: 400, color: "#9ca3af" }}> · {li.sku}</span>}
                        </span>
                        <span style={{ fontSize: 12, color: "#6b7280", whiteSpace: "nowrap" }}>
                          {li.quantityReceived} / {li.quantityOrdered} accepted
                        </span>
                      </div>

                      {hasDiscrepancy && (
                        <div style={{ display: "flex", flexWrap: "wrap", gap: 4, marginBottom: 8 }}>
                          {(li.quantityDamaged ?? 0) > 0 && (
                            <span style={{ fontSize: 10.5, fontWeight: 700, padding: "1px 6px", borderRadius: 4, background: "#fef3c7", color: "#92400e" }}>
                              {li.quantityDamaged} Damaged
                            </span>
                          )}
                          {(li.quantityDefective ?? 0) > 0 && (
                            <span style={{ fontSize: 10.5, fontWeight: 700, padding: "1px 6px", borderRadius: 4, background: "#fee2e2", color: "#991b1b" }}>
                              {li.quantityDefective} Defective
                            </span>
                          )}
                          {(li.quantityWrongItem ?? 0) > 0 && (
                            <span style={{ fontSize: 10.5, fontWeight: 700, padding: "1px 6px", borderRadius: 4, background: "#ede9fe", color: "#5b21b6" }}>
                              {li.quantityWrongItem} Wrong Item
                            </span>
                          )}
                          {(li.quantityMissing ?? 0) > 0 && (
                            <span style={{ fontSize: 10.5, fontWeight: 700, padding: "1px 6px", borderRadius: 4, background: "#f1f5f9", color: "#475569" }}>
                              {li.quantityMissing} Missing
                            </span>
                          )}
                          {li.rejectionNote && (
                            <div style={{ width: "100%", fontSize: 11, color: "#64748b", fontStyle: "italic", marginTop: 2 }}>
                              Note: {li.rejectionNote}
                            </div>
                          )}
                        </div>
                      )}

                      {isFullyReceived ? (
                        <div style={{ display: "inline-block", background: "#d1fae5", color: "#065f46", fontSize: 11.5, fontWeight: 700, borderRadius: 20, padding: "3px 10px" }}>
                          ✓ Completed ({totalAccounted(li)}/{li.quantityOrdered})
                        </div>
                      ) : (
                        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                          <div style={{ display: "flex", alignItems: "flex-start", gap: 10, flexWrap: "wrap" }}>
                            {/* Total Arrival (Inbound / Sent by Supplier) */}
                            <label style={{ fontSize: 12, color: "#374151", fontWeight: 600 }}>
                              Total Arrival
                              <div style={{ display: "flex", alignItems: "center", gap: 4, marginTop: 4 }}>
                                <input
                                  type="number" min={0} max={remaining}
                                  value={arrivalEdits[li.id] ?? String(remaining)}
                                  onChange={(e) => handleArrivalChange(li.id, e.target.value, remaining)}
                                  style={{ width: 75, border: "1px solid #d1d5db", borderRadius: 6, padding: "5px 8px", fontSize: 13, fontWeight: 600, textAlign: "right" }}
                                  title="Total arriving units sent by supplier for this line"
                                />
                                <span style={{ fontSize: 11, color: "#9ca3af" }}>/ {remaining}</span>
                              </div>
                            </label>

                            {/* Accept (Sellable Stock) */}
                            <label style={{ fontSize: 12, color: "#166534", fontWeight: 700, background: "#f0fdf4", border: "1px solid #bbf7d0", borderRadius: 6, padding: "4px 8px" }}>
                              Accept (Good)
                              <input
                                type="number" min={0} max={remaining}
                                value={quantities[li.id] ?? "0"}
                                onChange={(e) => setQuantities((prev) => ({ ...prev, [li.id]: e.target.value }))}
                                style={{ display: "block", width: 75, marginTop: 4, border: "1px solid #86efac", borderRadius: 5, padding: "5px 8px", fontSize: 13, fontWeight: 700, color: "#14532d", textAlign: "right", background: "#fff" }}
                                title="Good sellable stock that will be added to Shopify inventory"
                              />
                            </label>

                            {li.locationId ? (
                              <span style={{ fontSize: 12, color: "#6b7280", marginTop: 24 }}>{li.locationName ?? "Assigned location"}</span>
                            ) : (
                              <>
                                {li.locations.length > 1 && (
                                  <label style={{ fontSize: 12, color: "#6b7280", flex: 1, minWidth: 160 }}>
                                    Location
                                    <select
                                      value={locationEdits[li.id] ?? ""}
                                      onChange={(e) => setLocationEdits((prev) => ({ ...prev, [li.id]: e.target.value }))}
                                      style={{ display: "block", width: "100%", marginTop: 4, border: "1px solid #d1d5db", borderRadius: 6, padding: "5px 8px", fontSize: 13 }}
                                    >
                                      <option value="">Choose location…</option>
                                      {li.locations.map((loc) => (
                                        <option key={loc.id} value={loc.id}>{loc.name} ({loc.available} available)</option>
                                      ))}
                                    </select>
                                  </label>
                                )}
                                {li.locations.length === 0 && (
                                  <span style={{ fontSize: 11, color: "#991b1b", marginTop: 24 }}>No location found</span>
                                )}
                              </>
                            )}
                          </div>

                          {/* Auto-deduction visual summary if discrepancies exist */}
                          {getRejectionTotal(rejectionEdits[li.id]) > 0 && (
                            <div style={{ fontSize: 11, color: "#92400e", background: "#fef3c7", padding: "4px 8px", borderRadius: 4, fontWeight: 600 }}>
                              ⚡ Auto-deducted: {arrivalEdits[li.id] ?? remaining} Arrival − {getRejectionTotal(rejectionEdits[li.id])} Issues = {quantities[li.id] ?? "0"} Accept
                            </div>
                          )}

                          {/* Expandable Discrepancy & Damage Inputs */}
                          <div>
                            <button
                              type="button"
                              onClick={() => setOpenDiscrepancyFor((prev) => ({ ...prev, [li.id]: !prev[li.id] }))}
                              style={{
                                background: "transparent",
                                border: "none",
                                padding: 0,
                                fontSize: 11.5,
                                color: openDiscrepancyFor[li.id] || getRejectionTotal(rejectionEdits[li.id]) > 0 ? "#4f46e5" : "#6b7280",
                                fontWeight: 600,
                                cursor: "pointer",
                                display: "flex",
                                alignItems: "center",
                                gap: 4,
                              }}
                            >
                              <span>
                                {openDiscrepancyFor[li.id]
                                  ? "▾ Hide Discrepancy Details"
                                  : getRejectionTotal(rejectionEdits[li.id]) > 0
                                    ? `▸ Discrepancies (${getRejectionTotal(rejectionEdits[li.id])} units)`
                                    : "▸ + Report Damage / Defects / Shortage"}
                              </span>
                            </button>

                            {openDiscrepancyFor[li.id] && (
                              <div style={{ marginTop: 6, padding: 10, background: "#f8fafc", border: "1px solid #e2e8f0", borderRadius: 6, display: "flex", flexDirection: "column", gap: 8 }}>
                                <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 6 }}>
                                  <div>
                                    <label style={{ display: "block", fontSize: 10.5, color: "#92400e", fontWeight: 700 }}>Damaged</label>
                                    <input
                                      type="number" min={0} max={remaining}
                                      placeholder="0"
                                      value={rejectionEdits[li.id]?.damaged ?? ""}
                                      onChange={(e) => handleRejectionChange(li.id, "damaged", e.target.value, remaining)}
                                      style={{ width: "100%", border: "1px solid #fde68a", borderRadius: 4, padding: "3px 6px", fontSize: 12, boxSizing: "border-box" }}
                                    />
                                  </div>
                                  <div>
                                    <label style={{ display: "block", fontSize: 10.5, color: "#991b1b", fontWeight: 700 }}>Defective</label>
                                    <input
                                      type="number" min={0} max={remaining}
                                      placeholder="0"
                                      value={rejectionEdits[li.id]?.defective ?? ""}
                                      onChange={(e) => handleRejectionChange(li.id, "defective", e.target.value, remaining)}
                                      style={{ width: "100%", border: "1px solid #fecaca", borderRadius: 4, padding: "3px 6px", fontSize: 12, boxSizing: "border-box" }}
                                    />
                                  </div>
                                  <div>
                                    <label style={{ display: "block", fontSize: 10.5, color: "#5b21b6", fontWeight: 700 }}>Wrong Item</label>
                                    <input
                                      type="number" min={0} max={remaining}
                                      placeholder="0"
                                      value={rejectionEdits[li.id]?.wrongItem ?? ""}
                                      onChange={(e) => handleRejectionChange(li.id, "wrongItem", e.target.value, remaining)}
                                      style={{ width: "100%", border: "1px solid #ddd6fe", borderRadius: 4, padding: "3px 6px", fontSize: 12, boxSizing: "border-box" }}
                                    />
                                  </div>
                                  <div>
                                    <label style={{ display: "block", fontSize: 10.5, color: "#475569", fontWeight: 700 }}>Missing</label>
                                    <input
                                      type="number" min={0} max={remaining}
                                      placeholder="0"
                                      value={rejectionEdits[li.id]?.missing ?? ""}
                                      onChange={(e) => handleRejectionChange(li.id, "missing", e.target.value, remaining)}
                                      style={{ width: "100%", border: "1px solid #cbd5e1", borderRadius: 4, padding: "3px 6px", fontSize: 12, boxSizing: "border-box" }}
                                    />
                                  </div>
                                </div>
                                <div>
                                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 3 }}>
                                    <label style={{ fontSize: 10.5, color: "#6b7280", fontWeight: 600 }}>Rejection Note (Vendor Claim Context)</label>
                                    <span style={{ fontSize: 10, color: "#9ca3af" }}>
                                      {(rejectionEdits[li.id]?.note ?? "").length}/2000
                                    </span>
                                  </div>
                                  <textarea
                                    rows={2}
                                    maxLength={2000}
                                    placeholder="Explain damage, carrier crush, defect details, or barcode mismatch (up to 2000 chars)..."
                                    value={rejectionEdits[li.id]?.note ?? ""}
                                    onChange={(e) => handleRejectionChange(li.id, "note", e.target.value, remaining)}
                                    style={{ width: "100%", border: "1px solid #d1d5db", borderRadius: 4, padding: "4px 8px", fontSize: 11.5, boxSizing: "border-box", resize: "vertical" }}
                                  />
                                </div>
                              </div>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}

          {!isDraft && !canReceive && (
            <p style={{ fontSize: 13, color: "#9ca3af" }}>No further actions available for this purchase order.</p>
          )}
        </div>

        <div style={{ padding: "14px 24px", borderTop: "1px solid #f3f4f6", display: "flex", justifyContent: "flex-end", gap: 10, flexShrink: 0, flexWrap: "wrap" }}>
          <button type="button" onClick={onClose} disabled={busy}
            style={{ padding: "9px 18px", borderRadius: 8, border: "1px solid #d1d5db", background: "#fff", color: "#374151", cursor: "pointer", fontSize: 14, fontWeight: 500 }}>
            Close
          </button>
          {isDraft && (
            <button type="button" onClick={saveChanges} disabled={busy}
              style={{ padding: "9px 18px", borderRadius: 8, border: "1px solid #d1d5db", background: "#fff", color: "#374151", cursor: busy ? "not-allowed" : "pointer", fontSize: 14, fontWeight: 600 }}>
              {editFetcher.state !== "idle" ? "Saving…" : "Save Changes"}
            </button>
          )}
          {canResend && (
            <button type="button" onClick={() => act("send_to_supplier")} disabled={busy}
              style={{ padding: "9px 18px", borderRadius: 8, border: "1px solid #d1d5db", background: "#fff", color: "#374151", cursor: busy ? "not-allowed" : "pointer", fontSize: 14, fontWeight: 600 }}>
              {busy && lastActionIntent === "send_to_supplier" ? "Sending…" : "Resend to Supplier"}
            </button>
          )}
          {isDraft && (
            isPlatform ? (
              <>
                {po.platformUrl && (
                  <a
                    href={po.platformUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ padding: "9px 16px", borderRadius: 8, border: "1px solid #bfdbfe", background: "#eff6ff", color: "#1d4ed8", textDecoration: "none", fontSize: 14, fontWeight: 600, display: "inline-flex", alignItems: "center", gap: 4 }}
                  >
                    Open on {po.platformName ?? "Platform"} ↗
                  </a>
                )}
                <button
                  type="button" onClick={markPlatformOrdered} disabled={busy || !hasValidLine}
                  title={!hasValidLine ? "Set a quantity greater than zero on at least one item." : undefined}
                  style={{ padding: "9px 20px", borderRadius: 8, border: "none", background: busy || !hasValidLine ? "#9ca3af" : "#2563eb", color: "#fff", cursor: busy || !hasValidLine ? "not-allowed" : "pointer", fontSize: 14, fontWeight: 600 }}
                >
                  {busy && actionFetcher.data?.intent === "mark_ordered" ? "Updating…" : "Mark as Ordered"}
                </button>
              </>
            ) : (
              <button
                type="button" onClick={orderNow} disabled={busy || !hasValidLine}
                title={!hasValidLine ? "Set a quantity greater than zero on at least one item." : undefined}
                style={{ padding: "9px 20px", borderRadius: 8, border: "none", background: busy || !hasValidLine ? "#9ca3af" : "#111827", color: "#fff", cursor: busy || !hasValidLine ? "not-allowed" : "pointer", fontSize: 14, fontWeight: 600 }}
              >
                {busy && lastActionIntent === "order_now" ? "Ordering…" : "Order Now"}
              </button>
            )
          )}
          {canReceive && (
            <button
              type="button" onClick={handleReceive} disabled={busy || locationMissing}
              title={locationMissing ? "Choose a location for every item you're receiving." : undefined}
              style={{ padding: "9px 20px", borderRadius: 8, border: "none", background: busy || locationMissing ? "#9ca3af" : "#059669", color: "#fff", cursor: busy || locationMissing ? "not-allowed" : "pointer", fontSize: 14, fontWeight: 600 }}
            >
              {busy && lastActionIntent === "receive_items" ? "Receiving…" : "Receive Items"}
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
