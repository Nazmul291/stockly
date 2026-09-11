import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Link, useNavigate } from "react-router";
import { ProductPickerModal } from "./ProductPickerModal";
import { Thumbnail } from "./Thumbnail";
import { usePurchaseOrderActionsStore } from "../../stores/purchase-order-actions-store";
import type { CreatedPurchaseOrder } from "../../lib/purchase-order.server";
import { PAYMENT_TERMS_OPTIONS, CURRENCY_OPTIONS, paymentTermsLabel } from "../../lib/supplier-options";
import { ShipToSection, type ShipToValue } from "./ShipToSection";
import { cleanPlatformUrl, PLATFORM_OPTIONS, PLATFORM_THEME, type PlatformOption } from "../../lib/platform-orders";

const NEW_SUPPLIER = "__new__";

export type LineState = {
  productId?: string;
  productTitle: string | null;
  variantTitle: string | null;
  sku: string | null;
  imageUrl: string | null;
  imageAlt: string | null;
  currentQuantity: number;
  price: string | null;
  compareAtPrice: string | null;
  quantityOrdered: string;
  unitCost: string;
  supplierUrl?: string | null;
};
export type CandidateRow = {
  productId: string;
  variantId: string;
  productTitle: string | null;
  variantTitle: string | null;
  sku: string | null;
  imageUrl: string | null;
  imageAlt: string | null;
  currentQuantity: number;
  suggestedQuantity: number;
  unitCost: number | null;
  lastUnitCost?: number | null;
  price: string | null;
  compareAtPrice: string | null;
  supplierUrl?: string | null;
  lastOrderType?: string | null;
  lastPlatformName?: string | null;
  lastCurrency?: string | null;
};

type SupplierOption = { id: string; name: string; paymentTerms: string | null; currency?: string | null };
type LocationOption = { id: string; name: string };

function formatMoney(n: number, curr = "USD"): string {
  const sym = curr === "EUR" ? "€" : curr === "GBP" ? "£" : curr === "JPY" || curr === "CNY" ? "¥" : curr === "BDT" ? "৳" : curr === "INR" ? "₹" : "$";
  return `${sym}${n.toFixed(2)}`;
}

function computeInitialUnitCost(
  row: CandidateRow,
  selectedCurrency = "USD",
  shopCurrency = "USD",
  rates: Record<string, number> = {},
): string {
  // 1. If we have a past recorded unit cost in this exact currency, preserve it
  if (
    row.lastCurrency &&
    row.lastCurrency.toUpperCase() === selectedCurrency.toUpperCase() &&
    row.lastUnitCost != null &&
    row.lastUnitCost > 0
  ) {
    return String(row.lastUnitCost);
  }

  // 2. If row has no shop base cost, return empty
  if (row.unitCost == null || row.unitCost <= 0) {
    return "";
  }

  // 3. If selected currency matches shop base currency, return base cost
  if (selectedCurrency.toUpperCase() === shopCurrency.toUpperCase()) {
    return String(row.unitCost);
  }

  // 4. Convert shop base unit cost (e.g. USD) to selected currency (e.g. CNY)
  const fromRate = rates[selectedCurrency.toUpperCase()] || 1;
  const toRate = rates[shopCurrency.toUpperCase()] || 1;
  const fxRate = fromRate > 0 ? toRate / fromRate : 1;
  if (fxRate > 0) {
    const convertedCost = row.unitCost / fxRate;
    return (Math.round(convertedCost * 100) / 100).toFixed(2);
  }

  return String(row.unitCost);
}

function rowToLine(
  row: CandidateRow,
  selectedCurrency = "USD",
  shopCurrency = "USD",
  rates: Record<string, number> = {},
): LineState {
  return {
    productId: row.productId,
    productTitle: row.productTitle,
    variantTitle: row.variantTitle,
    sku: row.sku,
    imageUrl: row.imageUrl,
    imageAlt: row.imageAlt,
    currentQuantity: row.currentQuantity,
    price: row.price,
    compareAtPrice: row.compareAtPrice,
    // Left empty rather than forced to 1 when there's no suggested quantity
    // to seed it with, so an empty field visibly still needs the
    // merchant's input instead of silently ordering 1 of something they
    // only meant to review.
    quantityOrdered: row.suggestedQuantity > 0 ? String(row.suggestedQuantity) : "",
    unitCost: computeInitialUnitCost(row, selectedCurrency, shopCurrency, rates),
    supplierUrl: row.supplierUrl ?? null,
  };
}

export function CreatePurchaseOrderModal({
  suppliers,
  locations,
  preselect,
  onCreated,
  onClose,
}: {
  suppliers: SupplierOption[];
  locations: LocationOption[];
  // Opens the modal with rows already selected, and (when set) a supplier
  // preselected. `productId` is optional: when present (the product-detail
  // page's use case, replacing the old ProductCreatePoCard) it travels with
  // the submit and triggers the server's "supplier of record" write for that
  // product (see api.purchase-orders.create.ts). Omit it for preselects that
  // span many products with an already-correct supplier (e.g. Reorder
  // Planner) — there's no single product to reassign, and every row's
  // supplier is already right.
  preselect?: {
    productId?: string;
    rows: CandidateRow[];
    defaultSupplierId?: string | null;
    defaultOrderType?: "direct" | "platform";
    defaultPlatformUrl?: string | null;
    defaultPlatformName?: string | null;
    defaultCurrency?: string | null;
  };
  // When provided, the modal stays open on success and shows an inline
  // confirmation instead of navigating to the new PO — the product-detail
  // page uses this to patch its own store and keep the merchant in place.
  onCreated?: (result: { purchaseOrder: CreatedPurchaseOrder; supplierId: string; supplierOfRecordWarning: string | null }) => void;
  onClose: () => void;
}) {
  const navigate = useNavigate();

  const {
    createSupplier: submitCreateSupplier,
    createPurchaseOrder: submitCreatePurchaseOrder,
    creatingSupplier,
    supplierError,
    creatingPurchaseOrder,
    purchaseOrderError,
    reset: resetActionsStore,
  } = usePurchaseOrderActionsStore();
  // The store is a module singleton shared by every page — without this, a
  // previous modal session's leftover error would show the instant this
  // one opens.
  useEffect(() => { resetActionsStore(); }, [resetActionsStore]);

  // Order type: "direct" supplier vs "platform" (AliExpress, Alibaba, etc.)
  const initialPlatformUrl = preselect?.defaultPlatformUrl || preselect?.rows.find((r) => r.supplierUrl)?.supplierUrl || "";
  const initialPlatformDetected = initialPlatformUrl ? cleanPlatformUrl(initialPlatformUrl).detectedPlatform : null;

  const initialOrderType =
    preselect?.defaultOrderType ??
    (preselect?.rows.some((r) => r.lastOrderType === "platform") || initialPlatformUrl ? "platform" : "direct");

  const [orderType, setOrderType] = useState<"direct" | "platform">(initialOrderType);
  const [platformName, setPlatformName] = useState<string>(
    preselect?.defaultPlatformName ?? initialPlatformDetected ?? "AliExpress"
  );
  const [platformUrl, setPlatformUrl] = useState<string>(initialPlatformUrl);
  const [urlWasCleaned, setUrlWasCleaned] = useState(false);

  const initialCurrency =
    preselect?.defaultCurrency ||
    preselect?.rows.find((r) => r.lastCurrency)?.lastCurrency ||
    (preselect?.defaultSupplierId ? suppliers.find((s) => s.id === preselect.defaultSupplierId)?.currency : null) ||
    "USD";
  const [currency, setCurrency] = useState<string>(initialCurrency);
  const [exchangeData, setExchangeData] = useState<{ shopCurrency: string; rates: Record<string, number> } | null>(null);

  useEffect(() => {
    let active = true;
    fetch("/api/currency-rates")
      .then((r) => r.json())
      .then((data) => {
        if (active && data.success) {
          const shopCurr = data.shopCurrency || "USD";
          const rates = data.rates || {};
          setExchangeData({ shopCurrency: shopCurr, rates });

          // If initial currency is foreign and lines were initialized before rates were loaded,
          // dynamically convert any lines carrying raw shop base cost to the selected currency
          if (initialCurrency.toUpperCase() !== shopCurr.toUpperCase() && preselect?.rows?.length) {
            setLines((prev) => {
              const next: Record<string, LineState> = {};
              for (const [vId, line] of Object.entries(prev)) {
                const candidateRow = preselect.rows.find((r) => r.variantId === vId);
                if (candidateRow) {
                  const recalculated = computeInitialUnitCost(candidateRow, initialCurrency, shopCurr, rates);
                  next[vId] = { ...line, unitCost: recalculated };
                } else {
                  next[vId] = line;
                }
              }
              return next;
            });
          }
        }
      })
      .catch((err) => console.warn("Failed to fetch exchange rates:", err));
    return () => { active = false; };
  }, []);

  function handleCurrencyChange(newCurrency: string) {
    const prevCurrency = currency;
    setCurrency(newCurrency);
    if (!exchangeData || prevCurrency.toUpperCase() === newCurrency.toUpperCase()) return;

    const { shopCurrency, rates } = exchangeData;
    const fromPrevRate = rates[prevCurrency.toUpperCase()] || 1;
    const toPrevRate = rates[shopCurrency.toUpperCase()] || 1;
    const prevFxRate = fromPrevRate > 0 ? toPrevRate / fromPrevRate : 1;

    const fromNewRate = rates[newCurrency.toUpperCase()] || 1;
    const toNewRate = rates[shopCurrency.toUpperCase()] || 1;
    const newFxRate = fromNewRate > 0 ? toNewRate / fromNewRate : 1;

    setLines((prev) => {
      const next: Record<string, LineState> = {};
      for (const [vId, line] of Object.entries(prev)) {
        if (line.unitCost.trim() === "" || isNaN(parseFloat(line.unitCost))) {
          next[vId] = line;
          continue;
        }
        const currentCost = parseFloat(line.unitCost);
        // Cost in shop base currency
        const costInShopCurrency = prevCurrency.toUpperCase() === shopCurrency.toUpperCase()
          ? currentCost
          : currentCost * prevFxRate;
        
        // Cost in new currency
        const convertedCost = newCurrency.toUpperCase() === shopCurrency.toUpperCase()
          ? costInShopCurrency
          : costInShopCurrency / newFxRate;
        
        next[vId] = {
          ...line,
          unitCost: (Math.round(convertedCost * 100) / 100).toFixed(2),
        };
      }
      return next;
    });
  }

  // Suppliers created inline this session, merged on top of the `suppliers`
  // prop rather than a useState(suppliers) snapshot — a prop that arrives
  // (or changes) after mount can no longer get locked out. That snapshot is
  // exactly what left the dropdown permanently empty the first time this
  // modal was mounted behind a still-in-flight lazy fetch (Products page).
  const [extraSuppliers, setExtraSuppliers] = useState<SupplierOption[]>([]);
  const supplierList = useMemo(
    () => [...suppliers, ...extraSuppliers].sort((a, b) => a.name.localeCompare(b.name)),
    [suppliers, extraSuppliers],
  );

  // null means "merchant hasn't chosen" — the fallback re-evaluates on
  // every render, so a late-arriving prop still yields a sane default
  // instead of being locked out the way a useState(prop) snapshot would be.
  const [supplierIdOverride, setSupplierIdOverride] = useState<string | null>(null);
  const supplierId = supplierIdOverride ?? preselect?.defaultSupplierId ?? "";
  const [locationIdOverride, setLocationIdOverride] = useState<string | null>(null);
  // null means "deliver to the PO's own location" — the default.
  const [shipTo, setShipTo] = useState<ShipToValue | null>(null);
  const locationId = locationIdOverride ?? locations[0]?.id ?? "";

  const [showNewSupplierForm, setShowNewSupplierForm] = useState(suppliers.length === 0);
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
  // Genuinely mount-once, unlike the fields above — this is merchant-edited
  // state, not a mirror of a prop that can change out from under it. Safe
  // as long as the modal itself is only ever mounted once its data (and
  // preselect, if any) is actually ready, which both call sites already do.
  const [lines, setLines] = useState<Record<string, LineState>>(() =>
    preselect ? Object.fromEntries(preselect.rows.map((r) => [r.variantId, rowToLine(r, initialCurrency)])) : {},
  );
  const [referenceNumber, setReferenceNumber] = useState("");
  const [supplierNote, setSupplierNote] = useState("");
  const [terms, setTerms] = useState("");
  const [tagsInput, setTagsInput] = useState("");
  const [discountAmount, setDiscountAmount] = useState<string>("");
  const [isEditingTargetTotal, setIsEditingTargetTotal] = useState(false);
  const [targetTotalInput, setTargetTotalInput] = useState("");
  const [pickerOpen, setPickerOpen] = useState(false);

  const [detectingUrl, setDetectingUrl] = useState(false);
  const [pendingPlatformUrlData, setPendingPlatformUrlData] = useState<{
    selectedUrl: string;
    selectedPlatformName: string | null;
    candidates: Array<{ url: string; platformName: string | null }>;
  } | null>(null);

  const [detectingSupplier, setDetectingSupplier] = useState(false);
  const [supplierDetectMsg, setSupplierDetectMsg] = useState<{ type: "success" | "error" | "info"; text: string } | null>(null);
  const [pendingSupplierData, setPendingSupplierData] = useState<{
    supplier: any;
    matchedExistingSupplier?: any | null;
    isExisting: boolean;
  } | null>(null);

  const [aiTokensPercentUsed, setAiTokensPercentUsed] = useState<number | null>(null);
  const [aiDetectMsg, setAiDetectMsg] = useState<{ type: "success" | "error" | "info"; text: string } | null>(null);

  useEffect(() => {
    fetch("/api/ai-po-assistant")
      .then((res) => res.json())
      .then((data) => {
        if (data.success && data.usage) {
          setAiTokensPercentUsed(data.usage.percentUsed);
        }
      })
      .catch(() => {});
  }, []);

  const [createdPo, setCreatedPo] = useState<CreatedPurchaseOrder | null>(null);
  const [createWarnings, setCreateWarnings] = useState<string[]>([]);

  const activeProductId = preselect?.productId || Object.values(lines)[0]?.productId;

  function handleSetOrderType(type: "direct" | "platform") {
    setOrderType(type);
    if (type === "platform") {
      setLines((prev) => {
        const entries = Object.entries(prev);
        if (entries.length <= 1) return prev;
        const firstProductId = entries[0][1].productId;
        if (!firstProductId) return prev;
        return Object.fromEntries(entries.filter(([, l]) => l.productId === firstProductId));
      });
    }
  }

  function handlePlatformUrlChange(rawInput: string) {
    if (!rawInput.trim()) {
      setPlatformUrl("");
      setUrlWasCleaned(false);
      return;
    }
    const { cleanUrl, detectedPlatform } = cleanPlatformUrl(rawInput);
    setPlatformUrl(cleanUrl);
    setUrlWasCleaned(cleanUrl !== rawInput.trim());
    if (detectedPlatform) {
      setPlatformName(detectedPlatform);
    }
  }

  async function handleAiDetectPlatformUrl() {
    if (!activeProductId) {
      setAiDetectMsg({ type: "info", text: "Please select a product first to detect its product URL." });
      return;
    }

    setDetectingUrl(true);
    setAiDetectMsg(null);
    setPendingPlatformUrlData(null);
    try {
      const res = await fetch("/api/ai/extract-supplier", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ productId: activeProductId }),
      });
      const data = await res.json();
      if (data.usage?.percentUsed != null) {
        setAiTokensPercentUsed(data.usage.percentUsed);
      }
      if (!res.ok || data.error) {
        if (data.quotaExceeded || data.error === "AI_DAILY_LIMIT_REACHED") {
          setAiDetectMsg({ type: "error", text: data.explanation || "Today's AI daily token limit reached. Resets at 00:00 UTC." });
        } else {
          setAiDetectMsg({ type: "error", text: data.explanation || data.error || "Failed to detect product URL with AI." });
        }
        return;
      }

      const candidates: Array<{ url: string; platformName: string | null }> = [];
      if (Array.isArray(data.supplier?.candidateUrls) && data.supplier.candidateUrls.length > 0) {
        for (const c of data.supplier.candidateUrls) {
          if (c?.url && !candidates.some((x) => x.url === c.url)) {
            candidates.push({
              url: c.url,
              platformName: c.platformName || null,
            });
          }
        }
      } else if (data.supplier?.platformUrl || data.supplier?.website) {
        const u = data.supplier?.platformUrl || data.supplier?.website;
        candidates.push({
          url: u,
          platformName: data.supplier?.platformName || null,
        });
      }

      if (candidates.length > 0) {
        setPendingPlatformUrlData({
          selectedUrl: candidates[0].url,
          selectedPlatformName: candidates[0].platformName,
          candidates,
        });
        setAiDetectMsg({
          type: "info",
          text:
            candidates.length > 1
              ? `✨ Detected ${candidates.length} sourcing links. Select your preferred link below to apply.`
              : `✨ Detected ${candidates[0].platformName || "Platform"} link. Review and accept below to apply.`,
        });
      } else if (data.supplier?.name) {
        setAiDetectMsg({
          type: "info",
          text: `AI identified supplier "${data.supplier.name}", but no direct product link was found in metafields.`,
        });
      } else {
        setAiDetectMsg({
          type: "info",
          text: "No supplier or product URL found in this product's metafields.",
        });
      }
    } catch (err) {
      setAiDetectMsg({ type: "error", text: err instanceof Error ? err.message : "Network error during AI detection." });
    } finally {
      setDetectingUrl(false);
    }
  }

  async function handleAiDetectSupplier() {
    if (!activeProductId) {
      setSupplierDetectMsg({ type: "info", text: "Please select a product first to detect its supplier." });
      return;
    }

    setDetectingSupplier(true);
    setSupplierDetectMsg(null);
    setPendingSupplierData(null);
    try {
      const res = await fetch("/api/ai/extract-supplier", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ productId: activeProductId }),
      });
      const data = await res.json();
      if (data.usage?.percentUsed != null) {
        setAiTokensPercentUsed(data.usage.percentUsed);
      }
      if (!res.ok || data.error) {
        if (data.quotaExceeded || data.error === "AI_DAILY_LIMIT_REACHED") {
          setSupplierDetectMsg({ type: "error", text: data.explanation || "Today's AI daily token limit reached. Resets at 00:00 UTC." });
        } else {
          setSupplierDetectMsg({ type: "error", text: data.explanation || data.error || "Failed to detect supplier with AI." });
        }
        return;
      }

      if (data.hasSupplier && data.supplier?.name) {
        setPendingSupplierData({
          supplier: data.supplier,
          matchedExistingSupplier: data.matchedExistingSupplier || null,
          isExisting: Boolean(data.isExisting),
        });
        setSupplierDetectMsg({
          type: "info",
          text: data.isExisting
            ? `✨ Matched existing supplier "${data.matchedExistingSupplier?.name}". Click Accept to select.`
            : `✨ Detected supplier "${data.supplier.name}". Click Accept to pre-fill.`,
        });
      } else {
        setSupplierDetectMsg({
          type: "info",
          text: "No supplier details found in this product's metafields.",
        });
      }
    } catch (err) {
      setSupplierDetectMsg({ type: "error", text: err instanceof Error ? err.message : "Network error during AI detection." });
    } finally {
      setDetectingSupplier(false);
    }
  }

  const [generatingNote, setGeneratingNote] = useState(false);
  const [pendingAiNote, setPendingAiNote] = useState<string | null>(null);
  const [suggestingTags, setSuggestingTags] = useState(false);
  const [pendingSuggestedTags, setPendingSuggestedTags] = useState<string[] | null>(null);
  const [poAiMsg, setPoAiMsg] = useState<{ type: "success" | "error" | "info"; text: string } | null>(null);

  const TERMS_PRESETS = [
    "Net 15",
    "Net 30",
    "Net 60",
    "Due on Receipt",
    "50% Upfront, 50% Delivery",
    "PIA",
    "COD",
  ];

  async function handleAiGenerateSupplierNote() {
    const activeLines = Object.values(lines).filter((l) => (parseInt(l.quantityOrdered, 10) || 0) > 0);
    const supplier = showNewSupplierForm ? newSupplierName : supplierList.find((s) => s.id === supplierId)?.name || (orderType === "platform" ? platformName : "");

    setGeneratingNote(true);
    setPoAiMsg(null);
    setPendingAiNote(null);
    try {
      const res = await fetch("/api/ai-po-assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "generate_note",
          supplierName: supplier,
          terms: terms.trim() || undefined,
          referenceNumber: referenceNumber.trim() || undefined,
          orderType,
          platformName: orderType === "platform" ? platformName : undefined,
          currency,
          totalCost: netTotal,
          items: activeLines.map((l) => ({
            title: l.productTitle || l.variantTitle || "Product",
            variantTitle: l.variantTitle,
            sku: l.sku,
            quantity: parseInt(l.quantityOrdered, 10) || 0,
            unitCost: parseFloat(l.unitCost) || null,
          })),
        }),
      });
      const data = await res.json();
      if (data.usage?.percentUsed != null) {
        setAiTokensPercentUsed(data.usage.percentUsed);
      }
      if (!res.ok || data.error) {
        setPoAiMsg({ type: "error", text: data.message || data.error || "Failed to generate note." });
        return;
      }
      if (data.note) {
        setPendingAiNote(data.note);
        setPoAiMsg({ type: "info", text: "✨ Generated note preview ready. Click Accept & Insert below." });
      }
    } catch (err) {
      setPoAiMsg({ type: "error", text: "Network error while contacting AI assistant." });
    } finally {
      setGeneratingNote(false);
    }
  }

  async function handleAiSuggestTags() {
    const activeLines = Object.values(lines).filter((l) => (parseInt(l.quantityOrdered, 10) || 0) > 0);
    const supplier = showNewSupplierForm ? newSupplierName : supplierList.find((s) => s.id === supplierId)?.name || (orderType === "platform" ? platformName : "");

    setSuggestingTags(true);
    setPoAiMsg(null);
    setPendingSuggestedTags(null);
    try {
      const res = await fetch("/api/ai-po-assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "suggest_tags",
          supplierName: supplier,
          terms: terms.trim() || undefined,
          referenceNumber: referenceNumber.trim() || undefined,
          orderType,
          platformName: orderType === "platform" ? platformName : undefined,
          items: activeLines.map((l) => ({
            title: l.productTitle || l.variantTitle || "Product",
            variantTitle: l.variantTitle,
            sku: l.sku,
            quantity: parseInt(l.quantityOrdered, 10) || 0,
          })),
        }),
      });
      const data = await res.json();
      if (data.usage?.percentUsed != null) {
        setAiTokensPercentUsed(data.usage.percentUsed);
      }
      if (!res.ok || data.error) {
        setPoAiMsg({ type: "error", text: data.message || data.error || "Failed to suggest tags." });
        return;
      }
      if (data.tags && Array.isArray(data.tags)) {
        setPendingSuggestedTags(data.tags);
        setPoAiMsg({ type: "info", text: `✨ Suggested ${data.tags.length} smart tag(s). Click Accept & Add below.` });
      }
    } catch (err) {
      setPoAiMsg({ type: "error", text: "Network error while suggesting tags." });
    } finally {
      setSuggestingTags(false);
    }
  }

  function handleSupplierChange(value: string) {
    if (value === NEW_SUPPLIER) {
      setShowNewSupplierForm(true);
      return;
    }
    setSupplierIdOverride(value);
    setShowNewSupplierForm(false);
    const picked = supplierList.find((s) => s.id === value);
    if (value && !terms.trim()) {
      if (picked?.paymentTerms) setTerms(paymentTermsLabel(picked.paymentTerms) ?? picked.paymentTerms);
    }
    if (picked?.currency && !preselect?.defaultCurrency) {
      handleCurrencyChange(picked.currency);
    }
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
  }

  async function createNewSupplier() {
    if (!newSupplierName.trim() || !newSupplierEmail.trim() || !newSupplierPhone.trim()) return;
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
    if (!result.success) return; // supplierError already set in the store
    const paymentTerms = newSupplierPaymentTerms.trim() || null;
    setExtraSuppliers((prev) => [...prev, { ...result.supplier, paymentTerms, currency: newSupplierCurrency || null }]);
    setSupplierIdOverride(result.supplier.id);
    setShowNewSupplierForm(false);
    if (!terms.trim() && paymentTerms) setTerms(paymentTermsLabel(paymentTerms) ?? paymentTerms);
    if (newSupplierCurrency && !preselect?.defaultCurrency) handleCurrencyChange(newSupplierCurrency);
    resetNewSupplierForm();
  }

  function toggleLine(row: CandidateRow) {
    const shopCurr = exchangeData?.shopCurrency || "USD";
    const rates = exchangeData?.rates || {};
    setLines((prev) => {
      if (orderType === "platform") {
        if (prev[row.variantId]) {
          const next = { ...prev };
          delete next[row.variantId];
          return next;
        }
        // If selecting a variant from a different product, switch order strictly to this new product
        const hasOtherProduct = Object.values(prev).some((l) => l.productId && l.productId !== row.productId);
        if (hasOtherProduct) {
          if (row.supplierUrl && !platformUrl) {
            handlePlatformUrlChange(row.supplierUrl);
          }
          if (row.lastCurrency && !preselect?.defaultCurrency) {
            handleCurrencyChange(row.lastCurrency);
          }
          return { [row.variantId]: rowToLine(row, row.lastCurrency || currency, shopCurr, rates) };
        }
        if (row.supplierUrl && !platformUrl) {
          handlePlatformUrlChange(row.supplierUrl);
        }
        if (row.lastCurrency && !preselect?.defaultCurrency) {
          handleCurrencyChange(row.lastCurrency);
        }
        return { ...prev, [row.variantId]: rowToLine(row, row.lastCurrency || currency, shopCurr, rates) };
      }

      if (prev[row.variantId]) {
        const next = { ...prev };
        delete next[row.variantId];
        return next;
      }
      return { ...prev, [row.variantId]: rowToLine(row, currency, shopCurr, rates) };
    });
  }

  function updateLine(variantId: string, patch: Partial<LineState>) {
    setLines((prev) => (prev[variantId] ? { ...prev, [variantId]: { ...prev[variantId], ...patch } } : prev));
  }

  function removeLine(variantId: string) {
    setLines((prev) => {
      const next = { ...prev };
      delete next[variantId];
      return next;
    });
  }

  const lineEntries = Object.entries(lines);
  const hasValidLine = lineEntries.some(([, l]) => (parseInt(l.quantityOrdered) || 0) > 0);
  const isDirect = orderType === "direct";
  const canSubmit = isDirect
    ? !!supplierId && !!locationId && hasValidLine && !creatingPurchaseOrder
    : !!platformUrl.trim() && !!locationId && hasValidLine && !creatingPurchaseOrder;

  const subtotal = lineEntries.reduce((sum, [, l]) => sum + (parseInt(l.quantityOrdered) || 0) * (parseFloat(l.unitCost) || 0), 0);
  const parsedDiscount = parseFloat(discountAmount) || 0;
  const netTotal = Math.max(0, subtotal - parsedDiscount);

  const shopCurrency = exchangeData?.shopCurrency || "USD";
  const isForeignCurrency = currency.toUpperCase() !== shopCurrency.toUpperCase();
  const fromRate = exchangeData?.rates?.[currency.toUpperCase()] || 1;
  const toRate = exchangeData?.rates?.[shopCurrency.toUpperCase()] || 1;
  const fxRate = fromRate > 0 ? toRate / fromRate : 1;
  const convertedSubtotal = Math.ceil(subtotal * fxRate * 100) / 100;
  const convertedNetTotal = Math.ceil(netTotal * fxRate * 100) / 100;

  async function handleCreate() {
    const chosenLocation = locations.find((l) => l.id === locationId) ?? null;
    const submitLines = lineEntries
      .map(([variantId, l]) => ({
        variantId,
        quantityOrdered: parseInt(l.quantityOrdered) || 0,
        unitCost: l.unitCost.trim() !== "" && !isNaN(parseFloat(l.unitCost)) ? parseFloat(l.unitCost) : null,
        sku: l.sku,
      }))
      .filter((l) => l.quantityOrdered > 0);
    const tags = tagsInput.split(",").map((t) => t.trim()).filter(Boolean);
    const result = await submitCreatePurchaseOrder({
      orderType,
      currency,
      ...(isDirect ? { supplierId } : { platformName: platformName.trim(), platformUrl: platformUrl.trim() }),
      locationId: chosenLocation?.id ?? "",
      locationName: chosenLocation?.name ?? "",
      lines: submitLines,
      referenceNumber,
      supplierNote,
      terms,
      tags,
      ...(parsedDiscount > 0 ? { discountAmount: String(parsedDiscount) } : {}),
      ...(preselect?.productId ? { productId: preselect.productId } : {}),
      // Only sent when the merchant actually chose another destination;
      // otherwise the server defaults Ship To to the PO's own location.
      ...(shipTo?.savedId
        ? { shipToSavedId: shipTo.savedId }
        : shipTo?.label?.trim()
        ? {
            shipToLabel: shipTo.label,
            shipToContactName: shipTo.contactName ?? "",
            shipToPhone: shipTo.phone ?? "",
            shipToAddress1: shipTo.address1 ?? "",
            shipToAddress2: shipTo.address2 ?? "",
            shipToCity: shipTo.city ?? "",
            shipToProvince: shipTo.province ?? "",
            shipToZip: shipTo.zip ?? "",
            shipToCountry: shipTo.country ?? "",
          }
        : {}),
    });
    if (!result.success) return; // purchaseOrderError already set in the store

    if (!onCreated) {
      // Default, unchanged: Purchase Orders page and Products list both
      // jump straight to the new PO.
      navigate(`/app/purchase-orders/${result.purchaseOrder.purchaseOrderId}`);
      return;
    }
    onCreated({ purchaseOrder: result.purchaseOrder, supplierId: supplierId || "", supplierOfRecordWarning: result.supplierOfRecordWarning });
    setCreatedPo(result.purchaseOrder);
    setCreateWarnings([result.purchaseOrder.costSyncWarning, result.supplierOfRecordWarning].filter((w): w is string => !!w));
  }


  // Portal to <body>, not rendered inline inside <s-page> — matches
  // ManagePurchaseOrderModal's existing pattern. Font is set explicitly
  // because the portal escapes <s-page>'s DOM subtree, where the admin's
  // Inter font is actually applied.
  return createPortal(
    <div
      style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)", zIndex: 1000, display: "flex", alignItems: "center", justifyContent: "center", padding: 16, fontFamily: "Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif" }}
      onClick={(e) => { if (e.target === e.currentTarget && !createdPo) onClose(); }}
    >
      <div style={{ background: "#fff", borderRadius: 12, width: "100%", maxWidth: 820, maxHeight: "88vh", display: "flex", flexDirection: "column", boxShadow: "0 20px 60px rgba(0,0,0,0.2)", overflow: "hidden" }}>
        <div style={{ padding: "18px 24px 16px", borderBottom: "1px solid #f3f4f6", display: "flex", alignItems: "center", justifyContent: "space-between", flexShrink: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <p style={{ margin: 0, fontWeight: 700, fontSize: 16, color: "#111827" }}>{createdPo ? "Purchase order created" : "Create Purchase Order"}</p>
            {aiTokensPercentUsed !== null && (
              <span
                style={{
                  fontSize: 11.5,
                  color: aiTokensPercentUsed >= 90 ? "#dc2626" : "#475569",
                  fontWeight: 600,
                  background: aiTokensPercentUsed >= 100 ? "#fee2e2" : "#f1f5f9",
                  padding: "2px 8px",
                  borderRadius: 12,
                  border: `1px solid ${aiTokensPercentUsed >= 100 ? "#fecaca" : "#e2e8f0"}`,
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 5,
                }}
              >
                <img src="/stockly-ai-logo.png" alt="AI" style={{ width: 12, height: 12, objectFit: "contain" }} />
                AI Quota: {aiTokensPercentUsed}% used
              </span>
            )}
          </div>
          {!createdPo && (
            <button onClick={onClose} style={{ background: "none", border: "none", cursor: "pointer", color: "#9ca3af", fontSize: 20, lineHeight: 1, padding: 4 }}>
              ✕
            </button>
          )}
        </div>

        {createdPo ? (
          <div style={{ padding: "16px 24px 24px" }}>
            <div style={{ background: "#d1fae5", border: "1px solid #a7f3d0", borderRadius: 6, padding: "8px 12px", marginBottom: 10, color: "#065f46", fontSize: 13, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
              <span>Purchase order #{createdPo.poNumber} created.</span>
              <Link to={`/app/purchase-orders/${createdPo.purchaseOrderId}`} style={{ color: "#065f46", fontWeight: 600, whiteSpace: "nowrap" }}>
                View it →
              </Link>
            </div>
            {createWarnings.map((w) => (
              <div key={w} style={{ background: "#fffbeb", border: "1px solid #fde68a", borderRadius: 6, padding: "8px 12px", marginBottom: 10, color: "#92400e", fontSize: 13 }}>
                {w}
              </div>
            ))}
          </div>
        ) : (
          <div style={{ overflowY: "auto", flex: 1, padding: "16px 24px 24px" }}>
          {purchaseOrderError && (
            <div style={{ background: "#fee2e2", border: "1px solid #fca5a5", borderRadius: 6, padding: "8px 12px", marginBottom: 16, color: "#991b1b", fontSize: 13 }}>
              {purchaseOrderError}
            </div>
          )}

          {/* Order Type Selector */}
          <div style={{ display: "flex", background: "#f3f4f6", borderRadius: 8, padding: 3, marginBottom: 14 }}>
            <button
              type="button"
              onClick={() => handleSetOrderType("direct")}
              style={{
                flex: 1,
                padding: "6px 12px",
                fontSize: 13,
                fontWeight: orderType === "direct" ? 600 : 500,
                color: orderType === "direct" ? "#111827" : "#6b7280",
                background: orderType === "direct" ? "#ffffff" : "transparent",
                borderRadius: 6,
                border: "none",
                cursor: "pointer",
                boxShadow: orderType === "direct" ? "0 1px 3px rgba(0,0,0,0.1)" : "none",
                transition: "all 0.15s ease",
              }}
            >
              🏢 Direct Supplier
            </button>
            <button
              type="button"
              onClick={() => handleSetOrderType("platform")}
              style={{
                flex: 1,
                padding: "6px 12px",
                fontSize: 13,
                fontWeight: orderType === "platform" ? 600 : 500,
                color: orderType === "platform" ? "#111827" : "#6b7280",
                background: orderType === "platform" ? "#ffffff" : "transparent",
                borderRadius: 6,
                border: "none",
                cursor: "pointer",
                boxShadow: orderType === "platform" ? "0 1px 3px rgba(0,0,0,0.1)" : "none",
                transition: "all 0.15s ease",
              }}
            >
              🌐 Platform Order (AliExpress, Alibaba...)
            </button>
          </div>

          {orderType === "direct" ? (
            <>
              {/* Supplier + Location + Currency */}
              <div style={{ display: "grid", gridTemplateColumns: "1.2fr 1fr 0.9fr", gap: 10, marginBottom: 10 }}>
                <div>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
                    <label style={{ fontSize: 12, fontWeight: 500, color: "#6b7280", margin: 0 }}>Supplier</label>
                    <button
                      type="button"
                      onClick={handleAiDetectSupplier}
                      disabled={detectingSupplier || !activeProductId}
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 4,
                        fontSize: 11,
                        fontWeight: 600,
                        color: activeProductId ? "#047857" : "#9ca3af",
                        background: activeProductId ? "#ecfdf5" : "#f3f4f6",
                        border: `1px solid ${activeProductId ? "#a7f3d0" : "#e5e7eb"}`,
                        borderRadius: 12,
                        padding: "2px 8px",
                        cursor: detectingSupplier || !activeProductId ? "not-allowed" : "pointer",
                      }}
                    >
                      <img src="/stockly-ai-logo.png" alt="AI" style={{ width: 12, height: 12, objectFit: "contain" }} />
                      {detectingSupplier ? "Detecting…" : "Detect with AI"}
                    </button>
                  </div>
                  <select
                    value={showNewSupplierForm ? NEW_SUPPLIER : supplierId}
                    onChange={(e) => handleSupplierChange(e.target.value)}
                    style={{ width: "100%", border: "1px solid #d1d5db", borderRadius: 6, padding: "7px 10px", fontSize: 13, boxSizing: "border-box" }}
                  >
                    <option value="">Select a supplier…</option>
                    {supplierList.map((s) => (
                      <option key={s.id} value={s.id}>{s.name}</option>
                    ))}
                    <option value={NEW_SUPPLIER}>+ New Supplier…</option>
                  </select>
                </div>
                <div>
                  <label style={{ display: "block", fontSize: 12, fontWeight: 500, color: "#6b7280", marginBottom: 4 }}>Location</label>
                  <select
                    value={locationId}
                    onChange={(e) => setLocationIdOverride(e.target.value)}
                    disabled={locations.length === 0}
                    style={{ width: "100%", border: "1px solid #d1d5db", borderRadius: 6, padding: "7px 10px", fontSize: 13, boxSizing: "border-box" }}
                  >
                    <option value="">Select a location…</option>
                    {locations.map((loc) => (
                      <option key={loc.id} value={loc.id}>{loc.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label style={{ display: "block", fontSize: 12, fontWeight: 500, color: "#6b7280", marginBottom: 4 }}>Currency</label>
                  <select
                    value={currency}
                    onChange={(e) => handleCurrencyChange(e.target.value)}
                    style={{ width: "100%", border: "1px solid #d1d5db", borderRadius: 6, padding: "7px 10px", fontSize: 13, boxSizing: "border-box" }}
                  >
                    {CURRENCY_OPTIONS.map((c) => (
                      <option key={c.value} value={c.value}>{c.label}</option>
                    ))}
                  </select>
                </div>
              </div>

              {supplierDetectMsg && (
                <div
                  style={{
                    background: supplierDetectMsg.type === "success" ? "#ecfdf5" : supplierDetectMsg.type === "error" ? "#fef2f2" : "#f0fdf4",
                    border: `1px solid ${supplierDetectMsg.type === "success" ? "#a7f3d0" : supplierDetectMsg.type === "error" ? "#fca5a5" : "#bbf7d0"}`,
                    borderRadius: 6,
                    padding: "6px 10px",
                    marginBottom: 10,
                    fontSize: 12,
                    color: supplierDetectMsg.type === "error" ? "#991b1b" : "#166534",
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                  }}
                >
                  <span>{supplierDetectMsg.text}</span>
                  <button
                    type="button"
                    onClick={() => setSupplierDetectMsg(null)}
                    style={{ background: "none", border: "none", cursor: "pointer", color: "inherit", fontSize: 14, padding: 0 }}
                  >
                    ✕
                  </button>
                </div>
              )}

              {pendingSupplierData && (
                <div
                  style={{
                    background: "linear-gradient(135deg, #f0fdf4 0%, #ecfdf5 100%)",
                    border: "1px solid #86efac",
                    borderRadius: 8,
                    padding: "10px 14px",
                    marginBottom: 12,
                    boxShadow: "0 1px 3px rgba(0,0,0,0.03)",
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                    <span style={{ fontSize: 12, fontWeight: 700, color: "#166534", display: "flex", alignItems: "center", gap: 5 }}>
                      <img src="/stockly-ai-logo.png" alt="AI" style={{ width: 13, height: 13, objectFit: "contain" }} />
                      {pendingSupplierData.isExisting ? "Detected Existing Supplier" : "Detected Supplier from Product"}
                    </span>
                    <div style={{ display: "flex", gap: 6 }}>
                      <button
                        type="button"
                        onClick={() => {
                          if (pendingSupplierData.matchedExistingSupplier) {
                            const s = pendingSupplierData.matchedExistingSupplier;
                            setSupplierIdOverride(s.id);
                            setShowNewSupplierForm(false);
                            if (s.paymentTerms && !terms) setTerms(s.paymentTerms);
                            if (s.currency && !currency) setCurrency(s.currency);
                          } else if (pendingSupplierData.supplier) {
                            const s = pendingSupplierData.supplier;
                            setShowNewSupplierForm(true);
                            setNewSupplierName(s.name || "");
                            setNewSupplierEmail(s.email || "");
                            setNewSupplierPhone(s.phone || "");
                            setNewSupplierWebsite(s.website || s.platformUrl || "");
                            setNewSupplierContactName(s.contactName || "");
                            setNewSupplierLeadTime(s.leadTimeDays ? String(s.leadTimeDays) : "");
                            if (s.paymentTerms) setNewSupplierPaymentTerms(s.paymentTerms);
                          }
                          setSupplierDetectMsg({
                            type: "success",
                            text: pendingSupplierData.isExisting
                              ? `✓ Selected existing supplier "${pendingSupplierData.matchedExistingSupplier?.name}".`
                              : `✓ Pre-filled new supplier "${pendingSupplierData.supplier?.name}". You can review or edit details below.`,
                          });
                          setPendingSupplierData(null);
                        }}
                        style={{
                          background: "#16a34a",
                          color: "#fff",
                          border: "none",
                          borderRadius: 6,
                          padding: "4px 11px",
                          fontSize: 11.5,
                          fontWeight: 600,
                          cursor: "pointer",
                          boxShadow: "0 1px 2px rgba(22,163,74,0.2)",
                        }}
                      >
                        {pendingSupplierData.isExisting ? "Accept & Select" : "Accept & Pre-fill"}
                      </button>
                      <button
                        type="button"
                        onClick={() => setPendingSupplierData(null)}
                        style={{
                          background: "#fff",
                          color: "#4b5563",
                          border: "1px solid #d1d5db",
                          borderRadius: 6,
                          padding: "4px 9px",
                          fontSize: 11.5,
                          cursor: "pointer",
                        }}
                      >
                        Discard
                      </button>
                    </div>
                  </div>
                  <div style={{ fontSize: 12, color: "#1e293b", background: "#fff", padding: "8px 10px", borderRadius: 6, border: "1px solid #bbf7d0" }}>
                    <div style={{ fontWeight: 600, color: "#0f172a" }}>
                      {pendingSupplierData.matchedExistingSupplier?.name || pendingSupplierData.supplier?.name}
                    </div>
                    <div style={{ fontSize: 11.5, color: "#475569", marginTop: 3 }}>
                      {pendingSupplierData.isExisting
                        ? "Matched with an existing supplier record in your database."
                        : `Email: ${pendingSupplierData.supplier?.email || "None detected"} • Phone: ${pendingSupplierData.supplier?.phone || "None"} • Website: ${pendingSupplierData.supplier?.website || pendingSupplierData.supplier?.platformUrl || "None"}`}
                    </div>
                  </div>
                </div>
              )}

              <ShipToSection
                defaultLocationName={locations.find((l) => l.id === locationId)?.name ?? null}
                value={shipTo}
                onChange={setShipTo}
              />

              {showNewSupplierForm && (
                <div style={{ marginBottom: 20, padding: 12, background: "#f9fafb", borderRadius: 8, border: "1px solid #e5e7eb" }}>
                  {supplierError && (
                    <p style={{ margin: "0 0 8px", fontSize: 12, color: "#991b1b" }}>{supplierError}</p>
                  )}
                  <p style={{ margin: "0 0 10px", fontSize: 12, fontWeight: 600, color: "#374151" }}>New Supplier Details</p>
                  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    <input
                      type="text" placeholder="Company Name *" value={newSupplierName} onChange={(e) => setNewSupplierName(e.target.value)}
                      style={{ width: "100%", border: "1px solid #d1d5db", borderRadius: 6, padding: "6px 10px", fontSize: 13, boxSizing: "border-box" }}
                    />
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                      <input
                        type="text" placeholder="Contact Name" value={newSupplierContactName} onChange={(e) => setNewSupplierContactName(e.target.value)}
                        style={{ width: "100%", border: "1px solid #d1d5db", borderRadius: 6, padding: "6px 10px", fontSize: 13, boxSizing: "border-box" }}
                      />
                      <input
                        type="email" placeholder="Email *" value={newSupplierEmail} onChange={(e) => setNewSupplierEmail(e.target.value)}
                        style={{ width: "100%", border: "1px solid #d1d5db", borderRadius: 6, padding: "6px 10px", fontSize: 13, boxSizing: "border-box" }}
                      />
                    </div>
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                      <input
                        type="tel" placeholder="Phone *" value={newSupplierPhone} onChange={(e) => setNewSupplierPhone(e.target.value)}
                        style={{ width: "100%", border: "1px solid #d1d5db", borderRadius: 6, padding: "6px 10px", fontSize: 13, boxSizing: "border-box" }}
                      />
                      <input
                        type="url" placeholder="Website" value={newSupplierWebsite} onChange={(e) => setNewSupplierWebsite(e.target.value)}
                        style={{ width: "100%", border: "1px solid #d1d5db", borderRadius: 6, padding: "6px 10px", fontSize: 13, boxSizing: "border-box" }}
                      />
                    </div>
                    <input
                      type="text" placeholder="Address line 1" value={newSupplierAddress1} onChange={(e) => setNewSupplierAddress1(e.target.value)}
                      style={{ width: "100%", border: "1px solid #d1d5db", borderRadius: 6, padding: "6px 10px", fontSize: 13, boxSizing: "border-box" }}
                    />
                    <input
                      type="text" placeholder="Address line 2 (apartment, suite, etc.)" value={newSupplierAddress2} onChange={(e) => setNewSupplierAddress2(e.target.value)}
                      style={{ width: "100%", border: "1px solid #d1d5db", borderRadius: 6, padding: "6px 10px", fontSize: 13, boxSizing: "border-box" }}
                    />
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8 }}>
                      <input
                        type="text" placeholder="City" value={newSupplierCity} onChange={(e) => setNewSupplierCity(e.target.value)}
                        style={{ width: "100%", border: "1px solid #d1d5db", borderRadius: 6, padding: "6px 10px", fontSize: 13, boxSizing: "border-box" }}
                      />
                      <input
                        type="text" placeholder="State / Province" value={newSupplierProvince} onChange={(e) => setNewSupplierProvince(e.target.value)}
                        style={{ width: "100%", border: "1px solid #d1d5db", borderRadius: 6, padding: "6px 10px", fontSize: 13, boxSizing: "border-box" }}
                      />
                      <input
                        type="text" placeholder="ZIP / Postal code" value={newSupplierZip} onChange={(e) => setNewSupplierZip(e.target.value)}
                        style={{ width: "100%", border: "1px solid #d1d5db", borderRadius: 6, padding: "6px 10px", fontSize: 13, boxSizing: "border-box" }}
                      />
                    </div>
                    <input
                      type="text" placeholder="Country" value={newSupplierCountry} onChange={(e) => setNewSupplierCountry(e.target.value)}
                      style={{ width: "100%", border: "1px solid #d1d5db", borderRadius: 6, padding: "6px 10px", fontSize: 13, boxSizing: "border-box" }}
                    />
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8 }}>
                      <select
                        value={newSupplierPaymentTerms} onChange={(e) => setNewSupplierPaymentTerms(e.target.value)}
                        style={{ width: "100%", border: "1px solid #d1d5db", borderRadius: 6, padding: "6px 10px", fontSize: 13, boxSizing: "border-box" }}
                      >
                        <option value="">Payment terms…</option>
                        {PAYMENT_TERMS_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>{opt.label}</option>
                        ))}
                      </select>
                      <select
                        value={newSupplierCurrency} onChange={(e) => setNewSupplierCurrency(e.target.value)}
                        style={{ width: "100%", border: "1px solid #d1d5db", borderRadius: 6, padding: "6px 10px", fontSize: 13, boxSizing: "border-box" }}
                      >
                        <option value="">Currency…</option>
                        {CURRENCY_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>{opt.label}</option>
                        ))}
                      </select>
                      <input
                        type="number" min={0} placeholder="Lead time (days)" value={newSupplierLeadTime} onChange={(e) => setNewSupplierLeadTime(e.target.value)}
                        style={{ width: "100%", border: "1px solid #d1d5db", borderRadius: 6, padding: "6px 10px", fontSize: 13, boxSizing: "border-box" }}
                      />
                    </div>
                    <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 4 }}>
                      <button
                        type="button" onClick={() => { setShowNewSupplierForm(false); resetNewSupplierForm(); }}
                        style={{ padding: "6px 12px", borderRadius: 6, border: "1px solid #d1d5db", background: "#fff", color: "#374151", cursor: "pointer", fontSize: 12 }}
                      >
                        Cancel
                      </button>
                      <button
                        type="button" onClick={createNewSupplier}
                        disabled={!newSupplierName.trim() || !newSupplierEmail.trim() || !newSupplierPhone.trim() || creatingSupplier}
                        style={{ padding: "6px 14px", borderRadius: 6, border: "none", background: "#111827", color: "#fff", cursor: "pointer", fontSize: 12, fontWeight: 600 }}
                      >
                        {creatingSupplier ? "Saving…" : "Save Supplier"}
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </>
          ) : (
            <>
              {/* Platform Details + Location + Currency */}
              <div style={{ display: "grid", gridTemplateColumns: "1.2fr 1fr 0.9fr", gap: 10, marginBottom: 10 }}>
                <div>
                  <label style={{ display: "block", fontSize: 12, fontWeight: 500, color: "#6b7280", marginBottom: 4 }}>Platform Name</label>
                  <div style={{ display: "flex", gap: 6 }}>
                    <select
                      value={PLATFORM_OPTIONS.includes(platformName as PlatformOption) ? platformName : "Other"}
                      onChange={(e) => {
                        const val = e.target.value;
                        if (val !== "Other") setPlatformName(val);
                      }}
                      style={{ width: "100%", border: "1px solid #d1d5db", borderRadius: 6, padding: "7px 10px", fontSize: 13, boxSizing: "border-box" }}
                    >
                      {PLATFORM_OPTIONS.map((opt) => (
                        <option key={opt} value={opt}>{opt}</option>
                      ))}
                    </select>
                    {!PLATFORM_OPTIONS.includes(platformName as PlatformOption) && (
                      <input
                        type="text"
                        placeholder="Platform name"
                        value={platformName}
                        onChange={(e) => setPlatformName(e.target.value)}
                        style={{ width: "100%", border: "1px solid #d1d5db", borderRadius: 6, padding: "7px 10px", fontSize: 13, boxSizing: "border-box" }}
                      />
                    )}
                  </div>
                </div>
                <div>
                  <label style={{ display: "block", fontSize: 12, fontWeight: 500, color: "#6b7280", marginBottom: 4 }}>Location</label>
                  <select
                    value={locationId}
                    onChange={(e) => setLocationIdOverride(e.target.value)}
                    disabled={locations.length === 0}
                    style={{ width: "100%", border: "1px solid #d1d5db", borderRadius: 6, padding: "7px 10px", fontSize: 13, boxSizing: "border-box" }}
                  >
                    <option value="">Select a location…</option>
                    {locations.map((loc) => (
                      <option key={loc.id} value={loc.id}>{loc.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label style={{ display: "block", fontSize: 12, fontWeight: 500, color: "#6b7280", marginBottom: 4 }}>Currency</label>
                  <select
                    value={currency}
                    onChange={(e) => handleCurrencyChange(e.target.value)}
                    style={{ width: "100%", border: "1px solid #d1d5db", borderRadius: 6, padding: "7px 10px", fontSize: 13, boxSizing: "border-box" }}
                  >
                    {CURRENCY_OPTIONS.map((c) => (
                      <option key={c.value} value={c.value}>{c.label}</option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Platform Product / Order URL */}
              <div style={{ marginBottom: 10 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
                  <label style={{ fontSize: 12, fontWeight: 600, color: "#374151", margin: 0 }}>
                    Product URL <span style={{ color: "#dc2626" }}>*</span>
                  </label>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    {aiTokensPercentUsed !== null && aiTokensPercentUsed >= 90 && (
                      <span
                        style={{
                          fontSize: 11,
                          color: aiTokensPercentUsed >= 100 ? "#dc2626" : "#b45309",
                          fontWeight: 600,
                          background: aiTokensPercentUsed >= 100 ? "#fee2e2" : "#fef3c7",
                          padding: "1px 6px",
                          borderRadius: 10,
                        }}
                      >
                        {aiTokensPercentUsed >= 100 ? "⚠️ Daily limit reached" : `⚠️ ${aiTokensPercentUsed}% used`}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={handleAiDetectPlatformUrl}
                      disabled={detectingUrl || !activeProductId}
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 5,
                        fontSize: 11.5,
                        fontWeight: 600,
                        color: activeProductId ? "#4338ca" : "#9ca3af",
                        background: activeProductId ? "linear-gradient(135deg, #eef2ff 0%, #e0e7ff 100%)" : "#f3f4f6",
                        border: `1px solid ${activeProductId ? "#c7d2fe" : "#e5e7eb"}`,
                        borderRadius: 14,
                        padding: "3px 10px",
                        cursor: detectingUrl || !activeProductId ? "not-allowed" : "pointer",
                        boxShadow: activeProductId ? "0 1px 2px rgba(0,0,0,0.05)" : "none",
                      }}
                    >
                      <img src="/stockly-ai-logo.png" alt="AI" style={{ width: 13, height: 13, objectFit: "contain" }} />
                      {detectingUrl ? "Scanning…" : "Detect with AI"}
                    </button>
                  </div>
                </div>

                {aiDetectMsg && (
                  <div
                    style={{
                      background: aiDetectMsg.type === "success" ? "#ecfdf5" : aiDetectMsg.type === "error" ? "#fef2f2" : "#f0fdfa",
                      border: `1px solid ${aiDetectMsg.type === "success" ? "#a7f3d0" : aiDetectMsg.type === "error" ? "#fca5a5" : "#99f6e4"}`,
                      borderRadius: 6,
                      padding: "6px 10px",
                      marginBottom: 8,
                      fontSize: 12,
                      color: aiDetectMsg.type === "success" ? "#065f46" : aiDetectMsg.type === "error" ? "#991b1b" : "#0f766e",
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                    }}
                  >
                    <span>{aiDetectMsg.text}</span>
                    <button
                      type="button"
                      onClick={() => setAiDetectMsg(null)}
                      style={{ background: "none", border: "none", cursor: "pointer", color: "inherit", fontSize: 14, padding: 0 }}
                    >
                      ✕
                    </button>
                  </div>
                )}

                {pendingPlatformUrlData && (
                  <div
                    style={{
                      background: "linear-gradient(135deg, #eff6ff 0%, #f0fdf4 100%)",
                      border: "1px solid #93c5fd",
                      borderRadius: 8,
                      padding: "12px 14px",
                      marginBottom: 12,
                      boxShadow: "0 1px 3px rgba(0,0,0,0.04)",
                    }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8, flexWrap: "wrap", gap: 6 }}>
                      <span style={{ fontSize: 12, fontWeight: 700, color: "#1e40af", display: "flex", alignItems: "center", gap: 5 }}>
                        <img src="/stockly-ai-logo.png" alt="AI" style={{ width: 13, height: 13, objectFit: "contain" }} />
                        {pendingPlatformUrlData.candidates.length > 1
                          ? `Detected ${pendingPlatformUrlData.candidates.length} Sourcing Links — Select One to Apply:`
                          : `Detected Sourcing Link (${pendingPlatformUrlData.selectedPlatformName || "Platform"})`}
                      </span>
                      <div style={{ display: "flex", gap: 6 }}>
                        <button
                          type="button"
                          onClick={() => {
                            handlePlatformUrlChange(pendingPlatformUrlData.selectedUrl);
                            if (pendingPlatformUrlData.selectedPlatformName) {
                              setPlatformName(pendingPlatformUrlData.selectedPlatformName);
                            }
                            setAiDetectMsg({
                              type: "success",
                              text: `✓ Applied ${pendingPlatformUrlData.selectedPlatformName || "Platform"} product URL.`,
                            });
                            setPendingPlatformUrlData(null);
                          }}
                          style={{
                            background: "#2563eb",
                            color: "#fff",
                            border: "none",
                            borderRadius: 6,
                            padding: "4px 11px",
                            fontSize: 11.5,
                            fontWeight: 600,
                            cursor: "pointer",
                            boxShadow: "0 1px 2px rgba(37,99,235,0.2)",
                          }}
                        >
                          Accept & Apply
                        </button>
                        <button
                          type="button"
                          onClick={() => setPendingPlatformUrlData(null)}
                          style={{
                            background: "#fff",
                            color: "#4b5563",
                            border: "1px solid #d1d5db",
                            borderRadius: 6,
                            padding: "4px 9px",
                            fontSize: 11.5,
                            cursor: "pointer",
                          }}
                        >
                          Discard
                        </button>
                      </div>
                    </div>

                    {pendingPlatformUrlData.candidates.length > 1 ? (
                      <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 190, overflowY: "auto", paddingRight: 2 }}>
                        {pendingPlatformUrlData.candidates.map((cand, idx) => {
                          const isSelected = cand.url === pendingPlatformUrlData.selectedUrl;
                          const theme =
                            cand.platformName && (PLATFORM_THEME as Record<string, { bg: string; color: string; border: string }>)[cand.platformName]
                              ? (PLATFORM_THEME as Record<string, { bg: string; color: string; border: string }>)[cand.platformName]
                              : PLATFORM_THEME.Other;
                          return (
                            <label
                              key={cand.url + idx}
                              onClick={() =>
                                setPendingPlatformUrlData((prev) =>
                                  prev ? { ...prev, selectedUrl: cand.url, selectedPlatformName: cand.platformName } : null,
                                )
                              }
                              style={{
                                display: "flex",
                                alignItems: "flex-start",
                                gap: 8,
                                padding: "8px 10px",
                                background: isSelected ? "#eff6ff" : "#fff",
                                border: `1.5px solid ${isSelected ? "#2563eb" : "#e2e8f0"}`,
                                borderRadius: 6,
                                cursor: "pointer",
                                transition: "all 0.15s ease",
                                boxShadow: isSelected ? "0 1px 3px rgba(37,99,235,0.12)" : "none",
                              }}
                            >
                              <input
                                type="radio"
                                name="selectedCandidateUrl"
                                checked={isSelected}
                                onChange={() =>
                                  setPendingPlatformUrlData((prev) =>
                                    prev ? { ...prev, selectedUrl: cand.url, selectedPlatformName: cand.platformName } : null,
                                  )
                                }
                                style={{ marginTop: 2, accentColor: "#2563eb", cursor: "pointer" }}
                              />
                              <div style={{ flex: 1, minWidth: 0 }}>
                                <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 2 }}>
                                  <span
                                    style={{
                                      fontSize: 11,
                                      fontWeight: 700,
                                      color: theme.color,
                                      background: theme.bg,
                                      border: `1px solid ${theme.border}`,
                                      padding: "1px 6px",
                                      borderRadius: 4,
                                    }}
                                  >
                                    {cand.platformName || "Website"}
                                  </span>
                                </div>
                                <div style={{ fontSize: 12, color: isSelected ? "#1e40af" : "#475569", wordBreak: "break-all", lineHeight: 1.35 }}>
                                  {cand.url}
                                </div>
                              </div>
                            </label>
                          );
                        })}
                      </div>
                    ) : (
                      <div style={{ fontSize: 12, color: "#1e293b", background: "#fff", padding: "8px 10px", borderRadius: 6, border: "1px solid #bfdbfe", wordBreak: "break-all" }}>
                        {pendingPlatformUrlData.selectedUrl}
                      </div>
                    )}
                  </div>
                )}

                <div style={{ position: "relative" }}>
                  <input
                    type="url"
                    required
                    aria-required="true"
                    placeholder="Paste product link (e.g. https://www.aliexpress.com/item/...)"
                    value={platformUrl}
                    onChange={(e) => handlePlatformUrlChange(e.target.value)}
                    style={{
                      width: "100%",
                      border: !platformUrl.trim() ? "1px solid #f87171" : "1px solid #d1d5db",
                      borderRadius: 6,
                      padding: "7px 10px",
                      fontSize: 13,
                      boxSizing: "border-box",
                      paddingRight: platformUrl ? 80 : 10,
                      background: !platformUrl.trim() ? "#fffafa" : "#fff",
                    }}
                  />
                  {platformUrl && (
                    <a
                      href={platformUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{
                        position: "absolute",
                        right: 8,
                        top: "50%",
                        transform: "translateY(-50%)",
                        fontSize: 11,
                        color: "#2563eb",
                        fontWeight: 600,
                        textDecoration: "none",
                        background: "#eff6ff",
                        padding: "2px 8px",
                        borderRadius: 4,
                      }}
                    >
                      Open ↗
                    </a>
                  )}
                </div>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 4 }}>
                  <p style={{ margin: 0, fontSize: 11, color: !platformUrl.trim() ? "#dc2626" : "#9ca3af", fontWeight: !platformUrl.trim() ? 500 : 400 }}>
                    {!platformUrl.trim() ? "• Product URL is required to create a platform purchase order" : "Tracking queries (e.g. spm, pdp_npi, tracelog) are automatically stripped."}
                  </p>
                  {urlWasCleaned && (
                    <span style={{ fontSize: 11, color: "#059669", fontWeight: 600 }}>
                      ✓ Clean canonical URL
                    </span>
                  )}
                </div>
              </div>

              <ShipToSection
                defaultLocationName={locations.find((l) => l.id === locationId)?.name ?? null}
                value={shipTo}
                onChange={setShipTo}
              />
            </>
          )}

          <div style={{ marginBottom: 8, marginTop: 14 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
              <label style={{ fontSize: 12, fontWeight: 500, color: "#6b7280", margin: 0 }}>Products</label>
              {orderType === "platform" && (
                <span style={{ fontSize: 11, color: "#1e40af", fontWeight: 600, background: "#eff6ff", padding: "1px 8px", borderRadius: 10 }}>
                  🌐 Single Product Mode
                </span>
              )}
            </div>
            <div
              role="button" tabIndex={0}
              onClick={() => setPickerOpen(true)}
              onKeyDown={(e) => e.key === "Enter" && setPickerOpen(true)}
              style={{
                width: "100%", border: "1px solid #d1d5db", borderRadius: 6, padding: "8px 10px", fontSize: 13, boxSizing: "border-box",
                cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "space-between", background: "#fff", color: "#9ca3af",
              }}
            >
              <span>{orderType === "platform" ? "Select variants for 1 product…" : "Search or select products…"}</span>
              <span style={{ color: "#9ca3af" }}>🔍</span>
            </div>
          </div>

          {/* Multi-Currency Exchange Rate Notice Banner */}
          {isForeignCurrency && (
            <div style={{ padding: "8px 12px", background: "#f0fdf4", border: "1px solid #bbf7d0", borderRadius: 8, marginBottom: 10, display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 6, fontSize: 12 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 6, color: "#166534" }}>
                <span style={{ fontSize: 14 }}>💱</span>
                <span><strong>Currency Conversion Active:</strong> Supplier in <strong>{currency}</strong> · Store in <strong>{shopCurrency}</strong></span>
              </div>
              <div style={{ color: "#15803d", fontWeight: 700, background: "#dcfce7", padding: "2px 8px", borderRadius: 12, border: "1px solid #86efac" }}>
                1 {currency} ⇄ {fxRate >= 1 ? fxRate.toFixed(2) : fxRate.toFixed(4)} {shopCurrency}
              </div>
            </div>
          )}

          {/* Variant table */}
          {lineEntries.length > 0 && (
            <div style={{ border: "1px solid #f3f4f6", borderRadius: 8, overflow: "hidden", marginBottom: 8 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 12px", background: "#f9fafb", borderBottom: "1px solid #f3f4f6", fontSize: 12, fontWeight: 600, color: "#6b7280" }}>
                <span style={{ width: 24 }} />
                <span style={{ flex: 1 }}>Product</span>
                <span style={{ width: 80 }}>SKU</span>
                <span style={{ width: 95, textAlign: "right" }}>
                  Price ({shopCurrency})
                  {isForeignCurrency && <span style={{ display: "block", fontSize: 10, color: "#4f46e5", fontWeight: 600 }}>(⇄ {currency})</span>}
                </span>
                <span style={{ width: 105, textAlign: "right" }}>
                  Unit cost ({currency})
                  {isForeignCurrency && <span style={{ display: "block", fontSize: 10, color: "#059669", fontWeight: 600 }}>(⇄ {shopCurrency})</span>}
                </span>
                <span style={{ width: 70, textAlign: "right" }}>Quantity</span>
                <span style={{ width: 16 }} />
              </div>
              <div style={{ maxHeight: 220, overflowY: "auto" }}>
                {lineEntries.map(([variantId, l]) => (
                  <div key={variantId} style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 12px", borderBottom: "1px solid #f3f4f6" }}>
                    <Thumbnail imageUrl={l.imageUrl} imageAlt={l.imageAlt} size={24} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <span style={{ fontSize: 13, fontWeight: 600, color: "#111827" }}>
                        {l.productTitle ?? "—"}{l.variantTitle && l.variantTitle !== "Default Title" ? ` — ${l.variantTitle}` : ""}
                      </span>
                      <div style={{ fontSize: 11, color: "#9ca3af" }}>
                        {l.currentQuantity} in stock
                      </div>
                    </div>
                    <input
                      type="text" placeholder="Add SKU"
                      value={l.sku ?? ""}
                      onChange={(e) => updateLine(variantId, { sku: e.target.value || null })}
                      aria-label={`SKU for ${l.productTitle ?? "product"}`}
                      style={{ width: 80, boxSizing: "border-box", border: "1px solid #d1d5db", borderRadius: 6, padding: "3px 8px", fontSize: 12 }}
                    />
                    <div style={{ width: 95, textAlign: "right", flexShrink: 0 }}>
                      {l.price != null && !isNaN(parseFloat(l.price)) ? (
                        <>
                          <div style={{ fontSize: 13, color: "#111827", fontWeight: 500 }}>
                            {formatMoney(parseFloat(l.price), shopCurrency)}
                          </div>
                          {isForeignCurrency && (
                            <div style={{ fontSize: 11, color: "#4f46e5", fontWeight: 600, marginTop: 2, display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 3 }}>
                              <span>⇄</span>
                              <span>{formatMoney(parseFloat(l.price) / fxRate, currency)}</span>
                            </div>
                          )}
                          {l.compareAtPrice != null && !isNaN(parseFloat(l.compareAtPrice)) && (
                            <div style={{ fontSize: 11, color: "#9ca3af", textDecoration: "line-through", marginTop: 1 }}>
                              {formatMoney(parseFloat(l.compareAtPrice), shopCurrency)}
                            </div>
                          )}
                        </>
                      ) : (
                        <span style={{ color: "#9ca3af" }}>—</span>
                      )}
                    </div>
                    <div style={{ width: 105, textAlign: "right", flexShrink: 0 }}>
                      <input
                        type="number" min={0} step={0.01}
                        placeholder={`0.00 ${currency}`}
                        value={l.unitCost}
                        onChange={(e) => updateLine(variantId, { unitCost: e.target.value })}
                        aria-label={`Unit cost for ${l.productTitle ?? "product"}`}
                        style={{ width: "100%", boxSizing: "border-box", border: "1px solid #d1d5db", borderRadius: 6, padding: "3px 8px", fontSize: 13, textAlign: "right" }}
                      />
                      {isForeignCurrency && (
                        <div style={{ fontSize: 11, color: l.unitCost && parseFloat(l.unitCost) > 0 ? "#059669" : "#9ca3af", fontWeight: 600, marginTop: 2, display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 3 }} title={`Converted for Shopify: ${formatMoney(Math.ceil((parseFloat(l.unitCost) || 0) * fxRate * 100) / 100, shopCurrency)}`}>
                          <span>⇄</span>
                          <span>{formatMoney(Math.ceil((parseFloat(l.unitCost) || 0) * fxRate * 100) / 100, shopCurrency)}</span>
                        </div>
                      )}
                    </div>
                    <input
                      type="number" min={0}
                      value={l.quantityOrdered}
                      onChange={(e) => updateLine(variantId, { quantityOrdered: e.target.value })}
                      aria-label={`Quantity to order for ${l.productTitle ?? "product"}`}
                      style={{ width: 70, boxSizing: "border-box", border: "1px solid #d1d5db", borderRadius: 6, padding: "3px 8px", fontSize: 13, textAlign: "right" }}
                    />
                    <button
                      type="button" onClick={() => removeLine(variantId)}
                      aria-label={`Remove ${l.productTitle ?? "product"} from this order`}
                      style={{ width: 16, background: "none", border: "none", color: "#9ca3af", cursor: "pointer", fontSize: 14, padding: 0, flexShrink: 0 }}
                    >
                      ✕
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {pickerOpen && (
            <ProductPickerModal
              supplierId={supplierId}
              lines={lines}
              singleProductMode={orderType === "platform"}
              onToggleLine={toggleLine}
              onClose={() => setPickerOpen(false)}
            />
          )}

          {/* Pricing & Discount Breakdown Card */}
          <div style={{ background: "#f8fafc", border: "1px solid #e2e8f0", borderRadius: 10, padding: "14px 16px", marginTop: 14, marginBottom: 16 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
              <span style={{ fontSize: 13, color: "#475569", fontWeight: 500 }}>
                Subtotal ({lineEntries.length} {orderType === "platform" ? "variant" : "item"}{lineEntries.length !== 1 ? "s" : ""}):
              </span>
              <span style={{ fontSize: 13.5, fontWeight: 600, color: "#0f172a" }}>{formatMoney(subtotal, currency)}</span>
            </div>

            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8, gap: 12 }}>
              <label style={{ fontSize: 13, color: "#475569", display: "flex", alignItems: "center", gap: 5, fontWeight: 500 }}>
                <span>Discount Amount ({currency}):</span>
              </label>
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <input
                  type="number"
                  min={0}
                  step={0.01}
                  placeholder="0.00"
                  value={discountAmount}
                  onChange={(e) => setDiscountAmount(e.target.value)}
                  style={{ width: 110, border: "1px solid #cbd5e1", borderRadius: 6, padding: "4px 8px", fontSize: 13, textAlign: "right", background: "#fff" }}
                />
                {parsedDiscount > 0 && (
                  <button
                    type="button"
                    onClick={() => setDiscountAmount("")}
                    title="Remove discount"
                    style={{ background: "#fee2e2", border: "1px solid #fca5a5", color: "#b91c1c", borderRadius: 4, cursor: "pointer", fontSize: 11, padding: "2px 6px", fontWeight: 600 }}
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>

            {parsedDiscount > 0 && (
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8, color: "#059669", fontSize: 12 }}>
                <span style={{ display: "flex", alignItems: "center", gap: 4 }}>
                  <span>🏷️ Discount Applied</span>
                  {subtotal > 0 && (
                    <span style={{ fontSize: 11, color: "#065f46", background: "#d1fae5", padding: "1px 6px", borderRadius: 4, fontWeight: 600 }}>
                      {((parsedDiscount / subtotal) * 100).toFixed(1)}% off
                    </span>
                  )}
                </span>
                <span style={{ fontWeight: 700 }}>-{formatMoney(parsedDiscount, currency)}</span>
              </div>
            )}

            {/* Total Estimated Cost Row with Agreed Total Editor */}
            <div style={{ paddingTop: 10, borderTop: "1px solid #e2e8f0" }}>
              {!isEditingTargetTotal ? (
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <span style={{ fontWeight: 700, fontSize: 13.5, color: "#0f172a" }}>
                      Total Estimated Cost ({currency}):
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setTargetTotalInput(netTotal > 0 ? netTotal.toFixed(2) : subtotal.toFixed(2));
                        setIsEditingTargetTotal(true);
                      }}
                      title="Click to enter the negotiated final price and auto-calculate discount"
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 4,
                        background: "#eff6ff",
                        border: "1px solid #bfdbfe",
                        borderRadius: 6,
                        padding: "3px 8px",
                        fontSize: 11.5,
                        fontWeight: 600,
                        color: "#1d4ed8",
                        cursor: "pointer",
                        transition: "all 0.15s ease",
                      }}
                    >
                      ✏️ Set Agreed Total
                    </button>
                  </div>
                  <span style={{ color: "#1e40af", fontSize: 15.5, fontWeight: 700 }}>{formatMoney(netTotal, currency)}</span>
                </div>
              ) : (
                <div style={{ background: "#eff6ff", border: "1px solid #bfdbfe", borderRadius: 8, padding: "10px 12px" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                    <label style={{ fontSize: 12, fontWeight: 700, color: "#1e3a8a", display: "flex", alignItems: "center", gap: 4 }}>
                      <span>🤝 Enter Agreed Supplier Total ({currency}):</span>
                    </label>
                    <span style={{ fontSize: 11, color: "#2563eb", fontWeight: 500 }}>Auto-computes discount</span>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <div style={{ position: "relative", flex: 1 }}>
                      <span style={{ position: "absolute", left: 8, top: "50%", transform: "translateY(-50%)", fontSize: 12, color: "#64748b", fontWeight: 600 }}>
                        {currency}
                      </span>
                      <input
                        type="number"
                        min={0}
                        step={0.01}
                        autoFocus
                        placeholder={subtotal > 0 ? subtotal.toFixed(2) : "0.00"}
                        value={targetTotalInput}
                        onChange={(e) => setTargetTotalInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            const target = parseFloat(targetTotalInput);
                            if (!isNaN(target) && target >= 0) {
                              const computedDiscount = Math.max(0, subtotal - target);
                              setDiscountAmount(computedDiscount > 0 ? computedDiscount.toFixed(2) : "");
                            }
                            setIsEditingTargetTotal(false);
                          } else if (e.key === "Escape") {
                            setIsEditingTargetTotal(false);
                          }
                        }}
                        style={{
                          width: "100%",
                          border: "1px solid #93c5fd",
                          borderRadius: 6,
                          padding: "6px 8px 6px 42px",
                          fontSize: 13,
                          fontWeight: 600,
                          background: "#fff",
                          boxSizing: "border-box",
                        }}
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const target = parseFloat(targetTotalInput);
                        if (!isNaN(target) && target >= 0) {
                          const computedDiscount = Math.max(0, subtotal - target);
                          setDiscountAmount(computedDiscount > 0 ? computedDiscount.toFixed(2) : "");
                        }
                        setIsEditingTargetTotal(false);
                      }}
                      style={{
                        background: "#2563eb",
                        color: "#fff",
                        border: "none",
                        borderRadius: 6,
                        padding: "6px 14px",
                        fontSize: 12,
                        fontWeight: 600,
                        cursor: "pointer",
                      }}
                    >
                      Apply
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsEditingTargetTotal(false)}
                      style={{
                        background: "#fff",
                        color: "#475569",
                        border: "1px solid #cbd5e1",
                        borderRadius: 6,
                        padding: "6px 10px",
                        fontSize: 12,
                        cursor: "pointer",
                      }}
                    >
                      Cancel
                    </button>
                  </div>
                  <div style={{ fontSize: 11, color: "#475569", marginTop: 5 }}>
                    Subtotal is <strong>{formatMoney(subtotal, currency)}</strong>. Entering a negotiated amount (e.g. <strong>{subtotal > 20 ? (Math.floor(subtotal / 10) * 10).toFixed(2) : (subtotal * 0.9).toFixed(2)}</strong>) will automatically set the discount.
                  </div>
                </div>
              )}
            </div>

            {isForeignCurrency && (
              <div style={{ marginTop: 10, padding: "8px 12px", background: "#ecfdf5", border: "1px solid #a7f3d0", borderRadius: 6 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 12, color: "#065f46" }}>
                  <span style={{ fontWeight: 600 }}>Converted for Shopify ({shopCurrency}):</span>
                  <span style={{ fontWeight: 700, fontSize: 13 }}>≈ {formatMoney(convertedNetTotal, shopCurrency)}</span>
                </div>
                <div style={{ fontSize: 11, color: "#047857", marginTop: 3 }}>
                  1 {currency} ≈ {fxRate.toFixed(4)} {shopCurrency} · Cost per item in Shopify will sync as {formatMoney(convertedNetTotal, shopCurrency)}
                </div>
              </div>
            )}
          </div>

          <div style={{ marginTop: 24, padding: "18px 20px", background: "#f8fafc", border: "1px solid #e2e8f0", borderRadius: 10 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14, paddingBottom: 10, borderBottom: "1px solid #edf2f7" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span style={{ fontSize: 15 }}>📋</span>
                <p style={{ fontSize: 13, fontWeight: 700, color: "#0f172a", margin: 0, textTransform: "uppercase", letterSpacing: "0.03em" }}>
                  Purchase Order Details & Vendor Terms
                </p>
              </div>
            </div>

            {poAiMsg && (
              <div
                style={{
                  fontSize: 12.5,
                  padding: "8px 12px",
                  borderRadius: 6,
                  marginBottom: 14,
                  background: poAiMsg.type === "success" ? "#ecfdf5" : poAiMsg.type === "error" ? "#fef2f2" : "#f0f9ff",
                  color: poAiMsg.type === "success" ? "#065f46" : poAiMsg.type === "error" ? "#991b1b" : "#0369a1",
                  border: `1px solid ${poAiMsg.type === "success" ? "#a7f3d0" : poAiMsg.type === "error" ? "#fecaca" : "#bae6fd"}`,
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                }}
              >
                {poAiMsg.text}
              </div>
            )}

            <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
              {/* Reference Number */}
              <div>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 6 }}>
                  <label style={{ fontSize: 12.5, fontWeight: 600, color: "#1e293b" }}>Reference Number</label>
                  <span style={{ fontSize: 11.5, color: "#64748b" }}>Supplier quote #, external invoice #, or ERP reference</span>
                </div>
                <input
                  type="text"
                  maxLength={255}
                  placeholder="e.g. QT-8921 / INV-2026-X / QB-PO-102"
                  value={referenceNumber}
                  onChange={(e) => setReferenceNumber(e.target.value)}
                  style={{ width: "100%", border: "1px solid #cbd5e1", borderRadius: 6, padding: "8px 12px", fontSize: 13, background: "#fff", boxSizing: "border-box" }}
                />
              </div>

              {/* Note to Supplier */}
              <div>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                  <label style={{ fontSize: 12.5, fontWeight: 600, color: "#1e293b" }}>Note to Supplier</label>
                  <button
                    type="button"
                    onClick={handleAiGenerateSupplierNote}
                    disabled={generatingNote}
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 5,
                      background: "linear-gradient(135deg, #eff6ff 0%, #ede9fe 100%)",
                      border: "1px solid #c7d2fe",
                      borderRadius: 14,
                      padding: "3px 10px",
                      fontSize: 11.5,
                      fontWeight: 600,
                      color: "#4338ca",
                      cursor: generatingNote ? "not-allowed" : "pointer",
                      boxShadow: "0 1px 2px rgba(0,0,0,0.05)",
                    }}
                  >
                    <img src="/stockly-ai-logo.png" alt="AI" style={{ width: 13, height: 13, objectFit: "contain" }} />
                    {generatingNote ? "Generating Note…" : "Auto-Generate with AI"}
                  </button>
                </div>

                {pendingAiNote && (
                  <div
                    style={{
                      background: "linear-gradient(135deg, #f0fdf4 0%, #ecfdf5 100%)",
                      border: "1px solid #86efac",
                      borderRadius: 8,
                      padding: "10px 14px",
                      marginBottom: 10,
                      boxShadow: "0 1px 3px rgba(0,0,0,0.03)",
                    }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                      <span style={{ fontSize: 12, fontWeight: 700, color: "#166534", display: "flex", alignItems: "center", gap: 5 }}>
                        <img src="/stockly-ai-logo.png" alt="AI" style={{ width: 13, height: 13, objectFit: "contain" }} />
                        AI Generated Note Preview
                      </span>
                      <div style={{ display: "flex", gap: 6 }}>
                        <button
                          type="button"
                          onClick={() => {
                            setSupplierNote(pendingAiNote);
                            setPendingAiNote(null);
                            setPoAiMsg({ type: "success", text: "✓ Note inserted into purchase order." });
                          }}
                          style={{
                            background: "#16a34a",
                            color: "#fff",
                            border: "none",
                            borderRadius: 6,
                            padding: "4px 11px",
                            fontSize: 11.5,
                            fontWeight: 600,
                            cursor: "pointer",
                            boxShadow: "0 1px 2px rgba(22,163,74,0.2)",
                          }}
                        >
                          Accept & Insert
                        </button>
                        <button
                          type="button"
                          onClick={() => setPendingAiNote(null)}
                          style={{
                            background: "#fff",
                            color: "#4b5563",
                            border: "1px solid #d1d5db",
                            borderRadius: 6,
                            padding: "4px 9px",
                            fontSize: 11.5,
                            cursor: "pointer",
                          }}
                        >
                          Discard
                        </button>
                      </div>
                    </div>
                    <div style={{ fontSize: 12.5, color: "#1e293b", background: "#fff", padding: "8px 12px", borderRadius: 6, border: "1px solid #bbf7d0", lineHeight: 1.45 }}>
                      {pendingAiNote}
                    </div>
                  </div>
                )}

                <textarea
                  rows={3}
                  maxLength={5000}
                  placeholder="Specific packing instructions, barcode labeling requirements, quality inspection expectations, or delivery notes..."
                  value={supplierNote}
                  onChange={(e) => setSupplierNote(e.target.value)}
                  style={{ width: "100%", border: "1px solid #cbd5e1", borderRadius: 6, padding: "9px 12px", fontSize: 13, lineHeight: 1.45, background: "#fff", boxSizing: "border-box", resize: "vertical" }}
                />
              </div>

              {/* Payment Terms */}
              <div>
                <label style={{ display: "block", fontSize: 12.5, fontWeight: 600, color: "#1e293b", marginBottom: 6 }}>Payment Terms</label>
                <input
                  type="text"
                  placeholder="e.g. Net 30, Due on Receipt, 50% Upfront"
                  value={terms}
                  onChange={(e) => setTerms(e.target.value)}
                  style={{ width: "100%", border: "1px solid #cbd5e1", borderRadius: 6, padding: "8px 12px", fontSize: 13, background: "#fff", boxSizing: "border-box" }}
                />
                
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8 }}>
                  {TERMS_PRESETS.map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => setTerms(p)}
                      style={{
                        background: terms === p ? "#e0e7ff" : "#fff",
                        color: terms === p ? "#3730a3" : "#475569",
                        border: `1px solid ${terms === p ? "#a5b4fc" : "#cbd5e1"}`,
                        borderRadius: 6,
                        padding: "3px 8px",
                        fontSize: 11,
                        cursor: "pointer",
                        fontWeight: terms === p ? 600 : 500,
                        transition: "all 0.15s ease",
                      }}
                    >
                      {p}
                    </button>
                  ))}
                </div>

                <div style={{ marginTop: 8, padding: "8px 12px", background: "#f1f5f9", border: "1px solid #e2e8f0", borderRadius: 6, fontSize: 11.5, color: "#475569", lineHeight: 1.4, display: "flex", alignItems: "flex-start", gap: 6 }}>
                  <span style={{ fontSize: 12, flexShrink: 0, marginTop: 1 }}>ℹ️</span>
                  <span>Please contact your supplier to confirm payment terms before selecting. Stockly facilitates order drafting and assumes no liability for commercial payment agreements.</span>
                </div>
              </div>

              {/* Tags */}
              <div>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                  <label style={{ fontSize: 12.5, fontWeight: 600, color: "#1e293b" }}>Tags</label>
                  <button
                    type="button"
                    onClick={handleAiSuggestTags}
                    disabled={suggestingTags}
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 5,
                      background: "linear-gradient(135deg, #fdf4ff 0%, #fae8ff 100%)",
                      border: "1px solid #f0abfc",
                      borderRadius: 14,
                      padding: "3px 10px",
                      fontSize: 11.5,
                      fontWeight: 600,
                      color: "#86198f",
                      cursor: suggestingTags ? "not-allowed" : "pointer",
                      boxShadow: "0 1px 2px rgba(0,0,0,0.05)",
                    }}
                  >
                    <img src="/stockly-ai-logo.png" alt="AI" style={{ width: 13, height: 13, objectFit: "contain" }} />
                    {suggestingTags ? "Suggesting Tags…" : "AI Suggest Tags"}
                  </button>
                </div>

                {pendingSuggestedTags && pendingSuggestedTags.length > 0 && (
                  <div
                    style={{
                      background: "linear-gradient(135deg, #fdf4ff 0%, #fae8ff 100%)",
                      border: "1px solid #f0abfc",
                      borderRadius: 8,
                      padding: "10px 14px",
                      marginBottom: 10,
                      boxShadow: "0 1px 3px rgba(0,0,0,0.03)",
                    }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                      <span style={{ fontSize: 12, fontWeight: 700, color: "#86198f", display: "flex", alignItems: "center", gap: 5 }}>
                        <img src="/stockly-ai-logo.png" alt="AI" style={{ width: 13, height: 13, objectFit: "contain" }} />
                        Suggested Smart Tags
                      </span>
                      <div style={{ display: "flex", gap: 6 }}>
                        <button
                          type="button"
                          onClick={() => {
                            const current = tagsInput ? tagsInput.split(",").map((t) => t.trim()).filter(Boolean) : [];
                            const merged = Array.from(new Set([...current, ...pendingSuggestedTags]));
                            setTagsInput(merged.join(", "));
                            setPoAiMsg({ type: "success", text: `✓ Added ${pendingSuggestedTags.length} tag(s).` });
                            setPendingSuggestedTags(null);
                          }}
                          style={{
                            background: "#a21caf",
                            color: "#fff",
                            border: "none",
                            borderRadius: 6,
                            padding: "4px 11px",
                            fontSize: 11.5,
                            fontWeight: 600,
                            cursor: "pointer",
                            boxShadow: "0 1px 2px rgba(162,28,175,0.2)",
                          }}
                        >
                          Accept & Add
                        </button>
                        <button
                          type="button"
                          onClick={() => setPendingSuggestedTags(null)}
                          style={{
                            background: "#fff",
                            color: "#4b5563",
                            border: "1px solid #d1d5db",
                            borderRadius: 6,
                            padding: "4px 9px",
                            fontSize: 11.5,
                            cursor: "pointer",
                          }}
                        >
                          Discard
                        </button>
                      </div>
                    </div>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                      {pendingSuggestedTags.map((t) => (
                        <span
                          key={t}
                          style={{
                            background: "#fff",
                            border: "1px solid #e879f9",
                            borderRadius: 12,
                            padding: "2px 8px",
                            fontSize: 11.5,
                            color: "#701a75",
                            fontWeight: 500,
                          }}
                        >
                          {t}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                <input
                  type="text"
                  placeholder="e.g. Rush Order, Q4 Restock, Fragile, Wholesale"
                  value={tagsInput}
                  onChange={(e) => setTagsInput(e.target.value)}
                  style={{ width: "100%", border: "1px solid #cbd5e1", borderRadius: 6, padding: "8px 12px", fontSize: 13, background: "#fff", boxSizing: "border-box" }}
                />
                <p style={{ margin: "4px 0 0", fontSize: 11, color: "#64748b" }}>Separate multiple tags with commas.</p>
              </div>
            </div>
          </div>
          </div>
        )}

        <div style={{ padding: "14px 24px", borderTop: "1px solid #f3f4f6", display: "flex", justifyContent: "flex-end", gap: 10, flexShrink: 0 }}>
          {createdPo ? (
            <button type="button" onClick={onClose}
              style={{ padding: "9px 20px", borderRadius: 8, border: "none", background: "#111827", color: "#fff", cursor: "pointer", fontSize: 14, fontWeight: 600 }}>
              Done
            </button>
          ) : (
            <>
              <button type="button" onClick={onClose} disabled={creatingPurchaseOrder}
                style={{ padding: "9px 18px", borderRadius: 8, border: "1px solid #d1d5db", background: "#fff", color: "#374151", cursor: "pointer", fontSize: 14, fontWeight: 500 }}>
                Cancel
              </button>
              <button type="button" onClick={handleCreate} disabled={!canSubmit}
                style={{ padding: "9px 20px", borderRadius: 8, border: "none", background: canSubmit ? "#111827" : "#9ca3af", color: "#fff", cursor: canSubmit ? "pointer" : "not-allowed", fontSize: 14, fontWeight: 600 }}>
                {creatingPurchaseOrder ? "Creating…" : "Create Purchase Order"}
              </button>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
