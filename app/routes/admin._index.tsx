import type { LoaderFunctionArgs } from "react-router";
import { useLoaderData, Link } from "react-router";
import prisma from "../db.server";
import { requireAdmin } from "../lib/admin-auth.server";
import { countDistinctProducts } from "../lib/inventory-rollup.server";
import { AdminCard, AdminStat, ADMIN_ACCENT } from "../components/admin/AdminUI";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  await requireAdmin(request);
  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

  // One round trip instead of eight sequential ones — this is the portal's
  // landing page and every number here is independent.
  const [openChats, totalChats, activeAgents, totalAdminUsers, trackedProducts, alerts30d, activeStores] =
    await Promise.all([
      prisma.chatConversation.count({ where: { status: "OPEN" } }),
      prisma.chatConversation.count(),
      prisma.adminUser.count({ where: { role: "SUPPORT_AGENT", isActive: true } }),
      prisma.adminUser.count(),
      countDistinctProducts({ monitoringEnabled: true }),
      prisma.alertHistory.count({ where: { sentAt: { gte: thirtyDaysAgo } } }),
      prisma.session.count({ where: { isOnline: false } }),
    ]);

  return { openChats, totalChats, activeAgents, totalAdminUsers, trackedProducts, alerts30d, activeStores };
};

export default function AdminDashboard() {
  const d = useLoaderData<typeof loader>();

  return (
    <>
      <h1 style={{ margin: "0 0 20px", fontSize: 20, fontWeight: 700, color: "#111827" }}>Dashboard</h1>

      <AdminCard
        title="Support"
        action={<Link to="/admin/support" style={{ fontSize: 13, fontWeight: 600, color: ADMIN_ACCENT, textDecoration: "none" }}>Open inbox →</Link>}
      >
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(150px,1fr))", gap: 12 }}>
          <AdminStat label="Open chats" value={d.openChats} accent />
          <AdminStat label="Total chats" value={d.totalChats} />
          <AdminStat label="Active agents" value={d.activeAgents} />
          <AdminStat label="Admin users" value={d.totalAdminUsers} />
        </div>
      </AdminCard>

      <AdminCard title="Overview">
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(150px,1fr))", gap: 12 }}>
          <AdminStat label="Tracked products" value={d.trackedProducts} accent />
          <AdminStat label="Alerts (30d)" value={d.alerts30d} />
          <AdminStat label="Active stores" value={d.activeStores} />
        </div>
      </AdminCard>
    </>
  );
}
