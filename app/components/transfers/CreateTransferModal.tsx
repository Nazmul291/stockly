import { useState, useEffect, useMemo } from "react";
import { createPortal } from "react-dom";
import { useRouteLoaderData } from "react-router";
import type { ShopLocation } from "../../lib/purchase-order.server";
import { buildShopifyAppDeepLink } from "../../lib/shopify-deep-link";

export type ProductCandidate = {
  productId: string;
  variantId: string;
  productTitle: string | null;
  variantTitle: string | null;
  sku: string | null;
  imageUrl: string | null;
  imageAlt?: string | null;
  currentQuantity: number;
  originAvailable?: number;
  hasStockAtOrigin?: boolean;
  locations?: Array<{ locationId: string; locationName: string; available: number }>;
};

type ProductGroup = {
  productId: string;
  productTitle: string | null;
  imageUrl: string | null;
  imageAlt?: string | null;
  variants: ProductCandidate[];
};

function groupByProduct(rows: ProductCandidate[]): ProductGroup[] {
  const map = new Map<string, ProductGroup>();
  for (const row of rows) {
    let group = map.get(row.productId);
    if (!group) {
      group = { productId: row.productId, productTitle: row.productTitle, imageUrl: row.imageUrl, imageAlt: row.imageAlt, variants: [] };
      map.set(row.productId, group);
    }
    group.variants.push(row);
  }
  return Array.from(map.values());
}

export type UnfulfilledOrderCandidate = {
  id: string;
  name: string;
  createdAt: string;
  customerName: string | null;
  displayFulfillmentStatus: string;
  transferStatus?: string | null;
  activeTransferNumber?: string | null;
  activeTransferId?: string | null;
  lineItems: Array<{
    lineItemId: string;
    productId: string;
    variantId: string;
    productTitle: string;
    variantTitle: string | null;
    sku: string | null;
    imageUrl: string | null;
    quantity: number;
    locations?: Array<{ locationId: string; locationName: string; available: number }>;
  }>;
};

type TransferLineState = {
  key: string; // unique row key (variantId or `${orderId}_${variantId}_${lineItemId}`)
  productId: string;
  variantId: string;
  productTitle: string | null;
  variantTitle: string | null;
  sku: string | null;
  imageUrl: string | null;
  quantityTransfer: string;
  originAvailable: number;
  locations?: Array<{ locationId: string; locationName: string; available: number }>;
  orderId?: string | null;
  orderName?: string | null;
  customerName?: string | null;
};

const CARRIERS = [
  { value: "", label: "None / Not Assigned" },
  { value: "yunexpress", label: "YunExpress" },
  { value: "4px", label: "4PX Express" },
  { value: "cainiao", label: "Cainiao Global" },
  { value: "chinapost", label: "China Post / EMS" },
  { value: "dhl", label: "DHL Express" },
  { value: "fedex", label: "FedEx" },
  { value: "ups", label: "UPS" },
  { value: "usps", label: "USPS" },
  { value: "17track", label: "17TRACK" },
  { value: "custom", label: "Other / Custom Carrier" },
];

function Thumbnail({ imageUrl, imageAlt, size = 32 }: { imageUrl?: string | null; imageAlt?: string | null; size?: number }) {
  if (imageUrl) {
    return (
      <img
        src={imageUrl}
        alt={imageAlt || ""}
        width={size}
        height={size}
        style={{ width: size, height: size, aspectRatio: "1 / 1", objectFit: "cover", borderRadius: 6, flexShrink: 0, border: "1px solid #e5e7eb" }}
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

function normalizeLocId(id?: string | null): string {
  if (!id) return "";
  return id.replace(/^gid:\/\/shopify\/Location\//, "").trim();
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
  const [transferMode, setTransferMode] = useState<"products" | "orders">("products");
  const [orderGroupView, setOrderGroupView] = useState<"by_order" | "by_product">("by_order");

  const appData = useRouteLoaderData<{ shop?: string }>("routes/app");
  const rootData = useRouteLoaderData<{ apiKey?: string }>("root");
  const currentShop = appData?.shop;
  const apiKey = rootData?.apiKey;

  const [originLocationId, setOriginLocationId] = useState<string>(
    defaultOriginLocationId || locations[0]?.id || "",
  );
  const [destinationLocationId, setDestinationLocationId] = useState<string>(
    defaultDestinationLocationId || locations[1]?.id || (locations[0]?.id ? locations[0].id : ""),
  );

  const originLocName = locations.find((l) => l.id === originLocationId)?.name || "Origin Location";

  const [carrier, setCarrier] = useState<string>("");
  const [customCarrier, setCustomCarrier] = useState<string>("");
  const [trackingNumber, setTrackingNumber] = useState<string>("");
  const [expectedArrivalAt, setExpectedArrivalAt] = useState<string>("");
  const [referenceNumber, setReferenceNumber] = useState<string>("");
  const [note, setNote] = useState<string>("");
  const [autoShip, setAutoShip] = useState<boolean>(false);

  // Line items state
  const [lines, setLines] = useState<Record<string, TransferLineState>>(() => {
    if (!preselectRows || preselectRows.length === 0) return {};
    const initial: Record<string, TransferLineState> = {};
    for (const row of preselectRows) {
      const match = row.locations?.find((l) => normalizeLocId(l.locationId) === normalizeLocId(originLocationId));
      const originAvail = match ? match.available : row.currentQuantity;
      initial[row.variantId] = {
        key: row.variantId,
        productId: row.productId,
        variantId: row.variantId,
        productTitle: row.productTitle,
        variantTitle: row.variantTitle,
        sku: row.sku,
        imageUrl: row.imageUrl,
        quantityTransfer: "1",
        originAvailable: originAvail,
        locations: row.locations,
      };
    }
    return initial;
  });

  // Product picker states (Product Mode)
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerSearch, setPickerSearch] = useState("");
  const [debouncedPickerSearch, setDebouncedPickerSearch] = useState("");
  const [searchResults, setSearchResults] = useState<ProductCandidate[]>([]);
  const [searching, setSearching] = useState(false);

  // Order picker states (Order Mode)
  const [orderPickerOpen, setOrderPickerOpen] = useState(false);
  const [orderSearch, setOrderSearch] = useState("");
  const [unfulfilledOrders, setUnfulfilledOrders] = useState<UnfulfilledOrderCandidate[]>([]);
  const [loadingOrders, setLoadingOrders] = useState(false);
  const [selectedOrderIds, setSelectedOrderIds] = useState<Set<string>>(new Set());

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    const handle = setTimeout(() => setDebouncedPickerSearch(pickerSearch.trim()), 200);
    return () => clearTimeout(handle);
  }, [pickerSearch]);

  // Fetch catalog products for product picker
  useEffect(() => {
    let active = true;
    if (!pickerOpen) return;

    setSearching(true);
    const url = `/api/transfers/products?originLocationId=${encodeURIComponent(originLocationId)}&search=${encodeURIComponent(debouncedPickerSearch)}`;
    fetch(url)
      .then((r) => r.json())
      .then((data) => {
        if (active && data.products) {
          setSearchResults(data.products || []);
        }
      })
      .catch((err) => console.warn("Failed to fetch products for transfer:", err))
      .finally(() => { if (active) setSearching(false); });

    return () => { active = false; };
  }, [pickerOpen, debouncedPickerSearch, originLocationId]);

  // Fetch unfulfilled orders for order picker
  useEffect(() => {
    let active = true;
    if (!orderPickerOpen) return;

    setLoadingOrders(true);
    fetch(`/api/transfers/unfulfilled-orders?search=${encodeURIComponent(orderSearch)}`)
      .then((r) => r.json())
      .then((data) => {
        if (active && data.success) setUnfulfilledOrders(data.orders || []);
      })
      .catch((err) => console.warn("Failed to fetch unfulfilled orders:", err))
      .finally(() => { if (active) setLoadingOrders(false); });

    return () => { active = false; };
  }, [orderPickerOpen, orderSearch]);

  const lineEntries = Object.entries(lines);
  const hasValidLine = lineEntries.some(([, l]) => (parseInt(l.quantityTransfer, 10) || 0) > 0);
  const isValidLocation = Boolean(originLocationId && destinationLocationId && originLocationId !== destinationLocationId);

  function getLineOriginAvailable(line: TransferLineState): number {
    if (line.locations && line.locations.length > 0) {
      const match = line.locations.find((l) => normalizeLocId(l.locationId) === normalizeLocId(originLocationId));
      if (match !== undefined) return match.available;
    }
    return line.originAvailable ?? 0;
  }

  // Shortage calculations
  const shortages = useMemo(() => {
    const list: Array<{ key: string; line: TransferLineState; transferQty: number; available: number; deficit: number }> = [];
    for (const [key, line] of lineEntries) {
      const qty = parseInt(line.quantityTransfer, 10) || 0;
      const avail = getLineOriginAvailable(line);
      if (qty > avail) {
        list.push({ key, line, transferQty: qty, available: avail, deficit: qty - avail });
      }
    }
    return list;
  }, [lineEntries, originLocationId]);

  const hasShortage = shortages.length > 0;
  const canSubmit = isValidLocation && hasValidLine && !hasShortage && !submitting;

  function toggleProductLine(product: ProductCandidate) {
    setLines((prev) => {
      if (prev[product.variantId]) {
        const next = { ...prev };
        delete next[product.variantId];
        return next;
      }
      const match = product.locations?.find((l) => normalizeLocId(l.locationId) === normalizeLocId(originLocationId));
      const originAvail = match ? match.available : product.currentQuantity;
      return {
        ...prev,
        [product.variantId]: {
          key: product.variantId,
          productId: product.productId,
          variantId: product.variantId,
          productTitle: product.productTitle,
          variantTitle: product.variantTitle,
          sku: product.sku,
          imageUrl: product.imageUrl,
          quantityTransfer: "1",
          originAvailable: originAvail,
          locations: product.locations,
        },
      };
    });
  }

  function toggleOrderSelection(order: UnfulfilledOrderCandidate) {
    if (order.transferStatus && order.transferStatus !== "cancelled") {
      return; // Already part of another active or completed transfer!
    }

    const nextSelected = new Set(selectedOrderIds);
    const isCurrentlySelected = nextSelected.has(order.id);

    if (isCurrentlySelected) {
      nextSelected.delete(order.id);
      // Remove this order's lines
      setLines((prev) => {
        const next = { ...prev };
        for (const [key, line] of Object.entries(next)) {
          if (line.orderId === order.id) delete next[key];
        }
        return next;
      });
    } else {
      nextSelected.add(order.id);
      // Add this order's lines
      setLines((prev) => {
        const next = { ...prev };
        for (const item of order.lineItems) {
          const key = `${order.id}_${item.variantId}_${item.lineItemId}`;
          const match = item.locations?.find((l) => normalizeLocId(l.locationId) === normalizeLocId(originLocationId));
          const originAvail = match ? match.available : 0;
          next[key] = {
            key,
            productId: item.productId,
            variantId: item.variantId,
            productTitle: item.productTitle,
            variantTitle: item.variantTitle,
            sku: item.sku,
            imageUrl: item.imageUrl,
            quantityTransfer: item.quantity.toString(),
            originAvailable: originAvail,
            locations: item.locations,
            orderId: order.id,
            orderName: order.name,
            customerName: order.customerName,
          };
        }
        return next;
      });
    }
    setSelectedOrderIds(nextSelected);
  }

  function removeOrder(orderId: string) {
    setSelectedOrderIds((prev) => {
      const next = new Set(prev);
      next.delete(orderId);
      return next;
    });
    setLines((prev) => {
      const next = { ...prev };
      for (const [key, line] of Object.entries(next)) {
        if (line.orderId === orderId) delete next[key];
      }
      return next;
    });
  }

  function updateQuantity(key: string, val: string) {
    setLines((prev) => {
      if (!prev[key]) return prev;
      return {
        ...prev,
        [key]: { ...prev[key], quantityTransfer: val },
      };
    });
  }

  function removeLine(key: string) {
    setLines((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }

  // Group lines by Order when in order mode
  const linesGroupedByOrder = useMemo(() => {
    const map = new Map<string, { orderName: string; customerName: string | null; items: TransferLineState[] }>();
    for (const [, line] of lineEntries) {
      const oId = line.orderId || "manual";
      const oName = line.orderName || "Manual Additions";
      const current = map.get(oId) || { orderName: oName, customerName: line.customerName ?? null, items: [] };
      current.items.push(line);
      map.set(oId, current);
    }
    return Array.from(map.entries()).map(([orderId, data]) => ({ orderId, ...data }));
  }, [lineEntries]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;

    setSubmitting(true);
    setErrorMsg(null);

    const originLoc = locations.find((l) => l.id === originLocationId);
    const destLoc = locations.find((l) => l.id === destinationLocationId);
    const finalCarrier = !carrier
      ? null
      : carrier === "custom"
      ? customCarrier.trim() || null
      : (CARRIERS.find((c) => c.value === carrier)?.label || carrier);

    const payload = {
      transferType: transferMode === "orders" ? "order_based" : "product_based",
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
          orderId: l.orderId || null,
          orderName: l.orderName || null,
          customerName: l.customerName || null,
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

  function handleOriginChange(newOriginId: string) {
    if (newOriginId === destinationLocationId) {
      const fallback = locations.find((l) => l.id !== newOriginId)?.id || originLocationId;
      setDestinationLocationId(fallback);
    }
    setOriginLocationId(newOriginId);
  }

  function handleDestinationChange(newDestId: string) {
    if (newDestId === originLocationId) {
      const fallback = locations.find((l) => l.id !== newDestId)?.id || destinationLocationId;
      setOriginLocationId(fallback);
    }
    setDestinationLocationId(newDestId);
  }

  function handleSwapLocations() {
    const prevOrigin = originLocationId;
    const prevDest = destinationLocationId;
    setOriginLocationId(prevDest);
    setDestinationLocationId(prevOrigin);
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
          maxWidth: 900,
          maxHeight: "92vh",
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
              Move catalog products or consolidate unfulfilled customer orders between warehouses.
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

        {/* Transfer Mode Switcher */}
        <div
          style={{
            display: "flex",
            borderBottom: "1px solid #e5e7eb",
            background: "#f8fafc",
            padding: "0 24px",
          }}
        >
          <button
            type="button"
            onClick={() => setTransferMode("products")}
            style={{
              padding: "12px 18px",
              fontSize: 13,
              fontWeight: 600,
              border: "none",
              borderBottom: transferMode === "products" ? "2px solid #0f172a" : "2px solid transparent",
              background: "transparent",
              color: transferMode === "products" ? "#0f172a" : "#64748b",
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              gap: 6,
            }}
          >
            <span>📦</span> Transfer by Products
          </button>

          <button
            type="button"
            onClick={() => setTransferMode("orders")}
            style={{
              padding: "12px 18px",
              fontSize: 13,
              fontWeight: 600,
              border: "none",
              borderBottom: transferMode === "orders" ? "2px solid #2563eb" : "2px solid transparent",
              background: "transparent",
              color: transferMode === "orders" ? "#2563eb" : "#64748b",
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              gap: 6,
            }}
          >
            <span>🛍️</span> Transfer by Customer Orders
            <span
              style={{
                fontSize: 10,
                fontWeight: 700,
                background: "#dbeafe",
                color: "#1e40af",
                padding: "2px 6px",
                borderRadius: 10,
              }}
            >
              Cross-Docking
            </span>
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

          {/* Top Shortage Alert Banner */}
          {shortages.length > 0 && (
            <div
              style={{
                backgroundColor: "#fffbeb",
                border: "1px solid #fde68a",
                borderRadius: 10,
                padding: "12px 16px",
                marginBottom: 18,
                display: "flex",
                alignItems: "flex-start",
                gap: 12,
              }}
            >
              <span style={{ fontSize: 20 }}>⚠️</span>
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: 13, fontWeight: 700, color: "#92400e" }}>
                  Origin Stock Shortage at {originLocName}
                </div>
                <div style={{ fontSize: 12, color: "#b45309", marginTop: 2, lineHeight: 1.4 }}>
                  {shortages.length} {shortages.length === 1 ? "product exceeds" : "products exceed"} available stock in <strong>{originLocName}</strong>. Please create Purchase Orders to restock from suppliers before shipping.
                </div>
              </div>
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
                  onChange={(e) => handleOriginChange(e.target.value)}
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
                    <option key={loc.id} value={loc.id}>
                      {loc.name}
                    </option>
                  ))}
                </select>
              </div>

              {/* Swap Button / Arrow */}
              <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", paddingTop: 18 }}>
                <button
                  type="button"
                  onClick={handleSwapLocations}
                  title="Swap Origin and Destination"
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    width: 36,
                    height: 36,
                    borderRadius: "50%",
                    border: "1px solid #cbd5e1",
                    background: "#fff",
                    color: "#2563eb",
                    fontSize: 16,
                    fontWeight: 700,
                    cursor: "pointer",
                    boxShadow: "0 1px 2px rgba(0,0,0,0.05)",
                    transition: "all 0.15s ease",
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.background = "#eff6ff";
                    e.currentTarget.style.borderColor = "#93c5fd";
                    e.currentTarget.style.transform = "scale(1.08)";
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.background = "#fff";
                    e.currentTarget.style.borderColor = "#cbd5e1";
                    e.currentTarget.style.transform = "scale(1)";
                  }}
                >
                  ⇄
                </button>
                <span style={{ fontSize: 10, color: "#64748b", marginTop: 2, fontWeight: 500 }}>Swap</span>
              </div>

              {/* Destination Location */}
              <div>
                <label style={{ display: "block", fontSize: 12, fontWeight: 600, color: "#334155", marginBottom: 6 }}>
                  Destination Location (To) <span style={{ color: "#dc2626" }}>*</span>
                </label>
                <select
                  value={destinationLocationId}
                  onChange={(e) => handleDestinationChange(e.target.value)}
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
                    <option key={loc.id} value={loc.id}>
                      {loc.name}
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

          {/* Section: Items to Transfer */}
          <div style={{ marginBottom: 24 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
              <div>
                <label style={{ fontSize: 13, fontWeight: 700, color: "#1e293b", margin: 0 }}>
                  {transferMode === "orders" ? "Consolidated Order Items" : "Products to Transfer"} ({lineEntries.length}) <span style={{ color: "#dc2626" }}>*</span>
                </label>
                {transferMode === "orders" && selectedOrderIds.size > 0 && (
                  <p style={{ margin: "2px 0 0 0", fontSize: 12, color: "#2563eb", fontWeight: 500 }}>
                    Extracted from {selectedOrderIds.size} customer order{selectedOrderIds.size === 1 ? "" : "s"}
                  </p>
                )}
              </div>

              <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
                {transferMode === "orders" && lineEntries.length > 0 && (
                  <div style={{ display: "flex", background: "#f1f5f9", borderRadius: 6, padding: 2 }}>
                    <button
                      type="button"
                      onClick={() => setOrderGroupView("by_order")}
                      style={{
                        fontSize: 11,
                        fontWeight: 600,
                        border: "none",
                        borderRadius: 4,
                        padding: "4px 8px",
                        cursor: "pointer",
                        background: orderGroupView === "by_order" ? "#fff" : "transparent",
                        color: orderGroupView === "by_order" ? "#1e293b" : "#64748b",
                        boxShadow: orderGroupView === "by_order" ? "0 1px 2px rgba(0,0,0,0.05)" : "none",
                      }}
                    >
                      Group by Order
                    </button>
                    <button
                      type="button"
                      onClick={() => setOrderGroupView("by_product")}
                      style={{
                        fontSize: 11,
                        fontWeight: 600,
                        border: "none",
                        borderRadius: 4,
                        padding: "4px 8px",
                        cursor: "pointer",
                        background: orderGroupView === "by_product" ? "#fff" : "transparent",
                        color: orderGroupView === "by_product" ? "#1e293b" : "#64748b",
                        boxShadow: orderGroupView === "by_product" ? "0 1px 2px rgba(0,0,0,0.05)" : "none",
                      }}
                    >
                      All Items
                    </button>
                  </div>
                )}

                {transferMode === "orders" ? (
                  <button
                    type="button"
                    onClick={() => setOrderPickerOpen(true)}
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
                      padding: "6px 12px",
                      cursor: "pointer",
                    }}
                  >
                    🛍️ Select Customer Orders ({selectedOrderIds.size})
                  </button>
                ) : (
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
                      padding: "6px 12px",
                      cursor: "pointer",
                    }}
                  >
                    ＋ Add Products
                  </button>
                )}
              </div>
            </div>

            {/* Selected Orders Tag Pills */}
            {transferMode === "orders" && selectedOrderIds.size > 0 && (
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 14 }}>
                {Array.from(selectedOrderIds).map((oId) => {
                  const orderObj = unfulfilledOrders.find((o) => o.id === oId);
                  const oName = orderObj?.name || linesGroupedByOrder.find((g) => g.orderId === oId)?.orderName || "Order";
                  
                  // Check if this order has shortages
                  const orderItems = lineEntries.filter(([, l]) => l.orderId === oId).map(([, l]) => l);
                  const hasShortage = orderItems.some((l) => (parseInt(l.quantityTransfer, 10) || 0) > getLineOriginAvailable(l));

                  return (
                    <span
                      key={oId}
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 6,
                        background: hasShortage ? "#fffbeb" : "#eff6ff",
                        border: hasShortage ? "1px solid #fde68a" : "1px solid #bfdbfe",
                        color: hasShortage ? "#92400e" : "#1e40af",
                        fontSize: 12,
                        fontWeight: 600,
                        padding: "3px 8px",
                        borderRadius: 14,
                      }}
                    >
                      <span>🛍️ {oName}</span>
                      {hasShortage && (
                        <span style={{ fontSize: 10, background: "#fef3c7", color: "#b45309", padding: "1px 5px", borderRadius: 6 }}>
                          ⚠️ Needs PO
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => removeOrder(oId)}
                        style={{
                          background: "none",
                          border: "none",
                          cursor: "pointer",
                          color: hasShortage ? "#d97706" : "#3b82f6",
                          padding: 0,
                          fontSize: 13,
                        }}
                      >
                        ✕
                      </button>
                    </span>
                  );
                })}
              </div>
            )}

            {lineEntries.length === 0 ? (
              <div
                style={{
                  border: "2px dashed #e2e8f0",
                  borderRadius: 8,
                  padding: "36px 16px",
                  textAlign: "center",
                  background: "#fafafa",
                }}
              >
                <span style={{ fontSize: 26, display: "block", marginBottom: 8 }}>
                  {transferMode === "orders" ? "🛍️" : "📦"}
                </span>
                <p style={{ margin: "0 0 6px 0", fontSize: 14, fontWeight: 600, color: "#475569" }}>
                  {transferMode === "orders" ? "No customer orders selected" : "No products added yet"}
                </p>
                <p style={{ margin: "0 0 14px 0", fontSize: 12, color: "#94a3b8" }}>
                  {transferMode === "orders"
                    ? "Click 'Select Customer Orders' to pick unfulfilled orders and automatically extract required items."
                    : "Click 'Add Products' to select variants and specify transfer quantities."}
                </p>
                <button
                  type="button"
                  onClick={() => (transferMode === "orders" ? setOrderPickerOpen(true) : setPickerOpen(true))}
                  style={{
                    padding: "7px 16px",
                    borderRadius: 6,
                    border: "none",
                    background: "#0f172a",
                    color: "#fff",
                    fontSize: 12,
                    fontWeight: 600,
                    cursor: "pointer",
                  }}
                >
                  {transferMode === "orders" ? "Select Orders" : "Add Products"}
                </button>
              </div>
            ) : transferMode === "orders" && orderGroupView === "by_order" ? (
              // Grouped by Customer Order View
              <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                {linesGroupedByOrder.map((group) => {
                  const orderHasShortage = group.items.some((l) => (parseInt(l.quantityTransfer, 10) || 0) > getLineOriginAvailable(l));
                  return (
                    <div
                      key={group.orderId}
                      style={{
                        border: orderHasShortage ? "1px solid #fed7aa" : "1px solid #e2e8f0",
                        borderRadius: 8,
                        overflow: "hidden",
                        background: "#fff",
                      }}
                    >
                      <div
                        style={{
                          padding: "10px 14px",
                          background: orderHasShortage ? "#fffbeb" : "#f8fafc",
                          borderBottom: orderHasShortage ? "1px solid #fed7aa" : "1px solid #e2e8f0",
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                        }}
                      >
                        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                          <span style={{ fontSize: 13, fontWeight: 700, color: "#1e293b" }}>
                            🛍️ {group.orderName}
                          </span>
                          {group.customerName && (
                            <span style={{ fontSize: 12, color: "#64748b" }}>
                              • {group.customerName}
                            </span>
                          )}
                          <span style={{ fontSize: 11, background: "#dbeafe", color: "#1e40af", padding: "1px 6px", borderRadius: 10, fontWeight: 600 }}>
                            {group.items.length} {group.items.length === 1 ? "item" : "items"}
                          </span>
                          {orderHasShortage ? (
                            <span style={{ fontSize: 11, fontWeight: 700, background: "#ffedd5", color: "#c2410c", padding: "2px 8px", borderRadius: 10 }}>
                              ⚠️ Stock Shortage at Origin
                            </span>
                          ) : (
                            <span style={{ fontSize: 11, fontWeight: 600, background: "#ecfdf5", color: "#047857", padding: "2px 8px", borderRadius: 10 }}>
                              ✓ In Stock at Origin
                            </span>
                          )}
                        </div>
                        {group.orderId !== "manual" && (
                          <button
                            type="button"
                            onClick={() => removeOrder(group.orderId)}
                            style={{ background: "none", border: "none", color: "#ef4444", fontSize: 12, cursor: "pointer", fontWeight: 500 }}
                          >
                            Remove Order
                          </button>
                        )}
                      </div>

                      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13, textAlign: "left" }}>
                        <tbody>
                          {group.items.map((line) => {
                            const qty = parseInt(line.quantityTransfer, 10) || 0;
                            const avail = getLineOriginAvailable(line);
                            const isShort = qty > avail;
                            const deficit = qty - avail;

                            return (
                              <tr key={line.key} style={{ borderBottom: "1px solid #f1f5f9" }}>
                                <td style={{ padding: "10px 14px" }}>
                                  <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                                    <Thumbnail imageUrl={line.imageUrl} size={32} />
                                    <div style={{ flex: 1, minWidth: 0 }}>
                                      <div style={{ fontWeight: 600, color: "#1e293b" }}>{line.productTitle ?? "—"}</div>
                                      {line.variantTitle && (
                                        <div style={{ fontSize: 11, color: "#64748b" }}>{line.variantTitle}</div>
                                      )}
                                      {line.sku && <div style={{ fontSize: 11, color: "#94a3b8" }}>SKU: {line.sku}</div>}

                                      {/* Shortage Warning Box */}
                                      {isShort && (
                                        <div
                                          style={{
                                            background: "#fff7ed",
                                            border: "1px solid #fed7aa",
                                            borderRadius: 6,
                                            padding: "6px 10px",
                                            marginTop: 6,
                                            display: "flex",
                                            justifyContent: "space-between",
                                            alignItems: "center",
                                            flexWrap: "wrap",
                                            gap: 6,
                                          }}
                                        >
                                          <span style={{ fontSize: 11, color: "#c2410c", fontWeight: 600 }}>
                                            ⚠️ Insufficient stock at {originLocName} (Available: {avail}, Needed: {qty} — Short: {deficit})
                                          </span>
                                          <a
                                            href={buildShopifyAppDeepLink(`/app/products/${line.productId}?openPO=1`, { shop: currentShop, apiKey })}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            style={{
                                              display: "inline-flex",
                                              alignItems: "center",
                                              gap: 4,
                                              fontSize: 11,
                                              fontWeight: 700,
                                              color: "#c2410c",
                                              background: "#ffedd5",
                                              border: "1px solid #fdba74",
                                              borderRadius: 4,
                                              padding: "3px 8px",
                                              textDecoration: "none",
                                            }}
                                          >
                                            ＋ Create Purchase Order ↗
                                          </a>
                                        </div>
                                      )}
                                    </div>
                                  </div>
                                </td>
                                <td style={{ padding: "10px 14px", textAlign: "right", width: 140, verticalAlign: "top" }}>
                                  <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 4 }}>
                                    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                                      <span style={{ fontSize: 12, color: "#64748b" }}>Qty:</span>
                                      <input
                                        type="number"
                                        min={1}
                                        value={line.quantityTransfer}
                                        onChange={(e) => updateQuantity(line.key, e.target.value)}
                                        style={{
                                          width: 60,
                                          border: isShort ? "1px solid #f97316" : "1px solid #cbd5e1",
                                          borderRadius: 6,
                                          padding: "4px 6px",
                                          fontSize: 13,
                                          textAlign: "right",
                                          background: isShort ? "#fff7ed" : "#fff",
                                        }}
                                      />
                                    </div>
                                    <span style={{ fontSize: 11, color: isShort ? "#c2410c" : "#64748b", fontWeight: 500 }}>
                                      Origin: {avail} avail
                                    </span>
                                  </div>
                                </td>
                                <td style={{ padding: "10px 14px", textAlign: "center", width: 40, verticalAlign: "top" }}>
                                  <button
                                    type="button"
                                    onClick={() => removeLine(line.key)}
                                    style={{ background: "none", border: "none", cursor: "pointer", color: "#ef4444", fontSize: 14, paddingTop: 4 }}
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
                  );
                })}
              </div>
            ) : (
              // Flat Product Table View
              <div style={{ border: "1px solid #e2e8f0", borderRadius: 8, overflow: "hidden" }}>
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13, textAlign: "left" }}>
                  <thead>
                    <tr style={{ background: "#f8fafc", borderBottom: "1px solid #e2e8f0", color: "#64748b", fontSize: 11, fontWeight: 600, textTransform: "uppercase" }}>
                      <th style={{ padding: "10px 14px" }}>Product</th>
                      <th style={{ padding: "10px 14px" }}>Order / Tag</th>
                      <th style={{ padding: "10px 14px", textAlign: "right", width: 150 }}>Transfer Qty</th>
                      <th style={{ padding: "10px 14px", width: 40 }} />
                    </tr>
                  </thead>
                  <tbody>
                    {lineEntries.map(([key, line]) => {
                      const qty = parseInt(line.quantityTransfer, 10) || 0;
                      const avail = getLineOriginAvailable(line);
                      const isShort = qty > avail;
                      const deficit = qty - avail;

                      return (
                        <tr key={key} style={{ borderBottom: "1px solid #f1f5f9" }}>
                          <td style={{ padding: "10px 14px" }}>
                            <div style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
                              <Thumbnail imageUrl={line.imageUrl} size={32} />
                              <div style={{ flex: 1, minWidth: 0 }}>
                                <div style={{ fontWeight: 600, color: "#1e293b" }}>{line.productTitle ?? "—"}</div>
                                {line.variantTitle && (
                                  <div style={{ fontSize: 11, color: "#64748b" }}>{line.variantTitle}</div>
                                )}
                                {line.sku && <div style={{ fontSize: 11, color: "#94a3b8" }}>SKU: {line.sku}</div>}

                                {isShort && (
                                  <div
                                    style={{
                                      background: "#fff7ed",
                                      border: "1px solid #fed7aa",
                                      borderRadius: 6,
                                      padding: "6px 10px",
                                      marginTop: 6,
                                      display: "flex",
                                      justifyContent: "space-between",
                                      alignItems: "center",
                                      flexWrap: "wrap",
                                      gap: 6,
                                    }}
                                  >
                                    <span style={{ fontSize: 11, color: "#c2410c", fontWeight: 600 }}>
                                      ⚠️ Insufficient stock at {originLocName} (Available: {avail}, Needed: {qty} — Short: {deficit})
                                    </span>
                                    <a
                                      href={buildShopifyAppDeepLink(`/app/products/${line.productId}?openPO=1`, { shop: currentShop, apiKey })}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      style={{
                                        display: "inline-flex",
                                        alignItems: "center",
                                        gap: 4,
                                        fontSize: 11,
                                        fontWeight: 700,
                                        color: "#c2410c",
                                        background: "#ffedd5",
                                        border: "1px solid #fdba74",
                                        borderRadius: 4,
                                        padding: "3px 8px",
                                        textDecoration: "none",
                                      }}
                                    >
                                      ＋ Create Purchase Order ↗
                                    </a>
                                  </div>
                                )}
                              </div>
                            </div>
                          </td>
                          <td style={{ padding: "10px 14px", verticalAlign: "top" }}>
                            {line.orderName ? (
                              <span style={{ fontSize: 11, fontWeight: 600, background: "#eff6ff", color: "#1e40af", padding: "2px 8px", borderRadius: 10 }}>
                                🛍️ {line.orderName}
                              </span>
                            ) : (
                              <span style={{ fontSize: 11, color: "#94a3b8" }}>Manual</span>
                            )}
                          </td>
                          <td style={{ padding: "10px 14px", textAlign: "right", verticalAlign: "top" }}>
                            <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 4 }}>
                              <input
                                type="number"
                                min={1}
                                value={line.quantityTransfer}
                                onChange={(e) => updateQuantity(key, e.target.value)}
                                style={{
                                  width: 70,
                                  border: isShort ? "1px solid #f97316" : "1px solid #cbd5e1",
                                  borderRadius: 6,
                                  padding: "5px 8px",
                                  fontSize: 13,
                                  textAlign: "right",
                                  background: isShort ? "#fff7ed" : "#fff",
                                }}
                              />
                              <span style={{ fontSize: 11, color: isShort ? "#c2410c" : "#64748b", fontWeight: 500 }}>
                                Origin: {avail} avail
                              </span>
                            </div>
                          </td>
                          <td style={{ padding: "10px 14px", textAlign: "center", verticalAlign: "top" }}>
                            <button
                              type="button"
                              onClick={() => removeLine(key)}
                              style={{ background: "none", border: "none", cursor: "pointer", color: "#ef4444", fontSize: 14, paddingTop: 6 }}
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
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", paddingTop: 16, borderTop: "1px solid #e2e8f0" }}>
            <div style={{ flex: 1, paddingRight: 16 }}>
              {hasShortage ? (
                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <span style={{ fontSize: 12, color: "#c2410c", fontWeight: 700 }}>
                    ⚠️ Cannot create transfer: {shortages.length} item{shortages.length === 1 ? "" : "s"} short at {originLocName}.
                  </span>
                  <span style={{ fontSize: 12, color: "#9a3412" }}>
                    Please restock via Purchase Order before transferring.
                  </span>
                </div>
              ) : lineEntries.length > 0 ? (
                <span style={{ fontSize: 12, color: "#059669", fontWeight: 600 }}>
                  ✓ All items available in stock at {originLocName}
                </span>
              ) : null}
            </div>
            <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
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
                title={hasShortage ? `Cannot create transfer: ${shortages.length} item(s) have stock shortages at ${originLocName}. Create a Purchase Order to restock origin warehouse.` : undefined}
                style={{
                  padding: "9px 22px",
                  borderRadius: 6,
                  border: "none",
                  background: canSubmit ? "#0f172a" : "#cbd5e1",
                  color: canSubmit ? "#fff" : "#64748b",
                  fontSize: 14,
                  fontWeight: 600,
                  cursor: canSubmit ? "pointer" : "not-allowed",
                  boxShadow: canSubmit ? "0 1px 2px rgba(0,0,0,0.05)" : "none",
                }}
              >
                {submitting ? "Creating Transfer…" : hasShortage ? "Create Transfer (Stock Shortage)" : "Create Transfer"}
              </button>
            </div>
          </div>
        </form>

        {/* Product Picker Modal (Product Mode) */}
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
                  <div style={{ padding: 32, textAlign: "center", color: "#64748b", fontSize: 13 }}>Loading store products…</div>
                ) : searchResults.length === 0 ? (
                  <div style={{ padding: 32, textAlign: "center", color: "#94a3b8", fontSize: 13 }}>
                    {pickerSearch.trim() ? `No products found matching "${pickerSearch}"` : "No products found in your Shopify catalog."}
                  </div>
                ) : (
                  groupByProduct(searchResults).map((group) => {
                    const groupTotalStock = group.variants.reduce((sum, v) => {
                      const match = v.locations?.find((l) => normalizeLocId(l.locationId) === normalizeLocId(originLocationId));
                      return sum + (match ? match.available : (v.originAvailable ?? 0));
                    }, 0);

                    return (
                      <div
                        key={group.productId}
                        style={{
                          marginBottom: 10,
                          border: groupTotalStock > 0 ? "1px solid #bbf7d0" : "1px solid #e2e8f0",
                          borderRadius: 8,
                          background: "#fff",
                          overflow: "hidden",
                        }}
                      >
                        {/* Product Header */}
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: 12,
                            padding: "10px 14px",
                            background: groupTotalStock > 0 ? "#f0fdf4" : "#f8fafc",
                            borderBottom: "1px solid #f1f5f9",
                          }}
                        >
                          <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
                            <Thumbnail imageUrl={group.imageUrl} size={36} />
                            <div style={{ minWidth: 0 }}>
                              <div style={{ fontSize: 13, fontWeight: 700, color: "#1e293b", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                                {group.productTitle || "Untitled Product"}
                              </div>
                              <div style={{ fontSize: 11, color: "#64748b" }}>
                                {group.variants.length} {group.variants.length === 1 ? "variant" : "variants"}
                              </div>
                            </div>
                          </div>

                          {groupTotalStock > 0 ? (
                            <span style={{ fontSize: 11, fontWeight: 700, color: "#047857", background: "#ecfdf5", border: "1px solid #a7f3d0", padding: "2px 8px", borderRadius: 10, flexShrink: 0 }}>
                              ✓ {groupTotalStock} in stock at {originLocName}
                            </span>
                          ) : (
                            <span style={{ fontSize: 11, fontWeight: 500, color: "#94a3b8", background: "#f1f5f9", padding: "2px 8px", borderRadius: 10, flexShrink: 0 }}>
                              0 in {originLocName}
                            </span>
                          )}
                        </div>

                      {/* Variant Rows */}
                      <div style={{ display: "flex", flexDirection: "column" }}>
                        {group.variants.map((variant) => {
                          const isSelected = Boolean(lines[variant.variantId]);
                          const match = variant.locations?.find((l) => normalizeLocId(l.locationId) === normalizeLocId(originLocationId));
                          const originAvail = match ? match.available : variant.currentQuantity;
                          const isOutOfStock = originAvail <= 0;

                          return (
                            <div
                              key={variant.variantId}
                              onClick={() => toggleProductLine(variant)}
                              style={{
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "space-between",
                                padding: "8px 14px",
                                borderBottom: "1px solid #f8fafc",
                                background: isSelected ? "#eff6ff" : "transparent",
                                cursor: "pointer",
                              }}
                            >
                              <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
                                <input
                                  type="checkbox"
                                  checked={isSelected}
                                  readOnly
                                  style={{ width: 16, height: 16, cursor: "pointer" }}
                                />
                                <div style={{ minWidth: 0 }}>
                                  <span style={{ fontSize: 13, fontWeight: 600, color: "#1e293b" }}>
                                    {variant.variantTitle && variant.variantTitle !== "Default Title" ? variant.variantTitle : (variant.productTitle || "Default")}
                                  </span>
                                  {variant.sku && (
                                    <span style={{ fontSize: 11, color: "#64748b", marginLeft: 6 }}>
                                      • SKU: {variant.sku}
                                    </span>
                                  )}
                                </div>
                              </div>

                              <div style={{ flexShrink: 0, paddingLeft: 12 }}>
                                {isOutOfStock ? (
                                  <span style={{ fontSize: 11, fontWeight: 600, color: "#dc2626", background: "#fef2f2", border: "1px solid #fecaca", padding: "2px 8px", borderRadius: 10 }}>
                                    0 in {originLocName} (Out of Stock)
                                  </span>
                                ) : (
                                  <span style={{ fontSize: 11, fontWeight: 600, color: "#047857", background: "#ecfdf5", border: "1px solid #a7f3d0", padding: "2px 8px", borderRadius: 10 }}>
                                    ✓ {originAvail} in {originLocName}
                                  </span>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                }))
              }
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

        {/* Customer Order Picker Modal (Order Mode) */}
        {orderPickerOpen && (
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
                maxWidth: 700,
                maxHeight: "82vh",
                display: "flex",
                flexDirection: "column",
                boxShadow: "0 25px 50px -12px rgba(0, 0, 0, 0.25)",
                overflow: "hidden",
              }}
            >
              <div style={{ padding: "14px 18px", borderBottom: "1px solid #e2e8f0", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <div>
                  <h4 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: "#1e293b" }}>
                    Select Unfulfilled Customer Orders
                  </h4>
                  <p style={{ margin: "2px 0 0", fontSize: 12, color: "#64748b" }}>
                    Choose orders to consolidate into this shipment from <strong>{originLocName}</strong>.
                  </p>
                </div>
                <button type="button" onClick={() => setOrderPickerOpen(false)} style={{ background: "none", border: "none", cursor: "pointer", fontSize: 18, color: "#94a3b8" }}>✕</button>
              </div>

              <div style={{ padding: "12px 18px", borderBottom: "1px solid #f1f5f9" }}>
                <input
                  type="text"
                  placeholder="Search by order number (e.g. #1001) or customer name…"
                  value={orderSearch}
                  onChange={(e) => setOrderSearch(e.target.value)}
                  autoFocus
                  style={{ width: "100%", border: "1px solid #cbd5e1", borderRadius: 6, padding: "8px 12px", fontSize: 13, boxSizing: "border-box" }}
                />
              </div>

              <div style={{ overflowY: "auto", flex: 1, padding: "8px 12px" }}>
                {loadingOrders ? (
                  <div style={{ padding: 24, textAlign: "center", color: "#64748b", fontSize: 13 }}>Loading unfulfilled orders…</div>
                ) : unfulfilledOrders.length === 0 ? (
                  <div style={{ padding: 24, textAlign: "center", color: "#94a3b8", fontSize: 13 }}>
                    No unfulfilled orders found in your store
                  </div>
                ) : (
                  unfulfilledOrders.map((order) => {
                    const isAlreadyTransferred = Boolean(order.transferStatus && order.transferStatus !== "cancelled");
                    const isSelected = selectedOrderIds.has(order.id);
                    const totalUnits = order.lineItems.reduce((s, i) => s + i.quantity, 0);

                    // Check if all items in this order are available in the origin warehouse
                    const hasShortage = order.lineItems.some((li) => {
                      const match = li.locations?.find((l) => normalizeLocId(l.locationId) === normalizeLocId(originLocationId));
                      const avail = match ? match.available : 0;
                      return li.quantity > avail;
                    });

                    return (
                      <div
                        key={order.id}
                        onClick={() => {
                          if (!isAlreadyTransferred) toggleOrderSelection(order);
                        }}
                        style={{
                          padding: "12px 14px",
                          borderRadius: 8,
                          background: isAlreadyTransferred
                            ? "#f8fafc"
                            : isSelected
                            ? (hasShortage ? "#fffbeb" : "#eff6ff")
                            : "#fff",
                          border: isAlreadyTransferred
                            ? "1px solid #e2e8f0"
                            : isSelected
                            ? (hasShortage ? "1px solid #fed7aa" : "1px solid #bfdbfe")
                            : "1px solid #f1f5f9",
                          opacity: isAlreadyTransferred ? 0.65 : 1,
                          cursor: isAlreadyTransferred ? "not-allowed" : "pointer",
                          marginBottom: 8,
                        }}
                      >
                        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 6 }}>
                          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                            <input
                              type="checkbox"
                              checked={isSelected}
                              disabled={isAlreadyTransferred}
                              readOnly
                              style={{ width: 16, height: 16, cursor: isAlreadyTransferred ? "not-allowed" : "pointer" }}
                            />
                            <div>
                              <span style={{ fontSize: 14, fontWeight: 700, color: isAlreadyTransferred ? "#64748b" : "#1e293b" }}>
                                {order.name}
                              </span>
                              {order.customerName && (
                                <span style={{ fontSize: 12, color: "#64748b", marginLeft: 8 }}>
                                  ({order.customerName})
                                </span>
                              )}
                            </div>
                          </div>
                          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                            {isAlreadyTransferred ? (
                              <span
                                style={{
                                  fontSize: 11,
                                  fontWeight: 700,
                                  background: order.transferStatus === "completed" ? "#ecfdf5" : "#e0f2fe",
                                  color: order.transferStatus === "completed" ? "#065f46" : "#0369a1",
                                  border: order.transferStatus === "completed" ? "1px solid #a7f3d0" : "1px solid #bae6fd",
                                  padding: "2px 8px",
                                  borderRadius: 10,
                                }}
                              >
                                {order.transferStatus === "completed"
                                  ? `✓ Transferred (${order.activeTransferNumber})`
                                  : order.transferStatus === "in_transit"
                                  ? `🚚 In Transit (${order.activeTransferNumber})`
                                  : order.transferStatus === "partially_received"
                                  ? `📦 Partial (${order.activeTransferNumber})`
                                  : `📝 In Draft (${order.activeTransferNumber})`}
                              </span>
                            ) : hasShortage ? (
                              <span style={{ fontSize: 11, fontWeight: 700, background: "#ffedd5", color: "#c2410c", padding: "2px 8px", borderRadius: 10 }}>
                                ⚠️ Needs PO in {originLocName}
                              </span>
                            ) : (
                              <span style={{ fontSize: 11, fontWeight: 600, background: "#ecfdf5", color: "#047857", padding: "2px 8px", borderRadius: 10 }}>
                                ✓ In Stock
                              </span>
                            )}
                            <span style={{ fontSize: 12, fontWeight: 600, color: isAlreadyTransferred ? "#64748b" : "#0f172a" }}>
                              {totalUnits} {totalUnits === 1 ? "unit" : "units"}
                            </span>
                            <span style={{ fontSize: 11, color: "#94a3b8" }}>
                              {new Date(order.createdAt).toLocaleDateString()}
                            </span>
                          </div>
                        </div>

                        {/* Detailed child item rows with images and stock status */}
                        <div style={{ marginTop: 10, paddingTop: 8, borderTop: "1px dashed #e2e8f0", display: "flex", flexDirection: "column", gap: 6 }}>
                          {order.lineItems.map((li) => {
                            const match = li.locations?.find((l) => normalizeLocId(l.locationId) === normalizeLocId(originLocationId));
                            const avail = match ? match.available : 0;
                            const itemShort = li.quantity > avail;
                            return (
                              <div
                                key={li.lineItemId}
                                style={{
                                  display: "flex",
                                  alignItems: "center",
                                  justifyContent: "space-between",
                                  padding: "6px 10px",
                                  background: isAlreadyTransferred ? "#f1f5f9" : itemShort ? "#fff1f2" : "#f8fafc",
                                  borderRadius: 6,
                                  border: isAlreadyTransferred ? "1px solid #e2e8f0" : itemShort ? "1px solid #fecdd3" : "1px solid #e2e8f0",
                                }}
                              >
                                <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
                                  <Thumbnail imageUrl={li.imageUrl} size={34} />
                                  <div style={{ minWidth: 0 }}>
                                    <div style={{ fontSize: 13, fontWeight: 600, color: isAlreadyTransferred ? "#64748b" : "#1e293b", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                                      {li.productTitle}
                                    </div>
                                    <div style={{ fontSize: 11, color: isAlreadyTransferred ? "#94a3b8" : "#64748b" }}>
                                      {li.variantTitle && li.variantTitle !== "Default Title" ? <strong>{li.variantTitle} </strong> : null}
                                      {li.sku ? <span>• SKU: {li.sku}</span> : null}
                                    </div>
                                  </div>
                                </div>

                                <div style={{ display: "flex", alignItems: "center", gap: 10, flexShrink: 0, paddingLeft: 8 }}>
                                  <span style={{ fontSize: 12, fontWeight: 700, color: "#1e293b", background: "#fff", border: "1px solid #cbd5e1", padding: "2px 8px", borderRadius: 6 }}>
                                    × {li.quantity}
                                  </span>
                                  {!isAlreadyTransferred && (
                                    itemShort ? (
                                      <span style={{ fontSize: 11, fontWeight: 600, color: "#991b1b", background: "#fee2e2", padding: "2px 8px", borderRadius: 6 }}>
                                        ⚠️ {avail} avail ({li.quantity - avail} short)
                                      </span>
                                    ) : (
                                      <span style={{ fontSize: 11, fontWeight: 600, color: "#047857", background: "#ecfdf5", padding: "2px 8px", borderRadius: 6 }}>
                                        ✓ {avail} in {originLocName}
                                      </span>
                                    )
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              <div style={{ padding: "12px 18px", borderTop: "1px solid #e2e8f0", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <span style={{ fontSize: 12, color: "#64748b" }}>
                  Selected: <strong>{selectedOrderIds.size} orders</strong>
                </span>
                <button
                  type="button"
                  onClick={() => setOrderPickerOpen(false)}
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
                  Done Selecting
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
