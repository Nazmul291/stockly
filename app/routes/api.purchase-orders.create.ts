import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { getCachedSession, invalidateShopCache } from "../lib/shop-cache.server";
import { publishEvent } from "../lib/broadcast.server";
import { canUseFeature } from "../lib/plan-limits";
import { createSupplier } from "../lib/supplier.server";
import { createPurchaseOrder, type CreatePurchaseOrderLine, type CreatePurchaseOrderShipTo } from "../lib/purchase-order.server";
import { saveShippingLocation, touchShippingLocation } from "../lib/shipping-location.server";

// The one canonical create-supplier / create-purchase-order endpoint, shared
// by the Purchase Orders page, the Products list page, and the product
// detail page (via purchase-order-actions-store.ts, called with a plain
// fetch() — not useFetcher()). Deliberately a resource route (no default
// export / UI component): React Router v7 runs in Single Fetch mode, where
// useFetcher() POSTs to a ".data"-suffixed URL and decodes a turbo-stream
// body, not a plain POST to the visible route path. A raw fetch() POST to a
// route that *does* have a component (e.g. app.purchase-orders._index.tsx)
// is treated as a normal document request — React Router runs the action,
// then every loader in the chain, and hands back a full rendered HTML page,
// not JSON. Same failure class as api.purchase-order-picker-stream.ts,
// which exists for the identical reason on the read side.
// Called from the app's own frontend only (same-origin) — no CORS
// preflight to handle here, unlike the admin extension's api.extension.*
// routes, which are called cross-origin from inside Shopify admin.
export const loader = () => new Response("Method Not Allowed", { status: 405 });

export const action = async ({ request }: ActionFunctionArgs) => {
  const { admin, session } = await authenticate.admin(request);
  const shop = session.shop;
  const storeSession = await getCachedSession(shop);
  const plan = storeSession?.plan ?? null;

  if (!canUseFeature(plan, "purchaseOrders")) {
    return Response.json({ success: false, error: "Your current plan does not include purchase orders." });
  }

  const form = await request.formData();
  const intent = form.get("intent") as string;

  if (intent === "create_supplier") {
    const result = await createSupplier(shop, {
      name: (form.get("name") as string) ?? "",
      email: (form.get("email") as string) ?? "",
      phone: (form.get("phone") as string) ?? "",
      leadTimeDays: (form.get("leadTimeDays") as string) ?? "",
      contactName: (form.get("contactName") as string) ?? "",
      website: (form.get("website") as string) ?? "",
      address1: (form.get("address1") as string) ?? "",
      address2: (form.get("address2") as string) ?? "",
      city: (form.get("city") as string) ?? "",
      province: (form.get("province") as string) ?? "",
      zip: (form.get("zip") as string) ?? "",
      country: (form.get("country") as string) ?? "",
      paymentTerms: (form.get("paymentTerms") as string) ?? "",
      currency: (form.get("currency") as string) ?? "",
    }, plan);
    return Response.json(result);
  }

  if (intent === "create_po") {
    const orderType = ((form.get("orderType") as string) ?? "direct").trim() as "direct" | "platform";
    const supplierId = ((form.get("supplierId") as string) ?? "").trim() || null;
    const platformName = ((form.get("platformName") as string) ?? "").trim() || null;
    const platformUrl = ((form.get("platformUrl") as string) ?? "").trim() || null;
    const platformOrderId = ((form.get("platformOrderId") as string) ?? "").trim() || null;

    if (orderType === "direct" && !supplierId) {
      return Response.json({ success: false, error: "Select a supplier first." });
    }
    if (orderType === "platform" && !platformUrl) {
      return Response.json({ success: false, error: "Product URL is required for platform orders." });
    }

    const locationId = ((form.get("locationId") as string) ?? "").trim() || null;
    const locationName = ((form.get("locationName") as string) ?? "").trim() || null;
    // Only sent by the product-detail page's Create Purchase Order flow —
    // its presence is what makes the chosen supplier that product's
    // "supplier of record" below. Client-supplied now (not a route param),
    // so it gets a shape guard; the write itself is already shop-scoped, so
    // this is a data-shape guard, not an authorization one.
    const rawProductId = ((form.get("productId") as string) ?? "").trim();
    const productId = /^\d+$/.test(rawProductId) ? rawProductId : null;

    try {
      const rawLines = JSON.parse((form.get("lines") as string) ?? "[]") as CreatePurchaseOrderLine[];
      const lines = rawLines.map((l) => ({ ...l, locationId, locationName }));
      // Ship To. Three shapes arrive here:
      //   (absent)          -> deliver to the location the PO was raised for
      //   shipToSavedId     -> reuse a saved secondary address
      //   shipToLabel + ... -> a newly typed address, saved for next time
      const savedId = ((form.get("shipToSavedId") as string) ?? "").trim();
      const typedLabel = ((form.get("shipToLabel") as string) ?? "").trim();
      let shipTo: CreatePurchaseOrderShipTo | null = null;

      if (savedId) {
        const reused = await touchShippingLocation(shop, savedId);
        if (!reused) return Response.json({ success: false, error: "That saved address no longer exists." });
        shipTo = { ...reused, locationId: null, name: reused.label };
      } else if (typedLabel) {
        const saved = await saveShippingLocation(shop, {
          label: typedLabel,
          contactName: (form.get("shipToContactName") as string) ?? "",
          phone: (form.get("shipToPhone") as string) ?? "",
          address1: (form.get("shipToAddress1") as string) ?? "",
          address2: (form.get("shipToAddress2") as string) ?? "",
          city: (form.get("shipToCity") as string) ?? "",
          province: (form.get("shipToProvince") as string) ?? "",
          zip: (form.get("shipToZip") as string) ?? "",
          country: (form.get("shipToCountry") as string) ?? "",
        });
        shipTo = { ...saved, locationId: null, name: saved.label };
      } else if (locationId) {
        // Default: the goods come back to wherever this stock is counted.
        // createPurchaseOrder fills the address in from Shopify.
        shipTo = { locationId, name: locationName };
      }

      const rawCurrency = ((form.get("currency") as string) ?? "").trim();
      const rawExpected = ((form.get("expectedDeliveryAt") as string) ?? "").trim();
      const num = (key: string) => {
        const v = parseFloat(((form.get(key) as string) ?? "").trim());
        return Number.isFinite(v) ? v : null;
      };

      const po = await createPurchaseOrder(shop, supplierId, lines, admin, {
        orderType,
        currency: rawCurrency || undefined,
        platformName,
        platformUrl,
        platformOrderId,
        referenceNumber: (form.get("referenceNumber") as string) ?? "",
        supplierNote: (form.get("supplierNote") as string) ?? "",
        terms: (form.get("terms") as string) ?? "",
        tags: JSON.parse((form.get("tags") as string) ?? "[]") as string[],
        expectedDeliveryAt: rawExpected && !Number.isNaN(Date.parse(rawExpected)) ? new Date(rawExpected) : null,
        discountAmount: num("discountAmount"),
        shippingCost: num("shippingCost"),
        taxRate: num("taxRate"),
        shipTo,
      });

      // Deliberately its own try/catch, after the PO is already committed —
      // a failure here must surface as a warning, not a failure, or the
      // merchant would retry an already-created order and end up with a
      // duplicate. Same reasoning as createPurchaseOrder's own
      // costSyncWarning.
      let supplierOfRecordWarning: string | null = null;
      try {
        const distinctProductIds = new Set<string>();
        if (productId) distinctProductIds.add(productId.toString());
        for (const item of po.lineItems) {
          // line item variantId -> find productId from DB if needed
          const tracking = await prisma.inventoryTracking.findUnique({
            where: { shop_variantId: { shop, variantId: BigInt(item.variantId) } },
            select: { productId: true },
          });
          if (tracking?.productId) {
            distinctProductIds.add(tracking.productId.toString());
          }
        }

        const updatePayload: {
          lastOrderType: string;
          lastCurrency: string;
          supplierId?: string | null;
          supplierUrl?: string | null;
          lastPlatformName?: string | null;
        } = {
          lastOrderType: orderType,
          lastCurrency: po.currency || "USD",
        };

        if (orderType === "platform") {
          updatePayload.supplierUrl = po.platformUrl || null;
          updatePayload.lastPlatformName = po.platformName || null;
        } else if (orderType === "direct" && supplierId) {
          updatePayload.supplierId = supplierId;
        }

        for (const pId of distinctProductIds) {
          await prisma.inventoryTracking.updateMany({
            where: { shop, productId: BigInt(pId) },
            data: updatePayload,
          });
        }

        for (const item of po.lineItems) {
          if (item.unitCost != null) {
            await prisma.inventoryTracking.updateMany({
              where: { shop, variantId: BigInt(item.variantId) },
              data: { unitCost: item.unitCost },
            });
          }
        }

        for (const pId of distinctProductIds) {
          // Sync to Shopify Product Metafields if admin context is active
          if (admin) {
            try {
              const productGid = `gid://shopify/Product/${pId}`;
              const metafieldsToSet: Array<{ ownerId: string; namespace: string; key: string; value: string; type: string }> = [
                {
                  ownerId: productGid,
                  namespace: "stock_alert",
                  key: "last_order_type",
                  value: orderType,
                  type: "single_line_text_field",
                },
                {
                  ownerId: productGid,
                  namespace: "stock_alert",
                  key: "last_currency",
                  value: po.currency || "USD",
                  type: "single_line_text_field",
                },
              ];

              if (orderType === "platform" && po.platformUrl) {
                metafieldsToSet.push(
                  {
                    ownerId: productGid,
                    namespace: "stock_alert",
                    key: "platform_url",
                    value: po.platformUrl,
                    type: "single_line_text_field",
                  },
                  {
                    ownerId: productGid,
                    namespace: "stock_alert",
                    key: "supplier_url",
                    value: po.platformUrl,
                    type: "single_line_text_field",
                  },
                  {
                    ownerId: productGid,
                    namespace: "custom",
                    key: "supplier_url",
                    value: po.platformUrl,
                    type: "single_line_text_field",
                  },
                );
                if (po.platformName) {
                  metafieldsToSet.push({
                    ownerId: productGid,
                    namespace: "stock_alert",
                    key: "platform_name",
                    value: po.platformName,
                    type: "single_line_text_field",
                  });
                }
              } else if (orderType === "direct" && supplierId) {
                metafieldsToSet.push(
                  {
                    ownerId: productGid,
                    namespace: "stock_alert",
                    key: "supplier_id",
                    value: supplierId,
                    type: "single_line_text_field",
                  },
                  {
                    ownerId: productGid,
                    namespace: "stock_alert",
                    key: "supplier_name",
                    value: po.supplierName || "",
                    type: "single_line_text_field",
                  },
                );
              }

              await admin.graphql(`
                mutation metafieldsSet($metafields: [MetafieldsSetInput!]!) {
                  metafieldsSet(metafields: $metafields) {
                    metafields { id namespace key value }
                    userErrors { field message }
                  }
                }
              `, {
                variables: { metafields: metafieldsToSet },
              });
            } catch (metaErr) {
              console.warn(`[POCreate] Failed writing Shopify metafields for product ${pId}:`, metaErr);
            }
          }
        }
      } catch (err) {
        supplierOfRecordWarning = `Purchase order created, but product sourcing data wasn't updated: ${err instanceof Error ? err.message : String(err)}`;
      }

      await invalidateShopCache(shop);
      publishEvent(shop, ["products", "product-detail", "dashboard", "purchase-orders"]).catch(() => {});
      return Response.json({ success: true, purchaseOrder: po, supplierOfRecordWarning });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to create purchase order.";
      return Response.json({ success: false, error: message });
    }
  }

  return Response.json({ success: false, error: "Unknown action." });
};
