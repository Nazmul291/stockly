import React from "react";
import type { PurchaseOrderReceiptLog } from "../../lib/purchase-order-receive";

export interface GoodsReceiptNoteModalProps {
  isOpen: boolean;
  onClose: () => void;
  receipt: PurchaseOrderReceiptLog;
  poNumber: number | string;
  currency?: string | null;
  supplier?: {
    name?: string | null;
    email?: string | null;
    phone?: string | null;
    address1?: string | null;
    city?: string | null;
    country?: string | null;
  } | null;
  shipTo?: {
    name?: string | null;
    address1?: string | null;
    city?: string | null;
    country?: string | null;
  } | null;
  buyerName?: string | null;
}

function formatMoney(n: number, curr = "USD"): string {
  const sym = curr === "EUR" ? "€" : curr === "GBP" ? "£" : curr === "JPY" || curr === "CNY" ? "¥" : curr === "BDT" ? "৳" : curr === "INR" ? "₹" : "$";
  return `${sym}${n.toFixed(2)}`;
}

export function GoodsReceiptNoteModal({
  isOpen,
  onClose,
  receipt,
  poNumber,
  currency = "USD",
  supplier,
  shipTo,
  buyerName,
}: GoodsReceiptNoteModalProps) {
  if (!isOpen) return null;

  const totalValue = receipt.items.reduce((sum, item) => {
    return sum + item.quantityReceived * (item.unitCost ?? 0);
  }, 0);

  const formattedDate = new Date(receipt.receivedAt).toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

  function handlePrint() {
    window.print();
  }

  return (
    <div
      className="stockly-grn-modal-overlay"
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
        className="stockly-grn-modal-dialog"
        style={{
          background: "#fff",
          borderRadius: 12,
          boxShadow: "0 20px 25px -5px rgba(0, 0, 0, 0.2), 0 8px 10px -6px rgba(0, 0, 0, 0.1)",
          width: "100%",
          maxWidth: 820,
          maxHeight: "92vh",
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
          border: "1px solid #e2e8f0",
        }}
      >
        {/* Modal Action Bar (Screen Only) */}
        <div
          className="stockly-grn-action-bar"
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
            <span style={{ fontSize: 18 }}>📄</span>
            <span style={{ fontSize: 14, fontWeight: 700, color: "#0f172a" }}>
              Goods Receipt Note • {receipt.grnNumber}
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
                padding: "6px 14px",
                fontSize: 12.5,
                fontWeight: 600,
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                gap: 5,
                boxShadow: "0 1px 2px rgba(37, 99, 235, 0.3)",
              }}
            >
              <span>🖨️</span>
              <span>Print GRN Voucher</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              style={{
                background: "#fff",
                border: "1px solid #cbd5e1",
                borderRadius: 6,
                padding: "6px 12px",
                fontSize: 12.5,
                color: "#475569",
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              Close
            </button>
          </div>
        </div>

        {/* GRN Printable Document Body */}
        <div
          id="stockly-grn-document-area"
          style={{
            padding: "24px 28px",
            overflowY: "auto",
            flex: 1,
            color: "#1e293b",
            background: "#fff",
          }}
        >
          {/* Document Header */}
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", borderBottom: "2px solid #0f172a", paddingBottom: 16, marginBottom: 20 }}>
            <div>
              <div style={{ fontSize: 20, fontWeight: 800, color: "#0f172a", letterSpacing: "-0.02em" }}>
                {buyerName || "Stockly Merchant"}
              </div>
              <div style={{ fontSize: 11.5, color: "#64748b", marginTop: 2 }}>
                Warehouse Receiving Department • Official Inbound Voucher
              </div>
              <div style={{ fontSize: 11.5, color: "#64748b" }}>
                Contact: info@nazmulcodes.org
              </div>
            </div>

            <div style={{ textAlign: "right" }}>
              <div style={{ fontSize: 18, fontWeight: 800, color: "#1e3a8a", textTransform: "uppercase", letterSpacing: 0.5 }}>
                GOODS RECEIPT NOTE
              </div>
              <div style={{ fontSize: 13, fontWeight: 700, color: "#0f172a", marginTop: 2 }}>
                GRN #: <span style={{ color: "#2563eb" }}>{receipt.grnNumber}</span>
              </div>
              <div style={{ fontSize: 11.5, color: "#64748b", marginTop: 2 }}>
                PO Reference: <strong>#{poNumber}</strong>
              </div>
              <div style={{ fontSize: 11.5, color: "#64748b" }}>
                Received Date: {formattedDate}
              </div>
            </div>
          </div>

          {/* Parties Grid (Supplier & Ship To) */}
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16, marginBottom: 20, background: "#f8fafc", padding: 12, borderRadius: 8, border: "1px solid #e2e8f0" }}>
            <div>
              <div style={{ fontSize: 11, fontWeight: 700, color: "#64748b", textTransform: "uppercase", marginBottom: 4 }}>
                Supplier / Vendor
              </div>
              <div style={{ fontSize: 13, fontWeight: 700, color: "#0f172a" }}>
                {supplier?.name || "Direct Supplier"}
              </div>
              {supplier?.email && <div style={{ fontSize: 11.5, color: "#475569" }}>{supplier.email}</div>}
              {supplier?.phone && <div style={{ fontSize: 11.5, color: "#475569" }}>{supplier.phone}</div>}
              {(supplier?.address1 || supplier?.city) && (
                <div style={{ fontSize: 11.5, color: "#475569" }}>
                  {[supplier.address1, supplier.city, supplier.country].filter(Boolean).join(", ")}
                </div>
              )}
            </div>

            <div>
              <div style={{ fontSize: 11, fontWeight: 700, color: "#64748b", textTransform: "uppercase", marginBottom: 4 }}>
                Receiving Destination / Facility
              </div>
              <div style={{ fontSize: 13, fontWeight: 700, color: "#0f172a" }}>
                {shipTo?.name || "Primary Warehouse"}
              </div>
              <div style={{ fontSize: 11.5, color: "#475569" }}>
                Received by: <strong>{receipt.receivedBy || "Warehouse Staff"}</strong>
              </div>
              {(shipTo?.address1 || shipTo?.city) && (
                <div style={{ fontSize: 11.5, color: "#475569" }}>
                  {[shipTo.address1, shipTo.city, shipTo.country].filter(Boolean).join(", ")}
                </div>
              )}
            </div>
          </div>

          {/* Items Table */}
          <div style={{ border: "1px solid #cbd5e1", borderRadius: 6, overflow: "hidden", marginBottom: 16 }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
              <thead>
                <tr style={{ background: "#f1f5f9", color: "#334155", fontWeight: 700, borderBottom: "1px solid #cbd5e1" }}>
                  <th style={{ padding: "8px 10px", textAlign: "center", width: 35 }}>#</th>
                  <th style={{ padding: "8px 10px", textAlign: "left" }}>Item & SKU Description</th>
                  <th style={{ padding: "8px 10px", textAlign: "center" }}>Total Arrived</th>
                  <th style={{ padding: "8px 10px", textAlign: "center" }}>Discrepancies</th>
                  <th style={{ padding: "8px 10px", textAlign: "center" }}>Net Accepted</th>
                  <th style={{ padding: "8px 10px", textAlign: "right" }}>Unit Cost</th>
                  <th style={{ padding: "8px 10px", textAlign: "right" }}>Total Value</th>
                </tr>
              </thead>
              <tbody>
                {receipt.items.map((item, idx) => {
                  const totalArrived = item.quantityReceived + (item.quantityRejected ?? 0);
                  const netAccepted = item.quantityReceived;
                  const lineTotal = netAccepted * (item.unitCost ?? 0);
                  const hasDiscrepancies = item.quantityRejected > 0;

                  return (
                    <tr key={item.lineItemId || idx} style={{ borderBottom: "1px solid #e2e8f0" }}>
                      <td style={{ padding: "8px 10px", textAlign: "center", color: "#64748b" }}>
                        {idx + 1}
                      </td>
                      <td style={{ padding: "8px 10px" }}>
                        <div style={{ fontWeight: 700, color: "#0f172a" }}>
                          {item.productTitle || "Product Item"}
                        </div>
                        <div style={{ fontSize: 11, color: "#64748b" }}>
                          SKU: <strong>{item.sku || "N/A"}</strong>
                          {item.variantTitle && item.variantTitle !== "Default Title" ? ` • ${item.variantTitle}` : ""}
                          {item.locationName ? ` • Loc: ${item.locationName}` : ""}
                        </div>
                        {item.rejectionNote && (
                          <div style={{ fontSize: 10.5, color: "#dc2626", fontStyle: "italic", marginTop: 2 }}>
                            Inspection Note: {item.rejectionNote}
                          </div>
                        )}
                      </td>
                      <td style={{ padding: "8px 10px", textAlign: "center", fontWeight: 700, color: "#0f172a" }}>
                        {totalArrived}
                      </td>
                      <td style={{ padding: "8px 10px", textAlign: "center" }}>
                        {hasDiscrepancies ? (
                          <div style={{ display: "inline-flex", flexDirection: "column", gap: 1 }}>
                            <span style={{ color: "#dc2626", fontWeight: 700 }}>
                              {item.quantityRejected} Rejected
                            </span>
                            <span style={{ fontSize: 10, color: "#64748b" }}>
                              {[
                                item.quantityDamaged > 0 ? `${item.quantityDamaged} Damaged` : null,
                                item.quantityDefective > 0 ? `${item.quantityDefective} Defective` : null,
                                item.quantityWrongItem > 0 ? `${item.quantityWrongItem} Wrong` : null,
                                item.quantityMissing > 0 ? `${item.quantityMissing} Missing` : null,
                              ].filter(Boolean).join(", ")}
                            </span>
                          </div>
                        ) : (
                          <span style={{ color: "#166534", fontWeight: 600 }}>0 None</span>
                        )}
                      </td>
                      <td style={{ padding: "8px 10px", textAlign: "center", fontWeight: 700, color: "#15803d" }}>
                        {netAccepted}
                      </td>
                      <td style={{ padding: "8px 10px", textAlign: "right", color: "#334155" }}>
                        {item.unitCost != null ? formatMoney(item.unitCost, currency ?? "USD") : "—"}
                      </td>
                      <td style={{ padding: "8px 10px", textAlign: "right", fontWeight: 700, color: "#0f172a" }}>
                        {formatMoney(lineTotal, currency ?? "USD")}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Totals & Summary Strip */}
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", background: "#f8fafc", padding: "12px 16px", borderRadius: 6, border: "1px solid #cbd5e1", marginBottom: 24 }}>
            <div style={{ display: "flex", gap: 20 }}>
              <div>
                <div style={{ fontSize: 11, color: "#64748b", textTransform: "uppercase" }}>Batch Received</div>
                <div style={{ fontSize: 16, fontWeight: 800, color: "#0f172a" }}>{receipt.totalUnitsReceived} units</div>
              </div>
              <div>
                <div style={{ fontSize: 11, color: "#64748b", textTransform: "uppercase" }}>Batch Discrepancies</div>
                <div style={{ fontSize: 16, fontWeight: 800, color: receipt.totalUnitsRejected > 0 ? "#dc2626" : "#166534" }}>
                  {receipt.totalUnitsRejected} rejected
                </div>
              </div>
            </div>

            <div style={{ textAlign: "right" }}>
              <div style={{ fontSize: 11, color: "#64748b", textTransform: "uppercase" }}>Batch Invoiced Value</div>
              <div style={{ fontSize: 18, fontWeight: 800, color: "#1e3a8a" }}>
                {formatMoney(totalValue, currency ?? "USD")}
              </div>
            </div>
          </div>

          {/* Official Signatures Box */}
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 30, paddingTop: 10, borderTop: "1px dashed #cbd5e1" }}>
            <div>
              <div style={{ fontSize: 11, fontWeight: 700, color: "#475569", marginBottom: 35 }}>
                Received & Inspected By:
              </div>
              <div style={{ borderBottom: "1px solid #475569", width: "85%", marginBottom: 4 }} />
              <div style={{ fontSize: 11, color: "#64748b" }}>
                Signature & Date • {receipt.receivedBy || "Warehouse Staff"}
              </div>
            </div>

            <div>
              <div style={{ fontSize: 11, fontWeight: 700, color: "#475569", marginBottom: 35 }}>
                Authorized Manager Approval:
              </div>
              <div style={{ borderBottom: "1px solid #475569", width: "85%", marginBottom: 4 }} />
              <div style={{ fontSize: 11, color: "#64748b" }}>
                Signature & Date • Stockly Verified
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Print Stylesheet */}
      <style
        dangerouslySetInnerHTML={{
          __html: `
            @media print {
              html, body {
                width: 100% !important;
                height: auto !important;
                margin: 0 !important;
                padding: 0 !important;
                overflow: visible !important;
                background: #fff !important;
                color: #000 !important;
              }
              body * {
                visibility: hidden !important;
              }
              .stockly-grn-modal-overlay,
              .stockly-grn-modal-dialog {
                position: static !important;
                overflow: visible !important;
                max-height: none !important;
                max-width: 100% !important;
                width: 100% !important;
                box-shadow: none !important;
                border: none !important;
                background: transparent !important;
                padding: 0 !important;
                margin: 0 !important;
                display: block !important;
              }
              .stockly-grn-action-bar {
                display: none !important;
              }
              #stockly-grn-document-area,
              #stockly-grn-document-area * {
                visibility: visible !important;
              }
              #stockly-grn-document-area {
                position: relative !important;
                left: 0 !important;
                top: 0 !important;
                width: 100% !important;
                max-width: 100% !important;
                box-sizing: border-box !important;
                margin: 0 !important;
                padding: 0 !important;
                overflow: visible !important;
                background: #fff !important;
              }
              #stockly-grn-document-area table {
                width: 100% !important;
                table-layout: auto !important;
                box-sizing: border-box !important;
              }
              #stockly-grn-document-area th,
              #stockly-grn-document-area td {
                box-sizing: border-box !important;
              }
              @page {
                size: portrait;
                margin: 10mm 12mm;
              }
            }
          `,
        }}
      />
    </div>
  );
}
