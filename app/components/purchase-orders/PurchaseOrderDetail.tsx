import { useEffect, useMemo, useRef, useState } from "react";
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
  type PurchaseOrderReceiptLog,
} from "../../lib/purchase-order-receive";
import { paymentTermsLabel } from "../../lib/supplier-options";
import type { PurchaseOrderStatusValue } from "../../lib/purchase-order-status";
import { canReceive as canReceiveStatus, canSendToSupplier } from "../../lib/purchase-order-status";
import { PurchaseOrderTimeline } from "./PurchaseOrderTimeline";
import { PLATFORM_THEME, cleanPlatformUrl } from "../../lib/platform-orders";
import { LineDiscrepancyModal } from "./LineDiscrepancyModal";
import { PrintBarcodeLabelsModal } from "./PrintBarcodeLabelsModal";
import { GoodsReceiptNoteModal } from "./GoodsReceiptNoteModal";
import { AdjustReceivedModal } from "./AdjustReceivedModal";
import { ClaimResolutionModal, type ClaimResolutionData } from "./ClaimResolutionModal";
import { DiscrepancyReportModal } from "./DiscrepancyReportModal";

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
  discountAmount?: number | null;
  shippingCost?: number | null;
  customsDuty?: number | null;
  otherFees?: number | null;
  landedCostAllocation?: string | null;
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
    minOrderQuantity?: number | null;
    minOrderValue?: number | null;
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
    allocatedLandedCost?: number | null;
    landedUnitCost?: number | null;
    supplierUrl?: string | null;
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
  receiptHistory?: PurchaseOrderReceiptLog[];
  claimResolution?: ClaimResolutionData | null;
  buyer?: {
    name?: string | null;
    email?: string | null;
    phone?: string | null;
    address1?: string | null;
    city?: string | null;
    country?: string | null;
  } | null;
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
  if (
    po.status === "draft" ||
    po.status === "cancelled" ||
    po.status === "partially_received" ||
    po.status === "received"
  ) {
    return null;
  }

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
  const [activeDiscrepancyLine, setActiveDiscrepancyLine] = useState<PurchaseOrderDetailData["lineItems"][0] | null>(null);
  const [isDiscrepancyReportModalOpen, setIsDiscrepancyReportModalOpen] = useState(false);
  const [isPrintLabelsModalOpen, setIsPrintLabelsModalOpen] = useState(false);
  const [selectedGrnReceipt, setSelectedGrnReceipt] = useState<PurchaseOrderReceiptLog | null>(null);
  const [autoPrintGrn, setAutoPrintGrn] = useState(false);
  const [adjustingLineItem, setAdjustingLineItem] = useState<PurchaseOrderDetailData["lineItems"][0] | null>(null);
  const [selectedBatchContext, setSelectedBatchContext] = useState<{ batchNumber?: number; grnNumber?: string } | null>(null);
  const [batchToSelectLineItem, setBatchToSelectLineItem] = useState<PurchaseOrderReceiptLog | null>(null);
  const [isClaimResolutionModalOpen, setIsClaimResolutionModalOpen] = useState(false);

  function handleAdjustBatch(receipt: PurchaseOrderReceiptLog) {
    const items = receipt.items || [];
    if (items.length === 0) return;
    if (items.length === 1) {
      const targetLine = po.lineItems.find((l) => l.id === items[0].lineItemId);
      if (targetLine) {
        setSelectedBatchContext({ batchNumber: receipt.receiptNumber, grnNumber: receipt.grnNumber });
        setAdjustingLineItem(targetLine);
      }
    } else {
      setBatchToSelectLineItem(receipt);
    }
  }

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
  const [discountAmount, setDiscountAmount] = useState<string>(po.discountAmount != null ? String(po.discountAmount) : "");
  const [isEditingTargetTotal, setIsEditingTargetTotal] = useState(false);
  const [targetTotalInput, setTargetTotalInput] = useState("");

  // Landed Cost & True COGS state
  const [shippingCost, setShippingCost] = useState<string>(po.shippingCost != null ? String(po.shippingCost) : "");
  const [customsDuty, setCustomsDuty] = useState<string>(po.customsDuty != null ? String(po.customsDuty) : "");
  const [otherFees, setOtherFees] = useState<string>(po.otherFees != null ? String(po.otherFees) : "");
  const [landedCostAllocation, setLandedCostAllocation] = useState<"value" | "quantity">(
    (po.landedCostAllocation as "value" | "quantity") || "value"
  );
  const [isLandedCostOpen, setIsLandedCostOpen] = useState<boolean>(
    Boolean(po.shippingCost || po.customsDuty || po.otherFees || po.lineItems.some((li) => li.landedUnitCost))
  );
  // Auto-sync true Landed Cost to Shopify inventoryItem.cost on receive
  const [syncLandedCost, setSyncLandedCost] = useState<boolean>(true);

  // Barcode Scan-to-Receive state
  const [isScanModeActive, setIsScanModeActive] = useState(false);
  const [barcodeInput, setBarcodeInput] = useState("");
  const [scanMessage, setScanMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [scannedLineIdsOrder, setScannedLineIdsOrder] = useState<string[]>([]);
  const [lastScannedLineId, setLastScannedLineId] = useState<string | null>(null);
  const [isScannerPaused, setIsScannerPaused] = useState(false);
  const [idleSecondsLeft, setIdleSecondsLeft] = useState<number | null>(null);
  const barcodeInputRef = useRef<HTMLInputElement | null>(null);
  const countdownIntervalRef = useRef<NodeJS.Timeout | null>(null);

  // Reorder line items so the most recently scanned item floats immediately to Row 1 (top of table)
  const sortedLineItems = useMemo(() => {
    if (scannedLineIdsOrder.length === 0) return po.lineItems;
    const orderMap = new Map(scannedLineIdsOrder.map((id, idx) => [id, idx]));
    return [...po.lineItems].sort((a, b) => {
      const aIdx = orderMap.has(a.id) ? orderMap.get(a.id)! : 999999;
      const bIdx = orderMap.has(b.id) ? orderMap.get(b.id)! : 999999;
      return aIdx - bIdx;
    });
  }, [po.lineItems, scannedLineIdsOrder]);

  // PDF download state & handler using authenticated client fetch + blob
  const [isDownloadingPdf, setIsDownloadingPdf] = useState(false);

  async function handleDownloadPdf() {
    if (isDownloadingPdf) return;
    setIsDownloadingPdf(true);
    try {
      const res = await fetch(`/api/purchase-orders/${po.id}/pdf`);
      if (!res.ok) {
        const errText = await res.text().catch(() => "Failed to generate PDF");
        throw new Error(errText || "Failed to generate PDF");
      }
      const blob = await res.blob();
      const blobUrl = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = blobUrl;
      a.download = `PO-${String(po.poNumber).padStart(4, "0")}.pdf`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.URL.revokeObjectURL(blobUrl);

      if (typeof window !== "undefined" && (window as any).shopify?.toast) {
        (window as any).shopify.toast.show("Purchase order PDF downloaded!");
      }
    } catch (err) {
      console.error("[DownloadPDF] Error:", err);
      if (typeof window !== "undefined" && (window as any).shopify?.toast) {
        (window as any).shopify.toast.show(
          err instanceof Error ? err.message : "Failed to download PDF",
          { isError: true },
        );
      } else {
        alert(err instanceof Error ? err.message : "Failed to download PDF");
      }
    } finally {
      setIsDownloadingPdf(false);
    }
  }

  const [generatingNote, setGeneratingNote] = useState(false);
  const [suggestingTags, setSuggestingTags] = useState(false);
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

  const [pendingAiNote, setPendingAiNote] = useState<string | null>(null);
  const [pendingSuggestedTags, setPendingSuggestedTags] = useState<string[] | null>(null);

  async function handleAiGenerateSupplierNote() {
    setGeneratingNote(true);
    setPoAiMsg(null);
    setPendingAiNote(null);
    try {
      const res = await fetch("/api/ai-po-assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "generate_note",
          supplierName: po.supplier?.name || po.platformName || undefined,
          terms: terms.trim() || undefined,
          referenceNumber: referenceNumber.trim() || undefined,
          orderType: po.orderType as any,
          platformName: po.platformName || undefined,
          currency: po.currency,
          items: po.lineItems.map((li) => ({
            title: li.productTitle || "Product",
            variantTitle: li.variantTitle,
            sku: li.sku,
            quantity: parseInt(lineEdits[li.id]?.quantityOrdered, 10) || li.quantityOrdered,
            unitCost: parseFloat(lineEdits[li.id]?.unitCost) || li.unitCost,
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        setPoAiMsg({ type: "error", text: data.message || data.error || "Failed to generate note." });
        return;
      }
      if (data.note) {
        setPendingAiNote(data.note);
        setPoAiMsg({ type: "info", text: "✨ Generated note preview ready. Click Accept & Insert below." });
      }
    } catch {
      setPoAiMsg({ type: "error", text: "Network error contacting AI assistant." });
    } finally {
      setGeneratingNote(false);
    }
  }

  async function handleAiSuggestTags() {
    setSuggestingTags(true);
    setPoAiMsg(null);
    setPendingSuggestedTags(null);
    try {
      const res = await fetch("/api/ai-po-assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "suggest_tags",
          supplierName: po.supplier?.name || po.platformName || undefined,
          terms: terms.trim() || undefined,
          referenceNumber: referenceNumber.trim() || undefined,
          orderType: po.orderType as any,
          platformName: po.platformName || undefined,
          items: po.lineItems.map((li) => ({
            title: li.productTitle || "Product",
            variantTitle: li.variantTitle,
            sku: li.sku,
            quantity: parseInt(lineEdits[li.id]?.quantityOrdered, 10) || li.quantityOrdered,
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        setPoAiMsg({ type: "error", text: data.message || data.error || "Failed to suggest tags." });
        return;
      }
      if (data.tags && Array.isArray(data.tags)) {
        setPendingSuggestedTags(data.tags);
        setPoAiMsg({ type: "info", text: `✨ Suggested ${data.tags.length} smart tag(s). Click Accept & Add below.` });
      }
    } catch {
      setPoAiMsg({ type: "error", text: "Network error suggesting tags." });
    } finally {
      setSuggestingTags(false);
    }
  }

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
      if (typeof window !== "undefined" && (window as any).shopify?.toast && actionFetcher.data?.message) {
        (window as any).shopify.toast.show(actionFetcher.data.message);
      }
      navigate(".", { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [actionFetcher.state, actionFetcher.data]);

  const s = STATUS_STYLE[po.status];
  const busy = editFetcher.state !== "idle" || actionFetcher.state !== "idle";
  const missingCostCount = po.lineItems.filter((li) => li.unitCost == null).length;
  const hasValidLine = Object.values(lineEdits).some((e) => (parseInt(e.quantityOrdered) || 0) > 0);
  const lastActionIntent = actionFetcher.data?.intent;
  const isSyncing = (busy || actionFetcher.state !== "idle") && lastActionIntent === "sync_po";

  function handleSync() {
    actionFetcher.submit({ intent: "sync_po" }, { method: "post" });
  }

  const draftSubtotal = po.lineItems.reduce(
    (sum, li) => sum + (parseInt(lineEdits[li.id]?.quantityOrdered ?? "0", 10) || 0) * (parseFloat(lineEdits[li.id]?.unitCost ?? "0") || 0),
    0,
  );
  const parsedDraftDiscount = parseFloat(discountAmount) || 0;
  const draftNetTotal = Math.max(0, draftSubtotal - parsedDraftDiscount);

  function handleApplyTargetTotal() {
    const target = parseFloat(targetTotalInput);
    if (!isNaN(target) && target >= 0) {
      const computedDiscount = Math.max(0, draftSubtotal - target);
      setDiscountAmount(computedDiscount > 0 ? computedDiscount.toFixed(2) : "");
    }
    setIsEditingTargetTotal(false);
  }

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
        discountAmount,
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
        discountAmount,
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

  // Landed Cost calculations & save handler
  const parsedShipping = parseFloat(shippingCost) || 0;
  const parsedCustoms = parseFloat(customsDuty) || 0;
  const parsedFees = parseFloat(otherFees) || 0;
  const totalLandedExtra = parsedShipping + parsedCustoms + parsedFees;

  function handleSaveLandedCost() {
    actionFetcher.submit(
      {
        intent: "update_landed_cost",
        shippingCost,
        customsDuty,
        otherFees,
        landedCostAllocation,
      },
      { method: "post" },
    );
  }

  // Supplier MOQ & MOV Guardrail calculations
  const supplierMoq = po.supplier?.minOrderQuantity ?? null;
  const supplierMov = po.supplier?.minOrderValue ?? null;
  const currentTotalUnits = isDraft
    ? Object.values(lineEdits).reduce((sum, e) => sum + (parseInt(e.quantityOrdered, 10) || 0), 0)
    : po.lineItems.reduce((sum, li) => sum + li.quantityOrdered, 0);

  const isBelowMoq = supplierMoq != null && supplierMoq > 0 && currentTotalUnits < supplierMoq;
  const isBelowMov = supplierMov != null && supplierMov > 0 && (isDraft ? draftNetTotal : (po.totalCost ?? 0)) < supplierMov;

  function handleBumpToMoq() {
    if (!supplierMoq || currentTotalUnits <= 0) return;
    const ratio = supplierMoq / currentTotalUnits;
    setLineEdits((prev) => {
      const next = { ...prev };
      let accumulated = 0;
      const entries = Object.entries(next);
      entries.forEach(([id, item], idx) => {
        const cur = parseInt(item.quantityOrdered, 10) || 0;
        let scaled: number;
        if (idx === entries.length - 1) {
          scaled = Math.max(cur, supplierMoq - accumulated);
        } else {
          scaled = Math.max(1, Math.round(cur * ratio));
          accumulated += scaled;
        }
        next[id] = { ...item, quantityOrdered: String(scaled) };
      });
      return next;
    });
  }

  // Audio tone synthesizer for barcode scan feedback
  function playScanSound(type: "success" | "error") {
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);
      if (type === "success") {
        osc.type = "sine";
        osc.frequency.setValueAtTime(880, ctx.currentTime);
        gain.gain.setValueAtTime(0.2, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.12);
        osc.start(ctx.currentTime);
        osc.stop(ctx.currentTime + 0.12);
      } else {
        osc.type = "square";
        osc.frequency.setValueAtTime(220, ctx.currentTime);
        gain.gain.setValueAtTime(0.2, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.25);
        osc.start(ctx.currentTime);
        osc.stop(ctx.currentTime + 0.25);
      }
    } catch {
      // AudioContext unavailable
    }
  }

  function handleBarcodeScan(code: string) {
    const clean = code.trim().toLowerCase();
    if (!clean) return;
    const matchedLine = po.lineItems.find(
      (li) => (li.sku && li.sku.trim().toLowerCase() === clean) || li.variantId.toString() === clean
    );
    if (!matchedLine) {
      playScanSound("error");
      setScanMessage({ type: "error", text: `No matching item found in this PO for barcode / SKU "${code}".` });
      return;
    }
    const rem = remainingToReceive(matchedLine);

    setArrivalEdits((prevArrival) => {
      const currentArrival = parseInt(prevArrival[matchedLine.id] ?? "0", 10) || 0;
      if (currentArrival >= rem) {
        playScanSound("error");
        setScanMessage({
          type: "error",
          text: `Item "${matchedLine.productTitle}" has already reached its arrival quantity (${currentArrival}/${rem} to receive). Click '↺ Reset to 0' to scan from scratch.`,
        });
        return prevArrival;
      }
      const nextVal = currentArrival + 1;

      setReceiveEdits((prevReceive) => {
        const rej = rejectionEdits[matchedLine.id];
        const autoAccept = computeAutoAccepted(nextVal, rej);
        return { ...prevReceive, [matchedLine.id]: String(autoAccept) };
      });

      // Float scanned item to Row 1 (top of table) & highlight it
      setLastScannedLineId(matchedLine.id);
      setScannedLineIdsOrder((prev) => [matchedLine.id, ...prev.filter((id) => id !== matchedLine.id)]);

      playScanSound("success");
      setScanMessage({
        type: "success",
        text: `+1 Scanned: ${matchedLine.productTitle}${matchedLine.sku ? ` (${matchedLine.sku})` : ""} [Arrival: ${nextVal} / ${rem}]`,
      });

      return { ...prevArrival, [matchedLine.id]: String(nextVal) };
    });
  }

  // Instantly refocus scanner, clear countdown, and dismiss overlay
  function refocusScannerNow() {
    if (countdownIntervalRef.current) clearInterval(countdownIntervalRef.current);
    countdownIntervalRef.current = null;
    setIdleSecondsLeft(null);
    setIsScannerPaused(false);
    barcodeInputRef.current?.focus();
  }

  // Start or reset the 5-second countdown watchdog with live visual overlay
  function startOrResetIdleCountdown(durationSec = 5) {
    if (!canReceive || !isScanModeActive || activeDiscrepancyLine != null) return;

    if (countdownIntervalRef.current) clearInterval(countdownIntervalRef.current);

    setIsScannerPaused(true);
    setIdleSecondsLeft(durationSec);

    let remaining = durationSec;
    countdownIntervalRef.current = setInterval(() => {
      remaining -= 1;
      if (remaining <= 0) {
        if (countdownIntervalRef.current) clearInterval(countdownIntervalRef.current);
        countdownIntervalRef.current = null;
        setIdleSecondsLeft(null);
        setIsScannerPaused(false);
        if (activeDiscrepancyLine == null) {
          barcodeInputRef.current?.focus();
        }
      } else {
        setIdleSecondsLeft(remaining);
      }
    }, 1000);
  }

  // Only auto-focus when scanner mode is explicitly enabled
  useEffect(() => {
    if (isScanModeActive) {
      barcodeInputRef.current?.focus();
    }
  }, [isScanModeActive]);

  // Activity Watchdog: Listen for clicks/typing outside barcode scanner input
  useEffect(() => {
    if (!canReceive || !isScanModeActive || activeDiscrepancyLine != null) {
      if (countdownIntervalRef.current) clearInterval(countdownIntervalRef.current);
      setIsScannerPaused(false);
      setIdleSecondsLeft(null);
      return;
    }

    function handleGlobalActivity() {
      const activeEl = document.activeElement;
      // If focused directly inside barcode scanner input, scanner is active & unpaused!
      if (activeEl === barcodeInputRef.current) {
        if (countdownIntervalRef.current) clearInterval(countdownIntervalRef.current);
        setIsScannerPaused(false);
        setIdleSecondsLeft(null);
        return;
      }

      // If user is focused elsewhere (Arrival box, note, dropdown), start/reset 5s countdown
      if (activeDiscrepancyLine == null) {
        startOrResetIdleCountdown(5);
      }
    }

    function handleGlobalClick(e: MouseEvent) {
      if (!isScanModeActive || activeDiscrepancyLine != null) return;
      const target = e.target as HTMLElement | null;
      if (!target) return;

      // Do not interfere if user is clicking inside an open modal/dialog
      if (target.closest("[role='dialog']") || target.closest(".modal")) return;

      const isInteractive = Boolean(
        target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.tagName === "SELECT" ||
        target.tagName === "BUTTON" ||
        target.closest("button") ||
        target.closest("input") ||
        target.closest("textarea") ||
        target.closest("select") ||
        target.closest("a") ||
        target.getAttribute("role") === "button"
      );

      // If clicked on white space, table row, card background, or non-input area:
      // Instantly refocus the scanner, clear countdown, and dismiss overlay!
      if (!isInteractive) {
        refocusScannerNow();
      }
    }

    window.addEventListener("keydown", handleGlobalActivity, { passive: true });
    window.addEventListener("input", handleGlobalActivity, { passive: true });
    window.addEventListener("focusin", handleGlobalActivity, { passive: true });
    window.addEventListener("click", handleGlobalClick, { passive: true });

    return () => {
      if (countdownIntervalRef.current) clearInterval(countdownIntervalRef.current);
      window.removeEventListener("keydown", handleGlobalActivity);
      window.removeEventListener("input", handleGlobalActivity);
      window.removeEventListener("focusin", handleGlobalActivity);
      window.removeEventListener("click", handleGlobalClick);
    };
  }, [canReceive, isScanModeActive, activeDiscrepancyLine]);

  useEffect(() => {
    if (!canReceive || !isScanModeActive) return;

    let buffer = "";
    let lastKeyTime = Date.now();

    function handleKeyDown(e: KeyboardEvent) {
      const activeEl = document.activeElement;

      // CRITICAL: If the user is actively focused in ANY other input, textarea, or dropdown
      // (such as manually typing an Arrival quantity), NEVER steal focus or intercept keystrokes!
      if (
        activeEl &&
        (activeEl.tagName === "INPUT" || activeEl.tagName === "TEXTAREA" || activeEl.tagName === "SELECT") &&
        activeEl.id !== "barcode-scan-input"
      ) {
        return;
      }

      // If typing directly inside the barcode input, let its own onKeyDown handle Enter
      if (activeEl && activeEl.id === "barcode-scan-input") {
        return;
      }

      // Otherwise (user is scanning with a hardware USB gun while mouse is anywhere on the page):
      const now = Date.now();
      if (now - lastKeyTime > 800) {
        buffer = "";
      }
      lastKeyTime = now;

      if (e.key === "Enter") {
        const candidate = buffer.trim();
        if (candidate.length >= 1) {
          e.preventDefault();
          handleBarcodeScan(candidate);
          buffer = "";
        }
      } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        buffer += e.key;
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [canReceive, isScanModeActive, po.lineItems]);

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
        <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 8 }}>
          <button
            type="button"
            onClick={handleSync}
            disabled={isSyncing}
            style={{
              padding: "5px 12px",
              borderRadius: 6,
              border: "1px solid #cbd5e1",
              background: "#fff",
              color: "#0f172a",
              fontSize: 12.5,
              fontWeight: 600,
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              boxShadow: "0 1px 2px rgba(0,0,0,0.05)",
              cursor: isSyncing ? "not-allowed" : "pointer",
              opacity: isSyncing ? 0.7 : 1,
            }}
            title="Force refresh purchase order status and latest updates directly from database"
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              style={{
                animation: isSyncing ? "spin 1s linear infinite" : undefined,
              }}
            >
              <path d="M21.5 2v6h-6M21.34 15.57a10 10 0 1 1-.57-8.38l5.67-5.67" />
            </svg>
            {isSyncing ? "Syncing…" : "Sync"}
          </button>
          <button
            type="button"
            onClick={handleDownloadPdf}
            disabled={isDownloadingPdf}
            style={{
              padding: "5px 12px",
              borderRadius: 6,
              border: "1px solid #cbd5e1",
              background: "#fff",
              color: "#0f172a",
              fontSize: 12.5,
              fontWeight: 600,
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              boxShadow: "0 1px 2px rgba(0,0,0,0.05)",
              cursor: isDownloadingPdf ? "not-allowed" : "pointer",
              opacity: isDownloadingPdf ? 0.7 : 1,
            }}
            title="Download formatted PDF Purchase Order directly"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="7 10 12 15 17 10" />
              <line x1="12" y1="15" x2="12" y2="3" />
            </svg>
            {isDownloadingPdf ? "Generating PDF…" : "Download PDF"}
          </button>
        </div>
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

      <div style={{ marginBottom: 20, padding: "18px 20px", background: "#f8fafc", borderRadius: 10, border: "1px solid #e2e8f0" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 14, paddingBottom: 10, borderBottom: "1px solid #edf2f7" }}>
          <span style={{ fontSize: 14 }}>📋</span>
          <p style={{ margin: 0, fontSize: 13, fontWeight: 700, color: "#0f172a", textTransform: "uppercase", letterSpacing: "0.03em" }}>
            Purchase Order Details & Vendor Terms
          </p>
        </div>
        {isDraft ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            {poAiMsg && (
              <div
                style={{
                  fontSize: 12.5,
                  padding: "8px 12px",
                  borderRadius: 6,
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

            <div>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 6 }}>
                <label style={{ fontSize: 12.5, fontWeight: 600, color: "#1e293b" }}>Reference Number</label>
                <span style={{ fontSize: 11.5, color: "#64748b" }}>Supplier quote #, invoice #, or ERP reference</span>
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
                placeholder="Instructions for packaging, delivery expectations, QC inspection, etc."
                value={supplierNote}
                onChange={(e) => setSupplierNote(e.target.value)}
                style={{ width: "100%", border: "1px solid #cbd5e1", borderRadius: 6, padding: "9px 12px", fontSize: 13, lineHeight: 1.45, background: "#fff", boxSizing: "border-box", resize: "vertical" }}
              />
            </div>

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
                    }}
                  >
                    {p}
                  </button>
                ))}
              </div>
              <div style={{ marginTop: 8, padding: "8px 12px", background: "#f1f5f9", border: "1px solid #e2e8f0", borderRadius: 6, fontSize: 11.5, color: "#475569", lineHeight: 1.4, display: "flex", alignItems: "flex-start", gap: 6 }}>
                <span style={{ fontSize: 12, flexShrink: 0, marginTop: 1 }}>ℹ️</span>
                <span>Please contact your supplier to confirm payment terms before selecting. Stockly assumes no liability for commercial payment agreements.</span>
              </div>
            </div>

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
                placeholder="Comma separated e.g. Rush, Restock"
                value={tagsInput}
                onChange={(e) => setTagsInput(e.target.value)}
                style={{ width: "100%", border: "1px solid #cbd5e1", borderRadius: 6, padding: "8px 12px", fontSize: 13, background: "#fff", boxSizing: "border-box" }}
              />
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

      {/* Supplier MOQ & Minimum Order Value Guardrail Banner */}
      {isDraft && (isBelowMoq || isBelowMov) && (
        <div
          style={{
            background: "#fffbeb",
            border: "1px solid #fde68a",
            borderRadius: 8,
            padding: "12px 16px",
            marginBottom: 16,
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            flexWrap: "wrap",
            gap: 12,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <span style={{ fontSize: 20 }}>⚠️</span>
            <div>
              <div style={{ fontSize: 13, fontWeight: 700, color: "#92400e" }}>
                Supplier Minimum Threshold Not Met
              </div>
              <div style={{ fontSize: 12, color: "#b45309", marginTop: 2 }}>
                {isBelowMoq && (
                  <span>
                    MOQ is <strong>{supplierMoq} units</strong> (current: <strong>{currentTotalUnits} units</strong>).
                  </span>
                )}
                {isBelowMoq && isBelowMov && <span> · </span>}
                {isBelowMov && (
                  <span>
                    Minimum order value is <strong>{formatMoney(supplierMov!, po.currency ?? "USD")}</strong> (current: <strong>{formatMoney(draftNetTotal, po.currency ?? "USD")}</strong>).
                  </span>
                )}
              </div>
            </div>
          </div>
          {isBelowMoq && (
            <button
              type="button"
              onClick={handleBumpToMoq}
              style={{
                background: "#f59e0b",
                color: "#fff",
                border: "none",
                borderRadius: 6,
                padding: "6px 14px",
                fontSize: 12,
                fontWeight: 700,
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                gap: 5,
                boxShadow: "0 1px 2px rgba(0,0,0,0.05)",
              }}
              title="Scale up ordered quantities proportionally to reach supplier MOQ"
            >
              <span>⚡ Bump Quantities to MOQ ({supplierMoq})</span>
            </button>
          )}
        </div>
      )}

      {/* Barcode Scan-to-Receive Mode Header & Controls */}
      {canReceive && (
        <div
          style={{
            background: isScanModeActive ? "#eff6ff" : "#f8fafc",
            border: `1px solid ${isScanModeActive ? "#bfdbfe" : "#e2e8f0"}`,
            borderRadius: 8,
            padding: "10px 14px",
            marginBottom: 14,
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            flexWrap: "wrap",
            gap: 10,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <button
              type="button"
              onClick={() => {
                if (!isScanModeActive) {
                  // When activating barcode mode:
                  // Check if arrival counts are still at their default maximum (remainingToReceive).
                  // If so, zero them out so the merchant can immediately scan items +1!
                  const allAtMax = po.lineItems.every(
                    (li) => (parseInt(arrivalEdits[li.id] ?? "0", 10) || 0) === remainingToReceive(li)
                  );
                  if (allAtMax) {
                    const zeroed = Object.fromEntries(po.lineItems.map((li) => [li.id, "0"]));
                    setArrivalEdits(zeroed);
                    setReceiveEdits(zeroed);
                    setScanMessage({
                      type: "success",
                      text: "Barcode Scanner active! All counts reset to 0 — scan or enter SKU to receive +1.",
                    });
                  } else {
                    setScanMessage(null);
                  }
                  setIsScanModeActive(true);
                } else {
                  setIsScanModeActive(false);
                  setScanMessage(null);
                }
              }}
              style={{
                background: isScanModeActive ? "#2563eb" : "#fff",
                color: isScanModeActive ? "#fff" : "#1e293b",
                border: `1px solid ${isScanModeActive ? "#2563eb" : "#cbd5e1"}`,
                borderRadius: 6,
                padding: "6px 12px",
                fontSize: 12.5,
                fontWeight: 700,
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                boxShadow: "0 1px 2px rgba(0,0,0,0.05)",
              }}
            >
              <span>📷</span>
              <span>{isScanModeActive ? "Barcode Scanner Active" : "Enable Barcode Scanner Mode"}</span>
            </button>
            <button
              type="button"
              onClick={() => setIsPrintLabelsModalOpen(true)}
              style={{
                background: "#fff",
                color: "#1e293b",
                border: "1px solid #cbd5e1",
                borderRadius: 6,
                padding: "6px 12px",
                fontSize: 12.5,
                fontWeight: 600,
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                gap: 5,
                boxShadow: "0 1px 2px rgba(0,0,0,0.04)",
              }}
              title="Print barcode stickers and labels for warehouse inventory"
            >
              <span>🏷️</span>
              <span>Print Barcode Labels</span>
            </button>
            <span style={{ fontSize: 12, color: "#64748b" }}>
              {isScanModeActive
                ? "USB Barcode guns & keyboard scanners supported (auto-detects Enter) • Audio feedback enabled"
                : "Scan items with USB hardware gun or manual scanner to receive +1 automatically"}
            </span>
          </div>

          {isScanModeActive && (
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", width: "100%" }}>
              <div style={{ position: "relative", display: "flex", alignItems: "center", gap: 6, width: "100%", maxWidth: 360 }}>
                <input
                  ref={barcodeInputRef}
                  id="barcode-scan-input"
                  type="text"
                  autoFocus
                  placeholder="Scan or enter SKU / Barcode…"
                  value={barcodeInput}
                  onChange={(e) => setBarcodeInput(e.target.value)}
                  onFocus={() => {
                    if (countdownIntervalRef.current) clearInterval(countdownIntervalRef.current);
                    setIsScannerPaused(false);
                    setIdleSecondsLeft(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      if (barcodeInput.trim()) {
                        handleBarcodeScan(barcodeInput.trim());
                        setBarcodeInput("");
                      }
                    }
                  }}
                  style={{
                    flex: 1,
                    border: "1px solid #93c5fd",
                    borderRadius: 6,
                    padding: "6px 10px",
                    fontSize: 13,
                    fontWeight: 600,
                    background: "#fff",
                    boxShadow: "0 0 0 2px rgba(37, 99, 235, 0.15)",
                  }}
                />
                <button
                  type="button"
                  onClick={() => {
                    if (barcodeInput.trim()) {
                      handleBarcodeScan(barcodeInput.trim());
                      setBarcodeInput("");
                    }
                  }}
                  style={{
                    background: "#2563eb",
                    color: "#fff",
                    border: "none",
                    borderRadius: 6,
                    padding: "6px 12px",
                    fontSize: 12,
                    fontWeight: 600,
                    cursor: "pointer",
                  }}
                >
                  Scan
                </button>

                {/* Paused Overlay with live countdown & instant Refocus button */}
                {isScannerPaused && idleSecondsLeft !== null && (
                  <div
                    onClick={refocusScannerNow}
                    style={{
                      position: "absolute",
                      inset: 0,
                      background: "rgba(241, 245, 249, 0.94)",
                      backdropFilter: "blur(2px)",
                      borderRadius: 6,
                      border: "1px dashed #60a5fa",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      padding: "0 8px",
                      zIndex: 10,
                      cursor: "pointer",
                      boxShadow: "0 1px 4px rgba(0,0,0,0.06)",
                    }}
                    title="Click anywhere to instantly refocus scanner"
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
                      <span style={{ fontSize: 13, lineHeight: 1 }}>⏳</span>
                      <span style={{ fontSize: 11.5, fontWeight: 600, color: "#1e3a8a" }}>
                        Refocus in <span style={{ fontWeight: 800, color: "#2563eb", fontSize: 12.5 }}>{idleSecondsLeft}s</span>
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        refocusScannerNow();
                      }}
                      style={{
                        background: "#2563eb",
                        color: "#fff",
                        border: "none",
                        borderRadius: 5,
                        padding: "3px 8px",
                        fontSize: 11,
                        fontWeight: 700,
                        cursor: "pointer",
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 3,
                        boxShadow: "0 1px 2px rgba(37, 99, 235, 0.3)",
                      }}
                      title="Click to instantly activate and refocus scanner now"
                    >
                      <span>⚡</span>
                      <span>Refocus Now</span>
                    </button>
                  </div>
                )}
              </div>

              <span
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 5,
                  fontSize: 11.5,
                  color: isScannerPaused ? "#92400e" : "#15803d",
                  fontWeight: 600,
                  background: isScannerPaused ? "#fef3c7" : "#f0fdf4",
                  padding: "3px 8px",
                  borderRadius: 12,
                  border: isScannerPaused ? "1px solid #fde68a" : "1px solid #bbf7d0",
                  transition: "all 0.2s ease",
                }}
              >
                <span
                  style={{
                    width: 6,
                    height: 6,
                    borderRadius: "50%",
                    background: isScannerPaused ? "#f59e0b" : "#22c55e",
                    display: "inline-block",
                  }}
                />
                {isScannerPaused
                  ? `Manual Edit (Auto-refocus ${idleSecondsLeft ?? 5}s)`
                  : "Scanner Active • Focused"}
              </span>

              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <button
                  type="button"
                  onClick={() => {
                    const zeroed = Object.fromEntries(po.lineItems.map((li) => [li.id, "0"]));
                    setArrivalEdits(zeroed);
                    setReceiveEdits(zeroed);
                    setScannedLineIdsOrder([]);
                    setLastScannedLineId(null);
                    setScanMessage({ type: "success", text: "All arrival counts reset to 0. Ready to scan items one by one!" });
                  }}
                  style={{
                    background: "#fff",
                    color: "#475569",
                    border: "1px solid #cbd5e1",
                    borderRadius: 6,
                    padding: "6px 10px",
                    fontSize: 12,
                    fontWeight: 600,
                    cursor: "pointer",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 4,
                  }}
                  title="Reset all arrival counts to 0 to scan from scratch"
                >
                  ↺ Reset Counts to 0
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const filled = Object.fromEntries(po.lineItems.map((li) => [li.id, String(remainingToReceive(li))]));
                    setArrivalEdits(filled);
                    setReceiveEdits(filled);
                    setScanMessage({ type: "success", text: "All arrival counts filled with remaining quantities." });
                  }}
                  style={{
                    background: "#fff",
                    color: "#475569",
                    border: "1px solid #cbd5e1",
                    borderRadius: 6,
                    padding: "6px 10px",
                    fontSize: 12,
                    fontWeight: 600,
                    cursor: "pointer",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 4,
                  }}
                  title="Fill all arrival counts with their full remaining quantities"
                >
                  ⚡ Fill All Remaining
                </button>
              </div>
            </div>
          )}

          {scanMessage && (
            <div
              style={{
                width: "100%",
                padding: "6px 10px",
                borderRadius: 6,
                fontSize: 12,
                fontWeight: 600,
                background: scanMessage.type === "success" ? "#dcfce7" : "#fee2e2",
                color: scanMessage.type === "success" ? "#15803d" : "#991b1b",
                border: `1px solid ${scanMessage.type === "success" ? "#bbf7d0" : "#fca5a5"}`,
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
              }}
            >
              <span>{scanMessage.text}</span>
              <button
                type="button"
                onClick={() => setScanMessage(null)}
                style={{ background: "none", border: "none", cursor: "pointer", fontSize: 13, color: "inherit", fontWeight: 700 }}
              >
                ✕
              </button>
            </div>
          )}
        </div>
      )}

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
              <th style={{ textAlign: "right", padding: "8px 12px", fontWeight: 600, color: "#374151", minWidth: 115 }}>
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
            {sortedLineItems.map((li) => {
              const isJustScanned = lastScannedLineId === li.id;
              return (
                <tr
                  key={li.id}
                  style={{
                    borderBottom: "1px solid #f3f4f6",
                    background: isJustScanned ? "#f0fdf4" : "transparent",
                    transition: "background-color 0.4s ease",
                  }}
                >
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
                        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                          <span style={{ fontWeight: 600, color: "#111827", fontSize: 13 }}>
                            {li.productTitle ?? "—"}{li.variantTitle && li.variantTitle !== "Default Title" ? ` — ${li.variantTitle}` : ""}
                          </span>
                          {isJustScanned && (
                            <span
                              style={{
                                fontSize: 10.5,
                                fontWeight: 700,
                                color: "#15803d",
                                background: "#dcfce7",
                                border: "1px solid #86efac",
                                borderRadius: 4,
                                padding: "1px 6px",
                                display: "inline-flex",
                                alignItems: "center",
                                gap: 3,
                              }}
                            >
                              <span>🎯</span>
                              <span>Just Scanned</span>
                            </span>
                          )}
                        </div>
                        {li.locationName && <span style={{ display: "block", fontSize: 11, color: "#9ca3af" }}>{li.locationName}</span>}
                        {li.supplierUrl && (() => {
                          const { detectedPlatform, platformLabel } = cleanPlatformUrl(li.supplierUrl);
                          const theme = detectedPlatform && PLATFORM_THEME[detectedPlatform] ? PLATFORM_THEME[detectedPlatform] : { bg: "#f3f4f6", color: "#374151", border: "#e5e7eb" };
                          return (
                            <a
                              href={li.supplierUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              title={`Open sourcing product link: ${li.supplierUrl}`}
                              style={{
                                display: "inline-flex",
                                alignItems: "center",
                                gap: 4,
                                fontSize: 11,
                                fontWeight: 600,
                                color: theme.color,
                                background: theme.bg,
                                border: `1px solid ${theme.border}`,
                                borderRadius: 4,
                                padding: "1px 6px",
                                textDecoration: "none",
                                marginTop: 3,
                                maxWidth: 240,
                                overflow: "hidden",
                                textOverflow: "ellipsis",
                                whiteSpace: "nowrap",
                              }}
                            >
                              <span>🔗</span>
                              <span>{platformLabel || "Sourcing Link"}</span>
                              <span style={{ fontSize: 10 }}>↗</span>
                            </a>
                          );
                        })()}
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
                      {li.landedUnitCost != null && li.landedUnitCost > 0 && (
                        <div style={{ marginTop: 3, display: "flex", justifyContent: "flex-end" }}>
                          <span
                            title={`Invoice Cost: ${formatMoney(li.unitCost ?? 0, po.currency ?? "USD")} + Landed Allocation: ${formatMoney((li.allocatedLandedCost ?? 0) / li.quantityOrdered, po.currency ?? "USD")}/ea`}
                            style={{
                              fontSize: 10.5,
                              fontWeight: 600,
                              background: "#f0f9ff",
                              color: "#0369a1",
                              border: "1px solid #bae6fd",
                              borderRadius: 5,
                              padding: "2px 6px",
                              display: "inline-flex",
                              alignItems: "center",
                              gap: 3.5,
                              whiteSpace: "nowrap",
                              lineHeight: 1.2,
                            }}
                          >
                            <span style={{ fontSize: 10, lineHeight: 1 }}>🚢</span>
                            <span style={{ color: "#0284c7", fontWeight: 600 }}>Landed:</span>
                            <span style={{ fontWeight: 700, color: "#0369a1" }}>{formatMoney(li.landedUnitCost, po.currency ?? "USD")}</span>
                          </span>
                        </div>
                      )}
                      {isForeignCurrency && lineEdits[li.id]?.unitCost && !isNaN(parseFloat(lineEdits[li.id].unitCost)) && (
                        <div style={{ fontSize: 11, color: "#059669", fontWeight: 600, display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 3, whiteSpace: "nowrap" }}>
                          <span>⇄</span>
                          <span>{formatMoney(Math.ceil(parseFloat(lineEdits[li.id].unitCost) * (po.fxRate || 1) * 100) / 100, po.shopCurrency ?? "USD")}</span>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end" }}>
                      <div style={{ fontSize: 13, color: "#111827", fontWeight: 500, lineHeight: 1.3 }}>
                        {li.unitCost != null ? formatMoney(li.unitCost, po.currency ?? "USD") : "—"}
                      </div>
                      {li.landedUnitCost != null && li.landedUnitCost > 0 && (
                        <div style={{ marginTop: 3, display: "flex", justifyContent: "flex-end" }}>
                          <span
                            title={`Invoice Cost: ${formatMoney(li.unitCost ?? 0, po.currency ?? "USD")} + Landed Allocation: ${formatMoney((li.allocatedLandedCost ?? 0) / li.quantityOrdered, po.currency ?? "USD")}/ea`}
                            style={{
                              fontSize: 10.5,
                              fontWeight: 600,
                              background: "#f0f9ff",
                              color: "#0369a1",
                              border: "1px solid #bae6fd",
                              borderRadius: 5,
                              padding: "2px 6px",
                              display: "inline-flex",
                              alignItems: "center",
                              gap: 3.5,
                              whiteSpace: "nowrap",
                              lineHeight: 1.2,
                            }}
                          >
                            <span style={{ fontSize: 10, lineHeight: 1 }}>🚢</span>
                            <span style={{ color: "#0284c7", fontWeight: 600 }}>Landed:</span>
                            <span style={{ fontWeight: 700, color: "#0369a1" }}>{formatMoney(li.landedUnitCost, po.currency ?? "USD")}</span>
                          </span>
                        </div>
                      )}
                      {isForeignCurrency && li.unitCost != null && (
                        <div style={{ fontSize: 11, color: "#059669", fontWeight: 600, marginTop: 2, display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 3, whiteSpace: "nowrap" }}>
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
                      <div style={{ display: "flex", flexDirection: "column", gap: 6, minWidth: 175 }}>
                        {/* Arrival (Inbound / Sent by Supplier) */}
                        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                          <span style={{ fontSize: 11.5, color: "#475569", fontWeight: 600 }}>
                            Arrival:
                          </span>
                          <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                            <input
                              type="number" min={0} max={remainingToReceive(li)}
                              value={arrivalEdits[li.id] ?? String(remainingToReceive(li))}
                              onChange={(e) => handleArrivalChange(li.id, e.target.value, remainingToReceive(li))}
                              onFocus={(e) => e.target.select()}
                              onKeyDown={(e) => {
                                if (e.key === "Enter" && isScanModeActive) {
                                  e.preventDefault();
                                  refocusScannerNow();
                                }
                              }}
                              style={{ width: 65, border: "1px solid #d1d5db", borderRadius: 6, padding: "4px 6px", fontSize: 12.5, fontWeight: 600, textAlign: "right" }}
                              title="Total arriving units sent by supplier for this line (Press Enter to finish and refocus scanner)"
                            />
                            <span style={{ fontSize: 11, color: "#9ca3af" }}>/ {remainingToReceive(li)}</span>
                          </div>
                        </div>

                        {/* Location Selection */}
                        {li.locationId ? (
                          <span style={{ fontSize: 11, color: "#6b7280" }}>{li.locationName ?? "Assigned location"}</span>
                        ) : (
                          <>
                            {li.locations.length > 1 && (
                              <select
                                value={receiveLocationEdits[li.id] ?? ""}
                                onChange={(e) => setReceiveLocationEdits((prev) => ({ ...prev, [li.id]: e.target.value }))}
                                style={{ width: "100%", border: "1px solid #d1d5db", borderRadius: 6, padding: "3px 6px", fontSize: 12 }}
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

                        {/* Discrepancy Status & Accept Breakdown or Report Button */}
                        {getRejectionTotal(rejectionEdits[li.id]) > 0 ? (
                          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", background: "#f0fdf4", border: "1px solid #bbf7d0", borderRadius: 6, padding: "3px 6px" }}>
                              <span style={{ fontSize: 11, color: "#166534", fontWeight: 700 }}>Accept:</span>
                              <span style={{ fontSize: 12, fontWeight: 800, color: "#15803d" }}>
                                {receiveEdits[li.id] ?? "0"} units
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() => setActiveDiscrepancyLine(li)}
                              style={{
                                background: "#fffbeb",
                                border: "1px solid #fde68a",
                                borderRadius: 5,
                                padding: "4px 6px",
                                fontSize: 11,
                                color: "#92400e",
                                fontWeight: 700,
                                cursor: "pointer",
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "space-between",
                              }}
                            >
                              <span>⚠️ {getRejectionTotal(rejectionEdits[li.id])} Issues</span>
                              <span style={{ textDecoration: "underline", fontSize: 10.5 }}>Edit ✏️</span>
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setActiveDiscrepancyLine(li)}
                            style={{
                              background: "#f8fafc",
                              border: "1px dashed #cbd5e1",
                              borderRadius: 6,
                              padding: "5px 8px",
                              fontSize: 11,
                              color: "#4f46e5",
                              fontWeight: 600,
                              cursor: "pointer",
                              textAlign: "center",
                              width: "100%",
                            }}
                          >
                            + Report Damage / Defect
                          </button>
                        )}
                      </div>
                    )}
                  </td>
                )}
              </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {isDraft ? (
        <div style={{ background: "#f8fafc", border: "1px solid #e2e8f0", borderRadius: 10, padding: "14px 16px", marginTop: 14, marginBottom: 20 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
            <span style={{ fontSize: 13, color: "#475569", fontWeight: 500 }}>
              Subtotal ({po.lineItems.length} item{po.lineItems.length !== 1 ? "s" : ""}):
            </span>
            <span style={{ fontSize: 13.5, fontWeight: 600, color: "#0f172a" }}>{formatMoney(draftSubtotal, po.currency ?? "USD")}</span>
          </div>

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8, gap: 12 }}>
            <label style={{ fontSize: 13, color: "#475569", display: "flex", alignItems: "center", gap: 5, fontWeight: 500 }}>
              <span>Discount Amount ({po.currency ?? "USD"}):</span>
            </label>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <input
                type="number"
                min={0}
                step={0.01}
                placeholder="0.00"
                value={discountAmount}
                onChange={(e) => setDiscountAmount(e.target.value)}
                style={{ width: 110, border: "1px solid #cbd5e1", borderRadius: 6, padding: "5px 8px", fontSize: 13, textAlign: "right", background: "#fff" }}
              />
              {parsedDraftDiscount > 0 && (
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

          {parsedDraftDiscount > 0 && (
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8, color: "#059669", fontSize: 12 }}>
              <span style={{ display: "flex", alignItems: "center", gap: 4 }}>
                <span>🏷️ Discount Applied</span>
                {draftSubtotal > 0 && (
                  <span style={{ fontSize: 11, color: "#065f46", background: "#d1fae5", padding: "1px 6px", borderRadius: 4, fontWeight: 600 }}>
                    {((parsedDraftDiscount / draftSubtotal) * 100).toFixed(1)}% off
                  </span>
                )}
              </span>
              <span style={{ fontWeight: 700 }}>-{formatMoney(parsedDraftDiscount, po.currency ?? "USD")}</span>
            </div>
          )}

          {/* Total Estimated Cost Row with Agreed Total Editor */}
          <div style={{ paddingTop: 10, borderTop: "1px solid #e2e8f0" }}>
            {!isEditingTargetTotal ? (
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <span style={{ fontWeight: 700, fontSize: 13.5, color: "#0f172a" }}>
                    Total Estimated Cost ({po.currency ?? "USD"}):
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setTargetTotalInput(draftNetTotal > 0 ? draftNetTotal.toFixed(2) : draftSubtotal.toFixed(2));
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
                <span style={{ color: "#1e40af", fontSize: 15.5, fontWeight: 700 }}>{formatMoney(draftNetTotal, po.currency ?? "USD")}</span>
              </div>
            ) : (
              <div style={{ background: "#eff6ff", border: "1px solid #bfdbfe", borderRadius: 8, padding: "10px 12px" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                  <label style={{ fontSize: 12, fontWeight: 700, color: "#1e3a8a", display: "flex", alignItems: "center", gap: 4 }}>
                    <span>🤝 Enter Agreed Supplier Total ({po.currency ?? "USD"}):</span>
                  </label>
                  <span style={{ fontSize: 11, color: "#2563eb", fontWeight: 500 }}>Auto-computes discount</span>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <div style={{ position: "relative", flex: 1 }}>
                    <span style={{ position: "absolute", left: 8, top: "50%", transform: "translateY(-50%)", fontSize: 12, color: "#64748b", fontWeight: 600 }}>
                      {po.currency ?? "USD"}
                    </span>
                    <input
                      type="number"
                      min={0}
                      step={0.01}
                      autoFocus
                      placeholder={draftSubtotal > 0 ? draftSubtotal.toFixed(2) : "0.00"}
                      value={targetTotalInput}
                      onChange={(e) => setTargetTotalInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          handleApplyTargetTotal();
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
                    onClick={handleApplyTargetTotal}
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
                  Subtotal is <strong>{formatMoney(draftSubtotal, po.currency ?? "USD")}</strong>. Entering a negotiated amount will automatically set the discount.
                </div>
              </div>
            )}
          </div>

          {isForeignCurrency && (
            <div style={{ marginTop: 10, padding: "8px 12px", background: "#ecfdf5", border: "1px solid #a7f3d0", borderRadius: 6 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 12, color: "#065f46" }}>
                <span style={{ fontWeight: 600 }}>Converted for Shopify ({po.shopCurrency}):</span>
                <span style={{ fontWeight: 700, fontSize: 13 }}>≈ {formatMoney(Math.ceil(draftNetTotal * (po.fxRate || 1) * 100) / 100, po.shopCurrency ?? "USD")}</span>
              </div>
              <div style={{ fontSize: 11, color: "#047857", marginTop: 3 }}>
                1 {po.currency} ≈ {(po.fxRate || 1).toFixed(4)} {po.shopCurrency} · Cost per item in Shopify will sync as {formatMoney(Math.ceil(draftNetTotal * (po.fxRate || 1) * 100) / 100, po.shopCurrency ?? "USD")}
              </div>
            </div>
          )}
        </div>
      ) : (
        <div style={{ marginBottom: 20 }}>
          <div style={{ display: "flex", alignItems: "baseline", gap: 10, marginBottom: 4, flexWrap: "wrap" }}>
            <span style={{ fontSize: 15, fontWeight: 700, color: "#111827" }}>
              Total: {po.totalCost != null ? formatMoney(po.totalCost, po.currency ?? "USD") : "—"}
            </span>
            {po.discountAmount != null && po.discountAmount > 0 && (
              <span style={{ fontSize: 12, color: "#059669", fontWeight: 600, background: "#d1fae5", padding: "2px 8px", borderRadius: 6 }}>
                Includes {formatMoney(po.discountAmount, po.currency ?? "USD")} discount
              </span>
            )}
            {isForeignCurrency && po.totalCost != null && (
              <span style={{ fontSize: 13, color: "#059669", fontWeight: 600 }}>
                (⇄ {formatMoney(Math.ceil(po.totalCost * (po.fxRate || 1) * 100) / 100, po.shopCurrency ?? "USD")} in {po.shopCurrency})
              </span>
            )}
          </div>
          {missingCostCount > 0 && (
            <p style={{ fontSize: 12, color: "#92400e", margin: 0 }}>
              Excludes {missingCostCount} item{missingCostCount !== 1 ? "s" : ""} with no unit cost set — the total above is incomplete.
            </p>
          )}
        </div>
      )}

      {/* Landed Cost & True COGS Calculator Card */}
      <div
        style={{
          background: "#f8fafc",
          border: "1px solid #e2e8f0",
          borderRadius: 10,
          padding: "16px",
          marginTop: 14,
          marginBottom: 20,
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            cursor: "pointer",
          }}
          onClick={() => setIsLandedCostOpen(!isLandedCostOpen)}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <span style={{ fontSize: 18 }}>🚢</span>
            <div>
              <span style={{ fontWeight: 700, fontSize: 14, color: "#0f172a" }}>
                Landed Cost & True COGS Allocation
              </span>
              <span style={{ display: "block", fontSize: 12, color: "#64748b", marginTop: 2 }}>
                Distribute freight shipping, customs duty & handling fees across items for accurate cost of goods sold.
              </span>
            </div>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            {totalLandedExtra > 0 && (
              <span
                style={{
                  fontSize: 12,
                  fontWeight: 700,
                  background: "#e0f2fe",
                  color: "#0369a1",
                  padding: "3px 8px",
                  borderRadius: 6,
                  border: "1px solid #bae6fd",
                }}
              >
                +{formatMoney(totalLandedExtra, po.currency ?? "USD")} Surcharge
              </span>
            )}
            <span style={{ fontSize: 13, color: "#64748b", fontWeight: 700 }}>
              {isLandedCostOpen ? "▲ Hide" : "▼ Expand"}
            </span>
          </div>
        </div>

        {isLandedCostOpen && (
          <div style={{ marginTop: 14, paddingTop: 14, borderTop: "1px solid #e2e8f0" }}>
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))",
                gap: 12,
                marginBottom: 14,
              }}
            >
              <div>
                <label style={{ display: "block", fontSize: 12, fontWeight: 600, color: "#475569", marginBottom: 4 }}>
                  Freight / Shipping ({po.currency ?? "USD"})
                </label>
                <input
                  type="number"
                  min={0}
                  step={0.01}
                  placeholder="0.00"
                  value={shippingCost}
                  onChange={(e) => setShippingCost(e.target.value)}
                  style={{
                    width: "100%",
                    border: "1px solid #cbd5e1",
                    borderRadius: 6,
                    padding: "6px 10px",
                    fontSize: 13,
                    background: "#fff",
                    boxSizing: "border-box",
                  }}
                />
              </div>
              <div>
                <label style={{ display: "block", fontSize: 12, fontWeight: 600, color: "#475569", marginBottom: 4 }}>
                  Customs Duty & Tariffs ({po.currency ?? "USD"})
                </label>
                <input
                  type="number"
                  min={0}
                  step={0.01}
                  placeholder="0.00"
                  value={customsDuty}
                  onChange={(e) => setCustomsDuty(e.target.value)}
                  style={{
                    width: "100%",
                    border: "1px solid #cbd5e1",
                    borderRadius: 6,
                    padding: "6px 10px",
                    fontSize: 13,
                    background: "#fff",
                    boxSizing: "border-box",
                  }}
                />
              </div>
              <div>
                <label style={{ display: "block", fontSize: 12, fontWeight: 600, color: "#475569", marginBottom: 4 }}>
                  Other Fees / Insurance ({po.currency ?? "USD"})
                </label>
                <input
                  type="number"
                  min={0}
                  step={0.01}
                  placeholder="0.00"
                  value={otherFees}
                  onChange={(e) => setOtherFees(e.target.value)}
                  style={{
                    width: "100%",
                    border: "1px solid #cbd5e1",
                    borderRadius: 6,
                    padding: "6px 10px",
                    fontSize: 13,
                    background: "#fff",
                    boxSizing: "border-box",
                  }}
                />
              </div>
              <div>
                <label style={{ display: "block", fontSize: 12, fontWeight: 600, color: "#475569", marginBottom: 4 }}>
                  Allocation Method
                </label>
                <select
                  value={landedCostAllocation}
                  onChange={(e) => setLandedCostAllocation(e.target.value as "value" | "quantity")}
                  style={{
                    width: "100%",
                    border: "1px solid #cbd5e1",
                    borderRadius: 6,
                    padding: "6px 10px",
                    fontSize: 13,
                    background: "#fff",
                    boxSizing: "border-box",
                  }}
                >
                  <option value="value">By Value (Proportional to price)</option>
                  <option value="quantity">By Quantity (Equal fee per unit)</option>
                </select>
              </div>
            </div>

            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                flexWrap: "wrap",
                gap: 10,
                background: "#fff",
                border: "1px solid #e2e8f0",
                borderRadius: 8,
                padding: "10px 14px",
              }}
            >
              <div style={{ fontSize: 12.5, color: "#334155" }}>
                <span>
                  Total Extra Surcharges: <strong>{formatMoney(totalLandedExtra, po.currency ?? "USD")}</strong>
                </span>
                <span style={{ margin: "0 8px", color: "#cbd5e1" }}>•</span>
                <span>
                  Method: <strong>{landedCostAllocation === "value" ? "Value Proportional" : "Quantity Equal"}</strong>
                </span>
              </div>
              <button
                type="button"
                disabled={actionFetcher.state === "submitting"}
                onClick={handleSaveLandedCost}
                style={{
                  background: "#0284c7",
                  color: "#fff",
                  border: "none",
                  borderRadius: 6,
                  padding: "7px 16px",
                  fontSize: 12.5,
                  fontWeight: 600,
                  cursor: actionFetcher.state === "submitting" ? "not-allowed" : "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6,
                  boxShadow: "0 1px 2px rgba(0,0,0,0.05)",
                }}
              >
                {actionFetcher.state === "submitting" ? "Allocating…" : "Save & Allocate Landed Cost"}
              </button>
            </div>
            {actionFetcher.data?.intent === "update_landed_cost" && (
              <div style={{ marginTop: 8, fontSize: 12, color: actionFetcher.data.success ? "#059669" : "#b91c1c", fontWeight: 600 }}>
                {actionFetcher.data.message || (actionFetcher.data.success ? "Landed cost allocated successfully." : actionFetcher.data.error)}
              </div>
            )}
          </div>
        )}
      </div>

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
          {(() => {
            const totalRejectedInPo = po.lineItems.reduce((sum, li) => sum + (li.quantityRejected ?? 0), 0);
            const estimatedLossInPo = po.lineItems.reduce((sum, li) => sum + (li.quantityRejected ?? 0) * (li.unitCost ?? 0), 0);
            const claimStatus = po.claimResolution?.status || "pending";
            const isReplacementDone = claimStatus === "replacement_expected" && po.claimResolution?.replacement?.status === "fully_received";
            const hasResolution = po.claimResolution?.status && po.claimResolution.status !== "pending";
            const isResolutionCompleted = isReplacementDone || claimStatus === "refund_settled" || claimStatus === "loss_absorbed";

            return (
              <>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 10 }}>
                  <div>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <span style={{ fontSize: 16 }}>⚖️</span>
                      <span style={{ fontSize: 14, fontWeight: 700, color: "#92400e" }}>
                        Discrepancies & Supplier Claim Resolution
                      </span>

                      {/* Claim Status Badge */}
                      {isReplacementDone ? (
                        <span
                          style={{
                            background: "#dcfce7",
                            color: "#15803d",
                            border: "1px solid #bbf7d0",
                            padding: "2px 10px",
                            borderRadius: 12,
                            fontSize: 11.5,
                            fontWeight: 700,
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 4,
                          }}
                        >
                          ✅ Resolution Completed: Replacement Received & Synced ({po.claimResolution?.replacement?.receivedUnits ?? totalRejectedInPo} units)
                        </span>
                      ) : claimStatus === "replacement_expected" ? (
                        <span
                          style={{
                            background: "#eff6ff",
                            color: "#1d4ed8",
                            border: "1px solid #bfdbfe",
                            padding: "2px 10px",
                            borderRadius: 12,
                            fontSize: 11.5,
                            fontWeight: 700,
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 4,
                          }}
                        >
                          🚚 Resolution Claimed: Replacement Expected ({po.claimResolution?.replacement?.expectedUnits ?? totalRejectedInPo} units)
                        </span>
                      ) : claimStatus === "refund_settled" ? (
                        <span
                          style={{
                            background: "#dcfce7",
                            color: "#15803d",
                            border: "1px solid #bbf7d0",
                            padding: "2px 10px",
                            borderRadius: 12,
                            fontSize: 11.5,
                            fontWeight: 700,
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 4,
                          }}
                        >
                          💵 Resolution Claimed: Refund Settled ({formatMoney(po.claimResolution?.refund?.amount ?? estimatedLossInPo, po.currency ?? "USD")})
                        </span>
                      ) : claimStatus === "loss_absorbed" ? (
                        <span
                          style={{
                            background: "#f1f5f9",
                            color: "#475569",
                            border: "1px solid #cbd5e1",
                            padding: "2px 10px",
                            borderRadius: 12,
                            fontSize: 11.5,
                            fontWeight: 700,
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 4,
                          }}
                        >
                          📁 Resolution Claimed: Loss Absorbed / Written Off
                        </span>
                      ) : (
                        <span
                          style={{
                            background: "#fef3c7",
                            color: "#b45309",
                            border: "1px solid #fde68a",
                            padding: "2px 10px",
                            borderRadius: 12,
                            fontSize: 11.5,
                            fontWeight: 700,
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 4,
                          }}
                        >
                          ⏳ Awaiting Claim Resolution
                        </span>
                      )}
                    </div>

                    <p style={{ margin: "4px 0 0", fontSize: 12.5, color: "#78350f" }}>
                      Total Discrepancies: <strong>{totalRejectedInPo} units</strong> ({formatMoney(estimatedLossInPo, po.currency ?? "USD")}) • Excluded from sellable inventory.
                    </p>
                  </div>

                  {!isResolutionCompleted && (
                    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      {/* Direct Inbound Receive Replacement Button */}
                      {claimStatus === "replacement_expected" && !isReplacementDone && (
                        <button
                          type="button"
                          disabled={actionFetcher.state !== "idle"}
                          onClick={() => {
                            const units = po.claimResolution?.replacement?.expectedUnits ?? totalRejectedInPo;
                            if (window.confirm(`Mark ${units} replacement units as arrived and sync directly into Shopify stock?`)) {
                              actionFetcher.submit({ intent: "receive_replacement" }, { method: "post" });
                            }
                          }}
                          style={{
                            padding: "6px 14px",
                            background: "#16a34a",
                            border: "none",
                            borderRadius: 6,
                            color: "#ffffff",
                            fontSize: 12.5,
                            fontWeight: 700,
                            cursor: actionFetcher.state !== "idle" ? "not-allowed" : "pointer",
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 6,
                            boxShadow: "0 1px 2px rgba(22, 163, 74, 0.25)",
                          }}
                        >
                          <span>📦</span>
                          <span>
                            {actionFetcher.state !== "idle" && actionFetcher.formData?.get("intent") === "receive_replacement"
                              ? "Syncing Stock…"
                              : "Mark Replacement Received & Sync Stock"}
                          </span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => setIsClaimResolutionModalOpen(true)}
                        style={{
                          padding: "6px 12px",
                          background: "#2563eb",
                          border: "none",
                          borderRadius: 6,
                          color: "#ffffff",
                          fontSize: 12.5,
                          fontWeight: 600,
                          cursor: "pointer",
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 5,
                          boxShadow: "0 1px 2px rgba(37, 99, 235, 0.2)",
                        }}
                      >
                        <span>⚙️</span>
                        <span>{hasResolution ? "Update Resolution" : "Claim Resolution"}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setIsDiscrepancyReportModalOpen(true)}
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
                        <span>📄</span>
                        <span>View Report</span>
                      </button>
                    </div>
                  )}
                </div>

                {/* Claim Detail Strip */}
                {claimStatus === "replacement_expected" && (
                  <div
                    style={{
                      marginTop: 12,
                      padding: "10px 12px",
                      background: isReplacementDone ? "#f0fdf4" : "#eff6ff",
                      border: isReplacementDone ? "1px solid #bbf7d0" : "1px solid #bfdbfe",
                      borderRadius: 6,
                      fontSize: 12,
                      color: isReplacementDone ? "#166534" : "#1e3a8a",
                    }}
                  >
                    <strong>Replacement Tracker:</strong> {isReplacementDone ? "Replacement delivery completed and synced." : `Expecting ${po.claimResolution?.replacement?.expectedUnits ?? totalRejectedInPo} units.`}
                    {po.claimResolution?.replacement?.carrier ? ` Carrier: ${po.claimResolution.replacement.carrier}` : ""}
                    {po.claimResolution?.replacement?.trackingNumber ? ` (Trk: ${po.claimResolution.replacement.trackingNumber})` : ""}
                    {po.claimResolution?.replacement?.expectedArrivalAt ? ` • ETA: ${po.claimResolution.replacement.expectedArrivalAt}` : ""}
                    {po.claimResolution?.resolutionNote ? ` • Note: ${po.claimResolution.resolutionNote}` : ""}
                  </div>
                )}

                {claimStatus === "refund_settled" && (
                  <div
                    style={{
                      marginTop: 12,
                      padding: "10px 12px",
                      background: "#f0fdf4",
                      border: "1px solid #bbf7d0",
                      borderRadius: 6,
                      fontSize: 12,
                      color: "#166534",
                    }}
                  >
                    <strong>Claim Settled:</strong> Vendor issued {po.claimResolution?.refund?.type === "cash_refund" ? "cash/bank refund" : "credit note"} of{" "}
                    <strong>{formatMoney(po.claimResolution?.refund?.amount ?? estimatedLossInPo, po.currency ?? "USD")}</strong>
                    {po.claimResolution?.refund?.referenceNumber ? ` (Ref: ${po.claimResolution.refund.referenceNumber})` : ""}
                    {po.claimResolution?.refund?.settledAt ? ` on ${new Date(po.claimResolution.refund.settledAt).toLocaleDateString()}` : ""}
                    {po.claimResolution?.resolutionNote ? ` • Note: ${po.claimResolution.resolutionNote}` : ""}
                  </div>
                )}

                {claimStatus === "loss_absorbed" && (
                  <div
                    style={{
                      marginTop: 12,
                      padding: "10px 12px",
                      background: "#f8fafc",
                      border: "1px solid #e2e8f0",
                      borderRadius: 6,
                      fontSize: 12,
                      color: "#475569",
                    }}
                  >
                    <strong>Claim Closed (Loss Absorbed):</strong> Loss absorbed by store without vendor reimbursement.
                    {po.claimResolution?.resolutionNote ? ` Note: ${po.claimResolution.resolutionNote}` : ""}
                  </div>
                )}
              </>
            );
          })()}
        </div>
      )}

      {/* Receiving History & Goods Receipt Notes (GRN) Timeline */}
      {po.receiptHistory && po.receiptHistory.length > 0 && (
        <div
          style={{
            background: "#fff",
            border: "1px solid #e2e8f0",
            borderRadius: 10,
            padding: "16px 18px",
            marginBottom: 20,
            boxShadow: "0 1px 3px rgba(0,0,0,0.04)",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 14, flexWrap: "wrap", gap: 8 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span style={{ fontSize: 18 }}>📦</span>
              <h3 style={{ fontSize: 14, fontWeight: 700, color: "#0f172a", margin: 0 }}>
                Receiving History & Goods Receipt Notes ({po.receiptHistory.length} Batch{po.receiptHistory.length > 1 ? "es" : ""})
              </h3>
            </div>
            <span style={{ fontSize: 12, color: "#64748b" }}>
              Official audit timeline of each inbound shipment with printable GRN vouchers
            </span>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {po.receiptHistory.map((receipt, idx) => {
              const formattedDate = new Date(receipt.receivedAt).toLocaleDateString("en-US", {
                month: "short",
                day: "numeric",
                year: "numeric",
                hour: "2-digit",
                minute: "2-digit",
              });

              const hoursSinceReceipt = (Date.now() - new Date(receipt.receivedAt).getTime()) / (1000 * 60 * 60);
              const isRecountOpen = hoursSinceReceipt <= 48;
              const hoursRemaining = Math.max(0, Math.ceil(48 - hoursSinceReceipt));

              return (
                <div
                  key={receipt.id || idx}
                  style={{
                    background: "#f8fafc",
                    border: "1px solid #e2e8f0",
                    borderRadius: 8,
                    padding: "12px 14px",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    flexWrap: "wrap",
                    gap: 12,
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
                    <div
                      style={{
                        background: "#eff6ff",
                        color: "#1d4ed8",
                        border: "1px solid #bfdbfe",
                        borderRadius: 6,
                        padding: "3px 8px",
                        fontSize: 12,
                        fontWeight: 700,
                        fontFamily: "monospace, Courier, monospace",
                      }}
                    >
                      {receipt.grnNumber}
                    </div>

                    <div>
                      <div style={{ fontSize: 13, fontWeight: 700, color: "#0f172a" }}>
                        Batch #{receipt.receiptNumber} • Received {receipt.totalUnitsReceived} unit{receipt.totalUnitsReceived === 1 ? "" : "s"}
                      </div>
                      <div style={{ fontSize: 11.5, color: "#64748b", marginTop: 2 }}>
                        {formattedDate} • by {receipt.receivedBy || "Warehouse Staff"}
                        {receipt.items && receipt.items.length > 0 && ` • ${receipt.items.length} SKU${receipt.items.length > 1 ? "s" : ""}`}
                      </div>
                    </div>

                    {receipt.totalUnitsRejected > 0 && (
                      <span
                        style={{
                          background: "#fee2e2",
                          color: "#991b1b",
                          border: "1px solid #fca5a5",
                          borderRadius: 12,
                          padding: "2px 8px",
                          fontSize: 11,
                          fontWeight: 700,
                        }}
                      >
                        ⚠️ {receipt.totalUnitsRejected} Damaged/Rejected
                      </span>
                    )}

                    {isRecountOpen ? (
                      <span
                        style={{
                          background: "#eff6ff",
                          color: "#1d4ed8",
                          border: "1px solid #bfdbfe",
                          borderRadius: 12,
                          padding: "2px 8px",
                          fontSize: 11,
                          fontWeight: 600,
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 4,
                        }}
                        title={`Inspection & Recount window: open for another ${hoursRemaining} hours`}
                      >
                        ⏱️ {hoursRemaining}h recount window
                      </span>
                    ) : (
                      <span
                        style={{
                          background: "#f1f5f9",
                          color: "#64748b",
                          border: "1px solid #e2e8f0",
                          borderRadius: 12,
                          padding: "2px 8px",
                          fontSize: 11,
                          fontWeight: 600,
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 4,
                        }}
                        title="Audit locked: 48 hours have passed since shipment receipt"
                      >
                        🔒 Locked (48h audit window closed)
                      </span>
                    )}
                  </div>

                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    {isRecountOpen ? (
                      <button
                        type="button"
                        onClick={() => handleAdjustBatch(receipt)}
                        style={{
                          background: "#eff6ff",
                          border: "1px solid #bfdbfe",
                          color: "#1d4ed8",
                          borderRadius: 6,
                          padding: "5px 11px",
                          fontSize: 12,
                          fontWeight: 600,
                          cursor: "pointer",
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 5,
                          boxShadow: "0 1px 2px rgba(29, 78, 216, 0.06)",
                        }}
                        title={`Adjust accepted & damaged counts for this batch (${hoursRemaining}h remaining in 48h audit window)`}
                      >
                        <span>✏️</span>
                        <span>Adjust Count</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled
                        style={{
                          background: "#f8fafc",
                          border: "1px solid #e2e8f0",
                          color: "#94a3b8",
                          borderRadius: 6,
                          padding: "5px 11px",
                          fontSize: 12,
                          fontWeight: 600,
                          cursor: "not-allowed",
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 5,
                          opacity: 0.7,
                        }}
                        title="The 48-hour adjustment window has expired to protect inventory audit integrity."
                      >
                        <span>🔒</span>
                        <span>Locked</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setSelectedGrnReceipt(receipt)}
                      style={{
                        background: "#fff",
                        border: "1px solid #cbd5e1",
                        color: "#1e293b",
                        borderRadius: 6,
                        padding: "5px 11px",
                        fontSize: 12,
                        fontWeight: 600,
                        cursor: "pointer",
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 5,
                        boxShadow: "0 1px 2px rgba(0,0,0,0.03)",
                      }}
                    >
                      <span>📄</span>
                      <span>View GRN</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedGrnReceipt(receipt);
                        setAutoPrintGrn(true);
                      }}
                      style={{
                        background: "#f1f5f9",
                        border: "1px solid #cbd5e1",
                        color: "#475569",
                        borderRadius: 6,
                        padding: "5px 10px",
                        fontSize: 12,
                        fontWeight: 600,
                        cursor: "pointer",
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 4,
                      }}
                      title="Direct print Goods Receipt Note"
                    >
                      <span>🖨️</span>
                      <span>Print</span>
                    </button>
                  </div>
                </div>
              );
            })}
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
                  discountAmount,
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
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <label
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                fontSize: 12.5,
                fontWeight: 600,
                color: "#1e293b",
                cursor: "pointer",
                userSelect: "none",
                background: "#f1f5f9",
                padding: "6px 10px",
                borderRadius: 6,
                border: "1px solid #cbd5e1",
              }}
              title="When checked, Stockly automatically updates Shopify's Cost per item field for each received variant to match its true Landed Cost (or invoice unit cost)."
            >
              <input
                type="checkbox"
                checked={syncLandedCost}
                onChange={(e) => setSyncLandedCost(e.target.checked)}
                style={{ cursor: "pointer", accentColor: "#2563eb" }}
              />
              <span>Sync Landed Cost to Shopify</span>
            </label>
            <button
              type="button" disabled={busy || receiveLocationMissing}
              onClick={() => {
                const receipts = buildReceiptDrafts(po.lineItems, receiveEdits, receiveLocationEdits, rejectionEdits);
                if (receipts.length === 0) return;
                actionFetcher.submit(
                  {
                    intent: "receive_items",
                    receipts: JSON.stringify(receipts),
                    syncCostsToShopify: String(syncLandedCost),
                  },
                  { method: "post" },
                );
              }}
              style={btnStyle(busy || receiveLocationMissing, "#059669", "#fff")}
              title={receiveLocationMissing ? "Choose a location for every item you're receiving." : undefined}
            >
              {busy && actionFetcher.formData?.get("intent") === "receive_items" ? "Receiving…" : "Receive Items"}
            </button>
          </div>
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
        {(po.status === "partially_received" || po.status === "received") && (
          <button
            type="button"
            onClick={() => setIsPrintLabelsModalOpen(true)}
            style={btnStyle(false, "#fff", "#1e293b", "1px solid #cbd5e1")}
            title="Print scannable barcode labels and stickers for warehouse items"
          >
            🏷️ Print Labels
          </button>
        )}
      </div>

      {activeDiscrepancyLine && (
        <LineDiscrepancyModal
          isOpen={!!activeDiscrepancyLine}
          onClose={() => setActiveDiscrepancyLine(null)}
          itemTitle={activeDiscrepancyLine.productTitle || "Product"}
          itemSubtitle={activeDiscrepancyLine.variantTitle}
          sku={activeDiscrepancyLine.sku}
          imageUrl={activeDiscrepancyLine.imageUrl}
          lineItemId={activeDiscrepancyLine.id}
          purchaseOrderId={po.id}
          poNumber={String(po.poNumber)}
          isPlatformOrder={po.orderType === "platform" || !!po.platformName || !!activeDiscrepancyLine.supplierUrl}
          platformName={
            po.platformName ||
            (activeDiscrepancyLine.supplierUrl ? cleanPlatformUrl(activeDiscrepancyLine.supplierUrl).platformLabel : undefined)
          }
          platformUrl={activeDiscrepancyLine.supplierUrl || po.platformUrl}
          platformOrderId={po.platformOrderId}
          supplierName={po.supplier?.name}
          supplierEmail={po.supplier?.email}
          arrivalQuantity={
            arrivalEdits[activeDiscrepancyLine.id] !== undefined && arrivalEdits[activeDiscrepancyLine.id].trim() !== ""
              ? Math.max(0, parseInt(arrivalEdits[activeDiscrepancyLine.id], 10) || 0)
              : remainingToReceive(activeDiscrepancyLine)
          }
          initialDiscrepancies={rejectionEdits[activeDiscrepancyLine.id]}
          onSave={(discrepancy, autoAccepted) => {
            setRejectionEdits((prev) => ({ ...prev, [activeDiscrepancyLine.id]: discrepancy }));
            setReceiveEdits((prev) => ({ ...prev, [activeDiscrepancyLine.id]: String(autoAccepted) }));
          }}
        />
      )}

      {/* Barcode Labels & Sticker Printing Modal */}
      {isPrintLabelsModalOpen && (
        <PrintBarcodeLabelsModal
          isOpen={isPrintLabelsModalOpen}
          onClose={() => setIsPrintLabelsModalOpen(false)}
          poNumber={po.poNumber}
          currency={po.currency ?? "USD"}
          lineItems={po.lineItems.map((li) => ({
            id: li.id,
            variantId: li.variantId,
            productTitle: li.productTitle,
            variantTitle: li.variantTitle,
            sku: li.sku,
            price: li.price,
            quantityOrdered: li.quantityOrdered,
            quantityReceived: li.quantityReceived,
          }))}
        />
      )}

      {/* Discrepancy Claim Resolution Modal */}
      {isClaimResolutionModalOpen && (
        <ClaimResolutionModal
          isOpen={isClaimResolutionModalOpen}
          onClose={() => setIsClaimResolutionModalOpen(false)}
          poNumber={po.poNumber}
          totalRejectedUnits={po.lineItems.reduce((sum, li) => sum + (li.quantityRejected ?? 0), 0)}
          estimatedLossAmount={po.lineItems.reduce((sum, li) => sum + (li.quantityRejected ?? 0) * (li.unitCost ?? 0), 0)}
          currency={po.currency ?? "USD"}
          existingResolution={po.claimResolution}
        />
      )}

      {/* Discrepancy & Inspection Claim Report Modal */}
      {isDiscrepancyReportModalOpen && (
        <DiscrepancyReportModal
          isOpen={isDiscrepancyReportModalOpen}
          onClose={() => setIsDiscrepancyReportModalOpen(false)}
          po={po}
        />
      )}

      {/* Goods Receipt Note (GRN) Modal */}
      {selectedGrnReceipt && (
        <GoodsReceiptNoteModal
          isOpen={!!selectedGrnReceipt}
          onClose={() => {
            setSelectedGrnReceipt(null);
            setAutoPrintGrn(false);
          }}
          receipt={selectedGrnReceipt}
          poNumber={po.poNumber}
          currency={po.currency ?? "USD"}
          supplier={po.supplier}
          shipTo={po.shipTo}
          buyerName={po.buyer?.name || buyer?.name}
          buyerEmail={po.buyer?.email || buyer?.email}
          buyerPhone={po.buyer?.phone || buyer?.phone}
          autoPrint={autoPrintGrn}
        />
      )}

      {/* Batch Item Selector Modal (When a batch has multiple line items) */}
      {batchToSelectLineItem && (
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
            if (e.target === e.currentTarget) setBatchToSelectLineItem(null);
          }}
        >
          <div
            style={{
              background: "#fff",
              borderRadius: 12,
              boxShadow: "0 20px 25px -5px rgba(0, 0, 0, 0.2)",
              width: "100%",
              maxWidth: 520,
              display: "flex",
              flexDirection: "column",
              overflow: "hidden",
              border: "1px solid #e2e8f0",
            }}
          >
            <div
              style={{
                padding: "14px 20px",
                borderBottom: "1px solid #e2e8f0",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                background: "#f8fafc",
              }}
            >
              <div>
                <h3 style={{ fontSize: 15, fontWeight: 700, color: "#0f172a", margin: 0 }}>
                  Select Item to Adjust in Batch #{batchToSelectLineItem.receiptNumber}
                </h3>
                <div style={{ fontSize: 12, color: "#64748b", marginTop: 2 }}>
                  {batchToSelectLineItem.grnNumber} • Choose which product count to correct
                </div>
              </div>
              <button
                type="button"
                onClick={() => setBatchToSelectLineItem(null)}
                style={{ background: "none", border: "none", fontSize: 18, color: "#64748b", cursor: "pointer" }}
              >
                ✕
              </button>
            </div>
            <div style={{ padding: "16px 20px", display: "flex", flexDirection: "column", gap: 10, maxHeight: "60vh", overflowY: "auto" }}>
              {batchToSelectLineItem.items.map((item) => {
                const targetLine = po.lineItems.find((l) => l.id === item.lineItemId);
                return (
                  <div
                    key={item.lineItemId}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      padding: "10px 12px",
                      borderRadius: 8,
                      border: "1px solid #e2e8f0",
                      background: "#f8fafc",
                    }}
                  >
                    <div>
                      <div style={{ fontSize: 13, fontWeight: 700, color: "#0f172a" }}>
                        {item.productTitle}
                      </div>
                      <div style={{ fontSize: 11.5, color: "#64748b", marginTop: 2 }}>
                        SKU: <strong>{item.sku || "N/A"}</strong> • Recv: {item.quantityReceived} accepted
                        {item.quantityRejected > 0 && ` • ⚠️ ${item.quantityRejected} rejected`}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={!targetLine}
                      onClick={() => {
                        if (targetLine) {
                          setSelectedBatchContext({
                            batchNumber: batchToSelectLineItem.receiptNumber,
                            grnNumber: batchToSelectLineItem.grnNumber,
                          });
                          setAdjustingLineItem(targetLine);
                          setBatchToSelectLineItem(null);
                        }
                      }}
                      style={{
                        background: "#2563eb",
                        color: "#fff",
                        border: "none",
                        borderRadius: 6,
                        padding: "5px 12px",
                        fontSize: 12,
                        fontWeight: 600,
                        cursor: "pointer",
                      }}
                    >
                      Adjust
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Post-Receive Stock & Discrepancy Adjustment Modal */}
      {adjustingLineItem && (
        <AdjustReceivedModal
          isOpen={!!adjustingLineItem}
          onClose={() => {
            setAdjustingLineItem(null);
            setSelectedBatchContext(null);
          }}
          lineItem={{
            id: adjustingLineItem.id,
            productTitle: adjustingLineItem.productTitle,
            variantTitle: adjustingLineItem.variantTitle,
            sku: adjustingLineItem.sku,
            imageUrl: adjustingLineItem.imageUrl,
            quantityOrdered: adjustingLineItem.quantityOrdered,
            quantityReceived: adjustingLineItem.quantityReceived,
            quantityDamaged: adjustingLineItem.quantityDamaged,
            quantityDefective: adjustingLineItem.quantityDefective,
            quantityWrongItem: adjustingLineItem.quantityWrongItem,
            quantityMissing: adjustingLineItem.quantityMissing,
            quantityRejected: adjustingLineItem.quantityRejected,
            rejectionNote: adjustingLineItem.rejectionNote,
            locationName: adjustingLineItem.locationName,
          }}
          poNumber={po.poNumber}
          batchInfo={selectedBatchContext}
        />
      )}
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
