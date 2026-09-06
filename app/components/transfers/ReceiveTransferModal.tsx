import { useState } from "react";
import { createPortal } from "react-dom";
import {
  getRejectionTotal,
  computeAutoAccepted,
} from "../../lib/purchase-order-receive";

export type TransferLineItem = {
  id: string;
  productId: string;
  variantId: string;
  productTitle: string | null;
  variantTitle: string | null;
  sku: string | null;
  imageUrl: string | null;
  quantityTransfer: number;
  quantityReceived: number;
  quantityDamaged?: number;
  quantityDefective?: number;
  quantityWrongItem?: number;
  quantityMissing?: number;
  quantityRejected?: number;
  rejectionNote?: string | null;
};

type RejectionDraft = {
  damaged?: string;
  defective?: string;
  wrongItem?: string;
  missing?: string;
  note?: string;
};

function totalAccountedLine(item: TransferLineItem): number {
  const rejected =
    item.quantityRejected ??
    ((item.quantityDamaged ?? 0) +
      (item.quantityDefective ?? 0) +
      (item.quantityWrongItem ?? 0) +
      (item.quantityMissing ?? 0));
  return (item.quantityReceived || 0) + rejected;
}

function remainingLine(item: TransferLineItem): number {
  return Math.max(0, item.quantityTransfer - totalAccountedLine(item));
}

export function ReceiveTransferModal({
  transferId,
  transferNumber,
  destinationLocationName,
  lineItems,
  onClose,
  onSuccess,
}: {
  transferId?: string;
  transferNumber: string;
  destinationLocationName: string;
  lineItems: TransferLineItem[];
  onClose: () => void;
  onSuccess: (transfer: any) => void;
}) {
  const [arrivals, setArrivals] = useState<Record<string, string>>(() => {
    const initial: Record<string, string> = {};
    for (const item of lineItems) {
      const rem = remainingLine(item);
      initial[item.id] = String(rem);
    }
    return initial;
  });

  const [receipts, setReceipts] = useState<Record<string, string>>(() => {
    const initial: Record<string, string> = {};
    for (const item of lineItems) {
      const rem = remainingLine(item);
      initial[item.id] = String(rem);
    }
    return initial;
  });

  const [rejections, setRejections] = useState<Record<string, RejectionDraft>>({});
  const [openDiscrepancyFor, setOpenDiscrepancyFor] = useState<Record<string, boolean>>({});

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const totalAcceptedToReceive = Object.values(receipts).reduce(
    (sum, q) => sum + (parseInt(q, 10) || 0),
    0,
  );
  const totalRejectedToRecord = Object.values(rejections).reduce((sum, r) => {
    return sum + getRejectionTotal(r);
  }, 0);

  const totalItemsProcessed = totalAcceptedToReceive + totalRejectedToRecord;
  const canSubmit = totalItemsProcessed > 0 && !submitting;

  function handleArrivalChange(id: string, val: string, max: number) {
    setArrivals((prev) => ({ ...prev, [id]: val }));
    const arrival = val.trim() === "" ? 0 : Math.max(0, parseInt(val, 10) || 0);
    const rej = rejections[id];
    const autoAccept = computeAutoAccepted(arrival, rej);
    setReceipts((prev) => ({ ...prev, [id]: String(autoAccept) }));
  }

  function handleRejectionChange(
    id: string,
    field: "damaged" | "defective" | "wrongItem" | "missing" | "note",
    val: string,
    max: number,
  ) {
    setRejections((prev) => {
      const current = prev[id] || {};
      const updated = { ...current, [field]: val };

      if (field !== "note") {
        const arrivalVal = arrivals[id];
        const arrival = arrivalVal !== undefined && arrivalVal.trim() !== ""
          ? Math.max(0, parseInt(arrivalVal, 10) || 0)
          : max;
        const autoAccept = computeAutoAccepted(arrival, updated);
        setReceipts((rPrev) => ({
          ...rPrev,
          [id]: String(autoAccept),
        }));
      }

      return { ...prev, [id]: updated };
    });
  }

  function handleQuantityChange(id: string, val: string, max: number) {
    const parsed = parseInt(val, 10);
    const valid = isNaN(parsed) ? "" : String(Math.max(0, Math.min(parsed, max)));
    setReceipts((prev) => ({ ...prev, [id]: valid }));
  }

  function handleReceiveAll() {
    const nextArrivals: Record<string, string> = {};
    const nextReceipts: Record<string, string> = {};
    for (const item of lineItems) {
      const rem = remainingLine(item);
      nextArrivals[item.id] = String(rem);
      const rej = rejections[item.id];
      nextReceipts[item.id] = String(computeAutoAccepted(rem, rej));
    }
    setArrivals(nextArrivals);
    setReceipts(nextReceipts);
  }

  function handleResetZero() {
    const nextArrivals: Record<string, string> = {};
    const nextReceipts: Record<string, string> = {};
    for (const item of lineItems) {
      nextArrivals[item.id] = "0";
      nextReceipts[item.id] = "0";
    }
    setArrivals(nextArrivals);
    setReceipts(nextReceipts);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;

    setSubmitting(true);
    setErrorMsg(null);

    const submitReceipts = lineItems
      .map((item) => {
        const rem = remainingLine(item);
        const rawRec = Math.max(0, parseInt(receipts[item.id] ?? "0", 10) || 0);
        const rej = rejections[item.id];
        const rawDamaged = Math.max(0, parseInt(rej?.damaged ?? "0", 10) || 0);
        const rawDefective = Math.max(0, parseInt(rej?.defective ?? "0", 10) || 0);
        const rawWrong = Math.max(0, parseInt(rej?.wrongItem ?? "0", 10) || 0);
        const rawMissing = Math.max(0, parseInt(rej?.missing ?? "0", 10) || 0);
        const rawTotal = rawRec + rawDamaged + rawDefective + rawWrong + rawMissing;

        let rec = rawRec;
        let damaged = rawDamaged;
        let defective = rawDefective;
        let wrong = rawWrong;
        let missing = rawMissing;

        if (rawTotal > rem && rawTotal > 0) {
          rec = Math.min(rem, rawRec);
          const rem1 = rem - rec;
          damaged = Math.min(rem1, rawDamaged);
          const rem2 = rem1 - damaged;
          defective = Math.min(rem2, rawDefective);
          const rem3 = rem2 - defective;
          wrong = Math.min(rem3, rawWrong);
          const rem4 = rem3 - wrong;
          missing = Math.min(rem4, rawMissing);
        }

        return {
          lineItemId: item.id,
          quantityReceived: rec,
          quantityDamaged: damaged,
          quantityDefective: defective,
          quantityWrongItem: wrong,
          quantityMissing: missing,
          rejectionNote: rej?.note?.trim() || undefined,
        };
      })
      .filter(
        (r) =>
          r.quantityReceived > 0 ||
          r.quantityDamaged > 0 ||
          r.quantityDefective > 0 ||
          r.quantityWrongItem > 0 ||
          r.quantityMissing > 0,
      );

    const targetId = transferId || transferNumber;

    try {
      const res = await fetch(`/api/transfers/${encodeURIComponent(targetId)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "receive",
          receipts: submitReceipts,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Failed to receive items");
      }
      onSuccess(data.transfer);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "An unexpected error occurred");
    } finally {
      setSubmitting(false);
    }
  }

  return createPortal(
    <div
      style={{
        position: "fixed",
        inset: 0,
        backgroundColor: "rgba(0, 0, 0, 0.5)",
        zIndex: 9999,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 16,
        boxSizing: "border-box",
        fontFamily: "Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
      }}
    >
      <div
        style={{
          backgroundColor: "#fff",
          borderRadius: 12,
          boxShadow: "0 20px 25px -5px rgba(0, 0, 0, 0.1), 0 10px 10px -5px rgba(0, 0, 0, 0.04)",
          width: "100%",
          maxWidth: 720,
          maxHeight: "90vh",
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
        }}
      >
        {/* Header */}
        <div
          style={{
            padding: "16px 20px",
            borderBottom: "1px solid #e5e7eb",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            backgroundColor: "#f9fafb",
          }}
        >
          <div>
            <h2 style={{ fontSize: 17, fontWeight: 700, color: "#111827", margin: 0 }}>
              Receive Transfer Items — {transferNumber}
            </h2>
            <p style={{ fontSize: 12, color: "#059669", margin: "3px 0 0 0", fontWeight: 500 }}>
              📍 Receiving sellable stock into: <strong>{destinationLocationName}</strong>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            style={{
              background: "none",
              border: "none",
              cursor: "pointer",
              fontSize: 18,
              color: "#9ca3af",
              padding: 4,
            }}
          >
            ✕
          </button>
        </div>

        {/* Content */}
        <form onSubmit={handleSubmit} style={{ overflowY: "auto", flex: 1, padding: 20 }}>
          {errorMsg && (
            <div
              style={{
                backgroundColor: "#fef2f2",
                border: "1px solid #fca5a5",
                borderRadius: 8,
                padding: "10px 14px",
                marginBottom: 14,
                color: "#991b1b",
                fontSize: 13,
              }}
            >
              {errorMsg}
            </div>
          )}

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12, flexWrap: "wrap", gap: 8 }}>
            <span style={{ fontSize: 13, color: "#475569" }}>
              Enter incoming accepted stock and record any transit damage or shortages.
            </span>
            <div style={{ display: "flex", gap: 8 }}>
              <button
                type="button"
                onClick={handleReceiveAll}
                style={{
                  fontSize: 11,
                  fontWeight: 600,
                  color: "#2563eb",
                  background: "#eff6ff",
                  border: "1px solid #bfdbfe",
                  borderRadius: 5,
                  padding: "4px 8px",
                  cursor: "pointer",
                }}
              >
                Accept All Remaining
              </button>
              <button
                type="button"
                onClick={handleResetZero}
                style={{
                  fontSize: 11,
                  fontWeight: 500,
                  color: "#64748b",
                  background: "#f1f5f9",
                  border: "1px solid #e2e8f0",
                  borderRadius: 5,
                  padding: "4px 8px",
                  cursor: "pointer",
                }}
              >
                Clear All
              </button>
            </div>
          </div>

          <div style={{ border: "1px solid #e2e8f0", borderRadius: 8, overflow: "hidden" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13, textAlign: "left" }}>
              <thead>
                <tr style={{ background: "#f8fafc", borderBottom: "1px solid #e2e8f0", color: "#64748b", fontSize: 11, fontWeight: 600, textTransform: "uppercase" }}>
                  <th style={{ padding: "10px 12px" }}>Product</th>
                  <th style={{ padding: "10px 12px", textAlign: "right" }}>Transferred</th>
                  <th style={{ padding: "10px 12px", textAlign: "right" }}>Accepted</th>
                  <th style={{ padding: "10px 12px", textAlign: "right", width: 190 }}>Receive / Discrepancy</th>
                </tr>
              </thead>
              <tbody>
                {lineItems.map((item) => {
                  const rem = remainingLine(item);
                  const isFullyReceived = rem === 0;
                  const currentInput = receipts[item.id] ?? "0";
                  const hasDiscrepancy = (item.quantityRejected ?? 0) > 0;

                  return (
                    <tr key={item.id} style={{ borderBottom: "1px solid #f1f5f9", verticalAlign: "top", opacity: isFullyReceived ? 0.7 : 1 }}>
                      <td style={{ padding: "10px 12px" }}>
                        <div style={{ fontWeight: 600, color: "#1e293b" }}>{item.productTitle || "—"}</div>
                        {item.variantTitle && item.variantTitle !== "Default Title" && (
                          <div style={{ fontSize: 11, color: "#64748b" }}>{item.variantTitle}</div>
                        )}
                        {item.sku && <div style={{ fontSize: 11, color: "#94a3b8" }}>SKU: {item.sku}</div>}

                        {hasDiscrepancy && (
                          <div style={{ display: "flex", flexWrap: "wrap", gap: 3, marginTop: 4 }}>
                            {(item.quantityDamaged ?? 0) > 0 && (
                              <span style={{ fontSize: 10, fontWeight: 700, padding: "1px 5px", borderRadius: 3, background: "#fef3c7", color: "#92400e" }}>
                                {item.quantityDamaged} Damaged
                              </span>
                            )}
                            {(item.quantityDefective ?? 0) > 0 && (
                              <span style={{ fontSize: 10, fontWeight: 700, padding: "1px 5px", borderRadius: 3, background: "#fee2e2", color: "#991b1b" }}>
                                {item.quantityDefective} Defective
                              </span>
                            )}
                            {(item.quantityWrongItem ?? 0) > 0 && (
                              <span style={{ fontSize: 10, fontWeight: 700, padding: "1px 5px", borderRadius: 3, background: "#ede9fe", color: "#5b21b6" }}>
                                {item.quantityWrongItem} Wrong
                              </span>
                            )}
                            {(item.quantityMissing ?? 0) > 0 && (
                              <span style={{ fontSize: 10, fontWeight: 700, padding: "1px 5px", borderRadius: 3, background: "#f1f5f9", color: "#475569" }}>
                                {item.quantityMissing} Missing
                              </span>
                            )}
                          </div>
                        )}
                      </td>
                      <td style={{ padding: "10px 12px", textAlign: "right", color: "#475569", fontWeight: 600 }}>
                        {item.quantityTransfer}
                      </td>
                      <td style={{ padding: "10px 12px", textAlign: "right", color: item.quantityReceived > 0 ? "#059669" : "#94a3b8", fontWeight: 600 }}>
                        {item.quantityReceived} / {item.quantityTransfer}
                      </td>
                      <td style={{ padding: "10px 12px", textAlign: "right" }}>
                        {isFullyReceived ? (
                          <span style={{ fontSize: 11.5, color: "#059669", fontWeight: 700, background: "#d1fae5", padding: "3px 8px", borderRadius: 12 }}>
                            ✓ Accounted
                          </span>
                        ) : (
                          <div style={{ display: "flex", flexDirection: "column", gap: 6, alignItems: "flex-end" }}>
                            {/* Total Arrival (At Destination) */}
                            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                              <span style={{ fontSize: 11, color: "#475569", fontWeight: 600 }}>Total Arrival:</span>
                              <input
                                type="number"
                                min={0}
                                max={rem}
                                value={arrivals[item.id] ?? String(rem)}
                                onChange={(e) => handleArrivalChange(item.id, e.target.value, rem)}
                                style={{
                                  width: 65,
                                  border: "1px solid #cbd5e1",
                                  borderRadius: 6,
                                  padding: "3px 6px",
                                  fontSize: 12.5,
                                  textAlign: "right",
                                }}
                                title="Total arriving units received at destination for this item"
                              />
                              <span style={{ fontSize: 11, color: "#94a3b8" }}>/ {rem}</span>
                            </div>

                            {/* Accept (Good Stock) */}
                            <div style={{ display: "flex", alignItems: "center", gap: 6, background: "#f0fdf4", border: "1px solid #bbf7d0", borderRadius: 6, padding: "3px 6px" }}>
                              <span style={{ fontSize: 11, color: "#166534", fontWeight: 700 }}>Accept (Good):</span>
                              <input
                                type="number"
                                min={0}
                                max={rem}
                                value={currentInput}
                                onChange={(e) => handleQuantityChange(item.id, e.target.value, rem)}
                                style={{
                                  width: 65,
                                  border: "1px solid #86efac",
                                  borderRadius: 5,
                                  padding: "3px 6px",
                                  fontSize: 12.5,
                                  fontWeight: 700,
                                  color: "#14532d",
                                  textAlign: "right",
                                  background: "#fff",
                                }}
                                title="Good sellable stock that will be added to destination location inventory"
                              />
                            </div>

                            {/* Auto-deduction visual summary if discrepancies exist */}
                            {getRejectionTotal(rejections[item.id]) > 0 && (
                              <div style={{ fontSize: 10.5, color: "#92400e", background: "#fef3c7", padding: "3px 6px", borderRadius: 4, fontWeight: 600, textAlign: "right" }}>
                                ⚡ Auto-deducted: {arrivals[item.id] ?? rem} Arrival − {getRejectionTotal(rejections[item.id])} Issues = {currentInput} Accept
                              </div>
                            )}

                            <button
                              type="button"
                              onClick={() => setOpenDiscrepancyFor((prev) => ({ ...prev, [item.id]: !prev[item.id] }))}
                              style={{
                                background: "none",
                                border: "none",
                                padding: 0,
                                fontSize: 11,
                                color: openDiscrepancyFor[item.id] || getRejectionTotal(rejections[item.id]) > 0 ? "#4f46e5" : "#64748b",
                                fontWeight: 600,
                                cursor: "pointer",
                              }}
                            >
                              <span>
                                {openDiscrepancyFor[item.id]
                                  ? "▾ Hide Discrepancy"
                                  : getRejectionTotal(rejections[item.id]) > 0
                                    ? `▸ Discrepancies (${getRejectionTotal(rejections[item.id])} units)`
                                    : "▸ + Damage / Shortage"}
                              </span>
                            </button>

                            {openDiscrepancyFor[item.id] && (
                              <div
                                style={{
                                  width: 250,
                                  marginTop: 4,
                                  padding: 8,
                                  background: "#f8fafc",
                                  border: "1px solid #e2e8f0",
                                  borderRadius: 6,
                                  textAlign: "left",
                                }}
                              >
                                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6, marginBottom: 6 }}>
                                  <div>
                                    <label style={{ display: "block", fontSize: 10, fontWeight: 700, color: "#92400e" }}>Damaged</label>
                                    <input
                                      type="number" min={0} max={rem}
                                      placeholder="0"
                                      value={rejections[item.id]?.damaged ?? ""}
                                      onChange={(e) => handleRejectionChange(item.id, "damaged", e.target.value, rem)}
                                      style={{ width: "100%", border: "1px solid #fde68a", borderRadius: 4, padding: "3px 5px", fontSize: 11, boxSizing: "border-box" }}
                                    />
                                  </div>
                                  <div>
                                    <label style={{ display: "block", fontSize: 10, fontWeight: 700, color: "#991b1b" }}>Defective</label>
                                    <input
                                      type="number" min={0} max={rem}
                                      placeholder="0"
                                      value={rejections[item.id]?.defective ?? ""}
                                      onChange={(e) => handleRejectionChange(item.id, "defective", e.target.value, rem)}
                                      style={{ width: "100%", border: "1px solid #fecaca", borderRadius: 4, padding: "3px 5px", fontSize: 11, boxSizing: "border-box" }}
                                    />
                                  </div>
                                  <div>
                                    <label style={{ display: "block", fontSize: 10, fontWeight: 700, color: "#5b21b6" }}>Wrong Item</label>
                                    <input
                                      type="number" min={0} max={rem}
                                      placeholder="0"
                                      value={rejections[item.id]?.wrongItem ?? ""}
                                      onChange={(e) => handleRejectionChange(item.id, "wrongItem", e.target.value, rem)}
                                      style={{ width: "100%", border: "1px solid #ddd6fe", borderRadius: 4, padding: "3px 5px", fontSize: 11, boxSizing: "border-box" }}
                                    />
                                  </div>
                                  <div>
                                    <label style={{ display: "block", fontSize: 10, fontWeight: 700, color: "#475569" }}>Missing</label>
                                    <input
                                      type="number" min={0} max={rem}
                                      placeholder="0"
                                      value={rejections[item.id]?.missing ?? ""}
                                      onChange={(e) => handleRejectionChange(item.id, "missing", e.target.value, rem)}
                                      style={{ width: "100%", border: "1px solid #cbd5e1", borderRadius: 4, padding: "3px 5px", fontSize: 11, boxSizing: "border-box" }}
                                    />
                                  </div>
                                </div>
                                <div>
                                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 2 }}>
                                    <label style={{ fontSize: 10, color: "#64748b", fontWeight: 600 }}>Inspection / Carrier Note</label>
                                    <span style={{ fontSize: 9.5, color: "#9ca3af" }}>
                                      {(rejections[item.id]?.note ?? "").length}/2000
                                    </span>
                                  </div>
                                  <textarea
                                    rows={2}
                                    maxLength={2000}
                                    placeholder="Carrier damage note or shortage context (max 2000 chars)..."
                                    value={rejections[item.id]?.note ?? ""}
                                    onChange={(e) => handleRejectionChange(item.id, "note", e.target.value, rem)}
                                    style={{ width: "100%", border: "1px solid #d1d5db", borderRadius: 4, padding: "4px 6px", fontSize: 11, boxSizing: "border-box", resize: "vertical" }}
                                  />
                                </div>
                              </div>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Footer */}
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 20, paddingTop: 16, borderTop: "1px solid #e2e8f0", flexWrap: "wrap", gap: 10 }}>
            <div style={{ fontSize: 13, color: "#475569", fontWeight: 500 }}>
              Accepted into stock: <strong style={{ color: "#059669" }}>{totalAcceptedToReceive} units</strong>
              {totalRejectedToRecord > 0 && (
                <span style={{ marginLeft: 8, color: "#b45309", fontWeight: 600 }}>
                  ({totalRejectedToRecord} discrepancy units excluded)
                </span>
              )}
            </div>
            <div style={{ display: "flex", gap: 10 }}>
              <button
                type="button"
                onClick={onClose}
                disabled={submitting}
                style={{
                  padding: "8px 16px",
                  borderRadius: 6,
                  border: "1px solid #cbd5e1",
                  background: "#fff",
                  color: "#475569",
                  fontSize: 13,
                  fontWeight: 500,
                  cursor: "pointer",
                }}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!canSubmit}
                style={{
                  padding: "8px 20px",
                  borderRadius: 6,
                  border: "none",
                  background: canSubmit ? "#059669" : "#94a3b8",
                  color: "#fff",
                  fontSize: 13,
                  fontWeight: 600,
                  cursor: canSubmit ? "pointer" : "not-allowed",
                }}
              >
                {submitting ? "Processing Receipt…" : "Confirm Receipt & Update Stock"}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  );
}
