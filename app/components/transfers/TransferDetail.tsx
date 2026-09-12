import { useState, useMemo, useEffect } from "react";
import { Link } from "react-router";
import type { TransferStatus } from "@prisma/client";
import { TransferStatusBadge } from "./TransferList";
import { ReceiveTransferModal } from "./ReceiveTransferModal";
import { TransferPackingSlipModal } from "./TransferPackingSlipModal";

export type TransferDetailData = {
  id: string;
  transferNumber: string;
  status: TransferStatus;
  transferType?: string;
  originLocationId: string;
  originLocationName: string;
  destinationLocationId: string;
  destinationLocationName: string;
  carrier: string | null;
  trackingNumber: string | null;
  trackingUrl: string | null;
  expectedArrivalAt: string | null;
  shippedAt: string | null;
  receivedAt: string | null;
  note: string | null;
  referenceNumber: string | null;
  tags: string[];
  createdAt: string;
  updatedAt: string;
  lineItems: Array<{
    id: string;
    productId: string;
    variantId: string;
    productTitle: string | null;
    variantTitle: string | null;
    sku: string | null;
    imageUrl: string | null;
    orderId?: string | null;
    orderName?: string | null;
    customerName?: string | null;
    quantityTransfer: number;
    quantityReceived: number;
    quantityDamaged?: number;
    quantityDefective?: number;
    quantityWrongItem?: number;
    quantityMissing?: number;
    quantityRejected?: number;
    rejectionNote?: string | null;
  }>;
};

function Thumbnail({ imageUrl, size = 36 }: { imageUrl?: string | null; size?: number }) {
  if (imageUrl) {
    return (
      <img
        src={imageUrl}
        alt=""
        width={size}
        height={size}
        style={{ width: size, height: size, aspectRatio: "1 / 1", objectFit: "cover", borderRadius: 6, flexShrink: 0, border: "1px solid #e5e7eb" }}
      />
    );
  }
  return (
    <div
      style={{
        width: size,
        height: size,
        borderRadius: 6,
        background: "#f1f5f9",
        border: "1px solid #e2e8f0",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        fontSize: size * 0.45,
        color: "#94a3b8",
        flexShrink: 0,
      }}
    >
      📦
    </div>
  );
}

export function TransferDetail({
  transfer,
  store,
  onRefresh,
}: {
  transfer: TransferDetailData;
  store?: {
    name?: string | null;
    email?: string | null;
    phone?: string | null;
  } | null;
  onRefresh: () => void;
}) {
  const [receiveModalOpen, setReceiveModalOpen] = useState(false);
  const [shipModalOpen, setShipModalOpen] = useState(false);
  const [packingSlipOpen, setPackingSlipOpen] = useState(false);
  const [shipCarrier, setShipCarrier] = useState(transfer.carrier || "");
  const [shipTrackingNumber, setShipTrackingNumber] = useState(transfer.trackingNumber || "");
  const [shipExpectedDate, setShipExpectedDate] = useState(transfer.expectedArrivalAt ? transfer.expectedArrivalAt.split("T")[0] : "");
  
  // Tracking edit states
  const [editTrackingOpen, setEditTrackingOpen] = useState(false);
  const [trackingCarrier, setTrackingCarrier] = useState(transfer.carrier || "");
  const [trackingNum, setTrackingNum] = useState(transfer.trackingNumber || "");
  const [trackingUrl, setTrackingUrl] = useState(transfer.trackingUrl || "");
  const [expectedDate, setExpectedDate] = useState(transfer.expectedArrivalAt ? transfer.expectedArrivalAt.split("T")[0] : "");

  useEffect(() => {
    setTrackingCarrier(transfer.carrier || "");
    setTrackingNum(transfer.trackingNumber || "");
    setTrackingUrl(transfer.trackingUrl || "");
    setExpectedDate(transfer.expectedArrivalAt ? transfer.expectedArrivalAt.split("T")[0] : "");
  }, [transfer.carrier, transfer.trackingNumber, transfer.trackingUrl, transfer.expectedArrivalAt]);

  const [groupView, setGroupView] = useState<"by_order" | "by_product">("by_order");
  const [copiedClaim, setCopiedClaim] = useState(false);
  const [copiedTracking, setCopiedTracking] = useState(false);

  const [loadingAction, setLoadingAction] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const totalTransfer = transfer.lineItems.reduce((s, i) => s + i.quantityTransfer, 0);
  const totalReceived = transfer.lineItems.reduce((s, i) => s + i.quantityReceived, 0);
  const totalRejected = transfer.lineItems.reduce(
    (s, i) =>
      s +
      (i.quantityRejected ??
        ((i.quantityDamaged ?? 0) +
          (i.quantityDefective ?? 0) +
          (i.quantityWrongItem ?? 0) +
          (i.quantityMissing ?? 0))),
    0,
  );
  const totalAccounted = totalReceived + totalRejected;
  const progressPct = totalTransfer > 0 ? Math.min(100, Math.round((totalAccounted / totalTransfer) * 100)) : 0;

  const isOrderBased = transfer.transferType === "order_based" || transfer.lineItems.some((li) => Boolean(li.orderName));

  // Group line items by customer order
  const ordersMap = useMemo(() => {
    const map = new Map<string, { orderName: string; customerName: string | null; items: typeof transfer.lineItems }>();
    for (const item of transfer.lineItems) {
      const oId = item.orderId || "manual";
      const oName = item.orderName || "Manual / Unlinked Items";
      const current = map.get(oId) || { orderName: oName, customerName: item.customerName ?? null, items: [] };
      current.items.push(item);
      map.set(oId, current);
    }
    return Array.from(map.entries()).map(([orderId, data]) => ({ orderId, ...data }));
  }, [transfer.lineItems]);

  const isTransferReceived =
    transfer.status?.toLowerCase() === "completed" ||
    transfer.status?.toLowerCase() === "received" ||
    transfer.status?.toLowerCase() === "cancelled" ||
    transfer.status?.toLowerCase() === "canceled";
  const canEditTracking = !isTransferReceived;

  const canShip = transfer.status?.toLowerCase() === "draft";
  const canReceive = transfer.status?.toLowerCase() === "in_transit" || transfer.status?.toLowerCase() === "partially_received";
  const canCancel = !isTransferReceived;

  async function handleShipSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoadingAction("ship");
    setErrorMsg(null);

    try {
      const res = await fetch(`/api/transfers/${encodeURIComponent(transfer.id)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "ship",
          carrier: shipCarrier.trim() || null,
          trackingNumber: shipTrackingNumber.trim() || null,
          expectedArrivalAt: shipExpectedDate ? new Date(shipExpectedDate).toISOString() : null,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Failed to mark as in transit");
      setShipModalOpen(false);
      onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to ship transfer");
    } finally {
      setLoadingAction(null);
    }
  }

  async function handleUpdateTracking(e: React.FormEvent) {
    e.preventDefault();
    if (!canEditTracking) return;
    setLoadingAction("update_tracking");
    setErrorMsg(null);

    try {
      const res = await fetch(`/api/transfers/${encodeURIComponent(transfer.id)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update_tracking",
          carrier: trackingCarrier.trim() || null,
          trackingNumber: trackingNum.trim() || null,
          trackingUrl: trackingUrl.trim() || null,
          expectedArrivalAt: expectedDate ? new Date(expectedDate).toISOString() : null,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Failed to update tracking");
      setEditTrackingOpen(false);
      onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to update tracking");
    } finally {
      setLoadingAction(null);
    }
  }

  async function handleCancel() {
    if (!confirm("Are you sure you want to cancel this transfer? Any dispatched stock will be restored to the origin warehouse.")) return;
    setLoadingAction("cancel");
    setErrorMsg(null);

    try {
      const res = await fetch(`/api/transfers/${encodeURIComponent(transfer.id)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "cancel" }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Failed to cancel transfer");
      onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to cancel transfer");
    } finally {
      setLoadingAction(null);
    }
  }

  return (
    <div style={{ maxWidth: 1100, margin: "0 auto", padding: "20px 24px" }}>
      {/* Back Link */}
      <div style={{ marginBottom: 16 }}>
        <Link
          to="/app/transfers"
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 4,
            fontSize: 13,
            fontWeight: 500,
            color: "#64748b",
            textDecoration: "none",
          }}
        >
          ← Back to Transfers
        </Link>
      </div>

      {errorMsg && (
        <div
          style={{
            backgroundColor: "#fef2f2",
            border: "1px solid #fca5a5",
            borderRadius: 8,
            padding: "12px 16px",
            marginBottom: 18,
            color: "#991b1b",
            fontSize: 13,
          }}
        >
          {errorMsg}
        </div>
      )}

      {/* Top Header Card */}
      <div
        style={{
          background: "#fff",
          border: "1px solid #e2e8f0",
          borderRadius: 12,
          padding: 24,
          marginBottom: 20,
          boxShadow: "0 1px 3px rgba(0,0,0,0.04)",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 16 }}>
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 6 }}>
              <h1 style={{ fontSize: 22, fontWeight: 700, color: "#0f172a", margin: 0 }}>
                {transfer.transferNumber}
              </h1>
              <TransferStatusBadge status={transfer.status} />
              {isOrderBased && (
                <span
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 4,
                    padding: "2px 8px",
                    borderRadius: 12,
                    fontSize: 11,
                    fontWeight: 700,
                    background: "#dbeafe",
                    color: "#1e40af",
                    border: "1px solid #bfdbfe",
                  }}
                >
                  🛍️ Order-Based Cross-Docking
                </span>
              )}
            </div>
            <p style={{ fontSize: 13, color: "#64748b", margin: 0 }}>
              Created on {new Date(transfer.createdAt).toLocaleDateString()}
              {transfer.referenceNumber ? ` • Ref: ${transfer.referenceNumber}` : ""}
              {isOrderBased ? ` • Consolidating ${ordersMap.length} Customer Orders` : ""}
            </p>
          </div>

          {/* Action Bar Buttons */}
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            {canShip && (
              <button
                type="button"
                onClick={() => setShipModalOpen(true)}
                disabled={loadingAction === "ship"}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6,
                  padding: "8px 16px",
                  borderRadius: 6,
                  border: "none",
                  background: "#2563eb",
                  color: "#fff",
                  fontSize: 13,
                  fontWeight: 600,
                  cursor: "pointer",
                }}
              >
                🚚 Mark as In Transit / Ship
              </button>
            )}

            {canReceive && (
              <button
                type="button"
                onClick={() => setReceiveModalOpen(true)}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6,
                  padding: "8px 18px",
                  borderRadius: 6,
                  border: "none",
                  background: "#059669",
                  color: "#fff",
                  fontSize: 13,
                  fontWeight: 600,
                  cursor: "pointer",
                }}
              >
                📦 Receive Items
              </button>
            )}

            <button
              type="button"
              onClick={() => setPackingSlipOpen(true)}
              style={{
                padding: "8px 14px",
                borderRadius: 6,
                border: "1px solid #cbd5e1",
                background: "#fff",
                color: "#334155",
                fontSize: 13,
                fontWeight: 500,
                cursor: "pointer",
              }}
            >
              🖨️ Print Packing Slip
            </button>

            {canCancel && (
              <button
                type="button"
                onClick={handleCancel}
                disabled={loadingAction === "cancel"}
                style={{
                  padding: "8px 14px",
                  borderRadius: 6,
                  border: "1px solid #fca5a5",
                  background: "#fff",
                  color: "#dc2626",
                  fontSize: 13,
                  fontWeight: 500,
                  cursor: "pointer",
                }}
              >
                {loadingAction === "cancel" ? "Cancelling…" : "Cancel"}
              </button>
            )}
          </div>
        </div>

        {/* Route Details Box */}
        <div
          style={{
            marginTop: 20,
            padding: 16,
            background: "#f8fafc",
            border: "1px solid #e2e8f0",
            borderRadius: 8,
            display: "grid",
            gridTemplateColumns: "1fr auto 1fr",
            gap: 16,
            alignItems: "center",
          }}
        >
          <div>
            <div style={{ fontSize: 11, fontWeight: 600, color: "#64748b", textTransform: "uppercase" }}>Origin (From)</div>
            <div style={{ fontSize: 15, fontWeight: 700, color: "#1e293b", marginTop: 2 }}>{transfer.originLocationName}</div>
            {transfer.shippedAt && (
              <div style={{ fontSize: 11, color: "#059669", marginTop: 2 }}>
                Dispatched: {new Date(transfer.shippedAt).toLocaleDateString()}
              </div>
            )}
          </div>

          <div style={{ fontSize: 22, color: "#3b82f6", fontWeight: 700 }}>
            ➔
          </div>

          <div>
            <div style={{ fontSize: 11, fontWeight: 600, color: "#64748b", textTransform: "uppercase" }}>Destination (To)</div>
            <div style={{ fontSize: 15, fontWeight: 700, color: "#1e293b", marginTop: 2 }}>{transfer.destinationLocationName}</div>
            {transfer.receivedAt ? (
              <div style={{ fontSize: 11, color: "#059669", marginTop: 2 }}>
                Completed: {new Date(transfer.receivedAt).toLocaleDateString()}
              </div>
            ) : transfer.expectedArrivalAt ? (
              <div style={{ fontSize: 11, color: "#64748b", marginTop: 2 }}>
                Est. Arrival: {new Date(transfer.expectedArrivalAt).toLocaleDateString()}
              </div>
            ) : null}
          </div>
        </div>
      </div>

      {/* Grid: Tracking Info & Progress */}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 20, marginBottom: 20 }}>
        {/* Tracking Card */}
        <div
          style={{
            background: "#fff",
            border: "1px solid #e2e8f0",
            borderRadius: 10,
            padding: 20,
            display: "flex",
            flexDirection: "column",
            justifyContent: "space-between",
          }}
        >
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "flex-start",
              gap: 16,
            }}
          >
            {/* Column 1 (Left): Vertically stacked Shipment Tracking info */}
            <div style={{ display: "flex", flexDirection: "column", gap: 6, minWidth: 0, flex: 1 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <h3 style={{ margin: 0, fontSize: 14, fontWeight: 700, color: "#1e293b" }}>
                  🚚 Shipment Tracking
                </h3>
              </div>

              {transfer.trackingNumber ? (
                <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 4 }}>
                  {/* Tracking Number with Copy */}
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <span
                      style={{
                        fontSize: 16,
                        fontWeight: 700,
                        color: "#0f172a",
                        fontFamily: "monospace",
                        letterSpacing: "0.04em",
                        wordBreak: "break-all",
                      }}
                    >
                      {transfer.trackingNumber}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        if (transfer.trackingNumber) {
                          navigator.clipboard.writeText(transfer.trackingNumber);
                          setCopiedTracking(true);
                          setTimeout(() => setCopiedTracking(false), 2000);
                        }
                      }}
                      title="Copy tracking number"
                      style={{
                        background: copiedTracking ? "#dcfce7" : "#f1f5f9",
                        border: `1px solid ${copiedTracking ? "#86efac" : "#cbd5e1"}`,
                        borderRadius: 4,
                        padding: "2px 7px",
                        fontSize: 11,
                        fontWeight: 600,
                        color: copiedTracking ? "#15803d" : "#475569",
                        cursor: "pointer",
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 3,
                        transition: "all 0.15s ease",
                      }}
                    >
                      {copiedTracking ? "✓ Copied" : "📋 Copy"}
                    </button>
                  </div>

                  {/* Logistics Carrier & Arrival info arranged vertically */}
                  <div style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 12, color: "#64748b" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      <span style={{ color: "#64748b" }}>Logistics Carrier:</span>
                      <span
                        style={{
                          fontSize: 11,
                          fontWeight: 600,
                          background: "#f1f5f9",
                          color: "#1e293b",
                          padding: "1px 8px",
                          borderRadius: 6,
                          border: "1px solid #e2e8f0",
                        }}
                      >
                        📦 {transfer.carrier ? transfer.carrier.replace(/\s*\(Universal.*?\)/, "") : "17TRACK"}
                      </span>
                    </div>
                    {transfer.expectedArrivalAt && (
                      <div>
                        <span style={{ color: "#64748b" }}>Estimated Arrival:</span>{" "}
                        <strong style={{ color: "#1e293b" }}>
                          {new Date(transfer.expectedArrivalAt).toLocaleDateString()}
                        </strong>
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <div style={{ color: "#94a3b8", fontSize: 13, marginTop: 4 }}>
                  {isTransferReceived
                    ? "No tracking information was added for this transfer."
                    : "No tracking information provided yet. Click \"+ Add Tracking\" to add tracking details."}
                </div>
              )}
            </div>

            {/* Column 2 (Right): View Tracking and Edit / Lock Action buttons */}
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                alignItems: "flex-end",
                gap: 8,
                flexShrink: 0,
              }}
            >
              {transfer.trackingNumber && (
                <a
                  href={transfer.trackingUrl || `https://t.17track.net/en#nums=${encodeURIComponent(transfer.trackingNumber)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 6,
                    fontSize: 12,
                    fontWeight: 600,
                    color: "#2563eb",
                    background: "#eff6ff",
                    border: "1px solid #bfdbfe",
                    borderRadius: 6,
                    padding: "6px 12px",
                    textDecoration: "none",
                    whiteSpace: "nowrap",
                    boxShadow: "0 1px 2px rgba(37,99,235,0.05)",
                  }}
                >
                  Track via {transfer.carrier ? transfer.carrier.replace(/\s*\(Universal.*?\)/, "") : "17TRACK"} ↗
                </a>
              )}

              {canEditTracking ? (
                <button
                  type="button"
                  onClick={() => setEditTrackingOpen(true)}
                  style={{
                    background: "#fff",
                    border: "1px solid #cbd5e1",
                    borderRadius: 6,
                    padding: "5px 12px",
                    fontSize: 12,
                    fontWeight: 600,
                    color: "#334155",
                    cursor: "pointer",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 4,
                    whiteSpace: "nowrap",
                  }}
                >
                  ✏️ {transfer.trackingNumber ? "Edit Tracking" : "+ Add Tracking"}
                </button>
              ) : (
                <span
                  style={{
                    fontSize: 11,
                    fontWeight: 600,
                    color: "#64748b",
                    background: "#f1f5f9",
                    border: "1px solid #e2e8f0",
                    padding: "4px 8px",
                    borderRadius: 6,
                    whiteSpace: "nowrap",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 4,
                  }}
                >
                  👁️ View Tracking (Locked)
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Receipt Progress Card */}
        <div
          style={{
            background: "#fff",
            border: "1px solid #e2e8f0",
            borderRadius: 10,
            padding: 20,
          }}
        >
          <h3 style={{ margin: "0 0 12px 0", fontSize: 14, fontWeight: 700, color: "#1e293b" }}>
            📊 Receipt Progress
          </h3>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
            <span style={{ fontSize: 13, color: "#475569" }}>Stock received at destination</span>
            <span style={{ fontSize: 14, fontWeight: 700, color: "#0f172a" }}>
              {totalReceived} / {totalTransfer} items ({progressPct}%)
            </span>
          </div>
          <div style={{ width: "100%", height: 8, background: "#f1f5f9", borderRadius: 4, overflow: "hidden" }}>
            <div
              style={{
                width: `${progressPct}%`,
                height: "100%",
                background: progressPct === 100 ? "#059669" : "#2563eb",
                borderRadius: 4,
                transition: "width 0.3s ease",
              }}
            />
          </div>
          {totalRejected > 0 && (
            <div style={{ marginTop: 8, fontSize: 12, color: "#92400e", fontWeight: 600 }}>
              ⚠️ {totalRejected} units excluded from sellable inventory due to damage/shortages.
            </div>
          )}
        </div>
      </div>

      {/* Discrepancy & Transit Damage Claim Report Banner */}
      {totalRejected > 0 && (
        <div
          style={{
            background: "#fffbeb",
            border: "1px solid #fde68a",
            borderRadius: 10,
            padding: "16px 20px",
            marginBottom: 20,
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
            <div>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span style={{ fontSize: 18 }}>⚠️</span>
                <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: "#92400e" }}>
                  Transit Damage & Shortages Recorded
                </h3>
              </div>
              <p style={{ margin: "4px 0 0 26px", fontSize: 13, color: "#78350f" }}>
                Total Discrepancies: <strong>{totalRejected} units</strong> excluded from destination inventory.
              </p>
            </div>

            <button
              type="button"
              onClick={() => {
                const lines = transfer.lineItems
                  .filter((li) => {
                    const rej =
                      li.quantityRejected ??
                      ((li.quantityDamaged ?? 0) +
                        (li.quantityDefective ?? 0) +
                        (li.quantityWrongItem ?? 0) +
                        (li.quantityMissing ?? 0));
                    return rej > 0;
                  })
                  .map((li) => {
                    const parts = [];
                    if ((li.quantityDamaged ?? 0) > 0) parts.push(`${li.quantityDamaged} Damaged in transit`);
                    if ((li.quantityDefective ?? 0) > 0) parts.push(`${li.quantityDefective} Defective (QC Failed)`);
                    if ((li.quantityWrongItem ?? 0) > 0) parts.push(`${li.quantityWrongItem} Wrong Item Sent`);
                    if ((li.quantityMissing ?? 0) > 0) parts.push(`${li.quantityMissing} Missing / Shortage`);
                    return `• ${li.productTitle || "Product"}${li.variantTitle && li.variantTitle !== "Default Title" ? ` — ${li.variantTitle}` : ""} (SKU: ${li.sku || "—"}): Dispatched ${li.quantityTransfer}, Accepted ${li.quantityReceived}, Issues: ${parts.join(", ")}${li.rejectionNote ? ` | Note: ${li.rejectionNote}` : ""}`;
                  })
                  .join("\n");

                const claimText = `CARRIER / TRANSFER DISCREPANCY & DAMAGE CLAIM REPORT\nTransfer Number: ${transfer.transferNumber}\nCarrier: ${transfer.carrier || "Standard Carrier"}\nTracking Number: ${transfer.trackingNumber || "—"}\nOrigin: ${transfer.originLocationName}\nDestination: ${transfer.destinationLocationName}\nDate: ${new Date().toLocaleDateString()}\n\nDiscrepancy Breakdown:\n${lines}\n\nPlease review the shipment transit damages and shortages for carrier insurance claim and warehouse discrepancy resolution.`;
                navigator.clipboard.writeText(claimText);
                setCopiedClaim(true);
                setTimeout(() => setCopiedClaim(false), 3000);
              }}
              style={{
                padding: "8px 16px",
                background: "#ffffff",
                border: "1px solid #d97706",
                borderRadius: 6,
                color: "#92400e",
                fontSize: 13,
                fontWeight: 600,
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
              }}
            >
              <span>{copiedClaim ? "✓ Copied Claim Report!" : "📋 Copy Carrier Claim Report"}</span>
            </button>
          </div>
        </div>
      )}

      {/* Transferred Products / Orders Table Card */}
      <div
        style={{
          background: "#fff",
          border: "1px solid #e2e8f0",
          borderRadius: 10,
          overflow: "hidden",
          marginBottom: 20,
        }}
      >
        <div style={{ padding: "16px 20px", borderBottom: "1px solid #e2e8f0", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div>
            <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: "#1e293b" }}>
              Transferred Products ({transfer.lineItems.length} lines)
            </h3>
            {isOrderBased && (
              <p style={{ margin: "2px 0 0", fontSize: 12, color: "#64748b" }}>
                Consolidating orders for cross-docking distribution at destination warehouse.
              </p>
            )}
          </div>

          <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
            {isOrderBased && (
              <div style={{ display: "flex", background: "#f1f5f9", borderRadius: 6, padding: 2 }}>
                <button
                  type="button"
                  onClick={() => setGroupView("by_order")}
                  style={{
                    fontSize: 11,
                    fontWeight: 600,
                    border: "none",
                    borderRadius: 4,
                    padding: "4px 8px",
                    cursor: "pointer",
                    background: groupView === "by_order" ? "#fff" : "transparent",
                    color: groupView === "by_order" ? "#1e293b" : "#64748b",
                    boxShadow: groupView === "by_order" ? "0 1px 2px rgba(0,0,0,0.05)" : "none",
                  }}
                >
                  Group by Order
                </button>
                <button
                  type="button"
                  onClick={() => setGroupView("by_product")}
                  style={{
                    fontSize: 11,
                    fontWeight: 600,
                    border: "none",
                    borderRadius: 4,
                    padding: "4px 8px",
                    cursor: "pointer",
                    background: groupView === "by_product" ? "#fff" : "transparent",
                    color: groupView === "by_product" ? "#1e293b" : "#64748b",
                    boxShadow: groupView === "by_product" ? "0 1px 2px rgba(0,0,0,0.05)" : "none",
                  }}
                >
                  Consolidated View
                </button>
              </div>
            )}

            {canReceive && (
              <button
                type="button"
                onClick={() => setReceiveModalOpen(true)}
                style={{
                  fontSize: 12,
                  fontWeight: 600,
                  color: "#059669",
                  background: "#ecfdf5",
                  border: "1px solid #a7f3d0",
                  borderRadius: 6,
                  padding: "4px 10px",
                  cursor: "pointer",
                }}
              >
                ＋ Receive Items
              </button>
            )}
          </div>
        </div>

        {isOrderBased && groupView === "by_order" ? (
          // Grouped by Customer Order View
          <div style={{ padding: "16px 20px", display: "flex", flexDirection: "column", gap: 16 }}>
            {ordersMap.map((orderGroup) => (
              <div
                key={orderGroup.orderId}
                style={{
                  border: "1px solid #e2e8f0",
                  borderRadius: 8,
                  overflow: "hidden",
                }}
              >
                <div
                  style={{
                    padding: "10px 14px",
                    background: "#f8fafc",
                    borderBottom: "1px solid #e2e8f0",
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <span style={{ fontSize: 13, fontWeight: 700, color: "#1e293b" }}>
                      🛍️ {orderGroup.orderName}
                    </span>
                    {orderGroup.customerName && (
                      <span style={{ fontSize: 12, color: "#64748b" }}>
                        • Customer: {orderGroup.customerName}
                      </span>
                    )}
                  </div>
                  <span style={{ fontSize: 11, background: "#dbeafe", color: "#1e40af", padding: "1px 6px", borderRadius: 10, fontWeight: 600 }}>
                    {orderGroup.items.length} {orderGroup.items.length === 1 ? "line item" : "line items"}
                  </span>
                </div>

                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13, textAlign: "left" }}>
                  <thead>
                    <tr style={{ background: "#fff", borderBottom: "1px solid #f1f5f9", color: "#64748b", fontSize: 11, fontWeight: 600, textTransform: "uppercase" }}>
                      <th style={{ padding: "10px 14px" }}>Product</th>
                      <th style={{ padding: "10px 14px" }}>SKU</th>
                      <th style={{ padding: "10px 14px", textAlign: "right" }}>Transferred</th>
                      <th style={{ padding: "10px 14px", textAlign: "right" }}>Received</th>
                      <th style={{ padding: "10px 14px", textAlign: "right" }}>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {orderGroup.items.map((li) => {
                      const rej =
                        li.quantityRejected ??
                        ((li.quantityDamaged ?? 0) +
                          (li.quantityDefective ?? 0) +
                          (li.quantityWrongItem ?? 0) +
                          (li.quantityMissing ?? 0));
                      const isFull = li.quantityReceived + rej >= li.quantityTransfer;
                      return (
                        <tr key={li.id} style={{ borderBottom: "1px solid #f8fafc" }}>
                          <td style={{ padding: "10px 14px" }}>
                            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                              <Thumbnail imageUrl={li.imageUrl} size={32} />
                              <div>
                                <div style={{ fontWeight: 600, color: "#1e293b" }}>{li.productTitle || "—"}</div>
                                {li.variantTitle && <div style={{ fontSize: 11, color: "#64748b" }}>{li.variantTitle}</div>}
                              </div>
                            </div>
                          </td>
                          <td style={{ padding: "10px 14px", color: "#64748b", fontSize: 12 }}>{li.sku || "—"}</td>
                          <td style={{ padding: "10px 14px", textAlign: "right", fontWeight: 600, color: "#1e293b" }}>{li.quantityTransfer}</td>
                          <td style={{ padding: "10px 14px", textAlign: "right" }}>
                            <div style={{ color: li.quantityReceived > 0 ? "#059669" : "#94a3b8", fontWeight: 600 }}>
                              {li.quantityReceived} / {li.quantityTransfer}
                            </div>
                            {rej > 0 && (
                              <div style={{ display: "flex", flexWrap: "wrap", gap: 2, justifyContent: "flex-end", marginTop: 3 }}>
                                {(li.quantityDamaged ?? 0) > 0 && (
                                  <span style={{ fontSize: 10, fontWeight: 700, padding: "1px 5px", borderRadius: 3, background: "#fef3c7", color: "#92400e" }}>
                                    {li.quantityDamaged} Damaged
                                  </span>
                                )}
                                {(li.quantityDefective ?? 0) > 0 && (
                                  <span style={{ fontSize: 10, fontWeight: 700, padding: "1px 5px", borderRadius: 3, background: "#fee2e2", color: "#991b1b" }}>
                                    {li.quantityDefective} Defective
                                  </span>
                                )}
                                {(li.quantityWrongItem ?? 0) > 0 && (
                                  <span style={{ fontSize: 10, fontWeight: 700, padding: "1px 5px", borderRadius: 3, background: "#ede9fe", color: "#5b21b6" }}>
                                    {li.quantityWrongItem} Wrong
                                  </span>
                                )}
                                {(li.quantityMissing ?? 0) > 0 && (
                                  <span style={{ fontSize: 10, fontWeight: 700, padding: "1px 5px", borderRadius: 3, background: "#f1f5f9", color: "#475569" }}>
                                    {li.quantityMissing} Missing
                                  </span>
                                )}
                              </div>
                            )}
                            {li.rejectionNote && (
                              <div style={{ fontSize: 10.5, color: "#64748b", fontStyle: "italic", marginTop: 2, textAlign: "right" }}>
                                Note: {li.rejectionNote}
                              </div>
                            )}
                          </td>
                          <td style={{ padding: "10px 14px", textAlign: "right" }}>
                            {isFull ? (
                              <span style={{ fontSize: 11, fontWeight: 600, color: "#059669", background: "#ecfdf5", padding: "2px 6px", borderRadius: 8 }}>✓ Accounted</span>
                            ) : li.quantityReceived > 0 || rej > 0 ? (
                              <span style={{ fontSize: 11, fontWeight: 600, color: "#d97706", background: "#fffbeb", padding: "2px 6px", borderRadius: 8 }}>⏳ Partial</span>
                            ) : (
                              <span style={{ fontSize: 11, color: "#64748b", background: "#f1f5f9", padding: "2px 6px", borderRadius: 8 }}>Pending</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ))}
          </div>
        ) : (
          // Flat Consolidated Table View
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13, textAlign: "left" }}>
            <thead>
              <tr style={{ background: "#f8fafc", borderBottom: "1px solid #e2e8f0", color: "#64748b", fontSize: 11, fontWeight: 600, textTransform: "uppercase" }}>
                <th style={{ padding: "12px 16px" }}>Product</th>
                {isOrderBased && <th style={{ padding: "12px 16px" }}>Order Link</th>}
                <th style={{ padding: "12px 16px" }}>SKU</th>
                <th style={{ padding: "12px 16px", textAlign: "right" }}>Transferred Qty</th>
                <th style={{ padding: "12px 16px", textAlign: "right" }}>Received Qty</th>
                <th style={{ padding: "12px 16px", textAlign: "right" }}>Status</th>
              </tr>
            </thead>
            <tbody>
              {transfer.lineItems.map((li) => {
                const rej =
                  li.quantityRejected ??
                  ((li.quantityDamaged ?? 0) +
                    (li.quantityDefective ?? 0) +
                    (li.quantityWrongItem ?? 0) +
                    (li.quantityMissing ?? 0));
                const isFull = li.quantityReceived + rej >= li.quantityTransfer;
                return (
                  <tr key={li.id} style={{ borderBottom: "1px solid #f1f5f9" }}>
                    <td style={{ padding: "12px 16px" }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                        <Thumbnail imageUrl={li.imageUrl} size={36} />
                        <div>
                          <div style={{ fontWeight: 600, color: "#1e293b" }}>{li.productTitle || "—"}</div>
                          {li.variantTitle && (
                            <div style={{ fontSize: 11, color: "#64748b" }}>{li.variantTitle}</div>
                          )}
                        </div>
                      </div>
                    </td>

                    {isOrderBased && (
                      <td style={{ padding: "12px 16px" }}>
                        {li.orderName ? (
                          <span style={{ fontSize: 11, fontWeight: 600, background: "#eff6ff", color: "#1e40af", padding: "2px 8px", borderRadius: 10 }}>
                            🛍️ {li.orderName}
                          </span>
                        ) : (
                          <span style={{ color: "#94a3b8", fontSize: 12 }}>—</span>
                        )}
                      </td>
                    )}

                    <td style={{ padding: "12px 16px", color: "#64748b", fontSize: 12 }}>
                      {li.sku || "—"}
                    </td>

                    <td style={{ padding: "12px 16px", textAlign: "right", fontWeight: 600, color: "#1e293b" }}>
                      {li.quantityTransfer}
                    </td>

                    <td style={{ padding: "12px 16px", textAlign: "right" }}>
                      <div style={{ color: li.quantityReceived > 0 ? "#059669" : "#94a3b8", fontWeight: 600 }}>
                        {li.quantityReceived} / {li.quantityTransfer}
                      </div>
                      {rej > 0 && (
                        <div style={{ display: "flex", flexWrap: "wrap", gap: 2, justifyContent: "flex-end", marginTop: 3 }}>
                          {(li.quantityDamaged ?? 0) > 0 && (
                            <span style={{ fontSize: 10, fontWeight: 700, padding: "1px 5px", borderRadius: 3, background: "#fef3c7", color: "#92400e" }}>
                              {li.quantityDamaged} Damaged
                            </span>
                          )}
                          {(li.quantityDefective ?? 0) > 0 && (
                            <span style={{ fontSize: 10, fontWeight: 700, padding: "1px 5px", borderRadius: 3, background: "#fee2e2", color: "#991b1b" }}>
                              {li.quantityDefective} Defective
                            </span>
                          )}
                          {(li.quantityWrongItem ?? 0) > 0 && (
                            <span style={{ fontSize: 10, fontWeight: 700, padding: "1px 5px", borderRadius: 3, background: "#ede9fe", color: "#5b21b6" }}>
                              {li.quantityWrongItem} Wrong
                            </span>
                          )}
                          {(li.quantityMissing ?? 0) > 0 && (
                            <span style={{ fontSize: 10, fontWeight: 700, padding: "1px 5px", borderRadius: 3, background: "#f1f5f9", color: "#475569" }}>
                              {li.quantityMissing} Missing
                            </span>
                          )}
                        </div>
                      )}
                      {li.rejectionNote && (
                        <div style={{ fontSize: 10.5, color: "#64748b", fontStyle: "italic", marginTop: 2, textAlign: "right" }}>
                          Note: {li.rejectionNote}
                        </div>
                      )}
                    </td>

                    <td style={{ padding: "12px 16px", textAlign: "right" }}>
                      {isFull ? (
                        <span style={{ fontSize: 11, fontWeight: 600, color: "#059669", background: "#ecfdf5", padding: "2px 8px", borderRadius: 10 }}>
                          ✓ Accounted
                        </span>
                      ) : li.quantityReceived > 0 || rej > 0 ? (
                        <span style={{ fontSize: 11, fontWeight: 600, color: "#d97706", background: "#fffbeb", padding: "2px 8px", borderRadius: 10 }}>
                          ⏳ Partial
                        </span>
                      ) : (
                        <span style={{ fontSize: 11, fontWeight: 500, color: "#64748b", background: "#f1f5f9", padding: "2px 8px", borderRadius: 10 }}>
                          Pending
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Note Section */}
      {transfer.note && (
        <div style={{ background: "#fff", border: "1px solid #e2e8f0", borderRadius: 10, padding: 18 }}>
          <h4 style={{ margin: "0 0 6px 0", fontSize: 12, fontWeight: 600, color: "#64748b", textTransform: "uppercase" }}>Transfer Notes</h4>
          <p style={{ margin: 0, fontSize: 13, color: "#334155", whiteSpace: "pre-wrap" }}>{transfer.note}</p>
        </div>
      )}

      {/* Receive Modal */}
      {receiveModalOpen && (
        <ReceiveTransferModal
          transferId={transfer.id}
          transferNumber={transfer.transferNumber}
          destinationLocationName={transfer.destinationLocationName}
          lineItems={transfer.lineItems}
          onClose={() => setReceiveModalOpen(false)}
          onSuccess={() => {
            setReceiveModalOpen(false);
            onRefresh();
          }}
        />
      )}

      {/* Ship Modal */}
      {shipModalOpen && (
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
          }}
        >
          <div
            style={{
              backgroundColor: "#fff",
              borderRadius: 12,
              width: "100%",
              maxWidth: 480,
              padding: 24,
              boxShadow: "0 20px 25px -5px rgba(0, 0, 0, 0.1)",
            }}
          >
            <h3 style={{ margin: "0 0 8px 0", fontSize: 17, fontWeight: 700, color: "#1e293b" }}>
              🚚 Mark Transfer as In Transit
            </h3>
            <p style={{ fontSize: 13, color: "#64748b", margin: "0 0 16px 0" }}>
              This will deduct the transferred stock from <strong>{transfer.originLocationName}</strong> in Shopify.
            </p>

            <form onSubmit={handleShipSubmit}>
              <div style={{ marginBottom: 14 }}>
                <label style={{ display: "block", fontSize: 12, fontWeight: 500, color: "#475569", marginBottom: 4 }}>
                  Carrier / Shipping Provider
                </label>
                <input
                  type="text"
                  placeholder="e.g. 17TRACK, YunExpress, DHL, 4PX"
                  value={shipCarrier}
                  onChange={(e) => setShipCarrier(e.target.value)}
                  style={{ width: "100%", border: "1px solid #cbd5e1", borderRadius: 6, padding: "7px 10px", fontSize: 13, boxSizing: "border-box" }}
                />
              </div>

              <div style={{ marginBottom: 14 }}>
                <label style={{ display: "block", fontSize: 12, fontWeight: 500, color: "#475569", marginBottom: 4 }}>
                  Tracking Number
                </label>
                <input
                  type="text"
                  placeholder="Enter tracking number"
                  value={shipTrackingNumber}
                  onChange={(e) => setShipTrackingNumber(e.target.value)}
                  style={{ width: "100%", border: "1px solid #cbd5e1", borderRadius: 6, padding: "7px 10px", fontSize: 13, boxSizing: "border-box" }}
                />
              </div>

              <div style={{ marginBottom: 20 }}>
                <label style={{ display: "block", fontSize: 12, fontWeight: 500, color: "#475569", marginBottom: 4 }}>
                  Estimated Arrival Date
                </label>
                <input
                  type="date"
                  value={shipExpectedDate}
                  onChange={(e) => setShipExpectedDate(e.target.value)}
                  style={{ width: "100%", border: "1px solid #cbd5e1", borderRadius: 6, padding: "7px 10px", fontSize: 13, boxSizing: "border-box" }}
                />
              </div>

              <div style={{ display: "flex", justifyContent: "flex-end", gap: 10 }}>
                <button
                  type="button"
                  onClick={() => setShipModalOpen(false)}
                  style={{ padding: "8px 16px", borderRadius: 6, border: "1px solid #cbd5e1", background: "#fff", color: "#475569", fontSize: 13, cursor: "pointer" }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={loadingAction === "ship"}
                  style={{ padding: "8px 20px", borderRadius: 6, border: "none", background: "#2563eb", color: "#fff", fontSize: 13, fontWeight: 600, cursor: "pointer" }}
                >
                  {loadingAction === "ship" ? "Dispatching…" : "Dispatch Transfer"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Tracking Information Modal */}
      {editTrackingOpen && (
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
          }}
        >
          <div
            style={{
              backgroundColor: "#fff",
              borderRadius: 12,
              boxShadow: "0 20px 25px -5px rgba(0, 0, 0, 0.1), 0 10px 10px -5px rgba(0, 0, 0, 0.04)",
              width: "100%",
              maxWidth: 480,
              padding: 24,
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
              <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: "#111827" }}>
                ✏️ Update Shipment & Tracking
              </h3>
              <button
                type="button"
                onClick={() => setEditTrackingOpen(false)}
                style={{ background: "none", border: "none", cursor: "pointer", fontSize: 18, color: "#9ca3af" }}
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleUpdateTracking} style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              <div>
                <label style={{ display: "block", fontSize: 12, fontWeight: 600, color: "#374151", marginBottom: 4 }}>
                  Carrier / Tracking Service
                </label>
                <input
                  type="text"
                  placeholder="e.g. 17TRACK, DHL, FedEx, YunExpress, 4PX"
                  value={trackingCarrier}
                  onChange={(e) => setTrackingCarrier(e.target.value)}
                  style={{ width: "100%", border: "1px solid #cbd5e1", borderRadius: 6, padding: "8px 12px", fontSize: 13, boxSizing: "border-box" }}
                />
              </div>

              <div>
                <label style={{ display: "block", fontSize: 12, fontWeight: 600, color: "#374151", marginBottom: 4 }}>
                  Tracking Number
                </label>
                <input
                  type="text"
                  placeholder="Enter tracking number"
                  value={trackingNum}
                  onChange={(e) => setTrackingNum(e.target.value)}
                  style={{ width: "100%", border: "1px solid #cbd5e1", borderRadius: 6, padding: "8px 12px", fontSize: 13, boxSizing: "border-box" }}
                />
              </div>

              <div>
                <label style={{ display: "block", fontSize: 12, fontWeight: 600, color: "#374151", marginBottom: 4 }}>
                  Custom Tracking URL (Optional)
                </label>
                <input
                  type="url"
                  placeholder="Leave empty to use automatic 17TRACK URL"
                  value={trackingUrl}
                  onChange={(e) => setTrackingUrl(e.target.value)}
                  style={{ width: "100%", border: "1px solid #cbd5e1", borderRadius: 6, padding: "8px 12px", fontSize: 13, boxSizing: "border-box" }}
                />
              </div>

              <div>
                <label style={{ display: "block", fontSize: 12, fontWeight: 600, color: "#374151", marginBottom: 4 }}>
                  Estimated Arrival Date
                </label>
                <input
                  type="date"
                  value={expectedDate}
                  onChange={(e) => setExpectedDate(e.target.value)}
                  style={{ width: "100%", border: "1px solid #cbd5e1", borderRadius: 6, padding: "8px 12px", fontSize: 13, boxSizing: "border-box" }}
                />
              </div>

              <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, marginTop: 10 }}>
                <button
                  type="button"
                  onClick={() => setEditTrackingOpen(false)}
                  disabled={loadingAction === "update_tracking"}
                  style={{ padding: "8px 16px", borderRadius: 6, border: "1px solid #cbd5e1", background: "#fff", color: "#475569", fontSize: 13, fontWeight: 500, cursor: "pointer" }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={loadingAction === "update_tracking"}
                  style={{ padding: "8px 18px", borderRadius: 6, border: "none", background: "#2563eb", color: "#fff", fontSize: 13, fontWeight: 600, cursor: "pointer" }}
                >
                  {loadingAction === "update_tracking" ? "Saving…" : "Save Tracking"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Transfer Packing Slip Printable Modal */}
      <TransferPackingSlipModal
        isOpen={packingSlipOpen}
        onClose={() => setPackingSlipOpen(false)}
        transfer={transfer}
        storeName={store?.name}
        storeEmail={store?.email}
        storePhone={store?.phone}
      />
    </div>
  );
}
