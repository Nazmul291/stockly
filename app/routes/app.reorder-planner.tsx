import { useState } from "react";
import type { LoaderFunctionArgs, HeadersFunction } from "react-router";
import { useLoaderData, useNavigate, useRevalidator } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { getCachedSession } from "../lib/shop-cache.server";
import { canUseFeature } from "../lib/plan-limits";
import {
  previewPurchaseOrders,
  getSupervisedReorderGroups,
  getShopLocations,
  type SupplierPreview,
  type SupervisedReorderGroup as SupervisedGroupType,
} from "../lib/purchase-order.server";
import { SuppliersUpsellCard } from "../components/suppliers/SuppliersUpsellCard";
import { ReorderPlannerStatCards } from "../components/reorder-planner/ReorderPlannerStatCards";
import { ReorderPlannerSupplierGroup } from "../components/reorder-planner/ReorderPlannerSupplierGroup";
import { SupervisedReorderGroup } from "../components/reorder-planner/SupervisedReorderGroup";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { admin, session } = await authenticate.admin(request);
  const shop = session.shop;
  const storeSession = await getCachedSession(shop);
  const plan = storeSession?.plan ?? null;
  const canManage = canUseFeature(plan, "reorderPlanner");

  if (!canManage) {
    return {
      canManage: false as const,
      preview: [] as SupplierPreview[],
      supervisedGroups: [] as SupervisedGroupType[],
      suppliers: [] as { id: string; name: string; paymentTerms: string | null }[],
      locations: [] as { id: string; name: string }[],
      suggestedProductsCount: 0,
      avgLeadTimeDays: 0,
      suppliersActive: 0,
      supervisedProductsCount: 0,
      totalNegativeDeficit: 0,
      unassignedSupplierCount: 0,
    };
  }

  const [preview, supervisedGroups, suppliers, locations] = await Promise.all([
    previewPurchaseOrders(shop),
    getSupervisedReorderGroups(shop, admin),
    prisma.supplier.findMany({ where: { shop }, select: { id: true, name: true, paymentTerms: true }, orderBy: { name: "asc" } }),
    getShopLocations(admin).catch(() => []),
  ]);

  // Suggested stats
  const suggestedProductsCount = new Set(preview.flatMap((g) => g.lines.map((l) => l.productId))).size;
  const avgLeadTimeDays = preview.length
    ? Math.round(preview.reduce((sum, g) => sum + g.leadTimeDays, 0) / preview.length)
    : 0;
  const suppliersActive = preview.length;

  // Supervised stats
  const supervisedLines = supervisedGroups.flatMap((g) => g.lines);
  const supervisedProductsCount = new Set(supervisedLines.map((l) => l.productId)).size;
  const totalNegativeDeficit = supervisedLines.reduce((sum, l) => sum + Math.abs(l.currentQuantity), 0);
  const unassignedSupplierCount = supervisedGroups
    .filter((g) => g.isUnassigned)
    .reduce((sum, g) => sum + g.lines.length, 0);

  return {
    canManage: true as const,
    preview,
    supervisedGroups,
    suppliers,
    locations,
    suggestedProductsCount,
    avgLeadTimeDays,
    suppliersActive,
    supervisedProductsCount,
    totalNegativeDeficit,
    unassignedSupplierCount,
  };
};

export default function ReorderPlannerPage() {
  const data = useLoaderData<typeof loader>();
  const revalidator = useRevalidator();
  const [activeTab, setActiveTab] = useState<"suggested" | "supervised">("supervised");

  // Lifted selection & quantity edits across both suggested and supervised lines
  const allLines = [...data.preview.flatMap((g) => g.lines), ...data.supervisedGroups.flatMap((g) => g.lines)];

  const [qtyByVariant, setQtyByVariant] = useState<Record<string, number>>(() =>
    Object.fromEntries(allLines.map((l) => [l.variantId, l.suggestedQuantity])),
  );
  const [checked, setChecked] = useState<Set<string>>(
    () => new Set(allLines.map((l) => l.variantId)),
  );

  const toggleChecked = (variantId: string) => {
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(variantId)) next.delete(variantId); else next.add(variantId);
      return next;
    });
  };
  const updateQty = (variantId: string, value: number) => {
    setQtyByVariant((prev) => ({ ...prev, [variantId]: value }));
  };

  const navigate = useNavigate();
  const [showBulkModal, setShowBulkModal] = useState(false);
  const [bulkLocationId, setBulkLocationId] = useState(data.locations[0]?.id || "");
  const [isDraftingBulk, setIsDraftingBulk] = useState(false);
  const [bulkError, setBulkError] = useState<string | null>(null);

  async function handleConfirmBulkDraft() {
    setIsDraftingBulk(true);
    setBulkError(null);

    try {
      const selectedLocation = data.locations.find((l) => l.id === bulkLocationId);
      const orders = data.preview
        .map((group) => {
          const groupCheckedLines = group.lines.filter((l) => checked.has(l.variantId));
          return {
            supplierId: group.supplierId,
            locationId: bulkLocationId || null,
            locationName: selectedLocation?.name || null,
            lines: groupCheckedLines.map((l) => ({
              variantId: l.variantId,
              quantityOrdered: qtyByVariant[l.variantId] ?? l.suggestedQuantity,
              unitCost: l.unitCost ?? null,
            })),
          };
        })
        .filter((o) => o.lines.length > 0 && o.lines.some((l) => l.quantityOrdered > 0));

      if (orders.length === 0) {
        setBulkError("No checked items with quantity > 0 to reorder.");
        setIsDraftingBulk(false);
        return;
      }

      const res = await fetch("/api/reorder-planner/bulk-create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orders }),
      });
      const resJson = await res.json();

      if (!res.ok || !resJson.success) {
        setBulkError(resJson.error || "Failed to draft purchase orders.");
        setIsDraftingBulk(false);
        return;
      }

      setShowBulkModal(false);
      setIsDraftingBulk(false);
      if (typeof window !== "undefined" && (window as any).shopify?.toast) {
        (window as any).shopify.toast.show(`Successfully drafted ${resJson.count} purchase order(s)!`);
      }
      navigate("/app/purchase-orders?status=draft");
    } catch (err) {
      setBulkError(err instanceof Error ? err.message : "An unexpected error occurred.");
      setIsDraftingBulk(false);
    }
  }

  const handleAssignmentSuccess = () => {
    revalidator.revalidate();
    if (typeof window !== "undefined" && (window as any).shopify?.toast) {
      (window as any).shopify.toast.show("Supplier assigned successfully!");
    }
  };

  if (!data.canManage) {
    return (
      <s-page heading="Reorder Planner" sub-heading="See what needs reordering soon, grouped by supplier">
        <SuppliersUpsellCard />
      </s-page>
    );
  }

  // Active tab totals
  const currentTabLines = activeTab === "suggested"
    ? data.preview.flatMap((g) => g.lines)
    : data.supervisedGroups.flatMap((g) => g.lines);

  const currentTabChecked = currentTabLines.filter((l) => checked.has(l.variantId));
  const totalToReorder = currentTabChecked.reduce((sum, l) => sum + (qtyByVariant[l.variantId] ?? 0), 0);

  return (
    <s-page heading="Reorder Planner" sub-heading="Fulfill negative stock backorders and forecast replenishment">
      {/* Mode / Tab Switcher — Supervised Reorders is First Priority */}
      <div
        style={{
          display: "flex",
          gap: 10,
          background: "#f1f5f9",
          padding: 4,
          borderRadius: 10,
          marginBottom: 20,
          width: "fit-content",
        }}
      >
        <button
          type="button"
          onClick={() => setActiveTab("supervised")}
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 8,
            padding: "8px 18px",
            borderRadius: 8,
            border: "none",
            background: activeTab === "supervised" ? "#fff" : "transparent",
            color: activeTab === "supervised" ? "#991b1b" : "#64748b",
            fontWeight: activeTab === "supervised" ? 700 : 500,
            boxShadow: activeTab === "supervised" ? "0 1px 3px rgba(0,0,0,0.1)" : "none",
            cursor: "pointer",
            fontSize: 14,
            transition: "all 0.15s ease",
          }}
        >
          <span>🚨 Supervised Reorders (Backorders)</span>
          {data.supervisedProductsCount > 0 && (
            <span
              style={{
                fontSize: 11,
                fontWeight: 700,
                background: "#fee2e2",
                color: "#991b1b",
                border: "1px solid #fca5a5",
                padding: "2px 7px",
                borderRadius: 10,
              }}
            >
              {data.supervisedProductsCount}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("suggested")}
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 8,
            padding: "8px 18px",
            borderRadius: 8,
            border: "none",
            background: activeTab === "suggested" ? "#fff" : "transparent",
            color: activeTab === "suggested" ? "#0f172a" : "#64748b",
            fontWeight: activeTab === "suggested" ? 700 : 500,
            boxShadow: activeTab === "suggested" ? "0 1px 3px rgba(0,0,0,0.1)" : "none",
            cursor: "pointer",
            fontSize: 14,
            transition: "all 0.15s ease",
          }}
        >
          <span>📊 Suggested Reorders</span>
          {data.suggestedProductsCount > 0 && (
            <span
              style={{
                fontSize: 11,
                fontWeight: 700,
                background: activeTab === "suggested" ? "#eff6ff" : "#e2e8f0",
                color: activeTab === "suggested" ? "#1d4ed8" : "#475569",
                padding: "2px 7px",
                borderRadius: 10,
              }}
            >
              {data.suggestedProductsCount}
            </span>
          )}
        </button>
      </div>

      {/* Dynamic Stat Cards for Selected Tab */}
      {activeTab === "supervised" ? (
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginBottom: 24 }}>
          <div style={{ flex: 1, minWidth: 140, background: "#fff", border: "1px solid #e5e7eb", borderRadius: 10, padding: "16px 20px" }}>
            <div style={{ fontSize: 26, fontWeight: 700, color: "#b91c1c" }}>{data.totalNegativeDeficit.toLocaleString()} units</div>
            <div style={{ fontSize: 13, color: "#6b7280", marginTop: 2 }}>Total Deficit to Fulfill</div>
          </div>
          <div style={{ flex: 1, minWidth: 140, background: "#fff", border: "1px solid #e5e7eb", borderRadius: 10, padding: "16px 20px" }}>
            <div style={{ fontSize: 26, fontWeight: 700, color: "#c2410c" }}>{data.supervisedProductsCount}</div>
            <div style={{ fontSize: 13, color: "#6b7280", marginTop: 2 }}>Oversold / Backorder Products</div>
          </div>
          <div style={{ flex: 1, minWidth: 140, background: "#fff", border: "1px solid #e5e7eb", borderRadius: 10, padding: "16px 20px" }}>
            <div style={{ fontSize: 26, fontWeight: 700, color: data.unassignedSupplierCount > 0 ? "#ea580c" : "#059669" }}>
              {data.unassignedSupplierCount}
            </div>
            <div style={{ fontSize: 13, color: "#6b7280", marginTop: 2 }}>Unassigned Supplier Items</div>
          </div>
          <div style={{ flex: 1, minWidth: 140, background: "#fff", border: "1px solid #e5e7eb", borderRadius: 10, padding: "16px 20px" }}>
            <div style={{ fontSize: 26, fontWeight: 700, color: "#0f172a" }}>{data.supervisedGroups.length}</div>
            <div style={{ fontSize: 13, color: "#6b7280", marginTop: 2 }}>Fulfillment Groups</div>
          </div>
        </div>
      ) : (
        <ReorderPlannerStatCards
          totalToReorder={totalToReorder}
          productsNeedingReorder={data.suggestedProductsCount}
          avgLeadTimeDays={data.avgLeadTimeDays}
          suppliersActive={data.suppliersActive}
        />
      )}

      {/* Tab 1: Supervised Reorders (Negative Stock / Backorders) */}
      {activeTab === "supervised" && (
        <>
          {data.supervisedGroups.length === 0 ? (
            <div style={{ textAlign: "center", padding: "48px 20px", background: "#fff", border: "1px solid #e5e7eb", borderRadius: 10 }}>
              <div style={{ fontSize: 36, marginBottom: 8 }}>✅</div>
              <p style={{ fontSize: 16, fontWeight: 700, color: "#111827", margin: "0 0 4px" }}>No Negative Stock or Backorders</p>
              <p style={{ fontSize: 13, color: "#6b7280", margin: 0 }}>
                All your tracked product inventory levels are non-negative. Oversold or committed items that exceed on-hand stock will appear here automatically.
              </p>
            </div>
          ) : (
            data.supervisedGroups.map((group, idx) => (
              <SupervisedReorderGroup
                key={group.supplierId ?? `unassigned-${idx}`}
                group={group}
                suppliers={data.suppliers}
                locations={data.locations}
                qtyByVariant={qtyByVariant}
                checked={checked}
                onToggleChecked={toggleChecked}
                onQtyChange={updateQty}
                onAssignmentSuccess={handleAssignmentSuccess}
              />
            ))
          )}
        </>
      )}

      {/* Tab 2: Suggested Reorders (Forecasted) */}
      {activeTab === "suggested" && (
        <>
          {data.preview.length > 0 && (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                background: "linear-gradient(135deg, #0f172a 0%, #1e293b 100%)",
                borderRadius: 10,
                padding: "16px 20px",
                marginBottom: 20,
                color: "#fff",
                boxShadow: "0 4px 12px rgba(15, 23, 42, 0.12)",
                flexWrap: "wrap",
                gap: 14,
              }}
            >
              <div>
                <div style={{ fontSize: 16, fontWeight: 700, display: "flex", alignItems: "center", gap: 8 }}>
                  <span>⚡ 1-Click Auto-Replenish</span>
                  <span
                    style={{
                      fontSize: 11,
                      background: "#2563eb",
                      color: "#fff",
                      padding: "2px 8px",
                      borderRadius: 12,
                      fontWeight: 700,
                    }}
                  >
                    {data.preview.length} Supplier{data.preview.length !== 1 ? "s" : ""}
                  </span>
                </div>
                <div style={{ fontSize: 13, color: "#94a3b8", marginTop: 4 }}>
                  Automatically generate draft purchase orders for all selected restock quantities across {data.preview.length} suppliers in a single transaction.
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  setBulkError(null);
                  setShowBulkModal(true);
                }}
                style={{
                  background: "#2563eb",
                  color: "#fff",
                  border: "none",
                  borderRadius: 8,
                  padding: "10px 22px",
                  fontSize: 13.5,
                  fontWeight: 700,
                  cursor: "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 8,
                  boxShadow: "0 2px 6px rgba(37, 99, 235, 0.4)",
                  transition: "all 0.15s ease",
                }}
              >
                <span>⚡ Auto-Draft All Suggested POs</span>
              </button>
            </div>
          )}

          {data.preview.length === 0 ? (
            <div style={{ textAlign: "center", padding: "40px 20px", color: "#6b7280", background: "#fff", border: "1px solid #e5e7eb", borderRadius: 10 }}>
              <p style={{ fontSize: 16, fontWeight: 600, marginBottom: 8, color: "#111827" }}>Nothing needs reordering right now.</p>
              <p style={{ fontSize: 14, margin: 0 }}>
                Products show up here once they&apos;re low enough to stock out before a fresh order from their supplier would arrive.
              </p>
            </div>
          ) : (
            data.preview.map((group) => (
              <ReorderPlannerSupplierGroup
                key={group.supplierId}
                group={group}
                suppliers={data.suppliers}
                locations={data.locations}
                qtyByVariant={qtyByVariant}
                checked={checked}
                onToggleChecked={toggleChecked}
                onQtyChange={updateQty}
              />
            ))
          )}
        </>
      )}

      {/* Bulk Create POs Confirmation Modal */}
      {showBulkModal && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,0.5)",
            zIndex: 1000,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 16,
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget && !isDraftingBulk) setShowBulkModal(false);
          }}
        >
          <div
            style={{
              background: "#fff",
              borderRadius: 12,
              width: "100%",
              maxWidth: 560,
              boxShadow: "0 20px 60px rgba(0,0,0,0.2)",
              overflow: "hidden",
              display: "flex",
              flexDirection: "column",
            }}
          >
            <div
              style={{
                padding: "18px 24px",
                borderBottom: "1px solid #f1f5f9",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
              }}
            >
              <div>
                <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: "#0f172a" }}>
                  1-Click Auto-Draft Purchase Orders
                </h3>
                <p style={{ margin: "2px 0 0", fontSize: 12.5, color: "#64748b" }}>
                  Review replenishment summary before creating draft POs
                </p>
              </div>
              <button
                type="button"
                disabled={isDraftingBulk}
                onClick={() => setShowBulkModal(false)}
                style={{
                  background: "none",
                  border: "none",
                  fontSize: 20,
                  color: "#94a3b8",
                  cursor: "pointer",
                }}
              >
                ✕
              </button>
            </div>

            <div style={{ padding: "20px 24px", overflowY: "auto", maxHeight: "65vh" }}>
              {bulkError && (
                <div
                  style={{
                    background: "#fee2e2",
                    border: "1px solid #fca5a5",
                    borderRadius: 6,
                    padding: "8px 12px",
                    color: "#991b1b",
                    fontSize: 13,
                    marginBottom: 16,
                  }}
                >
                  {bulkError}
                </div>
              )}

              {/* Summary of suppliers and units to draft */}
              <div style={{ marginBottom: 16 }}>
                <label style={{ display: "block", fontSize: 12, fontWeight: 600, color: "#475569", marginBottom: 6 }}>
                  Orders to Generate ({data.preview.length}):
                </label>
                <div style={{ border: "1px solid #e2e8f0", borderRadius: 8, overflow: "hidden" }}>
                  {data.preview.map((g, idx) => {
                    const groupChecked = g.lines.filter((l) => checked.has(l.variantId));
                    const groupUnits = groupChecked.reduce((sum, l) => sum + (qtyByVariant[l.variantId] ?? 0), 0);
                    return (
                      <div
                        key={g.supplierId}
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          padding: "10px 14px",
                          borderBottom: idx === data.preview.length - 1 ? "none" : "1px solid #f1f5f9",
                          background: idx % 2 === 0 ? "#fff" : "#f8fafc",
                          fontSize: 13,
                        }}
                      >
                        <div>
                          <span style={{ fontWeight: 600, color: "#0f172a" }}>{g.supplierName}</span>
                          <span style={{ fontSize: 12, color: "#64748b", marginLeft: 6 }}>
                            ({groupChecked.length} product{groupChecked.length !== 1 ? "s" : ""})
                          </span>
                        </div>
                        <span style={{ fontWeight: 700, color: "#2563eb" }}>{groupUnits} units</span>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Destination Location Selector */}
              {data.locations.length > 0 && (
                <div style={{ marginBottom: 16 }}>
                  <label style={{ display: "block", fontSize: 12, fontWeight: 600, color: "#475569", marginBottom: 4 }}>
                    Ship-To Destination Warehouse / Location
                  </label>
                  <select
                    value={bulkLocationId}
                    onChange={(e) => setBulkLocationId(e.target.value)}
                    style={{
                      width: "100%",
                      border: "1px solid #cbd5e1",
                      borderRadius: 6,
                      padding: "8px 12px",
                      fontSize: 13,
                      background: "#fff",
                      boxSizing: "border-box",
                    }}
                  >
                    {data.locations.map((loc) => (
                      <option key={loc.id} value={loc.id}>
                        {loc.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <p style={{ margin: 0, fontSize: 12, color: "#64748b" }}>
                All generated purchase orders will be saved as <strong>Drafts</strong> so you can review costs, terms, and notes before placing them with your suppliers.
              </p>
            </div>

            <div
              style={{
                padding: "14px 24px",
                borderTop: "1px solid #f1f5f9",
                background: "#f8fafc",
                display: "flex",
                justifyContent: "flex-end",
                gap: 10,
              }}
            >
              <button
                type="button"
                disabled={isDraftingBulk}
                onClick={() => setShowBulkModal(false)}
                style={{
                  background: "#fff",
                  border: "1px solid #cbd5e1",
                  borderRadius: 6,
                  padding: "8px 16px",
                  fontSize: 13,
                  fontWeight: 600,
                  color: "#475569",
                  cursor: isDraftingBulk ? "not-allowed" : "pointer",
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isDraftingBulk}
                onClick={handleConfirmBulkDraft}
                style={{
                  background: isDraftingBulk ? "#93c5fd" : "#2563eb",
                  border: "none",
                  borderRadius: 6,
                  padding: "8px 18px",
                  fontSize: 13,
                  fontWeight: 700,
                  color: "#fff",
                  cursor: isDraftingBulk ? "not-allowed" : "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6,
                }}
              >
                {isDraftingBulk ? "Drafting POs…" : `Confirm & Draft ${data.preview.length} POs`}
              </button>
            </div>
          </div>
        </div>
      )}
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
