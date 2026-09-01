import { useState } from "react";
import { Link } from "react-router";
import type { SupervisedReorderGroup as SupervisedGroupType } from "../../lib/purchase-order.server";
import { CreatePurchaseOrderModal, type CandidateRow } from "../purchase-orders/CreatePurchaseOrderModal";

function clampQuantity(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.floor(value));
}

type AssignModalState = {
  variantIds: string[];
  title: string;
  initialSupplierType?: "existing" | "platform";
  initialSupplierId?: string | null;
  initialPlatformName?: string | null;
  initialPlatformUrl?: string | null;
};

function AssignSupplierModal({
  variantIds,
  productTitle,
  initialSupplierType,
  initialSupplierId,
  initialPlatformName,
  initialPlatformUrl,
  suppliers,
  onClose,
  onSuccess,
}: {
  variantIds: string[];
  productTitle: string;
  initialSupplierType?: "existing" | "platform";
  initialSupplierId?: string | null;
  initialPlatformName?: string | null;
  initialPlatformUrl?: string | null;
  suppliers: { id: string; name: string; paymentTerms: string | null }[];
  onClose: () => void;
  onSuccess: () => void;
}) {
  const [supplierType, setSupplierType] = useState<"existing" | "platform">(() => {
    if (initialSupplierType) return initialSupplierType;
    if (initialPlatformUrl || initialPlatformName) return "platform";
    if (initialSupplierId) return "existing";
    return "existing";
  });
  const [selectedSupplierId, setSelectedSupplierId] = useState<string>(() => {
    if (initialSupplierId && suppliers.some((s) => s.id === initialSupplierId)) {
      return initialSupplierId;
    }
    return suppliers[0]?.id || "";
  });
  const [platformUrl, setPlatformUrl] = useState<string>(initialPlatformUrl || "");
  const [platformName, setPlatformName] = useState<string>(initialPlatformName || "1688");
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleUrlChange = (val: string) => {
    setPlatformUrl(val);
    const lower = val.toLowerCase();
    if (lower.includes("1688.com")) setPlatformName("1688");
    else if (lower.includes("aliexpress.com")) setPlatformName("AliExpress");
    else if (lower.includes("taobao.com")) setPlatformName("Taobao");
    else if (lower.includes("alibaba.com")) setPlatformName("Alibaba");
    else if (lower.includes("amazon.")) setPlatformName("Amazon");
    else if (lower.includes("temu.com")) setPlatformName("Temu");
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg(null);

    try {
      const formData = new FormData();
      formData.set("variantIds", JSON.stringify(variantIds));
      formData.set("orderType", supplierType === "platform" ? "platform" : "direct");
      if (supplierType === "existing") {
        formData.set("supplierId", selectedSupplierId);
      } else {
        formData.set("platformUrl", platformUrl);
        formData.set("platformName", platformName);
      }

      const res = await fetch("/api/reorder-planner/assign-supplier", {
        method: "POST",
        body: formData,
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.error || "Failed to assign supplier");

      onSuccess();
    } catch (err: any) {
      setErrorMsg(err.message || "Failed to assign supplier");
      setSubmitting(false);
    }
  };

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(0, 0, 0, 0.5)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 16,
        zIndex: 10000,
        fontFamily: "Inter, -apple-system, BlinkMacSystemFont, sans-serif",
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        style={{
          background: "#fff",
          borderRadius: 12,
          width: "100%",
          maxWidth: 520,
          boxShadow: "0 20px 60px rgba(0,0,0,0.25)",
          overflow: "hidden",
        }}
      >
        <div style={{ padding: "16px 20px", borderBottom: "1px solid #f1f5f9", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div>
            <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: "#111827" }}>
              Assign to a Supplier
            </h3>
            <p style={{ margin: "2px 0 0", fontSize: 12, color: "#6b7280" }}>
              {variantIds.length === 1 ? productTitle : `${variantIds.length} selected variants`}
            </p>
          </div>
          <button type="button" onClick={onClose} style={{ background: "none", border: "none", cursor: "pointer", fontSize: 18, color: "#9ca3af" }}>
            ✕
          </button>
        </div>

        <form onSubmit={handleSubmit} style={{ padding: "20px" }}>
          {errorMsg && (
            <div style={{ padding: "10px 14px", background: "#fef2f2", border: "1px solid #fecaca", borderRadius: 8, color: "#dc2626", fontSize: 13, marginBottom: 16 }}>
              {errorMsg}
            </div>
          )}

          <div style={{ marginBottom: 16 }}>
            <label style={{ display: "block", fontSize: 13, fontWeight: 600, color: "#374151", marginBottom: 8 }}>
              Supplier Type
            </label>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
              <button
                type="button"
                onClick={() => setSupplierType("existing")}
                style={{
                  padding: "10px 14px",
                  borderRadius: 8,
                  border: supplierType === "existing" ? "2px solid #0f172a" : "1px solid #e2e8f0",
                  background: supplierType === "existing" ? "#f8fafc" : "#fff",
                  fontWeight: supplierType === "existing" ? 700 : 500,
                  fontSize: 13,
                  cursor: "pointer",
                  textAlign: "left",
                }}
              >
                🏢 Direct Supplier
                <span style={{ display: "block", fontSize: 11, color: "#64748b", marginTop: 2, fontWeight: 400 }}>
                  From your supplier directory
                </span>
              </button>

              <button
                type="button"
                onClick={() => setSupplierType("platform")}
                style={{
                  padding: "10px 14px",
                  borderRadius: 8,
                  border: supplierType === "platform" ? "2px solid #0f172a" : "1px solid #e2e8f0",
                  background: supplierType === "platform" ? "#f8fafc" : "#fff",
                  fontWeight: supplierType === "platform" ? 700 : 500,
                  fontSize: 13,
                  cursor: "pointer",
                  textAlign: "left",
                }}
              >
                🌐 Online Platform
                <span style={{ display: "block", fontSize: 11, color: "#64748b", marginTop: 2, fontWeight: 400 }}>
                  1688, AliExpress, Taobao, etc.
                </span>
              </button>
            </div>
          </div>

          {supplierType === "existing" ? (
            <div style={{ marginBottom: 20 }}>
              <label style={{ display: "block", fontSize: 13, fontWeight: 600, color: "#374151", marginBottom: 6 }}>
                Select Supplier
              </label>
              {suppliers.length === 0 ? (
                <div style={{ padding: "12px", background: "#f8fafc", border: "1px dashed #cbd5e1", borderRadius: 8, fontSize: 13, color: "#64748b" }}>
                  No suppliers found in directory. You can assign via Online Platform or create a supplier in the Suppliers page.
                </div>
              ) : (
                <select
                  value={selectedSupplierId}
                  onChange={(e) => setSelectedSupplierId(e.target.value)}
                  style={{ width: "100%", padding: "9px 12px", borderRadius: 8, border: "1px solid #cbd5e1", fontSize: 13 }}
                  required
                >
                  {suppliers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} {s.paymentTerms ? `(${s.paymentTerms})` : ""}
                    </option>
                  ))}
                </select>
              )}
            </div>
          ) : (
            <div style={{ marginBottom: 20, display: "flex", flexDirection: "column", gap: 12 }}>
              <div>
                <label style={{ display: "block", fontSize: 13, fontWeight: 600, color: "#374151", marginBottom: 6 }}>
                  Platform Name
                </label>
                <select
                  value={platformName}
                  onChange={(e) => setPlatformName(e.target.value)}
                  style={{ width: "100%", padding: "9px 12px", borderRadius: 8, border: "1px solid #cbd5e1", fontSize: 13 }}
                >
                  <option value="1688">1688.com</option>
                  <option value="AliExpress">AliExpress</option>
                  <option value="Taobao">Taobao</option>
                  <option value="Alibaba">Alibaba</option>
                  <option value="Amazon">Amazon</option>
                  <option value="Temu">Temu</option>
                  <option value="Custom Platform">Other Platform</option>
                </select>
              </div>

              <div>
                <label style={{ display: "block", fontSize: 13, fontWeight: 600, color: "#374151", marginBottom: 6 }}>
                  Product Purchase URL (Optional)
                </label>
                <input
                  type="url"
                  placeholder="https://detail.1688.com/offer/..."
                  value={platformUrl}
                  onChange={(e) => handleUrlChange(e.target.value)}
                  style={{ width: "100%", padding: "9px 12px", borderRadius: 8, border: "1px solid #cbd5e1", fontSize: 13, boxSizing: "border-box" }}
                />
              </div>
            </div>
          )}

          <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, borderTop: "1px solid #f1f5f9", paddingTop: 16 }}>
            <button
              type="button"
              onClick={onClose}
              style={{ padding: "8px 16px", borderRadius: 8, border: "1px solid #cbd5e1", background: "#fff", fontSize: 13, fontWeight: 600, cursor: "pointer" }}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || (supplierType === "existing" && suppliers.length === 0)}
              style={{
                padding: "8px 20px",
                borderRadius: 8,
                border: "none",
                background: submitting ? "#64748b" : "#0f172a",
                color: "#fff",
                fontSize: 13,
                fontWeight: 600,
                cursor: submitting ? "not-allowed" : "pointer",
              }}
            >
              {submitting ? "Assigning…" : "Save & Assign to Supplier"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function SupervisedReorderGroup({
  group,
  suppliers,
  locations,
  qtyByVariant,
  checked,
  onToggleChecked,
  onQtyChange,
  onAssignmentSuccess,
}: {
  group: SupervisedGroupType;
  suppliers: { id: string; name: string; paymentTerms: string | null }[];
  locations: { id: string; name: string }[];
  qtyByVariant: Record<string, number>;
  checked: Set<string>;
  onToggleChecked: (variantId: string) => void;
  onQtyChange: (variantId: string, value: number) => void;
  onAssignmentSuccess?: () => void;
}) {
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [assignModalData, setAssignModalData] = useState<AssignModalState | null>(null);

  const checkedLines = group.lines.filter((l) => checked.has(l.variantId));
  const subtotalUnits = checkedLines.reduce((sum, l) => sum + (qtyByVariant[l.variantId] ?? 0), 0);

  const candidateRows: CandidateRow[] = checkedLines.map((l) => ({
    productId: l.productId,
    variantId: l.variantId,
    productTitle: l.productTitle,
    variantTitle: l.variantTitle,
    sku: l.sku,
    imageUrl: l.imageUrl,
    imageAlt: l.imageAlt,
    currentQuantity: l.currentQuantity,
    suggestedQuantity: qtyByVariant[l.variantId] ?? l.suggestedQuantity,
    unitCost: l.unitCost,
    price: l.price,
    compareAtPrice: l.compareAtPrice,
    supplierUrl: l.supplierUrl ?? null,
    lastOrderType: l.lastOrderType ?? (group.isPlatform ? "platform" : "direct"),
    lastPlatformName: l.lastPlatformName ?? group.platformName ?? null,
    lastCurrency: l.lastCurrency ?? group.currency ?? null,
  }));

  const handleAssignmentSuccess = () => {
    setAssignModalData(null);
    if (onAssignmentSuccess) {
      onAssignmentSuccess();
    }
  };

  return (
    <div
      style={{
        background: "#fff",
        border: group.isUnassigned ? "1px solid #fed7aa" : "1px solid #e5e7eb",
        borderRadius: 10,
        marginBottom: 16,
        overflow: "hidden",
        boxShadow: group.isUnassigned ? "0 1px 3px rgba(234, 88, 12, 0.08)" : "none",
      }}
    >
      {/* Group Header */}
      <div
        style={{
          padding: "14px 16px",
          borderBottom: group.isUnassigned ? "1px solid #ffedd5" : "1px solid #f3f4f6",
          background: group.isUnassigned ? "#fff7ed" : "#fff",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: 8,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <span
            style={{
              fontWeight: 700,
              fontSize: 15,
              color: group.isUnassigned ? "#c2410c" : "#111827",
            }}
          >
            {group.supplierName}
          </span>
          {group.isUnassigned ? (
            <span
              style={{
                fontSize: 11,
                fontWeight: 700,
                color: "#9a3412",
                background: "#ffedd5",
                border: "1px solid #fed7aa",
                padding: "2px 8px",
                borderRadius: 12,
              }}
            >
              🚨 Needs Supplier Assignment / PO
            </span>
          ) : group.isPlatform ? (
            <span
              style={{
                fontSize: 11,
                fontWeight: 600,
                color: "#4f46e5",
                background: "#e0e7ff",
                padding: "2px 8px",
                borderRadius: 12,
              }}
            >
              🌐 Platform Group
            </span>
          ) : null}

          {group.currency && (
            <span
              style={{
                fontSize: 11,
                fontWeight: 600,
                color: "#059669",
                background: "#ecfdf5",
                padding: "2px 8px",
                borderRadius: 12,
              }}
            >
              {group.currency}
            </span>
          )}
        </div>

        <span style={{ fontSize: 13, color: "#6b7280" }}>
          {group.lines.length} backordered variant{group.lines.length === 1 ? "" : "s"}
        </span>
      </div>

      {/* Items Table */}
      <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
          <thead>
            <tr style={{ borderBottom: "2px solid #e5e7eb", background: "#f9fafb" }}>
              <th style={{ padding: "8px 8px 8px 16px", width: 32 }} />
              {["Product", "Current Stock (Oversold)", "Deficit", "Reorder Qty", "Supplier", "Action"].map((label) => (
                <th
                  key={label}
                  style={{
                    textAlign: "left",
                    padding: "8px 12px",
                    fontWeight: 600,
                    color: "#374151",
                    whiteSpace: "nowrap",
                    fontSize: 13,
                  }}
                >
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {group.lines.map((line) => {
              const isChecked = checked.has(line.variantId);
              const isDefaultVariant = !line.variantTitle || line.variantTitle === "Default Title";
              const deficit = Math.abs(line.currentQuantity);

              return (
                <tr
                  key={line.variantId}
                  style={{
                    borderBottom: "1px solid #f3f4f6",
                    opacity: isChecked ? 1 : 0.55,
                    background: isChecked ? "transparent" : "#fafafa",
                  }}
                >
                  <td style={{ padding: "10px 8px 10px 16px" }}>
                    <input
                      type="checkbox"
                      checked={isChecked}
                      onChange={() => onToggleChecked(line.variantId)}
                      aria-label={`Select ${line.productTitle ?? "product"}`}
                      style={{ cursor: "pointer", width: 16, height: 16 }}
                    />
                  </td>

                  <td style={{ padding: "10px 12px" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                      {line.imageUrl ? (
                        <img
                          src={line.imageUrl}
                          alt={line.imageAlt ?? ""}
                          width={36}
                          height={36}
                          loading="lazy"
                          style={{
                            borderRadius: 6,
                            objectFit: "cover",
                            border: "1px solid #e5e7eb",
                            flexShrink: 0,
                          }}
                        />
                      ) : (
                        <div
                          style={{
                            width: 36,
                            height: 36,
                            borderRadius: 6,
                            background: "#f3f4f6",
                            border: "1px solid #e5e7eb",
                            flexShrink: 0,
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            fontSize: 16,
                          }}
                        >
                          📦
                        </div>
                      )}
                      <div>
                        <Link
                          to={`/app/products/${line.productId}`}
                          style={{ fontWeight: 600, color: "#111827", textDecoration: "none" }}
                        >
                          {line.productTitle ?? "—"}
                        </Link>
                        {!isDefaultVariant && (
                          <div style={{ fontSize: 12, color: "#6b7280" }}>{line.variantTitle}</div>
                        )}
                        {line.sku && <div style={{ fontSize: 12, color: "#9ca3af" }}>SKU: {line.sku}</div>}
                      </div>
                    </div>
                  </td>

                  <td style={{ padding: "10px 12px" }}>
                    <span
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 4,
                        fontSize: 12,
                        fontWeight: 700,
                        color: "#b91c1c",
                        background: "#fee2e2",
                        border: "1px solid #fca5a5",
                        padding: "3px 8px",
                        borderRadius: 6,
                      }}
                    >
                      ⚠️ {line.currentQuantity} units
                    </span>
                  </td>

                  <td style={{ padding: "10px 12px" }}>
                    <span style={{ fontSize: 13, fontWeight: 700, color: "#1e293b" }}>
                      {deficit} unit{deficit === 1 ? "" : "s"}
                    </span>
                  </td>

                  <td style={{ padding: "10px 12px" }}>
                    <input
                      type="number"
                      min={1}
                      disabled={!isChecked}
                      value={qtyByVariant[line.variantId] ?? deficit}
                      onChange={(e) => onQtyChange(line.variantId, clampQuantity(Number(e.target.value)))}
                      style={{
                        width: 80,
                        padding: "6px 10px",
                        border: "1px solid #cbd5e1",
                        borderRadius: 6,
                        fontSize: 13,
                        fontWeight: 600,
                      }}
                    />
                  </td>

                  <td style={{ padding: "10px 12px" }}>
                    <button
                      type="button"
                      onClick={() => {
                        const isRowPlatform = line.lastOrderType === "platform" || (!group.supplierId && (!!line.supplierUrl || group.isPlatform)) || !!line.supplierUrl;
                        const rowSupplierId = group.isUnassigned || isRowPlatform ? null : (group.supplierId || null);
                        const rowPlatformName = line.lastPlatformName || group.platformName || (line.supplierUrl ? (line.supplierUrl.includes("aliexpress") ? "AliExpress" : line.supplierUrl.includes("taobao") ? "Taobao" : "1688") : "1688");
                        const rowPlatformUrl = line.supplierUrl || group.platformUrl || "";

                        setAssignModalData({
                          variantIds: [line.variantId],
                          title: line.productTitle || "Product",
                          initialSupplierType: isRowPlatform ? "platform" : rowSupplierId ? "existing" : "existing",
                          initialSupplierId: rowSupplierId,
                          initialPlatformName: rowPlatformName,
                          initialPlatformUrl: rowPlatformUrl,
                        });
                      }}
                      style={{
                        padding: "4px 10px",
                        borderRadius: 6,
                        border: "1px solid #cbd5e1",
                        background: group.isUnassigned ? "#fff" : "#f8fafc",
                        color: "#1e293b",
                        fontSize: 12,
                        fontWeight: 600,
                        cursor: "pointer",
                      }}
                    >
                      {group.isUnassigned ? "＋ Assign Supplier" : "✏️ Change"}
                    </button>
                  </td>

                  <td style={{ padding: "10px 12px" }}>
                    <span
                      style={{
                        fontSize: 11,
                        fontWeight: 700,
                        color: "#9a3412",
                        background: "#fff7ed",
                        border: "1px solid #fed7aa",
                        padding: "3px 8px",
                        borderRadius: 6,
                      }}
                    >
                      🚨 Fulfill Backorder
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Group Footer & Action Bar */}
      <div
        style={{
          padding: "12px 16px",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          background: "#f9fafb",
          borderTop: "1px solid #f3f4f6",
          flexWrap: "wrap",
          gap: 10,
        }}
      >
        <span style={{ fontSize: 13, color: "#374151" }}>
          <strong>{checkedLines.length}</strong> item{checkedLines.length === 1 ? "" : "s"} selected ·{" "}
          <strong>{subtotalUnits.toLocaleString()}</strong> units to cover backorders
        </span>

        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          {group.isUnassigned && checkedLines.length > 0 && (
            <button
              type="button"
              onClick={() =>
                setAssignModalData({
                  variantIds: checkedLines.map((l) => l.variantId),
                  title: `${checkedLines.length} Selected Variants`,
                  initialSupplierType: group.isPlatform ? "platform" : "existing",
                  initialSupplierId: group.isUnassigned || group.isPlatform ? null : group.supplierId,
                  initialPlatformName: group.platformName || "1688",
                  initialPlatformUrl: group.platformUrl || "",
                })
              }
              style={{
                padding: "8px 14px",
                borderRadius: 8,
                border: "1px solid #cbd5e1",
                background: "#fff",
                color: "#1e293b",
                cursor: "pointer",
                fontSize: 13,
                fontWeight: 600,
              }}
            >
              🏷️ Assign {checkedLines.length} to Supplier…
            </button>
          )}

          <button
            type="button"
            disabled={checkedLines.length === 0}
            onClick={() => setShowCreateModal(true)}
            style={{
              padding: "8px 18px",
              borderRadius: 8,
              border: "none",
              background: checkedLines.length === 0 ? "#9ca3af" : "#0f172a",
              color: "#fff",
              cursor: checkedLines.length === 0 ? "not-allowed" : "pointer",
              fontSize: 13,
              fontWeight: 700,
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
            }}
          >
            <span>🛍️</span>
            <span>
              {group.isUnassigned
                ? "Create PO for Backorders"
                : group.isPlatform
                ? "Create Platform Purchase Order"
                : "Create Purchase Order"}
            </span>
          </button>
        </div>
      </div>

      {showCreateModal && (
        <CreatePurchaseOrderModal
          suppliers={suppliers}
          locations={locations}
          preselect={{
            rows: candidateRows,
            defaultSupplierId: group.isUnassigned || group.isPlatform ? null : group.supplierId,
            defaultOrderType: group.isPlatform ? "platform" : "direct",
            defaultPlatformName: group.platformName ?? null,
            defaultPlatformUrl: group.platformUrl ?? null,
            defaultCurrency: group.currency ?? null,
          }}
          onClose={() => setShowCreateModal(false)}
        />
      )}

      {assignModalData && (
        <AssignSupplierModal
          variantIds={assignModalData.variantIds}
          productTitle={assignModalData.title}
          initialSupplierType={assignModalData.initialSupplierType}
          initialSupplierId={assignModalData.initialSupplierId}
          initialPlatformName={assignModalData.initialPlatformName}
          initialPlatformUrl={assignModalData.initialPlatformUrl}
          suppliers={suppliers}
          onClose={() => setAssignModalData(null)}
          onSuccess={handleAssignmentSuccess}
        />
      )}
    </div>
  );
}
