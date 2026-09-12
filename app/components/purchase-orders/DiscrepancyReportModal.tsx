import React, { useState } from "react";
import { useFetcher } from "react-router";
import type { PurchaseOrderDetailData } from "./PurchaseOrderDetail";

export interface DiscrepancyReportModalProps {
  isOpen: boolean;
  onClose: () => void;
  po: PurchaseOrderDetailData;
}

function formatMoney(n: number, curr = "USD"): string {
  const sym =
    curr === "EUR"
      ? "€"
      : curr === "GBP"
      ? "£"
      : curr === "JPY" || curr === "CNY"
      ? "¥"
      : curr === "BDT"
      ? "৳"
      : curr === "INR"
      ? "₹"
      : "$";
  return `${sym}${n.toFixed(2)}`;
}

export function DiscrepancyReportModal({ isOpen, onClose, po }: DiscrepancyReportModalProps) {
  const actionFetcher = useFetcher<{ success?: boolean; error?: string; intent?: string; message?: string }>();
  const [copied, setCopied] = useState(false);
  const [customNote, setCustomNote] = useState("");
  const [showNoteInput, setShowNoteInput] = useState(false);

  if (!isOpen) return null;

  const isPlatformOrder = po.orderType === "platform" || Boolean(po.platformName);
  const supplierName = po.supplier?.name || po.platformName || "Supplier";
  const supplierEmail = po.supplier?.email;
  const hasSupplierEmail = Boolean(supplierEmail && !isPlatformOrder);
  const currency = po.currency || "USD";

  const discrepantLines = po.lineItems.filter(
    (li) =>
      (li.quantityRejected ?? 0) > 0 ||
      (li.quantityDamaged ?? 0) > 0 ||
      (li.quantityDefective ?? 0) > 0 ||
      (li.quantityWrongItem ?? 0) > 0 ||
      (li.quantityMissing ?? 0) > 0
  );

  const totalRejectedUnits = discrepantLines.reduce((acc, li) => acc + (li.quantityRejected ?? 0), 0);
  const totalDamaged = discrepantLines.reduce((acc, li) => acc + (li.quantityDamaged ?? 0), 0);
  const totalDefective = discrepantLines.reduce((acc, li) => acc + (li.quantityDefective ?? 0), 0);
  const totalWrongItem = discrepantLines.reduce((acc, li) => acc + (li.quantityWrongItem ?? 0), 0);
  const totalMissing = discrepantLines.reduce((acc, li) => acc + (li.quantityMissing ?? 0), 0);
  const totalLoss = discrepantLines.reduce(
    (acc, li) => acc + (li.quantityRejected ?? 0) * (li.unitCost ?? 0),
    0
  );

  const claimStatus = po.claimResolution?.status || "pending";
  const isSending =
    actionFetcher.state !== "idle" &&
    actionFetcher.formData?.get("intent") === "send_full_discrepancy_report";

  const isSentSuccess =
    actionFetcher.data?.success && actionFetcher.data?.intent === "send_full_discrepancy_report";

  function handleCopy() {
    const linesText = discrepantLines
      .map((li) => {
        const parts = [];
        if ((li.quantityDamaged ?? 0) > 0) parts.push(`${li.quantityDamaged} Damaged`);
        if ((li.quantityDefective ?? 0) > 0) parts.push(`${li.quantityDefective} Defective`);
        if ((li.quantityWrongItem ?? 0) > 0) parts.push(`${li.quantityWrongItem} Wrong Item`);
        if ((li.quantityMissing ?? 0) > 0) parts.push(`${li.quantityMissing} Missing`);

        return `• ${li.productTitle ?? "Product"}${li.variantTitle && li.variantTitle !== "Default Title" ? ` (${li.variantTitle})` : ""}
  SKU: ${li.sku || "N/A"} | Ordered: ${li.quantityOrdered} | Accepted: ${li.quantityReceived} | Rejected: ${li.quantityRejected ?? 0}${li.supplierUrl ? `\n  Sourcing URL: ${li.supplierUrl}` : ""}
  Discrepancy Details: ${parts.join(", ") || "General Rejection"}${li.rejectionNote ? `\n  Note: ${li.rejectionNote}` : ""}`;
      })
      .join("\n\n");

    let resolutionText = "Status: Pending Supplier Response";
    if (claimStatus === "replacement_expected") {
      resolutionText = `Status: Replacement Expected (${po.claimResolution?.replacement?.expectedUnits ?? totalRejectedUnits} units)${po.claimResolution?.replacement?.carrier ? ` via ${po.claimResolution.replacement.carrier}` : ""}${po.claimResolution?.replacement?.trackingNumber ? ` (Trk: ${po.claimResolution.replacement.trackingNumber})` : ""}`;
    } else if (claimStatus === "refund_settled") {
      resolutionText = `Status: Refund Settled (${po.claimResolution?.refund?.type === "cash_refund" ? "Cash Refund" : "Credit Note"} - ${formatMoney(po.claimResolution?.refund?.amount ?? totalLoss, currency)})`;
    } else if (claimStatus === "loss_absorbed") {
      resolutionText = "Status: Loss Absorbed / Written Off";
    }

    const fullReport = `DISCREPANCY & INSPECTION CLAIM REPORT
==================================================
Purchase Order: #${po.poNumber}
Inspection Date: ${new Date().toLocaleDateString()}
Vendor / Supplier: ${supplierName}
${supplierEmail ? `Supplier Email: ${supplierEmail}\n` : ""}Order Type: ${isPlatformOrder ? `Platform Order (${po.platformName || "Platform"})` : "Direct Supplier Order"}

SUMMARY OF DISCREPANCIES:
--------------------------------------------------
• Total Units Rejected: ${totalRejectedUnits} units
• Damaged in Transit: ${totalDamaged} units
• Defective / QC Failed: ${totalDefective} units
• Wrong Item Shipped: ${totalWrongItem} units
• Missing / Short-Shipped: ${totalMissing} units
• Total Discrepancy Financial Impact: ${formatMoney(totalLoss, currency)}

ITEMIZED BREAKDOWN:
--------------------------------------------------
${linesText}

CURRENT RESOLUTION STATUS:
--------------------------------------------------
${resolutionText}
${po.claimResolution?.resolutionNote ? `Resolution Note: ${po.claimResolution.resolutionNote}\n` : ""}
ACTION REQUESTED:
--------------------------------------------------
Please review these shipment discrepancies and confirm your proposed resolution (replacement shipment of good units, credit memo against our account, or cash refund).

${po.buyer?.email ? `Store Contact: ${po.buyer.name || "Store"} (${po.buyer.email})\n` : po.buyer?.name ? `Store Contact: ${po.buyer.name}\n` : ""}==================================================`;

    navigator.clipboard.writeText(fullReport);
    setCopied(true);
    setTimeout(() => setCopied(false), 3000);
  }

  function handleSendEmail() {
    if (!hasSupplierEmail) return;
    actionFetcher.submit(
      {
        intent: "send_full_discrepancy_report",
        customNote,
      },
      { method: "post" }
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
        padding: 16,
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        style={{
          background: "#ffffff",
          borderRadius: 12,
          boxShadow: "0 25px 50px -12px rgba(0, 0, 0, 0.25)",
          width: "100%",
          maxWidth: 820,
          maxHeight: "90vh",
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
          border: "1px solid #e2e8f0",
        }}
      >
        {/* Modal Header */}
        <div
          style={{
            padding: "16px 24px",
            borderBottom: "1px solid #e2e8f0",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            background: "#fafafa",
          }}
        >
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span style={{ fontSize: 20 }}>📄</span>
              <h2 style={{ margin: 0, fontSize: 17, fontWeight: 700, color: "#0f172a" }}>
                Discrepancy & Inspection Claim Report
              </h2>
            </div>
            <p style={{ margin: "3px 0 0 28px", fontSize: 12.5, color: "#64748b" }}>
              PO #{po.poNumber} · Supplier: <strong>{supplierName}</strong>
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            style={{
              background: "none",
              border: "none",
              fontSize: 20,
              lineHeight: 1,
              color: "#94a3b8",
              cursor: "pointer",
              padding: 6,
              borderRadius: 6,
            }}
          >
            ✕
          </button>
        </div>

        {/* Modal Body */}
        <div style={{ padding: 24, overflowY: "auto", flex: 1 }}>
          {/* Recipient / Channel Alert */}
          {isPlatformOrder ? (
            <div
              style={{
                background: "#f5f3ff",
                border: "1px solid #ddd6fe",
                borderRadius: 8,
                padding: "12px 16px",
                marginBottom: 20,
                display: "flex",
                alignItems: "flex-start",
                gap: 12,
              }}
            >
              <span style={{ fontSize: 20 }}>🌐</span>
              <div style={{ fontSize: 13, color: "#5b21b6" }}>
                <strong style={{ display: "block", marginBottom: 2 }}>
                  Platform Purchase Order ({po.platformName || "Online Platform"})
                </strong>
                Direct supplier email is not applicable for platform orders. Please copy the formatted claim report below and submit it directly through the merchant dispute / return portal on {po.platformName || "the platform"}.
              </div>
            </div>
          ) : hasSupplierEmail ? (
            <div
              style={{
                background: "#eff6ff",
                border: "1px solid #bfdbfe",
                borderRadius: 8,
                padding: "12px 16px",
                marginBottom: 20,
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 12,
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <span style={{ fontSize: 20 }}>✉️</span>
                <div style={{ fontSize: 13, color: "#1e3a8a" }}>
                  <span style={{ fontWeight: 600 }}>Supplier Email:</span>{" "}
                  <strong style={{ color: "#1d4ed8" }}>{supplierEmail}</strong> ({supplierName})
                  <div style={{ fontSize: 11.5, color: "#64748b", marginTop: 2 }}>
                    You can send this discrepancy report directly to the supplier's inbox with one click.
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setShowNoteInput(!showNoteInput)}
                style={{
                  background: "#ffffff",
                  border: "1px solid #bfdbfe",
                  borderRadius: 6,
                  padding: "4px 10px",
                  fontSize: 12,
                  color: "#2563eb",
                  fontWeight: 600,
                  cursor: "pointer",
                }}
              >
                {showNoteInput ? "Hide Custom Note" : "＋ Add Note to Email"}
              </button>
            </div>
          ) : (
            <div
              style={{
                background: "#fffbeb",
                border: "1px solid #fde68a",
                borderRadius: 8,
                padding: "12px 16px",
                marginBottom: 20,
                display: "flex",
                alignItems: "center",
                gap: 12,
              }}
            >
              <span style={{ fontSize: 20 }}>⚠️</span>
              <div style={{ fontSize: 13, color: "#92400e" }}>
                <strong>No supplier email on file for {supplierName}.</strong>
                <div style={{ fontSize: 12, color: "#b45309", marginTop: 2 }}>
                  You can copy the claim report to send via WhatsApp, WeChat, or your external email client. To enable one-click sending inside Stockly, add an email address in the Supplier record.
                </div>
              </div>
            </div>
          )}

          {/* Optional Custom Note Input */}
          {showNoteInput && hasSupplierEmail && (
            <div
              style={{
                background: "#f8fafc",
                border: "1px solid #e2e8f0",
                borderRadius: 8,
                padding: 14,
                marginBottom: 20,
              }}
            >
              <label
                style={{
                  display: "block",
                  fontSize: 12.5,
                  fontWeight: 600,
                  color: "#334155",
                  marginBottom: 6,
                }}
              >
                Custom Message / Instructions to Supplier (Optional):
              </label>
              <textarea
                value={customNote}
                onChange={(e) => setCustomNote(e.target.value)}
                placeholder="e.g. Please find the photos of crushed boxes attached separately. Let us know when the replacement batch will ship."
                rows={2}
                style={{
                  width: "100%",
                  padding: "8px 10px",
                  borderRadius: 6,
                  border: "1px solid #cbd5e1",
                  fontSize: 13,
                  resize: "vertical",
                  boxSizing: "border-box",
                }}
              />
            </div>
          )}

          {/* Action Success / Error Banner */}
          {isSentSuccess && (
            <div
              style={{
                background: "#f0fdf4",
                border: "1px solid #bbf7d0",
                borderRadius: 8,
                padding: "12px 16px",
                marginBottom: 20,
                color: "#166534",
                fontSize: 13.5,
                fontWeight: 600,
                display: "flex",
                alignItems: "center",
                gap: 8,
              }}
            >
              <span>✅</span>
              <span>{actionFetcher.data?.message || `Discrepancy claim report sent successfully to ${supplierEmail}!`}</span>
            </div>
          )}

          {actionFetcher.data?.error && (
            <div
              style={{
                background: "#fef2f2",
                border: "1px solid #fecaca",
                borderRadius: 8,
                padding: "12px 16px",
                marginBottom: 20,
                color: "#991b1b",
                fontSize: 13,
                fontWeight: 600,
                display: "flex",
                alignItems: "center",
                gap: 8,
              }}
            >
              <span>❌</span>
              <span>{actionFetcher.data.error}</span>
            </div>
          )}

          {/* Report Preview Document Card */}
          <div
            style={{
              background: "#ffffff",
              border: "1px solid #cbd5e1",
              borderRadius: 8,
              boxShadow: "0 1px 3px rgba(0, 0, 0, 0.05)",
              padding: 24,
            }}
          >
            {/* Document Header */}
            <div
              style={{
                borderBottom: "2px solid #e2e8f0",
                paddingBottom: 16,
                marginBottom: 20,
                display: "flex",
                justifyContent: "space-between",
                alignItems: "flex-start",
              }}
            >
              <div>
                <h3 style={{ margin: 0, fontSize: 18, color: "#0f172a", fontWeight: 800 }}>
                  INSPECTION & DISCREPANCY CLAIM REPORT
                </h3>
                <div style={{ marginTop: 4, fontSize: 12.5, color: "#64748b" }}>
                  Purchase Order: <strong style={{ color: "#0f172a" }}>#{po.poNumber}</strong> · Inspection Date:{" "}
                  <strong>{new Date().toLocaleDateString()}</strong>
                </div>
              </div>

              <div style={{ textAlign: "right", fontSize: 12.5, color: "#64748b" }}>
                <div>Vendor: <strong style={{ color: "#0f172a" }}>{supplierName}</strong></div>
                {supplierEmail && <div>{supplierEmail}</div>}
              </div>
            </div>

            {/* KPI Summary Grid */}
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(130px, 1fr))",
                gap: 12,
                marginBottom: 20,
              }}
            >
              <div
                style={{
                  background: "#fef2f2",
                  border: "1px solid #fecaca",
                  borderRadius: 8,
                  padding: 12,
                  textAlign: "center",
                }}
              >
                <div style={{ fontSize: 11, color: "#991b1b", fontWeight: 700, textTransform: "uppercase" }}>
                  Total Rejected
                </div>
                <div style={{ fontSize: 22, fontWeight: 800, color: "#dc2626", marginTop: 2 }}>
                  {totalRejectedUnits}
                </div>
                <div style={{ fontSize: 11, color: "#b91c1c" }}>units</div>
              </div>

              <div
                style={{
                  background: "#fffbeb",
                  border: "1px solid #fde68a",
                  borderRadius: 8,
                  padding: 12,
                  textAlign: "center",
                }}
              >
                <div style={{ fontSize: 11, color: "#92400e", fontWeight: 700, textTransform: "uppercase" }}>
                  Damaged in Transit
                </div>
                <div style={{ fontSize: 22, fontWeight: 800, color: "#d97706", marginTop: 2 }}>
                  {totalDamaged}
                </div>
                <div style={{ fontSize: 11, color: "#b45309" }}>units</div>
              </div>

              <div
                style={{
                  background: "#fdf2f8",
                  border: "1px solid #fbcfe8",
                  borderRadius: 8,
                  padding: 12,
                  textAlign: "center",
                }}
              >
                <div style={{ fontSize: 11, color: "#9d174d", fontWeight: 700, textTransform: "uppercase" }}>
                  Defective (QC)
                </div>
                <div style={{ fontSize: 22, fontWeight: 800, color: "#db2777", marginTop: 2 }}>
                  {totalDefective}
                </div>
                <div style={{ fontSize: 11, color: "#be185d" }}>units</div>
              </div>

              <div
                style={{
                  background: "#f8fafc",
                  border: "1px solid #e2e8f0",
                  borderRadius: 8,
                  padding: 12,
                  textAlign: "center",
                }}
              >
                <div style={{ fontSize: 11, color: "#475569", fontWeight: 700, textTransform: "uppercase" }}>
                  Wrong / Missing
                </div>
                <div style={{ fontSize: 22, fontWeight: 800, color: "#334155", marginTop: 2 }}>
                  {totalWrongItem + totalMissing}
                </div>
                <div style={{ fontSize: 11, color: "#64748b" }}>units</div>
              </div>

              <div
                style={{
                  background: "#f8fafc",
                  border: "1px solid #cbd5e1",
                  borderRadius: 8,
                  padding: 12,
                  textAlign: "center",
                }}
              >
                <div style={{ fontSize: 11, color: "#334155", fontWeight: 700, textTransform: "uppercase" }}>
                  Financial Loss
                </div>
                <div style={{ fontSize: 22, fontWeight: 800, color: "#0f172a", marginTop: 2 }}>
                  {formatMoney(totalLoss, currency)}
                </div>
                <div style={{ fontSize: 11, color: "#64748b" }}>estimated</div>
              </div>
            </div>

            {/* Resolution Status Strip */}
            {claimStatus !== "pending" && (
              <div
                style={{
                  padding: "10px 14px",
                  borderRadius: 6,
                  marginBottom: 20,
                  fontSize: 12.5,
                  background:
                    claimStatus === "replacement_expected"
                      ? "#eff6ff"
                      : claimStatus === "refund_settled"
                      ? "#f0fdf4"
                      : "#f8fafc",
                  border:
                    claimStatus === "replacement_expected"
                      ? "1px solid #bfdbfe"
                      : claimStatus === "refund_settled"
                      ? "1px solid #bbf7d0"
                      : "1px solid #e2e8f0",
                  color:
                    claimStatus === "replacement_expected"
                      ? "#1e3a8a"
                      : claimStatus === "refund_settled"
                      ? "#166534"
                      : "#475569",
                }}
              >
                <strong>Resolution Agreement: </strong>
                {claimStatus === "replacement_expected" && (
                  <span>
                    Replacement delivery expected for{" "}
                    <strong>{po.claimResolution?.replacement?.expectedUnits ?? totalRejectedUnits} units</strong>
                    {po.claimResolution?.replacement?.carrier ? ` via ${po.claimResolution.replacement.carrier}` : ""}
                    {po.claimResolution?.replacement?.trackingNumber ? ` (Tracking: ${po.claimResolution.replacement.trackingNumber})` : ""}
                  </span>
                )}
                {claimStatus === "refund_settled" && (
                  <span>
                    Settled via{" "}
                    <strong>
                      {po.claimResolution?.refund?.type === "cash_refund" ? "Cash Refund" : "Credit Note"} (
                      {formatMoney(po.claimResolution?.refund?.amount ?? totalLoss, currency)})
                    </strong>
                    {po.claimResolution?.refund?.referenceNumber ? ` · Ref: ${po.claimResolution.refund.referenceNumber}` : ""}
                  </span>
                )}
                {claimStatus === "loss_absorbed" && <span>Loss Absorbed / Written Off</span>}
                {po.claimResolution?.resolutionNote && <div>Note: {po.claimResolution.resolutionNote}</div>}
              </div>
            )}

            {/* Discrepant Items Table */}
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
              <thead>
                <tr style={{ background: "#f8fafc", borderBottom: "2px solid #e2e8f0", textAlign: "left" }}>
                  <th style={{ padding: "10px 8px", color: "#475569", fontWeight: 700 }}>Item</th>
                  <th style={{ padding: "10px 8px", textAlign: "center", color: "#475569", fontWeight: 700 }}>
                    Ordered
                  </th>
                  <th style={{ padding: "10px 8px", textAlign: "center", color: "#475569", fontWeight: 700 }}>
                    Accepted
                  </th>
                  <th style={{ padding: "10px 8px", textAlign: "center", color: "#dc2626", fontWeight: 700 }}>
                    Rejected
                  </th>
                  <th style={{ padding: "10px 8px", color: "#475569", fontWeight: 700 }}>
                    Issue Breakdown & Notes
                  </th>
                  <th style={{ padding: "10px 8px", textAlign: "right", color: "#475569", fontWeight: 700 }}>
                    Est. Impact
                  </th>
                </tr>
              </thead>
              <tbody>
                {discrepantLines.map((li) => {
                  const issues = [];
                  if ((li.quantityDamaged ?? 0) > 0) issues.push(`📦 ${li.quantityDamaged} Damaged`);
                  if ((li.quantityDefective ?? 0) > 0) issues.push(`⚠️ ${li.quantityDefective} Defective`);
                  if ((li.quantityWrongItem ?? 0) > 0) issues.push(`🔀 ${li.quantityWrongItem} Wrong Item`);
                  if ((li.quantityMissing ?? 0) > 0) issues.push(`❓ ${li.quantityMissing} Missing`);

                  return (
                    <tr key={li.id} style={{ borderBottom: "1px solid #f1f5f9" }}>
                      <td style={{ padding: "10px 8px", verticalAlign: "top" }}>
                        <div style={{ fontWeight: 600, color: "#0f172a" }}>{li.productTitle ?? "Product"}</div>
                        {li.variantTitle && li.variantTitle !== "Default Title" && (
                          <div style={{ fontSize: 12, color: "#64748b" }}>{li.variantTitle}</div>
                        )}
                        {li.sku && <div style={{ fontSize: 11, color: "#94a3b8" }}>SKU: {li.sku}</div>}
                        {li.supplierUrl && (
                          <a
                            href={li.supplierUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              gap: 3,
                              fontSize: 11,
                              color: "#ea580c",
                              fontWeight: 600,
                              textDecoration: "none",
                              marginTop: 2,
                            }}
                          >
                            <span>🔗 Sourcing Link</span>
                            <span style={{ fontSize: 10 }}>↗</span>
                          </a>
                        )}
                      </td>
                      <td style={{ padding: "10px 8px", textAlign: "center", verticalAlign: "top", color: "#334155" }}>
                        {li.quantityOrdered}
                      </td>
                      <td
                        style={{
                          padding: "10px 8px",
                          textAlign: "center",
                          verticalAlign: "top",
                          color: "#16a34a",
                          fontWeight: 600,
                        }}
                      >
                        {li.quantityReceived}
                      </td>
                      <td
                        style={{
                          padding: "10px 8px",
                          textAlign: "center",
                          verticalAlign: "top",
                          color: "#dc2626",
                          fontWeight: 700,
                        }}
                      >
                        {li.quantityRejected ?? 0}
                      </td>
                      <td style={{ padding: "10px 8px", verticalAlign: "top" }}>
                        <div style={{ fontSize: 12, color: "#b45309", fontWeight: 600 }}>
                          {issues.join(" · ") || "Inspection Rejection"}
                        </div>
                        {li.rejectionNote && (
                          <div style={{ fontSize: 11.5, color: "#64748b", marginTop: 3, fontStyle: "italic" }}>
                            "{li.rejectionNote}"
                          </div>
                        )}
                      </td>
                      <td
                        style={{
                          padding: "10px 8px",
                          textAlign: "right",
                          verticalAlign: "top",
                          color: "#0f172a",
                          fontWeight: 600,
                        }}
                      >
                        {formatMoney((li.quantityRejected ?? 0) * (li.unitCost ?? 0), currency)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Modal Footer */}
        <div
          style={{
            padding: "16px 24px",
            borderTop: "1px solid #e2e8f0",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            background: "#fafafa",
          }}
        >
          <button
            type="button"
            onClick={onClose}
            style={{
              padding: "8px 16px",
              background: "#ffffff",
              border: "1px solid #cbd5e1",
              borderRadius: 6,
              color: "#475569",
              fontSize: 13,
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            Close
          </button>

          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            {/* Copy Button */}
            <button
              type="button"
              onClick={handleCopy}
              style={{
                padding: "8px 16px",
                background: copied ? "#f0fdf4" : "#ffffff",
                border: copied ? "1px solid #22c55e" : "1px solid #cbd5e1",
                borderRadius: 6,
                color: copied ? "#16a34a" : "#334155",
                fontSize: 13,
                fontWeight: 600,
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                transition: "all 0.15s ease",
              }}
            >
              <span>{copied ? "✓" : "📋"}</span>
              <span>{copied ? "Copied to Clipboard!" : "Copy Report"}</span>
            </button>

            {/* Send to Supplier Button (Only for direct supplier orders) */}
            {!isPlatformOrder && (
              <button
                type="button"
                disabled={!hasSupplierEmail || isSending}
                onClick={handleSendEmail}
                title={!hasSupplierEmail ? "Supplier has no email on file" : undefined}
                style={{
                  padding: "8px 16px",
                  background: !hasSupplierEmail ? "#e2e8f0" : isSending ? "#93c5fd" : "#2563eb",
                  border: "none",
                  borderRadius: 6,
                  color: !hasSupplierEmail ? "#94a3b8" : "#ffffff",
                  fontSize: 13,
                  fontWeight: 600,
                  cursor: !hasSupplierEmail || isSending ? "not-allowed" : "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6,
                  boxShadow: hasSupplierEmail && !isSending ? "0 1px 2px rgba(37, 99, 235, 0.25)" : "none",
                }}
              >
                <span>✉️</span>
                <span>
                  {isSending
                    ? "Sending Email…"
                    : supplierEmail
                    ? `Send to Supplier (${supplierEmail})`
                    : "Send to Supplier"}
                </span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
