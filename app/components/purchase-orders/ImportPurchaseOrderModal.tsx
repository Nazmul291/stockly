import { useState, useMemo } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router";
import {
  parseCsvString,
  autoDetectFieldMappings,
  parseNumericValue,
  type CsvParseResult,
  type CsvFieldMapping,
} from "../../lib/csv-parser";
import type { ReconciliationResult } from "../../lib/purchase-order-import.server";
import { usePurchaseOrderActionsStore } from "../../stores/purchase-order-actions-store";
import { PAYMENT_TERMS_OPTIONS, CURRENCY_OPTIONS } from "../../lib/supplier-options";

const NEW_SUPPLIER = "__new__";

type SupplierOption = { id: string; name: string; paymentTerms?: string | null; currency?: string | null };
type LocationOption = { id: string; name: string };

export type ImportPurchaseOrderModalProps = {
  suppliers: SupplierOption[];
  locations: LocationOption[];
  onClose: () => void;
};

type Step = "upload" | "reconcile" | "confirm";

export function ImportPurchaseOrderModal({ suppliers, locations, onClose }: ImportPurchaseOrderModalProps) {
  const navigate = useNavigate();

  // Wizard Step
  const [step, setStep] = useState<Step>("upload");

  // Selection states
  const [selectedSupplierId, setSelectedSupplierId] = useState<string>(suppliers[0]?.id || "");
  const [selectedLocationId, setSelectedLocationId] = useState<string>(locations[0]?.id || "");

  // CSV parsing state
  const [csvFileName, setCsvFileName] = useState<string>("");
  const [csvResult, setCsvResult] = useState<CsvParseResult | null>(null);
  const [fieldMapping, setFieldMapping] = useState<CsvFieldMapping>({
    sku: null,
    barcode: null,
    title: null,
    quantity: null,
    unitCost: null,
    location: null,
    vendor: null,
    tags: null,
  });

  // Reconciliation state
  const [isReconciling, setIsReconciling] = useState(false);
  const [reconciledData, setReconciledData] = useState<ReconciliationResult | null>(null);
  const [autoCreateDrafts, setAutoCreateDrafts] = useState<boolean>(true);
  const [itemOverrides, setItemOverrides] = useState<Record<string, { variantId?: string; title?: string; cost?: number }>>({});

  // Submission state
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [referenceNumber, setReferenceNumber] = useState("");
  const [supplierNote, setSupplierNote] = useState("Imported from CSV");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const { createSupplier: submitCreateSupplier, creatingSupplier, supplierError: storeSupplierError } = usePurchaseOrderActionsStore();

  const [supplierList, setSupplierList] = useState<SupplierOption[]>(suppliers);
  const [showNewSupplierForm, setShowNewSupplierForm] = useState(suppliers.length === 0);

  // New supplier fields
  const [newSupplierName, setNewSupplierName] = useState("");
  const [newSupplierContactName, setNewSupplierContactName] = useState("");
  const [newSupplierEmail, setNewSupplierEmail] = useState("");
  const [newSupplierPhone, setNewSupplierPhone] = useState("");
  const [newSupplierWebsite, setNewSupplierWebsite] = useState("");
  const [newSupplierAddress1, setNewSupplierAddress1] = useState("");
  const [newSupplierAddress2, setNewSupplierAddress2] = useState("");
  const [newSupplierCity, setNewSupplierCity] = useState("");
  const [newSupplierProvince, setNewSupplierProvince] = useState("");
  const [newSupplierZip, setNewSupplierZip] = useState("");
  const [newSupplierCountry, setNewSupplierCountry] = useState("");
  const [newSupplierPaymentTerms, setNewSupplierPaymentTerms] = useState("");
  const [newSupplierCurrency, setNewSupplierCurrency] = useState("");
  const [newSupplierLeadTime, setNewSupplierLeadTime] = useState("");
  const [supplierError, setSupplierError] = useState<string | null>(null);

  const selectedSupplier = useMemo(
    () => supplierList.find((s) => s.id === selectedSupplierId),
    [supplierList, selectedSupplierId]
  );
  const selectedLocation = useMemo(
    () => locations.find((l) => l.id === selectedLocationId),
    [locations, selectedLocationId]
  );

  function handleSupplierChange(value: string) {
    if (value === NEW_SUPPLIER) {
      setShowNewSupplierForm(true);
      return;
    }
    setSelectedSupplierId(value);
    setShowNewSupplierForm(false);
  }

  function resetNewSupplierForm() {
    setNewSupplierName("");
    setNewSupplierContactName("");
    setNewSupplierEmail("");
    setNewSupplierPhone("");
    setNewSupplierWebsite("");
    setNewSupplierAddress1("");
    setNewSupplierAddress2("");
    setNewSupplierCity("");
    setNewSupplierProvince("");
    setNewSupplierZip("");
    setNewSupplierCountry("");
    setNewSupplierPaymentTerms("");
    setNewSupplierCurrency("");
    setNewSupplierLeadTime("");
    setSupplierError(null);
  }

  async function handleCreateNewSupplier() {
    if (!newSupplierName.trim() || !newSupplierEmail.trim() || !newSupplierPhone.trim()) {
      setSupplierError("Company name, email, and phone are required.");
      return;
    }
    setSupplierError(null);
    const result = await submitCreateSupplier({
      name: newSupplierName,
      contactName: newSupplierContactName,
      email: newSupplierEmail,
      phone: newSupplierPhone,
      website: newSupplierWebsite,
      address1: newSupplierAddress1,
      address2: newSupplierAddress2,
      city: newSupplierCity,
      province: newSupplierProvince,
      zip: newSupplierZip,
      country: newSupplierCountry,
      paymentTerms: newSupplierPaymentTerms,
      currency: newSupplierCurrency,
      leadTimeDays: newSupplierLeadTime,
    });
    if (!result.success) {
      setSupplierError(result.error || storeSupplierError || "Failed to create supplier.");
      return;
    }
    const created: SupplierOption = {
      id: result.supplier.id,
      name: result.supplier.name,
      paymentTerms: newSupplierPaymentTerms.trim() || null,
      currency: newSupplierCurrency || null,
    };
    setSupplierList((prev) => [...prev, created]);
    setSelectedSupplierId(result.supplier.id);
    setShowNewSupplierForm(false);
    resetNewSupplierForm();
  }

  // Handle file drop / upload
  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMessage(null);
    setCsvFileName(file.name);

    const reader = new FileReader();
    reader.onload = (event) => {
      const text = event.target?.result as string;
      if (!text) {
        setErrorMessage("The uploaded file appears to be empty.");
        return;
      }
      try {
        const parsed = parseCsvString(text);
        if (parsed.headers.length === 0 || parsed.rows.length === 0) {
          setErrorMessage("Could not parse any valid rows or columns from this CSV.");
          return;
        }
        setCsvResult(parsed);
        const detected = autoDetectFieldMappings(parsed.headers);
        setFieldMapping(detected);
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : "Error parsing CSV file.");
      }
    };
    reader.readAsText(file);
  };

  // Run reconciliation against server
  const handleProceedToReconcile = async () => {
    if (!csvResult || !fieldMapping.sku || !fieldMapping.quantity) {
      setErrorMessage("Please ensure SKU and Quantity columns are mapped.");
      return;
    }
    if (!selectedSupplierId) {
      setErrorMessage("Please select a supplier first.");
      return;
    }

    setErrorMessage(null);
    setIsReconciling(true);

    const payloadRows = csvResult.rows.map((row, idx) => ({
      rowId: `row_${idx + 1}`,
      sku: fieldMapping.sku ? row[fieldMapping.sku] : undefined,
      barcode: fieldMapping.barcode ? row[fieldMapping.barcode] : undefined,
      title: fieldMapping.title ? row[fieldMapping.title] : undefined,
      quantity: parseNumericValue(fieldMapping.quantity ? row[fieldMapping.quantity] : "1", 1),
      unitCost: fieldMapping.unitCost ? parseNumericValue(row[fieldMapping.unitCost], 0) : undefined,
      location: fieldMapping.location ? row[fieldMapping.location] : undefined,
      vendor: fieldMapping.vendor ? row[fieldMapping.vendor] : undefined,
      tags: fieldMapping.tags ? row[fieldMapping.tags] : undefined,
    }));

    try {
      const res = await fetch("/api/purchase-orders/import-csv", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          intent: "reconcile",
          rows: payloadRows,
        }),
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        setErrorMessage(data.error || "Failed to reconcile CSV rows.");
        setIsReconciling(false);
        return;
      }

      setReconciledData(data as ReconciliationResult);
      setStep("reconcile");
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Network error during reconciliation.");
    } finally {
      setIsReconciling(false);
    }
  };

  // Reconciled items with overrides applied
  const resolvedItems = useMemo(() => {
    if (!reconciledData) return [];
    return reconciledData.items.map((item) => {
      const override = itemOverrides[item.rowId];
      if (override?.variantId && item.candidates) {
        const picked = item.candidates.find((c) => c.variantId === override.variantId);
        if (picked) {
          return {
            ...item,
            status: "matched" as const,
            matchedProduct: {
              productId: picked.productId,
              variantId: picked.variantId,
              productTitle: picked.productTitle,
              variantTitle: picked.variantTitle,
              sku: picked.sku,
              barcode: null,
              imageUrl: picked.imageUrl,
              currentQuantity: 0,
              unitCost: override.cost ?? item.unitCost,
            },
          };
        }
      }
      return item;
    });
  }, [reconciledData, itemOverrides]);

  const orderStats = useMemo(() => {
    let totalUnits = 0;
    let totalCost = 0;
    let matchedCount = 0;
    let unmatchedCount = 0;

    for (const item of resolvedItems) {
      totalUnits += item.quantity;
      const cost = item.matchedProduct?.unitCost ?? item.unitCost ?? 0;
      totalCost += cost * item.quantity;
      if (item.status === "matched") {
        matchedCount++;
      } else {
        unmatchedCount++;
      }
    }

    return { totalUnits, totalCost, matchedCount, unmatchedCount, totalItems: resolvedItems.length };
  }, [resolvedItems]);

  // Execute Import
  const handleExecuteImport = async () => {
    if (!selectedSupplierId) {
      setErrorMessage("Supplier is required.");
      return;
    }

    setErrorMessage(null);
    setIsSubmitting(true);

    const matchedLines = resolvedItems
      .filter((i) => i.status === "matched" && i.matchedProduct)
      .map((i) => ({
        productId: i.matchedProduct!.productId,
        productTitle: i.matchedProduct!.productTitle,
        variantTitle: i.matchedProduct!.variantTitle,
        variantId: i.matchedProduct!.variantId,
        quantityOrdered: i.quantity,
        unitCost: i.matchedProduct!.unitCost ?? i.unitCost,
        sku: i.matchedProduct!.sku || i.rawSku,
        imageUrl: i.matchedProduct!.imageUrl,
        locationId: selectedLocationId || null,
        locationName: selectedLocation?.name || null,
      }));

    const unmatchedItems = resolvedItems.filter((i) => i.status !== "matched");

    const unmatchedDrafts = autoCreateDrafts
      ? unmatchedItems.map((i) => ({
          rowId: i.rowId,
          title: i.rawTitle || i.rawSku || "Supplier Product",
          sku: i.rawSku || `SKU-${Date.now().toString().slice(-6)}`,
          barcode: i.rawBarcode || undefined,
          quantityOrdered: i.quantity,
          unitCost: i.unitCost,
          vendor: i.rawVendor || undefined,
          tags: i.rawTags || undefined,
        }))
      : [];

    const customLines = !autoCreateDrafts
      ? unmatchedItems.map((i) => ({
          rowId: i.rowId,
          productTitle: i.rawTitle || i.rawSku || "Custom Product",
          variantTitle: "Default Title",
          sku: i.rawSku || null,
          quantityOrdered: i.quantity,
          unitCost: i.unitCost,
          locationId: selectedLocationId || null,
          locationName: selectedLocation?.name || null,
        }))
      : [];

    if (matchedLines.length === 0 && unmatchedDrafts.length === 0 && customLines.length === 0) {
      setErrorMessage("No valid lines to import.");
      setIsSubmitting(false);
      return;
    }

    try {
      const res = await fetch("/api/purchase-orders/import-csv", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          intent: "execute_import",
          supplierId: selectedSupplierId,
          destinationLocationId: selectedLocationId,
          destinationLocationName: selectedLocation?.name,
          matchedLines,
          unmatchedDrafts,
          customLines,
          referenceNumber,
          supplierNote,
          currency: selectedSupplier?.currency || undefined,
        }),
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        setErrorMessage(data.error || "Failed to create purchase order.");
        setIsSubmitting(false);
        return;
      }

      onClose();
      navigate(`/app/purchase-orders/${data.purchaseOrderId}`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Network error creating purchase order.");
      setIsSubmitting(false);
    }
  };

  return createPortal(
    <div
      role="presentation"
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(15, 23, 42, 0.65)",
        backdropFilter: "blur(4px)",
        zIndex: 1000,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 16,
        fontFamily: "Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && !isSubmitting) onClose();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape" && !isSubmitting) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="import-modal-title"
        style={{
          background: "#fff",
          borderRadius: 14,
          width: "100%",
          maxWidth: 860,
          maxHeight: "90vh",
          display: "flex",
          flexDirection: "column",
          boxShadow: "0 25px 50px -12px rgba(0, 0, 0, 0.25)",
          overflow: "hidden",
          border: "1px solid #e2e8f0",
        }}
      >
        {/* Modal Header */}
        <div
          style={{
            padding: "18px 24px",
            borderBottom: "1px solid #f1f5f9",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            background: "#ffffff",
          }}
        >
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <span id="import-modal-title" style={{ fontSize: 18, fontWeight: 700, color: "#0f172a" }}>Import Purchase Order from CSV</span>
              <span
                style={{
                  fontSize: 11,
                  fontWeight: 600,
                  color: "#2563eb",
                  background: "#eff6ff",
                  padding: "2px 8px",
                  borderRadius: 12,
                  border: "1px solid #bfdbfe",
                }}
              >
                Zero-Regression Safety
              </span>
            </div>
            <p style={{ margin: "2px 0 0", fontSize: 12.5, color: "#64748b" }}>
              Upload a supplier wholesale manifest or order sheet to create a structured purchase order.
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            style={{
              background: "none",
              border: "none",
              cursor: "pointer",
              color: "#94a3b8",
              fontSize: 20,
              lineHeight: 1,
              padding: 6,
              borderRadius: 6,
            }}
          >
            ✕
          </button>
        </div>

        {/* Stepper Indicator */}
        <div
          style={{
            display: "flex",
            borderBottom: "1px solid #e2e8f0",
            background: "#f8fafc",
            padding: "8px 24px",
            gap: 16,
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 6,
              fontSize: 12,
              fontWeight: 600,
              color: step === "upload" ? "#2563eb" : "#10b981",
            }}
          >
            <span
              style={{
                width: 20,
                height: 20,
                borderRadius: "50%",
                background: step === "upload" ? "#2563eb" : "#10b981",
                color: "#fff",
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                fontSize: 11,
              }}
            >
              1
            </span>
            <span>Upload & Map</span>
          </div>

          <div style={{ color: "#cbd5e1" }}>→</div>

          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 6,
              fontSize: 12,
              fontWeight: 600,
              color: step === "reconcile" ? "#2563eb" : step === "confirm" ? "#10b981" : "#94a3b8",
            }}
          >
            <span
              style={{
                width: 20,
                height: 20,
                borderRadius: "50%",
                background: step === "reconcile" ? "#2563eb" : step === "confirm" ? "#10b981" : "#e2e8f0",
                color: step === "confirm" || step === "reconcile" ? "#fff" : "#64748b",
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                fontSize: 11,
              }}
            >
              2
            </span>
            <span>Reconcile & Match</span>
          </div>

          <div style={{ color: "#cbd5e1" }}>→</div>

          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 6,
              fontSize: 12,
              fontWeight: 600,
              color: step === "confirm" ? "#2563eb" : "#94a3b8",
            }}
          >
            <span
              style={{
                width: 20,
                height: 20,
                borderRadius: "50%",
                background: step === "confirm" ? "#2563eb" : "#e2e8f0",
                color: step === "confirm" ? "#fff" : "#64748b",
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                fontSize: 11,
              }}
            >
              3
            </span>
            <span>Confirm & Generate</span>
          </div>
        </div>

        {/* Error Alert */}
        {errorMessage && (
          <div
            style={{
              margin: "12px 24px 0",
              background: "#fef2f2",
              border: "1px solid #fecaca",
              borderRadius: 8,
              padding: "10px 14px",
              color: "#991b1b",
              fontSize: 12.5,
              display: "flex",
              alignItems: "center",
              gap: 8,
            }}
          >
            <span>⚠️</span>
            <span>{errorMessage}</span>
          </div>
        )}

        {/* Modal Body */}
        <div style={{ overflowY: "auto", flex: 1, padding: "20px 24px" }}>
          {/* STEP 1: UPLOAD & MAP */}
          {step === "upload" && (
            <div>
              {/* Supplier & Location Row */}
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16, marginBottom: showNewSupplierForm ? 12 : 20 }}>
                <div>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                    <label htmlFor="importSupplierSelect" style={{ fontSize: 12.5, fontWeight: 600, color: "#334155", margin: 0 }}>
                      Supplier <span style={{ color: "#ef4444" }}>*</span>
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setShowNewSupplierForm((prev) => !prev);
                        setSupplierError(null);
                      }}
                      style={{
                        background: "none",
                        border: "none",
                        color: "#2563eb",
                        fontSize: 12,
                        fontWeight: 600,
                        cursor: "pointer",
                        padding: 0,
                      }}
                    >
                      {showNewSupplierForm ? "← Select existing" : "+ New Supplier"}
                    </button>
                  </div>
                  <select
                    id="importSupplierSelect"
                    value={showNewSupplierForm ? NEW_SUPPLIER : selectedSupplierId}
                    onChange={(e) => handleSupplierChange(e.target.value)}
                    style={{
                      width: "100%",
                      padding: "8px 12px",
                      borderRadius: 8,
                      border: "1px solid #cbd5e1",
                      fontSize: 13,
                      background: "#fff",
                    }}
                  >
                    <option value="" disabled>Select Supplier</option>
                    {supplierList.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} {s.currency ? `(${s.currency})` : ""}
                      </option>
                    ))}
                    <option value={NEW_SUPPLIER}>+ New Supplier…</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="importLocationSelect" style={{ display: "block", fontSize: 12.5, fontWeight: 600, color: "#334155", marginBottom: 6 }}>
                    Destination Location <span style={{ color: "#ef4444" }}>*</span>
                  </label>
                  <select
                    id="importLocationSelect"
                    value={selectedLocationId}
                    onChange={(e) => setSelectedLocationId(e.target.value)}
                    style={{
                      width: "100%",
                      padding: "8px 12px",
                      borderRadius: 8,
                      border: "1px solid #cbd5e1",
                      fontSize: 13,
                      background: "#fff",
                    }}
                  >
                    {locations.map((loc) => (
                      <option key={loc.id} value={loc.id}>
                        {loc.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Inline New Supplier Form */}
              {showNewSupplierForm && (
                <div style={{ marginBottom: 20, padding: 14, background: "#f8fafc", borderRadius: 10, border: "1.5px solid #bfdbfe" }}>
                  {(supplierError || storeSupplierError) && (
                    <p style={{ margin: "0 0 10px", fontSize: 12, color: "#b91c1c", fontWeight: 500 }}>
                      ⚠️ {supplierError || storeSupplierError}
                    </p>
                  )}
                  <p style={{ margin: "0 0 10px", fontSize: 12.5, fontWeight: 700, color: "#0f172a" }}>
                    New Supplier Details
                  </p>
                  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    <input
                      type="text"
                      placeholder="Company / Supplier Name *"
                      value={newSupplierName}
                      onChange={(e) => setNewSupplierName(e.target.value)}
                      style={{ width: "100%", border: "1px solid #cbd5e1", borderRadius: 6, padding: "7px 10px", fontSize: 12.5, boxSizing: "border-box" }}
                    />
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                      <input
                        type="text"
                        placeholder="Contact Person Name"
                        value={newSupplierContactName}
                        onChange={(e) => setNewSupplierContactName(e.target.value)}
                        style={{ width: "100%", border: "1px solid #cbd5e1", borderRadius: 6, padding: "7px 10px", fontSize: 12.5, boxSizing: "border-box" }}
                      />
                      <input
                        type="email"
                        placeholder="Email Address *"
                        value={newSupplierEmail}
                        onChange={(e) => setNewSupplierEmail(e.target.value)}
                        style={{ width: "100%", border: "1px solid #cbd5e1", borderRadius: 6, padding: "7px 10px", fontSize: 12.5, boxSizing: "border-box" }}
                      />
                    </div>
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                      <input
                        type="tel"
                        placeholder="Phone Number *"
                        value={newSupplierPhone}
                        onChange={(e) => setNewSupplierPhone(e.target.value)}
                        style={{ width: "100%", border: "1px solid #cbd5e1", borderRadius: 6, padding: "7px 10px", fontSize: 12.5, boxSizing: "border-box" }}
                      />
                      <input
                        type="url"
                        placeholder="Website / Store URL"
                        value={newSupplierWebsite}
                        onChange={(e) => setNewSupplierWebsite(e.target.value)}
                        style={{ width: "100%", border: "1px solid #cbd5e1", borderRadius: 6, padding: "7px 10px", fontSize: 12.5, boxSizing: "border-box" }}
                      />
                    </div>
                    <input
                      type="text"
                      placeholder="Street Address line 1"
                      value={newSupplierAddress1}
                      onChange={(e) => setNewSupplierAddress1(e.target.value)}
                      style={{ width: "100%", border: "1px solid #cbd5e1", borderRadius: 6, padding: "7px 10px", fontSize: 12.5, boxSizing: "border-box" }}
                    />
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8 }}>
                      <input
                        type="text"
                        placeholder="City"
                        value={newSupplierCity}
                        onChange={(e) => setNewSupplierCity(e.target.value)}
                        style={{ width: "100%", border: "1px solid #cbd5e1", borderRadius: 6, padding: "7px 10px", fontSize: 12.5, boxSizing: "border-box" }}
                      />
                      <input
                        type="text"
                        placeholder="State / Province"
                        value={newSupplierProvince}
                        onChange={(e) => setNewSupplierProvince(e.target.value)}
                        style={{ width: "100%", border: "1px solid #cbd5e1", borderRadius: 6, padding: "7px 10px", fontSize: 12.5, boxSizing: "border-box" }}
                      />
                      <input
                        type="text"
                        placeholder="ZIP / Postal Code"
                        value={newSupplierZip}
                        onChange={(e) => setNewSupplierZip(e.target.value)}
                        style={{ width: "100%", border: "1px solid #cbd5e1", borderRadius: 6, padding: "7px 10px", fontSize: 12.5, boxSizing: "border-box" }}
                      />
                    </div>
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8 }}>
                      <select
                        value={newSupplierPaymentTerms}
                        onChange={(e) => setNewSupplierPaymentTerms(e.target.value)}
                        style={{ width: "100%", border: "1px solid #cbd5e1", borderRadius: 6, padding: "7px 10px", fontSize: 12.5, boxSizing: "border-box" }}
                      >
                        <option value="">Payment Terms…</option>
                        {PAYMENT_TERMS_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>{opt.label}</option>
                        ))}
                      </select>
                      <select
                        value={newSupplierCurrency}
                        onChange={(e) => setNewSupplierCurrency(e.target.value)}
                        style={{ width: "100%", border: "1px solid #cbd5e1", borderRadius: 6, padding: "7px 10px", fontSize: 12.5, boxSizing: "border-box" }}
                      >
                        <option value="">Currency…</option>
                        {CURRENCY_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>{opt.label}</option>
                        ))}
                      </select>
                      <input
                        type="number"
                        min={0}
                        placeholder="Lead Time (days)"
                        value={newSupplierLeadTime}
                        onChange={(e) => setNewSupplierLeadTime(e.target.value)}
                        style={{ width: "100%", border: "1px solid #cbd5e1", borderRadius: 6, padding: "7px 10px", fontSize: 12.5, boxSizing: "border-box" }}
                      />
                    </div>
                    <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 6 }}>
                      <button
                        type="button"
                        onClick={() => {
                          setShowNewSupplierForm(false);
                          resetNewSupplierForm();
                        }}
                        style={{ padding: "6px 14px", borderRadius: 6, border: "1px solid #cbd5e1", background: "#fff", color: "#475569", cursor: "pointer", fontSize: 12 }}
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={handleCreateNewSupplier}
                        disabled={!newSupplierName.trim() || !newSupplierEmail.trim() || !newSupplierPhone.trim() || creatingSupplier}
                        style={{
                          padding: "6px 16px",
                          borderRadius: 6,
                          border: "none",
                          background: !newSupplierName.trim() || !newSupplierEmail.trim() || !newSupplierPhone.trim() || creatingSupplier ? "#94a3b8" : "#0f172a",
                          color: "#fff",
                          cursor: !newSupplierName.trim() || !newSupplierEmail.trim() || !newSupplierPhone.trim() || creatingSupplier ? "not-allowed" : "pointer",
                          fontSize: 12,
                          fontWeight: 600,
                        }}
                      >
                        {creatingSupplier ? "Saving Supplier…" : "Save & Select Supplier"}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* File Upload Dropzone */}
              <div
                style={{
                  border: "2px dashed #cbd5e1",
                  borderRadius: 12,
                  padding: "32px 20px",
                  textAlign: "center",
                  background: "#f8fafc",
                  marginBottom: 20,
                  position: "relative",
                  transition: "border-color 0.2s",
                }}
              >
                <input
                  type="file"
                  accept=".csv,text/csv"
                  onChange={handleFileChange}
                  style={{
                    position: "absolute",
                    inset: 0,
                    width: "100%",
                    height: "100%",
                    opacity: 0,
                    cursor: "pointer",
                  }}
                />
                <div style={{ fontSize: 32, marginBottom: 8 }}>📄</div>
                <div style={{ fontWeight: 600, fontSize: 14, color: "#0f172a" }}>
                  {csvFileName ? `Selected: ${csvFileName}` : "Click or drag & drop supplier CSV here"}
                </div>
                <div style={{ fontSize: 12, color: "#64748b", marginTop: 4 }}>
                  Supports UTF-8 CSV manifests, comma, tab, and semicolon separated.
                </div>
              </div>

              {/* Sample Template Download Bar */}
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  background: "#f0fdf4",
                  border: "1px solid #bbf7d0",
                  borderRadius: 8,
                  padding: "8px 14px",
                  marginBottom: 20,
                  fontSize: 12,
                  color: "#166534",
                  flexWrap: "wrap",
                  gap: 8,
                }}
              >
                <span>💡 Need a ready-made supplier template?</span>
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <a
                    href="/sample-purchase-order-template.csv"
                    download="sample-purchase-order-template.csv"
                    style={{ color: "#15803d", fontWeight: 600, textDecoration: "underline", cursor: "pointer" }}
                  >
                    📥 Standard PO Template (.csv)
                  </a>
                  <span style={{ color: "#86efac" }}>|</span>
                  <a
                    href="/sample-alibaba-supplier-packing-list.csv"
                    download="sample-alibaba-supplier-packing-list.csv"
                    style={{ color: "#15803d", fontWeight: 600, textDecoration: "underline", cursor: "pointer" }}
                  >
                    📥 Alibaba Packing List (.csv)
                  </a>
                </div>
              </div>

              {/* Column Mapping Section (If CSV loaded) */}
              {csvResult && (
                <div style={{ background: "#ffffff", border: "1px solid #e2e8f0", borderRadius: 10, padding: 16 }}>
                  <div style={{ fontWeight: 600, fontSize: 13, color: "#0f172a", marginBottom: 12 }}>
                    Column Mapping Configuration ({csvResult.totalRows} rows detected)
                  </div>

                  <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 12, marginBottom: 16 }}>
                    <div>
                      <label htmlFor="importSkuSelect" style={{ fontSize: 12, fontWeight: 600, color: "#475569", display: "block", marginBottom: 4 }}>
                        SKU Column <span style={{ color: "#ef4444" }}>*</span>
                      </label>
                      <select
                        id="importSkuSelect"
                        value={fieldMapping.sku || ""}
                        onChange={(e) => setFieldMapping((m) => ({ ...m, sku: e.target.value || null }))}
                        style={{ width: "100%", padding: "6px 8px", borderRadius: 6, border: "1px solid #cbd5e1", fontSize: 12 }}
                      >
                        <option value="">-- Select SKU --</option>
                        {csvResult.headers.map((h) => (
                          <option key={h} value={h}>{h}</option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label htmlFor="importQuantitySelect" style={{ fontSize: 12, fontWeight: 600, color: "#475569", display: "block", marginBottom: 4 }}>
                        Quantity Column <span style={{ color: "#ef4444" }}>*</span>
                      </label>
                      <select
                        id="importQuantitySelect"
                        value={fieldMapping.quantity || ""}
                        onChange={(e) => setFieldMapping((m) => ({ ...m, quantity: e.target.value || null }))}
                        style={{ width: "100%", padding: "6px 8px", borderRadius: 6, border: "1px solid #cbd5e1", fontSize: 12 }}
                      >
                        <option value="">-- Select Quantity --</option>
                        {csvResult.headers.map((h) => (
                          <option key={h} value={h}>{h}</option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label htmlFor="importTitleSelect" style={{ fontSize: 12, fontWeight: 600, color: "#475569", display: "block", marginBottom: 4 }}>
                        Product Title (Optional)
                      </label>
                      <select
                        id="importTitleSelect"
                        value={fieldMapping.title || ""}
                        onChange={(e) => setFieldMapping((m) => ({ ...m, title: e.target.value || null }))}
                        style={{ width: "100%", padding: "6px 8px", borderRadius: 6, border: "1px solid #cbd5e1", fontSize: 12 }}
                      >
                        <option value="">-- None / Auto --</option>
                        {csvResult.headers.map((h) => (
                          <option key={h} value={h}>{h}</option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label htmlFor="importUnitCostSelect" style={{ fontSize: 12, fontWeight: 600, color: "#475569", display: "block", marginBottom: 4 }}>
                        Unit Cost (Optional)
                      </label>
                      <select
                        id="importUnitCostSelect"
                        value={fieldMapping.unitCost || ""}
                        onChange={(e) => setFieldMapping((m) => ({ ...m, unitCost: e.target.value || null }))}
                        style={{ width: "100%", padding: "6px 8px", borderRadius: 6, border: "1px solid #cbd5e1", fontSize: 12 }}
                      >
                        <option value="">-- None --</option>
                        {csvResult.headers.map((h) => (
                          <option key={h} value={h}>{h}</option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label htmlFor="importBarcodeSelect" style={{ fontSize: 12, fontWeight: 600, color: "#475569", display: "block", marginBottom: 4 }}>
                        Barcode (Optional)
                      </label>
                      <select
                        id="importBarcodeSelect"
                        value={fieldMapping.barcode || ""}
                        onChange={(e) => setFieldMapping((m) => ({ ...m, barcode: e.target.value || null }))}
                        style={{ width: "100%", padding: "6px 8px", borderRadius: 6, border: "1px solid #cbd5e1", fontSize: 12 }}
                      >
                        <option value="">-- None --</option>
                        {csvResult.headers.map((h) => (
                          <option key={h} value={h}>{h}</option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label htmlFor="importVendorSelect" style={{ fontSize: 12, fontWeight: 600, color: "#475569", display: "block", marginBottom: 4 }}>
                        Vendor / Brand (Optional)
                      </label>
                      <select
                        id="importVendorSelect"
                        value={fieldMapping.vendor || ""}
                        onChange={(e) => setFieldMapping((m) => ({ ...m, vendor: e.target.value || null }))}
                        style={{ width: "100%", padding: "6px 8px", borderRadius: 6, border: "1px solid #cbd5e1", fontSize: 12 }}
                      >
                        <option value="">-- None / Auto --</option>
                        {csvResult.headers.map((h) => (
                          <option key={h} value={h}>{h}</option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label htmlFor="importTagsSelect" style={{ fontSize: 12, fontWeight: 600, color: "#475569", display: "block", marginBottom: 4 }}>
                        Tags / Category (Optional)
                      </label>
                      <select
                        id="importTagsSelect"
                        value={fieldMapping.tags || ""}
                        onChange={(e) => setFieldMapping((m) => ({ ...m, tags: e.target.value || null }))}
                        style={{ width: "100%", padding: "6px 8px", borderRadius: 6, border: "1px solid #cbd5e1", fontSize: 12 }}
                      >
                        <option value="">-- None --</option>
                        {csvResult.headers.map((h) => (
                          <option key={h} value={h}>{h}</option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {/* Sample Preview Table */}
                  <div style={{ fontSize: 11.5, color: "#64748b", marginBottom: 6 }}>Preview first 3 rows:</div>
                  <div style={{ overflowX: "auto", border: "1px solid #e2e8f0", borderRadius: 6 }}>
                    <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
                      <thead>
                        <tr style={{ background: "#f8fafc" }}>
                          {csvResult.headers.slice(0, 5).map((h) => (
                            <th key={h} style={{ padding: "6px 10px", textAlign: "left", borderBottom: "1px solid #e2e8f0", fontWeight: 600, color: "#475569" }}>
                              {h}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {csvResult.rows.slice(0, 3).map((r, i) => (
                          <tr key={i} style={{ borderBottom: "1px solid #f1f5f9" }}>
                            {csvResult.headers.slice(0, 5).map((h) => (
                              <td key={h} style={{ padding: "6px 10px", color: "#1e293b" }}>
                                {r[h] || "—"}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* STEP 2: RECONCILE & MATCH */}
          {step === "reconcile" && reconciledData && (
            <div>
              {/* Reconciliation Status Pill Bar */}
              <div style={{ display: "flex", gap: 12, marginBottom: 16 }}>
                <div style={{ flex: 1, background: "#f0fdf4", border: "1px solid #bbf7d0", padding: "10px 14px", borderRadius: 8 }}>
                  <div style={{ fontSize: 11.5, color: "#166534", fontWeight: 600 }}>🟢 Matched in Shopify</div>
                  <div style={{ fontSize: 18, fontWeight: 700, color: "#15803d" }}>{orderStats.matchedCount} items</div>
                </div>

                <div style={{ flex: 1, background: "#fefce8", border: "1px solid #fef08a", padding: "10px 14px", borderRadius: 8 }}>
                  <div style={{ fontSize: 11.5, color: "#854d0e", fontWeight: 600 }}>🟡 Ambiguous Matches</div>
                  <div style={{ fontSize: 18, fontWeight: 700, color: "#a16207" }}>{reconciledData.summary.ambiguous} items</div>
                </div>

                <div style={{ flex: 1, background: "#eff6ff", border: "1px solid #bfdbfe", padding: "10px 14px", borderRadius: 8 }}>
                  <div style={{ fontSize: 11.5, color: "#1e40af", fontWeight: 600 }}>🔴 New / Not in Store</div>
                  <div style={{ fontSize: 18, fontWeight: 700, color: "#1d4ed8" }}>{orderStats.unmatchedCount} items</div>
                </div>
              </div>

              {/* Draft Product Auto-Creation Opt-in Box */}
              {orderStats.unmatchedCount > 0 && (
                <div
                  style={{
                    background: autoCreateDrafts ? "#f8fafc" : "#faf5ff",
                    border: `1.5px solid ${autoCreateDrafts ? "#3b82f6" : "#a855f7"}`,
                    borderRadius: 10,
                    padding: "12px 16px",
                    marginBottom: 18,
                    display: "flex",
                    alignItems: "flex-start",
                    gap: 12,
                  }}
                >
                  <input
                    type="checkbox"
                    id="autoCreateDraftsCheckbox"
                    checked={autoCreateDrafts}
                    onChange={(e) => setAutoCreateDrafts(e.target.checked)}
                    style={{ marginTop: 3, width: 16, height: 16, accentColor: "#2563eb", cursor: "pointer" }}
                  />
                  <div>
                    <label
                      htmlFor="autoCreateDraftsCheckbox"
                      style={{ fontSize: 13, fontWeight: 600, color: "#0f172a", cursor: "pointer" }}
                    >
                      Auto-create {orderStats.unmatchedCount} unmatched item(s) as Draft Products in Shopify (Recommended)
                    </label>
                    <p style={{ margin: "4px 0 0", fontSize: 12, color: "#475569", lineHeight: 1.4 }}>
                      {autoCreateDrafts
                        ? `Shopify will generate official product and variant IDs with status: DRAFT and enable inventory tracking at “${selectedLocation?.name}”. When your supplier shipment arrives, stock receiving will sync to Shopify flawlessly.`
                        : `Unchecked: These items will be added directly to the Purchase Order as Custom / Non-Shopify items without creating products or cluttering your Shopify catalog.`}
                    </p>
                  </div>
                </div>
              )}

              {/* Items Table */}
              <div style={{ border: "1px solid #e2e8f0", borderRadius: 8, overflow: "hidden" }}>
                <div style={{ maxHeight: 300, overflowY: "auto" }}>
                  <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12.5 }}>
                    <thead>
                      <tr style={{ background: "#f8fafc", borderBottom: "1px solid #e2e8f0", position: "sticky", top: 0 }}>
                        <th style={{ padding: "8px 12px", textAlign: "left", color: "#475569" }}>Status</th>
                        <th style={{ padding: "8px 12px", textAlign: "left", color: "#475569" }}>CSV Item</th>
                        <th style={{ padding: "8px 12px", textAlign: "left", color: "#475569" }}>Matched Shopify Product</th>
                        <th style={{ padding: "8px 12px", textAlign: "center", color: "#475569" }}>Qty</th>
                        <th style={{ padding: "8px 12px", textAlign: "right", color: "#475569" }}>Unit Cost</th>
                      </tr>
                    </thead>
                    <tbody>
                      {resolvedItems.map((item) => (
                        <tr key={item.rowId} style={{ borderBottom: "1px solid #f1f5f9" }}>
                          <td style={{ padding: "8px 12px", whiteSpace: "nowrap" }}>
                            {item.status === "matched" ? (
                              <span style={{ fontSize: 11, background: "#dcfce7", color: "#15803d", padding: "2px 6px", borderRadius: 4, fontWeight: 600 }}>
                                Matched
                              </span>
                            ) : autoCreateDrafts ? (
                              <span style={{ fontSize: 11, background: "#dbeafe", color: "#1d4ed8", padding: "2px 6px", borderRadius: 4, fontWeight: 600 }}>
                                Create as Draft
                              </span>
                            ) : (
                              <span style={{ fontSize: 11, background: "#ede9fe", color: "#6d28d9", padding: "2px 6px", borderRadius: 4, fontWeight: 600 }}>
                                Custom Item
                              </span>
                            )}
                          </td>
                          <td style={{ padding: "8px 12px" }}>
                            <div style={{ fontWeight: 600, color: "#0f172a" }}>{item.rawSku || "—"}</div>
                            <div style={{ fontSize: 11.5, color: "#64748b" }}>{item.rawTitle || "No title in CSV"}</div>
                            {(item.rawVendor || item.rawTags) && (
                              <div style={{ fontSize: 11, color: "#64748b", marginTop: 2 }}>
                                {item.rawVendor ? `Vendor: ${item.rawVendor}` : ""}
                                {item.rawVendor && item.rawTags ? " • " : ""}
                                {item.rawTags ? `Tags: ${item.rawTags}` : ""}
                              </div>
                            )}
                          </td>
                          <td style={{ padding: "8px 12px" }}>
                            {item.matchedProduct ? (
                              <div>
                                <div style={{ fontWeight: 500, color: "#0f172a" }}>{item.matchedProduct.productTitle}</div>
                                <div style={{ fontSize: 11.5, color: "#64748b" }}>
                                  SKU: {item.matchedProduct.sku || "None"} • On-Hand: {item.matchedProduct.currentQuantity}
                                </div>
                              </div>
                            ) : item.candidates && item.candidates.length > 0 ? (
                              <div>
                                <select
                                  value={itemOverrides[item.rowId]?.variantId || ""}
                                  onChange={(e) =>
                                    setItemOverrides((prev) => ({
                                      ...prev,
                                      [item.rowId]: { ...prev[item.rowId], variantId: e.target.value },
                                    }))
                                  }
                                  style={{ fontSize: 11.5, padding: "4px 6px", borderRadius: 4, border: "1px solid #cbd5e1", maxWidth: 220 }}
                                >
                                  <option value="">Select matching product ({item.candidates.length} found)</option>
                                  {item.candidates.map((c) => (
                                    <option key={c.variantId} value={c.variantId}>
                                      {c.productTitle} ({c.sku || "No SKU"})
                                    </option>
                                  ))}
                                </select>
                              </div>
                            ) : (
                              <span style={{ color: autoCreateDrafts ? "#94a3b8" : "#7c3aed", fontStyle: "italic", fontSize: 12 }}>
                                {autoCreateDrafts ? "Will be created as Shopify Draft" : "Custom Line (Non-Shopify Item)"}
                              </span>
                            )}
                          </td>
                          <td style={{ padding: "8px 12px", textAlign: "center", fontWeight: 600 }}>
                            {item.quantity}
                          </td>
                          <td style={{ padding: "8px 12px", textAlign: "right" }}>
                            ${(item.matchedProduct?.unitCost ?? item.unitCost ?? 0).toFixed(2)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* STEP 3: CONFIRM & GENERATE */}
          {step === "confirm" && (
            <div>
              <div style={{ background: "#f8fafc", border: "1px solid #e2e8f0", borderRadius: 10, padding: 18, marginBottom: 20 }}>
                <h3 style={{ margin: "0 0 14px", fontSize: 14, fontWeight: 700, color: "#0f172a" }}>
                  Purchase Order Summary
                </h3>

                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14, fontSize: 13 }}>
                  <div>
                    <span style={{ color: "#64748b" }}>Supplier:</span>{" "}
                    <strong style={{ color: "#0f172a" }}>{selectedSupplier?.name}</strong>
                  </div>
                  <div>
                    <span style={{ color: "#64748b" }}>Destination:</span>{" "}
                    <strong style={{ color: "#0f172a" }}>{selectedLocation?.name}</strong>
                  </div>
                  <div>
                    <span style={{ color: "#64748b" }}>Total Unique Items:</span>{" "}
                    <strong style={{ color: "#0f172a" }}>{orderStats.totalItems}</strong>
                  </div>
                  <div>
                    <span style={{ color: "#64748b" }}>Total Units Ordered:</span>{" "}
                    <strong style={{ color: "#0f172a" }}>{orderStats.totalUnits}</strong>
                  </div>
                  <div>
                    <span style={{ color: "#64748b" }}>Estimated Subtotal:</span>{" "}
                    <strong style={{ color: "#16a34a", fontSize: 14 }}>${orderStats.totalCost.toFixed(2)}</strong>
                  </div>
                  <div>
                    <span style={{ color: "#64748b" }}>
                      {autoCreateDrafts ? "Draft Products to Create:" : "Custom Items (Non-Shopify):"}
                    </span>{" "}
                    <strong style={{ color: autoCreateDrafts ? "#2563eb" : "#7c3aed" }}>
                      {orderStats.unmatchedCount}
                    </strong>
                  </div>
                </div>
              </div>

              {/* Optional Fields */}
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14, marginBottom: 16 }}>
                <div>
                  <label htmlFor="importReferenceInput" style={{ display: "block", fontSize: 12, fontWeight: 600, color: "#475569", marginBottom: 4 }}>
                    Reference / Manifest Number (Optional)
                  </label>
                  <input
                    id="importReferenceInput"
                    type="text"
                    placeholder="e.g. PO-MAN-8823"
                    value={referenceNumber}
                    onChange={(e) => setReferenceNumber(e.target.value)}
                    style={{ width: "100%", padding: "7px 10px", borderRadius: 6, border: "1px solid #cbd5e1", fontSize: 12.5 }}
                  />
                </div>

                <div>
                  <label htmlFor="importSupplierNoteInput" style={{ display: "block", fontSize: 12, fontWeight: 600, color: "#475569", marginBottom: 4 }}>
                    Supplier Note
                  </label>
                  <input
                    id="importSupplierNoteInput"
                    type="text"
                    value={supplierNote}
                    onChange={(e) => setSupplierNote(e.target.value)}
                    style={{ width: "100%", padding: "7px 10px", borderRadius: 6, border: "1px solid #cbd5e1", fontSize: 12.5 }}
                  />
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div
          style={{
            padding: "16px 24px",
            borderTop: "1px solid #f1f5f9",
            background: "#ffffff",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          {step === "upload" && (
            <>
              <button
                type="button"
                onClick={onClose}
                style={{
                  background: "#f1f5f9",
                  border: "none",
                  padding: "8px 16px",
                  borderRadius: 8,
                  fontSize: 13,
                  fontWeight: 600,
                  color: "#475569",
                  cursor: "pointer",
                }}
              >
                Cancel
              </button>

              <button
                type="button"
                onClick={handleProceedToReconcile}
                disabled={!csvResult || !fieldMapping.sku || !fieldMapping.quantity || !selectedSupplierId || isReconciling}
                style={{
                  background: !csvResult || !fieldMapping.sku || !fieldMapping.quantity || !selectedSupplierId || isReconciling ? "#94a3b8" : "#2563eb",
                  border: "none",
                  padding: "8px 20px",
                  borderRadius: 8,
                  fontSize: 13,
                  fontWeight: 600,
                  color: "#ffffff",
                  cursor: !csvResult || !fieldMapping.sku || !fieldMapping.quantity || !selectedSupplierId || isReconciling ? "not-allowed" : "pointer",
                }}
              >
                {isReconciling ? "Checking Store Inventory…" : "Review & Match →"}
              </button>
            </>
          )}

          {step === "reconcile" && (
            <>
              <button
                type="button"
                onClick={() => setStep("upload")}
                style={{
                  background: "#f1f5f9",
                  border: "none",
                  padding: "8px 16px",
                  borderRadius: 8,
                  fontSize: 13,
                  fontWeight: 600,
                  color: "#475569",
                  cursor: "pointer",
                }}
              >
                ← Back to Upload
              </button>

              <button
                type="button"
                onClick={() => setStep("confirm")}
                disabled={orderStats.totalItems === 0}
                style={{
                  background: orderStats.totalItems === 0 ? "#94a3b8" : "#2563eb",
                  border: "none",
                  padding: "8px 20px",
                  borderRadius: 8,
                  fontSize: 13,
                  fontWeight: 600,
                  color: "#ffffff",
                  cursor: orderStats.totalItems === 0 ? "not-allowed" : "pointer",
                }}
              >
                Continue to Confirm →
              </button>
            </>
          )}

          {step === "confirm" && (
            <>
              <button
                type="button"
                onClick={() => setStep("reconcile")}
                disabled={isSubmitting}
                style={{
                  background: "#f1f5f9",
                  border: "none",
                  padding: "8px 16px",
                  borderRadius: 8,
                  fontSize: 13,
                  fontWeight: 600,
                  color: "#475569",
                  cursor: "pointer",
                }}
              >
                ← Back
              </button>

              <button
                type="button"
                onClick={handleExecuteImport}
                disabled={isSubmitting}
                style={{
                  background: isSubmitting ? "#94a3b8" : "#16a34a",
                  border: "none",
                  padding: "8px 22px",
                  borderRadius: 8,
                  fontSize: 13,
                  fontWeight: 600,
                  color: "#ffffff",
                  cursor: isSubmitting ? "not-allowed" : "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 8,
                }}
              >
                {isSubmitting ? "Creating Purchase Order…" : "Generate Purchase Order ✓"}
              </button>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
