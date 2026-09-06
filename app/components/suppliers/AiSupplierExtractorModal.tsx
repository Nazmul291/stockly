import { useState, useEffect } from "react";
import type { ExtractedSupplierData, MetafieldExtractionResult } from "../../lib/ai-supplier-extractor.server";

export function AiSupplierExtractorModal({
  productId,
  productTitle,
  currentSupplierName,
  onSuccess,
  onClose,
}: {
  productId: string;
  productTitle: string;
  currentSupplierName?: string | null;
  onSuccess?: (supplier: { id: string; name: string }) => void;
  onClose: () => void;
}) {
  const [loading, setLoading] = useState(true);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<MetafieldExtractionResult | null>(null);
  const [remainingCredits, setRemainingCredits] = useState<number | null>(null);
  const [creditsPercentUsed, setCreditsPercentUsed] = useState<number | null>(null);
  const [supplierForm, setSupplierForm] = useState<ExtractedSupplierData>({
    name: "",
    email: "",
    phone: "",
    leadTimeDays: 7,
    contactName: "",
    website: "",
    paymentTerms: "",
    notes: "",
  });

  useEffect(() => {
    let cancelled = false;
    async function scanMetafields() {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch("/api/ai/extract-supplier", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ productId }),
        });
        const data = (await res.json()) as MetafieldExtractionResult;
        if (cancelled) return;
        if (typeof data.remainingCredits === "number") {
          setRemainingCredits(data.remainingCredits);
        }
        if (typeof (data as any).creditsPercentUsed === "number") {
          setCreditsPercentUsed((data as any).creditsPercentUsed);
        }
        if (!res.ok || data.error) {
          setError(data.explanation || data.error || "Failed to extract supplier from metafields.");
        } else {
          setResult(data);
          if (data.supplier) {
            setSupplierForm({
              name: data.supplier.name || "",
              email: data.supplier.email || "",
              phone: data.supplier.phone || "",
              leadTimeDays: data.supplier.leadTimeDays ?? 7,
              contactName: data.supplier.contactName || "",
              website: data.supplier.website || "",
              paymentTerms: data.supplier.paymentTerms || "",
              notes: data.supplier.notes || "",
            });
          }
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Network error while connecting to AI service.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    scanMetafields();
    return () => {
      cancelled = true;
    };
  }, [productId]);

  async function handleApply() {
    if (!supplierForm.name.trim()) {
      setError("Supplier Name is required.");
      return;
    }

    setApplying(true);
    setError(null);
    try {
      const res = await fetch("/api/ai/extract-supplier", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          productId,
          manualSupplier: supplierForm,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setError(data.error || "Failed to link supplier.");
      } else {
        if (onSuccess && data.supplier) {
          onSuccess(data.supplier);
        }
        onClose();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to apply supplier.");
    } finally {
      setApplying(false);
    }
  }

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        backgroundColor: "rgba(0, 0, 0, 0.5)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        zIndex: 9999,
        padding: 16,
      }}
    >
      <div
        style={{
          background: "#fff",
          borderRadius: 12,
          boxShadow: "0 20px 25px -5px rgba(0, 0, 0, 0.1), 0 10px 10px -5px rgba(0, 0, 0, 0.04)",
          width: "100%",
          maxWidth: 580,
          maxHeight: "90vh",
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
        }}
      >
        {/* Header */}
        <div
          style={{
            padding: "16px 20px",
            borderBottom: "1px solid #e5e7eb",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            background: "#f9fafb",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <span style={{ fontSize: 20 }}>🤖</span>
            <div>
              <h3 style={{ margin: 0, fontSize: 16, fontWeight: 600, color: "#111827" }}>
                AI Supplier Detection
              </h3>
              <p style={{ margin: 0, fontSize: 12, color: "#6b7280" }}>
                Scanning metafields for: <strong>{productTitle}</strong>
              </p>
            </div>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            {remainingCredits !== null && (remainingCredits <= 5 || (creditsPercentUsed !== null && creditsPercentUsed >= 90)) && (
              <span
                style={{
                  fontSize: 11,
                  color: remainingCredits === 0 ? "#dc2626" : "#b45309",
                  fontWeight: 600,
                  background: remainingCredits === 0 ? "#fee2e2" : "#fef3c7",
                  padding: "2px 8px",
                  borderRadius: 12,
                }}
              >
                {remainingCredits === 0 ? "⚠️ 0 credits left" : `⚠️ ${creditsPercentUsed ?? 90}% used`}
              </span>
            )}
            <button
              type="button"
              onClick={onClose}
              style={{
                background: "none",
                border: "none",
                fontSize: 20,
                cursor: "pointer",
                color: "#9ca3af",
                lineHeight: 1,
              }}
            >
              ✕
            </button>
          </div>
        </div>

        {/* Content Body */}
        <div style={{ padding: 20, overflowY: "auto", flex: 1 }}>
          {loading && (
            <div style={{ textAlign: "center", padding: "32px 16px" }}>
              <div
                style={{
                  width: 36,
                  height: 36,
                  border: "3px solid #e5e7eb",
                  borderTopColor: "#4f46e5",
                  borderRadius: "50%",
                  animation: "spin 0.8s linear infinite",
                  margin: "0 auto 16px",
                }}
              />
              <p style={{ margin: "0 0 4px", fontWeight: 600, color: "#374151" }}>
                Reading product metafields & analyzing with AI...
              </p>
              <p style={{ margin: 0, fontSize: 12, color: "#6b7280" }}>
                Stockly AI is inspecting custom vendor keys, JSON payloads, and manufacturer tags.
              </p>
            </div>
          )}

          {error && !loading && (
            <div
              style={{
                padding: "12px 14px",
                background: "#fef2f2",
                border: "1px solid #fecaca",
                borderRadius: 8,
                color: "#991b1b",
                fontSize: 13,
                marginBottom: 16,
              }}
            >
              <strong>Error:</strong> {error}
            </div>
          )}

          {!loading && result && !result.hasSupplier && (
            <div style={{ textAlign: "center", padding: "24px 16px" }}>
              <span style={{ fontSize: 32 }}>🔍</span>
              <h4 style={{ margin: "8px 0 4px", fontSize: 15, color: "#111827" }}>
                No Supplier Metafields Found
              </h4>
              <p style={{ margin: 0, fontSize: 13, color: "#6b7280" }}>
                {result.explanation || "No supplier or manufacturer information could be identified in this product's metafields."}
              </p>
            </div>
          )}

          {!loading && result && result.hasSupplier && (
            <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              {/* Confidence badge & Metafield Source */}
              <div
                style={{
                  padding: "10px 14px",
                  background: "#eef2ff",
                  border: "1px solid #c7d2fe",
                  borderRadius: 8,
                  fontSize: 12,
                  color: "#3730a3",
                  display: "flex",
                  flexDirection: "column",
                  gap: 4,
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <span>
                    ✨ <strong>Supplier Identified</strong> ({Math.round(result.confidence * 100)}% confidence)
                  </span>
                </div>
                {result.matchedMetafields.length > 0 && (
                  <div style={{ fontSize: 11, color: "#4338ca", marginTop: 2 }}>
                    Source Metafields:{" "}
                    {result.matchedMetafields.map((m, idx) => (
                      <code
                        key={idx}
                        style={{
                          background: "#e0e7ff",
                          padding: "1px 5px",
                          borderRadius: 4,
                          marginRight: 4,
                        }}
                      >
                        {m.namespace}.{m.key}
                      </code>
                    ))}
                  </div>
                )}
                {result.explanation && (
                  <p style={{ margin: "4px 0 0", fontSize: 12, color: "#4f46e5" }}>
                    {result.explanation}
                  </p>
                )}
              </div>

              {currentSupplierName && (
                <div style={{ fontSize: 12, color: "#6b7280" }}>
                  Currently Assigned Supplier: <strong>{currentSupplierName}</strong>
                </div>
              )}

              {/* Editable Fields */}
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                <div style={{ gridColumn: "span 2" }}>
                  <label style={{ display: "block", fontSize: 12, fontWeight: 600, color: "#374151", marginBottom: 4 }}>
                    Supplier Name *
                  </label>
                  <input
                    type="text"
                    value={supplierForm.name}
                    onChange={(e) => setSupplierForm({ ...supplierForm, name: e.target.value })}
                    style={{
                      width: "100%",
                      padding: "8px 10px",
                      border: "1px solid #d1d5db",
                      borderRadius: 6,
                      fontSize: 13,
                      boxSizing: "border-box",
                    }}
                    placeholder="e.g. Acme Supplies Ltd"
                  />
                </div>

                <div>
                  <label style={{ display: "block", fontSize: 12, fontWeight: 600, color: "#374151", marginBottom: 4 }}>
                    Contact Email
                  </label>
                  <input
                    type="email"
                    value={supplierForm.email || ""}
                    onChange={(e) => setSupplierForm({ ...supplierForm, email: e.target.value })}
                    style={{
                      width: "100%",
                      padding: "8px 10px",
                      border: "1px solid #d1d5db",
                      borderRadius: 6,
                      fontSize: 13,
                      boxSizing: "border-box",
                    }}
                    placeholder="orders@supplier.com"
                  />
                </div>

                <div>
                  <label style={{ display: "block", fontSize: 12, fontWeight: 600, color: "#374151", marginBottom: 4 }}>
                    Lead Time (Days)
                  </label>
                  <input
                    type="number"
                    min="1"
                    max="180"
                    value={supplierForm.leadTimeDays || 7}
                    onChange={(e) =>
                      setSupplierForm({ ...supplierForm, leadTimeDays: parseInt(e.target.value) || 7 })
                    }
                    style={{
                      width: "100%",
                      padding: "8px 10px",
                      border: "1px solid #d1d5db",
                      borderRadius: 6,
                      fontSize: 13,
                      boxSizing: "border-box",
                    }}
                  />
                </div>

                <div>
                  <label style={{ display: "block", fontSize: 12, fontWeight: 600, color: "#374151", marginBottom: 4 }}>
                    Contact Person
                  </label>
                  <input
                    type="text"
                    value={supplierForm.contactName || ""}
                    onChange={(e) => setSupplierForm({ ...supplierForm, contactName: e.target.value })}
                    style={{
                      width: "100%",
                      padding: "8px 10px",
                      border: "1px solid #d1d5db",
                      borderRadius: 6,
                      fontSize: 13,
                      boxSizing: "border-box",
                    }}
                    placeholder="e.g. John Doe"
                  />
                </div>

                <div>
                  <label style={{ display: "block", fontSize: 12, fontWeight: 600, color: "#374151", marginBottom: 4 }}>
                    Payment Terms
                  </label>
                  <input
                    type="text"
                    value={supplierForm.paymentTerms || ""}
                    onChange={(e) => setSupplierForm({ ...supplierForm, paymentTerms: e.target.value })}
                    style={{
                      width: "100%",
                      padding: "8px 10px",
                      border: "1px solid #d1d5db",
                      borderRadius: 6,
                      fontSize: 13,
                      boxSizing: "border-box",
                    }}
                    placeholder="e.g. Net 30, Due on Receipt"
                  />
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div
          style={{
            padding: "14px 20px",
            borderTop: "1px solid #e5e7eb",
            display: "flex",
            justifyContent: "flex-end",
            gap: 10,
            background: "#f9fafb",
          }}
        >
          <button
            type="button"
            onClick={onClose}
            style={{
              padding: "8px 14px",
              borderRadius: 6,
              border: "1px solid #d1d5db",
              background: "#fff",
              color: "#374151",
              fontSize: 13,
              fontWeight: 500,
              cursor: "pointer",
            }}
          >
            Close
          </button>
          {!loading && result && result.hasSupplier && (
            <button
              type="button"
              disabled={applying}
              onClick={handleApply}
              style={{
                padding: "8px 16px",
                borderRadius: 6,
                border: "none",
                background: applying ? "#9ca3af" : "#4f46e5",
                color: "#fff",
                fontSize: 13,
                fontWeight: 600,
                cursor: applying ? "not-allowed" : "pointer",
                display: "flex",
                alignItems: "center",
                gap: 6,
              }}
            >
              {applying ? "Saving..." : "✓ Confirm & Link Supplier"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
