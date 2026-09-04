import { Fragment } from "react";
import { Link } from "react-router";
import type { ProductRow } from "./ProductEditModal";
import { StockOutBadge } from "./StockOutBadge";
import { SalesVelocityBadge } from "./SalesVelocityBadge";
import { ReorderBadge } from "./ReorderBadge";
import { useProductsStore } from "../../stores/products-store";
import { canUseFeature } from "../../lib/plan-limits";
import { StatusPill } from "../StatusPill";

export const STATUS_STYLE: Record<string, { bg: string; color: string; label: string }> = {
  in_stock: { bg: "#d1fae5", color: "#065f46", label: "In Stock" },
  low_stock: { bg: "#fef3c7", color: "#92400e", label: "Low Stock" },
  out_of_stock: { bg: "#fee2e2", color: "#991b1b", label: "Out of Stock" },
  deactivated: { bg: "#f3f4f6", color: "#374151", label: "Deactivated" },
  requires_upgrade: { bg: "#e0e7ff", color: "#4338ca", label: "Requires Pro" },
  not_tracked: { bg: "#ede9fe", color: "#5b21b6", label: "Not Tracked" },
};

// Shown in place of real rows while loading — reserves the same table
// structure so the layout doesn't jump once data arrives. isTracked: false
// keeps the row's checkbox and Edit action inert (same as a real untracked
// product), since there's nothing real to select or edit yet.
const PLACEHOLDER_ROWS: ProductRow[] = Array.from({ length: 5 }, (_, i) => ({
  id: `skeleton-${i}`,
  productId: `skeleton-${i}`,
  productTitle: "Product name",
  sku: "SKU-0000",
  currentQuantity: 0,
  inventoryStatus: "in_stock",
  isHidden: false,
  isTracked: false,
  monitoringEnabled: false,
  imageUrl: null,
  imageAlt: "",
  shopifyStatus: "ACTIVE",
  inventoryItemId: null,
  stockOutDays: null,
  avgDailySales: null,
  manualDailySales: null,
  expectedRestockDate: null,
  variants: [],
  variantCount: 1,
  variantsAtRiskCount: 0,
}));

function formatUpcomingRestockDate(dateStr?: string | null): string | null {
  if (!dateStr) return null;
  const target = new Date(dateStr + "T00:00:00");
  if (isNaN(target.getTime())) return null;

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  // If date is in the past, do not display it as an upcoming restock promise
  if (target < today) return null;

  const currentYear = today.getFullYear();
  const targetYear = target.getFullYear();

  if (targetYear !== currentYear) {
    return target.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  }
  return target.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

export function ProductsTable({
  selectedIds,
  toggleSelect,
  allSelected,
  toggleSelectAll,
  selectableIds,
  expandedProductIds,
  toggleExpandProduct,
}: {
  selectedIds: Set<string>;
  toggleSelect: (productId: string) => void;
  allSelected: boolean;
  toggleSelectAll: () => void;
  selectableIds: string[];
  expandedProductIds: Set<string>;
  toggleExpandProduct: (productId: string) => void;
}) {
  const loading = useProductsStore((s) => s.data === null);
  const products = useProductsStore((s) => s.data?.products) ?? [];
  const filter = useProductsStore((s) => s.filter);
  const supplierLeadTimeDays = useProductsStore((s) => s.data?.supplierLeadTimeDays) ?? 7;
  const plan = useProductsStore((s) => s.data?.plan) ?? "basic";
  const showSupplierColumn = canUseFeature(plan, "purchaseOrders");

  if (!loading && products.length === 0) {
    return (
      <div style={{ textAlign: "center", padding: "40px 20px", color: "#6b7280" }}>
        <p style={{ fontSize: 16, marginBottom: 8 }}>No products found.</p>
        <p style={{ fontSize: 14 }}>
          {filter === "not_tracked"
            ? "All products have been synced and are tracked."
            : filter === "dead_stock"
            ? "No dead stock right now — nice."
            : "Click Sync Products to import your Shopify inventory."}
        </p>
      </div>
    );
  }

  const rows: ProductRow[] = loading ? PLACEHOLDER_ROWS : products;

  return (
    <div style={{ overflowX: "auto" }}>
      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
        <thead>
          <tr style={{ borderBottom: "2px solid #e5e7eb" }}>
            <th style={{ padding: "8px 8px 8px 12px", width: 32 }}>
              <input
                type="checkbox"
                checked={allSelected}
                onChange={toggleSelectAll}
                disabled={selectableIds.length === 0}
                aria-label="Select all"
                style={{ cursor: selectableIds.length === 0 ? "not-allowed" : "pointer" }}
              />
            </th>
            {[
              { label: "Product" },
              { label: "Quantity" },
              { label: "Status", width: 90 },
              { label: "Sales Velocity" },
              { label: "Days Left" },
              { label: "Reorder By" },
              ...(showSupplierColumn ? [{ label: "Supplier" }] : []),
              { label: "Action" },
            ].map(({ label, width }) => (
              <th key={label} style={{ textAlign: "left", padding: "8px 12px", fontWeight: 600, color: "#374151", whiteSpace: "nowrap", ...(width ? { width, minWidth: width } : {}) }}>
                {label === "Product" ? (
                  <div style={{ display: "flex", justifyContent: "flex-start", alignItems: "center", gap: 10 }}>
                    <span style={{ width: 10, flexShrink: 0 }} />
                    <span>{label}</span>
                  </div>
                ) : label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((p: ProductRow) => {
            const s = STATUS_STYLE[p.inventoryStatus ?? "not_tracked"] ?? STATUS_STYLE.not_tracked;
            const isNotTracked = p.inventoryStatus === "not_tracked";
            const hasVariants = (p.variantCount ?? 0) > 1;
            const isExpanded = expandedProductIds.has(p.productId);
            const mixedVariants = hasVariants && (p.variantsAtRiskCount ?? 0) > 0 && (p.variantsAtRiskCount ?? 0) < (p.variantCount ?? 0);
            const formattedRestockDate = formatUpcomingRestockDate(p.expectedRestockDate);
            return (
              <Fragment key={p.id}>
              <tr style={{ borderBottom: isExpanded ? "none" : "1px solid #f3f4f6", opacity: isNotTracked ? 0.8 : 1 }}>
                <td style={{ padding: "10px 8px 10px 12px", width: 32 }}>
                  <input
                    type="checkbox"
                    checked={selectedIds.has(p.productId)}
                    onChange={() => toggleSelect(p.productId)}
                    disabled={loading || !p.isTracked}
                    aria-label={`Select ${p.productTitle}`}
                    style={{ cursor: loading || !p.isTracked ? "not-allowed" : "pointer" }}
                  />
                </td>
                <td style={{ padding: "10px 12px" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                    {hasVariants ? (
                      <button
                        type="button"
                        onClick={() => toggleExpandProduct(p.productId)}
                        aria-label={isExpanded ? "Collapse variants" : "Expand variants"}
                        style={{ background: "none", border: "none", cursor: "pointer", padding: 2, color: "#6b7280", flexShrink: 0, transform: isExpanded ? "rotate(90deg)" : "none", transition: "transform .15s" }}
                      >
                        ▸
                      </button>
                    ) : (
                      <span style={{ width: 10, flexShrink: 0 }} />
                    )}
                    {loading ? (
                      <div className="skeleton-text" style={{ width: 40, height: 40, borderRadius: 6, flexShrink: 0 }} />
                    ) : p.imageUrl ? (
                      <img
                        src={p.imageUrl}
                        alt={p.imageAlt}
                        width={40}
                        height={40}
                        loading="lazy"
                        style={{ width: 40, height: 40, aspectRatio: "1 / 1", borderRadius: 6, objectFit: "cover", border: "1px solid #e5e7eb", flexShrink: 0 }}
                      />
                    ) : (
                      <div style={{ width: 40, height: 40, borderRadius: 6, background: "#f3f4f6", border: "1px solid #e5e7eb", flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center", color: "#9ca3af", fontSize: 18 }}>
                        ▢
                      </div>
                    )}
                    {!loading && p.isTracked ? (
                      <Link to={`/app/products/${p.productId}`} style={{ fontWeight: 500, color: "#111827", textDecoration: "none" }}>
                        {p.productTitle ?? "—"}
                      </Link>
                    ) : (
                      <span className={loading ? "skeleton-text" : undefined} style={{ fontWeight: 500 }}>{p.productTitle ?? "—"}</span>
                    )}
                  </div>
                </td>
                <td style={{ padding: "10px 12px", fontWeight: 600, color: isNotTracked ? "#9ca3af" : p.inventoryStatus === "out_of_stock" ? "#dc2626" : p.inventoryStatus === "low_stock" ? "#d97706" : "#059669" }}>
                  <span className={loading ? "skeleton-text" : undefined}>{isNotTracked ? "—" : p.currentQuantity}</span>
                </td>
                <td style={{ padding: "10px 12px", width: 90, minWidth: 90 }}>
                  {mixedVariants ? (
                    <StatusPill className={loading ? "skeleton-text" : undefined} label={`${p.variantsAtRiskCount} of ${p.variantCount} low`} bg={s.bg} color={s.color} />
                  ) : (
                    <StatusPill className={loading ? "skeleton-text" : undefined} label={s.label} bg={s.bg} color={s.color} />
                  )}
                </td>
                <td style={{ padding: "10px 12px" }}>
                  <span className={loading ? "skeleton-text" : undefined}>
                    <SalesVelocityBadge unitsPerDay={p.isTracked ? (p.avgDailySales ?? null) : null} isManual={!!p.manualDailySales} />
                  </span>
                </td>
                <td style={{ padding: "10px 12px" }}>
                  <span className={loading ? "skeleton-text" : undefined}>
                    <StockOutBadge days={p.isTracked ? (p.stockOutDays ?? null) : null} isManual={!!p.manualDailySales} />
                  </span>
                  {formattedRestockDate && (
                    <div style={{ fontSize: 11, color: "#059669", fontWeight: 500, marginTop: 3 }}>
                      Back: {formattedRestockDate}
                    </div>
                  )}
                </td>
                <td style={{ padding: "10px 12px" }}>
                  <span className={loading ? "skeleton-text" : undefined}>
                    <ReorderBadge days={p.isTracked ? (p.stockOutDays ?? null) : null} leadTime={supplierLeadTimeDays ?? 7} isOutOfStock={p.isTracked && p.inventoryStatus === "out_of_stock"} />
                  </span>
                </td>
                {showSupplierColumn && (
                  <td style={{ padding: "10px 12px", color: p.supplierName ? "#374151" : "#9ca3af" }}>
                    <span className={loading ? "skeleton-text" : undefined}>{p.supplierName ?? "—"}</span>
                  </td>
                )}
                <td style={{ padding: "10px 12px" }}>
                  {(() => {
                    const disabled = loading || p.inventoryStatus === "requires_upgrade";
                    const editStyle = {
                      background: "none", border: "1px solid #e5e7eb", borderRadius: 6, padding: "5px 8px",
                      cursor: disabled ? "not-allowed" : "pointer",
                      color: p.inventoryStatus === "requires_upgrade" ? "#9ca3af" : "#374151",
                      opacity: disabled ? 0.6 : 1,
                      display: "inline-flex", alignItems: "center", gap: 4, fontSize: 13, textDecoration: "none",
                    } as const;
                    const icon = (
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
                        <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
                      </svg>
                    );
                    const title = p.inventoryStatus === "requires_upgrade" ? "Upgrade to Pro to edit this product" : "Edit product";
                    return disabled ? (
                      <span title={title} style={editStyle}>{icon}Edit</span>
                    ) : (
                      <Link to={`/app/products/${p.productId}`} title={title} style={editStyle}>{icon}Edit</Link>
                    );
                  })()}
                </td>
              </tr>
              {isExpanded && hasVariants && (
                p.variants?.map((v, vIdx) => {
                  const vs = STATUS_STYLE[v.inventoryStatus] ?? STATUS_STYLE.not_tracked;
                  const vRestock = formatUpcomingRestockDate(v.expectedRestockDate);
                  const isLastVariant = vIdx === (p.variants?.length ?? 0) - 1;
                  return (
                    <tr
                      key={v.id}
                      style={{
                        background: "#f9fafb",
                        borderBottom: isLastVariant ? "1px solid #e5e7eb" : "1px dashed #f0f0f0",
                        fontSize: 13,
                      }}
                    >
                      {/* 1. Checkbox column */}
                      <td style={{ padding: "8px 8px 8px 12px" }} />

                      {/* 2. Product column - indented with arrow */}
                      <td style={{ padding: "8px 12px 8px 44px" }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                          <span style={{ color: "#9ca3af", fontSize: 13 }}>↳</span>
                          <span style={{ fontWeight: 500, color: "#1f2937" }}>
                            {v.variantTitle ?? "Default Title"}
                          </span>
                          {v.sku && (
                            <span style={{ fontSize: 11, color: "#9ca3af", background: "#f3f4f6", padding: "1px 5px", borderRadius: 4 }}>
                              {v.sku}
                            </span>
                          )}
                        </div>
                      </td>

                      {/* 3. Quantity column */}
                      <td style={{ padding: "8px 12px", fontWeight: 600, color: v.inventoryStatus === "out_of_stock" ? "#dc2626" : v.inventoryStatus === "low_stock" ? "#d97706" : "#059669" }}>
                        {v.currentQuantity}
                      </td>

                      {/* 4. Status column */}
                      <td style={{ padding: "8px 12px", width: 90, minWidth: 90 }}>
                        <StatusPill label={vs.label} bg={vs.bg} color={vs.color} size="xs" />
                      </td>

                      {/* 5. Sales Velocity column */}
                      <td style={{ padding: "8px 12px", color: "#9ca3af" }}>
                        —
                      </td>

                      {/* 6. Days Left column */}
                      <td style={{ padding: "8px 12px" }}>
                        <StockOutBadge days={v.stockOutDays ?? null} isManual={!!p.manualDailySales} />
                        {vRestock && (
                          <div style={{ fontSize: 11, color: "#059669", fontWeight: 500, marginTop: 3 }}>
                            Back: {vRestock}
                          </div>
                        )}
                      </td>

                      {/* 7. Reorder By column */}
                      <td style={{ padding: "8px 12px" }}>
                        <ReorderBadge
                          days={v.stockOutDays ?? null}
                          leadTime={supplierLeadTimeDays ?? 7}
                          isOutOfStock={v.inventoryStatus === "out_of_stock"}
                        />
                      </td>

                      {/* 8. Supplier column */}
                      {showSupplierColumn && (
                        <td style={{ padding: "8px 12px", color: "#9ca3af" }}>
                          —
                        </td>
                      )}

                      {/* 9. Action column */}
                      <td style={{ padding: "8px 12px" }} />
                    </tr>
                  );
                })
              )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
