/**
 * Syncs paid-only webhooks (inventory_levels/update, products/*) across all shops in DB.
 * - Registers webhooks for shops on an active paid plan (basic, pro, enterprise).
 * - Revokes webhooks for shops with no active paid plan.
 *
 * Usage:
 *   npx tsx scripts/sync-all-paid-webhooks.ts
 */

import "dotenv/config";
import prisma from "../app/db.server";
import { unauthenticated } from "../app/shopify.server";
import { registerPaidWebhooks, revokePaidWebhooks } from "../app/lib/webhook-manager.server";
import { getPromotionalStatus } from "../app/services/promotions.server";
import type { PlanKey } from "../app/lib/billing-plans";

async function main() {
  console.log("[WebhookSync] Fetching all shops with offline sessions...");
  const sessions = await prisma.session.findMany({
    where: { isOnline: false },
    select: { shop: true, plan: true },
  });

  console.log(`[WebhookSync] Found ${sessions.length} shops.`);

  let registeredCount = 0;
  let revokedCount = 0;
  let errorCount = 0;

  for (const session of sessions) {
    const { shop, plan } = session;
    const promo = await getPromotionalStatus(shop).catch(() => ({ isPromotionalActive: false }));
    const isPaid = Boolean((plan && ["basic", "pro", "enterprise"].includes(plan)) || promo.isPromotionalActive);

    console.log(`\n[WebhookSync] Processing ${shop} (Plan: ${plan || "none"}, PromoActive: ${promo.isPromotionalActive})...`);

    try {
      const { admin } = await unauthenticated.admin(shop);

      if (isPaid) {
        const result = await registerPaidWebhooks(admin, shop);
        console.log(`  -> Registered: ${result.registered.join(", ") || "none"}`);
        console.log(`  -> Skipped (already active): ${result.skipped.join(", ") || "none"}`);
        if (result.errors.length > 0) {
          console.warn(`  -> Errors: ${result.errors.join("; ")}`);
          errorCount++;
        } else {
          registeredCount++;
        }
      } else {
        const result = await revokePaidWebhooks(admin, shop);
        console.log(`  -> Revoked: ${result.revoked.join(", ") || "none"}`);
        if (result.errors.length > 0) {
          console.warn(`  -> Errors: ${result.errors.join("; ")}`);
          errorCount++;
        } else {
          revokedCount++;
        }
      }
    } catch (err) {
      console.error(`  -> Failed to sync webhooks for ${shop}:`, err instanceof Error ? err.message : err);
      errorCount++;
    }
  }

  console.log(`\n[WebhookSync] Completed. Summary:`);
  console.log(`  - Paid shops processed: ${registeredCount}`);
  console.log(`  - Non-paid shops processed/revoked: ${revokedCount}`);
  console.log(`  - Errors encountered: ${errorCount}`);

  await prisma.$disconnect();
}

main().catch((err) => {
  console.error("[WebhookSync] Fatal error:", err);
  process.exit(1);
});
