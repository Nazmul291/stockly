import type { LoaderFunctionArgs } from "react-router";
import { Outlet, NavLink, useLoaderData, Form } from "react-router";
import { requireAdmin } from "../lib/admin-auth.server";
import prisma from "../db.server";
import { ADMIN_ACCENT } from "../components/admin/AdminUI";

// Shell for every /admin/* page. Guards the whole subtree — a child route
// doesn't have to remember to call requireAdmin itself.
export const loader = async ({ request }: LoaderFunctionArgs) => {
  const admin = await requireAdmin(request);
  // Heartbeat: the chat API treats an agent seen within AGENT_ONLINE_MS as
  // available and suppresses the AI reply. Navigating the portal is the
  // signal that someone is actually at the desk.
  await prisma.adminUser.update({ where: { id: admin.id }, data: { lastSeenAt: new Date() } }).catch(() => {});
  return { admin };
};

const NAV = [
  { to: "/admin", label: "Dashboard", end: true },
  { to: "/admin/shops", label: "Stores / Shops" },
  { to: "/admin/promotions", label: "Promotions / Leads" },
  { to: "/admin/support", label: "Support" },
  { to: "/admin/users", label: "Users" },
  { to: "/admin/system", label: "System & Tools" },
];

export default function AdminLayout() {
  const { admin } = useLoaderData<typeof loader>();

  return (
    <div style={{ minHeight: "100vh", background: "#f6f6f7", fontFamily: "Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif" }}>
      <header style={{ background: ADMIN_ACCENT, color: "#fff", padding: "0 24px", display: "flex", alignItems: "center", justifyContent: "space-between", height: 56 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 26 }}>
          <span style={{ fontWeight: 700, fontSize: 15 }}>Stockly Admin</span>
          <nav style={{ display: "flex", gap: 4 }}>
            {NAV.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                style={({ isActive }) => ({
                  color: "#fff",
                  textDecoration: "none",
                  fontSize: 13.5,
                  fontWeight: 600,
                  padding: "6px 12px",
                  borderRadius: 6,
                  background: isActive ? "rgba(255,255,255,0.18)" : "transparent",
                })}
              >
                {item.label}
              </NavLink>
            ))}
          </nav>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <span style={{ fontSize: 12.5, opacity: 0.9 }}>
            {admin.username}
            {admin.role === "ADMIN" ? " · Admin" : ""}
          </span>
          {/* A POST, not a link — signing out is a state change and must not
              be triggerable by a prefetch or a crawler. */}
          <Form method="post" action="/admin/logout">
            <button type="submit" style={{ background: "rgba(255,255,255,0.15)", border: "none", color: "#fff", fontSize: 12.5, fontWeight: 600, padding: "5px 12px", borderRadius: 6, cursor: "pointer" }}>
              Sign out
            </button>
          </Form>
        </div>
      </header>

      <main style={{ maxWidth: 1100, margin: "0 auto", padding: "24px 24px 48px" }}>
        <Outlet />
      </main>
    </div>
  );
}
