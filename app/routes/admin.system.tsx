import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { useState } from "react";
import prisma from "../db.server";
import { requireAdmin } from "../lib/admin-auth.server";
import { AdminCard, AdminButton, AdminBanner, AdminStat, ADMIN_ACCENT } from "../components/admin/AdminUI";
import {
  syncAllPaidWebhooksAction,
  backfillInventoryMapAction,
  backfillProductImagesAction,
  cleanupArchivedProductsAction,
  type WebhookSyncSummary,
  type InventoryMapSummary,
  type ImageBackfillSummary,
  type CleanupArchivedSummary,
} from "../lib/system-maintenance.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  await requireAdmin(request);

  const [totalStores, paidStores, unpaidStores, totalProducts, missingImagesCount] = await Promise.all([
    prisma.session.count({ where: { isOnline: false } }),
    prisma.session.count({ where: { isOnline: false, plan: { in: ["basic", "pro", "enterprise"] } } }),
    prisma.session.count({ where: { isOnline: false, plan: null } }),
    prisma.inventoryTracking.count(),
    prisma.inventoryTracking.count({ where: { imageUrl: null } }),
  ]);

  return {
    totalStores,
    paidStores,
    unpaidStores,
    totalProducts,
    missingImagesCount,
  };
};

type ActionResult =
  | { type: "sync_webhooks"; data: WebhookSyncSummary }
  | { type: "backfill_inventory_map"; data: InventoryMapSummary }
  | { type: "backfill_images"; data: ImageBackfillSummary }
  | { type: "cleanup_archived"; data: CleanupArchivedSummary }
  | { error: string };

export const action = async ({ request }: ActionFunctionArgs) => {
  await requireAdmin(request);
  const formData = await request.formData();
  const intent = formData.get("intent");

  try {
    if (intent === "sync_webhooks") {
      const data = await syncAllPaidWebhooksAction();
      return { type: "sync_webhooks", data };
    }

    if (intent === "backfill_inventory_map") {
      const data = await backfillInventoryMapAction();
      return { type: "backfill_inventory_map", data };
    }

    if (intent === "backfill_images") {
      const data = await backfillProductImagesAction();
      return { type: "backfill_images", data };
    }

    if (intent === "cleanup_archived") {
      const apply = formData.get("apply") === "true";
      const data = await cleanupArchivedProductsAction(apply);
      return { type: "cleanup_archived", data };
    }

    return { error: "Unknown intent" };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
};

export default function AdminSystemPage() {
  const stats = useLoaderData<typeof loader>();
  const fetcher = useFetcher<ActionResult>();
  const [cleanupApplyMode, setCleanupApplyMode] = useState(false);

  const isSubmitting = fetcher.state !== "idle";
  const actionData = fetcher.data;

  return (
    <>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 20 }}>
        <div>
          <h1 style={{ margin: 0, fontSize: 20, fontWeight: 700, color: "#111827" }}>System & Operations</h1>
          <p style={{ margin: "4px 0 0", fontSize: 13.5, color: "#6b7280" }}>
            Execute background maintenance tasks, backfills, and webhook subscriptions directly from the admin panel.
          </p>
        </div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(140px,1fr))", gap: 12, marginBottom: 20 }}>
        <AdminStat label="Total Stores" value={stats.totalStores} accent />
        <AdminStat label="Paid Stores" value={stats.paidStores} />
        <AdminStat label="Unpaid Stores" value={stats.unpaidStores} />
        <AdminStat label="Tracked Variants" value={stats.totalProducts} />
        <AdminStat label="Missing Images" value={stats.missingImagesCount} />
      </div>

      {actionData && "error" in actionData && (
        <AdminBanner tone="error">
          <strong>Error executing task:</strong> {actionData.error}
        </AdminBanner>
      )}

      {actionData && "type" in actionData && actionData.type === "sync_webhooks" && (
        <AdminBanner tone="success">
          <div>
            <strong>Webhook Sync Complete:</strong>
            <div style={{ marginTop: 6, fontSize: 13 }}>
              • Processed <strong>{actionData.data.totalShops}</strong> total shops ({actionData.data.paidShops} paid, {actionData.data.unpaidShops} unpaid).<br />
              • Registered <strong>{actionData.data.registeredWebhooks}</strong> webhook(s) for paid stores.<br />
              • Revoked <strong>{actionData.data.revokedWebhooks}</strong> webhook(s) from unpaid stores.<br />
              • Skipped <strong>{actionData.data.skippedWebhooks}</strong> already active webhook(s).<br />
              {actionData.data.errors.length > 0 && (
                <span style={{ color: "#991b1b" }}>• Encountered {actionData.data.errors.length} warning/error(s).</span>
              )}
            </div>
          </div>
        </AdminBanner>
      )}

      {actionData && "type" in actionData && actionData.type === "backfill_inventory_map" && (
        <AdminBanner tone="success">
          <div>
            <strong>Inventory Item Map Sync Complete:</strong>
            <div style={{ marginTop: 6, fontSize: 13 }}>
              • Successfully mapped <strong>{actionData.data.totalMapped}</strong> inventory item(s) across <strong>{actionData.data.processedShops}</strong> shop(s).<br />
              {actionData.data.errors.length > 0 && (
                <span style={{ color: "#991b1b" }}>• Errors: {actionData.data.errors.join(", ")}</span>
              )}
            </div>
          </div>
        </AdminBanner>
      )}

      {actionData && "type" in actionData && actionData.type === "backfill_images" && (
        <AdminBanner tone="success">
          <div>
            <strong>Product Images Backfill Complete:</strong>
            <div style={{ marginTop: 6, fontSize: 13 }}>
              • Updated <strong>{actionData.data.totalUpdated}</strong> product image(s).<br />
              {actionData.data.errors.length > 0 && (
                <span style={{ color: "#991b1b" }}>• Errors: {actionData.data.errors.join(", ")}</span>
              )}
            </div>
          </div>
        </AdminBanner>
      )}

      {actionData && "type" in actionData && actionData.type === "cleanup_archived" && (
        <AdminBanner tone="success">
          <div>
            <strong>Archived Products Cleanup Complete ({actionData.data.apply ? "Applied" : "Dry Run"}):</strong>
            <div style={{ marginTop: 6, fontSize: 13 }}>
              • Found <strong>{actionData.data.totalFound}</strong> stale/archived product(s).<br />
              {actionData.data.apply ? (
                <span>• Permanently deleted <strong>{actionData.data.totalDeleted}</strong> stale tracking row(s).</span>
              ) : (
                <span>• Dry-run mode: No rows were deleted. Toggle "Apply Deletion" to remove them.</span>
              )}
            </div>
          </div>
        </AdminBanner>
      )}

      {/* Tool 1: Dynamic Webhook Manager */}
      <AdminCard title="1. Paid Webhooks Synchronizer">
        <p style={{ margin: "0 0 14px", fontSize: 13.5, color: "#4b5563", lineHeight: 1.5 }}>
          Registers high-frequency webhooks (<code>inventory_levels/update</code>, <code>products/*</code>) for stores on an active paid plan (Basic, Pro, Enterprise), and revokes webhooks from free/unpaid stores.
        </p>
        <fetcher.Form method="post">
          <input type="hidden" name="intent" value="sync_webhooks" />
          <AdminButton type="submit" disabled={isSubmitting}>
            {isSubmitting ? "Processing Webhook Sync..." : "Sync Paid & Revoke Unpaid Webhooks"}
          </AdminButton>
        </fetcher.Form>
      </AdminCard>

      {/* Tool 2: Inventory Item Map Backfill */}
      <AdminCard title="2. Inventory Item Map Backfill">
        <p style={{ margin: "0 0 14px", fontSize: 13.5, color: "#4b5563", lineHeight: 1.5 }}>
          Populates the <code>inventory_item_map</code> table for all shops so incoming inventory update webhooks resolve variants immediately without making Shopify Admin API calls.
        </p>
        <fetcher.Form method="post">
          <input type="hidden" name="intent" value="backfill_inventory_map" />
          <AdminButton type="submit" variant="secondary" disabled={isSubmitting}>
            {isSubmitting ? "Running Backfill..." : "Run Inventory Item Map Sync"}
          </AdminButton>
        </fetcher.Form>
      </AdminCard>

      {/* Tool 3: Product Images Backfill */}
      <AdminCard title="3. Product Images Backfill">
        <p style={{ margin: "0 0 14px", fontSize: 13.5, color: "#4b5563", lineHeight: 1.5 }}>
          Fetches missing product and variant featured image URLs from Shopify and populates the local database cache to prevent live API requests on the products page.
        </p>
        <fetcher.Form method="post">
          <input type="hidden" name="intent" value="backfill_images" />
          <AdminButton type="submit" variant="secondary" disabled={isSubmitting}>
            {isSubmitting ? "Backfilling Images..." : "Backfill Missing Product Images"}
          </AdminButton>
        </fetcher.Form>
      </AdminCard>

      {/* Tool 4: Cleanup Archived Products */}
      <AdminCard title="4. Archived / Draft Products Cleanup">
        <p style={{ margin: "0 0 14px", fontSize: 13.5, color: "#4b5563", lineHeight: 1.5 }}>
          Scans Shopify product statuses and purges tracking records for products that have been archived, set to draft, or deleted from Shopify.
        </p>
        <fetcher.Form method="post">
          <input type="hidden" name="intent" value="cleanup_archived" />
          <input type="hidden" name="apply" value={cleanupApplyMode ? "true" : "false"} />
          <div style={{ display: "flex", alignItems: "center", gap: 14, marginBottom: 12 }}>
            <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13.5, color: "#374151", cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={cleanupApplyMode}
                onChange={(e) => setCleanupApplyMode(e.target.checked)}
                style={{ cursor: "pointer", accentColor: ADMIN_ACCENT }}
              />
              <strong>Apply deletion</strong> (Unchecked = Dry Run simulation only)
            </label>
          </div>
          <AdminButton type="submit" variant={cleanupApplyMode ? "danger" : "secondary"} disabled={isSubmitting}>
            {isSubmitting ? "Cleaning Up..." : cleanupApplyMode ? "Delete Archived Products Tracking" : "Run Dry Run (Find Stale Products)"}
          </AdminButton>
        </fetcher.Form>
      </AdminCard>
    </>
  );
}
