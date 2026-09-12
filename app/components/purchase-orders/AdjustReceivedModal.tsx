import React, { useState, useEffect } from "react";
import { useFetcher } from "react-router";

export interface AdjustReceivedLineItem {
  id: string;
  productTitle: string | null;
  variantTitle: string | null;
  sku: string | null;
  imageUrl?: string | null;
  quantityOrdered: number;
  quantityReceived: number;
  quantityDamaged?: number;
  quantityDefective?: number;
  quantityWrongItem?: number;
  quantityMissing?: number;
  quantityRejected?: number;
  rejectionNote?: string | null;
  locationName?: string | null;
}

export interface AdjustReceivedModalProps {
  isOpen: boolean;
  onClose: () => void;
  lineItem: AdjustReceivedLineItem;
  poNumber: number | string;
  batchInfo?: { batchNumber?: number; grnNumber?: string } | null;
  onSuccess?: () => void;
}

export function AdjustReceivedModal({
  isOpen,
  onClose,
  lineItem,
  poNumber,
  batchInfo,
  onSuccess,
}: AdjustReceivedModalProps) {
  const [damaged, setDamaged] = useState(lineItem.quantityDamaged ?? 0);
  const [defective, setDefective] = useState(lineItem.quantityDefective ?? 0);
  const [wrongItem, setWrongItem] = useState(lineItem.quantityWrongItem ?? 0);
  const [missing, setMissing] = useState(lineItem.quantityMissing ?? 0);
  const [note, setNote] = useState("");

  const adjustFetcher = useFetcher<{
    success: boolean;
    error?: string;
    message?: string;
    delta?: number;
  }>();

  useEffect(() => {
    if (isOpen) {
      setDamaged(lineItem.quantityDamaged ?? 0);
      setDefective(lineItem.quantityDefective ?? 0);
      setWrongItem(lineItem.quantityWrongItem ?? 0);
      setMissing(lineItem.quantityMissing ?? 0);
      setNote("");
    }
  }, [isOpen, lineItem]);

  useEffect(() => {
    if (adjustFetcher.state === "idle" && adjustFetcher.data?.success) {
      if (typeof window !== "undefined" && (window as any).shopify?.toast && adjustFetcher.data?.message) {
        (window as any).shopify.toast.show(adjustFetcher.data.message);
      }
      onSuccess?.();
      onClose();
    }
  }, [adjustFetcher.state, adjustFetcher.data, onClose, onSuccess]);

  if (!isOpen) return null;

  const prevRejected =
    lineItem.quantityRejected ??
    ((lineItem.quantityDamaged ?? 0) +
      (lineItem.quantityDefective ?? 0) +
      (lineItem.quantityWrongItem ?? 0) +
      (lineItem.quantityMissing ?? 0));
  const totalAccounted = lineItem.quantityReceived + prevRejected;

  const newTotalRejected =
    Math.max(0, damaged) +
    Math.max(0, defective) +
    Math.max(0, wrongItem) +
    Math.max(0, missing);

  const newAccepted = Math.max(0, totalAccounted - newTotalRejected);
  const delta = newAccepted - lineItem.quantityReceived;

  const isSubmitting = adjustFetcher.state !== "idle";

  function handleSave() {
    adjustFetcher.submit(
      {
        intent: "adjust_line_receipt",
        lineItemId: lineItem.id,
        newDamaged: String(Math.max(0, damaged)),
        newDefective: String(Math.max(0, defective)),
        newWrongItem: String(Math.max(0, wrongItem)),
        newMissing: String(Math.max(0, missing)),
        note,
      },
      { method: "post" },
    );
  }

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        backgroundColor: "rgba(15, 23, 42, 0.65)",
        backdropFilter: "blur(4px)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        zIndex: 9999,
        padding: "16px",
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && !isSubmitting) onClose();
      }}
    >
      <div
        style={{
          background: "#fff",
          borderRadius: 12,
          boxShadow: "0 20px 25px -5px rgba(0, 0, 0, 0.2), 0 8px 10px -6px rgba(0, 0, 0, 0.1)",
          width: "100%",
          maxWidth: 580,
          maxHeight: "90vh",
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
          border: "1px solid #e2e8f0",
        }}
      >
        {/* Header */}
        <div
          style={{
            padding: "16px 20px",
            borderBottom: "1px solid #e2e8f0",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            background: "#f8fafc",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <span style={{ fontSize: 20 }}>✏️</span>
            <div>
              <h2 style={{ fontSize: 15, fontWeight: 700, color: "#0f172a", margin: 0 }}>
                Adjust Received & Damage Count
              </h2>
              <div style={{ fontSize: 12, color: "#64748b" }}>
                PO #{poNumber}
                {batchInfo?.grnNumber
                  ? ` • ${batchInfo.grnNumber}${batchInfo.batchNumber ? ` (Batch #${batchInfo.batchNumber})` : ""}`
                  : ""}
                {" • Fix counting mistakes & auto-sync Shopify inventory"}
              </div>
            </div>
          </div>
          <button
            type="button"
            disabled={isSubmitting}
            onClick={onClose}
            style={{
              background: "none",
              border: "none",
              fontSize: 18,
              color: "#64748b",
              cursor: "pointer",
              padding: 4,
            }}
          >
            ✕
          </button>
        </div>

        {/* Modal Body */}
        <div style={{ padding: "20px", overflowY: "auto", display: "flex", flexDirection: "column", gap: 18 }}>
          {/* Error Banner */}
          {adjustFetcher.data?.error && (
            <div
              style={{
                background: "#fef2f2",
                border: "1px solid #fca5a5",
                borderRadius: 8,
                padding: "10px 14px",
                color: "#991b1b",
                fontSize: 12.5,
              }}
            >
              ⚠️ {adjustFetcher.data.error}
            </div>
          )}

          {/* 48-Hour Inspection & Recount Policy Banner */}
          <div
            style={{
              background: "#eff6ff",
              border: "1px solid #bfdbfe",
              borderRadius: 8,
              padding: "10px 14px",
              display: "flex",
              alignItems: "flex-start",
              gap: 10,
              fontSize: 12,
              color: "#1e40af",
            }}
          >
            <span style={{ fontSize: 16, marginTop: -1 }}>⏱️</span>
            <div>
              <div style={{ fontWeight: 700, color: "#1e3a8a" }}>
                Inspection & Recount Window (Within 48 Hours)
              </div>
              <div style={{ color: "#3b82f6", marginTop: 2, lineHeight: 1.4 }}>
                You can update this damage and discrepancy report within 48 hours of shipment receipt. Corrections automatically adjust Shopify inventory and update the official Goods Receipt Note.
              </div>
            </div>
          </div>

          {/* Product Summary Card */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 12,
              background: "#f8fafc",
              padding: "12px 14px",
              borderRadius: 8,
              border: "1px solid #e2e8f0",
            }}
          >
            {lineItem.imageUrl ? (
              <img
                src={lineItem.imageUrl}
                alt={lineItem.productTitle || "Product"}
                style={{ width: 44, height: 44, objectFit: "cover", borderRadius: 6, border: "1px solid #cbd5e1" }}
              />
            ) : (
              <div
                style={{
                  width: 44,
                  height: 44,
                  background: "#e2e8f0",
                  borderRadius: 6,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  fontSize: 18,
                }}
              >
                📦
              </div>
            )}
            <div style={{ flex: 1 }}>
              <div style={{ fontWeight: 700, fontSize: 13.5, color: "#0f172a" }}>
                {lineItem.productTitle || "Product Item"}
              </div>
              <div style={{ fontSize: 12, color: "#64748b", marginTop: 1 }}>
                SKU: <strong>{lineItem.sku || "N/A"}</strong>
                {lineItem.variantTitle && lineItem.variantTitle !== "Default Title" ? ` • ${lineItem.variantTitle}` : ""}
                {lineItem.locationName ? ` • Location: ${lineItem.locationName}` : ""}
              </div>
            </div>
            <div style={{ textAlign: "right" }}>
              <div style={{ fontSize: 11, color: "#64748b" }}>Total Arrived</div>
              <div style={{ fontSize: 14, fontWeight: 700, color: "#0f172a" }}>{totalAccounted} units</div>
            </div>
          </div>

          {/* Current vs New Breakdown Stats */}
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
            <div style={{ background: "#f1f5f9", padding: "10px 14px", borderRadius: 8, border: "1px solid #cbd5e1" }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: "#475569", textTransform: "uppercase" }}>
                Current Saved In Stock
              </div>
              <div style={{ fontSize: 16, fontWeight: 800, color: "#1e293b", marginTop: 2 }}>
                {lineItem.quantityReceived} accepted
              </div>
              <div style={{ fontSize: 11, color: "#64748b" }}>
                {prevRejected} reported issues ({lineItem.quantityDamaged ?? 0} damaged)
              </div>
            </div>

            <div
              style={{
                background: delta > 0 ? "#f0fdf4" : delta < 0 ? "#fff1f2" : "#f8fafc",
                padding: "10px 14px",
                borderRadius: 8,
                border: `1px solid ${delta > 0 ? "#86efac" : delta < 0 ? "#fecdd3" : "#cbd5e1"}`,
              }}
            >
              <div
                style={{
                  fontSize: 11,
                  fontWeight: 700,
                  color: delta > 0 ? "#166534" : delta < 0 ? "#9f1239" : "#475569",
                  textTransform: "uppercase",
                }}
              >
                New Adjusted Stock
              </div>
              <div
                style={{
                  fontSize: 16,
                  fontWeight: 800,
                  color: delta > 0 ? "#15803d" : delta < 0 ? "#be123c" : "#0f172a",
                  marginTop: 2,
                }}
              >
                {newAccepted} accepted
              </div>
              <div style={{ fontSize: 11, color: "#64748b" }}>
                {newTotalRejected} total rejected issues
              </div>
            </div>
          </div>

          {/* Real-time Shopify Impact Callout */}
          <div
            style={{
              padding: "12px 14px",
              borderRadius: 8,
              fontSize: 12.5,
              display: "flex",
              alignItems: "center",
              gap: 10,
              background: delta < 0 ? "#fef2f2" : delta > 0 ? "#f0fdf4" : "#f8fafc",
              border: `1px solid ${delta < 0 ? "#fca5a5" : delta > 0 ? "#86efac" : "#e2e8f0"}`,
              color: delta < 0 ? "#991b1b" : delta > 0 ? "#166534" : "#334155",
            }}
          >
            <span style={{ fontSize: 20 }}>{delta < 0 ? "📉" : delta > 0 ? "📈" : "🔄"}</span>
            <div>
              {delta < 0 ? (
                <>
                  <strong>Shopify Inventory will decrease by {Math.abs(delta)} unit{Math.abs(delta) !== 1 ? "s" : ""}.</strong>
                  <div style={{ fontSize: 11.5, color: "#7f1d1d", marginTop: 2 }}>
                    Deducting from Shopify {lineItem.locationName || "inventory location"} (Reason: Damaged/Correction).
                  </div>
                </>
              ) : delta > 0 ? (
                <>
                  <strong>Shopify Inventory will increase by {delta} unit{delta !== 1 ? "s" : ""}.</strong>
                  <div style={{ fontSize: 11.5, color: "#14532d", marginTop: 2 }}>
                    Adding to Shopify {lineItem.locationName || "inventory location"} (Reason: Recount Correction).
                  </div>
                </>
              ) : (
                <>
                  <strong>Shopify Inventory level will remain unchanged.</strong>
                  <div style={{ fontSize: 11.5, color: "#475569", marginTop: 2 }}>
                    Discrepancy category breakdown will be updated in Stockly audit records.
                  </div>
                </>
              )}
            </div>
          </div>

          {/* Issue Inputs Grid */}
          <div style={{ background: "#fff", border: "1px solid #e2e8f0", borderRadius: 8, padding: "14px" }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: "#334155", marginBottom: 12 }}>
              Enter Corrected Rejection Counts:
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
              <div>
                <label style={{ display: "block", fontSize: 11.5, fontWeight: 600, color: "#dc2626", marginBottom: 4 }}>
                  💥 Damaged Units
                </label>
                <input
                  type="number"
                  min={0}
                  max={totalAccounted}
                  value={damaged}
                  onFocus={(e) => e.target.select()}
                  onChange={(e) => setDamaged(Math.max(0, parseInt(e.target.value, 10) || 0))}
                  style={{
                    width: "100%",
                    border: "1px solid #cbd5e1",
                    borderRadius: 6,
                    padding: "6px 10px",
                    fontSize: 13,
                    boxSizing: "border-box",
                  }}
                />
              </div>

              <div>
                <label style={{ display: "block", fontSize: 11.5, fontWeight: 600, color: "#ea580c", marginBottom: 4 }}>
                  ⚙️ Defective Units
                </label>
                <input
                  type="number"
                  min={0}
                  max={totalAccounted}
                  value={defective}
                  onFocus={(e) => e.target.select()}
                  onChange={(e) => setDefective(Math.max(0, parseInt(e.target.value, 10) || 0))}
                  style={{
                    width: "100%",
                    border: "1px solid #cbd5e1",
                    borderRadius: 6,
                    padding: "6px 10px",
                    fontSize: 13,
                    boxSizing: "border-box",
                  }}
                />
              </div>

              <div>
                <label style={{ display: "block", fontSize: 11.5, fontWeight: 600, color: "#d97706", marginBottom: 4 }}>
                  🔀 Wrong Item Units
                </label>
                <input
                  type="number"
                  min={0}
                  max={totalAccounted}
                  value={wrongItem}
                  onFocus={(e) => e.target.select()}
                  onChange={(e) => setWrongItem(Math.max(0, parseInt(e.target.value, 10) || 0))}
                  style={{
                    width: "100%",
                    border: "1px solid #cbd5e1",
                    borderRadius: 6,
                    padding: "6px 10px",
                    fontSize: 13,
                    boxSizing: "border-box",
                  }}
                />
              </div>

              <div>
                <label style={{ display: "block", fontSize: 11.5, fontWeight: 600, color: "#475569", marginBottom: 4 }}>
                  ❓ Missing Units
                </label>
                <input
                  type="number"
                  min={0}
                  max={totalAccounted}
                  value={missing}
                  onFocus={(e) => e.target.select()}
                  onChange={(e) => setMissing(Math.max(0, parseInt(e.target.value, 10) || 0))}
                  style={{
                    width: "100%",
                    border: "1px solid #cbd5e1",
                    borderRadius: 6,
                    padding: "6px 10px",
                    fontSize: 13,
                    boxSizing: "border-box",
                  }}
                />
              </div>
            </div>
          </div>

          {/* Audit Reason Note */}
          <div>
            <label style={{ display: "block", fontSize: 12, fontWeight: 600, color: "#334155", marginBottom: 5 }}>
              Adjustment Reason / Note (Recorded in Audit Timeline):
            </label>
            <input
              type="text"
              placeholder="e.g. Found cracked screen during unboxing / Recounted carton #2"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              style={{
                width: "100%",
                border: "1px solid #cbd5e1",
                borderRadius: 6,
                padding: "8px 12px",
                fontSize: 12.5,
                boxSizing: "border-box",
              }}
            />
          </div>
        </div>

        {/* Footer Actions */}
        <div
          style={{
            padding: "14px 20px",
            borderTop: "1px solid #e2e8f0",
            display: "flex",
            alignItems: "center",
            justifyContent: "flex-end",
            gap: 10,
            background: "#f8fafc",
          }}
        >
          <button
            type="button"
            disabled={isSubmitting}
            onClick={onClose}
            style={{
              background: "#fff",
              border: "1px solid #cbd5e1",
              borderRadius: 6,
              padding: "7px 14px",
              fontSize: 13,
              color: "#475569",
              cursor: isSubmitting ? "not-allowed" : "pointer",
            }}
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={isSubmitting}
            onClick={handleSave}
            style={{
              background: "#2563eb",
              color: "#fff",
              border: "none",
              borderRadius: 6,
              padding: "7px 18px",
              fontSize: 13,
              fontWeight: 600,
              cursor: isSubmitting ? "not-allowed" : "pointer",
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              boxShadow: "0 1px 2px rgba(37, 99, 235, 0.3)",
            }}
          >
            {isSubmitting ? (
              <>
                <span>Syncing to Shopify…</span>
              </>
            ) : (
              <>
                <span>💾 Save & Sync to Shopify</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
