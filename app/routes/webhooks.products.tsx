import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { canAddProduct } from "../lib/plan-enforcement";
import { canUseFeature } from "../lib/plan-limits";
import { publishEvent } from "../lib/broadcast.server";
import { syncInventoryItemMap, deleteInventoryItemMapForProducts } from "../lib/inventory-item-map.server";
import { getCachedSession } from "../lib/shop-cache.server";
import { getPromotionalStatus } from "../services/promotions.server";

type WebhookAdminClient = Awaited<ReturnType<typeof authenticate.webhook>>["admin"];

type ProductVariantPayload = {
  id?: number | string;
  title?: string | null;
  sku?: string | null;
  inventory_management?: string | null;
  inventory_quantity?: number | null;
  // Shopify's REST product payload carries this per variant — it's what
  // inventory_item_map is keyed by, so the inventory webhook can resolve an
  // event without calling the Admin API.
  inventory_item_id?: number | string | null;
};

type ProductWebhookPayload = {
  id?: number | string;
  title?: string;
  status?: string;
  // REST shape: a single comma-separated string ("a, b"), not an array —
  // unlike the GraphQL sync path, where tags is string[].
  tags?: string;
  vendor?: string;
  image?: { src?: string | null; alt?: string | null } | null;
  variants?: ProductVariantPayload[];
};

type ProductVariantsInventoryResponse = {
  data?: {
    product: {
      customThreshold: { value: string } | null;
      variants: { edges: Array<{ node: { legacyResourceId: string; inventoryQuantity: number | null } }> } | null;
    } | null;
  };
};

// The REST payload's inventory_quantity is only a single location's count,
// unreliable for multi-location stores — inventoryQuantity on a GraphQL
// variant is the reliable cross-location total (same field
// webhooks.inventory.tsx uses). Fetched once per product so a freshly
// (re)created product is seeded with its true quantity/status instead of
// guessing — see the PRODUCTS_CREATE handler below for why that matters.
const PRODUCT_VARIANTS_INVENTORY_QUERY = `
  query getProductVariantsInventory($id: ID!) {
    product(id: $id) {
      customThreshold: metafield(namespace: "stock_alert", key: "custom_threshold") { value }
      variants(first: 100) {
        edges {
          node { legacyResourceId inventoryQuantity }
        }
      }
    }
  }
`;

async function fetchTrueInventory(
  admin: WebhookAdminClient | undefined,
  shop: string,
  productId: string,
): Promise<{ qtyByVariantId: Map<string, number>; customThreshold: number | null } | null> {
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
    const res = await client.graphql(PRODUCT_VARIANTS_INVENTORY_QUERY, {
      variables: { id: `gid://shopify/Product/${productId}` },
    });
    const json: ProductVariantsInventoryResponse = await res.json();
    const p = json.data?.product;
    if (!p) return null;
    const qtyByVariantId = new Map<string, number>();
    for (const edge of p.variants?.edges ?? []) {
      qtyByVariantId.set(edge.node.legacyResourceId, edge.node.inventoryQuantity ?? 0);
    }
    const customThreshold = p.customThreshold?.value ? parseInt(p.customThreshold.value) : null;
    return { qtyByVariantId, customThreshold };
  } catch {
    return null;
  }
}

export const action = async ({ request }: ActionFunctionArgs) => {
  const { topic, shop, payload, admin } = await authenticate.webhook(request);

  // ── Guard 1: Drop & unsubscribe unknown or unpaid shops ─────────────────
  // Returning HTTP 410 Gone instructs Shopify to permanently delete the webhook
  // subscription for this store on Shopify's side, stopping future delivery attempts.
  const [session, promo] = await Promise.all([
    getCachedSession(shop),
    getPromotionalStatus(shop).catch(() => ({ isPromotionalActive: false })),
  ]);
  if (!session) {
    console.warn(`[Webhook:Products] Dropping event & responding 410 Gone for non-existent shop ${shop}`);
    return new Response(null, { status: 410 });
  }

  const isPaid = Boolean(
    (session.plan && ["basic", "pro", "enterprise"].includes(session.plan)) ||
    promo?.isPromotionalActive
  );
  if (!isPaid) {
    console.log(`[Webhook:Products] Dropping event & responding 410 Gone for unpaid shop ${shop} (plan: ${session.plan || "free"}, promo: ${promo?.isPromotionalActive})`);
    return new Response(null, { status: 410 });
  }

  const data = payload as ProductWebhookPayload;

  try {

  if (topic === "PRODUCTS_CREATE") {
    const productId = data?.id?.toString();
    if (!productId) return new Response(null, { status: 200 });

    // Skip variants with inventory tracking disabled in Shopify individually
    // rather than skipping the whole product.
    const variants: ProductVariantPayload[] = data?.variants ?? [];
    const trackedVariants = variants.filter((v) => v.inventory_management === "shopify");
    if (trackedVariants.length === 0) return new Response(null, { status: 200 });

    // Respect the plan's product cap — don't add if the merchant is already at the limit.
    const { canAdd } = await canAddProduct(shop);
    if (!canAdd) {
      console.log(`[Webhook] Product ${productId} not added — plan limit reached for ${shop}`);
      return new Response(null, { status: 200 });
    }

    const title: string = data?.title ?? "Unknown";
    const imageUrl: string | null = data?.image?.src ?? null;
    const imageAlt: string | null = data?.image?.alt ?? null;

    // Seed the true status from the reliable cross-location quantity rather
    // than the REST payload's (single-location, unreliable) inventory_quantity
    // or a hardcoded "in_stock" — a product created while already out of
    // stock would otherwise sit mislabeled "in_stock" until its next real
    // inventory change, silently swallowing that eventual restock alert
    // (previousStatus already "in_stock" == no transition == no alert).
    const [settings, storeSession, trueInventory] = await Promise.all([
      prisma.storeSettings.findUnique({ where: { shop } }),
      getCachedSession(shop),
      fetchTrueInventory(admin, shop, productId),
    ]);
    const globalThreshold = settings?.lowStockThreshold ?? 5;
    const effectiveThreshold =
      canUseFeature(storeSession?.plan, "perProductThresholds") && trueInventory?.customThreshold != null
        ? trueInventory.customThreshold
        : globalThreshold;
    const statusFor = (qty: number): "in_stock" | "low_stock" | "out_of_stock" =>
      qty <= 0 ? "out_of_stock" : qty <= effectiveThreshold ? "low_stock" : "in_stock";

    for (const v of trackedVariants) {
      const variantId = v.id?.toString();
      if (!variantId) continue;
      const qty = trueInventory?.qtyByVariantId.get(variantId) ?? (v.inventory_quantity ?? 0);
      const status = statusFor(qty);

      await prisma.inventoryTracking.upsert({
        where: { shop_variantId: { shop, variantId: BigInt(variantId) } },
        update: { productTitle: title, variantTitle: v.title ?? null, sku: v.sku || null, imageUrl, imageAlt },
        create: {
          shop,
          productId: BigInt(productId),
          variantId: BigInt(variantId),
          productTitle: title,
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
        .filter((v) => v.id && v.inventory_item_id)
        .map((v) => ({
          inventoryItemId: v.inventory_item_id!,
          productId,
          variantId: v.id!,
        })),
    ).catch((err) => console.error("[Webhook] inventory_item_map sync failed:", err));

    console.log(`[Webhook] Auto-added new product ${productId} (${title}) — ${trackedVariants.length} variant(s) for ${shop}`);
    publishEvent(shop, ["products", "dashboard", "analytics"]).catch(() => {});
  }

  if (topic === "PRODUCTS_DELETE") {
    const productId = data?.id?.toString();
    if (productId) {
      await prisma.inventoryTracking.deleteMany({
        where: { shop, productId: BigInt(productId) },
      });
      await deleteInventoryItemMapForProducts(shop, [productId]).catch(() => {});
      publishEvent(shop, ["products", "dashboard", "analytics"]).catch(() => {});
    }
  }

  if (topic === "PRODUCTS_UPDATE") {
    const productId = data?.id?.toString();
    if (!productId) return new Response(null, { status: 200 });

    const title: string = data?.title ?? "Unknown";
    const variants: ProductVariantPayload[] = data?.variants ?? [];
    // This is a REST-shaped webhook payload (confirmed by the snake_case
    // fields elsewhere in this handler, e.g. inventory_management), and
    // Shopify's REST Admin API returns status as lowercase "active" /
    // "archived" / "draft" — NOT the GraphQL API's uppercase enum. Comparing
    // against "ACTIVE" unnormalized meant this branch fired on every single
    // PRODUCTS_UPDATE for a genuinely active product, deleting its tracking
    // rows on essentially any edit in Shopify admin.
    const shopifyStatus: string | undefined = data?.status?.toUpperCase();
    const imageUrl: string | null = data?.image?.src ?? null;
    const imageAlt: string | null = data?.image?.alt ?? null;

    if (shopifyStatus && shopifyStatus !== "ACTIVE") {
      // Product is no longer active (archived or draft) — stop tracking it entirely.
      await prisma.inventoryTracking.deleteMany({
        where: { shop, productId: BigInt(productId) },
      });
      await deleteInventoryItemMapForProducts(shop, [productId]).catch(() => {});
      publishEvent(shop, ["products", "dashboard", "analytics"]).catch(() => {});
      return new Response(null, { status: 200 });
    }

    if (shopifyStatus === "ACTIVE") {
      // 1. Separate tracked vs untracked variants from the webhook payload
      const trackedVariants = variants.filter((v) => v.inventory_management?.toLowerCase() === "shopify");
      const untrackedVariants = variants.filter((v) => v.inventory_management?.toLowerCase() !== "shopify");

      // 2. If any variants are untracked in Shopify, ensure they are removed from inventoryTracking
      if (untrackedVariants.length > 0) {
        const untrackedVariantIds = untrackedVariants
          .map((v) => v.id?.toString())
          .filter((id): id is string => Boolean(id))
          .map((id) => BigInt(id));
        if (untrackedVariantIds.length > 0) {
          await prisma.inventoryTracking.deleteMany({
            where: { shop, variantId: { in: untrackedVariantIds } },
          });
        }
      }

      // 3. If ALL variants are untracked, clean up the product completely
      if (trackedVariants.length === 0) {
        await prisma.inventoryTracking.deleteMany({
          where: { shop, productId: BigInt(productId) },
        });
        await deleteInventoryItemMapForProducts(shop, [productId]).catch(() => {});
        publishEvent(shop, ["products", "dashboard", "analytics"]).catch(() => {});
        return new Response(null, { status: 200 });
      }

      // 4. Identify which tracked variants are newly tracked vs already tracked
      const existingVariants = await prisma.inventoryTracking.findMany({
        where: { shop, productId: BigInt(productId) },
        select: { variantId: true },
      });
      const existingVariantIdSet = new Set(existingVariants.map((r) => r.variantId.toString()));
      const newlyTrackedVariants = trackedVariants.filter((v) => v.id && !existingVariantIdSet.has(v.id.toString()));

      let hadInventoryChanges = untrackedVariants.length > 0 && existingVariantIdSet.size > 0;

      if (newlyTrackedVariants.length > 0) {
        // If the product was not tracked at all before, check plan limit
        if (existingVariants.length === 0) {
          const { canAdd } = await canAddProduct(shop);
          if (!canAdd) {
            console.log(`[Webhook] Product ${productId} not added — plan limit reached for ${shop}`);
            return new Response(null, { status: 200 });
          }
        }

        const [settings, storeSession, trueInventory] = await Promise.all([
          prisma.storeSettings.findUnique({ where: { shop } }),
          getCachedSession(shop),
          fetchTrueInventory(admin, shop, productId),
        ]);
        const globalThreshold = settings?.lowStockThreshold ?? 5;
        const effectiveThreshold =
          canUseFeature(storeSession?.plan, "perProductThresholds") && trueInventory?.customThreshold != null
            ? trueInventory.customThreshold
            : globalThreshold;
        const statusFor = (qty: number): "in_stock" | "low_stock" | "out_of_stock" =>
          qty <= 0 ? "out_of_stock" : qty <= effectiveThreshold ? "low_stock" : "in_stock";

        for (const v of newlyTrackedVariants) {
          const variantId = v.id?.toString();
          if (!variantId) continue;
          const qty = trueInventory?.qtyByVariantId.get(variantId) ?? (v.inventory_quantity ?? 0);

          await prisma.inventoryTracking.upsert({
            where: { shop_variantId: { shop, variantId: BigInt(variantId) } },
            update: {
              productTitle: title,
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
              productTitle: title,
              variantTitle: v.title ?? null,
              sku: v.sku || null,
              currentQuantity: qty,
              previousQuantity: qty,
              inventoryStatus: statusFor(qty),
              imageUrl,
              imageAlt,
              monitoringEnabled: true,
            },
          });
        }
        hadInventoryChanges = true;
      }

      // 5. Always sync whole-product fields (title, image, tags, vendor)
      const rawTags: string | undefined = data?.tags;
      const normalizedTags = typeof rawTags === "string"
        ? (rawTags.split(",").map((t) => t.trim()).filter(Boolean).join(",") || null)
        : undefined;
      const rawVendor: string | undefined = data?.vendor;
      await prisma.inventoryTracking.updateMany({
        where: { shop, productId: BigInt(productId) },
        data: {
          ...(title ? { productTitle: title } : {}),
          imageUrl,
          imageAlt,
          ...(normalizedTags !== undefined ? { tags: normalizedTags } : {}),
          ...(typeof rawVendor === "string" ? { vendor: rawVendor.trim() || null } : {}),
        },
      });

      // 6. Sync SKU and variant title for tracked variants
      for (const v of trackedVariants) {
        const variantId = v.id?.toString();
        if (!variantId) continue;
        await prisma.inventoryTracking.updateMany({
          where: { shop, variantId: BigInt(variantId) },
          data: { sku: v.sku || null, variantTitle: v.title ?? null },
        });
      }

      // 7. Sync inventory item map for all tracked variants
      const session = await getCachedSession(shop);
      await syncInventoryItemMap(
        shop,
        session?.plan,
        trackedVariants
          .filter((v) => v.id && v.inventory_item_id)
          .map((v) => ({ inventoryItemId: v.inventory_item_id!, productId, variantId: v.id! })),
      ).catch((err) => console.error("[Webhook] inventory_item_map sync failed:", err));

      // Always publish real-time update event so frontend updates instantly
      console.log(`[Webhook] Synced product ${productId} (${title}) for ${shop}`);
      publishEvent(shop, ["products", "dashboard", "analytics"]).catch(() => {});
    }
  }

  } catch (err) {
    console.error(`[Webhook] products handler error for ${shop}:`, err instanceof Error ? err.message : err);
    // Return 200 so Shopify doesn't retry — the error is logged for investigation.
  }

  return new Response(null, { status: 200 });
};
