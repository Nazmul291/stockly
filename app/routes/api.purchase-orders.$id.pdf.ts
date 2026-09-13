import type { LoaderFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { canUseFeature } from "../lib/plan-limits";
import { getCachedSession, getCachedShopAddress, getCachedShopEmail, getCachedShopName } from "../lib/shop-cache.server";
import { generatePurchaseOrderPdf } from "../lib/purchase-order-pdf.server";

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const storeSession = await getCachedSession(shop);
  const plan = storeSession?.plan ?? null;

  if (!canUseFeature(plan, "purchaseOrders")) {
    return new Response("Purchase orders are not available on your plan.", { status: 403 });
  }

  const poId = params.id;
  if (!poId) {
    return new Response("Purchase order ID required.", { status: 400 });
  }

  const po = await prisma.purchaseOrder.findFirst({
    where: { id: poId, shop },
    include: {
      supplier: true,
      lineItems: { orderBy: { createdAt: "asc" } },
    },
  });

  if (!po) {
    return new Response("Purchase order not found.", { status: 404 });
  }

  const [shopName, shopEmail, shopAddress, settings] = await Promise.all([
    getCachedShopName(shop).catch(() => null),
    getCachedShopEmail(shop).catch(() => null),
    getCachedShopAddress(shop).catch(() => null),
    prisma.storeSettings.findUnique({ where: { shop } }).catch(() => null),
  ]);

  try {
    const pdfBuffer = await generatePurchaseOrderPdf({
      poNumber: po.poNumber,
      referenceNumber: po.referenceNumber,
      status: po.status,
      orderType: po.orderType ?? "direct",
      platformName: po.platformName,
      platformUrl: po.platformUrl,
      platformOrderId: po.platformOrderId,
      trackingNumber: po.trackingNumber,
      trackingUrl: po.trackingUrl,
      carrier: po.carrier,
      currency: po.currency || po.supplier?.currency || "USD",
      createdAt: po.createdAt,
      expectedDeliveryAt: po.expectedDeliveryAt,
      terms: po.terms || po.supplier?.paymentTerms,
      supplierNote: po.supplierNote,
      totalCost: po.totalCost ?? 0,
      discountAmount: po.discountAmount,
      shippingCost: po.shippingCost,
      taxAmount: po.taxAmount,
      store: {
        name: shopName || "Store",
        email: shopEmail || settings?.notificationEmail || null,
        address: shopAddress || null,
        brandSenderName: settings?.brandSenderName || null,
      },
      supplier: po.supplier ? {
        name: po.supplier.name,
        contactName: po.supplier.contactName,
        email: po.supplier.email,
        phone: po.supplier.phone,
        address1: po.supplier.address1,
        address2: po.supplier.address2,
        city: po.supplier.city,
        province: po.supplier.province,
        zip: po.supplier.zip,
        country: po.supplier.country,
        paymentTerms: po.supplier.paymentTerms,
      } : null,
      shipTo: {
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
      lineItems: po.lineItems.map((li) => ({
        productTitle: li.productTitle,
        variantTitle: li.variantTitle,
        sku: li.sku,
        quantityOrdered: li.quantityOrdered,
        unitCost: li.unitCost,
        locationName: li.locationName,
        supplierUrl: li.supplierUrl ?? null,
      })),
    });

    return new Response(new Uint8Array(pdfBuffer), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="PO-${po.poNumber}.pdf"`,
        "Cache-Control": "private, no-cache, no-store",
      },
    });
  } catch (err) {
    console.error("[PurchaseOrder:PDF] Failed to generate PDF:", err);
    return new Response("Failed to generate PDF.", { status: 500 });
  }
};
