import prisma from "../db.server";
import { unauthenticated } from "../shopify.server";
import { registerPaidWebhooks, revokePaidWebhooks } from "./webhook-manager.server";
import { syncInventoryItemMap } from "./inventory-item-map.server";

export interface WebhookSyncSummary {
  totalShops: number;
  paidShops: number;
  unpaidShops: number;
  registeredWebhooks: number;
  skippedWebhooks: number;
  revokedWebhooks: number;
  errors: string[];
}

export interface InventoryMapSummary {
  totalShops: number;
  processedShops: number;
  totalMapped: number;
  errors: string[];
}

export interface ImageBackfillSummary {
  totalShops: number;
  totalUpdated: number;
  errors: string[];
}

export interface CleanupArchivedSummary {
  totalShops: number;
  totalFound: number;
  totalDeleted: number;
  apply: boolean;
  errors: string[];
}

/**
 * 1. Synchronize Webhooks for all shops:
 *    - Registers webhooks for shops on paid plans (basic, pro, enterprise)
 *    - Revokes webhooks for shops with no active paid plan
 */
export async function syncAllPaidWebhooksAction(): Promise<WebhookSyncSummary> {
  const sessions = await prisma.session.findMany({
    where: { isOnline: false },
    select: { shop: true, plan: true },
  });

  const summary: WebhookSyncSummary = {
    totalShops: sessions.length,
    paidShops: 0,
    unpaidShops: 0,
    registeredWebhooks: 0,
    skippedWebhooks: 0,
    revokedWebhooks: 0,
    errors: [],
  };

  for (const session of sessions) {
    const { shop, plan } = session;
    const isPaid = Boolean(plan && ["basic", "pro", "enterprise"].includes(plan));

    try {
      const { admin } = await unauthenticated.admin(shop);

      if (isPaid) {
        summary.paidShops++;
        const result = await registerPaidWebhooks(admin, shop);
        summary.registeredWebhooks += result.registered.length;
        summary.skippedWebhooks += result.skipped.length;
        if (result.errors.length > 0) {
          summary.errors.push(`${shop}: ${result.errors.join(", ")}`);
        }
      } else {
        summary.unpaidShops++;
        const result = await revokePaidWebhooks(admin, shop);
        summary.revokedWebhooks += result.revoked.length;
        if (result.errors.length > 0) {
          summary.errors.push(`${shop}: ${result.errors.join(", ")}`);
        }
      }
    } catch (err) {
      const msg = `${shop}: ${err instanceof Error ? err.message : String(err)}`;
      summary.errors.push(msg);
    }
  }

  return summary;
}

/**
 * 2. Backfill Inventory Item Map:
 *    Populates inventory_item_map so webhooks can resolve variant IDs without Admin API calls.
 */
export async function backfillInventoryMapAction(): Promise<InventoryMapSummary> {
  const NODES_QUERY = `#graphql
    query getVariantInventoryItems($ids: [ID!]!) {
      nodes(ids: $ids) {
        id
        ... on ProductVariant {
          inventoryItem { id }
        }
      }
    }
  `;
  const CHUNK = 100;

  const shops = await prisma.session.findMany({
    where: { isOnline: false },
    select: { shop: true, plan: true },
  });

  const summary: InventoryMapSummary = {
    totalShops: shops.length,
    processedShops: 0,
    totalMapped: 0,
    errors: [],
  };

  for (const { shop, plan } of shops) {
    const rows = await prisma.inventoryTracking.findMany({
      where: { shop },
      select: { productId: true, variantId: true, monitoringEnabled: true },
    });
    if (rows.length === 0) continue;

    let admin;
    try {
      ({ admin } = await unauthenticated.admin(shop));
    } catch (err) {
      summary.errors.push(`${shop}: No valid session (${err instanceof Error ? err.message : err})`);
      continue;
    }

    let mappedForShop = 0;
    for (let i = 0; i < rows.length; i += CHUNK) {
      const chunk = rows.slice(i, i + CHUNK);
      const gids = chunk.map((r) => `gid://shopify/ProductVariant/${r.variantId.toString()}`);

      let nodes: Array<{ id: string; inventoryItem?: { id: string } | null } | null> = [];
      try {
        const res = await admin.graphql(NODES_QUERY, { variables: { ids: gids } });
        const json = await res.json();
        nodes = json.data?.nodes ?? [];
      } catch (err) {
        summary.errors.push(`${shop} chunk ${i}: ${err instanceof Error ? err.message : err}`);
        continue;
      }

      const entries = chunk.flatMap((r, j) => {
        const inventoryItemGid = nodes[j]?.inventoryItem?.id;
        if (!inventoryItemGid) return [];
        return [{
          inventoryItemId: inventoryItemGid.split("/").pop() as string,
          productId: r.productId,
          variantId: r.variantId,
          monitoringEnabled: r.monitoringEnabled,
        }];
      });

      await syncInventoryItemMap(shop, plan, entries);
      mappedForShop += entries.length;
    }

    summary.totalMapped += mappedForShop;
    summary.processedShops++;
  }

  return summary;
}

/**
 * 3. Backfill Product Images:
 *    Populates image_url and image_alt on inventory_tracking rows.
 */
export async function backfillProductImagesAction(): Promise<ImageBackfillSummary> {
  const NODES_QUERY = `#graphql
    query getProductImages($ids: [ID!]!) {
      nodes(ids: $ids) {
        id
        ... on Product { featuredMedia { preview { image { url altText } } } }
      }
    }
  `;
  const CHUNK = 100;

  const shops = await prisma.session.findMany({
    where: { isOnline: false },
    select: { shop: true },
  });

  const summary: ImageBackfillSummary = {
    totalShops: shops.length,
    totalUpdated: 0,
    errors: [],
  };

  for (const { shop } of shops) {
    const rows = await prisma.inventoryTracking.findMany({
      where: { shop, imageUrl: null },
      select: { productId: true },
    });
    if (rows.length === 0) continue;

    let admin;
    try {
      ({ admin } = await unauthenticated.admin(shop));
    } catch (err) {
      summary.errors.push(`${shop}: No valid session (${err instanceof Error ? err.message : err})`);
      continue;
    }

    for (let i = 0; i < rows.length; i += CHUNK) {
      const chunk = rows.slice(i, i + CHUNK);
      const gids = chunk.map((r) => `gid://shopify/Product/${r.productId}`);

      try {
        const res = await admin.graphql(NODES_QUERY, { variables: { ids: gids } });
        const json = await res.json();
        const nodes = json.data?.nodes ?? [];

        for (let j = 0; j < chunk.length; j++) {
          const node = nodes[j];
          const image = node?.featuredMedia?.preview?.image;
          if (!image?.url) continue;

          await prisma.inventoryTracking.updateMany({
            where: { shop, productId: chunk[j].productId },
            data: { imageUrl: image.url, imageAlt: image.altText ?? null },
          });
          summary.totalUpdated++;
        }
      } catch (err) {
        summary.errors.push(`${shop} chunk ${i}: ${err instanceof Error ? err.message : err}`);
      }
    }
  }

  return summary;
}

/**
 * 4. Cleanup Archived Products:
 *    Removes tracking rows for products no longer active in Shopify.
 */
export async function cleanupArchivedProductsAction(apply: boolean): Promise<CleanupArchivedSummary> {
  const NODES_QUERY = `#graphql
    query getProductStatuses($ids: [ID!]!) {
      nodes(ids: $ids) {
        id
        ... on Product { status }
      }
    }
  `;
  const CHUNK = 100;

  const shops = await prisma.session.findMany({
    where: { isOnline: false },
    select: { shop: true },
  });

  const summary: CleanupArchivedSummary = {
    totalShops: shops.length,
    totalFound: 0,
    totalDeleted: 0,
    apply,
    errors: [],
  };

  for (const { shop } of shops) {
    const rows = await prisma.inventoryTracking.findMany({
      where: { shop },
      select: { productId: true, productTitle: true },
    });
    if (rows.length === 0) continue;

    let admin;
    try {
      ({ admin } = await unauthenticated.admin(shop));
    } catch (err) {
      summary.errors.push(`${shop}: No valid session (${err instanceof Error ? err.message : err})`);
      continue;
    }

    const staleIds: bigint[] = [];

    for (let i = 0; i < rows.length; i += CHUNK) {
      const chunk = rows.slice(i, i + CHUNK);
      const gids = chunk.map((r) => `gid://shopify/Product/${r.productId}`);

      try {
        const res = await admin.graphql(NODES_QUERY, { variables: { ids: gids } });
        const json = await res.json();
        const nodes = json.data?.nodes ?? [];

        for (let j = 0; j < chunk.length; j++) {
          const node = nodes[j];
          if (!node || node.status !== "ACTIVE") {
            staleIds.push(chunk[j].productId);
          }
        }
      } catch (err) {
        summary.errors.push(`${shop} chunk ${i}: ${err instanceof Error ? err.message : err}`);
      }
    }

    summary.totalFound += staleIds.length;

    if (apply && staleIds.length > 0) {
      const deleted = await prisma.inventoryTracking.deleteMany({
        where: { shop, productId: { in: staleIds } },
      });
      summary.totalDeleted += deleted.count;
    }
  }

  return summary;
}
