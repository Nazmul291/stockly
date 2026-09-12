import prisma from '../db.server';
import { publishEvent } from './broadcast.server';
import { invalidateShopCache } from './shop-cache.server';

export const syncState = {
  async start(shop: string): Promise<void> {
    await prisma.syncState.upsert({
      where: { shop },
      create: { shop, running: true, progress: 5, startedAt: new Date() },
      update: { running: true, progress: 5, startedAt: new Date(), completedAt: null, syncedCount: null, error: null },
    });
  },

  async progress(shop: string, pct: number): Promise<void> {
    await prisma.syncState.upsert({
      where: { shop },
      create: { shop, running: true, progress: pct, startedAt: new Date() },
      update: { progress: pct },
    });
  },

  async done(shop: string, synced: number): Promise<void> {
    await prisma.syncState.upsert({
      where: { shop },
      create: { shop, running: false, progress: 100, startedAt: new Date(), completedAt: new Date(), syncedCount: synced },
      update: { running: false, progress: 100, completedAt: new Date(), syncedCount: synced, error: null },
    });
    // Tells the dashboard/products/product-detail pages to refresh in the background
    invalidateShopCache(shop).catch(() => {});
    publishEvent(shop, ['products', 'product-detail', 'dashboard', 'analytics']).catch(() => {});
  },

  async fail(shop: string, error: string): Promise<void> {
    await prisma.syncState.upsert({
      where: { shop },
      create: { shop, running: false, progress: 0, startedAt: new Date(), error },
      update: { running: false, progress: 0, error },
    });
  },

  async webhookReceived(shop: string): Promise<void> {
    await prisma.syncState.upsert({
      where: { shop },
      create: { shop, running: false, progress: 0, startedAt: new Date(), lastWebhookAt: new Date() },
      update: { lastWebhookAt: new Date() },
    });
  },

  async recordProductSynced(shop: string, count?: number): Promise<void> {
    const existing = await prisma.syncState.findUnique({ where: { shop } });
    const now = new Date();
    let productCount = existing?.syncedCount;
    if (productCount == null || productCount <= 0) {
      if (count && count > 0) {
        productCount = count;
      } else {
        const distinctRows = await prisma.inventoryTracking.groupBy({
          by: ['productId'],
          where: { shop },
        });
        productCount = distinctRows.length > 0 ? distinctRows.length : (count ?? 1);
      }
    }

    await prisma.syncState.upsert({
      where: { shop },
      create: {
        shop,
        running: false,
        progress: 100,
        startedAt: now,
        completedAt: now,
        syncedCount: productCount,
      },
      update: {
        completedAt: now,
        syncedCount: productCount,
        error: null,
      },
    });

    invalidateShopCache(shop).catch(() => {});
    publishEvent(shop, ['products', 'product-detail', 'dashboard', 'analytics']).catch(() => {});
  },

  async get(shop: string) {
    return prisma.syncState.findUnique({ where: { shop } });
  },
};
