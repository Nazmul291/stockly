import { useEffect, useState } from "react";
import { useFetcher, useNavigate } from "react-router";
import { StatusPill } from "../StatusPill";
import { STATUS_STYLE } from "./PurchaseOrderList";
import {
  buildReceiptDrafts,
  isReceiveLocationMissing,
  isLineFullyReceived,
  remainingToReceive,
  totalAccounted,
  getRejectionTotal,
  computeAutoAccepted,
  type RejectionInput,
} from "../../lib/purchase-order-receive";
import { paymentTermsLabel } from "../../lib/supplier-options";
import type { PurchaseOrderStatusValue } from "../../lib/purchase-order-status";
import { canReceive as canReceiveStatus, canSendToSupplier } from "../../lib/purchase-order-status";
import { PurchaseOrderTimeline } from "./PurchaseOrderTimeline";
import { PLATFORM_THEME } from "../../lib/platform-orders";

function formatMoney(n: number, curr = "USD"): string {
  const sym = curr === "EUR" ? "€" : curr === "GBP" ? "£" : curr === "JPY" || curr === "CNY" ? "¥" : curr === "BDT" ? "৳" : curr === "INR" ? "₹" : "$";
  return `${sym}${n.toFixed(2)}`;
}

export type TrackingProviderKey =
  | "17track"
  | "parcelsapp"
  | "ship24"
  | "aftership"
  | "postal_ninja"
  | "cainiao"
  | "yunexpress"
  | "dhl"
  | "fedex"
  | "ups"
  | "usps"
  | "royal_mail"
  | "custom";

export const TRACKING_PROVIDERS: {
  id: TrackingProviderKey;
  name: string;
  badge: string;
  getUrl: (trackingNumber: string, customUrl?: string) => string;
}[] = [
  {
    id: "17track",
    name: "17TRACK (Universal / Global — 2,400+ Carriers)",
    badge: "17TRACK",
    getUrl: (n) => `https://t.17track.net/en#nums=${encodeURIComponent(n)}`,
  },
  {
    id: "parcelsapp",
    name: "ParcelsApp (Global & Postal Specialist)",
    badge: "ParcelsApp",
    getUrl: (n) => `https://parcelsapp.com/en/tracking/${encodeURIComponent(n)}`,
  },
  {
    id: "ship24",
    name: "Ship24 (Universal eCommerce)",
    badge: "Ship24",
    getUrl: (n) => `https://www.ship24.com/tracking?p=${encodeURIComponent(n)}`,
  },
  {
    id: "aftership",
    name: "AfterShip (Global)",
    badge: "AfterShip",
    getUrl: (n) => `https://www.aftership.com/track/${encodeURIComponent(n)}`,
  },
  {
    id: "postal_ninja",
    name: "Postal Ninja (Universal Postal)",
    badge: "Postal Ninja",
    getUrl: (n) => `https://postal.ninja/en/track/${encodeURIComponent(n)}`,
  },
  {
    id: "cainiao",
    name: "Cainiao / AliExpress Logistics",
    badge: "Cainiao / AliExpress",
    getUrl: (n) => `https://global.cainiao.com/newDetail.html?mailNoList=${encodeURIComponent(n)}`,
  },
  {
    id: "yunexpress",
    name: "YunExpress",
    badge: "YunExpress",
    getUrl: (n) => `https://www.yuntrack.com/parcelTracking?pNumbers=${encodeURIComponent(n)}`,
  },
  {
    id: "dhl",
    name: "DHL Express",
    badge: "DHL Express",
    getUrl: (n) => `https://www.dhl.com/global-en/home/tracking/tracking-express.html?submit=1&tracking-id=${encodeURIComponent(n)}`,
  },
  {
    id: "fedex",
    name: "FedEx",
    badge: "FedEx",
    getUrl: (n) => `https://www.fedex.com/fedextrack/?trknbr=${encodeURIComponent(n)}`,
  },
  {
    id: "ups",
    name: "UPS",
    badge: "UPS",
    getUrl: (n) => `https://www.ups.com/track?tracknum=${encodeURIComponent(n)}`,
  },
  {
    id: "usps",
    name: "USPS (United States Postal)",
    badge: "USPS",
    getUrl: (n) => `https://tools.usps.com/go/TrackConfirmAction?tLabels=${encodeURIComponent(n)}`,
  },
  {
    id: "royal_mail",
    name: "Royal Mail (United Kingdom)",
    badge: "Royal Mail",
    getUrl: (n) => `https://www.royalmail.com/track-your-item#/tracking-results/${encodeURIComponent(n)}`,
  },
  {
    id: "custom",
    name: "Custom Carrier URL (Direct Link)",
    badge: "Custom Link",
    getUrl: (n, customUrl) => (customUrl && customUrl.trim() ? customUrl.trim() : `https://t.17track.net/en#nums=${encodeURIComponent(n)}`),
  },
];

function detectProviderFromUrl(url?: string | null): TrackingProviderKey {
  if (!url) return "17track";
  if (url.includes("17track.net")) return "17track";
  if (url.includes("parcelsapp.com")) return "parcelsapp";
  if (url.includes("ship24.com")) return "ship24";
  if (url.includes("aftership.com")) return "aftership";
  if (url.includes("postal.ninja")) return "postal_ninja";
  if (url.includes("cainiao.com")) return "cainiao";
  if (url.includes("yuntrack.com") || url.includes("yunexpress.com")) return "yunexpress";
  if (url.includes("dhl.com")) return "dhl";
  if (url.includes("fedex.com")) return "fedex";
  if (url.includes("ups.com")) return "ups";
  if (url.includes("usps.com")) return "usps";
  if (url.includes("royalmail.com")) return "royal_mail";
  return "custom";
}

export type PurchaseOrderDetailData = {
  id: string;
  poNumber: number;
  status: PurchaseOrderStatusValue;
  orderType?: string;
  currency?: string | null;
  shopCurrency?: string;
  fxRate?: number;
  platformName?: string | null;
  platformUrl?: string | null;
  platformOrderId?: string | null;
  trackingNumber?: string | null;
  trackingUrl?: string | null;
  carrier?: string | null;
  totalCost: number | null;
  referenceNumber: string | null;
  supplierNote: string | null;
  terms: string | null;
  tags: string[];
  sentToSupplierAt: string | null;
  orderedAt: string | null;
  confirmedAt: string | null;
  confirmedByEmail: string | null;
  confirmationExpiresAt: string | null;
  confirmationState: "confirmed" | "awaiting" | "expired" | "not_sent";
  shipTo: {
    locationId: string | null;
    name: string | null;
    contactName: string | null;
    phone: string | null;
    address1: string | null;
    address2: string | null;
    city: string | null;
    province: string | null;
    zip: string | null;
    country: string | null;
  };
  receivedAt: string | null;
  createdAt: string;
  supplier: {
    id: string;
    name: string;
    email: string | null;
    phone: string | null;
    contactName: string | null;
    website: string | null;
    address1: string | null;
    address2: string | null;
    city: string | null;
    province: string | null;
    zip: string | null;
    country: string | null;
    paymentTerms: string | null;
    currency: string | null;
  } | null;
  lineItems: {
    id: string;
    variantId: string;
    productTitle: string | null;
    variantTitle: string | null;
    sku: string | null;
    price?: string | null;
    compareAtPrice?: string | null;
    imageUrl?: string | null;
    quantityOrdered: number;
    quantityReceived: number;
    quantityDamaged?: number;
    quantityDefective?: number;
    quantityWrongItem?: number;
    quantityMissing?: number;
    quantityRejected?: number;
    rejectionNote?: string | null;
    unitCost: number | null;
    // Set when this line already has a fixed destination location — from the
    // product-detail page's per-location Create Purchase Order flow. When
    // set, receiving shows this as plain text instead of the picker below.
    locationId: string | null;
    locationName: string | null;
    // Only used (and only populated) when locationId is null and the PO is
    // ordered/partially_received — a variant stocked at more than one
    // location needs the merchant to pick which one received the shipment
    // (see receivePurchaseOrderItems in purchase-order.server.ts for why this
    // can't be guessed).
    locations: { id: string; name: string; available: number }[];
  }[];
};

type ActionResult = { success: boolean; error?: string; intent?: string; message?: string };

function addressLine(a: {
  address1?: string | null; address2?: string | null; city?: string | null;
  province?: string | null; zip?: string | null; country?: string | null;
}): string {
  return [a.address1, a.address2, a.city, a.province, a.zip, a.country].filter(Boolean).join(", ");
}

// The single question a merchant has about a sent order: did the supplier
// accept it? Rendered as its own strip rather than a line in the timeline,
// because "waiting on someone else" is the state that needs chasing.
function ConfirmationBanner({
  po, busy, onUndo,
}: {
  po: PurchaseOrderDetailData;
  busy: boolean;
  onUndo: () => void;
}) {
  if (po.status === "draft" || po.status === "cancelled") return null;

  const deadline = po.confirmationExpiresAt ? new Date(po.confirmationExpiresAt) : null;
  const fmt = (d: Date) => d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  const daysLeft = deadline ? Math.ceil((deadline.getTime() - Date.now()) / 86_400_000) : null;

  const tone =
    po.confirmationState === "confirmed" ? { bg: "#ecfdf5", border: "#a7f3d0", color: "#065f46", icon: "✅" }
    : po.confirmationState === "expired" ? { bg: "#fef2f2", border: "#fecaca", color: "#991b1b", icon: "⏳" }
    : po.confirmationState === "awaiting" ? { bg: "#fffbeb", border: "#fde68a", color: "#92400e", icon: "⌛" }
    : { bg: "#f8fafc", border: "#e5e7eb", color: "#475569", icon: "✉️" };

  const message =
    po.confirmationState === "confirmed"
      ? <>Supplier confirmed{po.confirmedAt ? ` on ${fmt(new Date(po.confirmedAt))}` : ""}
          {po.confirmedByEmail ? <> by <strong>{po.confirmedByEmail}</strong></> : " (recorded manually)"}.</>
      : po.confirmationState === "expired"
      ? <>Not confirmed in time — the window closed{deadline ? ` on ${fmt(deadline)}` : ""}. Resend to give the supplier a new window.</>
      : po.confirmationState === "awaiting"
      ? <>Awaiting supplier confirmation{deadline ? <> — expires {fmt(deadline)}{daysLeft != null && daysLeft >= 0 ? ` (${daysLeft} day${daysLeft === 1 ? "" : "s"} left)` : ""}</> : ""}.</>
      : <>Not sent to the supplier yet, so there is nothing to confirm.</>;

  return (
    <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 4, padding: "10px 14px", background: tone.bg, border: `1px solid ${tone.border}`, borderRadius: 10, fontSize: 13, color: tone.color }}>
      <span aria-hidden>{tone.icon}</span>
      <span style={{ flex: 1, minWidth: 200 }}>{message}</span>
      {po.confirmationState === "confirmed" && (
        <button
          type="button" disabled={busy} onClick={onUndo}
          title="Undo this confirmation — use if it was recorded by mistake."
          style={{ background: "none", border: "none", color: tone.color, textDecoration: "underline", fontSize: 12.5, cursor: busy ? "not-allowed" : "pointer", padding: 0 }}
        >
          Undo
        </button>
      )}
    </div>
  );
}

function PartyCard({ title, icon, children }: { title: string; icon: string; children: React.ReactNode }) {
  return (
    <div style={{ background: "#fff", borderRadius: 10, border: "1px solid #e5e7eb", overflow: "hidden" }}>
      <div style={{ padding: "9px 14px", borderBottom: "1px solid #f1f5f9", fontSize: 11, fontWeight: 700, color: "#64748b", letterSpacing: "0.08em", textTransform: "uppercase" }}>
        {icon} {title}
      </div>
      <div style={{ padding: "13px 14px", fontSize: 13, color: "#475569", lineHeight: 1.65 }}>{children}</div>
    </div>
  );
}

// Labelled so a bare name can't be mistaken for the company's own.
function ContactLine({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div style={{ marginTop: 2 }}>
      <em style={{ color: "#64748b" }}>{label}:</em> {children}
    </div>
  );
}

export type PurchaseOrderBuyer = {
  name: string;
  email?: string | null;
  address1?: string | null; address2?: string | null; city?: string | null;
  province?: string | null; zip?: string | null; country?: string | null; phone?: string | null;
};

export function PurchaseOrderDetail({ po, buyer }: { po: PurchaseOrderDetailData; buyer?: PurchaseOrderBuyer }) {
  const editFetcher = useFetcher<ActionResult>();
  const actionFetcher = useFetcher<ActionResult>();
  const navigate = useNavigate();

  const isPlatform = po.orderType === "platform";
  const isDraft = po.status === "draft";
  const canReceive = canReceiveStatus(po.status);
  // Draft sending now goes through "Order Now" below (save + order + email
  // in one step, matching ManagePurchaseOrderModal on the product page) —
  // this is only for resending once a PO is already past draft.
  // Not every supplier is reachable by email. Plenty are ordered from through
  // a portal or catalogue page, and for those the old UI offered a "Send to
  // Supplier" button that could only ever fail with "Supplier has no email on
  // file" — a dead end with no way forward.
  const supplierEmail = po.supplier?.email?.trim() || null;
  const supplierWebsite = po.supplier?.website?.trim() || null;
  const sendable = !isPlatform && canSendToSupplier(po.status) && po.status !== "draft";
  const canSend = sendable && !!supplierEmail;
  const canOrderOnSite = sendable && !supplierEmail && !!supplierWebsite;
  const noSupplierChannel = sendable && !supplierEmail && !supplierWebsite;
  const canConfirm = !isPlatform && po.status === "ordered" && po.confirmationState !== "confirmed";

  // Older purchase orders predate the ship-to columns, but their line items
  // still record the location the stock was ordered for — which is where it
  // gets received. Falling back to that is far more useful than "not set".
  const lineLocations = [...new Set(po.lineItems.map((li) => li.locationName).filter(Boolean))] as string[];
  const shipToName = po.shipTo.name || lineLocations.join(", ") || null;
  const shipToAddress = addressLine(po.shipTo);
  const canCancel = po.status !== "received" && po.status !== "cancelled";

  const [lineEdits, setLineEdits] = useState<Record<string, { quantityOrdered: string; unitCost: string }>>(
    () => Object.fromEntries(po.lineItems.map((li) => [li.id, { quantityOrdered: String(li.quantityOrdered), unitCost: li.unitCost != null ? String(li.unitCost) : "" }])),
  );
  const [arrivalEdits, setArrivalEdits] = useState<Record<string, string>>(
    () => Object.fromEntries(po.lineItems.map((li) => [li.id, String(remainingToReceive(li))])),
  );
  const [receiveEdits, setReceiveEdits] = useState<Record<string, string>>(
    () => Object.fromEntries(po.lineItems.map((li) => [li.id, String(remainingToReceive(li))])),
  );
  const [rejectionEdits, setRejectionEdits] = useState<Record<string, RejectionInput>>({});
  const [openDiscrepancyFor, setOpenDiscrepancyFor] = useState<Record<string, boolean>>({});
  const [copiedClaim, setCopiedClaim] = useState(false);

  function handleArrivalChange(lineId: string, val: string, max: number) {
    setArrivalEdits((prev) => ({ ...prev, [lineId]: val }));
    const arrival = val.trim() === "" ? 0 : Math.max(0, parseInt(val, 10) || 0);
    const rej = rejectionEdits[lineId];
    const autoAccept = computeAutoAccepted(arrival, rej);
    setReceiveEdits((prev) => ({ ...prev, [lineId]: String(autoAccept) }));
  }

  function handleRejectionChange(
    lineId: string,
    field: "damaged" | "defective" | "wrongItem" | "missing" | "note",
    val: string,
    max: number,
  ) {
    setRejectionEdits((prev) => {
      const current = prev[lineId] || {};
      const updated = { ...current, [field]: val };

      if (field !== "note") {
        const arrivalVal = arrivalEdits[lineId];
        const arrival = arrivalVal !== undefined && arrivalVal.trim() !== ""
          ? Math.max(0, parseInt(arrivalVal, 10) || 0)
          : max;
        const autoAccept = computeAutoAccepted(arrival, updated);
        setReceiveEdits((rPrev) => ({
          ...rPrev,
          [lineId]: String(autoAccept),
        }));
      }

      return { ...prev, [lineId]: updated };
    });
  }

  // Pre-selects the sole location when there's only one — the select only
  // renders (and only needs a merchant choice) when a variant has more than one.
  const [receiveLocationEdits, setReceiveLocationEdits] = useState<Record<string, string>>(
    () => Object.fromEntries(po.lineItems.map((li) => [li.id, li.locations.length === 1 ? li.locations[0].id : ""])),
  );
  const [referenceNumber, setReferenceNumber] = useState(po.referenceNumber ?? "");
  const [supplierNote, setSupplierNote] = useState(po.supplierNote ?? "");
  const [terms, setTerms] = useState(po.terms ?? "");
  const [tagsInput, setTagsInput] = useState(po.tags.join(", "));

  const [isEditingTracking, setIsEditingTracking] = useState(false);
  const [trackingNum, setTrackingNum] = useState(po.trackingNumber ?? "");
  const [carrier, setCarrier] = useState(po.carrier ?? "");
  const [trackingUrl, setTrackingUrl] = useState(po.trackingUrl ?? "");
  const [provider, setProvider] = useState<TrackingProviderKey>(() => detectProviderFromUrl(po.trackingUrl));

  useEffect(() => {
    setTrackingNum(po.trackingNumber ?? "");
    setCarrier(po.carrier ?? "");
    setTrackingUrl(po.trackingUrl ?? "");
    setProvider(detectProviderFromUrl(po.trackingUrl));
  }, [po.trackingNumber, po.carrier, po.trackingUrl]);

  useEffect(() => {
    if (actionFetcher.state === "idle" && actionFetcher.data?.success) {
      navigate(".", { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [actionFetcher.state, actionFetcher.data]);

  const s = STATUS_STYLE[po.status];
  const busy = editFetcher.state !== "idle" || actionFetcher.state !== "idle";
  const missingCostCount = po.lineItems.filter((li) => li.unitCost == null).length;
  const hasValidLine = Object.values(lineEdits).some((e) => (parseInt(e.quantityOrdered) || 0) > 0);
  const lastActionIntent = actionFetcher.data?.intent;

  function currentLineItems() {
    return po.lineItems.map((li) => ({
      id: li.id,
      quantityOrdered: Math.max(0, parseInt(lineEdits[li.id]?.quantityOrdered ?? "0") || 0),
      unitCost: lineEdits[li.id]?.unitCost.trim() ? parseFloat(lineEdits[li.id].unitCost) : null,
    }));
  }
  function currentTags() {
    return tagsInput.split(",").map((t) => t.trim()).filter(Boolean);
  }
  function orderNow() {
    actionFetcher.submit(
      {
        intent: "order_now",
        lineItems: JSON.stringify(currentLineItems()),
        referenceNumber,
        supplierNote,
        terms,
        tags: JSON.stringify(currentTags()),
      },
      { method: "post" },
    );
  }
  function markPlatformOrdered() {
    actionFetcher.submit(
      {
        intent: "mark_ordered",
        lineItems: JSON.stringify(currentLineItems()),
        referenceNumber,
        supplierNote,
        tags: JSON.stringify(currentTags()),
      },
      { method: "post" },
    );
  }
  // Blocks submission client-side when a multi-location variant has a
  // pending receive quantity but no location chosen yet — the server
  // enforces this too (receivePurchaseOrderItems), this just avoids a
  // round trip for the common case of forgetting to pick one.
  const receiveLocationMissing = isReceiveLocationMissing(po.lineItems, receiveEdits, receiveLocationEdits);
  const isForeignCurrency = !!(po.currency && po.shopCurrency && po.currency.toUpperCase() !== po.shopCurrency.toUpperCase());

  return (
    <div style={{ background: "#fff", border: "1px solid #e5e7eb", borderRadius: 10, padding: 18 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 16, flexWrap: "wrap" }}>
        <StatusPill label={s.label} bg={s.bg} color={s.color} size="md" />
        {isPlatform && (
          <span
            style={{
              fontSize: 12,
              fontWeight: 600,
              padding: "3px 10px",
              borderRadius: 14,
              background: PLATFORM_THEME[po.platformName ?? ""]?.bg ?? "#f3f4f6",
              color: PLATFORM_THEME[po.platformName ?? ""]?.color ?? "#4b5563",
              border: `1px solid ${PLATFORM_THEME[po.platformName ?? ""]?.border ?? "#e5e7eb"}`,
            }}
          >
            🌐 {po.platformName ?? "Platform Order"}
          </span>
        )}
        {po.currency && (
          <span
            style={{
              fontSize: 12,
              fontWeight: 600,
              padding: "3px 10px",
              borderRadius: 14,
              background: "#ecfdf5",
              color: "#059669",
              border: "1px solid #a7f3d0",
            }}
          >
            {po.currency}
          </span>
        )}
        {!isPlatform && po.sentToSupplierAt && (
          <span style={{ fontSize: 13, color: "#6b7280" }}>Sent to supplier {new Date(po.sentToSupplierAt).toLocaleDateString()}</span>
        )}
        {!isPlatform && po.orderedAt && !po.sentToSupplierAt && (
          <span style={{ fontSize: 13, color: "#6b7280" }}>Ordered {new Date(po.orderedAt).toLocaleDateString()}</span>
        )}
        {isPlatform && po.orderedAt && (
          <span style={{ fontSize: 13, color: "#6b7280" }}>Ordered on {po.platformName ?? "Platform"} {new Date(po.orderedAt).toLocaleDateString()}</span>
        )}
        {po.receivedAt && <span style={{ fontSize: 13, color: "#6b7280" }}>Received {new Date(po.receivedAt).toLocaleDateString()}</span>}
      </div>

      {isForeignCurrency && (
        <div style={{ padding: "8px 12px", background: "#f0fdf4", border: "1px solid #bbf7d0", borderRadius: 8, marginBottom: 12, display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 6, fontSize: 12 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 6, color: "#166534" }}>
            <span style={{ fontSize: 14 }}>💱</span>
            <span><strong>Currency Conversion Active:</strong> Order in <strong>{po.currency}</strong> · Store base in <strong>{po.shopCurrency}</strong></span>
          </div>
          <div style={{ color: "#15803d", fontWeight: 700, background: "#dcfce7", padding: "2px 8px", borderRadius: 12, border: "1px solid #86efac" }}>
            1 {po.currency} ⇄ {(po.fxRate || 1) >= 1 ? (po.fxRate || 1).toFixed(2) : (po.fxRate || 1).toFixed(4)} {po.shopCurrency}
          </div>
        </div>
      )}

      {!isPlatform && (
        <ConfirmationBanner po={po} busy={busy} onUndo={() => actionFetcher.submit({ intent: "unconfirm" }, { method: "post" })} />
      )}

      <div style={{ margin: "14px 0 18px", padding: "12px 14px", background: "#fff", border: "1px solid #e5e7eb", borderRadius: 10 }}>
        <PurchaseOrderTimeline
          status={po.status}
          isPlatform={isPlatform}
          orderType={po.orderType}
          createdAt={po.createdAt}
          orderedAt={po.orderedAt}
          sentToSupplierAt={po.sentToSupplierAt}
          confirmedAt={po.confirmedAt}
          receivedAt={po.receivedAt}
        />
      </div>

      {(editFetcher.data && !editFetcher.data.success) || (actionFetcher.data && !actionFetcher.data.success) ? (
        <div style={{ background: "#fee2e2", border: "1px solid #fca5a5", borderRadius: 6, padding: "10px 14px", marginBottom: 16, color: "#991b1b", fontSize: 13 }}>
          {editFetcher.data?.error || actionFetcher.data?.error}
        </div>
      ) : null}

      {/* Supplier / Platform party card */}
      <div style={{ marginBottom: 12 }}>
        {isPlatform ? (
          <PartyCard title={`Sourcing Platform (${po.platformName ?? "Marketplace"})`} icon="🌐">
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 12 }}>
              <div>
                <strong style={{ color: "#0f172a", fontSize: 14 }}>{po.platformName ?? "Platform Order"}</strong>
                {po.platformOrderId && (
                  <div style={{ marginTop: 4, fontSize: 13, color: "#374151" }}>
                    Platform Order ID: <strong>{po.platformOrderId}</strong>
                  </div>
                )}
              </div>
              <div>
                {po.platformUrl && (
                  <ContactLine label="Product Link">
                    <a
                      href={po.platformUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{ color: "#2563eb", fontWeight: 600, textDecoration: "none", wordBreak: "break-all" }}
                    >
                      Open on {po.platformName ?? "Platform"} ↗
                    </a>
                  </ContactLine>
                )}
                {po.terms && <ContactLine label="Terms">{po.terms}</ContactLine>}
              </div>
            </div>
          </PartyCard>
        ) : po.supplier ? (
          <PartyCard title="Supplier" icon="🏢">
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 12 }}>
              <div>
                <strong style={{ color: "#0f172a", fontSize: 14 }}>{po.supplier.name}</strong>
                {addressLine(po.supplier) && <div style={{ marginTop: 4 }}>{addressLine(po.supplier)}</div>}
              </div>
              <div>
                {po.supplier.contactName && <ContactLine label="Contact">{po.supplier.contactName}</ContactLine>}
                <ContactLine label="Email">
                  {po.supplier.email
                    ? <a href={`mailto:${po.supplier.email}`}>{po.supplier.email}</a>
                    : <span style={{ color: "#9ca3af" }}>none on file</span>}
                </ContactLine>
                {po.supplier.phone && <ContactLine label="Phone">{po.supplier.phone}</ContactLine>}
                {po.supplier.website && (
                  <ContactLine label="Website">
                    <a href={po.supplier.website} target="_blank" rel="noreferrer">{po.supplier.website}</a>
                  </ContactLine>
                )}
                {(po.supplier.paymentTerms || po.supplier.currency) && (
                  <ContactLine label="Terms">
                    {po.supplier.paymentTerms && paymentTermsLabel(po.supplier.paymentTerms)}
                    {po.supplier.paymentTerms && po.supplier.currency ? " · " : ""}
                    {po.supplier.currency}
                  </ContactLine>
                )}
              </div>
            </div>
          </PartyCard>
        ) : null}
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 12, marginBottom: 16 }}>
        <PartyCard title="From (Buyer)" icon="👤">
          <strong style={{ color: "#0f172a", fontSize: 14 }}>{buyer?.name ?? "This store"}</strong>
          {buyer && addressLine(buyer) && <div style={{ marginTop: 4 }}>{addressLine(buyer)}</div>}
          {buyer?.email && (
            <ContactLine label="Email"><a href={`mailto:${buyer.email}`}>{buyer.email}</a></ContactLine>
          )}
          {buyer?.phone && <ContactLine label="Phone">{buyer.phone}</ContactLine>}
        </PartyCard>

        <PartyCard title="Ship To" icon="📍">
          {shipToName ? (
            <>
              <strong style={{ color: "#0f172a", fontSize: 14 }}>{shipToName}</strong>
              {shipToAddress && <div style={{ marginTop: 4 }}>{shipToAddress}</div>}
              {po.shipTo.contactName && <ContactLine label="Contact">{po.shipTo.contactName}</ContactLine>}
              {po.shipTo.phone && <ContactLine label="Phone">{po.shipTo.phone}</ContactLine>}
              {!shipToAddress && (
                <div style={{ marginTop: 4, fontSize: 12, color: "#9ca3af" }}>
                  Destination taken from this order&rsquo;s line items — no address recorded.
                </div>
              )}
            </>
          ) : (
            <span style={{ color: "#9ca3af" }}>No delivery destination recorded on this purchase order.</span>
          )}
        </PartyCard>
      </div>

      {/* Shipment Tracking Section */}
      <div style={{ marginBottom: 16, padding: "12px 16px", background: "#f8fafc", borderRadius: 8, border: "1px solid #e2e8f0" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: isEditingTracking || po.trackingNumber ? 10 : 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span style={{ fontSize: 16 }}>📦</span>
            <span style={{ fontSize: 13, fontWeight: 700, color: "#1e293b" }}>Shipment Tracking</span>
            {po.trackingNumber && (
              <span style={{ fontSize: 11, fontWeight: 600, color: "#059669", background: "#ecfdf5", border: "1px solid #a7f3d0", padding: "1px 8px", borderRadius: 12 }}>
                {po.status === "received" ? "Delivered / Received" : "Active"}
              </span>
            )}
          </div>
          {po.status === "received" || po.status === "cancelled" ? (
            <span style={{ fontSize: 11, fontWeight: 600, color: "#64748b", background: "#f1f5f9", border: "1px solid #e2e8f0", padding: "2px 8px", borderRadius: 12 }}>
              👁️ View Tracking (Order Completed)
            </span>
          ) : !isEditingTracking ? (
            <button
              type="button"
              onClick={() => setIsEditingTracking(true)}
              style={{ background: "#fff", border: "1px solid #cbd5e1", borderRadius: 6, padding: "3px 10px", fontSize: 12, fontWeight: 600, color: "#475569", cursor: "pointer" }}
            >
              {po.trackingNumber ? "Edit Tracking" : "+ Add Tracking Number"}
            </button>
          ) : null}
        </div>

        {isEditingTracking && !(po.status === "received" || po.status === "cancelled") ? (
          <div style={{ background: "#fff", border: "1px solid #e2e8f0", borderRadius: 8, padding: 12, marginTop: 8 }}>
            <div style={{ marginBottom: 10 }}>
              <label style={{ display: "block", fontSize: 11, fontWeight: 600, color: "#64748b", marginBottom: 4 }}>
                Tracking Service / Universal Tracker
              </label>
              <select
                value={provider}
                onChange={(e) => {
                  const p = e.target.value as TrackingProviderKey;
                  setProvider(p);
                  if (p !== "custom") {
                    setTrackingUrl("");
                  }
                }}
                style={{ width: "100%", border: "1px solid #cbd5e1", borderRadius: 6, padding: "6px 10px", fontSize: 13, boxSizing: "border-box", background: "#fff" }}
              >
                {TRACKING_PROVIDERS.map((tp) => (
                  <option key={tp.id} value={tp.id}>
                    {tp.name}
                  </option>
                ))}
              </select>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 10, marginBottom: 10 }}>
              <div>
                <label style={{ display: "block", fontSize: 11, fontWeight: 600, color: "#64748b", marginBottom: 3 }}>
                  Tracking Number *
                </label>
                <input
                  type="text"
                  placeholder="e.g. LP005123456789, 1Z999999..."
                  value={trackingNum}
                  onChange={(e) => setTrackingNum(e.target.value)}
                  style={{ width: "100%", border: "1px solid #cbd5e1", borderRadius: 6, padding: "6px 10px", fontSize: 13, boxSizing: "border-box" }}
                />
              </div>
              <div>
                <label style={{ display: "block", fontSize: 11, fontWeight: 600, color: "#64748b", marginBottom: 3 }}>
                  Carrier / Courier Name
                </label>
                <input
                  type="text"
                  placeholder="e.g. AliExpress Standard, DHL, FedEx, YunExpress"
                  value={carrier}
                  onChange={(e) => setCarrier(e.target.value)}
                  style={{ width: "100%", border: "1px solid #cbd5e1", borderRadius: 6, padding: "6px 10px", fontSize: 13, boxSizing: "border-box" }}
                />
              </div>
            </div>

            {/* Quick Carrier Selection Chips */}
            <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", marginBottom: 10 }}>
              <span style={{ fontSize: 11, color: "#94a3b8" }}>Quick pick:</span>
              {[
                { name: "AliExpress", prov: "cainiao" as TrackingProviderKey },
                { name: "DHL", prov: "dhl" as TrackingProviderKey },
                { name: "FedEx", prov: "fedex" as TrackingProviderKey },
                { name: "UPS", prov: "ups" as TrackingProviderKey },
                { name: "USPS", prov: "usps" as TrackingProviderKey },
                { name: "YunExpress", prov: "yunexpress" as TrackingProviderKey },
                { name: "4PX", prov: "17track" as TrackingProviderKey },
                { name: "Yanwen", prov: "17track" as TrackingProviderKey },
                { name: "Royal Mail", prov: "royal_mail" as TrackingProviderKey },
                { name: "17TRACK", prov: "17track" as TrackingProviderKey },
                { name: "ParcelsApp", prov: "parcelsapp" as TrackingProviderKey },
              ].map((c) => (
                <button
                  key={c.name}
                  type="button"
                  onClick={() => {
                    setCarrier(c.name);
                    setProvider(c.prov);
                  }}
                  style={{
                    background: carrier.toLowerCase().includes(c.name.toLowerCase()) ? "#dbeafe" : "#f1f5f9",
                    color: carrier.toLowerCase().includes(c.name.toLowerCase()) ? "#1e40af" : "#475569",
                    border: `1px solid ${carrier.toLowerCase().includes(c.name.toLowerCase()) ? "#bfdbfe" : "#e2e8f0"}`,
                    borderRadius: 12,
                    padding: "2px 8px",
                    fontSize: 11,
                    cursor: "pointer",
                    fontWeight: 500,
                  }}
                >
                  {c.name}
                </button>
              ))}
            </div>

            {provider === "custom" && (
              <div style={{ marginBottom: 12 }}>
                <label style={{ display: "block", fontSize: 11, fontWeight: 600, color: "#64748b", marginBottom: 3 }}>
                  Custom Tracking Link *
                </label>
                <input
                  type="url"
                  placeholder="https://..."
                  value={trackingUrl}
                  onChange={(e) => setTrackingUrl(e.target.value)}
                  style={{ width: "100%", border: "1px solid #cbd5e1", borderRadius: 6, padding: "6px 10px", fontSize: 13, boxSizing: "border-box" }}
                />
              </div>
            )}

            {trackingNum.trim() && (
              <div style={{ fontSize: 11, color: "#0284c7", background: "#f0f9ff", border: "1px solid #bae6fd", borderRadius: 6, padding: "5px 10px", marginBottom: 10, wordBreak: "break-all" }}>
                <strong>Live Link:</strong>{" "}
                {TRACKING_PROVIDERS.find((p) => p.id === provider)?.getUrl(trackingNum.trim(), trackingUrl) || "—"}
              </div>
            )}

            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
              <button
                type="button"
                onClick={() => {
                  setTrackingNum(po.trackingNumber || "");
                  setCarrier(po.carrier || "");
                  setTrackingUrl(po.trackingUrl || "");
                  setProvider(detectProviderFromUrl(po.trackingUrl));
                  setIsEditingTracking(false);
                }}
                style={{ background: "#f1f5f9", border: "1px solid #cbd5e1", borderRadius: 6, padding: "5px 12px", fontSize: 12, fontWeight: 600, color: "#475569", cursor: "pointer" }}
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  const resolvedUrl =
                    provider === "custom"
                      ? trackingUrl.trim()
                      : TRACKING_PROVIDERS.find((p) => p.id === provider)?.getUrl(trackingNum.trim()) || "";
                  actionFetcher.submit(
                    {
                      intent: "update_tracking",
                      trackingNumber: trackingNum.trim(),
                      carrier: carrier.trim(),
                      trackingUrl: resolvedUrl,
                    },
                    { method: "post" }
                  );
                  setIsEditingTracking(false);
                }}
                style={{ background: "#059669", border: "none", borderRadius: 6, padding: "5px 14px", fontSize: 12, fontWeight: 600, color: "#fff", cursor: "pointer" }}
              >
                Save Tracking
              </button>
            </div>
          </div>
        ) : po.trackingNumber ? (
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 10, background: "#fff", border: "1px solid #e2e8f0", borderRadius: 8, padding: "10px 14px" }}>
            <div>
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <span style={{ fontSize: 14, fontWeight: 700, color: "#0f172a", fontFamily: "monospace", letterSpacing: "0.5px" }}>
                  {po.trackingNumber}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    if (po.trackingNumber) {
                      navigator.clipboard.writeText(po.trackingNumber);
                      alert("Tracking number copied to clipboard!");
                    }
                  }}
                  title="Copy tracking number"
                  style={{ background: "#f1f5f9", border: "1px solid #cbd5e1", borderRadius: 4, padding: "2px 6px", fontSize: 11, cursor: "pointer", color: "#475569" }}
                >
                  📋 Copy
                </button>
                <span style={{ fontSize: 11, fontWeight: 600, color: "#4338ca", background: "#eef2ff", border: "1px solid #c7d2fe", padding: "1px 8px", borderRadius: 10 }}>
                  {TRACKING_PROVIDERS.find((p) => p.id === detectProviderFromUrl(po.trackingUrl))?.badge || "Tracker"}
                </span>
              </div>
              {po.carrier && (
                <div style={{ fontSize: 12, color: "#64748b", marginTop: 3 }}>
                  Carrier: <strong>{po.carrier}</strong>
                </div>
              )}
            </div>
            <div>
              <a
                href={
                  po.trackingUrl && po.trackingUrl.trim()
                    ? po.trackingUrl.trim()
                    : `https://t.17track.net/en#nums=${encodeURIComponent(po.trackingNumber.trim())}`
                }
                target="_blank"
                rel="noopener noreferrer"
                style={{ display: "inline-flex", alignItems: "center", gap: 4, background: "#0284c7", color: "#fff", textDecoration: "none", padding: "6px 12px", borderRadius: 6, fontSize: 12, fontWeight: 600 }}
              >
                Track on {TRACKING_PROVIDERS.find((p) => p.id === detectProviderFromUrl(po.trackingUrl))?.badge || "Carrier"} ↗
              </a>
            </div>
          </div>
        ) : (
          <div style={{ fontSize: 12, color: "#94a3b8" }}>
            No tracking number added yet. Click &ldquo;+ Add Tracking Number&rdquo; once your supplier or platform confirms dispatch.
          </div>
        )}
      </div>

      <div style={{ marginBottom: 16, padding: "12px 16px", background: "#f9fafb", borderRadius: 8, border: "1px solid #e5e7eb" }}>
        <p style={{ margin: "0 0 10px", fontSize: 13, fontWeight: 600, color: "#111827" }}>Purchase order details</p>
        {isDraft ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <div>
              <label style={{ display: "block", fontSize: 12, color: "#6b7280", marginBottom: 4 }}>Reference number</label>
              <input
                type="text" maxLength={255} value={referenceNumber} onChange={(e) => setReferenceNumber(e.target.value)}
                style={{ width: "100%", border: "1px solid #d1d5db", borderRadius: 6, padding: "6px 10px", fontSize: 13, boxSizing: "border-box" }}
              />
            </div>
            <div>
              <label style={{ display: "block", fontSize: 12, color: "#6b7280", marginBottom: 4 }}>Note to supplier</label>
              <textarea
                rows={2} maxLength={5000} value={supplierNote} onChange={(e) => setSupplierNote(e.target.value)}
                style={{ width: "100%", border: "1px solid #d1d5db", borderRadius: 6, padding: "6px 10px", fontSize: 13, boxSizing: "border-box", resize: "vertical" }}
              />
            </div>
            <div style={{ display: "flex", gap: 10 }}>
              <div style={{ flex: 1 }}>
                <label style={{ display: "block", fontSize: 12, color: "#6b7280", marginBottom: 4 }}>Terms</label>
                <input
                  type="text" value={terms} onChange={(e) => setTerms(e.target.value)}
                  style={{ width: "100%", border: "1px solid #d1d5db", borderRadius: 6, padding: "6px 10px", fontSize: 13, boxSizing: "border-box" }}
                />
              </div>
              <div style={{ flex: 1 }}>
                <label style={{ display: "block", fontSize: 12, color: "#6b7280", marginBottom: 4 }}>Tags</label>
                <input
                  type="text" placeholder="Comma separated" value={tagsInput} onChange={(e) => setTagsInput(e.target.value)}
                  style={{ width: "100%", border: "1px solid #d1d5db", borderRadius: 6, padding: "6px 10px", fontSize: 13, boxSizing: "border-box" }}
                />
              </div>
            </div>
          </div>
        ) : (
          <>
            {po.referenceNumber && <p style={{ margin: "0 0 4px", fontSize: 13, color: "#374151" }}><strong>Reference:</strong> {po.referenceNumber}</p>}
            {po.supplierNote && <p style={{ margin: "0 0 4px", fontSize: 13, color: "#374151" }}><strong>Note to supplier:</strong> {po.supplierNote}</p>}
            {po.terms && <p style={{ margin: "0 0 4px", fontSize: 13, color: "#374151" }}><strong>Terms:</strong> {po.terms}</p>}
            {po.tags.length > 0 && <p style={{ margin: 0, fontSize: 13, color: "#374151" }}><strong>Tags:</strong> {po.tags.join(", ")}</p>}
            {!po.referenceNumber && !po.supplierNote && !po.terms && po.tags.length === 0 && (
              <p style={{ margin: 0, fontSize: 13, color: "#9ca3af" }}>No additional details.</p>
            )}
          </>
        )}
      </div>

      <div style={{ overflowX: "auto", marginBottom: 16 }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
          <thead>
            <tr style={{ borderBottom: "2px solid #e5e7eb" }}>
              <th style={{ textAlign: "left", padding: "8px 12px", fontWeight: 600, color: "#374151" }}>Product</th>
              <th style={{ textAlign: "left", padding: "8px 12px", fontWeight: 600, color: "#374151" }}>SKU</th>
              <th style={{ textAlign: "right", padding: "8px 12px", fontWeight: 600, color: "#374151" }}>
                Price ({po.shopCurrency ?? "USD"})
                {isForeignCurrency && (
                  <span style={{ display: "block", fontSize: 10, color: "#4f46e5", fontWeight: 600 }}>
                    (⇄ {po.currency})
                  </span>
                )}
              </th>
              <th style={{ textAlign: "right", padding: "8px 12px", fontWeight: 600, color: "#374151" }}>
                Unit Cost ({po.currency ?? "USD"})
                {isForeignCurrency && (
                  <span style={{ display: "block", fontSize: 10, color: "#059669", fontWeight: 600 }}>
                    (⇄ {po.shopCurrency})
                  </span>
                )}
              </th>
              <th style={{ textAlign: "center", padding: "8px 12px", fontWeight: 600, color: "#374151" }}>Qty Ordered</th>
              <th style={{ textAlign: "center", padding: "8px 12px", fontWeight: 600, color: "#374151" }}>Received</th>
              {canReceive && (
                <th style={{ textAlign: "left", padding: "8px 12px", fontWeight: 600, color: "#374151" }}>Receive Now</th>
              )}
            </tr>
          </thead>
          <tbody>
            {po.lineItems.map((li) => (
              <tr key={li.id} style={{ borderBottom: "1px solid #f3f4f6" }}>
                <td style={{ padding: "8px 12px" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                    {li.imageUrl ? (
                      <img
                        src={li.imageUrl}
                        alt={li.productTitle ?? ""}
                        style={{ width: 36, height: 36, borderRadius: 6, objectFit: "cover", flexShrink: 0, border: "1px solid #e5e7eb", background: "#f9fafb" }}
                      />
                    ) : (
                      <div
                        style={{
                          width: 36,
                          height: 36,
                          borderRadius: 6,
                          background: "#f1f5f9",
                          border: "1px solid #e2e8f0",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          fontSize: 16,
                          flexShrink: 0,
                        }}
                      >
                        📦
                      </div>
                    )}
                    <div>
                      <span style={{ fontWeight: 600, color: "#111827", fontSize: 13 }}>
                        {li.productTitle ?? "—"}{li.variantTitle && li.variantTitle !== "Default Title" ? ` — ${li.variantTitle}` : ""}
                      </span>
                      {li.locationName && <span style={{ display: "block", fontSize: 11, color: "#9ca3af" }}>{li.locationName}</span>}
                    </div>
                  </div>
                </td>
                <td style={{ padding: "8px 12px", color: "#6b7280" }}>{li.sku ?? "—"}</td>
                <td style={{ padding: "8px 12px", textAlign: "right" }}>
                  {li.price != null && !isNaN(parseFloat(li.price)) ? (
                    <>
                      <div style={{ fontSize: 13, color: "#111827", fontWeight: 500 }}>
                        {formatMoney(parseFloat(li.price), po.shopCurrency ?? "USD")}
                      </div>
                      {isForeignCurrency && (
                        <div style={{ fontSize: 11, color: "#4f46e5", fontWeight: 600, marginTop: 2, display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 3 }}>
                          <span>⇄</span>
                          <span>{formatMoney(parseFloat(li.price) / (po.fxRate || 1), po.currency ?? "USD")}</span>
                        </div>
                      )}
                      {li.compareAtPrice != null && !isNaN(parseFloat(li.compareAtPrice)) && (
                        <div style={{ fontSize: 11, color: "#9ca3af", textDecoration: "line-through", marginTop: 1 }}>
                          {formatMoney(parseFloat(li.compareAtPrice), po.shopCurrency ?? "USD")}
                        </div>
                      )}
                    </>
                  ) : (
                    <span style={{ color: "#9ca3af" }}>—</span>
                  )}
                </td>
                <td style={{ padding: "8px 12px", textAlign: "right" }}>
                  {isDraft ? (
                    <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 2 }}>
                      <input
                        type="number" min={0} step={0.01}
                        placeholder={`0.00 ${po.currency ?? "USD"}`}
                        value={lineEdits[li.id]?.unitCost ?? ""}
                        onChange={(e) => setLineEdits((prev) => ({ ...prev, [li.id]: { ...prev[li.id], unitCost: e.target.value } }))}
                        style={{ width: 85, border: "1px solid #d1d5db", borderRadius: 6, padding: "3px 8px", fontSize: 13, textAlign: "right" }}
                      />
                      {isForeignCurrency && lineEdits[li.id]?.unitCost && !isNaN(parseFloat(lineEdits[li.id].unitCost)) && (
                        <div style={{ fontSize: 11, color: "#059669", fontWeight: 600, display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 3 }}>
                          <span>⇄</span>
                          <span>{formatMoney(Math.ceil(parseFloat(lineEdits[li.id].unitCost) * (po.fxRate || 1) * 100) / 100, po.shopCurrency ?? "USD")}</span>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div>
                      <div style={{ fontSize: 13, color: "#111827", fontWeight: 500 }}>
                        {li.unitCost != null ? formatMoney(li.unitCost, po.currency ?? "USD") : "—"}
                      </div>
                      {isForeignCurrency && li.unitCost != null && (
                        <div style={{ fontSize: 11, color: "#059669", fontWeight: 600, marginTop: 2, display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 3 }}>
                          <span>⇄</span>
                          <span>{formatMoney(Math.ceil(li.unitCost * (po.fxRate || 1) * 100) / 100, po.shopCurrency ?? "USD")}</span>
                        </div>
                      )}
                    </div>
                  )}
                </td>
                <td style={{ padding: "8px 12px", textAlign: "center" }}>
                  {isDraft ? (
                    <input
                      type="number" min={0}
                      value={lineEdits[li.id]?.quantityOrdered ?? "0"}
                      onChange={(e) => setLineEdits((prev) => ({ ...prev, [li.id]: { ...prev[li.id], quantityOrdered: e.target.value } }))}
                      style={{ width: 70, border: "1px solid #d1d5db", borderRadius: 6, padding: "3px 8px", fontSize: 13, textAlign: "center" }}
                    />
                  ) : li.quantityOrdered}
                </td>
                <td style={{ padding: "8px 12px", textAlign: "center" }}>
                  <div style={{ fontWeight: 600, fontSize: 13, color: "#111827" }}>
                    {li.quantityReceived} / {li.quantityOrdered}
                  </div>
                  {(li.quantityRejected ?? 0) > 0 && (
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 3, justifyContent: "center", marginTop: 4 }}>
                      {(li.quantityDamaged ?? 0) > 0 && (
                        <span style={{ fontSize: 10.5, fontWeight: 700, padding: "1px 6px", borderRadius: 4, background: "#fef3c7", color: "#92400e" }}>
                          {li.quantityDamaged} Damaged
                        </span>
                      )}
                      {(li.quantityDefective ?? 0) > 0 && (
                        <span style={{ fontSize: 10.5, fontWeight: 700, padding: "1px 6px", borderRadius: 4, background: "#fee2e2", color: "#991b1b" }}>
                          {li.quantityDefective} Defective
                        </span>
                      )}
                      {(li.quantityWrongItem ?? 0) > 0 && (
                        <span style={{ fontSize: 10.5, fontWeight: 700, padding: "1px 6px", borderRadius: 4, background: "#ede9fe", color: "#5b21b6" }}>
                          {li.quantityWrongItem} Wrong
                        </span>
                      )}
                      {(li.quantityMissing ?? 0) > 0 && (
                        <span style={{ fontSize: 10.5, fontWeight: 700, padding: "1px 6px", borderRadius: 4, background: "#f1f5f9", color: "#475569" }}>
                          {li.quantityMissing} Missing
                        </span>
                      )}
                    </div>
                  )}
                  {li.rejectionNote && (
                    <div style={{ fontSize: 11, color: "#64748b", fontStyle: "italic", marginTop: 3, maxWidth: 180, margin: "3px auto 0" }}>
                      Note: {li.rejectionNote}
                    </div>
                  )}
                </td>
                {canReceive && (
                  <td style={{ padding: "8px 12px", verticalAlign: "top" }}>
                    {isLineFullyReceived(li) ? (
                      // Nothing outstanding — accounted for in full
                      <span style={{ display: "inline-block", background: "#d1fae5", color: "#065f46", fontSize: 11.5, fontWeight: 700, borderRadius: 20, padding: "3px 10px" }}>
                        Completed ({totalAccounted(li)}/{li.quantityOrdered})
                      </span>
                    ) : (
                    <div style={{ display: "flex", flexDirection: "column", gap: 6, minWidth: 195 }}>
                      {/* Arrival (Inbound / Sent by Supplier) */}
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                        <span style={{ fontSize: 11, color: "#4b5563", fontWeight: 600 }}>
                          Total Arrival:
                        </span>
                        <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                          <input
                            type="number" min={0} max={remainingToReceive(li)}
                            value={arrivalEdits[li.id] ?? String(remainingToReceive(li))}
                            onChange={(e) => handleArrivalChange(li.id, e.target.value, remainingToReceive(li))}
                            style={{ width: 65, border: "1px solid #d1d5db", borderRadius: 6, padding: "3px 6px", fontSize: 12.5, textAlign: "right" }}
                            title="Total arriving units sent by supplier for this line"
                          />
                          <span style={{ fontSize: 11, color: "#9ca3af" }}>/ {remainingToReceive(li)}</span>
                        </div>
                      </div>

                      {/* Accept (Sellable Good Stock) */}
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6, background: "#f0fdf4", border: "1px solid #bbf7d0", borderRadius: 6, padding: "4px 6px" }}>
                        <span style={{ fontSize: 11, color: "#166534", fontWeight: 700 }}>
                          Accept (Good):
                        </span>
                        <input
                          type="number" min={0} max={remainingToReceive(li)}
                          value={receiveEdits[li.id] ?? "0"}
                          onChange={(e) => setReceiveEdits((prev) => ({ ...prev, [li.id]: e.target.value }))}
                          style={{ width: 65, border: "1px solid #86efac", borderRadius: 5, padding: "3px 6px", fontSize: 12.5, fontWeight: 700, color: "#14532d", textAlign: "right", background: "#fff" }}
                          title="Good sellable stock that will be added to Shopify inventory"
                        />
                      </div>

                      {/* Auto-deduction visual summary if discrepancies exist */}
                      {getRejectionTotal(rejectionEdits[li.id]) > 0 && (
                        <div style={{ fontSize: 10.5, color: "#92400e", background: "#fef3c7", padding: "3px 6px", borderRadius: 4, fontWeight: 600 }}>
                          ⚡ Auto-deducted: {arrivalEdits[li.id] ?? remainingToReceive(li)} Arrival − {getRejectionTotal(rejectionEdits[li.id])} Issues = {receiveEdits[li.id] ?? "0"} Accept
                        </div>
                      )}

                      {/* Expandable Discrepancy & Damage Inputs */}
                      <div>
                        <button
                          type="button"
                          onClick={() => setOpenDiscrepancyFor((prev) => ({ ...prev, [li.id]: !prev[li.id] }))}
                          style={{
                            background: "transparent",
                            border: "none",
                            padding: 0,
                            fontSize: 11,
                            color: openDiscrepancyFor[li.id] || getRejectionTotal(rejectionEdits[li.id]) > 0 ? "#4f46e5" : "#6b7280",
                            fontWeight: 600,
                            cursor: "pointer",
                            display: "flex",
                            alignItems: "center",
                            gap: 3,
                          }}
                        >
                          <span>
                            {openDiscrepancyFor[li.id]
                              ? "▾ Hide Discrepancies"
                              : getRejectionTotal(rejectionEdits[li.id]) > 0
                                ? `▸ Discrepancies (${getRejectionTotal(rejectionEdits[li.id])} units)`
                                : "▸ + Report Damage / Defects"}
                          </span>
                        </button>

                        {openDiscrepancyFor[li.id] && (
                          <div style={{ marginTop: 6, padding: 8, background: "#f8fafc", border: "1px solid #e2e8f0", borderRadius: 6, display: "flex", flexDirection: "column", gap: 6 }}>
                            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
                              <div>
                                <label style={{ display: "block", fontSize: 10, color: "#92400e", fontWeight: 700 }}>Damaged</label>
                                <input
                                  type="number" min={0} max={remainingToReceive(li)}
                                  placeholder="0"
                                  value={rejectionEdits[li.id]?.damaged ?? ""}
                                  onChange={(e) => handleRejectionChange(li.id, "damaged", e.target.value, remainingToReceive(li))}
                                  style={{ width: "100%", border: "1px solid #fde68a", borderRadius: 4, padding: "2px 5px", fontSize: 12, boxSizing: "border-box" }}
                                />
                              </div>
                              <div>
                                <label style={{ display: "block", fontSize: 10, color: "#991b1b", fontWeight: 700 }}>Defective</label>
                                <input
                                  type="number" min={0} max={remainingToReceive(li)}
                                  placeholder="0"
                                  value={rejectionEdits[li.id]?.defective ?? ""}
                                  onChange={(e) => handleRejectionChange(li.id, "defective", e.target.value, remainingToReceive(li))}
                                  style={{ width: "100%", border: "1px solid #fecaca", borderRadius: 4, padding: "2px 5px", fontSize: 12, boxSizing: "border-box" }}
                                />
                              </div>
                              <div>
                                <label style={{ display: "block", fontSize: 10, color: "#5b21b6", fontWeight: 700 }}>Wrong Item</label>
                                <input
                                  type="number" min={0} max={remainingToReceive(li)}
                                  placeholder="0"
                                  value={rejectionEdits[li.id]?.wrongItem ?? ""}
                                  onChange={(e) => handleRejectionChange(li.id, "wrongItem", e.target.value, remainingToReceive(li))}
                                  style={{ width: "100%", border: "1px solid #ddd6fe", borderRadius: 4, padding: "2px 5px", fontSize: 12, boxSizing: "border-box" }}
                                />
                              </div>
                              <div>
                                <label style={{ display: "block", fontSize: 10, color: "#475569", fontWeight: 700 }}>Missing</label>
                                <input
                                  type="number" min={0} max={remainingToReceive(li)}
                                  placeholder="0"
                                  value={rejectionEdits[li.id]?.missing ?? ""}
                                  onChange={(e) => handleRejectionChange(li.id, "missing", e.target.value, remainingToReceive(li))}
                                  style={{ width: "100%", border: "1px solid #cbd5e1", borderRadius: 4, padding: "2px 5px", fontSize: 12, boxSizing: "border-box" }}
                                />
                              </div>
                            </div>
                            <div>
                              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 2 }}>
                                <label style={{ fontSize: 9.5, color: "#6b7280", fontWeight: 600 }}>Rejection Note</label>
                                <span style={{ fontSize: 9.5, color: "#9ca3af" }}>
                                  {(rejectionEdits[li.id]?.note ?? "").length}/2000
                                </span>
                              </div>
                              <input
                                type="text"
                                maxLength={2000}
                                placeholder="Explain damage/defect (max 2000 chars)"
                                value={rejectionEdits[li.id]?.note ?? ""}
                                onChange={(e) => handleRejectionChange(li.id, "note", e.target.value, remainingToReceive(li))}
                                style={{ width: "100%", border: "1px solid #d1d5db", borderRadius: 4, padding: "3px 6px", fontSize: 11, boxSizing: "border-box" }}
                              />
                            </div>
                          </div>
                        )}
                      </div>

                      {li.locationId ? (
                        <span style={{ fontSize: 11, color: "#6b7280" }}>{li.locationName ?? "Assigned location"}</span>
                      ) : (
                        <>
                          {li.locations.length > 1 && (
                            <select
                              value={receiveLocationEdits[li.id] ?? ""}
                              onChange={(e) => setReceiveLocationEdits((prev) => ({ ...prev, [li.id]: e.target.value }))}
                              style={{ width: 160, border: "1px solid #d1d5db", borderRadius: 6, padding: "3px 6px", fontSize: 12 }}
                            >
                              <option value="">Choose location…</option>
                              {li.locations.map((loc) => (
                                <option key={loc.id} value={loc.id}>{loc.name} ({loc.available} available)</option>
                              ))}
                            </select>
                          )}
                          {li.locations.length === 0 && (
                            <span style={{ fontSize: 11, color: "#991b1b" }}>No location found</span>
                          )}
                        </>
                      )}
                    </div>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div style={{ display: "flex", alignItems: "baseline", gap: 10, marginBottom: 4, flexWrap: "wrap" }}>
        <span style={{ fontSize: 15, fontWeight: 700, color: "#111827" }}>
          Total: {po.totalCost != null ? formatMoney(po.totalCost, po.currency ?? "USD") : "—"}
        </span>
        {isForeignCurrency && po.totalCost != null && (
          <span style={{ fontSize: 13, color: "#059669", fontWeight: 600 }}>
            (⇄ {formatMoney(Math.ceil(po.totalCost * (po.fxRate || 1) * 100) / 100, po.shopCurrency ?? "USD")} in {po.shopCurrency})
          </span>
        )}
      </div>
      {missingCostCount > 0 && (
        <p style={{ fontSize: 12, color: "#92400e", marginBottom: 20 }}>
          Excludes {missingCostCount} item{missingCostCount !== 1 ? "s" : ""} with no unit cost set — the total above is incomplete.
        </p>
      )}
      {missingCostCount === 0 && <div style={{ marginBottom: 20 }} />}

      {po.lineItems.some((li) => (li.quantityRejected ?? 0) > 0) && (
        <div
          style={{
            marginTop: 10,
            marginBottom: 20,
            padding: "14px 16px",
            background: "#fffbeb",
            border: "1px solid #fde68a",
            borderRadius: 8,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 10 }}>
            <div>
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <span style={{ fontSize: 16 }}>⚠️</span>
                <span style={{ fontSize: 14, fontWeight: 700, color: "#92400e" }}>
                  Discrepancies & Rejections Recorded
                </span>
              </div>
              <p style={{ margin: "4px 0 0", fontSize: 12.5, color: "#78350f" }}>
                Total Rejected / Damaged:{" "}
                <strong>
                  {po.lineItems.reduce((sum, li) => sum + (li.quantityRejected ?? 0), 0)} units
                </strong>{" "}
                (Excluded from sellable inventory).
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                const lines = po.lineItems
                  .filter((li) => (li.quantityRejected ?? 0) > 0)
                  .map((li) => {
                    const parts = [];
                    if ((li.quantityDamaged ?? 0) > 0) parts.push(`${li.quantityDamaged} Damaged in transit`);
                    if ((li.quantityDefective ?? 0) > 0) parts.push(`${li.quantityDefective} Defective (QC Failed)`);
                    if ((li.quantityWrongItem ?? 0) > 0) parts.push(`${li.quantityWrongItem} Wrong Item Sent`);
                    if ((li.quantityMissing ?? 0) > 0) parts.push(`${li.quantityMissing} Missing / Shortage`);
                    return `• ${li.productTitle ?? "Product"} (SKU: ${li.sku ?? "—"}): Ordered ${li.quantityOrdered}, Accepted ${li.quantityReceived}, Issues: ${parts.join(", ")}${li.rejectionNote ? ` | Note: ${li.rejectionNote}` : ""}`;
                  })
                  .join("\n");

                const claimText = `DISCREPANCY & REJECTION INSPECTION REPORT\nPurchase Order: #${po.poNumber}\nVendor/Supplier: ${po.supplier?.name ?? po.platformName ?? "Supplier"}\nDate: ${new Date().toLocaleDateString()}\n\nItem Discrepancies:\n${lines}\n\nPlease issue a credit note, refund, or replacement shipment for the rejected items.`;
                navigator.clipboard.writeText(claimText);
                setCopiedClaim(true);
                setTimeout(() => setCopiedClaim(false), 3000);
              }}
              style={{
                padding: "6px 12px",
                background: "#ffffff",
                border: "1px solid #d97706",
                borderRadius: 6,
                color: "#92400e",
                fontSize: 12.5,
                fontWeight: 600,
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                gap: 5,
              }}
            >
              <span>{copiedClaim ? "✓ Copied Claim Report!" : "📋 Copy Supplier Claim Report"}</span>
            </button>
          </div>
        </div>
      )}

      <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
        {isDraft && (
          <button
            type="button" disabled={busy}
            onClick={() => {
              editFetcher.submit(
                {
                  intent: "update_line_items",
                  lineItems: JSON.stringify(currentLineItems()),
                  referenceNumber,
                  supplierNote,
                  terms,
                  tags: JSON.stringify(currentTags()),
                },
                { method: "post" },
              );
            }}
            style={btnStyle(busy, "#fff", "#374151", "1px solid #d1d5db")}
          >
            {editFetcher.state !== "idle" ? "Saving…" : "Save Changes"}
          </button>
        )}
        {isDraft && (
          isPlatform ? (
            <>
              {po.platformUrl && (
                <a
                  href={po.platformUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ ...btnStyle(false, "#eff6ff", "#1d4ed8", "1px solid #bfdbfe"), textDecoration: "none", display: "inline-flex", alignItems: "center", gap: 6 }}
                >
                  Open on {po.platformName ?? "Platform"} ↗
                </a>
              )}
              <button
                type="button" onClick={markPlatformOrdered} disabled={busy || !hasValidLine}
                title={!hasValidLine ? "Set a quantity greater than zero on at least one item." : undefined}
                style={btnStyle(busy || !hasValidLine, "#2563eb", "#fff")}
              >
                {busy && lastActionIntent === "mark_ordered" ? "Updating…" : "Mark as Ordered"}
              </button>
            </>
          ) : (
            <button
              type="button" onClick={orderNow} disabled={busy || !hasValidLine}
              title={!hasValidLine ? "Set a quantity greater than zero on at least one item." : undefined}
              style={btnStyle(busy || !hasValidLine, "#111827", "#fff")}
            >
              {busy && lastActionIntent === "order_now" ? "Ordering…" : "Order Now"}
            </button>
          )
        )}
        {!isDraft && isPlatform && po.platformUrl && (
          <a
            href={po.platformUrl}
            target="_blank"
            rel="noopener noreferrer"
            style={{ ...btnStyle(false, "#fff", "#111827", "1px solid #d1d5db"), textDecoration: "none", display: "inline-flex", alignItems: "center", gap: 6 }}
          >
            Open on {po.platformName ?? "Platform"} ↗
          </a>
        )}
        {canSend && (
          <button
            type="button" disabled={busy}
            onClick={() => actionFetcher.submit({ intent: "send_to_supplier" }, { method: "post" })}
            style={btnStyle(busy, "#fff", "#111827", "1px solid #d1d5db")}
          >
            {po.sentToSupplierAt ? "Resend to Supplier" : "Send to Supplier"}
          </button>
        )}
        {canOrderOnSite && (
          <a
            href={supplierWebsite!}
            target="_blank"
            rel="noopener noreferrer"
            style={{ ...btnStyle(false, "#fff", "#111827", "1px solid #d1d5db"), textDecoration: "none", display: "inline-flex", alignItems: "center", gap: 6 }}
          >
            Order on supplier site ↗
          </a>
        )}
        {canConfirm && (
          <button
            type="button" disabled={busy}
            title="Record that the supplier has acknowledged this order."
            onClick={() => actionFetcher.submit({ intent: "mark_confirmed" }, { method: "post" })}
            style={btnStyle(busy, "#fff", "#3730a3", "1px solid #c7d2fe")}
          >
            Mark as confirmed
          </button>
        )}
        {canOrderOnSite && (
          <button
            type="button" disabled={busy}
            onClick={() => actionFetcher.submit({ intent: "mark_sent" }, { method: "post" })}
            style={btnStyle(busy, "#fff", "#374151", "1px solid #d1d5db")}
          >
            {po.sentToSupplierAt ? "Ordered manually ✓" : "Mark as ordered manually"}
          </button>
        )}
        {noSupplierChannel && (
          <button
            type="button" disabled
            title="This supplier has no email address or website. Add one on the supplier record to send or order this PO."
            style={btnStyle(true, "#fff", "#9ca3af", "1px solid #e5e7eb")}
          >
            No supplier contact on file
          </button>
        )}
        {canReceive && (
          <button
            type="button" disabled={busy || receiveLocationMissing}
            onClick={() => {
              const receipts = buildReceiptDrafts(po.lineItems, receiveEdits, receiveLocationEdits, rejectionEdits);
              if (receipts.length === 0) return;
              actionFetcher.submit({ intent: "receive_items", receipts: JSON.stringify(receipts) }, { method: "post" });
            }}
            style={btnStyle(busy || receiveLocationMissing, "#059669", "#fff")}
            title={receiveLocationMissing ? "Choose a location for every item you're receiving." : undefined}
          >
            Receive Items
          </button>
        )}
        {canCancel && (
          <button
            type="button" disabled={busy}
            onClick={() => {
              if (!window.confirm(`Cancel PO #${po.poNumber}?`)) return;
              actionFetcher.submit({ intent: "cancel_po" }, { method: "post" });
            }}
            style={btnStyle(busy, "#fff", "#991b1b", "1px solid #fca5a5")}
          >
            Cancel PO
          </button>
        )}
      </div>
    </div>
  );
}

function btnStyle(disabled: boolean, bg: string, color: string, border = "none") {
  return {
    padding: "9px 18px", borderRadius: 8, border,
    background: disabled ? "#9ca3af" : bg, color,
    cursor: disabled ? "not-allowed" : "pointer", fontSize: 14, fontWeight: 600,
  } as const;
}
