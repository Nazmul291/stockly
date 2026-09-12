import type { ProductRow } from "./ProductEditModal";
import { STATUS_STYLE } from "./ProductsTable";
import { SalesVelocityBadge } from "./SalesVelocityBadge";
import { StockOutBadge } from "./StockOutBadge";
import { StatusPill } from "../StatusPill";

export function ProductDetailHeader({
  product,
  loading = false,
  onOpenAiSupplierModal,
  onSyncProduct,
  isSyncing = false,
  effectiveSalesVelocity,
  effectiveStockOutDays,
}: {
  product: ProductRow;
  loading?: boolean;
  onOpenAiSupplierModal?: () => void;
  onSyncProduct?: () => void;
  isSyncing?: boolean;
  effectiveSalesVelocity?: number | null;
  effectiveStockOutDays?: number | null;
}) {
  const s = STATUS_STYLE[product.inventoryStatus ?? "not_tracked"] ?? STATUS_STYLE.not_tracked;
  const variants = product.variants ?? [];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {/* Top Header Row: "Overview" heading on left, Actions & Status on right */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 12, borderBottom: "1px solid #f1f5f9", paddingBottom: 12 }}>
        <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: "#111827" }}>Overview</h2>

        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          {product.supplierName && (
            <span
              style={{
                fontSize: 12,
                background: "#f3f4f6",
                border: "1px solid #e5e7eb",
                borderRadius: 6,
                padding: "3px 8px",
                color: "#374151",
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
              }}
            >
              🏢 <strong>{product.supplierName}</strong>
            </span>
          )}

          {onSyncProduct && (
            <button
              type="button"
              onClick={onSyncProduct}
              disabled={loading || isSyncing}
              style={{
                background: isSyncing ? "#f8fafc" : "#fff",
                color: isSyncing ? "#64748b" : "#0f172a",
                border: "1px solid #cbd5e1",
                borderRadius: 6,
                padding: "4px 10px",
                fontSize: 12,
                fontWeight: 600,
                cursor: loading || isSyncing ? "not-allowed" : "pointer",
                display: "inline-flex",
                alignItems: "center",
                gap: 5,
                boxShadow: "0 1px 2px rgba(0,0,0,0.05)",
                transition: "all 0.15s ease",
              }}
              title="Re-sync inventory quantities, tracking status, and 30-day sales velocity directly with Shopify"
            >
              <span style={{ display: "inline-block", transform: isSyncing ? "rotate(180deg)" : "none", transition: "transform 0.5s ease" }}>
                🔄
              </span>
              <span>{isSyncing ? "Syncing…" : "Sync with Shopify"}</span>
            </button>
          )}

          {onOpenAiSupplierModal && (
            <button
              type="button"
              onClick={onOpenAiSupplierModal}
              disabled={loading}
              style={{
                background: "linear-gradient(135deg, #6366f1 0%, #4f46e5 100%)",
                color: "#fff",
                border: "none",
                borderRadius: 6,
                padding: "4px 10px",
                fontSize: 12,
                fontWeight: 600,
                cursor: loading ? "not-allowed" : "pointer",
                display: "inline-flex",
                alignItems: "center",
                gap: 5,
                boxShadow: "0 1px 2px rgba(0,0,0,0.05)",
              }}
              title="Detect supplier details from Shopify product metafields using Stockly AI"
            >
              <img src="/stockly-ai-logo.png" alt="Stockly AI" width="14" height="14" style={{ objectFit: "contain" }} />
              <span>AI Detect Supplier</span>
            </button>
          )}

          <StatusPill
            className={loading ? "skeleton-text" : undefined}
            label={s.label}
            bg={loading ? "#f3f4f6" : s.bg}
            color={loading ? "#6b7280" : s.color}
            size="md"
          />
        </div>
      </div>

      {/* Product Row: Image + Title and SKU with full horizontal space */}
      <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
        {loading ? (
          <div className="skeleton-text" style={{ width: 64, height: 64, borderRadius: 8, flexShrink: 0 }} />
        ) : product.imageUrl ? (
          <img
            src={product.imageUrl}
            alt={product.imageAlt}
            width={64}
            height={64}
            style={{ width: 64, height: 64, aspectRatio: "1 / 1", borderRadius: 8, objectFit: "cover", border: "1px solid #e5e7eb", flexShrink: 0 }}
          />
        ) : (
          <div style={{ width: 64, height: 64, borderRadius: 8, background: "#f3f4f6", border: "1px solid #e5e7eb", flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center", color: "#9ca3af", fontSize: 26 }}>
            📦
          </div>
        )}
        <div style={{ flex: 1, minWidth: 0 }}>
          <p className={loading ? "skeleton-text" : undefined} style={{ margin: 0, fontWeight: 700, fontSize: 18, color: "#111827", lineHeight: 1.3 }}>{product.productTitle}</p>
          {product.sku && <p className={loading ? "skeleton-text" : undefined} style={{ margin: "4px 0 0", fontSize: 13, color: "#6b7280", fontFamily: "monospace" }}>SKU: {product.sku}</p>}
        </div>
      </div>

      {variants.length > 1 ? (
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
            <thead>
              <tr style={{ borderBottom: "1px solid #e5e7eb" }}>
                {["Variant", "SKU", "Quantity", "Status"].map((label) => (
                  <th key={label} style={{ textAlign: "left", padding: "6px 8px", fontWeight: 600, color: "#6b7280", fontSize: 12 }}>{label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {variants.map((v) => {
                const vs = STATUS_STYLE[v.inventoryStatus ?? "not_tracked"] ?? STATUS_STYLE.not_tracked;
                return (
                  <tr key={v.id} style={{ borderBottom: "1px solid #f9fafb" }}>
                    <td style={{ padding: "6px 8px" }}>{v.variantTitle ?? "Default"}</td>
                    <td style={{ padding: "6px 8px", color: "#6b7280" }}>{v.sku ?? "—"}</td>
                    <td style={{ padding: "6px 8px", fontWeight: 600 }}>{v.currentQuantity}</td>
                    <td style={{ padding: "6px 8px" }}>
                      <StatusPill label={vs.label} bg={vs.bg} color={vs.color} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div style={{ display: "flex", gap: 24, padding: "12px 14px", background: "#f9fafb", borderRadius: 8, border: "1px solid #e5e7eb" }}>
          <div>
            <p style={{ margin: 0, fontSize: 12, color: "#6b7280" }}>Quantity</p>
            <p className={loading ? "skeleton-text" : undefined} style={{ margin: "2px 0 0", fontWeight: 600, fontSize: 15 }}>{product.currentQuantity}</p>
          </div>
          <div>
            <p style={{ margin: 0, fontSize: 12, color: "#6b7280" }}>Sales Velocity</p>
            <span className={loading ? "skeleton-text" : undefined}>
              <SalesVelocityBadge
                unitsPerDay={product.manualDailySales ? product.manualDailySales : ((effectiveSalesVelocity !== undefined ? effectiveSalesVelocity : product.avgDailySales) ?? null)}
                isManual={!!product.manualDailySales}
              />
            </span>
          </div>
          <div>
            <p style={{ margin: 0, fontSize: 12, color: "#6b7280" }}>Days Left</p>
            <span className={loading ? "skeleton-text" : undefined}>
              <StockOutBadge
                days={product.manualDailySales ? (product.stockOutDays ?? null) : ((effectiveStockOutDays !== undefined ? effectiveStockOutDays : product.stockOutDays) ?? null)}
                isManual={!!product.manualDailySales}
              />
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
