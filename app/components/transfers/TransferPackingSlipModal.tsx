import React, { useEffect } from "react";
import type { TransferDetailData } from "./TransferDetail";

export interface TransferPackingSlipModalProps {
  isOpen: boolean;
  onClose: () => void;
  transfer: TransferDetailData;
  storeName?: string | null;
  storeEmail?: string | null;
  storePhone?: string | null;
  autoPrint?: boolean;
}

export function TransferPackingSlipModal({
  isOpen,
  onClose,
  transfer,
  storeName,
  storeEmail,
  storePhone,
  autoPrint = false,
}: TransferPackingSlipModalProps) {
  if (!isOpen) return null;

  const totalTransfer = transfer.lineItems.reduce((sum, item) => sum + item.quantityTransfer, 0);
  const totalReceived = transfer.lineItems.reduce((sum, item) => sum + item.quantityReceived, 0);

  const formattedCreatedDateTime = new Date(transfer.createdAt).toLocaleString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

  const formattedShippedDate = transfer.shippedAt
    ? new Date(transfer.shippedAt).toLocaleDateString("en-US", {
        year: "numeric",
        month: "short",
        day: "numeric",
      })
    : null;

  const formattedExpectedDate = transfer.expectedArrivalAt
    ? new Date(transfer.expectedArrivalAt).toLocaleDateString("en-US", {
        year: "numeric",
        month: "short",
        day: "numeric",
      })
    : null;

  const hasCustomCarrier = Boolean(
    transfer.carrier &&
    transfer.carrier.trim() !== "" &&
    !transfer.carrier.toLowerCase().includes("auto-detect") &&
    transfer.carrier.trim().toLowerCase() !== "17track"
  );

  const displayCarrier = hasCustomCarrier
    ? transfer.carrier
    : transfer.trackingNumber
    ? (transfer.carrier?.replace(/\s*\(Universal.*?\)/, "") || "17TRACK")
    : "Not assigned";

  function handlePrint() {
    const printArea = document.getElementById("stockly-transfer-packing-slip-area");
    if (!printArea) {
      window.print();
      return;
    }

    try {
      const iframe = document.createElement("iframe");
      iframe.style.position = "fixed";
      iframe.style.right = "0";
      iframe.style.bottom = "0";
      iframe.style.width = "0";
      iframe.style.height = "0";
      iframe.style.border = "0";
      iframe.style.zIndex = "-1";
      document.body.appendChild(iframe);

      const frameDoc = iframe.contentWindow?.document;
      if (!frameDoc) {
        window.print();
        return;
      }

      frameDoc.open();
      frameDoc.write(`
        <!DOCTYPE html>
        <html>
          <head>
            <meta charset="utf-8">
            <title></title>
            <style>
              *, *::before, *::after {
                box-sizing: border-box;
                -webkit-print-color-adjust: exact !important;
                print-color-adjust: exact !important;
              }
              @page {
                size: portrait;
                margin: 0 !important;
              }
              html, body {
                margin: 0 !important;
                padding: 12mm 15mm !important;
                background: #ffffff !important;
                color: #0f172a !important;
                font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
                font-size: 13px;
                line-height: 1.4;
              }
              .print-container {
                width: 100%;
                max-width: 100%;
                margin: 0 auto;
              }
              table {
                width: 100%;
                border-collapse: collapse;
              }
              thead {
                display: table-header-group;
              }
              tr {
                page-break-inside: avoid;
              }
              a {
                text-decoration: none !important;
                color: inherit !important;
              }
            </style>
          </head>
          <body>
            <div class="print-container">
              ${printArea.innerHTML}
            </div>
          </body>
        </html>
      `);
      frameDoc.close();

      const win = iframe.contentWindow;
      if (win) {
        win.focus();
        setTimeout(() => {
          try {
            win.print();
          } catch {
            window.print();
          } finally {
            setTimeout(() => {
              if (document.body.contains(iframe)) {
                document.body.removeChild(iframe);
              }
            }, 1200);
          }
        }, 250);
        return;
      }
    } catch (e) {
      console.warn("[TransferPackingSlip] Iframe print failed, falling back to window.print()", e);
    }

    window.print();
  }

  useEffect(() => {
    if (isOpen && autoPrint) {
      const timer = setTimeout(() => {
        handlePrint();
      }, 350);
      return () => clearTimeout(timer);
    }
  }, [isOpen, autoPrint]);

  return (
    <div
      className="stockly-packing-slip-modal-overlay"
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
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="stockly-packing-slip-modal-dialog"
        style={{
          background: "#fff",
          borderRadius: 12,
          boxShadow: "0 20px 25px -5px rgba(0, 0, 0, 0.2), 0 8px 10px -6px rgba(0, 0, 0, 0.1)",
          width: "100%",
          maxWidth: 840,
          maxHeight: "92vh",
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
          border: "1px solid #e2e8f0",
        }}
      >
        {/* Action Header Bar (Screen Only) */}
        <div
          className="stockly-packing-slip-action-bar no-print"
          style={{
            padding: "12px 20px",
            borderBottom: "1px solid #e2e8f0",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            background: "#f8fafc",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span style={{ fontSize: 18 }}>📋</span>
            <span style={{ fontSize: 14, fontWeight: 700, color: "#0f172a" }}>
              Transfer Packing Slip • {transfer.transferNumber}
            </span>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <button
              type="button"
              onClick={handlePrint}
              style={{
                background: "#2563eb",
                color: "#fff",
                border: "none",
                borderRadius: 6,
                padding: "6px 16px",
                fontSize: 13,
                fontWeight: 600,
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                boxShadow: "0 1px 2px rgba(37, 99, 235, 0.3)",
              }}
            >
              <span>🖨️</span>
              <span>Print Packing Slip</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              style={{
                background: "#fff",
                border: "1px solid #cbd5e1",
                borderRadius: 6,
                padding: "6px 14px",
                fontSize: 13,
                color: "#475569",
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              Close
            </button>
          </div>
        </div>

        {/* Printable Packing Slip Body */}
        <div
          id="stockly-transfer-packing-slip-area"
          style={{
            padding: "28px 32px",
            overflowY: "auto",
            flex: 1,
            color: "#1e293b",
            background: "#fff",
          }}
        >
          {/* ── Centered Main Document Header ── */}
          <div
            style={{
              textAlign: "center",
              borderBottom: "1px solid #e2e8f0",
              paddingBottom: 14,
              marginBottom: 18,
            }}
          >
            <div
              style={{
                fontSize: 22,
                fontWeight: 900,
                color: "#1e3a8a",
                textTransform: "uppercase",
                letterSpacing: "0.06em",
                lineHeight: 1.2,
              }}
            >
              TRANSFER PACKING SLIP
            </div>
            <div
              style={{
                fontSize: 13.5,
                fontWeight: 700,
                color: "#2563eb",
                marginTop: 4,
                letterSpacing: "0.02em",
              }}
            >
              Transfer #{transfer.transferNumber}
            </div>
          </div>

          {/* ── Store Info (Left) & Date/Time + Transfer Meta (Right) ── */}
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "flex-start",
              borderBottom: "2px solid #0f172a",
              paddingBottom: 16,
              marginBottom: 20,
              gap: 20,
            }}
          >
            {/* Left: Store Branding */}
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 20, fontWeight: 800, color: "#0f172a", letterSpacing: "-0.02em" }}>
                {storeName || "Store"}
              </div>
              <div style={{ fontSize: 12, color: "#64748b", marginTop: 2 }}>
                Internal Inventory Transfer &amp; Logistics Dispatch
              </div>
              {(storeEmail || storePhone) && (
                <div style={{ fontSize: 11.5, color: "#475569", marginTop: 4, display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                  {storeEmail && (
                    <span>
                      Store Contact: <strong style={{ color: "#0f172a" }}>{storeEmail}</strong>
                    </span>
                  )}
                  {storePhone && (
                    <span>
                      {storeEmail ? "• " : ""}Phone: <strong style={{ color: "#0f172a" }}>{storePhone}</strong>
                    </span>
                  )}
                </div>
              )}
            </div>

            {/* Right: Date, Time & Dispatch Info (Aligned directly across from Store Info) */}
            <div style={{ textAlign: "right", flexShrink: 0 }}>
              <div style={{ fontSize: 12, color: "#475569" }}>
                <span style={{ color: "#64748b" }}>Date &amp; Time: </span>
                <strong style={{ color: "#0f172a" }}>{formattedCreatedDateTime}</strong>
              </div>
              {transfer.referenceNumber && (
                <div style={{ fontSize: 12, color: "#475569", marginTop: 3 }}>
                  <span style={{ color: "#64748b" }}>Ref #: </span>
                  <strong style={{ color: "#0f172a" }}>{transfer.referenceNumber}</strong>
                </div>
              )}
              {formattedShippedDate && (
                <div style={{ fontSize: 12, color: "#059669", marginTop: 3 }}>
                  <span style={{ color: "#047857" }}>Dispatched: </span>
                  <strong>{formattedShippedDate}</strong>
                </div>
              )}
              {formattedExpectedDate && (
                <div style={{ fontSize: 12, color: "#2563eb", marginTop: 3 }}>
                  <span style={{ color: "#1d4ed8" }}>Expected Arrival: </span>
                  <strong>{formattedExpectedDate}</strong>
                </div>
              )}
              <div style={{ fontSize: 12, color: "#475569", marginTop: 3 }}>
                <span style={{ color: "#64748b" }}>Status: </span>
                <strong
                  style={{
                    textTransform: "uppercase",
                    color:
                      transfer.status === "completed"
                        ? "#16a34a"
                        : transfer.status === "in_transit"
                        ? "#2563eb"
                        : "#d97706",
                  }}
                >
                  {transfer.status.replace("_", " ")}
                </strong>
              </div>
            </div>
          </div>

          {/* Route & Carrier Information Box */}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "1fr 1fr 1fr",
              gap: 16,
              marginBottom: 20,
              background: "#f8fafc",
              padding: 14,
              borderRadius: 8,
              border: "1px solid #e2e8f0",
            }}
          >
            <div>
              <div style={{ fontSize: 10.5, fontWeight: 700, color: "#64748b", textTransform: "uppercase", marginBottom: 3 }}>
                Origin (Shipped From)
              </div>
              <div style={{ fontSize: 14, fontWeight: 700, color: "#0f172a" }}>
                {transfer.originLocationName}
              </div>
              <div style={{ fontSize: 11, color: "#64748b", marginTop: 2 }}>
                Source Warehouse / Fulfillment Center
              </div>
            </div>

            <div>
              <div style={{ fontSize: 10.5, fontWeight: 700, color: "#64748b", textTransform: "uppercase", marginBottom: 3 }}>
                Destination (Ship To)
              </div>
              <div style={{ fontSize: 14, fontWeight: 700, color: "#0f172a" }}>
                {transfer.destinationLocationName}
              </div>
              <div style={{ fontSize: 11, color: "#64748b", marginTop: 2 }}>
                Receiving Location
              </div>
            </div>

            <div>
              <div style={{ fontSize: 10.5, fontWeight: 700, color: "#64748b", textTransform: "uppercase", marginBottom: 3 }}>
                Logistics &amp; Carrier
              </div>
              <div
                style={{
                  fontSize: 13,
                  fontWeight: 600,
                  color: displayCarrier === "Not assigned" ? "#64748b" : "#0f172a",
                }}
              >
                {displayCarrier}
              </div>
              {transfer.trackingNumber ? (
                <div style={{ fontSize: 11, color: "#2563eb", marginTop: 2, fontFamily: "monospace" }}>
                  Tracking: {transfer.trackingNumber}
                </div>
              ) : (
                <div style={{ fontSize: 11, color: "#94a3b8", marginTop: 2 }}>
                  Tracking: Not assigned
                </div>
              )}
              {formattedExpectedDate && (
                <div style={{ fontSize: 11, color: "#475569", marginTop: 1 }}>
                  Est. Arrival: {formattedExpectedDate}
                </div>
              )}
            </div>
          </div>

          {/* Line Items Table */}
          <div style={{ marginBottom: 20 }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: "#0f172a", textTransform: "uppercase", marginBottom: 8, letterSpacing: 0.3 }}>
              Transfer Items Manifest ({transfer.lineItems.length} line item{transfer.lineItems.length === 1 ? "" : "s"})
            </div>

            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
              <thead>
                <tr style={{ background: "#f1f5f9", borderBottom: "2px solid #cbd5e1" }}>
                  <th style={{ padding: "8px 10px", textAlign: "center", width: 36, color: "#475569", fontWeight: 700 }}>#</th>
                  <th style={{ padding: "8px 10px", textAlign: "left", color: "#475569", fontWeight: 700 }}>Item Description</th>
                  <th style={{ padding: "8px 10px", textAlign: "left", width: 130, color: "#475569", fontWeight: 700 }}>SKU</th>
                  <th style={{ padding: "8px 10px", textAlign: "left", width: 150, color: "#475569", fontWeight: 700 }}>Order / Reference</th>
                  <th style={{ padding: "8px 10px", textAlign: "right", width: 100, color: "#475569", fontWeight: 700 }}>Qty Shipped</th>
                  <th style={{ padding: "8px 10px", textAlign: "center", width: 110, color: "#475569", fontWeight: 700 }}>Qty Verified</th>
                </tr>
              </thead>
              <tbody>
                {transfer.lineItems.map((item, idx) => {
                  const title = item.productTitle || "Untitled Product";
                  const variant = item.variantTitle && item.variantTitle !== "Default Title" ? item.variantTitle : null;
                  const orderRef = item.orderName ? (
                    <span>
                      <strong style={{ color: "#2563eb" }}>{item.orderName}</strong>
                      {item.customerName ? ` • ${item.customerName}` : ""}
                    </span>
                  ) : (
                    <span style={{ color: "#94a3b8" }}>General Stock</span>
                  );

                  return (
                    <tr
                      key={item.id}
                      style={{
                        borderBottom: "1px solid #e2e8f0",
                        background: idx % 2 === 0 ? "#ffffff" : "#fbfcfe",
                      }}
                    >
                      <td style={{ padding: "8px 10px", textAlign: "center", color: "#64748b", fontWeight: 600 }}>
                        {idx + 1}
                      </td>
                      <td style={{ padding: "8px 10px" }}>
                        <div style={{ fontWeight: 600, color: "#0f172a" }}>{title}</div>
                        {variant && (
                          <div style={{ fontSize: 11, color: "#64748b", marginTop: 1 }}>
                            Variant: {variant}
                          </div>
                        )}
                      </td>
                      <td style={{ padding: "8px 10px", fontFamily: "monospace", color: "#475569" }}>
                        {item.sku || "—"}
                      </td>
                      <td style={{ padding: "8px 10px", fontSize: 11.5 }}>
                        {orderRef}
                      </td>
                      <td style={{ padding: "8px 10px", textAlign: "right", fontWeight: 700, fontSize: 13, color: "#0f172a" }}>
                        {item.quantityTransfer}
                      </td>
                      <td style={{ padding: "8px 10px", textAlign: "center" }}>
                        {item.quantityReceived > 0 ? (
                          <span style={{ fontWeight: 700, color: "#059669" }}>{item.quantityReceived}</span>
                        ) : (
                          <span
                            style={{
                              display: "inline-block",
                              width: 32,
                              height: 18,
                              border: "1px dashed #94a3b8",
                              borderRadius: 3,
                              verticalAlign: "middle",
                            }}
                          />
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr style={{ borderTop: "2px solid #0f172a", background: "#f8fafc", fontWeight: 700 }}>
                  <td colSpan={4} style={{ padding: "10px", textAlign: "right", color: "#0f172a", fontSize: 12.5 }}>
                    Total Units to Transfer:
                  </td>
                  <td style={{ padding: "10px", textAlign: "right", color: "#0f172a", fontSize: 14 }}>
                    {totalTransfer}
                  </td>
                  <td style={{ padding: "10px", textAlign: "center", color: totalReceived > 0 ? "#059669" : "#64748b", fontSize: 13 }}>
                    {totalReceived > 0 ? `${totalReceived} rec'd` : "[   ]"}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>

          {/* Transfer Notes / Special Instructions */}
          {transfer.note && (
            <div
              style={{
                marginBottom: 24,
                padding: "10px 14px",
                background: "#fffbeb",
                border: "1px solid #fef3c7",
                borderRadius: 6,
                fontSize: 12,
                color: "#92400e",
              }}
            >
              <strong>Special Instructions / Notes:</strong> {transfer.note}
            </div>
          )}

          {/* Signatures & Chain of Custody */}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "1fr 1fr",
              gap: 36,
              paddingTop: 16,
              borderTop: "1px dashed #cbd5e1",
              marginTop: 16,
            }}
          >
            <div>
              <div style={{ fontSize: 11, fontWeight: 700, color: "#475569", marginBottom: 35 }}>
                Dispatched &amp; Packed By:
              </div>
              <div style={{ borderBottom: "1px solid #475569", width: "85%", marginBottom: 4 }} />
              <div style={{ fontSize: 11, color: "#64748b" }}>
                Signature &amp; Date • Dispatch Location Staff
              </div>
            </div>

            <div>
              <div style={{ fontSize: 11, fontWeight: 700, color: "#475569", marginBottom: 35 }}>
                Received &amp; Inspected By:
              </div>
              <div style={{ borderBottom: "1px solid #475569", width: "85%", marginBottom: 4 }} />
              <div style={{ fontSize: 11, color: "#64748b" }}>
                Signature &amp; Date • Receiving Location Staff
              </div>
            </div>
          </div>

          {/* Document Footer Disclaimer */}
          <div
            style={{
              marginTop: 24,
              paddingTop: 12,
              borderTop: "1px solid #f1f5f9",
              fontSize: 10.5,
              color: "#94a3b8",
              textAlign: "center",
              lineHeight: 1.4,
            }}
          >
            Please inspect all packages and counts upon arrival. Any transit damages, discrepancies, or missing items
            must be flagged on the receiving record immediately. Stockly Inventory Transfer Voucher.
          </div>
        </div>
      </div>

      {/* Scoped Print Stylesheet */}
      <style
        dangerouslySetInnerHTML={{
          __html: `
            @media print {
              @page {
                size: portrait;
                margin: 0 !important;
              }
              body * {
                visibility: hidden !important;
              }
              .stockly-packing-slip-modal-overlay,
              .stockly-packing-slip-modal-overlay * {
                visibility: visible !important;
              }
              .stockly-packing-slip-modal-overlay {
                position: absolute !important;
                left: 0 !important;
                top: 0 !important;
                width: 100% !important;
                min-height: 100% !important;
                margin: 0 !important;
                padding: 0 !important;
                background: #ffffff !important;
                z-index: 99999999 !important;
                display: block !important;
                overflow: visible !important;
                -webkit-print-color-adjust: exact !important;
                print-color-adjust: exact !important;
              }
              .stockly-packing-slip-modal-dialog {
                position: static !important;
                max-width: 100% !important;
                width: 100% !important;
                max-height: none !important;
                height: auto !important;
                box-shadow: none !important;
                border: none !important;
                background: #ffffff !important;
                padding: 0 !important;
                margin: 0 !important;
                overflow: visible !important;
                display: block !important;
              }
              .stockly-packing-slip-action-bar,
              .no-print,
              .stockly-chat-widget,
              .sa-marketingChatWrapper {
                display: none !important;
                visibility: hidden !important;
              }
              #stockly-transfer-packing-slip-area {
                position: static !important;
                overflow: visible !important;
                max-height: none !important;
                height: auto !important;
                padding: 12mm 14mm !important;
                margin: 0 !important;
                width: 100% !important;
                background: #ffffff !important;
                display: block !important;
              }
              #stockly-transfer-packing-slip-area table {
                width: 100% !important;
              }
            }
          `,
        }}
      />
    </div>
  );
}
