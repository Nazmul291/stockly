import type { LoaderFunctionArgs, ActionFunctionArgs } from "react-router";
import { useLoaderData, useActionData, useNavigation, Form, useSearchParams } from "react-router";
import { useState } from "react";
import { requireAdmin } from "../lib/admin-auth.server";
import {
  getPromotionalLeadsAdmin,
  togglePromotionalSubscription,
  extendPromotionalAccess,
} from "../services/promotions.server";
import {
  AdminCard,
  AdminButton,
  AdminBanner,
  AdminStat,
  adminInput,
  adminTh,
  adminTd,
  ADMIN_ACCENT,
} from "../components/admin/AdminUI";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  await requireAdmin(request);
  const url = new URL(request.url);
  const query = url.searchParams.get("q") ?? "";
  const statusFilter = (url.searchParams.get("status") ?? "ALL") as
    | "ALL"
    | "SUBSCRIBED"
    | "UNSUBSCRIBED"
    | "ACTIVE_PROMO"
    | "EXPIRED_PROMO";
  const page = parseInt(url.searchParams.get("page") ?? "1", 10) || 1;

  const result = await getPromotionalLeadsAdmin({
    query,
    statusFilter,
    page,
    pageSize: 30,
  });

  return {
    ...result,
    query,
    statusFilter,
    leads: result.leads.map((l) => ({
      ...l,
      promotionalGrantedAt: l.promotionalGrantedAt?.toISOString() ?? null,
      promotionalEndsAt: l.promotionalEndsAt?.toISOString() ?? null,
      unsubscribedAt: l.unsubscribedAt?.toISOString() ?? null,
      createdAt: l.createdAt.toISOString(),
      updatedAt: l.updatedAt.toISOString(),
    })),
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  await requireAdmin(request);
  const form = await request.formData();
  const intent = form.get("intent") as string;
  const shop = ((form.get("shop") as string) ?? "").trim();

  if (!shop) {
    return { error: "Store domain is required." };
  }

  try {
    if (intent === "toggle_subscription") {
      const currentStatus = form.get("currentStatus") as string;
      const targetStatus = currentStatus === "SUBSCRIBED" ? "UNSUBSCRIBED" : "SUBSCRIBED";
      await togglePromotionalSubscription(shop, targetStatus);
      return {
        success: `Subscription status for ${shop} updated to ${targetStatus}.`,
      };
    }

    if (intent === "extend_promo") {
      const days = parseInt((form.get("days") as string) ?? "14", 10);
      if (isNaN(days) || days <= 0) {
        return { error: "Invalid number of days." };
      }
      const lead = await extendPromotionalAccess(shop, days);
      const endsAtStr = lead.promotionalEndsAt
        ? new Date(lead.promotionalEndsAt).toLocaleDateString()
        : "";
      return {
        success: `Extended promotional access for ${shop} by ${days} days (New expiry: ${endsAtStr}).`,
      };
    }

    return { error: "Unknown action intent." };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
};

export default function AdminPromotionsPage() {
  const data = useLoaderData<typeof loader>();
  const actionData = useActionData<typeof action>();
  const navigation = useNavigation();
  const [searchParams, setSearchParams] = useSearchParams();

  const [copiedNotification, setCopiedNotification] = useState<string | null>(null);
  const isSubmitting = navigation.state === "submitting";

  const handleCopyEmails = () => {
    const subscribedEmails = data.leads
      .filter((l) => l.status === "SUBSCRIBED" && l.ownerEmail)
      .map((l) => l.ownerEmail);

    if (subscribedEmails.length === 0) {
      alert("No subscribed emails in the current view.");
      return;
    }

    navigator.clipboard.writeText(subscribedEmails.join(", "));
    setCopiedNotification(`Copied ${subscribedEmails.length} email(s) to clipboard!`);
    setTimeout(() => setCopiedNotification(null), 3000);
  };

  const handleExportCSV = () => {
    const headers = [
      "Store Name",
      "Shop Domain",
      "Owner Email",
      "Subscription Status",
      "Promo Days",
      "Promo Ends At",
      "Enrolled At",
    ];
    const rows = data.leads.map((l) => [
      `"${(l.storeName || "").replace(/"/g, '""')}"`,
      `"${l.shop}"`,
      `"${l.ownerEmail}"`,
      `"${l.status}"`,
      `"${l.promotionalDurationDays}"`,
      `"${l.promotionalEndsAt ? new Date(l.promotionalEndsAt).toISOString() : ""}"`,
      `"${new Date(l.createdAt).toISOString()}"`,
    ]);

    const csvContent = [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.setAttribute("href", url);
    link.setAttribute("download", `stockly_promotional_leads_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const now = Date.now();

  return (
    <>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 20 }}>
        <div>
          <h1 style={{ margin: 0, fontSize: 20, fontWeight: 700, color: "#111827" }}>
            Promotional Leads &amp; Free Access
          </h1>
          <p style={{ margin: "4px 0 0", fontSize: 13.5, color: "#6b7280" }}>
            Persistent database of registered merchant leads, email subscription statuses, and promotional trial access.
          </p>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <AdminButton variant="secondary" onClick={handleCopyEmails}>
            📋 Copy Subscribed Emails
          </AdminButton>
          <AdminButton variant="secondary" onClick={handleExportCSV}>
            📥 Export CSV
          </AdminButton>
        </div>
      </div>

      {actionData && "error" in actionData && actionData.error && (
        <AdminBanner tone="error">{actionData.error}</AdminBanner>
      )}
      {actionData && "success" in actionData && actionData.success && (
        <AdminBanner tone="success">{actionData.success}</AdminBanner>
      )}
      {copiedNotification && <AdminBanner tone="success">{copiedNotification}</AdminBanner>}

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 12, marginBottom: 20 }}>
        <AdminStat label="Total Captured Leads" value={data.stats.totalLeads} accent />
        <AdminStat label="Active Subscribed Leads" value={data.stats.subscribedCount} />
        <AdminStat label="Unsubscribed Leads" value={data.stats.unsubscribedCount} />
        <AdminStat label="Active Promo Trials" value={data.stats.activePromoCount} />
      </div>

      <AdminCard>
        {/* Search & Filter bar */}
        <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "center", marginBottom: 16 }}>
          <div style={{ flex: "1 1 240px" }}>
            <input
              type="text"
              placeholder="Search by store name, domain, or email…"
              defaultValue={data.query}
              onChange={(e) => {
                const q = e.target.value;
                const next = new URLSearchParams(searchParams);
                if (q) next.set("q", q);
                else next.delete("q");
                next.set("page", "1");
                setSearchParams(next);
              }}
              style={adminInput}
            />
          </div>

          <div style={{ width: 180 }}>
            <select
              value={data.statusFilter}
              onChange={(e) => {
                const next = new URLSearchParams(searchParams);
                next.set("status", e.target.value);
                next.set("page", "1");
                setSearchParams(next);
              }}
              style={adminInput}
            >
              <option value="ALL">All Statuses</option>
              <option value="SUBSCRIBED">Subscribed Only</option>
              <option value="UNSUBSCRIBED">Unsubscribed Only</option>
              <option value="ACTIVE_PROMO">Active Promo Trials</option>
              <option value="EXPIRED_PROMO">Expired Promo Trials</option>
            </select>
          </div>
        </div>

        {/* Leads Table */}
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead>
              <tr style={{ borderBottom: "1px solid #e5e7eb", background: "#f9fafb" }}>
                <th style={adminTh}>Store Name</th>
                <th style={adminTh}>Domain</th>
                <th style={adminTh}>Owner Email</th>
                <th style={adminTh}>Status</th>
                <th style={adminTh}>Promo Access</th>
                <th style={adminTh}>Promo Expiry</th>
                <th style={adminTh}>Enrolled Date</th>
                <th style={{ ...adminTh, textAlign: "right" }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {data.leads.length === 0 ? (
                <tr>
                  <td colSpan={8} style={{ ...adminTd, textAlign: "center", padding: "32px 16px", color: "#9ca3af" }}>
                    No promotional leads found matching your criteria.
                  </td>
                </tr>
              ) : (
                data.leads.map((lead) => {
                  const endsAt = lead.promotionalEndsAt ? new Date(lead.promotionalEndsAt).getTime() : 0;
                  const isPromoActive = endsAt > now;
                  const daysLeft = isPromoActive ? Math.max(1, Math.ceil((endsAt - now) / 86400000)) : 0;

                  return (
                    <tr key={lead.id} style={{ borderBottom: "1px solid #f3f4f6" }}>
                      <td style={{ ...adminTd, fontWeight: 600, color: "#111827" }}>
                        {lead.storeName || "—"}
                      </td>
                      <td style={adminTd}>
                        <a
                          href={`https://${lead.shop}`}
                          target="_blank"
                          rel="noreferrer"
                          style={{ color: ADMIN_ACCENT, textDecoration: "none", fontWeight: 500 }}
                        >
                          {lead.shop}
                        </a>
                      </td>
                      <td style={adminTd}>
                        <a
                          href={`mailto:${lead.ownerEmail}`}
                          style={{ color: "#374151", textDecoration: "none" }}
                        >
                          {lead.ownerEmail}
                        </a>
                      </td>
                      <td style={adminTd}>
                        <span
                          style={{
                            display: "inline-block",
                            padding: "2px 8px",
                            borderRadius: 12,
                            fontSize: 11.5,
                            fontWeight: 700,
                            background: lead.status === "SUBSCRIBED" ? "#d1fae5" : "#f3f4f6",
                            color: lead.status === "SUBSCRIBED" ? "#065f46" : "#6b7280",
                          }}
                        >
                          {lead.status}
                        </span>
                      </td>
                      <td style={adminTd}>
                        {isPromoActive ? (
                          <span
                            style={{
                              display: "inline-block",
                              padding: "2px 8px",
                              borderRadius: 12,
                              fontSize: 11.5,
                              fontWeight: 700,
                              background: "#e0e7ff",
                              color: "#3730a3",
                            }}
                          >
                            Active ({daysLeft}d left)
                          </span>
                        ) : lead.promotionalEndsAt ? (
                          <span style={{ color: "#9ca3af", fontSize: 12 }}>Expired</span>
                        ) : (
                          <span style={{ color: "#9ca3af", fontSize: 12 }}>None</span>
                        )}
                      </td>
                      <td style={{ ...adminTd, fontSize: 12.5, color: "#4b5563" }}>
                        {lead.promotionalEndsAt
                          ? new Date(lead.promotionalEndsAt).toLocaleDateString("en-US", {
                              month: "short",
                              day: "numeric",
                              year: "numeric",
                            })
                          : "—"}
                      </td>
                      <td style={{ ...adminTd, fontSize: 12.5, color: "#6b7280" }}>
                        {new Date(lead.createdAt).toLocaleDateString("en-US", {
                          month: "short",
                          day: "numeric",
                          year: "numeric",
                        })}
                      </td>
                      <td style={{ ...adminTd, textAlign: "right" }}>
                        <div style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
                          {/* Toggle Status */}
                          <Form method="post" style={{ display: "inline" }}>
                            <input type="hidden" name="intent" value="toggle_subscription" />
                            <input type="hidden" name="shop" value={lead.shop} />
                            <input type="hidden" name="currentStatus" value={lead.status} />
                            <button
                              type="submit"
                              disabled={isSubmitting}
                              title={lead.status === "SUBSCRIBED" ? "Unsubscribe this contact" : "Resubscribe this contact"}
                              style={{
                                background: "#fff",
                                border: "1px solid #d1d5db",
                                borderRadius: 6,
                                padding: "4px 8px",
                                fontSize: 11.5,
                                fontWeight: 600,
                                cursor: "pointer",
                                color: lead.status === "SUBSCRIBED" ? "#b91c1c" : "#047857",
                              }}
                            >
                              {lead.status === "SUBSCRIBED" ? "Unsubscribe" : "Subscribe"}
                            </button>
                          </Form>

                          {/* Extend Access Form */}
                          <Form method="post" style={{ display: "inline-flex", gap: 4, alignItems: "center" }}>
                            <input type="hidden" name="intent" value="extend_promo" />
                            <input type="hidden" name="shop" value={lead.shop} />
                            <select
                              name="days"
                              defaultValue="14"
                              style={{
                                border: "1px solid #d1d5db",
                                borderRadius: 6,
                                padding: "3px 6px",
                                fontSize: 11.5,
                                background: "#fff",
                              }}
                            >
                              <option value="7">+7 Days</option>
                              <option value="14">+14 Days</option>
                              <option value="30">+30 Days</option>
                              <option value="60">+60 Days</option>
                            </select>
                            <button
                              type="submit"
                              disabled={isSubmitting}
                              style={{
                                background: ADMIN_ACCENT,
                                border: "none",
                                borderRadius: 6,
                                padding: "4px 8px",
                                fontSize: 11.5,
                                fontWeight: 600,
                                color: "#fff",
                                cursor: "pointer",
                              }}
                            >
                              Extend
                            </button>
                          </Form>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        {data.totalPages > 1 && (
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 16 }}>
            <span style={{ fontSize: 13, color: "#6b7280" }}>
              Showing {data.leads.length} of {data.totalCount} lead(s) (Page {data.page} of {data.totalPages})
            </span>
            <div style={{ display: "flex", gap: 6 }}>
              <AdminButton
                variant="secondary"
                small
                disabled={data.page <= 1}
                onClick={() => {
                  const next = new URLSearchParams(searchParams);
                  next.set("page", String(data.page - 1));
                  setSearchParams(next);
                }}
              >
                Previous
              </AdminButton>
              <AdminButton
                variant="secondary"
                small
                disabled={data.page >= data.totalPages}
                onClick={() => {
                  const next = new URLSearchParams(searchParams);
                  next.set("page", String(data.page + 1));
                  setSearchParams(next);
                }}
              >
                Next
              </AdminButton>
            </div>
          </div>
        )}
      </AdminCard>
    </>
  );
}
