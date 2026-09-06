import { useState, useEffect } from "react";
import { createPortal } from "react-dom";
import { useFetcher } from "react-router";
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
  // Optional PO & Supplier context for AI notes, platform handling, and direct email claims
  lineItemId?: string;
  purchaseOrderId?: string;
  poNumber?: string | null;
  isPlatformOrder?: boolean;
  platformName?: string | null;
  platformUrl?: string | null;
  platformOrderId?: string | null;
  supplierName?: string | null;
  supplierEmail?: string | null;
};

export type DailyAiUsageStats = {
  percentUsed: number;
  percentRemaining: number;
  tokensUsed: number;
  dailyLimit: number;
  canGenerate: boolean;
  resetsAtUtc: string;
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
  lineItemId,
  purchaseOrderId,
  poNumber,
  isPlatformOrder,
  platformName,
  platformUrl,
  platformOrderId,
  supplierName,
  supplierEmail,
}: LineDiscrepancyModalProps) {
  const [damaged, setDamaged] = useState(initialDiscrepancies?.damaged ?? "");
  const [defective, setDefective] = useState(initialDiscrepancies?.defective ?? "");
  const [wrongItem, setWrongItem] = useState(initialDiscrepancies?.wrongItem ?? "");
  const [missing, setMissing] = useState(initialDiscrepancies?.missing ?? "");
  const [note, setNote] = useState(initialDiscrepancies?.note ?? "");
  const [isGeneratingAI, setIsGeneratingAI] = useState(false);
  const [emailStatusMsg, setEmailStatusMsg] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [dailyUsage, setDailyUsage] = useState<DailyAiUsageStats | null>(null);

  const claimFetcher = useFetcher<{ success: boolean; error?: string; message?: string }>();

  // Reset local state & fetch current daily AI usage when modal opens
  useEffect(() => {
    if (isOpen) {
      setDamaged(initialDiscrepancies?.damaged ?? "");
      setDefective(initialDiscrepancies?.defective ?? "");
      setWrongItem(initialDiscrepancies?.wrongItem ?? "");
      setMissing(initialDiscrepancies?.missing ?? "");
      setNote(initialDiscrepancies?.note ?? "");
      setEmailStatusMsg(null);

      // Fetch live daily AI token percentage usage
      fetch("/api/ai-claim-note")
        .then((res) => res.json())
        .then((data) => {
          if (data?.usage) {
            setDailyUsage(data.usage);
          }
        })
        .catch(() => {});
    }
  }, [isOpen, initialDiscrepancies]);

  // Handle email send fetcher response
  useEffect(() => {
    if (claimFetcher.state === "idle" && claimFetcher.data) {
      if (claimFetcher.data.success) {
        setEmailStatusMsg({ type: "success", text: claimFetcher.data.message || "Claim email sent to supplier!" });
        // Close modal after brief success confirmation
        const timer = setTimeout(() => {
          onClose();
        }, 1200);
        return () => clearTimeout(timer);
      } else {
        setEmailStatusMsg({ type: "error", text: claimFetcher.data.error || "Failed to send claim email." });
      }
    }
  }, [claimFetcher.state, claimFetcher.data, onClose]);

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
  const isSendingClaim = claimFetcher.state !== "idle";
  const isDailyLimitReached = (dailyUsage?.percentUsed ?? 0) >= 100;

  function handleSaveOnly() {
    if (isOverLimit) return;
    onSave(currentRejection, acceptedQty);
    onClose();
  }

  function handleSaveAndSendToSupplier() {
    if (isOverLimit || !purchaseOrderId || !supplierEmail) return;
    // 1. Save locally to the table row
    onSave(currentRejection, acceptedQty);

    // 2. Dispatch email claim request to server
    const claimData = {
      purchaseOrderId,
      lineItemId,
      productTitle: itemTitle,
      variantTitle: itemSubtitle,
      sku,
      arrivalQuantity,
      quantityDamaged: parseInt(damaged, 10) || 0,
      quantityDefective: parseInt(defective, 10) || 0,
      quantityWrongItem: parseInt(wrongItem, 10) || 0,
      quantityMissing: parseInt(missing, 10) || 0,
      rejectionNote: note.trim() || undefined,
    };

    claimFetcher.submit(
      {
        intent: "send_discrepancy_claim",
        claimData: JSON.stringify(claimData),
      },
      {
        method: "post",
        action: `/app/purchase-orders/${purchaseOrderId}`,
      },
    );
  }

  async function handleGenerateAINote() {
    if (isDailyLimitReached) return;
    setIsGeneratingAI(true);
    try {
      const res = await fetch("/api/ai-claim-note", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          productTitle: itemTitle,
          variantTitle: itemSubtitle,
          sku,
          arrivalQuantity,
          damaged: parseInt(damaged, 10) || 0,
          defective: parseInt(defective, 10) || 0,
          wrongItem: parseInt(wrongItem, 10) || 0,
          missing: parseInt(missing, 10) || 0,
          poNumber,
          supplierName,
          platformName: isPlatformOrder ? platformName : null,
          platformOrderId,
        }),
      });

      const data = (await res.json()) as {
        success?: boolean;
        note?: string;
        usage?: DailyAiUsageStats;
        quotaExceeded?: boolean;
        message?: string;
      };

      if (data?.usage) {
        setDailyUsage(data.usage);
      }

      if (data?.quotaExceeded) {
        setEmailStatusMsg({
          type: "error",
          text: data.message || "Daily AI token quota (100%) has been reached. Resets at 00:00 UTC.",
        });
        return;
      }

      if (data?.note) {
        setNote(data.note);
      }
    } catch (err) {
      console.error("AI Claim note generation failed:", err);
      // Instant fallback note if API fetch fails
      const issues: string[] = [];
      const d = parseInt(damaged, 10) || 0;
      const def = parseInt(defective, 10) || 0;
      const w = parseInt(wrongItem, 10) || 0;
      const m = parseInt(missing, 10) || 0;
      if (d > 0) issues.push(`${d} damaged`);
      if (def > 0) issues.push(`${def} defective`);
      if (w > 0) issues.push(`${w} wrong item`);
      if (m > 0) issues.push(`${m} missing`);

      setNote(
        `Discrepancy notice for ${itemTitle}: Arrived ${arrivalQuantity} units. ${issues.length > 0 ? `Issues: ${issues.join(", ")}.` : "Issues noted upon inspection."} Requesting credit memo or replacement.`,
      );
    } finally {
      setIsGeneratingAI(false);
    }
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
        if (e.target === e.currentTarget && !isSendingClaim) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        style={{
          background: "#ffffff",
          borderRadius: 12,
          width: "100%",
          maxWidth: 540,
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
            disabled={isSendingClaim}
            style={{
              background: "transparent",
              border: "none",
              fontSize: 18,
              color: "#94a3b8",
              cursor: isSendingClaim ? "not-allowed" : "pointer",
              padding: "4px 8px",
              borderRadius: 6,
            }}
          >
            ✕
          </button>
        </div>

        {/* Body */}
        <div style={{ padding: "18px 20px", overflowY: "auto", display: "flex", flexDirection: "column", gap: 14 }}>
          {/* Platform Order Notice & Direct Link */}
          {isPlatformOrder ? (
            <div
              style={{
                background: "#fff7ed",
                border: "1px solid #fed7aa",
                borderRadius: 8,
                padding: "10px 12px",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 10,
              }}
            >
              <div>
                <div style={{ fontSize: 12, fontWeight: 700, color: "#c2410c", display: "flex", alignItems: "center", gap: 5 }}>
                  <span>🛒 {platformName || "Platform / Marketplace"} Purchase</span>
                  {platformOrderId && <span style={{ fontSize: 11, color: "#9a3412", fontWeight: 600 }}>· Order #{platformOrderId}</span>}
                </div>
                <div style={{ fontSize: 11.5, color: "#9a3412", marginTop: 2 }}>
                  Submit claims & refund requests directly in your {platformName || "platform"} dispute resolution center.
                </div>
              </div>
              {platformUrl && (
                <a
                  href={platformUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{
                    fontSize: 11.5,
                    fontWeight: 700,
                    color: "#ea580c",
                    background: "#ffffff",
                    border: "1px solid #fdba74",
                    borderRadius: 6,
                    padding: "5px 10px",
                    textDecoration: "none",
                    whiteSpace: "nowrap",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 4,
                    flexShrink: 0,
                  }}
                >
                  <span>Open on {platformName || "Platform"}</span>
                  <span>↗</span>
                </a>
              )}
            </div>
          ) : supplierEmail ? (
            <div
              style={{
                background: "#f0f9ff",
                border: "1px solid #bae6fd",
                borderRadius: 8,
                padding: "8px 12px",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                fontSize: 11.5,
              }}
            >
              <span style={{ color: "#0369a1", fontWeight: 600 }}>
                🏢 Supplier: <strong>{supplierName || "Direct Supplier"}</strong> ({supplierEmail})
              </span>
              <span style={{ color: "#0284c7", fontSize: 11, fontWeight: 500 }}>
                Direct email claim supported
              </span>
            </div>
          ) : null}

          {/* Email / Quota Status Banner */}
          {emailStatusMsg && (
            <div
              style={{
                padding: "8px 12px",
                borderRadius: 6,
                fontSize: 12.5,
                fontWeight: 600,
                background: emailStatusMsg.type === "success" ? "#dcfce7" : "#fee2e2",
                color: emailStatusMsg.type === "success" ? "#166534" : "#991b1b",
                border: `1px solid ${emailStatusMsg.type === "success" ? "#86efac" : "#fca5a5"}`,
              }}
            >
              {emailStatusMsg.type === "success" ? "✓ " : "⚠️ "}
              {emailStatusMsg.text}
            </div>
          )}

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
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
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

          {/* Rejection Note + AI Draft Button + Percentage Meter */}
          <div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
              <label style={{ fontSize: 12, fontWeight: 700, color: "#334155" }}>
                Inspection Note (Vendor / Carrier Claim Details)
              </label>
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                {/* Daily Percentage Usage Indicator */}
                {dailyUsage && (
                  <div
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 4,
                      fontSize: 10.5,
                      fontWeight: 700,
                      padding: "2px 7px",
                      borderRadius: 12,
                      background:
                        dailyUsage.percentUsed >= 100
                          ? "#fee2e2"
                          : dailyUsage.percentUsed >= 70
                          ? "#fef3c7"
                          : "#dcfce7",
                      color:
                        dailyUsage.percentUsed >= 100
                          ? "#991b1b"
                          : dailyUsage.percentUsed >= 70
                          ? "#92400e"
                          : "#166534",
                      border: `1px solid ${
                        dailyUsage.percentUsed >= 100
                          ? "#fca5a5"
                          : dailyUsage.percentUsed >= 70
                          ? "#fde68a"
                          : "#bbf7d0"
                      }`,
                      cursor: "help",
                    }}
                    title={`${dailyUsage.tokensUsed.toLocaleString()} / ${dailyUsage.dailyLimit.toLocaleString()} daily tokens used (${dailyUsage.percentRemaining}% remaining) · Resets at ${dailyUsage.resetsAtUtc}`}
                  >
                    <span
                      style={{
                        width: 6,
                        height: 6,
                        borderRadius: "50%",
                        background:
                          dailyUsage.percentUsed >= 100
                            ? "#ef4444"
                            : dailyUsage.percentUsed >= 70
                            ? "#f59e0b"
                            : "#22c55e",
                      }}
                    />
                    <span>
                      {dailyUsage.percentUsed >= 100
                        ? "100% Used"
                        : `${dailyUsage.percentUsed}% Used`}
                    </span>
                  </div>
                )}

                {/* AI Draft Button */}
                <button
                  type="button"
                  disabled={isGeneratingAI || isDailyLimitReached}
                  onClick={handleGenerateAINote}
                  style={{
                    background: isDailyLimitReached
                      ? "#f1f5f9"
                      : "linear-gradient(135deg, #eff6ff 0%, #ede9fe 100%)",
                    border: `1px solid ${isDailyLimitReached ? "#cbd5e1" : "#c7d2fe"}`,
                    borderRadius: 6,
                    padding: "3px 8px",
                    fontSize: 11.5,
                    fontWeight: 600,
                    color: isDailyLimitReached ? "#94a3b8" : "#4338ca",
                    cursor: isDailyLimitReached
                      ? "not-allowed"
                      : isGeneratingAI
                      ? "wait"
                      : "pointer",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 4,
                  }}
                  title={
                    isDailyLimitReached
                      ? "Daily AI quota is 100% used. Resets at 00:00 UTC."
                      : "Generate a professional supplier claim note using AI"
                  }
                >
                  <span>{isGeneratingAI ? "✨ Generating Draft…" : "✨ AI Draft Claim Note"}</span>
                </button>
                <span style={{ fontSize: 11, color: "#94a3b8" }}>{note.length}/2000</span>
              </div>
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
            gap: 10,
            flexWrap: "wrap",
          }}
        >
          {totalIssues > 0 ? (
            <button
              type="button"
              disabled={isSendingClaim}
              onClick={handleClearAll}
              style={{
                background: "transparent",
                border: "none",
                fontSize: 12.5,
                fontWeight: 600,
                color: "#ef4444",
                cursor: isSendingClaim ? "not-allowed" : "pointer",
                padding: 0,
              }}
            >
              Clear Issues
            </button>
          ) : (
            <span style={{ fontSize: 12, color: "#64748b" }}>All units marked good</span>
          )}

          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <button
              type="button"
              disabled={isSendingClaim}
              onClick={onClose}
              style={{
                padding: "8px 14px",
                borderRadius: 6,
                border: "1px solid #cbd5e1",
                background: "#ffffff",
                color: "#475569",
                fontSize: 13,
                fontWeight: 600,
                cursor: isSendingClaim ? "not-allowed" : "pointer",
              }}
            >
              Cancel
            </button>

            {/* Direct Supplier Email Claim Button */}
            {!isPlatformOrder && supplierEmail && purchaseOrderId && totalIssues > 0 && (
              <button
                type="button"
                disabled={isOverLimit || isSendingClaim}
                onClick={handleSaveAndSendToSupplier}
                style={{
                  padding: "8px 14px",
                  borderRadius: 6,
                  border: "1px solid #bae6fd",
                  background: isOverLimit || isSendingClaim ? "#94a3b8" : "#0284c7",
                  color: "#ffffff",
                  fontSize: 13,
                  fontWeight: 700,
                  cursor: isOverLimit || isSendingClaim ? "not-allowed" : "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 5,
                  boxShadow: "0 1px 2px rgba(0,0,0,0.05)",
                }}
                title={`Save discrepancy and email claim report to ${supplierEmail}`}
              >
                <span>{isSendingClaim ? "Sending Email…" : "Apply & Send to Supplier ✉️"}</span>
              </button>
            )}

            {/* Standard Apply & Update Button */}
            <button
              type="button"
              disabled={isOverLimit || isSendingClaim}
              onClick={handleSaveOnly}
              style={{
                padding: "8px 16px",
                borderRadius: 6,
                border: "none",
                background: isOverLimit || isSendingClaim ? "#94a3b8" : "#4f46e5",
                color: "#ffffff",
                fontSize: 13,
                fontWeight: 700,
                cursor: isOverLimit || isSendingClaim ? "not-allowed" : "pointer",
                boxShadow: "0 1px 2px rgba(0,0,0,0.05)",
              }}
            >
              Apply & Update
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
