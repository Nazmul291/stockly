import { Link, useFetcher } from "react-router";
import { StatusPill } from "../StatusPill";
import { PO_STATUSES, PO_STATUS_LABELS, type PurchaseOrderStatusValue } from "../../lib/purchase-order-status";
import { PLATFORM_THEME } from "../../lib/platform-orders";

function formatMoney(n: number, curr = "USD"): string {
  const sym = curr === "EUR" ? "€" : curr === "GBP" ? "£" : curr === "JPY" || curr === "CNY" ? "¥" : curr === "BDT" ? "৳" : curr === "INR" ? "₹" : "$";
  return `${sym}${n.toFixed(2)}`;
}

export type PurchaseOrderRow = {
  id: string;
  poNumber: number;
  orderType?: string;
  currency?: string | null;
  platformName?: string | null;
  platformUrl?: string | null;
  supplierName: string;
  status: PurchaseOrderStatusValue;
  lineItemCount: number;
  trackingNumber?: string | null;
  totalCost: number | null;
  createdAt: string;
};

export const STATUS_STYLE: Record<PurchaseOrderRow["status"], { bg: string; color: string; label: string }> = {
  draft: { bg: "#f3f4f6", color: "#374151", label: "Draft" },
  ordered: { bg: "#dbeafe", color: "#1e40af", label: "Ordered" },
  // Indigo: further along than "ordered" (blue) but not yet delivering
  // stock, which is where the amber/green receiving colours start.
  confirmed: { bg: "#e0e7ff", color: "#3730a3", label: "Confirmed" },
  partially_received: { bg: "#fef3c7", color: "#92400e", label: "Partially Received" },
  received: { bg: "#d1fae5", color: "#065f46", label: "Received" },
  cancelled: { bg: "#fee2e2", color: "#991b1b", label: "Cancelled" },
};

const FILTER_TABS = [
  { key: "all", label: "All" },
  ...PO_STATUSES.map((key) => ({ key, label: PO_STATUS_LABELS[key] })),
];

export function PurchaseOrderList({ orders, activeStatus }: { orders: PurchaseOrderRow[]; activeStatus: string }) {
  const cancelFetcher = useFetcher<{ success: boolean; error?: string }>();

  return (
    <div>
      <div style={{ display: "flex", gap: 4, marginBottom: 16, borderBottom: "1px solid #e5e7eb", overflowX: "auto" }}>
        {FILTER_TABS.map((tab) => (
          <Link
            key={tab.key}
            to={tab.key === "all" ? "/app/purchase-orders" : `/app/purchase-orders?status=${tab.key}`}
            style={{
              padding: "8px 14px", fontSize: 13, textDecoration: "none", whiteSpace: "nowrap",
              color: activeStatus === tab.key ? "#111827" : "#6b7280",
              fontWeight: activeStatus === tab.key ? 600 : 400,
              borderBottom: activeStatus === tab.key ? "2px solid #111827" : "2px solid transparent",
            }}
          >
            {tab.label}
          </Link>
        ))}
      </div>

      {cancelFetcher.data && !cancelFetcher.data.success && (
        <div style={{ background: "#fee2e2", border: "1px solid #fca5a5", borderRadius: 6, padding: "10px 14px", marginBottom: 12, color: "#991b1b", fontSize: 13 }}>
          {cancelFetcher.data.error}
        </div>
      )}

      {orders.length === 0 ? (
        <div style={{ textAlign: "center", padding: "40px 20px", color: "#6b7280" }}>
          <p style={{ fontSize: 16, marginBottom: 4 }}>No purchase orders found.</p>
          <p style={{ fontSize: 14 }}>Click &quot;Create Purchase Order&quot; to get started.</p>
        </div>
      ) : (
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
            <thead>
              <tr style={{ borderBottom: "2px solid #e5e7eb" }}>
                {["PO #", "Supplier / Source", "Status", "Items", "Total Cost", "Created", "Actions"].map((label) => (
                  <th key={label} style={{ textAlign: "left", padding: "8px 12px", fontWeight: 600, color: "#374151", whiteSpace: "nowrap" }}>
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {orders.map((po) => {
                const s = STATUS_STYLE[po.status];
                const canCancel = po.status === "draft" || po.status === "ordered";
                const isPlatform = po.orderType === "platform";
                return (
                  <tr key={po.id} style={{ borderBottom: "1px solid #f3f4f6" }}>
                    <td style={{ padding: "10px 12px" }}>
                      <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                        <Link to={`/app/purchase-orders/${po.id}`} style={{ color: "#111827", fontWeight: 600, textDecoration: "none" }}>
                          #{po.poNumber}
                        </Link>
                        {po.trackingNumber && (
                          <span style={{ fontSize: 11, color: "#0284c7", background: "#f0f9ff", border: "1px solid #bae6fd", padding: "1px 6px", borderRadius: 6, fontFamily: "monospace", width: "fit-content" }} title={`Tracking: ${po.trackingNumber}`}>
                            📦 {po.trackingNumber}
                          </span>
                        )}
                      </div>
                    </td>
                    <td style={{ padding: "10px 12px", color: "#374151" }}>
                      {isPlatform ? (
                        <span
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 4,
                            fontSize: 12,
                            fontWeight: 600,
                            padding: "2px 8px",
                            borderRadius: 10,
                            background: PLATFORM_THEME[po.platformName ?? ""]?.bg ?? "#f3f4f6",
                            color: PLATFORM_THEME[po.platformName ?? ""]?.color ?? "#4b5563",
                            border: `1px solid ${PLATFORM_THEME[po.platformName ?? ""]?.border ?? "#e5e7eb"}`,
                          }}
                        >
                          🌐 {po.platformName ?? "Platform"}
                        </span>
                      ) : (
                        <span>{po.supplierName}</span>
                      )}
                    </td>
                    <td style={{ padding: "10px 12px" }}>
                      <StatusPill label={s.label} bg={s.bg} color={s.color} />
                    </td>
                    <td style={{ padding: "10px 12px", color: "#374151" }}>{po.lineItemCount}</td>
                    <td style={{ padding: "10px 12px", color: "#374151" }}>{po.totalCost != null ? formatMoney(po.totalCost, po.currency ?? "USD") : "—"}</td>
                    <td style={{ padding: "10px 12px", color: "#6b7280" }}>{new Date(po.createdAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })}</td>
                    <td style={{ padding: "10px 12px" }}>
                      <div style={{ display: "flex", gap: 8 }}>
                        <Link to={`/app/purchase-orders/${po.id}`} style={{ background: "none", border: "1px solid #e5e7eb", borderRadius: 6, padding: "5px 10px", color: "#374151", fontSize: 13, textDecoration: "none" }}>
                          View
                        </Link>
                        {canCancel && (
                          <button
                            type="button"
                            onClick={() => {
                              if (!window.confirm(`Cancel PO #${po.poNumber}?`)) return;
                              cancelFetcher.submit({ intent: "cancel_po", id: po.id }, { method: "post" });
                            }}
                            disabled={cancelFetcher.state !== "idle"}
                            style={{ background: "none", border: "1px solid #fca5a5", borderRadius: 6, padding: "5px 10px", cursor: cancelFetcher.state !== "idle" ? "not-allowed" : "pointer", color: "#991b1b", fontSize: 13 }}
                          >
                            Cancel
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
