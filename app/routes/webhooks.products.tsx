import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { canAddProduct } from "../lib/plan-enforcement";
import { canUseFeature } from "../lib/plan-limits";
import { publishEvent } from "../lib/broadcast.server";
import { syncInventoryItemMap, deleteInventoryItemMapForProducts } from "../lib/inventory-item-map.server";
import { getCachedSession, invalidateShopCache } from "../lib/shop-cache.server";
import { getPromotionalStatus } from "../services/promotions.server";

type WebhookAdminClient = Awaited<ReturnType<typeof authenticate.webhook>>["admin"];

type ProductVariantPayload = {
  id?: number | string;
  title?: string | null;
  sku?: string | null;
  inventory_management?: string | null;
  inventory_quantity?: number | null;
  inventory_item_id?: number | string | null;
};

type ProductWebhookPayload = {
  id?: number | string;
  title?: string;
  status?: string;
  tags?: string;
  vendor?: string;
  image?: { src?: string | null; alt?: string | null } | null;
  variants?: ProductVariantPayload[];
};

const PRODUCT_DETAILS_QUERY = `#graphql
  query getProductDetails($id: ID!) {
    product(id: $id) {
      id
      title
      status
      tags
      vendor
      featuredMedia {
        preview {
          image {
            url
            altText
          }
        }
      }
      customThreshold: metafield(namespace: "stockly", key: "custom_threshold") {
        value
      }
      customThresholdLegacy: metafield(namespace: "stock_alert", key: "custom_threshold") {
        value
      }
      variants(first: 100) {
        edges {
          node {
            id
            legacyResourceId
            title
            sku
            inventoryQuantity
            inventoryItem {
              id
              tracked
            }
          }
        }
      }
    }
  }
`;

interface TrueVariant {
  id: string;
  legacyResourceId: string;
  title: string;
  sku: string | null;
  inventoryQuantity: number;
  inventoryItemId: string | null;
  tracked: boolean;
}

interface TrueProductDetails {
  id: string;
  legacyResourceId: string;
  title: string;
  status: string;
  tags: string[];
  vendor: string | null;
  imageUrl: string | null;
  imageAlt: string | null;
  customThreshold: number | null;
  variants: TrueVariant[];
}

async function fetchTrueProductDetails(
  admin: WebhookAdminClient | undefined,
  shop: string,
  productId: string,
): Promise<TrueProductDetails | null> {
  let client = admin;
  if (!client) {
    try {
      const { unauthenticated } = await import("../shopify.server");
      const auth = await unauthenticated.admin(shop);
      client = auth.admin;
    } catch {
      // ignore
    }
  }
  if (!client) return null;

  try {
    const formattedId = productId.startsWith("gid://") ? productId : `gid://shopify/Product/${productId}`;
    const res = await client.graphql(PRODUCT_DETAILS_QUERY, {
      variables: { id: formattedId },
    });
    const json = await res.json();
    const p = json?.data?.product;
    if (!p) return null;

    const variants: TrueVariant[] = (p.variants?.edges ?? []).map((edge: any) => {
      const node = edge.node;
      const invItemId = node.inventoryItem?.id
        ? node.inventoryItem.id.split("/").pop()
        : null;
      return {
        id: node.id,
        legacyResourceId: node.legacyResourceId ?? node.id.split("/").pop(),
        title: node.title,
        sku: node.sku || null,
        inventoryQuantity: node.inventoryQuantity ?? 0,
        inventoryItemId: invItemId,
        tracked: node.inventoryItem?.tracked === true,
      };
    });

    const img = p.featuredMedia?.preview?.image;
    const thresholdVal = p.customThreshold?.value ?? p.customThresholdLegacy?.value;
    const customThreshold = thresholdVal ? parseInt(thresholdVal) : null;
    const legacyProductId = p.id ? p.id.split("/").pop() : productId;

    return {
      id: p.id,
      legacyResourceId: legacyProductId,
      title: p.title,
      status: p.status,
      tags: p.tags ?? [],
      vendor: p.vendor?.trim() || null,
      imageUrl: img?.url ?? null,
      imageAlt: img?.altText ?? null,
      customThreshold,
      variants,
    };
  } catch (err) {
    console.error(`[Webhook:Products] fetchTrueProductDetails failed for product ${productId}:`, err);
    return null;
  }
}

export const action = async ({ request }: ActionFunctionArgs) => {
  const timestamp = new Date().toISOString();
  console.log(`\n[Webhook:Products] ==========================================`);
  console.log(`[Webhook:Products] Incoming webhook request at ${timestamp}`);

  const { topic, shop, payload, admin } = await authenticate.webhook(request);
  const data = payload as ProductWebhookPayload;
  const productId = data?.id?.toString();
  const title = data?.title ?? "Unknown";
  const shopifyStatus = data?.status?.toUpperCase();

  console.log(`[Webhook:Products] Authenticated: topic=${topic}, shop=${shop}`);
  console.log(`[Webhook:Products] Product payload: id=${productId}, title="${title}", status="${shopifyStatus}", totalVariants=${data?.variants?.length ?? 0}`);

  // ── Guard 1: Drop & unsubscribe unknown or unpaid shops ─────────────────
  // Returning HTTP 410 Gone instructs Shopify to permanently delete the webhook
  // subscription for this store on Shopify's side, stopping future delivery attempts.
  const [session, promo] = await Promise.all([
    getCachedSession(shop),
    getPromotionalStatus(shop).catch(() => ({ isPromotionalActive: false })),
  ]);
  if (!session) {
    console.warn(`[Webhook:Products] ❌ Dropping event & responding 410 Gone for non-existent shop ${shop}`);
    return new Response(null, { status: 410 });
  }

  const isPaid = Boolean(
    (session.plan && ["basic", "pro", "enterprise"].includes(session.plan)) ||
    promo?.isPromotionalActive
  );
  if (!isPaid) {
    console.log(`[Webhook:Products] ❌ Dropping event & responding 410 Gone for unpaid shop ${shop} (plan: ${session.plan || "free"}, promo: ${promo?.isPromotionalActive})`);
    return new Response(null, { status: 410 });
  }

  console.log(`[Webhook:Products] ✔ Shop verified: plan=${session.plan || "none"}, promoActive=${promo?.isPromotionalActive}`);

  try {

  if (topic === "PRODUCTS_CREATE") {
    if (!productId) return new Response(null, { status: 200 });

    const [settings, storeSession, trueProduct] = await Promise.all([
      prisma.storeSettings.findUnique({ where: { shop } }),
      getCachedSession(shop),
      fetchTrueProductDetails(admin, shop, productId),
    ]);

    const titleToUse = trueProduct?.title ?? title;
    const imageUrl = trueProduct?.imageUrl ?? data?.image?.src ?? null;
    const imageAlt = trueProduct?.imageAlt ?? data?.image?.alt ?? null;
    const variants = trueProduct?.variants ?? [];
    const trackedVariants = variants.filter((v) => v.tracked);

    console.log(`[Webhook:Products:PRODUCTS_CREATE] Product ${productId} ("${titleToUse}"): ${trackedVariants.length}/${variants.length} variant(s) tracked in Shopify`);
    if (trackedVariants.length === 0) {
      console.log(`[Webhook:Products:PRODUCTS_CREATE] 0 tracked variants — skipping create for ${productId}`);
      return new Response(null, { status: 200 });
    }

    // Respect the plan's product cap — don't add if the merchant is already at the limit.
    const { canAdd } = await canAddProduct(shop);
    if (!canAdd) {
      console.log(`[Webhook:Products] Product ${productId} not added — plan limit reached for ${shop}`);
      return new Response(null, { status: 200 });
    }

    const globalThreshold = settings?.lowStockThreshold ?? 5;
    const effectiveThreshold =
      canUseFeature(storeSession?.plan, "perProductThresholds") && trueProduct?.customThreshold != null
        ? trueProduct.customThreshold
        : globalThreshold;
    const statusFor = (qty: number): "in_stock" | "low_stock" | "out_of_stock" =>
      qty <= 0 ? "out_of_stock" : qty <= effectiveThreshold ? "low_stock" : "in_stock";

    for (const v of trackedVariants) {
      const variantId = v.legacyResourceId;
      if (!variantId) continue;
      const qty = v.inventoryQuantity;
      const status = statusFor(qty);

      await prisma.inventoryTracking.upsert({
        where: { shop_variantId: { shop, variantId: BigInt(variantId) } },
        update: {
          productTitle: titleToUse,
          variantTitle: v.title ?? null,
          sku: v.sku || null,
          imageUrl,
          imageAlt,
        },
        create: {
          shop,
          productId: BigInt(productId),
          variantId: BigInt(variantId),
          productTitle: titleToUse,
          variantTitle: v.title ?? null,
          sku: v.sku || null,
          currentQuantity: qty,
          previousQuantity: qty,
          inventoryStatus: status,
          imageUrl,
          imageAlt,
        },
      });
    }

    // Map the new variants so the inventory webhook can resolve their events
    // without an Admin call. Best-effort — a miss just costs the fast path.
    await syncInventoryItemMap(
      shop,
      storeSession?.plan,
      trackedVariants
        .filter((v) => v.legacyResourceId && v.inventoryItemId)
        .map((v) => ({
          inventoryItemId: v.inventoryItemId!,
          productId,
          variantId: v.legacyResourceId,
        })),
    ).catch((err) => console.error("[Webhook] inventory_item_map sync failed:", err));

    console.log(`[Webhook:Products:PRODUCTS_CREATE] ✔ Auto-added new product ${productId} (${titleToUse}) — ${trackedVariants.length} variant(s) for ${shop}`);
    invalidateShopCache(shop).catch(() => {});
    publishEvent(shop, ["products", "product-detail", "dashboard", "analytics"]).catch(() => {});
  }

  if (topic === "PRODUCTS_DELETE") {
    console.log(`[Webhook:Products:PRODUCTS_DELETE] Deleting product ${productId} on shop ${shop}`);
    if (productId) {
      const deleteResult = await prisma.inventoryTracking.deleteMany({
        where: { shop, productId: BigInt(productId) },
      });
      console.log(`[Webhook:Products:PRODUCTS_DELETE] Deleted ${deleteResult.count} row(s) from inventoryTracking`);
      await deleteInventoryItemMapForProducts(shop, [productId]).catch(() => {});
      invalidateShopCache(shop).catch(() => {});
      publishEvent(shop, ["products", "product-detail", "dashboard", "analytics"]).catch(() => {});
    }
  }

  if (topic === "PRODUCTS_UPDATE") {
    if (!productId) return new Response(null, { status: 200 });

    const [settings, storeSession, trueProduct] = await Promise.all([
      prisma.storeSettings.findUnique({ where: { shop } }),
      getCachedSession(shop),
      fetchTrueProductDetails(admin, shop, productId),
    ]);

    const titleToUse = trueProduct?.title ?? title;
    const shopifyProductStatus = (trueProduct?.status ?? shopifyStatus)?.toUpperCase();
    const imageUrl = trueProduct?.imageUrl ?? data?.image?.src ?? null;
    const imageAlt = trueProduct?.imageAlt ?? data?.image?.alt ?? null;

    console.log(`[Webhook:Products:PRODUCTS_UPDATE] Processing productId=${productId} ("${titleToUse}"), status="${shopifyProductStatus}"`);

    if (shopifyProductStatus && shopifyProductStatus !== "ACTIVE") {
      console.log(`[Webhook:Products:PRODUCTS_UPDATE] Product ${productId} is ${shopifyProductStatus} (not ACTIVE) — deleting from inventoryTracking`);
      const res = await prisma.inventoryTracking.deleteMany({
        where: { shop, productId: BigInt(productId) },
      });
      console.log(`[Webhook:Products:PRODUCTS_UPDATE] Removed ${res.count} tracking row(s) for non-active product ${productId}`);
      await deleteInventoryItemMapForProducts(shop, [productId]).catch(() => {});
      invalidateShopCache(shop).catch(() => {});
      publishEvent(shop, ["products", "product-detail", "dashboard", "analytics"]).catch(() => {});
      return new Response(null, { status: 200 });
    }

    if (shopifyProductStatus === "ACTIVE") {
      // 1. Get variants from authoritative GraphQL product query
      const variants = trueProduct?.variants ?? [];
      const trackedVariants = variants.filter((v) => v.tracked);
      const untrackedVariants = variants.filter((v) => !v.tracked);

      console.log(`[Webhook:Products:PRODUCTS_UPDATE] Tracked variants (${trackedVariants.length}):`, trackedVariants.map(v => ({ id: v.legacyResourceId, title: v.title, qty: v.inventoryQuantity })));
      console.log(`[Webhook:Products:PRODUCTS_UPDATE] Untracked variants (${untrackedVariants.length}):`, untrackedVariants.map(v => ({ id: v.legacyResourceId, title: v.title })));

      // 2. If any variants are untracked in Shopify, ensure they are removed from inventoryTracking
      if (untrackedVariants.length > 0) {
        const untrackedVariantIds = untrackedVariants
          .map((v) => v.legacyResourceId)
          .filter(Boolean)
          .map((id) => BigInt(id));
        if (untrackedVariantIds.length > 0) {
          const delRes = await prisma.inventoryTracking.deleteMany({
            where: { shop, variantId: { in: untrackedVariantIds } },
          });
          console.log(`[Webhook:Products:PRODUCTS_UPDATE] Removed ${delRes.count} untracked variant(s) from DB:`, untrackedVariantIds.map(String));
        }
      }

      // 3. If ALL variants are untracked, clean up the product completely
      if (trackedVariants.length === 0) {
        console.log(`[Webhook:Products:PRODUCTS_UPDATE] All variants untracked in Shopify — deleting entire product ${productId} from DB`);
        await prisma.inventoryTracking.deleteMany({
          where: { shop, productId: BigInt(productId) },
        });
        await deleteInventoryItemMapForProducts(shop, [productId]).catch(() => {});
        invalidateShopCache(shop).catch(() => {});
        publishEvent(shop, ["products", "product-detail", "dashboard", "analytics"]).catch(() => {});
        return new Response(null, { status: 200 });
      }

      // 4. Identify which tracked variants are newly tracked vs already tracked
      const existingVariants = await prisma.inventoryTracking.findMany({
        where: { shop, productId: BigInt(productId) },
        select: { variantId: true },
      });
      const existingVariantIdSet = new Set(existingVariants.map((r) => r.variantId.toString()));
      const newlyTrackedVariants = trackedVariants.filter((v) => !existingVariantIdSet.has(v.legacyResourceId));

      console.log(`[Webhook:Products:PRODUCTS_UPDATE] Existing variants in DB: ${existingVariants.length}, Newly tracked: ${newlyTrackedVariants.length}`);

      if (newlyTrackedVariants.length > 0) {
        // If the product was not tracked at all before, check plan limit
        if (existingVariants.length === 0) {
          const { canAdd } = await canAddProduct(shop);
          console.log(`[Webhook:Products:PRODUCTS_UPDATE] Plan check canAddProduct: ${canAdd}`);
          if (!canAdd) {
            console.log(`[Webhook:Products] Product ${productId} not added — plan limit reached for ${shop}`);
            return new Response(null, { status: 200 });
          }
        }

        const globalThreshold = settings?.lowStockThreshold ?? 5;
        const effectiveThreshold =
          canUseFeature(storeSession?.plan, "perProductThresholds") && trueProduct?.customThreshold != null
            ? trueProduct.customThreshold
            : globalThreshold;
        const statusFor = (qty: number): "in_stock" | "low_stock" | "out_of_stock" =>
          qty <= 0 ? "out_of_stock" : qty <= effectiveThreshold ? "low_stock" : "in_stock";

        for (const v of newlyTrackedVariants) {
          const variantId = v.legacyResourceId;
          if (!variantId) continue;
          const qty = v.inventoryQuantity;
          const computedStatus = statusFor(qty);

          console.log(`[Webhook:Products:PRODUCTS_UPDATE] Upserting tracking row: variantId=${variantId}, title="${v.title}", qty=${qty}, status=${computedStatus}`);

          await prisma.inventoryTracking.upsert({
            where: { shop_variantId: { shop, variantId: BigInt(variantId) } },
            update: {
              productTitle: titleToUse,
              variantTitle: v.title ?? null,
              sku: v.sku || null,
              imageUrl,
              imageAlt,
              monitoringEnabled: true,
            },
            create: {
              shop,
              productId: BigInt(productId),
              variantId: BigInt(variantId),
              productTitle: titleToUse,
              variantTitle: v.title ?? null,
              sku: v.sku || null,
              currentQuantity: qty,
              previousQuantity: qty,
              inventoryStatus: computedStatus,
              imageUrl,
              imageAlt,
              monitoringEnabled: true,
            },
          });
        }
      }

      // 5. Always sync whole-product fields (title, image, tags, vendor)
      const tagsString = trueProduct
        ? (trueProduct.tags.length > 0 ? trueProduct.tags.join(",") : null)
        : (typeof data?.tags === "string" ? data.tags : undefined);
      const vendorString = trueProduct
        ? trueProduct.vendor
        : (typeof data?.vendor === "string" ? data.vendor.trim() : undefined);

      await prisma.inventoryTracking.updateMany({
        where: { shop, productId: BigInt(productId) },
        data: {
          ...(titleToUse ? { productTitle: titleToUse } : {}),
          imageUrl,
          imageAlt,
          ...(tagsString !== undefined ? { tags: tagsString } : {}),
          ...(vendorString !== undefined ? { vendor: vendorString } : {}),
        },
      });

      // 6. Sync SKU and variant title for tracked variants
      for (const v of trackedVariants) {
        const variantId = v.legacyResourceId;
        if (!variantId) continue;
        await prisma.inventoryTracking.updateMany({
          where: { shop, variantId: BigInt(variantId) },
          data: { sku: v.sku || null, variantTitle: v.title ?? null },
        });
      }

      // 7. Sync inventory item map for all tracked variants
      await syncInventoryItemMap(
        shop,
        storeSession?.plan,
        trackedVariants
          .filter((v) => v.legacyResourceId && v.inventoryItemId)
          .map((v) => ({ inventoryItemId: v.inventoryItemId!, productId, variantId: v.legacyResourceId })),
      ).catch((err) => console.error("[Webhook] inventory_item_map sync failed:", err));

      // Always publish real-time update event so frontend updates instantly
      console.log(`[Webhook:Products] ✔ Successfully synced product ${productId} (${titleToUse}) for ${shop}`);
      invalidateShopCache(shop).catch(() => {});
      publishEvent(shop, ["products", "product-detail", "dashboard", "analytics"]).catch(() => {});
    }
  }

  } catch (err) {
    console.error(`[Webhook] products handler error for ${shop}:`, err instanceof Error ? err.message : err);
    // Return 200 so Shopify doesn't retry — the error is logged for investigation.
  }

  return new Response(null, { status: 200 });
};
