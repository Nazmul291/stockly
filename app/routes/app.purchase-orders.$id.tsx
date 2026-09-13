import type { LoaderFunctionArgs, ActionFunctionArgs, HeadersFunction } from "react-router";
import { useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { getCachedSession, getCachedShopAddress, getCachedShopEmail, getCachedShopName, invalidateShopCache } from "../lib/shop-cache.server";
import { canUseFeature } from "../lib/plan-limits";
import { sendPurchaseOrderEmail, sendDiscrepancyClaimEmail, sendFullDiscrepancyReportEmail } from "../lib/notifications";
import { receivePurchaseOrderItems, getVariantLocationsForPicker, getVariantPricing, type VariantLocationLevel, sanitizeQuantity, sanitizeUnitCost, adjustPurchaseOrderLineReceipt, receivePurchaseOrderReplacements } from "../lib/purchase-order.server";
import { PurchaseOrderDetail, type PurchaseOrderDetailData } from "../components/purchase-orders/PurchaseOrderDetail";
import { canReceive as canReceiveStatus, canSendToSupplier } from "../lib/purchase-order-status";
import { confirmationState, setConfirmedByMerchant } from "../lib/po-confirm.server";
import { getShopBaseCurrency, getExchangeRates } from "../lib/currency-exchange.server";
import { calculateLandedCostAllocation } from "../lib/landed-cost";
import type { PurchaseOrderReceiptLog } from "../lib/purchase-order-receive";

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { admin, session } = await authenticate.admin(request);
  const shop = session.shop;
  const storeSession = await getCachedSession(shop);
  const plan = storeSession?.plan ?? null;

  if (!canUseFeature(plan, "purchaseOrders")) {
    throw new Response("Purchase orders are an Enterprise plan feature.", { status: 403 });
  }

  const po = await prisma.purchaseOrder.findFirst({
    where: { id: params.id, shop },
    include: { supplier: true, lineItems: { orderBy: { createdAt: "asc" } } },
  });
  if (!po) throw new Response("Not Found", { status: 404 });

  // Only fetched once receiving is actually possible — a draft/received/
  // cancelled PO has no use for location data, so this skips the extra
  // Shopify call entirely for those.
  const canReceive = canReceiveStatus(po.status);
  const poCurrency = po.currency || po.supplier?.currency || "USD";
  const shopifyVariantIds = po.lineItems.filter((li) => li.variantId > 0n).map((li) => li.variantId);
  const [locationsByVariant, variantPricing, buyerName, buyerEmail, buyerAddress, shopCurrency, rates, trackingRows] = await Promise.all([
    canReceive && shopifyVariantIds.length > 0
      ? getVariantLocationsForPicker(admin, shopifyVariantIds).catch(() => new Map<string, VariantLocationLevel[]>())
      : Promise.resolve(new Map<string, VariantLocationLevel[]>()),
    shopifyVariantIds.length > 0
      ? getVariantPricing(admin, shopifyVariantIds).catch(() => new Map())
      : Promise.resolve(new Map()),
    getCachedShopName(shop).catch(() => null),
    getCachedShopEmail(shop).catch(() => null),
    getCachedShopAddress(shop).catch(() => null),
    getShopBaseCurrency(admin, shop).catch(() => "USD"),
    getExchangeRates(poCurrency).catch(() => ({} as Record<string, number>)),
    shopifyVariantIds.length > 0
      ? prisma.inventoryTracking.findMany({
          where: { shop, variantId: { in: shopifyVariantIds } },
          select: { variantId: true, imageUrl: true },
        }).catch(() => [])
      : Promise.resolve([]),
  ]);
  const fxRate = rates[shopCurrency] || 1;
  const trackingMap = new Map(trackingRows.map((r) => [r.variantId.toString(), r.imageUrl]));

  const parsedReceiptHistory: PurchaseOrderReceiptLog[] = Array.isArray(po.receiptHistory)
    ? (po.receiptHistory as unknown as PurchaseOrderReceiptLog[])
    : [];

  const totalReceivedInPo = po.lineItems.reduce((acc, li) => acc + li.quantityReceived, 0);
  const totalRejectedInPo = po.lineItems.reduce((acc, li) => acc + (li.quantityRejected ?? 0), 0);

  const receiptHistory: PurchaseOrderReceiptLog[] =
    parsedReceiptHistory.length > 0
      ? parsedReceiptHistory
      : totalReceivedInPo > 0 || totalRejectedInPo > 0
      ? [
          {
            id: `legacy_rcpt_${po.id}`,
            receiptNumber: 1,
            grnNumber: `GRN-${po.poNumber}-01`,
            receivedAt: (po.receivedAt || po.updatedAt).toISOString(),
            receivedBy: "Store Staff",
            note: "Initial receiving batch",
            totalUnitsReceived: totalReceivedInPo,
            totalUnitsDamaged: po.lineItems.reduce((acc, li) => acc + (li.quantityDamaged ?? 0), 0),
            totalUnitsRejected: totalRejectedInPo,
            items: po.lineItems
              .filter((li) => li.quantityReceived > 0 || (li.quantityRejected ?? 0) > 0)
              .map((li) => ({
                lineItemId: li.id,
                productId: li.productId ? String(li.productId) : null,
                variantId: li.variantId ? String(li.variantId) : null,
                productTitle: li.productTitle,
                variantTitle: li.variantTitle,
                sku: li.sku,
                quantityReceived: li.quantityReceived,
                quantityDamaged: li.quantityDamaged ?? 0,
                quantityDefective: li.quantityDefective ?? 0,
                quantityWrongItem: li.quantityWrongItem ?? 0,
                quantityMissing: li.quantityMissing ?? 0,
                quantityRejected: li.quantityRejected ?? 0,
                rejectionNote: li.rejectionNote,
                locationId: li.locationId,
                locationName: li.locationName,
                unitCost: li.unitCost,
              })),
          },
        ]
      : [];

  const data: PurchaseOrderDetailData = {
    id: po.id,
    poNumber: po.poNumber,
    status: po.status,
    orderType: po.orderType ?? "direct",
    currency: poCurrency,
    shopCurrency,
    fxRate,
    platformName: po.platformName,
    platformUrl: po.platformUrl,
    platformOrderId: po.platformOrderId,
    receiptHistory,
    claimResolution: (po.claimResolution as any) || null,
    buyer: {
      name: buyerName ?? shop.replace('.myshopify.com', ''),
      email: buyerEmail,
      ...(buyerAddress ?? {}),
    },
    trackingNumber: po.trackingNumber,
    trackingUrl: po.trackingUrl,
    carrier: po.carrier,
    totalCost: po.totalCost,
    discountAmount: po.discountAmount,
    shippingCost: po.shippingCost,
    customsDuty: po.customsDuty,
    otherFees: po.otherFees,
    landedCostAllocation: po.landedCostAllocation,
    referenceNumber: po.referenceNumber,
    supplierNote: po.supplierNote,
    terms: po.terms,
    tags: po.tags,
    sentToSupplierAt: po.sentToSupplierAt?.toISOString() ?? null,
    orderedAt: po.orderedAt?.toISOString() ?? null,
    confirmedAt: po.confirmedAt?.toISOString() ?? null,
    confirmedByEmail: po.confirmedByEmail,
    confirmationExpiresAt: po.confirmationExpiresAt?.toISOString() ?? null,
    confirmationState: confirmationState(po),
    shipTo: {
      locationId: po.shipToLocationId,
      name: po.shipToName,
      contactName: po.shipToContactName,
      phone: po.shipToPhone,
      address1: po.shipToAddress1,
      address2: po.shipToAddress2,
      city: po.shipToCity,
      province: po.shipToProvince,
      zip: po.shipToZip,
      country: po.shipToCountry,
    },
    receivedAt: po.receivedAt?.toISOString() ?? null,
    createdAt: po.createdAt.toISOString(),
    supplier: po.supplier ? {
      id: po.supplier.id,
      name: po.supplier.name,
      email: po.supplier.email,
      phone: po.supplier.phone,
      contactName: po.supplier.contactName,
      website: po.supplier.website,
      address1: po.supplier.address1,
      address2: po.supplier.address2,
      city: po.supplier.city,
      province: po.supplier.province,
      zip: po.supplier.zip,
      country: po.supplier.country,
      paymentTerms: po.supplier.paymentTerms,
      currency: po.supplier.currency,
      minOrderQuantity: po.supplier.minOrderQuantity,
      minOrderValue: po.supplier.minOrderValue,
    } : null,
    lineItems: po.lineItems.map((li) => {
      const vp = variantPricing.get(li.variantId.toString());
      const trackingImg = trackingMap.get(li.variantId.toString());
      const imageUrl = li.imageUrl || vp?.imageUrl || trackingImg || null;
      return {
        id: li.id,
        variantId: li.variantId.toString(),
        productTitle: li.productTitle,
        variantTitle: li.variantTitle,
        sku: li.sku ?? vp?.sku ?? null,
        price: vp?.price ?? null,
        compareAtPrice: vp?.compareAtPrice ?? null,
        imageUrl,
        quantityOrdered: li.quantityOrdered,
        quantityReceived: li.quantityReceived,
        quantityDamaged: li.quantityDamaged,
        quantityDefective: li.quantityDefective,
        quantityWrongItem: li.quantityWrongItem,
        quantityMissing: li.quantityMissing,
        quantityRejected: li.quantityRejected,
        rejectionNote: li.rejectionNote,
        unitCost: li.unitCost,
        allocatedLandedCost: li.allocatedLandedCost,
        landedUnitCost: li.landedUnitCost,
        supplierUrl: li.supplierUrl ?? null,
        locationId: li.locationId,
        locationName: li.locationName,
        locations: (locationsByVariant.get(li.variantId.toString()) ?? []).map((l) => ({
          id: l.locationId,
          name: l.locationName,
          available: l.available,
        })),
      };
    }),
  };

  return { po: data, buyer: { name: buyerName ?? shop.replace('.myshopify.com', ''), email: buyerEmail, ...(buyerAddress ?? {}) } };
};

export const action = async ({ request, params }: ActionFunctionArgs) => {
  const { admin, session } = await authenticate.admin(request);
  const shop = session.shop;
  const id = params.id as string;
  const storeSession = await getCachedSession(shop);
  const plan = storeSession?.plan ?? null;

  if (!canUseFeature(plan, "purchaseOrders")) {
    return { success: false as const, error: "Purchase orders are an Enterprise plan feature." };
  }

  const po = await prisma.purchaseOrder.findFirst({ where: { id, shop }, include: { lineItems: true } });
  if (!po) return { success: false as const, error: "Purchase order not found." };

  const form = await request.formData();
  const intent = form.get("intent") as string;

  // Shared by update_line_items (edit-only) and order_now (edit-then-order)
  // below — both let a draft's quantities/unit costs/supplier be changed
  // right before whatever happens next. Throws on a bad supplierId so both
  // callers surface the same "Supplier not found." message.
  async function applyDraftEdits() {
    const updates = JSON.parse((form.get("lineItems") as string) ?? "[]") as { id: string; quantityOrdered: number; unitCost: number | null }[];
    const supplierId = (form.get("supplierId") as string) || null;
    if (supplierId) {
      const supplier = await prisma.supplier.findFirst({ where: { id: supplierId, shop } });
      if (!supplier) throw new Error("Supplier not found.");
    }
    if (updates.length > 0) {
      await prisma.$transaction(
        updates.map((u) =>
          prisma.purchaseOrderLineItem.updateMany({
            where: { id: u.id, purchaseOrderId: id },
            data: { quantityOrdered: sanitizeQuantity(u.quantityOrdered), unitCost: sanitizeUnitCost(u.unitCost) },
          }),
        ),
      );
    }
    const refreshed = await prisma.purchaseOrderLineItem.findMany({ where: { purchaseOrderId: id } });
    const subtotal = refreshed.reduce((sum, li) => sum + li.quantityOrdered * (li.unitCost ?? 0), 0);
    // Same "merchant-facing, mirrors Shopify's own create screen" fields as
    // createPurchaseOrder — editable while still a draft, same as the line
    // items and supplier above. Gated on form.has(...), not just reading with
    // a "" fallback — this same helper also backs update_line_items/order_now
    // as submitted by ManagePurchaseOrderModal.tsx (the product page's PO
    // editor), which never includes these fields at all; treating "absent"
    // the same as "submitted blank" would silently wipe out a reference
    // number/note/terms/tags set from the Purchase Orders page the moment
    // the merchant edited the same draft from the product page instead.
    const detailsPatch: {
      referenceNumber?: string | null;
      supplierNote?: string | null;
      terms?: string | null;
      tags?: string[];
      discountAmount?: number | null;
    } = {};
    if (form.has("referenceNumber")) detailsPatch.referenceNumber = ((form.get("referenceNumber") as string) ?? "").trim() || null;
    if (form.has("supplierNote")) detailsPatch.supplierNote = ((form.get("supplierNote") as string) ?? "").trim() || null;
    if (form.has("terms")) detailsPatch.terms = ((form.get("terms") as string) ?? "").trim() || null;
    if (form.has("tags")) detailsPatch.tags = (JSON.parse((form.get("tags") as string) ?? "[]") as string[]).map((t) => t.trim()).filter(Boolean);

    let effectiveDiscount = po?.discountAmount ?? 0;
    if (form.has("discountAmount")) {
      const rawDiscount = ((form.get("discountAmount") as string) ?? "").trim();
      const parsed = rawDiscount && !isNaN(parseFloat(rawDiscount)) ? Math.max(0, parseFloat(rawDiscount)) : null;
      detailsPatch.discountAmount = parsed;
      effectiveDiscount = parsed ?? 0;
    }

    const totalCost = Math.max(0, subtotal - effectiveDiscount);
    await prisma.purchaseOrder.updateMany({
      where: { id, shop },
      data: { totalCost, ...detailsPatch, ...(supplierId ? { supplierId } : {}) },
    });
    return refreshed;
  }

  if (intent === "update_line_items") {
    if (po.status !== "draft") {
      return { success: false as const, error: "Only a draft purchase order can be edited." };
    }
    try {
      await applyDraftEdits();
      invalidateShopCache(shop);
      return { success: true as const, intent };
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to update line items.";
      return { success: false as const, error: message };
    }
  }

  if (intent === "update_landed_cost") {
    try {
      const rawShipping = form.get("shippingCost") as string;
      const rawCustoms = form.get("customsDuty") as string;
      const rawFees = form.get("otherFees") as string;
      const allocationMethod = ((form.get("landedCostAllocation") as string) || "value") as "value" | "quantity";

      const shippingCost = rawShipping && !isNaN(parseFloat(rawShipping)) ? Math.max(0, parseFloat(rawShipping)) : null;
      const customsDuty = rawCustoms && !isNaN(parseFloat(rawCustoms)) ? Math.max(0, parseFloat(rawCustoms)) : null;
      const otherFees = rawFees && !isNaN(parseFloat(rawFees)) ? Math.max(0, parseFloat(rawFees)) : null;

      const lines = await prisma.purchaseOrderLineItem.findMany({
        where: { purchaseOrderId: id },
      });

      const calculated = calculateLandedCostAllocation(
        lines.map((li) => ({
          id: li.id,
          quantityOrdered: li.quantityOrdered,
          unitCost: li.unitCost,
        })),
        { shippingCost, customsDuty, otherFees },
        allocationMethod,
      );

      const subtotal = lines.reduce((sum, li) => sum + li.quantityOrdered * (li.unitCost ?? 0), 0);
      const discount = po.discountAmount ?? 0;
      const totalExtra = (shippingCost ?? 0) + (customsDuty ?? 0) + (otherFees ?? 0);
      const totalCost = Math.max(0, subtotal - discount + totalExtra);

      await prisma.$transaction([
        prisma.purchaseOrder.update({
          where: { id },
          data: {
            shippingCost,
            customsDuty,
            otherFees,
            landedCostAllocation: allocationMethod,
            totalCost,
          },
        }),
        ...calculated.allocatedLines.map((al) =>
          prisma.purchaseOrderLineItem.update({
            where: { id: al.id },
            data: {
              allocatedLandedCost: al.allocatedLandedCost,
              landedUnitCost: al.landedUnitCost,
            },
          }),
        ),
      ]);

      invalidateShopCache(shop);
      return { success: true as const, intent, message: "Landed cost allocated successfully." };
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to calculate and allocate landed cost.";
      return { success: false as const, error: message };
    }
  }

  // Consolidates the old two-step draft → "Send to Supplier" → "Mark as
  // Ordered" flow into one action: saves any pending edits, flips straight
  if (intent === "order_now") {
    if (po.status !== "draft") {
      return { success: false as const, error: "Only a draft purchase order can be ordered." };
    }
    try {
      const refreshed = await applyDraftEdits();
      if (refreshed.length === 0 || refreshed.every((li) => li.quantityOrdered <= 0)) {
        return { success: false as const, error: "Add at least one product with a quantity greater than zero." };
      }
      const now = new Date();
      await prisma.purchaseOrder.updateMany({ where: { id, shop }, data: { status: "ordered", orderedAt: now } });
      invalidateShopCache(shop);

      // Await email dispatch so sentToSupplierAt is saved synchronously before the loader revalidates
      let emailResult: { success: boolean; error?: string } = { success: false };
      try {
        emailResult = await sendPurchaseOrderEmail(shop, id);
        if (!emailResult.success) {
          console.warn(`[PO] Supplier email not sent for PO ${id}:`, emailResult.error);
        }
      } catch (err) {
        console.error(`[PO] Supplier email threw for PO ${id}:`, err);
        emailResult = { success: false, error: err instanceof Error ? err.message : "Failed to send email" };
      }

      invalidateShopCache(shop);
      return {
        success: true as const,
        intent,
        emailSent: emailResult.success,
        emailError: emailResult.error ?? null,
        message: emailResult.success
          ? "Purchase order ordered and sent to supplier!"
          : "Purchase order marked as ordered.",
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to place the order.";
      return { success: false as const, error: message };
    }
  }

  // The merchant heard back by phone or email rather than the supplier using
  // the confirm link. Same end state either way.
  if (intent === "mark_confirmed" || intent === "unconfirm") {
    const confirmed = intent === "mark_confirmed";
    if (confirmed && po.status !== "ordered") {
      return { success: false as const, error: "Only an ordered purchase order can be confirmed." };
    }
    const ok = await setConfirmedByMerchant(shop, id, confirmed);
    if (!ok) return { success: false as const, error: "Purchase order not found." };
    invalidateShopCache(shop);
    return { success: true as const, intent };
  }

  // For suppliers with no email: the merchant ordered on the supplier's own
  // site and is recording that here. Sets the same timestamp a successful
  // email send would, so the timeline reads identically either way.
  if (intent === "mark_sent") {
    if (po.status !== "ordered") {
      return { success: false as const, error: "Only an ordered purchase order can be marked as sent." };
    }
    await prisma.purchaseOrder.updateMany({ where: { id, shop }, data: { sentToSupplierAt: new Date() } });
    invalidateShopCache(shop);
    return { success: true as const, intent };
  }

  if (intent === "sync_po") {
    invalidateShopCache(shop);
    return { success: true as const, intent, message: "Purchase order refreshed directly from database!" };
  }

  if (intent === "update_tracking") {
    if (po.status === "received" || po.status === "cancelled") {
      return { success: false as const, error: "Tracking details cannot be modified once the purchase order is received or cancelled." };
    }
    const trackingNumber = ((form.get("trackingNumber") as string) ?? "").trim() || null;
    const trackingUrl = ((form.get("trackingUrl") as string) ?? "").trim() || null;
    const carrier = ((form.get("carrier") as string) ?? "").trim() || null;
    await prisma.purchaseOrder.updateMany({
      where: { id, shop },
      data: { trackingNumber, trackingUrl, carrier },
    });
    invalidateShopCache(shop);
    return { success: true as const, intent };
  }

  // Kept alongside order_now above — the general Purchase Orders page and
  // platform order flows use this to transition draft -> ordered without emails.
  if (intent === "mark_ordered") {
    if (po.status !== "draft") {
      return { success: false as const, error: "Only a draft purchase order can be marked as ordered." };
    }
    try {
      const refreshed = await applyDraftEdits();
      if (refreshed.length === 0 || refreshed.every((li) => li.quantityOrdered <= 0)) {
        return { success: false as const, error: "Add at least one product with a quantity greater than zero." };
      }
      const platformOrderId = ((form.get("platformOrderId") as string) ?? "").trim() || undefined;
      const isPlatform = po.orderType === "platform";
      const now = new Date();
      await prisma.purchaseOrder.updateMany({
        where: { id, shop },
        data: {
          status: isPlatform ? "confirmed" : "ordered",
          orderedAt: now,
          ...(isPlatform ? { confirmedAt: now } : {}),
          ...(platformOrderId ? { platformOrderId } : {}),
        },
      });
      invalidateShopCache(shop);
      return { success: true as const, intent };
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to mark purchase order as ordered.";
      return { success: false as const, error: message };
    }
  }

  if (intent === "send_to_supplier") {
    if (!canSendToSupplier(po.status)) {
      return { success: false as const, error: "This purchase order can no longer be sent." };
    }
    const result = await sendPurchaseOrderEmail(shop, id);
    invalidateShopCache(shop);
    if (!result.success) {
      return { success: false as const, error: result.error || "Failed to send email to supplier." };
    }
    return { success: true as const, intent, message: "Purchase order email sent to supplier successfully!" };
  }

  if (intent === "receive_items") {
    if (!canReceiveStatus(po.status)) {
      return { success: false as const, error: "This purchase order is not awaiting receipt." };
    }
    try {
      const receipts = JSON.parse((form.get("receipts") as string) ?? "[]") as { lineItemId: string; quantityReceived: number; locationId?: string }[];
      const syncCostsToShopify = form.get("syncCostsToShopify") !== "false";
      const result = await receivePurchaseOrderItems(shop, id, receipts, admin, { syncCostsToShopify });
      invalidateShopCache(shop);
      return {
        success: true as const,
        intent,
        syncedCostsCount: result.syncedCostsCount ?? 0,
        message: result.syncedCostsCount && result.syncedCostsCount > 0
          ? `Received items & synced true Landed Cost for ${result.syncedCostsCount} item(s) to Shopify!`
          : "Items received successfully.",
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to receive items.";
      return { success: false as const, error: message };
    }
  }

  if (intent === "adjust_line_receipt") {
    try {
      const lineItemId = String(form.get("lineItemId") || "");
      const newDamaged = parseInt(String(form.get("newDamaged") || "0"), 10) || 0;
      const newDefective = parseInt(String(form.get("newDefective") || "0"), 10) || 0;
      const newWrongItem = parseInt(String(form.get("newWrongItem") || "0"), 10) || 0;
      const newMissing = parseInt(String(form.get("newMissing") || "0"), 10) || 0;
      const note = String(form.get("note") || "").trim();

      const result = await adjustPurchaseOrderLineReceipt({
        shop,
        purchaseOrderId: id,
        lineItemId,
        newDamaged,
        newDefective,
        newWrongItem,
        newMissing,
        note,
        admin,
      });

      invalidateShopCache(shop);

      const deltaText =
        result.delta > 0
          ? ` (+${result.delta} added to Shopify stock)`
          : result.delta < 0
          ? ` (${result.delta} removed from Shopify stock)`
          : ` (Shopify stock unchanged)`;

      return {
        success: true as const,
        intent,
        message: `Line count adjusted successfully!${deltaText}`,
        delta: result.delta,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to adjust line count.";
      return { success: false as const, error: message };
    }
  }

  if (intent === "send_discrepancy_claim") {
    try {
      const claimPayload = JSON.parse((form.get("claimData") as string) ?? "{}");
      const res = await sendDiscrepancyClaimEmail(shop, {
        purchaseOrderId: id,
        lineItemId: claimPayload.lineItemId,
        productTitle: claimPayload.productTitle || "Product",
        variantTitle: claimPayload.variantTitle,
        sku: claimPayload.sku,
        arrivalQuantity: claimPayload.arrivalQuantity || 0,
        quantityDamaged: claimPayload.quantityDamaged,
        quantityDefective: claimPayload.quantityDefective,
        quantityWrongItem: claimPayload.quantityWrongItem,
        quantityMissing: claimPayload.quantityMissing,
        rejectionNote: claimPayload.rejectionNote,
      });
      if (res.success) {
        return { success: true as const, intent, message: "Discrepancy claim email sent to supplier successfully." };
      } else {
        return { success: false as const, error: res.error || "Failed to send discrepancy email to supplier." };
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to process discrepancy claim email.";
      return { success: false as const, error: message };
    }
  }

  if (intent === "send_full_discrepancy_report") {
    try {
      const customNote = (form.get("customNote") as string) || undefined;
      const res = await sendFullDiscrepancyReportEmail(shop, id, { customNote });
      if (res.success) {
        return {
          success: true as const,
          intent,
          message: `Discrepancy claim report sent successfully to ${res.recipientEmail}!`,
        };
      } else {
        return { success: false as const, error: res.error || "Failed to send discrepancy report email to supplier." };
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to process discrepancy report email.";
      return { success: false as const, error: message };
    }
  }

  if (intent === "update_claim_resolution") {
    try {
      const resolutionStatus = (form.get("resolutionStatus") as string) || "pending";
      const resolutionNote = (form.get("resolutionNote") as string) || "";
      const expectedUnits = parseInt(form.get("expectedUnits") as string) || 0;
      const carrier = (form.get("carrier") as string) || "";
      const trackingNumber = (form.get("trackingNumber") as string) || "";
      const expectedArrivalAt = (form.get("expectedArrivalAt") as string) || "";
      const refundType = (form.get("refundType") as string) || "credit_note";
      const refundAmount = parseFloat(form.get("refundAmount") as string) || 0;
      const referenceNumber = (form.get("referenceNumber") as string) || "";

      const existingResolution = ((po as any).claimResolution as any) || {};

      const claimResolution = {
        status: resolutionStatus,
        resolutionNote: resolutionNote.trim() || undefined,
        updatedAt: new Date().toISOString(),
        updatedBy: "Warehouse Staff",
        ...(resolutionStatus === "replacement_expected"
          ? {
              replacement: {
                expectedUnits,
                receivedUnits: existingResolution.replacement?.receivedUnits ?? 0,
                carrier: carrier.trim() || undefined,
                trackingNumber: trackingNumber.trim() || undefined,
                expectedArrivalAt: expectedArrivalAt.trim() || undefined,
                status:
                  (existingResolution.replacement?.receivedUnits ?? 0) >= expectedUnits && expectedUnits > 0
                    ? "fully_received"
                    : "pending_arrival",
              },
            }
          : {}),
        ...(resolutionStatus === "refund_settled"
          ? {
              refund: {
                type: refundType as "credit_note" | "cash_refund",
                amount: refundAmount,
                referenceNumber: referenceNumber.trim() || undefined,
                settledAt: new Date().toISOString(),
              },
            }
          : {}),
      };

      // If switching to replacement_expected and PO was marked received,
      // Keep PO status intact (never flip received orders back to partially_received)
      let newPoStatus = po.status;
      const totalAccounted = po.lineItems.reduce(
        (acc, li) => acc + li.quantityReceived + (li.quantityRejected ?? 0),
        0
      );
      const totalOrdered = po.lineItems.reduce((acc, li) => acc + li.quantityOrdered, 0);
      if (totalAccounted >= totalOrdered) {
        newPoStatus = "received";
      }

      await prisma.purchaseOrder.update({
        where: { id },
        data: {
          claimResolution,
          status: newPoStatus,
        },
      });

      invalidateShopCache(shop);

      return {
        success: true as const,
        intent,
        message:
          resolutionStatus === "replacement_expected"
            ? `Replacement claim recorded for ${expectedUnits} units.`
            : resolutionStatus === "refund_settled"
            ? `Claim marked as settled via ${refundType === "cash_refund" ? "Cash Refund" : "Credit Note"} (${refundAmount.toFixed(2)}).`
            : resolutionStatus === "loss_absorbed"
            ? "Discrepancy loss marked as absorbed / written off."
            : "Claim resolution status reset to pending.",
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to update claim resolution.";
      return { success: false as const, error: message };
    }
  }

  if (intent === "receive_replacement") {
    try {
      const result = await receivePurchaseOrderReplacements(shop, id, admin);
      invalidateShopCache(shop);
      return {
        success: true as const,
        intent,
        message: `Successfully received ${result.receivedUnits} replacement unit(s) and synced to Shopify stock! Generated ${result.grnNumber}.`,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to receive replacement units.";
      return { success: false as const, error: message };
    }
  }

  if (intent === "cancel_po") {
    if (po.status === "received") {
      return { success: false as const, error: "Cannot cancel a fully received purchase order." };
    }
    await prisma.purchaseOrder.updateMany({ where: { id, shop }, data: { status: "cancelled" } });
    invalidateShopCache(shop);
    return { success: true as const, intent };
  }

  return { success: false as const, error: "Unknown action." };
};

export default function PurchaseOrderDetailPage() {
  const { po, buyer } = useLoaderData<typeof loader>();

  return (
    <s-page heading={`Purchase Order #${po.poNumber}`} sub-heading={po.supplier?.name ?? po.platformName ?? "Platform Order"}>
      <PurchaseOrderDetail po={po} buyer={buyer} />
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
