import { useState, useEffect, useMemo } from "react";
import { createPortal } from "react-dom";
import type { ShopLocation } from "../../lib/purchase-order.server";

export type ProductCandidate = {
  productId: string;
  variantId: string;
  productTitle: string | null;
  variantTitle: string | null;
  sku: string | null;
  imageUrl: string | null;
  imageAlt: string | null;
  currentQuantity: number;
  locations?: Array<{ locationId: string; locationName: string; available: number }>;
};

type LineItemState = {
  productId: string;
  variantId: string;
  productTitle: string | null;
  variantTitle: string | null;
  sku: string | null;
  imageUrl: string | null;
  quantityTransfer: string;
  originAvailable: number;
};

const CARRIERS = [
  { value: "17track", label: "17TRACK (Universal / Auto-detect)" },
  { value: "yunexpress", label: "YunExpress" },
  { value: "4px", label: "4PX Express" },
  { value: "cainiao", label: "Cainiao Global" },
  { value: "chinapost", label: "China Post / EMS" },
  { value: "dhl", label: "DHL Express" },
  { value: "fedex", label: "FedEx" },
  { value: "ups", label: "UPS" },
  { value: "usps", label: "USPS" },
  { value: "custom", label: "Other / Custom Carrier" },
];

function Thumbnail({ imageUrl, imageAlt, size = 32 }: { imageUrl?: string | null; imageAlt?: string | null; size?: number }) {
  if (imageUrl) {
    return (
      <img
        src={imageUrl}
        alt={imageAlt || ""}
        style={{ width: size, height: size, objectFit: "cover", borderRadius: 6, flexShrink: 0, border: "1px solid #e5e7eb" }}
      />
    );
  }
  return (
    <div
      style={{
        width: size,
        height: size,
        borderRadius: 6,
        background: "#f1f5f9",
        border: "1px solid #e2e8f0",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        fontSize: size * 0.45,
        color: "#94a3b8",
        flexShrink: 0,
      }}
    >
      📦
    </div>
  );
}

export function CreateTransferModal({
  locations,
  onClose,
  onSuccess,
  preselectRows,
  defaultOriginLocationId,
  defaultDestinationLocationId,
}: {
  locations: ShopLocation[];
  onClose: () => void;
  onSuccess: (transfer: any) => void;
  preselectRows?: ProductCandidate[];
  defaultOriginLocationId?: string;
  defaultDestinationLocationId?: string;
}) {
  const [originLocationId, setOriginLocationId] = useState<string>(
    defaultOriginLocationId || locations[0]?.id || "",
  );
  const [destinationLocationId, setDestinationLocationId] = useState<string>(
    defaultDestinationLocationId || locations[1]?.id || (locations[0]?.id ? locations[0].id : ""),
  );

  const [carrier, setCarrier] = useState<string>("17track");
  const [customCarrier, setCustomCarrier] = useState<string>("");
  const [trackingNumber, setTrackingNumber] = useState<string>("");
  const [expectedArrivalAt, setExpectedArrivalAt] = useState<string>("");
  const [referenceNumber, setReferenceNumber] = useState<string>("");
  const [note, setNote] = useState<string>("");
  const [autoShip, setAutoShip] = useState<boolean>(false);

  const [lines, setLines] = useState<Record<string, LineItemState>>(() => {
    if (!preselectRows || preselectRows.length === 0) return {};
    const initial: Record<string, LineItemState> = {};
    for (const row of preselectRows) {
      const originAvail = row.locations?.find((l) => l.locationId === originLocationId)?.available ?? row.currentQuantity;
      initial[row.variantId] = {
        productId: row.productId,
        variantId: row.variantId,
        productTitle: row.productTitle,
        variantTitle: row.variantTitle,
        sku: row.sku,
        imageUrl: row.imageUrl,
        quantityTransfer: "1",
        originAvailable: originAvail,
      };
    }
    return initial;
  });

  // Product picker states
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerSearch, setPickerSearch] = useState("");
  const [searchResults, setSearchResults] = useState<ProductCandidate[]>([]);
  const [searching, setSearching] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Search products
  useEffect(() => {
    let active = true;
    if (!pickerOpen) return;

    setSearching(true);
    fetch(`/api/purchase-order-picker-stream?search=${encodeURIComponent(pickerSearch)}`)
      .then((r) => r.json())
      .then((data) => {
        if (active && data.success) {
          setSearchResults(data.products || []);
        }
      })
      .catch((err) => console.warn("Failed to fetch products:", err))
      .finally(() => {
        if (active) setSearching(false);
      });

    return () => { active = false; };
  }, [pickerOpen, pickerSearch]);

  const lineEntries = Object.entries(lines);
  const hasValidLine = lineEntries.some(([, l]) => (parseInt(l.quantityTransfer, 10) || 0) > 0);
  const isValidLocation = Boolean(originLocationId && destinationLocationId && originLocationId !== destinationLocationId);
  const canSubmit = isValidLocation && hasValidLine && !submitting;

  function toggleProductLine(product: ProductCandidate) {
    setLines((prev) => {
      if (prev[product.variantId]) {
        const next = { ...prev };
        delete next[product.variantId];
        return next;
      }
      const originAvail = product.locations?.find((l) => l.locationId === originLocationId)?.available ?? product.currentQuantity;
      return {
        ...prev,
        [product.variantId]: {
          productId: product.productId,
          variantId: product.variantId,
          productTitle: product.productTitle,
          variantTitle: product.variantTitle,
          sku: product.sku,
          imageUrl: product.imageUrl,
          quantityTransfer: "1",
          originAvailable: originAvail,
        },
      };
    });
  }

  function updateQuantity(variantId: string, val: string) {
    setLines((prev) => {
      if (!prev[variantId]) return prev;
      return {
        ...prev,
        [variantId]: { ...prev[variantId], quantityTransfer: val },
      };
    });
  }

  function removeLine(variantId: string) {
    setLines((prev) => {
      const next = { ...prev };
      delete next[variantId];
      return next;
    });
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;

    setSubmitting(true);
    setErrorMsg(null);

    const originLoc = locations.find((l) => l.id === originLocationId);
    const destLoc = locations.find((l) => l.id === destinationLocationId);

    const finalCarrier = carrier === "custom" ? customCarrier.trim() : (CARRIERS.find((c) => c.value === carrier)?.label || carrier);

    const payload = {
      originLocationId,
      originLocationName: originLoc?.name || originLocationId,
      destinationLocationId,
      destinationLocationName: destLoc?.name || destinationLocationId,
      carrier: finalCarrier || null,
      trackingNumber: trackingNumber.trim() || null,
      expectedArrivalAt: expectedArrivalAt ? new Date(expectedArrivalAt).toISOString() : null,
      referenceNumber: referenceNumber.trim() || null,
      note: note.trim() || null,
      autoShip,
      lines: lineEntries
        .map(([, l]) => ({
          productId: l.productId,
          variantId: l.variantId,
          productTitle: l.productTitle,
          variantTitle: l.variantTitle,
          sku: l.sku,
          imageUrl: l.imageUrl,
          quantityTransfer: parseInt(l.quantityTransfer, 10) || 0,
        }))
        .filter((l) => l.quantityTransfer > 0),
    };

    try {
      const res = await fetch("/api/transfers/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Failed to create inventory transfer");
      }
      onSuccess(data.transfer);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "An unexpected error occurred");
    } finally {
      setSubmitting(false);
    }
  }

  return createPortal(
    <div
      style={{
        position: "fixed",
        inset: 0,
        backgroundColor: "rgba(0, 0, 0, 0.5)",
        zIndex: 9999,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 16,
        boxSizing: "border-box",
      }}
    >
      <div
        style={{
          backgroundColor: "#fff",
          borderRadius: 12,
          boxShadow: "0 20px 25px -5px rgba(0, 0, 0, 0.1), 0 10px 10px -5px rgba(0, 0, 0, 0.04)",
          width: "100%",
          maxWidth: 820,
          maxHeight: "90vh",
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
        }}
      >
        {/* Header */}
        <div
          style={{
            padding: "16px 24px",
            borderBottom: "1px solid #e5e7eb",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            backgroundColor: "#f9fafb",
          }}
        >
          <div>
            <h2 style={{ fontSize: 18, fontWeight: 700, color: "#111827", margin: 0 }}>
              Create Inventory Transfer
            </h2>
            <p style={{ fontSize: 12, color: "#6b7280", margin: "2px 0 0 0" }}>
              Move stock seamlessly between your warehouses and fulfillment locations.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            style={{
              background: "none",
              border: "none",
              cursor: "pointer",
              fontSize: 20,
              color: "#9ca3af",
              padding: 4,
            }}
          >
            ✕
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} style={{ overflowY: "auto", flex: 1, padding: 24 }}>
          {errorMsg && (
            <div
              style={{
                backgroundColor: "#fef2f2",
                border: "1px solid #fca5a5",
                borderRadius: 8,
                padding: "10px 14px",
                marginBottom: 18,
                color: "#991b1b",
                fontSize: 13,
              }}
            >
              {errorMsg}
            </div>
          )}

          {/* Locations Routing Section */}
          <div
            style={{
              background: "#f8fafc",
              border: "1px solid #e2e8f0",
              borderRadius: 10,
              padding: 16,
              marginBottom: 20,
            }}
          >
            <div style={{ display: "grid", gridTemplateColumns: "1fr auto 1fr", gap: 12, alignItems: "center" }}>
              {/* Origin Location */}
              <div>
                <label style={{ display: "block", fontSize: 12, fontWeight: 600, color: "#334155", marginBottom: 6 }}>
                  Origin Location (From) <span style={{ color: "#dc2626" }}>*</span>
                </label>
                <select
                  value={originLocationId}
                  onChange={(e) => setOriginLocationId(e.target.value)}
                  style={{
                    width: "100%",
                    border: "1px solid #cbd5e1",
                    borderRadius: 6,
                    padding: "8px 10px",
                    fontSize: 13,
                    background: "#fff",
                  }}
                >
                  {locations.map((loc) => (
                    <option key={loc.id} value={loc.id} disabled={loc.id === destinationLocationId}>
                      {loc.name} {loc.id === destinationLocationId ? "(Destination)" : ""}
                    </option>
                  ))}
                </select>
              </div>

              {/* Arrow Indicator */}
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  paddingTop: 18,
                  fontSize: 20,
                  color: "#64748b",
                  fontWeight: 700,
                }}
              >
                ➔
              </div>

              {/* Destination Location */}
              <div>
                <label style={{ display: "block", fontSize: 12, fontWeight: 600, color: "#334155", marginBottom: 6 }}>
                  Destination Location (To) <span style={{ color: "#dc2626" }}>*</span>
                </label>
                <select
                  value={destinationLocationId}
                  onChange={(e) => setDestinationLocationId(e.target.value)}
                  style={{
                    width: "100%",
                    border: "1px solid #cbd5e1",
                    borderRadius: 6,
                    padding: "8px 10px",
                    fontSize: 13,
                    background: "#fff",
                  }}
                >
                  {locations.map((loc) => (
                    <option key={loc.id} value={loc.id} disabled={loc.id === originLocationId}>
                      {loc.name} {loc.id === originLocationId ? "(Origin)" : ""}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {originLocationId === destinationLocationId && (
              <p style={{ margin: "10px 0 0 0", fontSize: 12, color: "#dc2626", fontWeight: 500 }}>
                ⚠️ Origin and Destination locations cannot be the same.
              </p>
            )}
          </div>

          {/* Line Items Section */}
          <div style={{ marginBottom: 24 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
              <label style={{ fontSize: 13, fontWeight: 600, color: "#1e293b", margin: 0 }}>
                Products to Transfer ({lineEntries.length}) <span style={{ color: "#dc2626" }}>*</span>
              </label>
              <button
                type="button"
                onClick={() => setPickerOpen(true)}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 4,
                  fontSize: 12,
                  fontWeight: 600,
                  color: "#2563eb",
                  background: "#eff6ff",
                  border: "1px solid #bfdbfe",
                  borderRadius: 6,
                  padding: "5px 12px",
                  cursor: "pointer",
                }}
              >
                ＋ Add Products
              </button>
            </div>

            {lineEntries.length === 0 ? (
              <div
                style={{
                  border: "2px dashed #e2e8f0",
                  borderRadius: 8,
                  padding: "32px 16px",
                  textAlign: "center",
                  background: "#fafafa",
                }}
              >
                <span style={{ fontSize: 24, display: "block", marginBottom: 6 }}>📦</span>
                <p style={{ margin: "0 0 8px 0", fontSize: 13, fontWeight: 600, color: "#475569" }}>
                  No products added yet
                </p>
                <p style={{ margin: 0, fontSize: 12, color: "#94a3b8" }}>
                  Click "Add Products" to select variants and specify quantities to transfer.
                </p>
              </div>
            ) : (
              <div style={{ border: "1px solid #e2e8f0", borderRadius: 8, overflow: "hidden" }}>
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13, textAlign: "left" }}>
                  <thead>
                    <tr style={{ background: "#f8fafc", borderBottom: "1px solid #e2e8f0", color: "#64748b", fontSize: 11, fontWeight: 600, textTransform: "uppercase" }}>
                      <th style={{ padding: "10px 14px" }}>Product</th>
                      <th style={{ padding: "10px 14px" }}>SKU</th>
                      <th style={{ padding: "10px 14px", textAlign: "right" }}>Origin Stock</th>
                      <th style={{ padding: "10px 14px", textAlign: "right", width: 140 }}>Transfer Qty</th>
                      <th style={{ padding: "10px 14px", width: 40 }} />
                    </tr>
                  </thead>
                  <tbody>
                    {lineEntries.map(([vId, line]) => {
                      const qty = parseInt(line.quantityTransfer, 10) || 0;
                      const isOverStock = line.originAvailable > 0 && qty > line.originAvailable;
                      return (
                        <tr key={vId} style={{ borderBottom: "1px solid #f1f5f9" }}>
                          <td style={{ padding: "10px 14px" }}>
                            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                              <Thumbnail imageUrl={line.imageUrl} size={32} />
                              <div>
                                <div style={{ fontWeight: 600, color: "#1e293b" }}>
                                  {line.productTitle ?? "—"}
                                </div>
                                {line.variantTitle && line.variantTitle !== "Default Title" && (
                                  <div style={{ fontSize: 11, color: "#64748b" }}>{line.variantTitle}</div>
                                )}
                              </div>
                            </div>
                          </td>
                          <td style={{ padding: "10px 14px", color: "#64748b", fontSize: 12 }}>
                            {line.sku || "—"}
                          </td>
                          <td style={{ padding: "10px 14px", textAlign: "right", color: "#475569", fontWeight: 500 }}>
                            {line.originAvailable}
                          </td>
                          <td style={{ padding: "10px 14px", textAlign: "right" }}>
                            <input
                              type="number"
                              min={1}
                              value={line.quantityTransfer}
                              onChange={(e) => updateQuantity(vId, e.target.value)}
                              style={{
                                width: 80,
                                border: isOverStock ? "1px solid #f59e0b" : "1px solid #cbd5e1",
                                borderRadius: 6,
                                padding: "5px 8px",
                                fontSize: 13,
                                textAlign: "right",
                                background: isOverStock ? "#fffbeb" : "#fff",
                              }}
                            />
                            {isOverStock && (
                              <div style={{ fontSize: 10, color: "#b45309", marginTop: 2 }}>
                                ⚠️ Exceeds origin stock
                              </div>
                            )}
                          </td>
                          <td style={{ padding: "10px 14px", textAlign: "center" }}>
                            <button
                              type="button"
                              onClick={() => removeLine(vId)}
                              style={{
                                background: "none",
                                border: "none",
                                cursor: "pointer",
                                color: "#ef4444",
                                fontSize: 14,
                              }}
                              title="Remove item"
                            >
                              ✕
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Shipment & Tracking Details Section */}
          <div
            style={{
              background: "#fdfefe",
              border: "1px solid #e2e8f0",
              borderRadius: 10,
              padding: 16,
              marginBottom: 20,
            }}
          >
            <h3 style={{ fontSize: 13, fontWeight: 700, color: "#1e293b", margin: "0 0 12px 0" }}>
              🚚 Shipment & Tracking Information
            </h3>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14, marginBottom: 12 }}>
              <div>
                <label style={{ display: "block", fontSize: 12, fontWeight: 500, color: "#475569", marginBottom: 4 }}>
                  Carrier / Shipping Provider
                </label>
                <select
                  value={carrier}
                  onChange={(e) => setCarrier(e.target.value)}
                  style={{
                    width: "100%",
                    border: "1px solid #cbd5e1",
                    borderRadius: 6,
                    padding: "7px 10px",
                    fontSize: 13,
                    background: "#fff",
                  }}
                >
                  {CARRIERS.map((c) => (
                    <option key={c.value} value={c.value}>{c.label}</option>
                  ))}
                </select>
                {carrier === "custom" && (
                  <input
                    type="text"
                    placeholder="Enter custom carrier name"
                    value={customCarrier}
                    onChange={(e) => setCustomCarrier(e.target.value)}
                    style={{
                      width: "100%",
                      border: "1px solid #cbd5e1",
                      borderRadius: 6,
                      padding: "7px 10px",
                      fontSize: 13,
                      marginTop: 6,
                      boxSizing: "border-box",
                    }}
                  />
                )}
              </div>

              <div>
                <label style={{ display: "block", fontSize: 12, fontWeight: 500, color: "#475569", marginBottom: 4 }}>
                  Tracking Number
                </label>
                <input
                  type="text"
                  placeholder="e.g. YT2409123456789 or 17Track #"
                  value={trackingNumber}
                  onChange={(e) => setTrackingNumber(e.target.value)}
                  style={{
                    width: "100%",
                    border: "1px solid #cbd5e1",
                    borderRadius: 6,
                    padding: "7px 10px",
                    fontSize: 13,
                    boxSizing: "border-box",
                  }}
                />
              </div>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
              <div>
                <label style={{ display: "block", fontSize: 12, fontWeight: 500, color: "#475569", marginBottom: 4 }}>
                  Estimated Arrival Date
                </label>
                <input
                  type="date"
                  value={expectedArrivalAt}
                  onChange={(e) => setExpectedArrivalAt(e.target.value)}
                  style={{
                    width: "100%",
                    border: "1px solid #cbd5e1",
                    borderRadius: 6,
                    padding: "7px 10px",
                    fontSize: 13,
                    boxSizing: "border-box",
                  }}
                />
              </div>
              <div>
                <label style={{ display: "block", fontSize: 12, fontWeight: 500, color: "#475569", marginBottom: 4 }}>
                  Reference Number
                </label>
                <input
                  type="text"
                  placeholder="e.g. TR-INT-001"
                  value={referenceNumber}
                  onChange={(e) => setReferenceNumber(e.target.value)}
                  style={{
                    width: "100%",
                    border: "1px solid #cbd5e1",
                    borderRadius: 6,
                    padding: "7px 10px",
                    fontSize: 13,
                    boxSizing: "border-box",
                  }}
                />
              </div>
            </div>

            <div style={{ marginTop: 12 }}>
              <label style={{ display: "block", fontSize: 12, fontWeight: 500, color: "#475569", marginBottom: 4 }}>
                Transfer Note
              </label>
              <textarea
                rows={2}
                placeholder="Special shipping instructions, container number, or notes for destination warehouse..."
                value={note}
                onChange={(e) => setNote(e.target.value)}
                style={{
                  width: "100%",
                  border: "1px solid #cbd5e1",
                  borderRadius: 6,
                  padding: "7px 10px",
                  fontSize: 13,
                  boxSizing: "border-box",
                  resize: "vertical",
                }}
              />
            </div>

            <div style={{ marginTop: 14, display: "flex", alignItems: "center", gap: 8 }}>
              <input
                type="checkbox"
                id="autoShip"
                checked={autoShip}
                onChange={(e) => setAutoShip(e.target.checked)}
                style={{ width: 16, height: 16, cursor: "pointer" }}
              />
              <label htmlFor="autoShip" style={{ fontSize: 13, color: "#1e293b", cursor: "pointer", fontWeight: 500 }}>
                Mark as In Transit immediately and deduct origin inventory in Shopify
              </label>
            </div>
          </div>

          {/* Footer Actions */}
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 12, paddingTop: 16, borderTop: "1px solid #e2e8f0" }}>
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              style={{
                padding: "9px 18px",
                borderRadius: 6,
                border: "1px solid #cbd5e1",
                background: "#fff",
                color: "#475569",
                fontSize: 14,
                fontWeight: 500,
                cursor: "pointer",
              }}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!canSubmit}
              style={{
                padding: "9px 22px",
                borderRadius: 6,
                border: "none",
                background: canSubmit ? "#0f172a" : "#94a3b8",
                color: "#fff",
                fontSize: 14,
                fontWeight: 600,
                cursor: canSubmit ? "pointer" : "not-allowed",
              }}
            >
              {submitting ? "Creating Transfer…" : "Create Transfer"}
            </button>
          </div>
        </form>

        {/* Search Product Picker Overlay */}
        {pickerOpen && (
          <div
            style={{
              position: "absolute",
              inset: 0,
              background: "rgba(0, 0, 0, 0.4)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: 20,
              zIndex: 10000,
            }}
          >
            <div
              style={{
                background: "#fff",
                borderRadius: 10,
                width: "100%",
                maxWidth: 600,
                maxHeight: "80vh",
                display: "flex",
                flexDirection: "column",
                boxShadow: "0 25px 50px -12px rgba(0, 0, 0, 0.25)",
                overflow: "hidden",
              }}
            >
              <div style={{ padding: "14px 18px", borderBottom: "1px solid #e2e8f0", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <h4 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: "#1e293b" }}>Select Products to Transfer</h4>
                <button type="button" onClick={() => setPickerOpen(false)} style={{ background: "none", border: "none", cursor: "pointer", fontSize: 18, color: "#94a3b8" }}>✕</button>
              </div>
              <div style={{ padding: "12px 18px", borderBottom: "1px solid #f1f5f9" }}>
                <input
                  type="text"
                  placeholder="Search by product title or SKU…"
                  value={pickerSearch}
                  onChange={(e) => setPickerSearch(e.target.value)}
                  autoFocus
                  style={{ width: "100%", border: "1px solid #cbd5e1", borderRadius: 6, padding: "8px 12px", fontSize: 13, boxSizing: "border-box" }}
                />
              </div>
              <div style={{ overflowY: "auto", flex: 1, padding: "8px 12px" }}>
                {searching ? (
                  <div style={{ padding: 24, textAlign: "center", color: "#64748b", fontSize: 13 }}>Loading products…</div>
                ) : searchResults.length === 0 ? (
                  <div style={{ padding: 24, textAlign: "center", color: "#94a3b8", fontSize: 13 }}>No products found</div>
                ) : (
                  searchResults.map((product) => {
                    const isSelected = Boolean(lines[product.variantId]);
                    return (
                      <div
                        key={product.variantId}
                        onClick={() => toggleProductLine(product)}
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: 12,
                          padding: "10px 12px",
                          borderRadius: 6,
                          background: isSelected ? "#eff6ff" : "transparent",
                          cursor: "pointer",
                          borderBottom: "1px solid #f8fafc",
                        }}
                      >
                        <input type="checkbox" checked={isSelected} readOnly style={{ width: 16, height: 16 }} />
                        <Thumbnail imageUrl={product.imageUrl} size={32} />
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontSize: 13, fontWeight: 600, color: "#1e293b" }}>
                            {product.productTitle}
                          </div>
                          <div style={{ fontSize: 11, color: "#64748b" }}>
                            {product.variantTitle !== "Default Title" ? product.variantTitle : ""} {product.sku ? `• SKU: ${product.sku}` : ""}
                          </div>
                        </div>
                        <div style={{ fontSize: 12, color: "#475569", fontWeight: 500 }}>
                          {product.currentQuantity} in stock
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
              <div style={{ padding: "12px 18px", borderTop: "1px solid #e2e8f0", display: "flex", justifyContent: "flex-end" }}>
                <button
                  type="button"
                  onClick={() => setPickerOpen(false)}
                  style={{
                    padding: "7px 18px",
                    borderRadius: 6,
                    border: "none",
                    background: "#0f172a",
                    color: "#fff",
                    fontSize: 13,
                    fontWeight: 600,
                    cursor: "pointer",
                  }}
                >
                  Done
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
