import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useFetcher } from "react-router";
import { STATUS_STYLE } from "../purchase-orders/PurchaseOrderList";
import type { ProductPurchaseOrderRow } from "../../lib/product-detail.server";
import { useProductDetailStore } from "../../stores/product-detail-store";
import { StatusPill } from "../StatusPill";
import { PLATFORM_THEME } from "../../lib/platform-orders";
import { LineDiscrepancyModal } from "../purchase-orders/LineDiscrepancyModal";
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

  const [generatingNote, setGeneratingNote] = useState(false);
  const [suggestingTags, setSuggestingTags] = useState(false);
  const [pendingAiNote, setPendingAiNote] = useState<string | null>(null);
  const [pendingSuggestedTags, setPendingSuggestedTags] = useState<string[] | null>(null);
  const [poAiMsg, setPoAiMsg] = useState<{ type: "success" | "error" | "info"; text: string } | null>(null);

  const TERMS_PRESETS = [
    "Net 15",
    "Net 30",
    "Net 60",
    "Due on Receipt",
    "50% Upfront, 50% Delivery",
    "PIA",
    "COD",
  ];

  async function handleAiGenerateSupplierNote() {
    setGeneratingNote(true);
    setPoAiMsg(null);
    setPendingAiNote(null);
    try {
      const res = await fetch("/api/ai-po-assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "generate_note",
          supplierName: po.supplierName,
          terms: terms.trim() || undefined,
          referenceNumber: referenceNumber.trim() || undefined,
          orderType: po.orderType as any,
          platformName: po.platformName || undefined,
          items: po.lineItems.map((li) => ({
            title: productTitle,
            variantTitle: li.variantTitle,
            sku: li.sku,
            quantity: parseInt(lineEdits[li.id]?.quantityOrdered, 10) || li.quantityOrdered,
            unitCost: parseFloat(lineEdits[li.id]?.unitCost) || li.unitCost,
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        setPoAiMsg({ type: "error", text: data.message || data.error || "Failed to generate note." });
        return;
      }
      if (data.note) {
        setPendingAiNote(data.note);
        setPoAiMsg({ type: "info", text: "Please review the generated note below and confirm." });
      }
    } catch {
      setPoAiMsg({ type: "error", text: "Network error contacting AI assistant." });
    } finally {
      setGeneratingNote(false);
    }
  }

  async function handleAiSuggestTags() {
    setSuggestingTags(true);
    setPoAiMsg(null);
    setPendingSuggestedTags(null);
    try {
      const res = await fetch("/api/ai-po-assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "suggest_tags",
          supplierName: po.supplierName,
          terms: terms.trim() || undefined,
          referenceNumber: referenceNumber.trim() || undefined,
          orderType: po.orderType as any,
          platformName: po.platformName || undefined,
          items: po.lineItems.map((li) => ({
            title: productTitle,
            variantTitle: li.variantTitle,
            sku: li.sku,
            quantity: parseInt(lineEdits[li.id]?.quantityOrdered, 10) || li.quantityOrdered,
            unitCost: parseFloat(lineEdits[li.id]?.unitCost) || li.unitCost,
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        setPoAiMsg({ type: "error", text: data.message || data.error || "Failed to suggest tags." });
        return;
      }
      if (data.tags && Array.isArray(data.tags)) {
        setPendingSuggestedTags(data.tags);
        setPoAiMsg({ type: "info", text: `AI suggested ${data.tags.length} tag(s). Review and confirm to add.` });
      }
    } catch {
      setPoAiMsg({ type: "error", text: "Network error suggesting tags." });
    } finally {
      setSuggestingTags(false);
    }
  }

  const [arrivalEdits, setArrivalEdits] = useState<Record<string, string>>(() =>
    Object.fromEntries(po.lineItems.map((li) => [li.id, String(remainingToReceive(li))])),
  );
  const [quantities, setQuantities] = useState<Record<string, string>>(() =>
    Object.fromEntries(po.lineItems.map((li) => [li.id, String(remainingToReceive(li))])),
  );
  const [rejectionEdits, setRejectionEdits] = useState<Record<string, RejectionInput>>({});
  const [activeDiscrepancyLine, setActiveDiscrepancyLine] = useState<ProductPurchaseOrderRow["lineItems"][0] | null>(null);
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

              <div style={{ display: "flex", flexDirection: "column", gap: 16, marginBottom: 18, padding: "16px 18px", background: "#f8fafc", border: "1px solid #e2e8f0", borderRadius: 10 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", paddingBottom: 8, borderBottom: "1px solid #edf2f7" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <span style={{ fontSize: 14 }}>📋</span>
                    <p style={{ fontSize: 12.5, fontWeight: 700, color: "#0f172a", margin: 0, textTransform: "uppercase", letterSpacing: "0.03em" }}>
                      Order Terms & Vendor Notes
                    </p>
                  </div>
                </div>

                {poAiMsg && (
                  <div
                    style={{
                      fontSize: 12.5,
                      padding: "8px 12px",
                      borderRadius: 6,
                      background: poAiMsg.type === "success" ? "#ecfdf5" : poAiMsg.type === "error" ? "#fef2f2" : "#f0f9ff",
                      color: poAiMsg.type === "success" ? "#065f46" : poAiMsg.type === "error" ? "#991b1b" : "#0369a1",
                      border: `1px solid ${poAiMsg.type === "success" ? "#a7f3d0" : poAiMsg.type === "error" ? "#fecaca" : "#bae6fd"}`,
                      display: "flex",
                      alignItems: "center",
                      gap: 6,
                    }}
                  >
                    {poAiMsg.text}
                  </div>
                )}

                <div>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 6 }}>
                    <label style={{ fontSize: 12.5, fontWeight: 600, color: "#1e293b" }}>Reference Number</label>
                    <span style={{ fontSize: 11.5, color: "#64748b" }}>Supplier quote #, invoice #, or ERP reference</span>
                  </div>
                  <input
                    type="text"
                    maxLength={255}
                    placeholder="e.g. QT-8921 / INV-2026-X / QB-PO-102"
                    value={referenceNumber}
                    onChange={(e) => setReferenceNumber(e.target.value)}
                    style={{ width: "100%", border: "1px solid #cbd5e1", borderRadius: 6, padding: "8px 12px", fontSize: 13, background: "#fff", boxSizing: "border-box" }}
                  />
                </div>

                <div>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                    <label style={{ fontSize: 12.5, fontWeight: 600, color: "#1e293b" }}>Note to Supplier</label>
                    <button
                      type="button"
                      onClick={handleAiGenerateSupplierNote}
                      disabled={generatingNote}
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 5,
                        background: "linear-gradient(135deg, #eff6ff 0%, #ede9fe 100%)",
                        border: "1px solid #c7d2fe",
                        borderRadius: 14,
                        padding: "3px 10px",
                        fontSize: 11.5,
                        fontWeight: 600,
                        color: "#4338ca",
                        cursor: generatingNote ? "not-allowed" : "pointer",
                        boxShadow: "0 1px 2px rgba(0,0,0,0.05)",
                      }}
                    >
                      <img src="/stockly-ai-logo.png" alt="AI" style={{ width: 13, height: 13, objectFit: "contain" }} />
                      {generatingNote ? "Generating Note…" : "Auto-Generate with AI"}
                    </button>
                  </div>
                  {pendingAiNote && (
                    <div
                      style={{
                        background: "linear-gradient(135deg, #f0fdf4 0%, #ecfdf5 100%)",
                        border: "1px solid #86efac",
                        borderRadius: 8,
                        padding: "10px 14px",
                        marginBottom: 10,
                        boxShadow: "0 1px 3px rgba(0,0,0,0.03)",
                      }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                        <span style={{ fontSize: 12, fontWeight: 700, color: "#166534", display: "flex", alignItems: "center", gap: 5 }}>
                          <img src="/stockly-ai-logo.png" alt="AI" style={{ width: 13, height: 13, objectFit: "contain" }} />
                          AI Generated Note Preview
                        </span>
                        <div style={{ display: "flex", gap: 6 }}>
                          <button
                            type="button"
                            onClick={() => {
                              setSupplierNote(pendingAiNote);
                              setPendingAiNote(null);
                              setPoAiMsg({ type: "success", text: "✓ Note inserted into purchase order." });
                            }}
                            style={{
                              background: "#16a34a",
                              color: "#fff",
                              border: "none",
                              borderRadius: 6,
                              padding: "4px 11px",
                              fontSize: 11.5,
                              fontWeight: 600,
                              cursor: "pointer",
                              boxShadow: "0 1px 2px rgba(22,163,74,0.2)",
                            }}
                          >
                            Accept & Insert
                          </button>
                          <button
                            type="button"
                            onClick={() => setPendingAiNote(null)}
                            style={{
                              background: "#fff",
                              color: "#4b5563",
                              border: "1px solid #d1d5db",
                              borderRadius: 6,
                              padding: "4px 9px",
                              fontSize: 11.5,
                              cursor: "pointer",
                            }}
                          >
                            Discard
                          </button>
                        </div>
                      </div>
                      <div style={{ fontSize: 12.5, color: "#1e293b", background: "#fff", padding: "8px 12px", borderRadius: 6, border: "1px solid #bbf7d0", lineHeight: 1.45 }}>
                        {pendingAiNote}
                      </div>
                    </div>
                  )}
                  <textarea
                    rows={3}
                    maxLength={5000}
                    placeholder="Instructions for packaging, delivery expectations, QC inspection, etc."
                    value={supplierNote}
                    onChange={(e) => setSupplierNote(e.target.value)}
                    style={{ width: "100%", border: "1px solid #cbd5e1", borderRadius: 6, padding: "9px 12px", fontSize: 13, lineHeight: 1.45, background: "#fff", boxSizing: "border-box", resize: "vertical" }}
                  />
                </div>

                <div>
                  <label style={{ display: "block", fontSize: 12.5, fontWeight: 600, color: "#1e293b", marginBottom: 6 }}>Payment Terms</label>
                  <input
                    type="text"
                    placeholder="e.g. Net 30, Due on Receipt, 50% Upfront"
                    value={terms}
                    onChange={(e) => setTerms(e.target.value)}
                    style={{ width: "100%", border: "1px solid #cbd5e1", borderRadius: 6, padding: "8px 12px", fontSize: 13, background: "#fff", boxSizing: "border-box" }}
                  />
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8 }}>
                    {TERMS_PRESETS.map((p) => (
                      <button
                        key={p}
                        type="button"
                        onClick={() => setTerms(p)}
                        style={{
                          background: terms === p ? "#e0e7ff" : "#fff",
                          color: terms === p ? "#3730a3" : "#475569",
                          border: `1px solid ${terms === p ? "#a5b4fc" : "#cbd5e1"}`,
                          borderRadius: 6,
                          padding: "3px 8px",
                          fontSize: 11,
                          cursor: "pointer",
                          fontWeight: terms === p ? 600 : 500,
                        }}
                      >
                        {p}
                      </button>
                    ))}
                  </div>
                  <div style={{ marginTop: 8, padding: "8px 12px", background: "#f1f5f9", border: "1px solid #e2e8f0", borderRadius: 6, fontSize: 11.5, color: "#475569", lineHeight: 1.4, display: "flex", alignItems: "flex-start", gap: 6 }}>
                    <span style={{ fontSize: 12, flexShrink: 0, marginTop: 1 }}>ℹ️</span>
                    <span>Please contact your supplier to confirm payment terms before selecting. Stockly assumes no liability for commercial payment agreements.</span>
                  </div>
                </div>

                <div>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                    <label style={{ fontSize: 12.5, fontWeight: 600, color: "#1e293b" }}>Tags</label>
                    <button
                      type="button"
                      onClick={handleAiSuggestTags}
                      disabled={suggestingTags}
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 5,
                        background: "linear-gradient(135deg, #fdf4ff 0%, #fae8ff 100%)",
                        border: "1px solid #f0abfc",
                        borderRadius: 14,
                        padding: "3px 10px",
                        fontSize: 11.5,
                        fontWeight: 600,
                        color: "#86198f",
                        cursor: suggestingTags ? "not-allowed" : "pointer",
                        boxShadow: "0 1px 2px rgba(0,0,0,0.05)",
                      }}
                    >
                      <img src="/stockly-ai-logo.png" alt="AI" style={{ width: 13, height: 13, objectFit: "contain" }} />
                      {suggestingTags ? "Suggesting Tags…" : "AI Suggest Tags"}
                    </button>
                  </div>
                  {pendingSuggestedTags && (
                    <div
                      style={{
                        background: "linear-gradient(135deg, #fdf4ff 0%, #fae8ff 100%)",
                        border: "1px solid #f0abfc",
                        borderRadius: 8,
                        padding: "10px 14px",
                        marginBottom: 10,
                        boxShadow: "0 1px 3px rgba(0,0,0,0.03)",
                      }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                        <span style={{ fontSize: 12, fontWeight: 700, color: "#86198f", display: "flex", alignItems: "center", gap: 5 }}>
                          <img src="/stockly-ai-logo.png" alt="AI" style={{ width: 13, height: 13, objectFit: "contain" }} />
                          Suggested Smart Tags
                        </span>
                        <div style={{ display: "flex", gap: 6 }}>
                          <button
                            type="button"
                            onClick={() => {
                              const current = tagsInput ? tagsInput.split(",").map((t) => t.trim()).filter(Boolean) : [];
                              const merged = Array.from(new Set([...current, ...pendingSuggestedTags]));
                              setTagsInput(merged.join(", "));
                              setPoAiMsg({ type: "success", text: `✓ Added ${pendingSuggestedTags.length} tag(s).` });
                              setPendingSuggestedTags(null);
                            }}
                            style={{
                              background: "#a21caf",
                              color: "#fff",
                              border: "none",
                              borderRadius: 6,
                              padding: "4px 11px",
                              fontSize: 11.5,
                              fontWeight: 600,
                              cursor: "pointer",
                              boxShadow: "0 1px 2px rgba(162,28,175,0.2)",
                            }}
                          >
                            Accept & Add
                          </button>
                          <button
                            type="button"
                            onClick={() => setPendingSuggestedTags(null)}
                            style={{
                              background: "#fff",
                              color: "#4b5563",
                              border: "1px solid #d1d5db",
                              borderRadius: 6,
                              padding: "4px 9px",
                              fontSize: 11.5,
                              cursor: "pointer",
                            }}
                          >
                            Discard
                          </button>
                        </div>
                      </div>
                      <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                        {pendingSuggestedTags.map((tag) => (
                          <span
                            key={tag}
                            style={{
                              background: "#fff",
                              color: "#86198f",
                              border: "1px solid #e879f9",
                              borderRadius: 12,
                              padding: "2px 8px",
                              fontSize: 11.5,
                              fontWeight: 500,
                            }}
                          >
                            #{tag}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                  <input
                    type="text"
                    placeholder="Comma separated e.g. Rush, Restock"
                    value={tagsInput}
                    onChange={(e) => setTagsInput(e.target.value)}
                    style={{ width: "100%", border: "1px solid #cbd5e1", borderRadius: 6, padding: "8px 12px", fontSize: 13, background: "#fff", boxSizing: "border-box" }}
                  />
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
                          <div style={{ display: "flex", alignItems: "flex-start", gap: 12, flexWrap: "wrap" }}>
                            {/* Total Arrival */}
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

                            {/* Discrepancy Status & Accept Breakdown or Report Button */}
                            <div style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 170 }}>
                              <span style={{ fontSize: 12, color: "#374151", fontWeight: 600 }}>Status & Issues</span>
                              {getRejectionTotal(rejectionEdits[li.id]) > 0 ? (
                                <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", background: "#f0fdf4", border: "1px solid #bbf7d0", borderRadius: 6, padding: "4px 8px" }}>
                                    <span style={{ fontSize: 11, color: "#166534", fontWeight: 700 }}>Accept:</span>
                                    <span style={{ fontSize: 12.5, fontWeight: 800, color: "#15803d" }}>
                                      {quantities[li.id] ?? "0"} units
                                    </span>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => setActiveDiscrepancyLine(li)}
                                    style={{
                                      background: "#fffbeb",
                                      border: "1px solid #fde68a",
                                      borderRadius: 5,
                                      padding: "4px 8px",
                                      fontSize: 11,
                                      color: "#92400e",
                                      fontWeight: 700,
                                      cursor: "pointer",
                                      display: "flex",
                                      alignItems: "center",
                                      justifyContent: "space-between",
                                    }}
                                  >
                                    <span>⚠️ {getRejectionTotal(rejectionEdits[li.id])} Issues</span>
                                    <span style={{ textDecoration: "underline", fontSize: 10.5 }}>Edit ✏️</span>
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setActiveDiscrepancyLine(li)}
                                  style={{
                                    marginTop: 4,
                                    background: "#f8fafc",
                                    border: "1px dashed #cbd5e1",
                                    borderRadius: 6,
                                    padding: "6px 10px",
                                    fontSize: 11.5,
                                    color: "#4f46e5",
                                    fontWeight: 600,
                                    cursor: "pointer",
                                    textAlign: "center",
                                  }}
                                >
                                  + Report Damage / Defect
                                </button>
                              )}
                            </div>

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

      {activeDiscrepancyLine && (
        <LineDiscrepancyModal
          isOpen={!!activeDiscrepancyLine}
          onClose={() => setActiveDiscrepancyLine(null)}
          itemTitle={productTitle || "Product"}
          itemSubtitle={activeDiscrepancyLine.variantTitle}
          sku={activeDiscrepancyLine.sku}
          lineItemId={activeDiscrepancyLine.id}
          purchaseOrderId={po.id}
          poNumber={String(po.poNumber)}
          isPlatformOrder={po.orderType === "platform" || !!po.platformName}
          platformName={po.platformName}
          platformUrl={po.platformUrl}
          platformOrderId={po.platformOrderId}
          supplierName={po.supplierName}
          arrivalQuantity={
            arrivalEdits[activeDiscrepancyLine.id] !== undefined && arrivalEdits[activeDiscrepancyLine.id].trim() !== ""
              ? Math.max(0, parseInt(arrivalEdits[activeDiscrepancyLine.id], 10) || 0)
              : remainingToReceive(activeDiscrepancyLine)
          }
          initialDiscrepancies={rejectionEdits[activeDiscrepancyLine.id]}
          onSave={(discrepancy, autoAccepted) => {
            setRejectionEdits((prev) => ({ ...prev, [activeDiscrepancyLine.id]: discrepancy }));
            setQuantities((prev) => ({ ...prev, [activeDiscrepancyLine.id]: String(autoAccepted) }));
          }}
        />
      )}
    </div>,
    document.body,
  );
}
