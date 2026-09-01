import { useState } from "react";
import { Link } from "react-router";
import type { TransferStatus } from "@prisma/client";

export type TransferSummary = {
  id: string;
  transferNumber: string;
  status: TransferStatus;
  transferType?: string;
  originLocationName: string;
  destinationLocationName: string;
  carrier: string | null;
  trackingNumber: string | null;
  trackingUrl: string | null;
  expectedArrivalAt: string | null;
  shippedAt: string | null;
  receivedAt: string | null;
  createdAt: string;
  orderNames?: string[];
  lineItems: Array<{
    id: string;
    productTitle: string | null;
    orderName?: string | null;
    quantityTransfer: number;
    quantityReceived: number;
  }>;
};

export type TransferStats = {
  all: number;
  draft: number;
  in_transit: number;
  partially_received: number;
  completed: number;
  cancelled: number;
};

export function TransferStatusBadge({ status }: { status: TransferStatus }) {
  switch (status) {
    case "draft":
      return (
        <span style={{ display: "inline-flex", alignItems: "center", gap: 4, padding: "2px 8px", borderRadius: 12, fontSize: 11, fontWeight: 600, background: "#f1f5f9", color: "#475569", border: "1px solid #e2e8f0" }}>
          <span>📝</span> Draft
        </span>
      );
    case "in_transit":
      return (
        <span style={{ display: "inline-flex", alignItems: "center", gap: 4, padding: "2px 8px", borderRadius: 12, fontSize: 11, fontWeight: 600, background: "#eff6ff", color: "#1d4ed8", border: "1px solid #bfdbfe" }}>
          <span>🚚</span> In Transit
        </span>
      );
    case "partially_received":
      return (
        <span style={{ display: "inline-flex", alignItems: "center", gap: 4, padding: "2px 8px", borderRadius: 12, fontSize: 11, fontWeight: 600, background: "#fffbeb", color: "#b45309", border: "1px solid #fde68a" }}>
          <span>⏳</span> Partially Received
        </span>
      );
    case "completed":
      return (
        <span style={{ display: "inline-flex", alignItems: "center", gap: 4, padding: "2px 8px", borderRadius: 12, fontSize: 11, fontWeight: 600, background: "#ecfdf5", color: "#047857", border: "1px solid #a7f3d0" }}>
          <span>✓</span> Completed
        </span>
      );
    case "cancelled":
      return (
        <span style={{ display: "inline-flex", alignItems: "center", gap: 4, padding: "2px 8px", borderRadius: 12, fontSize: 11, fontWeight: 600, background: "#fef2f2", color: "#b91c1c", border: "1px solid #fecaca" }}>
          <span>✕</span> Cancelled
        </span>
      );
    default:
      return <span style={{ fontSize: 12, color: "#64748b" }}>{status}</span>;
  }
}

export function TransferList({
  transfers,
  stats,
  onCreateClick,
}: {
  transfers: TransferSummary[];
  stats: TransferStats;
  onCreateClick: () => void;
}) {
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");

  const filteredTransfers = transfers.filter((t) => {
    if (statusFilter !== "all" && t.status !== statusFilter) return false;
    if (!search.trim()) return true;
    const q = search.toLowerCase().trim();
    return (
      t.transferNumber.toLowerCase().includes(q) ||
      t.originLocationName.toLowerCase().includes(q) ||
      t.destinationLocationName.toLowerCase().includes(q) ||
      (t.trackingNumber && t.trackingNumber.toLowerCase().includes(q)) ||
      (t.carrier && t.carrier.toLowerCase().includes(q))
    );
  });

  return (
    <div style={{ maxWidth: 1200, margin: "0 auto", padding: "20px 24px" }}>
      {/* Top Header */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 20 }}>
        <div>
          <h1 style={{ fontSize: 22, fontWeight: 700, color: "#0f172a", margin: "0 0 4px 0" }}>
            Inventory Transfers
          </h1>
          <p style={{ fontSize: 13, color: "#64748b", margin: 0 }}>
            Track and manage warehouse-to-store and cross-location stock movements with live tracking.
          </p>
        </div>
        <button
          type="button"
          onClick={onCreateClick}
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 6,
            padding: "9px 18px",
            borderRadius: 8,
            border: "none",
            background: "#0f172a",
            color: "#fff",
            fontSize: 13,
            fontWeight: 600,
            cursor: "pointer",
            boxShadow: "0 1px 2px rgba(0, 0, 0, 0.05)",
          }}
        >
          ＋ Create Transfer
        </button>
      </div>

      {/* Stat Metric Cards */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 14, marginBottom: 20 }}>
        <div
          onClick={() => setStatusFilter("all")}
          style={{
            background: "#fff",
            border: statusFilter === "all" ? "2px solid #0f172a" : "1px solid #e2e8f0",
            borderRadius: 10,
            padding: "14px 16px",
            cursor: "pointer",
          }}
        >
          <div style={{ fontSize: 11, fontWeight: 600, color: "#64748b", textTransform: "uppercase" }}>Total Transfers</div>
          <div style={{ fontSize: 22, fontWeight: 700, color: "#0f172a", marginTop: 4 }}>{stats.all}</div>
        </div>

        <div
          onClick={() => setStatusFilter("in_transit")}
          style={{
            background: "#fff",
            border: statusFilter === "in_transit" ? "2px solid #2563eb" : "1px solid #e2e8f0",
            borderRadius: 10,
            padding: "14px 16px",
            cursor: "pointer",
          }}
        >
          <div style={{ fontSize: 11, fontWeight: 600, color: "#2563eb", textTransform: "uppercase" }}>🚚 In Transit</div>
          <div style={{ fontSize: 22, fontWeight: 700, color: "#1d4ed8", marginTop: 4 }}>{stats.in_transit}</div>
        </div>

        <div
          onClick={() => setStatusFilter("draft")}
          style={{
            background: "#fff",
            border: statusFilter === "draft" ? "2px solid #64748b" : "1px solid #e2e8f0",
            borderRadius: 10,
            padding: "14px 16px",
            cursor: "pointer",
          }}
        >
          <div style={{ fontSize: 11, fontWeight: 600, color: "#64748b", textTransform: "uppercase" }}>📝 Drafts</div>
          <div style={{ fontSize: 22, fontWeight: 700, color: "#475569", marginTop: 4 }}>{stats.draft}</div>
        </div>

        <div
          onClick={() => setStatusFilter("partially_received")}
          style={{
            background: "#fff",
            border: statusFilter === "partially_received" ? "2px solid #d97706" : "1px solid #e2e8f0",
            borderRadius: 10,
            padding: "14px 16px",
            cursor: "pointer",
          }}
        >
          <div style={{ fontSize: 11, fontWeight: 600, color: "#d97706", textTransform: "uppercase" }}>⏳ Part Received</div>
          <div style={{ fontSize: 22, fontWeight: 700, color: "#b45309", marginTop: 4 }}>{stats.partially_received}</div>
        </div>

        <div
          onClick={() => setStatusFilter("completed")}
          style={{
            background: "#fff",
            border: statusFilter === "completed" ? "2px solid #059669" : "1px solid #e2e8f0",
            borderRadius: 10,
            padding: "14px 16px",
            cursor: "pointer",
          }}
        >
          <div style={{ fontSize: 11, fontWeight: 600, color: "#059669", textTransform: "uppercase" }}>✓ Completed</div>
          <div style={{ fontSize: 22, fontWeight: 700, color: "#047857", marginTop: 4 }}>{stats.completed}</div>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div style={{ display: "flex", gap: 12, marginBottom: 16 }}>
        <input
          type="text"
          placeholder="Search by transfer #, carrier, tracking #, or locations…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          style={{
            flex: 1,
            border: "1px solid #cbd5e1",
            borderRadius: 8,
            padding: "8px 14px",
            fontSize: 13,
            background: "#fff",
          }}
        />
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          style={{
            border: "1px solid #cbd5e1",
            borderRadius: 8,
            padding: "8px 14px",
            fontSize: 13,
            background: "#fff",
            color: "#334155",
          }}
        >
          <option value="all">All Statuses ({stats.all})</option>
          <option value="in_transit">In Transit ({stats.in_transit})</option>
          <option value="draft">Draft ({stats.draft})</option>
          <option value="partially_received">Partially Received ({stats.partially_received})</option>
          <option value="completed">Completed ({stats.completed})</option>
          <option value="cancelled">Cancelled ({stats.cancelled})</option>
        </select>
      </div>

      {/* Table */}
      {filteredTransfers.length === 0 ? (
        <div
          style={{
            background: "#fff",
            border: "1px solid #e2e8f0",
            borderRadius: 10,
            padding: "48px 24px",
            textAlign: "center",
          }}
        >
          <span style={{ fontSize: 32, display: "block", marginBottom: 10 }}>🚚</span>
          <h3 style={{ margin: "0 0 6px 0", fontSize: 16, fontWeight: 700, color: "#1e293b" }}>
            {transfers.length === 0 ? "No inventory transfers created yet" : "No matching transfers found"}
          </h3>
          <p style={{ margin: "0 0 16px 0", fontSize: 13, color: "#64748b" }}>
            {transfers.length === 0
              ? "Start moving stock between your store warehouses and tracking shipments in real-time."
              : "Try adjusting your search query or status filter."}
          </p>
          {transfers.length === 0 && (
            <button
              type="button"
              onClick={onCreateClick}
              style={{
                padding: "8px 18px",
                borderRadius: 6,
                border: "none",
                background: "#0f172a",
                color: "#fff",
                fontSize: 13,
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              ＋ Create Transfer
            </button>
          )}
        </div>
      ) : (
        <div style={{ background: "#fff", border: "1px solid #e2e8f0", borderRadius: 10, overflow: "hidden" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13, textAlign: "left" }}>
            <thead>
              <tr style={{ background: "#f8fafc", borderBottom: "1px solid #e2e8f0", color: "#64748b", fontSize: 11, fontWeight: 600, textTransform: "uppercase" }}>
                <th style={{ padding: "12px 16px" }}>Transfer #</th>
                <th style={{ padding: "12px 16px" }}>Route</th>
                <th style={{ padding: "12px 16px" }}>Items & Receipt Progress</th>
                <th style={{ padding: "12px 16px" }}>Tracking & Carrier</th>
                <th style={{ padding: "12px 16px" }}>Status</th>
                <th style={{ padding: "12px 16px", textAlign: "right" }}>Date</th>
              </tr>
            </thead>
            <tbody>
              {filteredTransfers.map((t) => {
                const totalTransfer = t.lineItems.reduce((s, i) => s + i.quantityTransfer, 0);
                const totalReceived = t.lineItems.reduce((s, i) => s + i.quantityReceived, 0);
                const pct = totalTransfer > 0 ? Math.min(100, Math.round((totalReceived / totalTransfer) * 100)) : 0;

                return (
                  <tr key={t.id} style={{ borderBottom: "1px solid #f1f5f9" }}>
                    <td style={{ padding: "12px 16px" }}>
                      <Link
                        to={`/app/transfers/${t.id}`}
                        style={{
                          fontWeight: 700,
                          color: "#2563eb",
                          textDecoration: "none",
                          fontSize: 13,
                        }}
                      >
                        {t.transferNumber}
                      </Link>
                      <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 3 }}>
                        <span style={{ fontSize: 11, color: "#94a3b8" }}>
                          {t.lineItems.length} {t.lineItems.length === 1 ? "line" : "lines"}
                        </span>
                        {t.orderNames && t.orderNames.length > 0 && (
                          <span style={{ fontSize: 10, fontWeight: 700, background: "#dbeafe", color: "#1e40af", padding: "1px 5px", borderRadius: 8 }}>
                            🛍️ {t.orderNames.length} {t.orderNames.length === 1 ? "Order" : "Orders"}
                          </span>
                        )}
                      </div>
                    </td>

                    <td style={{ padding: "12px 16px" }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, fontWeight: 600, color: "#1e293b" }}>
                        <span>{t.originLocationName}</span>
                        <span style={{ color: "#94a3b8" }}>➔</span>
                        <span>{t.destinationLocationName}</span>
                      </div>
                    </td>

                    <td style={{ padding: "12px 16px" }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        <div style={{ flex: 1, maxWidth: 100, height: 6, background: "#f1f5f9", borderRadius: 3, overflow: "hidden" }}>
                          <div
                            style={{
                              width: `${pct}%`,
                              height: "100%",
                              background: pct === 100 ? "#059669" : "#2563eb",
                              borderRadius: 3,
                            }}
                          />
                        </div>
                        <span style={{ fontSize: 12, fontWeight: 500, color: "#475569" }}>
                          {totalReceived} / {totalTransfer} received ({pct}%)
                        </span>
                      </div>
                    </td>

                    <td style={{ padding: "12px 16px" }}>
                      {t.trackingNumber ? (
                        <div>
                          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                            <span style={{ fontSize: 11, fontWeight: 600, background: "#f1f5f9", color: "#475569", padding: "1px 6px", borderRadius: 4 }}>
                              {t.carrier || "17TRACK"}
                            </span>
                            {t.trackingUrl ? (
                              <a
                                href={t.trackingUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                style={{
                                  fontSize: 12,
                                  color: "#2563eb",
                                  fontWeight: 600,
                                  textDecoration: "none",
                                }}
                              >
                                {t.trackingNumber} ↗
                              </a>
                            ) : (
                              <span style={{ fontSize: 12, color: "#334155" }}>{t.trackingNumber}</span>
                            )}
                          </div>
                          {t.expectedArrivalAt && (
                            <div style={{ fontSize: 11, color: "#94a3b8", marginTop: 2 }}>
                              Est. Arrival: {new Date(t.expectedArrivalAt).toLocaleDateString()}
                            </div>
                          )}
                        </div>
                      ) : (
                        <span style={{ color: "#94a3b8" }}>—</span>
                      )}
                    </td>

                    <td style={{ padding: "12px 16px" }}>
                      <TransferStatusBadge status={t.status} />
                    </td>

                    <td style={{ padding: "12px 16px", textAlign: "right", color: "#64748b", fontSize: 12 }}>
                      {new Date(t.createdAt).toLocaleDateString()}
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
