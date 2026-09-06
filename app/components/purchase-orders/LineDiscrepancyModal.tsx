import { useState, useEffect } from "react";
import { createPortal } from "react-dom";
import type { RejectionInput } from "../../lib/purchase-order-receive";
import { getRejectionTotal, computeAutoAccepted } from "../../lib/purchase-order-receive";

export type LineDiscrepancyModalProps = {
  isOpen: boolean;
  onClose: () => void;
  itemTitle: string;
  itemSubtitle?: string | null;
  sku?: string | null;
  imageUrl?: string | null;
  arrivalQuantity: number;
  initialDiscrepancies?: RejectionInput;
  onSave: (discrepancy: RejectionInput, acceptedQty: number) => void;
};

export function LineDiscrepancyModal({
  isOpen,
  onClose,
  itemTitle,
  itemSubtitle,
  sku,
  imageUrl,
  arrivalQuantity,
  initialDiscrepancies,
  onSave,
}: LineDiscrepancyModalProps) {
  const [damaged, setDamaged] = useState(initialDiscrepancies?.damaged ?? "");
  const [defective, setDefective] = useState(initialDiscrepancies?.defective ?? "");
  const [wrongItem, setWrongItem] = useState(initialDiscrepancies?.wrongItem ?? "");
  const [missing, setMissing] = useState(initialDiscrepancies?.missing ?? "");
  const [note, setNote] = useState(initialDiscrepancies?.note ?? "");

  // Reset local state when modal opens or initialDiscrepancies change
  useEffect(() => {
    if (isOpen) {
      setDamaged(initialDiscrepancies?.damaged ?? "");
      setDefective(initialDiscrepancies?.defective ?? "");
      setWrongItem(initialDiscrepancies?.wrongItem ?? "");
      setMissing(initialDiscrepancies?.missing ?? "");
      setNote(initialDiscrepancies?.note ?? "");
    }
  }, [isOpen, initialDiscrepancies]);

  if (!isOpen || typeof document === "undefined") return null;

  const currentRejection: RejectionInput = {
    damaged,
    defective,
    wrongItem,
    missing,
    note,
  };

  const totalIssues = getRejectionTotal(currentRejection);
  const acceptedQty = computeAutoAccepted(arrivalQuantity, currentRejection);
  const isOverLimit = totalIssues > arrivalQuantity;

  function handleSave() {
    if (isOverLimit) return;
    onSave(currentRejection, acceptedQty);
    onClose();
  }

  function handleClearAll() {
    setDamaged("");
    setDefective("");
    setWrongItem("");
    setMissing("");
    setNote("");
  }

  return createPortal(
    <div
      style={{
        position: "fixed",
        inset: 0,
        backgroundColor: "rgba(15, 23, 42, 0.65)",
        backdropFilter: "blur(4px)",
        zIndex: 9999,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 16,
        fontFamily: "Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        style={{
          background: "#ffffff",
          borderRadius: 12,
          width: "100%",
          maxWidth: 520,
          boxShadow: "0 25px 50px -12px rgba(0, 0, 0, 0.25)",
          border: "1px solid #e2e8f0",
          display: "flex",
          flexDirection: "column",
          maxHeight: "92vh",
          overflow: "hidden",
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
            {imageUrl && (
              <img
                src={imageUrl}
                alt=""
                style={{
                  width: 38,
                  height: 38,
                  borderRadius: 6,
                  objectFit: "cover",
                  border: "1px solid #cbd5e1",
                }}
              />
            )}
            <div>
              <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: "#0f172a" }}>
                Report Damage & Discrepancies
              </h3>
              <div style={{ fontSize: 12, color: "#64748b", marginTop: 2 }}>
                {itemTitle}
                {itemSubtitle && itemSubtitle !== "Default Title" ? ` · ${itemSubtitle}` : ""}
                {sku ? ` (SKU: ${sku})` : ""}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            style={{
              background: "transparent",
              border: "none",
              fontSize: 18,
              color: "#94a3b8",
              cursor: "pointer",
              padding: "4px 8px",
              borderRadius: 6,
            }}
          >
            ✕
          </button>
        </div>

        {/* Body */}
        <div style={{ padding: "18px 20px", overflowY: "auto", display: "flex", flexDirection: "column", gap: 16 }}>
          {/* Summary Indicator Cards */}
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1.2fr", gap: 10 }}>
            <div style={{ padding: "10px 12px", background: "#f8fafc", border: "1px solid #e2e8f0", borderRadius: 8 }}>
              <div style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>Total Arrived</div>
              <div style={{ fontSize: 18, fontWeight: 800, color: "#1e293b", marginTop: 2 }}>
                {arrivalQuantity} <span style={{ fontSize: 11, fontWeight: 500, color: "#64748b" }}>units</span>
              </div>
            </div>

            <div style={{ padding: "10px 12px", background: totalIssues > 0 ? "#fef3c7" : "#f8fafc", border: `1px solid ${totalIssues > 0 ? "#fde68a" : "#e2e8f0"}`, borderRadius: 8 }}>
              <div style={{ fontSize: 11, color: totalIssues > 0 ? "#92400e" : "#64748b", fontWeight: 600 }}>Total Issues</div>
              <div style={{ fontSize: 18, fontWeight: 800, color: totalIssues > 0 ? "#b45309" : "#64748b", marginTop: 2 }}>
                {totalIssues} <span style={{ fontSize: 11, fontWeight: 500, color: totalIssues > 0 ? "#92400e" : "#64748b" }}>units</span>
              </div>
            </div>

            <div style={{ padding: "10px 12px", background: "#f0fdf4", border: "1px solid #bbf7d0", borderRadius: 8 }}>
              <div style={{ fontSize: 11, color: "#166534", fontWeight: 700 }}>Accept (Good Stock)</div>
              <div style={{ fontSize: 18, fontWeight: 800, color: "#15803d", marginTop: 2 }}>
                {acceptedQty} <span style={{ fontSize: 11, fontWeight: 500, color: "#166534" }}>units</span>
              </div>
            </div>
          </div>

          {isOverLimit && (
            <div style={{ padding: "8px 12px", background: "#fee2e2", border: "1px solid #fca5a5", borderRadius: 6, fontSize: 12, color: "#991b1b", fontWeight: 600 }}>
              ⚠️ Total issues ({totalIssues}) cannot exceed arriving quantity ({arrivalQuantity}).
            </div>
          )}

          {/* 2x2 Discrepancy Breakdown Grid */}
          <div>
            <label style={{ display: "block", fontSize: 12, fontWeight: 700, color: "#334155", marginBottom: 8 }}>
              Discrepancy Breakdown
            </label>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
              {/* Damaged */}
              <div style={{ padding: "10px 12px", background: "#fffbeb", border: "1px solid #fde68a", borderRadius: 8 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                  <span style={{ fontSize: 12, fontWeight: 700, color: "#92400e" }}>📦 Damaged</span>
                  <span style={{ fontSize: 10, color: "#b45309" }}>Crush / Broken</span>
                </div>
                <input
                  type="number"
                  min={0}
                  max={arrivalQuantity}
                  placeholder="0"
                  value={damaged}
                  onChange={(e) => setDamaged(e.target.value)}
                  style={{
                    width: "100%",
                    padding: "6px 10px",
                    border: "1px solid #d97706",
                    borderRadius: 6,
                    fontSize: 14,
                    fontWeight: 700,
                    color: "#92400e",
                    boxSizing: "border-box",
                    background: "#ffffff",
                  }}
                />
              </div>

              {/* Defective */}
              <div style={{ padding: "10px 12px", background: "#fef2f2", border: "1px solid #fecaca", borderRadius: 8 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                  <span style={{ fontSize: 12, fontWeight: 700, color: "#991b1b" }}>⚠️ Defective</span>
                  <span style={{ fontSize: 10, color: "#dc2626" }}>QC / Faulty</span>
                </div>
                <input
                  type="number"
                  min={0}
                  max={arrivalQuantity}
                  placeholder="0"
                  value={defective}
                  onChange={(e) => setDefective(e.target.value)}
                  style={{
                    width: "100%",
                    padding: "6px 10px",
                    border: "1px solid #ef4444",
                    borderRadius: 6,
                    fontSize: 14,
                    fontWeight: 700,
                    color: "#991b1b",
                    boxSizing: "border-box",
                    background: "#ffffff",
                  }}
                />
              </div>

              {/* Wrong Item */}
              <div style={{ padding: "10px 12px", background: "#faf5ff", border: "1px solid #e9d5ff", borderRadius: 8 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                  <span style={{ fontSize: 12, fontWeight: 700, color: "#5b21b6" }}>🔀 Wrong Item</span>
                  <span style={{ fontSize: 10, color: "#7c3aed" }}>SKU Mismatch</span>
                </div>
                <input
                  type="number"
                  min={0}
                  max={arrivalQuantity}
                  placeholder="0"
                  value={wrongItem}
                  onChange={(e) => setWrongItem(e.target.value)}
                  style={{
                    width: "100%",
                    padding: "6px 10px",
                    border: "1px solid #8b5cf6",
                    borderRadius: 6,
                    fontSize: 14,
                    fontWeight: 700,
                    color: "#5b21b6",
                    boxSizing: "border-box",
                    background: "#ffffff",
                  }}
                />
              </div>

              {/* Missing */}
              <div style={{ padding: "10px 12px", background: "#f8fafc", border: "1px solid #cbd5e1", borderRadius: 8 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                  <span style={{ fontSize: 12, fontWeight: 700, color: "#334155" }}>❓ Missing</span>
                  <span style={{ fontSize: 10, color: "#64748b" }}>Short Shipment</span>
                </div>
                <input
                  type="number"
                  min={0}
                  max={arrivalQuantity}
                  placeholder="0"
                  value={missing}
                  onChange={(e) => setMissing(e.target.value)}
                  style={{
                    width: "100%",
                    padding: "6px 10px",
                    border: "1px solid #64748b",
                    borderRadius: 6,
                    fontSize: 14,
                    fontWeight: 700,
                    color: "#334155",
                    boxSizing: "border-box",
                    background: "#ffffff",
                  }}
                />
              </div>
            </div>
          </div>

          {/* Rejection Note */}
          <div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
              <label style={{ fontSize: 12, fontWeight: 700, color: "#334155" }}>
                Inspection Note (Vendor / Carrier Claim Details)
              </label>
              <span style={{ fontSize: 11, color: "#94a3b8" }}>{note.length}/2000</span>
            </div>
            <textarea
              rows={3}
              maxLength={2000}
              placeholder="Describe damage packaging condition, defect symptoms, or missing units for supplier credit claim..."
              value={note}
              onChange={(e) => setNote(e.target.value)}
              style={{
                width: "100%",
                padding: "8px 12px",
                border: "1px solid #cbd5e1",
                borderRadius: 6,
                fontSize: 12.5,
                color: "#1e293b",
                boxSizing: "border-box",
                resize: "vertical",
                lineHeight: 1.5,
              }}
            />
          </div>
        </div>

        {/* Footer */}
        <div
          style={{
            padding: "12px 20px",
            borderTop: "1px solid #e2e8f0",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            background: "#f8fafc",
          }}
        >
          {totalIssues > 0 ? (
            <button
              type="button"
              onClick={handleClearAll}
              style={{
                background: "transparent",
                border: "none",
                fontSize: 12.5,
                fontWeight: 600,
                color: "#ef4444",
                cursor: "pointer",
                padding: 0,
              }}
            >
              Clear Issues
            </button>
          ) : (
            <span style={{ fontSize: 12, color: "#64748b" }}>All units will be marked good</span>
          )}

          <div style={{ display: "flex", gap: 10 }}>
            <button
              type="button"
              onClick={onClose}
              style={{
                padding: "8px 14px",
                borderRadius: 6,
                border: "1px solid #cbd5e1",
                background: "#ffffff",
                color: "#475569",
                fontSize: 13,
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={isOverLimit}
              onClick={handleSave}
              style={{
                padding: "8px 16px",
                borderRadius: 6,
                border: "none",
                background: isOverLimit ? "#94a3b8" : "#4f46e5",
                color: "#ffffff",
                fontSize: 13,
                fontWeight: 700,
                cursor: isOverLimit ? "not-allowed" : "pointer",
                boxShadow: "0 1px 2px rgba(0,0,0,0.05)",
              }}
            >
              Apply & Update
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
