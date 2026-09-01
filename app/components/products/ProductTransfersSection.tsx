import { Link } from "react-router";
import type { ProductTransferRow } from "../../lib/product-detail.server";
import { TransferStatusBadge } from "../transfers/TransferList";

export function ProductTransfersSection({
  transfers,
  loading = false,
  onOpenTransferModal,
}: {
  transfers: ProductTransferRow[];
  loading?: boolean;
  onOpenTransferModal: () => void;
}) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {transfers.length === 0 ? (
        <div
          style={{
            background: "#fff",
            border: "1px solid #e5e7eb",
            borderRadius: 10,
            padding: "24px 20px",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            flexWrap: "wrap",
            gap: 16,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
            <div
              style={{
                width: 40,
                height: 40,
                borderRadius: 8,
                background: "#eff6ff",
                border: "1px solid #bfdbfe",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                fontSize: 20,
                flexShrink: 0,
              }}
            >
              🚚
            </div>
            <div>
              <div style={{ fontWeight: 700, color: "#0f172a", fontSize: 14 }}>
                Multi-Location Inventory Transfer
              </div>
              <p style={{ margin: "2px 0 0", fontSize: 13, color: "#64748b", lineHeight: 1.4 }}>
                Move this product's stock between your warehouses (e.g. China to local store) and track shipment progress.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={onOpenTransferModal}
            style={{
              padding: "8px 16px",
              borderRadius: 8,
              border: "none",
              background: loading ? "#9ca3af" : "#0f172a",
              color: "#fff",
              cursor: loading ? "not-allowed" : "pointer",
              fontSize: 13,
              fontWeight: 600,
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              whiteSpace: "nowrap",
            }}
          >
            ＋ Transfer Stock
          </button>
        </div>
      ) : (
        <div style={{ background: "#fff", border: "1px solid #e5e7eb", borderRadius: 10, overflow: "hidden" }}>
          <div style={{ padding: "14px 18px", borderBottom: "1px solid #f1f5f9", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span style={{ fontSize: 13, fontWeight: 700, color: "#1e293b" }}>
              Active Transfers ({transfers.length})
            </span>
            <button
              type="button"
              disabled={loading}
              onClick={onOpenTransferModal}
              style={{
                padding: "6px 12px",
                borderRadius: 6,
                border: "1px solid #cbd5e1",
                background: "#fff",
                color: "#1e293b",
                cursor: loading ? "not-allowed" : "pointer",
                fontSize: 12,
                fontWeight: 600,
              }}
            >
              ＋ New Transfer
            </button>
          </div>

          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13, textAlign: "left" }}>
            <thead>
              <tr style={{ background: "#f8fafc", borderBottom: "1px solid #e2e8f0", color: "#64748b", fontSize: 11, fontWeight: 600, textTransform: "uppercase" }}>
                <th style={{ padding: "10px 14px" }}>Transfer #</th>
                <th style={{ padding: "10px 14px" }}>Route</th>
                <th style={{ padding: "10px 14px", textAlign: "right" }}>Transferred</th>
                <th style={{ padding: "10px 14px", textAlign: "right" }}>Received</th>
                <th style={{ padding: "10px 14px" }}>Status</th>
                <th style={{ padding: "10px 14px" }}>Tracking</th>
              </tr>
            </thead>
            <tbody>
              {transfers.map((t) => (
                <tr key={t.id} style={{ borderBottom: "1px solid #f1f5f9" }}>
                  <td style={{ padding: "10px 14px" }}>
                    <Link
                      to={`/app/transfers/${t.id}`}
                      style={{ fontWeight: 700, color: "#2563eb", textDecoration: "none" }}
                    >
                      {t.transferNumber}
                    </Link>
                  </td>

                  <td style={{ padding: "10px 14px" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 4, color: "#334155" }}>
                      <span>{t.originLocationName}</span>
                      <span style={{ color: "#94a3b8" }}>➔</span>
                      <span>{t.destinationLocationName}</span>
                    </div>
                  </td>

                  <td style={{ padding: "10px 14px", textAlign: "right", fontWeight: 600, color: "#1e293b" }}>
                    {t.quantityTransfer}
                  </td>

                  <td style={{ padding: "10px 14px", textAlign: "right", color: t.quantityReceived > 0 ? "#059669" : "#94a3b8", fontWeight: 600 }}>
                    {t.quantityReceived}
                  </td>

                  <td style={{ padding: "10px 14px" }}>
                    <TransferStatusBadge status={t.status} />
                  </td>

                  <td style={{ padding: "10px 14px" }}>
                    {t.trackingNumber ? (
                      t.trackingUrl ? (
                        <a
                          href={t.trackingUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          style={{ fontSize: 12, color: "#2563eb", fontWeight: 600, textDecoration: "none" }}
                        >
                          {t.trackingNumber} ↗
                        </a>
                      ) : (
                        <span style={{ fontSize: 12, color: "#334155" }}>{t.trackingNumber}</span>
                      )
                    ) : (
                      <span style={{ color: "#94a3b8" }}>—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
