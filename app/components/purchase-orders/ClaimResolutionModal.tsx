import React, { useState, useEffect } from "react";
import { useFetcher } from "react-router";

export type ClaimResolutionStatus =
  | "pending"
  | "replacement_expected"
  | "refund_settled"
  | "loss_absorbed";

export interface ClaimResolutionData {
  status: ClaimResolutionStatus;
  resolutionNote?: string;
  updatedAt?: string;
  updatedBy?: string;
  replacement?: {
    expectedUnits: number;
    receivedUnits?: number;
    carrier?: string;
    trackingNumber?: string;
    expectedArrivalAt?: string;
    status?: "expected" | "fully_received";
  };
  refund?: {
    type: "credit_note" | "cash_refund";
    amount: number;
    referenceNumber?: string;
    settledAt?: string;
  };
}

export interface ClaimResolutionModalProps {
  isOpen: boolean;
  onClose: () => void;
  poNumber: number | string;
  totalRejectedUnits: number;
  estimatedLossAmount: number;
  currency?: string | null;
  existingResolution?: ClaimResolutionData | null;
  onSuccess?: () => void;
}

function formatMoney(amount: number, curr = "USD"): string {
  const sym = curr === "EUR" ? "€" : curr === "GBP" ? "£" : curr === "JPY" || curr === "CNY" ? "¥" : curr === "BDT" ? "৳" : curr === "INR" ? "₹" : "$";
  return `${sym}${amount.toFixed(2)}`;
}

export function ClaimResolutionModal({
  isOpen,
  onClose,
  poNumber,
  totalRejectedUnits,
  estimatedLossAmount,
  currency = "USD",
  existingResolution,
  onSuccess,
}: ClaimResolutionModalProps) {
  const [selectedStatus, setSelectedStatus] = useState<ClaimResolutionStatus>(
    existingResolution?.status || "pending"
  );
  const [resolutionNote, setResolutionNote] = useState(existingResolution?.resolutionNote || "");

  // Replacement Fields
  const [expectedUnits, setExpectedUnits] = useState(
    existingResolution?.replacement?.expectedUnits ?? totalRejectedUnits
  );
  const [carrier, setCarrier] = useState(existingResolution?.replacement?.carrier || "");
  const [trackingNumber, setTrackingNumber] = useState(existingResolution?.replacement?.trackingNumber || "");
  const [expectedArrivalAt, setExpectedArrivalAt] = useState(
    existingResolution?.replacement?.expectedArrivalAt?.slice(0, 10) || ""
  );

  // Refund Fields
  const [refundType, setRefundType] = useState<"credit_note" | "cash_refund">(
    existingResolution?.refund?.type || "credit_note"
  );
  const [refundAmount, setRefundAmount] = useState(
    existingResolution?.refund?.amount ?? estimatedLossAmount
  );
  const [referenceNumber, setReferenceNumber] = useState(
    existingResolution?.refund?.referenceNumber || ""
  );

  const fetcher = useFetcher<{
    success: boolean;
    error?: string;
    message?: string;
  }>();

  useEffect(() => {
    if (fetcher.data?.success) {
      if (onSuccess) onSuccess();
      onClose();
    }
  }, [fetcher.data, onSuccess, onClose]);

  if (!isOpen) return null;

  const isSubmitting = fetcher.state === "submitting";

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    fetcher.submit(
      {
        intent: "update_claim_resolution",
        resolutionStatus: selectedStatus,
        resolutionNote,
        expectedUnits: String(expectedUnits),
        carrier,
        trackingNumber,
        expectedArrivalAt,
        refundType,
        refundAmount: String(refundAmount),
        referenceNumber,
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
          maxWidth: 620,
          maxHeight: "92vh",
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
          border: "1px solid #e2e8f0",
        }}
      >
        {/* Modal Header */}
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
            <span style={{ fontSize: 20 }}>⚖️</span>
            <div>
              <h2 style={{ fontSize: 15, fontWeight: 700, color: "#0f172a", margin: 0 }}>
                Discrepancy Claim Resolution
              </h2>
              <span style={{ fontSize: 12, color: "#64748b" }}>
                PO #{poNumber} • {totalRejectedUnits} Rejected/Damaged Units ({formatMoney(estimatedLossAmount, currency ?? "USD")})
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            style={{
              background: "transparent",
              border: "none",
              fontSize: 18,
              color: "#64748b",
              cursor: isSubmitting ? "not-allowed" : "pointer",
              padding: 4,
            }}
          >
            ✕
          </button>
        </div>

        {/* Modal Body */}
        <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", flex: 1, overflowY: "auto" }}>
          <div style={{ padding: "20px", display: "flex", flexDirection: "column", gap: 18, flex: 1 }}>
            {fetcher.data?.error && (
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
                ⚠️ {fetcher.data.error}
              </div>
            )}

            {/* Explanatory Banner */}
            <div
              style={{
                background: "#f0fdf4",
                border: "1px solid #bbf7d0",
                borderRadius: 8,
                padding: "10px 14px",
                fontSize: 12,
                color: "#166534",
                lineHeight: 1.4,
              }}
            >
              <strong>Supplier Claim Settlement Tracking:</strong> Record whether the vendor is shipping replacement units, issuing a credit note/refund, or if the loss is absorbed. When replacement shipment is selected, the {totalRejectedUnits} units automatically reopen for warehouse receiving.
            </div>

            {/* Resolution Mode Selection */}
            <div>
              <label style={{ fontSize: 12, fontWeight: 700, color: "#334155", display: "block", marginBottom: 8 }}>
                Select Claim Resolution Status
              </label>

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                {/* Option 1: Replacement Expected */}
                <div
                  onClick={() => setSelectedStatus("replacement_expected")}
                  style={{
                    border: selectedStatus === "replacement_expected" ? "2px solid #2563eb" : "1px solid #cbd5e1",
                    background: selectedStatus === "replacement_expected" ? "#eff6ff" : "#fff",
                    borderRadius: 8,
                    padding: "12px",
                    cursor: "pointer",
                    display: "flex",
                    alignItems: "flex-start",
                    gap: 10,
                  }}
                >
                  <input
                    type="radio"
                    name="claimStatusRadio"
                    checked={selectedStatus === "replacement_expected"}
                    onChange={() => setSelectedStatus("replacement_expected")}
                    style={{ marginTop: 2 }}
                  />
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 700, color: "#1e3a8a" }}>
                      🚚 Replacement Expected
                    </div>
                    <div style={{ fontSize: 11, color: "#475569", marginTop: 2 }}>
                      Supplier is shipping {totalRejectedUnits} replacement units to fulfill the order.
                    </div>
                  </div>
                </div>

                {/* Option 2: Refund / Credit Note Settled */}
                <div
                  onClick={() => setSelectedStatus("refund_settled")}
                  style={{
                    border: selectedStatus === "refund_settled" ? "2px solid #16a34a" : "1px solid #cbd5e1",
                    background: selectedStatus === "refund_settled" ? "#f0fdf4" : "#fff",
                    borderRadius: 8,
                    padding: "12px",
                    cursor: "pointer",
                    display: "flex",
                    alignItems: "flex-start",
                    gap: 10,
                  }}
                >
                  <input
                    type="radio"
                    name="claimStatusRadio"
                    checked={selectedStatus === "refund_settled"}
                    onChange={() => setSelectedStatus("refund_settled")}
                    style={{ marginTop: 2 }}
                  />
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 700, color: "#166534" }}>
                      💵 Refund / Credit Settled
                    </div>
                    <div style={{ fontSize: 11, color: "#475569", marginTop: 2 }}>
                      Supplier issued a credit note or refunded the cost of damaged items.
                    </div>
                  </div>
                </div>

                {/* Option 3: Loss Absorbed / Written Off */}
                <div
                  onClick={() => setSelectedStatus("loss_absorbed")}
                  style={{
                    border: selectedStatus === "loss_absorbed" ? "2px solid #64748b" : "1px solid #cbd5e1",
                    background: selectedStatus === "loss_absorbed" ? "#f8fafc" : "#fff",
                    borderRadius: 8,
                    padding: "12px",
                    cursor: "pointer",
                    display: "flex",
                    alignItems: "flex-start",
                    gap: 10,
                  }}
                >
                  <input
                    type="radio"
                    name="claimStatusRadio"
                    checked={selectedStatus === "loss_absorbed"}
                    onChange={() => setSelectedStatus("loss_absorbed")}
                    style={{ marginTop: 2 }}
                  />
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 700, color: "#334155" }}>
                      📁 Loss Absorbed (Write-Off)
                    </div>
                    <div style={{ fontSize: 11, color: "#64748b", marginTop: 2 }}>
                      Merchant absorbs the loss or closed the claim without compensation.
                    </div>
                  </div>
                </div>

                {/* Option 4: Pending Supplier Response */}
                <div
                  onClick={() => setSelectedStatus("pending")}
                  style={{
                    border: selectedStatus === "pending" ? "2px solid #d97706" : "1px solid #cbd5e1",
                    background: selectedStatus === "pending" ? "#fffbeb" : "#fff",
                    borderRadius: 8,
                    padding: "12px",
                    cursor: "pointer",
                    display: "flex",
                    alignItems: "flex-start",
                    gap: 10,
                  }}
                >
                  <input
                    type="radio"
                    name="claimStatusRadio"
                    checked={selectedStatus === "pending"}
                    onChange={() => setSelectedStatus("pending")}
                    style={{ marginTop: 2 }}
                  />
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 700, color: "#92400e" }}>
                      ⏳ Pending Supplier Response
                    </div>
                    <div style={{ fontSize: 11, color: "#78350f", marginTop: 2 }}>
                      Claim submitted to vendor; awaiting reply or resolution decision.
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Dynamic Details Area */}
            {selectedStatus === "replacement_expected" && (
              <div
                style={{
                  background: "#eff6ff",
                  border: "1px solid #bfdbfe",
                  borderRadius: 8,
                  padding: "14px",
                  display: "flex",
                  flexDirection: "column",
                  gap: 12,
                }}
              >
                <div style={{ fontSize: 12, fontWeight: 700, color: "#1e3a8a" }}>
                  🚚 Replacement Shipment Details
                </div>

                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                  <div>
                    <label style={{ fontSize: 11.5, fontWeight: 600, color: "#334155", display: "block", marginBottom: 4 }}>
                      Expected Replacement Units *
                    </label>
                    <input
                      type="number"
                      min="1"
                      value={expectedUnits}
                      onChange={(e) => setExpectedUnits(Math.max(1, parseInt(e.target.value) || 0))}
                      onFocus={(e) => e.target.select()}
                      style={{
                        width: "100%",
                        padding: "7px 10px",
                        border: "1px solid #cbd5e1",
                        borderRadius: 6,
                        fontSize: 13,
                        boxSizing: "border-box",
                      }}
                      required
                    />
                  </div>

                  <div>
                    <label style={{ fontSize: 11.5, fontWeight: 600, color: "#334155", display: "block", marginBottom: 4 }}>
                      Carrier / Courier (Optional)
                    </label>
                    <input
                      type="text"
                      value={carrier}
                      onChange={(e) => setCarrier(e.target.value)}
                      placeholder="e.g. FedEx, UPS, DHL"
                      style={{
                        width: "100%",
                        padding: "7px 10px",
                        border: "1px solid #cbd5e1",
                        borderRadius: 6,
                        fontSize: 13,
                        boxSizing: "border-box",
                      }}
                    />
                  </div>

                  <div>
                    <label style={{ fontSize: 11.5, fontWeight: 600, color: "#334155", display: "block", marginBottom: 4 }}>
                      Tracking Number (Optional)
                    </label>
                    <input
                      type="text"
                      value={trackingNumber}
                      onChange={(e) => setTrackingNumber(e.target.value)}
                      placeholder="e.g. 78129381923"
                      style={{
                        width: "100%",
                        padding: "7px 10px",
                        border: "1px solid #cbd5e1",
                        borderRadius: 6,
                        fontSize: 13,
                        boxSizing: "border-box",
                      }}
                    />
                  </div>

                  <div>
                    <label style={{ fontSize: 11.5, fontWeight: 600, color: "#334155", display: "block", marginBottom: 4 }}>
                      Estimated Delivery Date (Optional)
                    </label>
                    <input
                      type="date"
                      value={expectedArrivalAt}
                      onChange={(e) => setExpectedArrivalAt(e.target.value)}
                      style={{
                        width: "100%",
                        padding: "7px 10px",
                        border: "1px solid #cbd5e1",
                        borderRadius: 6,
                        fontSize: 13,
                        boxSizing: "border-box",
                      }}
                    />
                  </div>
                </div>
              </div>
            )}

            {selectedStatus === "refund_settled" && (
              <div
                style={{
                  background: "#f0fdf4",
                  border: "1px solid #bbf7d0",
                  borderRadius: 8,
                  padding: "14px",
                  display: "flex",
                  flexDirection: "column",
                  gap: 12,
                }}
              >
                <div style={{ fontSize: 12, fontWeight: 700, color: "#166534" }}>
                  💵 Credit Note & Refund Settlement
                </div>

                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                  <div>
                    <label style={{ fontSize: 11.5, fontWeight: 600, color: "#334155", display: "block", marginBottom: 4 }}>
                      Settlement Type
                    </label>
                    <select
                      value={refundType}
                      onChange={(e) => setRefundType(e.target.value as any)}
                      style={{
                        width: "100%",
                        padding: "7px 10px",
                        border: "1px solid #cbd5e1",
                        borderRadius: 6,
                        fontSize: 13,
                        background: "#fff",
                        boxSizing: "border-box",
                      }}
                    >
                      <option value="credit_note">Credit Note (Invoice Deduction)</option>
                      <option value="cash_refund">Cash / Bank Account Refund</option>
                    </select>
                  </div>

                  <div>
                    <label style={{ fontSize: 11.5, fontWeight: 600, color: "#334155", display: "block", marginBottom: 4 }}>
                      Settlement Amount ({currency ?? "USD"}) *
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={refundAmount}
                      onChange={(e) => setRefundAmount(parseFloat(e.target.value) || 0)}
                      onFocus={(e) => e.target.select()}
                      style={{
                        width: "100%",
                        padding: "7px 10px",
                        border: "1px solid #cbd5e1",
                        borderRadius: 6,
                        fontSize: 13,
                        boxSizing: "border-box",
                      }}
                      required
                    />
                  </div>

                  <div style={{ gridColumn: "span 2" }}>
                    <label style={{ fontSize: 11.5, fontWeight: 600, color: "#334155", display: "block", marginBottom: 4 }}>
                      Reference / Credit Note # (Optional)
                    </label>
                    <input
                      type="text"
                      value={referenceNumber}
                      onChange={(e) => setReferenceNumber(e.target.value)}
                      placeholder="e.g. CN-89421 or Bank Txn ID"
                      style={{
                        width: "100%",
                        padding: "7px 10px",
                        border: "1px solid #cbd5e1",
                        borderRadius: 6,
                        fontSize: 13,
                        boxSizing: "border-box",
                      }}
                    />
                  </div>
                </div>
              </div>
            )}

            {/* General Note */}
            <div>
              <label style={{ fontSize: 11.5, fontWeight: 600, color: "#334155", display: "block", marginBottom: 4 }}>
                Resolution Notes / Communication Log (Optional)
              </label>
              <textarea
                value={resolutionNote}
                onChange={(e) => setResolutionNote(e.target.value)}
                placeholder="e.g. Vendor agreed to replace via expedited shipping; or Credit note applied to upcoming invoice."
                rows={2}
                style={{
                  width: "100%",
                  padding: "8px 10px",
                  border: "1px solid #cbd5e1",
                  borderRadius: 6,
                  fontSize: 12.5,
                  boxSizing: "border-box",
                  fontFamily: "inherit",
                }}
              />
            </div>
          </div>

          {/* Modal Footer */}
          <div
            style={{
              padding: "14px 20px",
              borderTop: "1px solid #e2e8f0",
              display: "flex",
              justifyContent: "flex-end",
              gap: 10,
              background: "#f8fafc",
            }}
          >
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              style={{
                padding: "8px 14px",
                border: "1px solid #cbd5e1",
                borderRadius: 6,
                background: "#fff",
                color: "#475569",
                fontSize: 12.5,
                fontWeight: 600,
                cursor: isSubmitting ? "not-allowed" : "pointer",
              }}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              style={{
                padding: "8px 16px",
                border: "none",
                borderRadius: 6,
                background: "#2563eb",
                color: "#fff",
                fontSize: 12.5,
                fontWeight: 600,
                cursor: isSubmitting ? "not-allowed" : "pointer",
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                boxShadow: "0 1px 2px rgba(37, 99, 235, 0.2)",
              }}
            >
              {isSubmitting ? (
                <>
                  <span>Saving...</span>
                </>
              ) : (
                <>
                  <span>✓ Save Resolution</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
