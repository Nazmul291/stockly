import React, { useState, useMemo, useEffect } from "react";
import { generateCode128Svg } from "../../lib/barcode-generator";

export type PrintableLineItem = {
  id: string;
  variantId: string;
  productTitle: string | null;
  variantTitle: string | null;
  sku: string | null;
  price?: string | null;
  quantityOrdered: number;
  quantityReceived: number;
};

export interface PrintBarcodeLabelsModalProps {
  isOpen: boolean;
  onClose: () => void;
  poNumber: number | string;
  lineItems: PrintableLineItem[];
  currency?: string | null;
}

export type LabelPresetKey = "thermal_225x125" | "thermal_2x1" | "thermal_4x6" | "avery_5160";

interface LabelPresetConfig {
  id: LabelPresetKey;
  name: string;
  subtitle: string;
  width: string;
  height: string;
  isSheet: boolean;
  pageSize: string;
}

const PRESETS: Record<LabelPresetKey, LabelPresetConfig> = {
  thermal_225x125: {
    id: "thermal_225x125",
    name: 'Thermal 2.25" × 1.25"',
    subtitle: "Standard barcode roll (Zebra, Dymo, Rollo)",
    width: "2.25in",
    height: "1.25in",
    isSheet: false,
    pageSize: "2.25in 1.25in",
  },
  thermal_2x1: {
    id: "thermal_2x1",
    name: 'Thermal 2" × 1"',
    subtitle: "Compact retail / apparel tag sticker",
    width: "2in",
    height: "1in",
    isSheet: false,
    pageSize: "2in 1in",
  },
  thermal_4x6: {
    id: "thermal_4x6",
    name: 'Thermal 4" × 6"',
    subtitle: "Master carton / pallet / warehouse bin label",
    width: "4in",
    height: "6in",
    isSheet: false,
    pageSize: "4in 6in",
  },
  avery_5160: {
    id: "avery_5160",
    name: "Avery 5160 (Letter Sheet)",
    subtitle: "Standard inkjet / laser printer (30 labels/page)",
    width: "2.625in",
    height: "1in",
    isSheet: true,
    pageSize: "letter portrait",
  },
};

export function PrintBarcodeLabelsModal({
  isOpen,
  onClose,
  poNumber,
  lineItems,
  currency = "USD",
}: PrintBarcodeLabelsModalProps) {
  const [selectedPreset, setSelectedPreset] = useState<LabelPresetKey>("thermal_225x125");
  
  // Custom label field toggles
  const [showProductTitle, setShowProductTitle] = useState(true);
  const [showVariantTitle, setShowVariantTitle] = useState(true);
  const [showSku, setShowSku] = useState(true);
  const [showBarcode, setShowBarcode] = useState(true);
  const [showPrice, setShowPrice] = useState(false);
  const [showPoRef, setShowPoRef] = useState(true);

  // Label quantities per line item (pre-fill with received units, fallback to ordered)
  const [quantities, setQuantities] = useState<Record<string, number>>(() => {
    return Object.fromEntries(
      lineItems.map((li) => [
        li.id,
        li.quantityReceived > 0 ? li.quantityReceived : li.quantityOrdered > 0 ? li.quantityOrdered : 1,
      ])
    );
  });

  // Re-sync quantities when modal opens or lineItems update
  useEffect(() => {
    if (isOpen) {
      setQuantities(
        Object.fromEntries(
          lineItems.map((li) => [
            li.id,
            li.quantityReceived > 0 ? li.quantityReceived : li.quantityOrdered > 0 ? li.quantityOrdered : 1,
          ])
        )
      );
    }
  }, [isOpen, lineItems]);

  const totalLabelsToPrint = useMemo(() => {
    return Object.values(quantities).reduce((acc, qty) => acc + (qty > 0 ? qty : 0), 0);
  }, [quantities]);

  // Expand items for printing based on quantity
  const expandedLabels = useMemo(() => {
    const list: PrintableLineItem[] = [];
    for (const li of lineItems) {
      const qty = quantities[li.id] ?? 0;
      for (let i = 0; i < qty; i++) {
        list.push(li);
      }
    }
    return list;
  }, [lineItems, quantities]);

  // Preview item (first available item with quantity > 0 or first lineItem)
  const previewItem = useMemo(() => {
    return lineItems.find((li) => (quantities[li.id] ?? 0) > 0) || lineItems[0] || null;
  }, [lineItems, quantities]);

  const currentPreset = PRESETS[selectedPreset];

  if (!isOpen) return null;

  function handleSetAllReceived() {
    setQuantities(
      Object.fromEntries(lineItems.map((li) => [li.id, li.quantityReceived]))
    );
  }

  function handleSetAllOrdered() {
    setQuantities(
      Object.fromEntries(lineItems.map((li) => [li.id, li.quantityOrdered]))
    );
  }

  function handleSetOnePerSku() {
    setQuantities(
      Object.fromEntries(lineItems.map((li) => [li.id, 1]))
    );
  }

  function handleResetZero() {
    setQuantities(
      Object.fromEntries(lineItems.map((li) => [li.id, 0]))
    );
  }

  function handlePrint() {
    window.print();
  }

  return (
    <div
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
        style={{
          background: "#fff",
          borderRadius: 12,
          boxShadow: "0 20px 25px -5px rgba(0, 0, 0, 0.2), 0 8px 10px -6px rgba(0, 0, 0, 0.1)",
          width: "100%",
          maxWidth: 960,
          maxHeight: "90vh",
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
          border: "1px solid #e2e8f0",
        }}
      >
        {/* Modal Header */}
        <div
          style={{
            padding: "16px 20px",
            borderBottom: "1px solid #e2e8f0",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            background: "#f8fafc",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <span style={{ fontSize: 22 }}>🏷️</span>
            <div>
              <h2 style={{ fontSize: 16, fontWeight: 700, color: "#0f172a", margin: 0 }}>
                Print Barcode Labels & Stickers
              </h2>
              <p style={{ fontSize: 12, color: "#64748b", margin: "2px 0 0" }}>
                Purchase Order #{poNumber} • Ready for warehouse thermal roll or Avery sheet printing
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            style={{
              background: "none",
              border: "none",
              fontSize: 20,
              color: "#64748b",
              cursor: "pointer",
              padding: "4px 8px",
              borderRadius: 6,
            }}
          >
            ✕
          </button>
        </div>

        {/* Modal Body */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "1.1fr 0.9fr",
            gap: 20,
            padding: 20,
            overflowY: "auto",
            flex: 1,
          }}
        >
          {/* Left Column: Preset, Options & Item Quantity List */}
          <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            {/* 1. Label Preset Picker */}
            <div>
              <label style={{ fontSize: 12, fontWeight: 700, color: "#334155", display: "block", marginBottom: 6 }}>
                1. Select Label Size / Printer Preset
              </label>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                {(Object.keys(PRESETS) as LabelPresetKey[]).map((key) => {
                  const p = PRESETS[key];
                  const isSelected = selectedPreset === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setSelectedPreset(key)}
                      style={{
                        textAlign: "left",
                        padding: "8px 10px",
                        borderRadius: 8,
                        border: isSelected ? "2px solid #2563eb" : "1px solid #cbd5e1",
                        background: isSelected ? "#eff6ff" : "#fff",
                        cursor: "pointer",
                        transition: "all 0.15s ease",
                      }}
                    >
                      <div style={{ fontSize: 12.5, fontWeight: 700, color: isSelected ? "#1d4ed8" : "#1e293b" }}>
                        {p.name}
                      </div>
                      <div style={{ fontSize: 11, color: "#64748b", marginTop: 2 }}>
                        {p.subtitle}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 2. Custom Field Toggles */}
            <div>
              <label style={{ fontSize: 12, fontWeight: 700, color: "#334155", display: "block", marginBottom: 6 }}>
                2. Label Content & Fields
              </label>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 12, background: "#f8fafc", padding: "8px 12px", borderRadius: 8, border: "1px solid #e2e8f0" }}>
                <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, color: "#334155", cursor: "pointer" }}>
                  <input type="checkbox" checked={showProductTitle} onChange={(e) => setShowProductTitle(e.target.checked)} />
                  Product Title
                </label>
                <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, color: "#334155", cursor: "pointer" }}>
                  <input type="checkbox" checked={showVariantTitle} onChange={(e) => setShowVariantTitle(e.target.checked)} />
                  Variant Name
                </label>
                <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, color: "#334155", cursor: "pointer" }}>
                  <input type="checkbox" checked={showSku} onChange={(e) => setShowSku(e.target.checked)} />
                  SKU Text
                </label>
                <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, color: "#334155", cursor: "pointer" }}>
                  <input type="checkbox" checked={showBarcode} onChange={(e) => setShowBarcode(e.target.checked)} />
                  Scannable Barcode
                </label>
                <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, color: "#334155", cursor: "pointer" }}>
                  <input type="checkbox" checked={showPoRef} onChange={(e) => setShowPoRef(e.target.checked)} />
                  PO Number
                </label>
                <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, color: "#334155", cursor: "pointer" }}>
                  <input type="checkbox" checked={showPrice} onChange={(e) => setShowPrice(e.target.checked)} />
                  Price Tag
                </label>
              </div>
            </div>

            {/* 3. Items & Print Quantities */}
            <div>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 6 }}>
                <label style={{ fontSize: 12, fontWeight: 700, color: "#334155" }}>
                  3. Line Items & Print Quantities
                </label>
                <div style={{ display: "flex", gap: 6 }}>
                  <button
                    type="button"
                    onClick={handleSetAllReceived}
                    style={{ fontSize: 11, padding: "3px 7px", borderRadius: 4, background: "#f0fdf4", color: "#166534", border: "1px solid #bbf7d0", cursor: "pointer", fontWeight: 600 }}
                    title="Fill all quantities with current Received counts"
                  >
                    📦 Set to Received
                  </button>
                  <button
                    type="button"
                    onClick={handleSetAllOrdered}
                    style={{ fontSize: 11, padding: "3px 7px", borderRadius: 4, background: "#f8fafc", color: "#334155", border: "1px solid #cbd5e1", cursor: "pointer", fontWeight: 600 }}
                    title="Fill all quantities with total Ordered counts"
                  >
                    📋 Set to Ordered
                  </button>
                  <button
                    type="button"
                    onClick={handleSetOnePerSku}
                    style={{ fontSize: 11, padding: "3px 7px", borderRadius: 4, background: "#f8fafc", color: "#334155", border: "1px solid #cbd5e1", cursor: "pointer", fontWeight: 600 }}
                    title="Set 1 label for each line item (for warehouse shelf bins)"
                  >
                    🏷️ 1/SKU
                  </button>
                  <button
                    type="button"
                    onClick={handleResetZero}
                    style={{ fontSize: 11, padding: "3px 7px", borderRadius: 4, background: "#fff", color: "#64748b", border: "1px solid #e2e8f0", cursor: "pointer" }}
                  >
                    Reset
                  </button>
                </div>
              </div>

              <div style={{ border: "1px solid #e2e8f0", borderRadius: 8, overflow: "hidden", maxHeight: 220, overflowY: "auto" }}>
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
                  <thead>
                    <tr style={{ background: "#f1f5f9", textAlign: "left", color: "#475569", fontWeight: 700, borderBottom: "1px solid #cbd5e1" }}>
                      <th style={{ padding: "6px 10px" }}>Item / SKU</th>
                      <th style={{ padding: "6px 10px", textAlign: "center" }}>Received</th>
                      <th style={{ padding: "6px 10px", textAlign: "right", width: 100 }}>Stickers to Print</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lineItems.map((li) => {
                      const qty = quantities[li.id] ?? 0;
                      return (
                        <tr key={li.id} style={{ borderBottom: "1px solid #f1f5f9" }}>
                          <td style={{ padding: "6px 10px" }}>
                            <div style={{ fontWeight: 600, color: "#0f172a" }}>
                              {li.productTitle || "Untitled Product"}
                            </div>
                            <div style={{ fontSize: 11, color: "#64748b" }}>
                              SKU: {li.sku || "No SKU"} {li.variantTitle && li.variantTitle !== "Default Title" ? `• ${li.variantTitle}` : ""}
                            </div>
                          </td>
                          <td style={{ padding: "6px 10px", textAlign: "center" }}>
                            <span style={{ fontWeight: 700, color: li.quantityReceived > 0 ? "#166534" : "#64748b" }}>
                              {li.quantityReceived}
                            </span>
                            <span style={{ color: "#94a3b8", fontSize: 11 }}> / {li.quantityOrdered}</span>
                          </td>
                          <td style={{ padding: "6px 10px", textAlign: "right" }}>
                            <input
                              type="number"
                              min={0}
                              value={qty}
                              onChange={(e) => {
                                const val = Math.max(0, parseInt(e.target.value || "0", 10));
                                setQuantities((prev) => ({ ...prev, [li.id]: val }));
                              }}
                              style={{
                                width: 65,
                                border: "1px solid #cbd5e1",
                                borderRadius: 6,
                                padding: "3px 6px",
                                textAlign: "right",
                                fontWeight: 700,
                                fontSize: 12,
                              }}
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* Right Column: Live WYSIWYG Preview */}
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <label style={{ fontSize: 12, fontWeight: 700, color: "#334155" }}>
              Live Label Preview ({currentPreset.name})
            </label>
            
            <div
              style={{
                flex: 1,
                background: "#f1f5f9",
                borderRadius: 10,
                border: "2px dashed #cbd5e1",
                padding: 16,
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "center",
                minHeight: 280,
              }}
            >
              {previewItem ? (
                <div
                  style={{
                    background: "#fff",
                    boxShadow: "0 4px 12px rgba(0,0,0,0.08)",
                    border: "1px solid #e2e8f0",
                    borderRadius: 4,
                    padding: "10px 14px",
                    width: "100%",
                    maxWidth: 320,
                    boxSizing: "border-box",
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "center",
                    justifyContent: "center",
                    textAlign: "center",
                  }}
                >
                  {/* Top: PO Ref and Price */}
                  <div style={{ width: "100%", display: "flex", justifyContent: "space-between", fontSize: 10, color: "#64748b", fontWeight: 600, marginBottom: 4 }}>
                    {showPoRef && <span>PO #{poNumber}</span>}
                    {showPrice && previewItem.price && (
                      <span style={{ fontWeight: 700, color: "#0f172a" }}>
                        {currency} {previewItem.price}
                      </span>
                    )}
                  </div>

                  {/* Product Title */}
                  {showProductTitle && (
                    <div style={{ fontSize: 12, fontWeight: 700, color: "#0f172a", lineHeight: 1.2, maxWidth: "100%", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {previewItem.productTitle || "Product Title"}
                    </div>
                  )}

                  {/* Variant Title */}
                  {showVariantTitle && previewItem.variantTitle && previewItem.variantTitle !== "Default Title" && (
                    <div style={{ fontSize: 11, color: "#475569", marginTop: 2 }}>
                      {previewItem.variantTitle}
                    </div>
                  )}

                  {/* Barcode SVG */}
                  {showBarcode && (
                    <div
                      style={{ margin: "6px 0", width: "100%" }}
                      dangerouslySetInnerHTML={{
                        __html: generateCode128Svg(previewItem.sku || previewItem.id || "STOCKLY", {
                          height: selectedPreset === "thermal_2x1" ? 28 : 38,
                          barWidth: 1.4,
                          fontSize: 10,
                          includeText: false,
                        }),
                      }}
                    />
                  )}

                  {/* SKU Text */}
                  {showSku && (
                    <div style={{ fontFamily: "monospace, Courier, monospace", fontSize: 12, fontWeight: 700, color: "#0f172a", letterSpacing: 1 }}>
                      {previewItem.sku || previewItem.id}
                    </div>
                  )}
                </div>
              ) : (
                <div style={{ color: "#94a3b8", fontSize: 13 }}>
                  No items selected to print
                </div>
              )}

              <div style={{ marginTop: 14, fontSize: 11, color: "#64748b", textAlign: "center" }}>
                Label Dimensions: <strong>{currentPreset.width} × {currentPreset.height}</strong>
                <br />
                Vectors render at 300+ DPI on thermal & laser printers
              </div>
            </div>
          </div>
        </div>

        {/* Modal Footer */}
        <div
          style={{
            padding: "14px 20px",
            borderTop: "1px solid #e2e8f0",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            background: "#f8fafc",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13 }}>
            <span style={{ color: "#64748b" }}>Total Labels:</span>
            <span style={{ fontWeight: 800, color: "#0f172a", fontSize: 15, background: "#e2e8f0", padding: "2px 8px", borderRadius: 12 }}>
              {totalLabelsToPrint}
            </span>
            {currentPreset.isSheet && (
              <span style={{ fontSize: 11.5, color: "#64748b" }}>
                (~{Math.ceil(totalLabelsToPrint / 30)} Avery sheet{Math.ceil(totalLabelsToPrint / 30) === 1 ? "" : "s"})
              </span>
            )}
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <button
              type="button"
              onClick={onClose}
              style={{
                background: "#fff",
                border: "1px solid #cbd5e1",
                color: "#475569",
                borderRadius: 6,
                padding: "8px 16px",
                fontSize: 13,
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={totalLabelsToPrint === 0}
              onClick={handlePrint}
              style={{
                background: totalLabelsToPrint === 0 ? "#94a3b8" : "#2563eb",
                border: "none",
                color: "#fff",
                borderRadius: 6,
                padding: "8px 18px",
                fontSize: 13,
                fontWeight: 700,
                cursor: totalLabelsToPrint === 0 ? "not-allowed" : "pointer",
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                boxShadow: totalLabelsToPrint === 0 ? "none" : "0 2px 4px rgba(37, 99, 235, 0.3)",
              }}
            >
              <span>🖨️</span>
              <span>Print {totalLabelsToPrint} Label{totalLabelsToPrint === 1 ? "" : "s"}</span>
            </button>
          </div>
        </div>
      </div>

      {/* HIDDEN PRINT-ONLY CONTAINER & STYLES */}
      <style
        dangerouslySetInnerHTML={{
          __html: `
            @media screen {
              #stockly-barcode-print-container {
                display: none !important;
              }
            }

            @media print {
              /* Hide all standard screen DOM elements */
              body * {
                visibility: hidden !important;
              }

              /* Page sizing based on selected preset */
              @page {
                size: ${currentPreset.pageSize};
                margin: 0mm;
              }

              /* Reveal print container */
              #stockly-barcode-print-container,
              #stockly-barcode-print-container * {
                visibility: visible !important;
              }

              #stockly-barcode-print-container {
                display: block !important;
                position: absolute !important;
                left: 0 !important;
                top: 0 !important;
                width: 100% !important;
                margin: 0 !important;
                padding: 0 !important;
                background: #fff !important;
              }

              ${
                currentPreset.isSheet
                  ? `
                  /* Avery 5160 30-up Grid: 3 columns x 10 rows on 8.5" x 11" Letter */
                  .stockly-avery-sheet {
                    display: grid;
                    grid-template-columns: repeat(3, 2.625in);
                    grid-auto-rows: 1in;
                    column-gap: 0.125in;
                    row-gap: 0in;
                    padding-top: 0.5in;
                    padding-left: 0.1875in;
                    box-sizing: border-box;
                    page-break-after: always;
                    break-after: page;
                  }

                  .stockly-print-label-item {
                    width: 2.625in;
                    height: 1in;
                    box-sizing: border-box;
                    display: flex;
                    flex-direction: column;
                    align-items: center;
                    justifyContent: center;
                    text-align: center;
                    overflow: hidden;
                    padding: 2px 4px;
                  }
                  `
                  : `
                  /* Continuous Thermal Roll: 1 label per page */
                  .stockly-thermal-roll {
                    display: block;
                  }

                  .stockly-print-label-item {
                    width: ${currentPreset.width};
                    height: ${currentPreset.height};
                    box-sizing: border-box;
                    display: flex;
                    flex-direction: column;
                    align-items: center;
                    justifyContent: center;
                    text-align: center;
                    overflow: hidden;
                    padding: 3px 6px;
                    page-break-after: always;
                    break-after: page;
                  }
                  `
              }
            }
          `,
        }}
      />

      {/* Print DOM Tree */}
      <div id="stockly-barcode-print-container">
        {currentPreset.isSheet ? (
          // Group into pages of 30 for Avery 5160
          chunkArray(expandedLabels, 30).map((sheetItems, pageIdx) => (
            <div key={`sheet-${pageIdx}`} className="stockly-avery-sheet">
              {sheetItems.map((item, idx) => (
                <div key={`label-sheet-${pageIdx}-${idx}`} className="stockly-print-label-item">
                  {renderLabelCard(item, {
                    showProductTitle,
                    showVariantTitle,
                    showSku,
                    showBarcode,
                    showPrice,
                    showPoRef,
                    poNumber,
                    currency,
                    preset: currentPreset,
                  })}
                </div>
              ))}
            </div>
          ))
        ) : (
          <div className="stockly-thermal-roll">
            {expandedLabels.map((item, idx) => (
              <div key={`label-thermal-${idx}`} className="stockly-print-label-item">
                {renderLabelCard(item, {
                  showProductTitle,
                  showVariantTitle,
                  showSku,
                  showBarcode,
                  showPrice,
                  showPoRef,
                  poNumber,
                  currency,
                  preset: currentPreset,
                })}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

interface RenderLabelCardOptions {
  showProductTitle: boolean;
  showVariantTitle: boolean;
  showSku: boolean;
  showBarcode: boolean;
  showPrice: boolean;
  showPoRef: boolean;
  poNumber: number | string;
  currency?: string | null;
  preset: LabelPresetConfig;
}

function renderLabelCard(item: PrintableLineItem, opts: RenderLabelCardOptions) {
  const barcodeHeight = opts.preset.id === "thermal_2x1" ? 24 : opts.preset.id === "thermal_4x6" ? 64 : 32;

  return (
    <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", textAlign: "center", overflow: "hidden", lineHeight: 1.1 }}>
      {/* Top Header Line */}
      {(opts.showPoRef || (opts.showPrice && item.price)) && (
        <div style={{ width: "100%", display: "flex", justifyContent: "space-between", fontSize: 9, fontWeight: 700, color: "#333", marginBottom: 2 }}>
          {opts.showPoRef && <span>PO #{opts.poNumber}</span>}
          {opts.showPrice && item.price && <span>{opts.currency ?? "USD"} {item.price}</span>}
        </div>
      )}

      {/* Product Title */}
      {opts.showProductTitle && (
        <div style={{ fontSize: opts.preset.id === "thermal_4x6" ? 14 : 10.5, fontWeight: 700, color: "#000", maxWidth: "100%", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {item.productTitle || "Product Title"}
        </div>
      )}

      {/* Variant Title */}
      {opts.showVariantTitle && item.variantTitle && item.variantTitle !== "Default Title" && (
        <div style={{ fontSize: opts.preset.id === "thermal_4x6" ? 12 : 9.5, color: "#333" }}>
          {item.variantTitle}
        </div>
      )}

      {/* Barcode SVG */}
      {opts.showBarcode && (
        <div
          style={{ width: "100%", margin: "2px 0" }}
          dangerouslySetInnerHTML={{
            __html: generateCode128Svg(item.sku || item.id || "STOCKLY", {
              height: barcodeHeight,
              barWidth: opts.preset.id === "thermal_4x6" ? 2.2 : 1.3,
              fontSize: 9,
              includeText: false,
            }),
          }}
        />
      )}

      {/* SKU Text */}
      {opts.showSku && (
        <div style={{ fontFamily: "monospace, Courier, monospace", fontSize: opts.preset.id === "thermal_4x6" ? 14 : 10.5, fontWeight: 700, color: "#000", letterSpacing: 0.8 }}>
          {item.sku || item.id}
        </div>
      )}
    </div>
  );
}

function chunkArray<T>(arr: T[], size: number): T[][] {
  const result: T[][] = [];
  for (let i = 0; i < arr.length; i += size) {
    result.push(arr.slice(i, i + size));
  }
  return result;
}
