import { useState } from "react";
import type { LoaderFunctionArgs, HeadersFunction } from "react-router";
import { useLoaderData, useRevalidator } from "react-router";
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
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
