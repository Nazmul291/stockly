import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { invalidateShopCache } from "../lib/shop-cache.server";
import { invalidateBillingCache } from "../services/billing.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop } = await authenticate.webhook(request);

  // Evict all in-memory and Redis cache entries for this shop before deleting
  // DB rows — ensures no stale session/settings/billing data lingers in memory
  // on the same process after the shop data is gone.
  await invalidateShopCache(shop);
  invalidateBillingCache(shop);

  // Mark webhooks revoked on promotional lead if it exists.
  // PromotionalLead is intentionally NOT deleted on app uninstall so that
  // promotional plans, remaining days, and marketing contact history survive
  // re-installs. Full erasure is handled via SHOP_REDACT compliance webhook.
  try {
    await prisma.promotionalLead.updateMany({
      where: { shop },
      data: { webhooksRevokedAt: new Date() },
    });
  } catch {
    // Non-fatal
  }

  // Delete in dependency order: children before parents to respect FK constraints.
  // Note: many of these cascade automatically when Session is deleted (see schema
  // onDelete: Cascade annotations), but we delete them explicitly here to keep
  // this handler self-documenting and to handle models without FK cascades.

  // Step 1: Leaf models (no dependents)
  await prisma.$transaction([
    // PurchaseOrderLineItem cascades from PurchaseOrder, but delete explicitly
    // in case any orphaned rows exist.
    prisma.purchaseOrderLineItem.deleteMany({
      where: { purchaseOrder: { shop } },
    }),
    // InventoryTransferLineItem cascades from InventoryTransfer
    prisma.inventoryTransferLineItem.deleteMany({
      where: { transfer: { shop } },
    }),
    // ChatMessage cascades from ChatConversation
    prisma.chatMessage.deleteMany({
      where: { conversation: { shopId: shop } },
    }),
  ]);

  // Step 2: Parent models whose children are now gone
  await prisma.$transaction([
    prisma.purchaseOrder.deleteMany({ where: { shop } }),
    prisma.inventoryTransfer.deleteMany({ where: { shop } }),
    prisma.chatConversation.deleteMany({ where: { shopId: shop } }),
    prisma.supplier.deleteMany({ where: { shop } }),
    prisma.shippingLocation.deleteMany({ where: { shop } }),
    prisma.forecastCollectionMember.deleteMany({ where: { shop } }),
    prisma.forecastRule.deleteMany({ where: { shop } }),
    prisma.backInStockSubscriber.deleteMany({ where: { shop } }),
    prisma.dashboardSnapshot.deleteMany({ where: { shop } }),
    prisma.alertHistory.deleteMany({ where: { shop } }),
    prisma.inventoryTracking.deleteMany({ where: { shop } }),
    prisma.inventoryItemMap.deleteMany({ where: { shop } }),
    prisma.asanaEventMapping.deleteMany({ where: { shop } }),
    prisma.inventoryBuffer.deleteMany({ where: { shop } }),
    prisma.syncState.deleteMany({ where: { shop } }),
    prisma.storeSettings.deleteMany({ where: { shop } }),
    prisma.setupProgress.deleteMany({ where: { shop } }),
  ]);

  // Step 3: Session last — many models cascade from it, but we already
  // deleted them above. Deleting Session also removes any remaining
  // cascades (InventoryItemMap, DashboardSnapshot, etc.) as a safety net.
  await prisma.session.deleteMany({ where: { shop } });

  console.log(`[Uninstall] All data deleted for ${shop} (PromotionalLead preserved)`);
  return new Response(null, { status: 200 });
};
