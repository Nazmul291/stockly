import { useState } from "react";
import { createPortal } from "react-dom";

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
};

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
  const [receipts, setReceipts] = useState<Record<string, number>>(() => {
    const initial: Record<string, number> = {};
    for (const item of lineItems) {
      const remaining = Math.max(0, item.quantityTransfer - item.quantityReceived);
      initial[item.id] = remaining;
    }
    return initial;
  });

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const totalToReceive = Object.values(receipts).reduce((sum, q) => sum + (q || 0), 0);
  const canSubmit = totalToReceive > 0 && !submitting;

  function handleQuantityChange(id: string, val: string, max: number) {
    const parsed = parseInt(val, 10);
    const valid = isNaN(parsed) ? 0 : Math.max(0, Math.min(parsed, max));
    setReceipts((prev) => ({ ...prev, [id]: valid }));
  }

  function handleReceiveAll() {
    const next: Record<string, number> = {};
    for (const item of lineItems) {
      const remaining = Math.max(0, item.quantityTransfer - item.quantityReceived);
      next[item.id] = remaining;
    }
    setReceipts(next);
  }

  function handleResetZero() {
    const next: Record<string, number> = {};
    for (const item of lineItems) {
      next[item.id] = 0;
    }
    setReceipts(next);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;

    setSubmitting(true);
    setErrorMsg(null);

    const submitReceipts = Object.entries(receipts)
      .map(([lineItemId, quantityReceived]) => ({
        lineItemId,
        quantityReceived,
      }))
      .filter((r) => r.quantityReceived > 0);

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
      }}
    >
      <div
        style={{
          backgroundColor: "#fff",
          borderRadius: 12,
          boxShadow: "0 20px 25px -5px rgba(0, 0, 0, 0.1), 0 10px 10px -5px rgba(0, 0, 0, 0.04)",
          width: "100%",
          maxWidth: 680,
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
              📍 Receiving stock into: <strong>{destinationLocationName}</strong>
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

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
            <span style={{ fontSize: 13, color: "#475569" }}>
              Enter the incoming quantities received at the destination location.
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
                Receive All Remaining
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
                  <th style={{ padding: "10px 12px", textAlign: "right" }}>Received</th>
                  <th style={{ padding: "10px 12px", textAlign: "right", width: 120 }}>Receive Now</th>
                </tr>
              </thead>
              <tbody>
                {lineItems.map((item) => {
                  const remaining = Math.max(0, item.quantityTransfer - item.quantityReceived);
                  const currentInput = receipts[item.id] ?? 0;
                  const isFullyReceived = remaining === 0;

                  return (
                    <tr key={item.id} style={{ borderBottom: "1px solid #f1f5f9", opacity: isFullyReceived ? 0.6 : 1 }}>
                      <td style={{ padding: "10px 12px" }}>
                        <div style={{ fontWeight: 600, color: "#1e293b" }}>{item.productTitle || "—"}</div>
                        {item.variantTitle && item.variantTitle !== "Default Title" && (
                          <div style={{ fontSize: 11, color: "#64748b" }}>{item.variantTitle}</div>
                        )}
                        {item.sku && <div style={{ fontSize: 11, color: "#94a3b8" }}>SKU: {item.sku}</div>}
                      </td>
                      <td style={{ padding: "10px 12px", textAlign: "right", color: "#475569" }}>
                        {item.quantityTransfer}
                      </td>
                      <td style={{ padding: "10px 12px", textAlign: "right", color: item.quantityReceived > 0 ? "#059669" : "#94a3b8", fontWeight: 500 }}>
                        {item.quantityReceived} / {item.quantityTransfer}
                      </td>
                      <td style={{ padding: "10px 12px", textAlign: "right" }}>
                        {isFullyReceived ? (
                          <span style={{ fontSize: 12, color: "#059669", fontWeight: 600 }}>✓ Completed</span>
                        ) : (
                          <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 6 }}>
                            <input
                              type="number"
                              min={0}
                              max={remaining}
                              value={currentInput}
                              onChange={(e) => handleQuantityChange(item.id, e.target.value, remaining)}
                              style={{
                                width: 70,
                                border: "1px solid #cbd5e1",
                                borderRadius: 6,
                                padding: "5px 8px",
                                fontSize: 13,
                                textAlign: "right",
                              }}
                            />
                            <span style={{ fontSize: 11, color: "#94a3b8" }}>/ {remaining}</span>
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
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 20, paddingTop: 16, borderTop: "1px solid #e2e8f0" }}>
            <div style={{ fontSize: 13, color: "#475569", fontWeight: 500 }}>
              Total to receive: <strong>{totalToReceive} items</strong>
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
                {submitting ? "Receiving…" : "Confirm Receipt & Update Stock"}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  );
}
