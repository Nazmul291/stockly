import type { LoaderFunctionArgs, ActionFunctionArgs } from "react-router";
import { useLoaderData, useActionData, useNavigation, Form, useSearchParams } from "react-router";
import { useState, useEffect } from "react";
import prisma from "../db.server";
import { requireAdmin } from "../lib/admin-auth.server";
import {
  getPromotionalLeadsAdmin,
  togglePromotionalSubscription,
  extendPromotionalAccess,
  createManualPromotionalLead,
  sendPromoWelcomeEmail,
  deletePromotionalLead,
  setPromotionalRemainingDays,
  sendTestPromotionalEmail,
} from "../services/promotions.server";
import {
  AdminCard,
  AdminButton,
  AdminBanner,
  AdminStat,
  adminInput,
  adminLabel,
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
    | "PENDING_CLAIM"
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
    if (intent === "create_manual_promo") {
      const storeName = (form.get("storeName") as string) || undefined;
      const ownerEmail = (form.get("ownerEmail") as string) || undefined;
      const durationSelect = form.get("durationDays") as string;
      const customDays = form.get("customDurationDays") as string;
      const durationDays =
        durationSelect === "custom"
          ? parseInt(customDays || "14", 10)
          : parseInt(durationSelect || "14", 10);
      const sendEmail = form.get("sendEmail") === "true";

      const res = await createManualPromotionalLead({
        shop,
        storeName,
        ownerEmail,
        durationDays: isNaN(durationDays) || durationDays <= 0 ? 14 : durationDays,
        sendEmail,
      });

      return {
        success: `Successfully created ${res.lead.promotionalDurationDays}-day promotional offer for ${res.lead.shop} (Pending merchant claim).${
          res.emailSent
            ? ` Invitation email sent to ${res.lead.ownerEmail}.`
            : res.emailError
            ? ` (Note: Invitation email could not be sent: ${res.emailError})`
            : ""
        }`,
      };
    }

    if (intent === "send_test_email") {
      const emailType = (form.get("emailType") as "abandoned_install" | "promo_welcome" | "expiry_reminder_health") || "expiry_reminder_health";
      const overrideEmail = (form.get("overrideEmail") as string) || undefined;

      const res = await sendTestPromotionalEmail(shop, emailType, overrideEmail);
      if (res.success) {
        const labels: Record<string, string> = {
          abandoned_install: "10-Min Abandoned Install Offer",
          promo_welcome: "Promotional Welcome / Invite",
          expiry_reminder_health: "Expiry Warning + Stock Health Report",
        };
        return {
          success: `Test email (${labels[emailType] || emailType}) successfully sent to ${res.recipient}!`,
        };
      }
      return { error: `Failed to send test email: ${res.error}` };
    }

    if (intent === "set_remaining_days") {
      const days = parseInt((form.get("days") as string) ?? "1", 10);
      if (isNaN(days)) {
        return { error: "Invalid days value." };
      }
      const lead = await setPromotionalRemainingDays(shop, days);
      const endsAtStr = lead.promotionalEndsAt
        ? new Date(lead.promotionalEndsAt).toLocaleString()
        : "Immediately Expired";
      return {
        success: `Successfully set promotional access for ${shop} to ${days} day(s) remaining (New expiry: ${endsAtStr}).`,
      };
    }

    if (intent === "send_welcome_email") {
      const lead = await prisma.promotionalLead.findUnique({ where: { shop } });
      if (!lead) {
        return { error: `No promotional lead found for ${shop}.` };
      }
      if (!lead.ownerEmail || lead.ownerEmail.endsWith("@shopify-merchant.com")) {
        return {
          error: `No valid owner email on file for ${shop}. Please edit or grant promotional access with a valid email.`,
        };
      }

      const res = await sendPromoWelcomeEmail({
        shop: lead.shop,
        storeName: lead.storeName,
        ownerEmail: lead.ownerEmail,
        durationDays: lead.promotionalDurationDays,
        promotionalEndsAt: lead.promotionalEndsAt,
      });

      if (res.success) {
        return { success: `Promotional welcome email sent to ${lead.ownerEmail}!` };
      }
      return { error: `Failed to send welcome email: ${res.error}` };
    }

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

    if (intent === "delete_lead") {
      await deletePromotionalLead(shop);
      return {
        success: `Successfully deleted promotional lead record for ${shop}.`,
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

  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [selectedDuration, setSelectedDuration] = useState("14");
  const [copiedNotification, setCopiedNotification] = useState<string | null>(null);

  const [testEmailLead, setTestEmailLead] = useState<{ shop: string; storeName: string | null; ownerEmail: string } | null>(null);
  const [setDaysLead, setSetDaysLead] = useState<{ shop: string; storeName: string | null; daysRemaining: number } | null>(null);
  const [testEmailType, setTestEmailType] = useState<"expiry_reminder_health" | "abandoned_install" | "promo_welcome">("expiry_reminder_health");
  const [overrideEmail, setOverrideEmail] = useState("");
  const [setDaysValue, setSetDaysValue] = useState("1");

  const isSubmitting = navigation.state === "submitting";

  // Auto-close modals when action completes successfully
  useEffect(() => {
    if (actionData && "success" in actionData && actionData.success) {
      setIsCreateModalOpen(false);
      setTestEmailLead(null);
      setSetDaysLead(null);
    }
  }, [actionData]);

  const handleCopyEmails = () => {
    const subscribedEmails = data.leads
      .filter((l) => l.status === "SUBSCRIBED" && l.ownerEmail && !l.ownerEmail.endsWith("@shopify-merchant.com"))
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
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 20, flexWrap: "wrap", gap: 12 }}>
        <div>
          <h1 style={{ margin: 0, fontSize: 20, fontWeight: 700, color: "#111827" }}>
            Promotional Leads &amp; Free Access
          </h1>
          <p style={{ margin: "4px 0 0", fontSize: 13.5, color: "#6b7280" }}>
            Persistent database of registered merchant leads, email subscription statuses, and promotional trial access.
          </p>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <AdminButton variant="primary" onClick={() => setIsCreateModalOpen(true)}>
            🎁 Grant Promotional Access
          </AdminButton>
          <AdminButton variant="secondary" onClick={handleCopyEmails}>
            📋 Copy Emails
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
        <AdminStat label="Offers Sent (Pending)" value={data.stats.pendingClaimCount} />
        <AdminStat label="Active Promo Trials" value={data.stats.activePromoCount} />
        <AdminStat label="Expired Promos" value={data.stats.expiredPromoCount} />
        <AdminStat label="Subscribed Leads" value={data.stats.subscribedCount} />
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

          <div style={{ width: 220 }}>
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
              <option value="PENDING_CLAIM">Offer Sent (Pending Claim)</option>
              <option value="ACTIVE_PROMO">Active Promo Trials</option>
              <option value="EXPIRED_PROMO">Expired Promo Trials</option>
              <option value="SUBSCRIBED">Subscribed Only</option>
              <option value="UNSUBSCRIBED">Unsubscribed Only</option>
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
                  const isPromoActive = Boolean(endsAt && endsAt > now);
                  const daysLeft = isPromoActive ? Math.max(1, Math.ceil((endsAt - now) / 86400000)) : 0;
                  const hasRealEmail = lead.ownerEmail && !lead.ownerEmail.endsWith("@shopify-merchant.com");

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
                        {hasRealEmail ? (
                          <a
                            href={`mailto:${lead.ownerEmail}`}
                            style={{ color: "#374151", textDecoration: "none" }}
                          >
                            {lead.ownerEmail}
                          </a>
                        ) : (
                          <span style={{ color: "#9ca3af", fontStyle: "italic", fontSize: 12 }}>None</span>
                        )}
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
                        {lead.promotionalGrantedAt === null ? (
                          <span
                            style={{
                              display: "inline-block",
                              padding: "2px 8px",
                              borderRadius: 12,
                              fontSize: 11.5,
                              fontWeight: 700,
                              background: "#fef3c7",
                              color: "#92400e",
                            }}
                          >
                            Offer Sent ({lead.promotionalDurationDays}d pending)
                          </span>
                        ) : isPromoActive ? (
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
                        ) : (
                          <span
                            style={{
                              display: "inline-block",
                              padding: "2px 8px",
                              borderRadius: 12,
                              fontSize: 11.5,
                              fontWeight: 700,
                              background: "#fee2e2",
                              color: "#991b1b",
                            }}
                          >
                            Expired
                          </span>
                        )}
                      </td>
                      <td style={{ ...adminTd, fontSize: 12.5, color: "#4b5563" }}>
                        {lead.promotionalGrantedAt === null ? (
                          <span style={{ color: "#92400e", fontStyle: "italic" }}>Starts on claim</span>
                        ) : lead.promotionalEndsAt ? (
                          new Date(lead.promotionalEndsAt).toLocaleDateString("en-US", {
                            month: "short",
                            day: "numeric",
                            year: "numeric",
                          })
                        ) : (
                          "—"
                        )}
                      </td>
                      <td style={{ ...adminTd, fontSize: 12.5, color: "#6b7280" }}>
                        {new Date(lead.createdAt).toLocaleDateString("en-US", {
                          month: "short",
                          day: "numeric",
                          year: "numeric",
                        })}
                      </td>
                      <td style={{ ...adminTd, textAlign: "right" }}>
                        <div style={{ display: "inline-flex", gap: 6, alignItems: "center", justifyContent: "flex-end" }}>
                          {/* Send Test Promotional Email Modal Trigger */}
                          <button
                            type="button"
                            onClick={() => {
                              setTestEmailLead({
                                shop: lead.shop,
                                storeName: lead.storeName,
                                ownerEmail: hasRealEmail ? lead.ownerEmail : "",
                              });
                              setOverrideEmail(hasRealEmail ? lead.ownerEmail : "");
                              setTestEmailType("expiry_reminder_health");
                            }}
                            title="Send test promotional email (Expiry warning, 10m abandoned, welcome)"
                            style={{
                              background: "#f0fdf4",
                              border: "1px solid #bbf7d0",
                              borderRadius: 6,
                              padding: "4px 8px",
                              fontSize: 11.5,
                              fontWeight: 600,
                              cursor: "pointer",
                              color: "#166534",
                            }}
                          >
                            ✉️ Send Email
                          </button>

                          {/* Set Remaining Days Modal Trigger */}
                          <button
                            type="button"
                            onClick={() => {
                              const remaining = lead.promotionalEndsAt
                                ? Math.max(0, Math.ceil((new Date(lead.promotionalEndsAt).getTime() - Date.now()) / 86400000))
                                : 14;
                              setSetDaysLead({
                                shop: lead.shop,
                                storeName: lead.storeName,
                                daysRemaining: remaining,
                              });
                              setSetDaysValue(String(remaining || 1));
                            }}
                            title="Set remaining trial days to test 24h / 48h / expired warning"
                            style={{
                              background: "#e0e7ff",
                              border: "1px solid #c7d2fe",
                              borderRadius: 6,
                              padding: "4px 8px",
                              fontSize: 11.5,
                              fontWeight: 600,
                              cursor: "pointer",
                              color: "#3730a3",
                            }}
                          >
                            ⏱️ Set Days
                          </button>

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
                              {lead.status === "SUBSCRIBED" ? "Unsub" : "Sub"}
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
                              <option value="7">+7d</option>
                              <option value="14">+14d</option>
                              <option value="30">+30d</option>
                              <option value="60">+60d</option>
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

                          {/* Delete Lead */}
                          <Form
                            method="post"
                            style={{ display: "inline" }}
                            onSubmit={(e) => {
                              if (!confirm(`Are you sure you want to permanently delete the promotional lead record for ${lead.shop}?`)) {
                                e.preventDefault();
                              }
                            }}
                          >
                            <input type="hidden" name="intent" value="delete_lead" />
                            <input type="hidden" name="shop" value={lead.shop} />
                            <button
                              type="submit"
                              disabled={isSubmitting}
                              title="Delete this promotional record"
                              style={{
                                background: "#fef2f2",
                                border: "1px solid #fecaca",
                                borderRadius: 6,
                                padding: "4px 8px",
                                fontSize: 11.5,
                                fontWeight: 600,
                                cursor: "pointer",
                                color: "#dc2626",
                              }}
                            >
                              🗑️ Delete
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

      {/* Grant Promotional Access Modal */}
      {isCreateModalOpen && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0, 0, 0, 0.45)",
            backdropFilter: "blur(2px)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 1000,
            padding: 16,
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget) setIsCreateModalOpen(false);
          }}
        >
          <div
            style={{
              background: "#fff",
              borderRadius: 12,
              boxShadow: "0 20px 25px -5px rgba(0, 0, 0, 0.1), 0 10px 10px -5px rgba(0, 0, 0, 0.04)",
              maxWidth: 520,
              width: "100%",
              padding: 24,
              boxSizing: "border-box",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 16 }}>
              <div>
                <h3 style={{ margin: 0, fontSize: 17, fontWeight: 700, color: "#111827" }}>
                  🎁 Grant Promotional Full Access
                </h3>
                <p style={{ margin: "4px 0 0", fontSize: 13, color: "#6b7280" }}>
                  Unlocks Enterprise access for the store and immediately sends a welcome email.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsCreateModalOpen(false)}
                style={{
                  background: "transparent",
                  border: "none",
                  fontSize: 20,
                  cursor: "pointer",
                  color: "#9ca3af",
                  lineHeight: 1,
                  padding: "2px 6px",
                }}
              >
                &times;
              </button>
            </div>

            <Form method="post">
              <input type="hidden" name="intent" value="create_manual_promo" />

              <div style={{ marginBottom: 14 }}>
                <label style={adminLabel}>
                  Shopify Store Domain / Handle <span style={{ color: "#dc2626" }}>*</span>
                </label>
                <input
                  type="text"
                  name="shop"
                  required
                  placeholder="mystore.myshopify.com or mystore"
                  style={adminInput}
                />
                <span style={{ fontSize: 11.5, color: "#9ca3af", marginTop: 3, display: "block" }}>
                  Enter full domain (e.g. store.myshopify.com) or just the shop name handle.
                </span>
              </div>

              <div style={{ marginBottom: 14 }}>
                <label style={adminLabel}>Store Display Name (Optional)</label>
                <input
                  type="text"
                  name="storeName"
                  placeholder="e.g. Acme Lifestyle Co."
                  style={adminInput}
                />
              </div>

              <div style={{ marginBottom: 14 }}>
                <label style={adminLabel}>Store Owner / Merchant Email</label>
                <input
                  type="email"
                  name="ownerEmail"
                  placeholder="e.g. owner@example.com"
                  style={adminInput}
                />
                <span style={{ fontSize: 11.5, color: "#9ca3af", marginTop: 3, display: "block" }}>
                  Used to deliver the promotional welcome email and feature breakdown.
                </span>
              </div>

              <div style={{ marginBottom: 14 }}>
                <label style={adminLabel}>Promotional Duration</label>
                <select
                  name="durationDays"
                  value={selectedDuration}
                  onChange={(e) => setSelectedDuration(e.target.value)}
                  style={adminInput}
                >
                  <option value="7">7 Days (1 Week)</option>
                  <option value="14">14 Days (2 Weeks - Standard)</option>
                  <option value="30">30 Days (1 Month)</option>
                  <option value="60">60 Days (2 Months)</option>
                  <option value="90">90 Days (3 Months)</option>
                  <option value="180">180 Days (6 Months)</option>
                  <option value="365">365 Days (1 Year)</option>
                  <option value="custom">Custom Days…</option>
                </select>
              </div>

              {selectedDuration === "custom" && (
                <div style={{ marginBottom: 14 }}>
                  <label style={adminLabel}>Custom Number of Days</label>
                  <input
                    type="number"
                    name="customDurationDays"
                    min="1"
                    max="1000"
                    defaultValue="45"
                    style={adminInput}
                  />
                </div>
              )}

              <div
                style={{
                  background: "#f8fafc",
                  border: "1px solid #e2e8f0",
                  borderRadius: 8,
                  padding: "12px 14px",
                  marginBottom: 20,
                }}
              >
                <label style={{ display: "flex", alignItems: "flex-start", gap: 8, cursor: "pointer" }}>
                  <input
                    type="checkbox"
                    name="sendEmail"
                    value="true"
                    defaultChecked
                    style={{ marginTop: 2 }}
                  />
                  <div style={{ fontSize: 13, color: "#334155" }}>
                    <strong>✉️ Send Welcome Email Immediately</strong>
                    <div style={{ fontSize: 11.5, color: "#64748b", marginTop: 2, lineHeight: 1.4 }}>
                      Dispatches the branded enterprise unlock email with feature highlights and direct dashboard link.
                    </div>
                  </div>
                </label>
              </div>

              <div style={{ display: "flex", justifyContent: "flex-end", gap: 10 }}>
                <AdminButton
                  variant="secondary"
                  onClick={() => setIsCreateModalOpen(false)}
                  disabled={isSubmitting}
                >
                  Cancel
                </AdminButton>
                <AdminButton
                  type="submit"
                  variant="primary"
                  disabled={isSubmitting}
                >
                  {isSubmitting ? "Granting…" : "Grant Access & Send Email"}
                </AdminButton>
              </div>
            </Form>
          </div>
        </div>
      )}

      {/* Send Test Email Modal */}
      {testEmailLead && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0, 0, 0, 0.45)",
            backdropFilter: "blur(2px)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 1000,
            padding: 16,
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget) setTestEmailLead(null);
          }}
        >
          <div
            style={{
              background: "#fff",
              borderRadius: 12,
              boxShadow: "0 20px 25px -5px rgba(0, 0, 0, 0.1), 0 10px 10px -5px rgba(0, 0, 0, 0.04)",
              maxWidth: 520,
              width: "100%",
              padding: 24,
              boxSizing: "border-box",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 16 }}>
              <div>
                <h3 style={{ margin: 0, fontSize: 17, fontWeight: 700, color: "#111827" }}>
                  ✉️ Send Test Promotional Email
                </h3>
                <p style={{ margin: "4px 0 0", fontSize: 13, color: "#6b7280" }}>
                  Target store: <strong>{testEmailLead.storeName || testEmailLead.shop}</strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTestEmailLead(null)}
                style={{
                  background: "transparent",
                  border: "none",
                  fontSize: 20,
                  cursor: "pointer",
                  color: "#9ca3af",
                  lineHeight: 1,
                  padding: "2px 6px",
                }}
              >
                &times;
              </button>
            </div>

            <Form method="post">
              <input type="hidden" name="intent" value="send_test_email" />
              <input type="hidden" name="shop" value={testEmailLead.shop} />

              <div style={{ marginBottom: 14 }}>
                <label style={adminLabel}>Select Email Topic / Template</label>
                <select
                  name="emailType"
                  value={testEmailType}
                  onChange={(e) => setTestEmailType(e.target.value as "expiry_reminder_health" | "abandoned_install" | "promo_welcome")}
                  style={adminInput}
                >
                  <option value="expiry_reminder_health">
                    ⏳ Expiry Warning (1-2 Days Left) + Live Stock Health Report (Recommended)
                  </option>
                  <option value="abandoned_install">
                    🎁 10-Minute Abandoned Install Promo Offer
                  </option>
                  <option value="promo_welcome">
                    🎉 Promotional Enterprise Welcome / Invite Offer
                  </option>
                </select>
                <span style={{ fontSize: 11.5, color: "#9ca3af", marginTop: 4, display: "block" }}>
                  {testEmailType === "expiry_reminder_health" &&
                    "Generates live out-of-stock and low-stock product metrics and sends trial ending warning with upgrade button."}
                  {testEmailType === "abandoned_install" &&
                    "Sends the 14-day Enterprise welcome gift offer sent 10 minutes after initial install."}
                  {testEmailType === "promo_welcome" &&
                    "Sends the standard Enterprise promotional activation email with feature breakdown."}
                </span>
              </div>

              <div style={{ marginBottom: 20 }}>
                <label style={adminLabel}>
                  Recipient Email <span style={{ color: "#dc2626" }}>*</span>
                </label>
                <input
                  type="email"
                  name="overrideEmail"
                  value={overrideEmail}
                  onChange={(e) => setOverrideEmail(e.target.value)}
                  required
                  placeholder="e.g. merchant@example.com"
                  style={adminInput}
                />
                <span style={{ fontSize: 11.5, color: "#9ca3af", marginTop: 3, display: "block" }}>
                  Defaults to the store owner's email address on file.
                </span>
              </div>

              <div style={{ display: "flex", justifyContent: "flex-end", gap: 10 }}>
                <AdminButton
                  variant="secondary"
                  onClick={() => setTestEmailLead(null)}
                  disabled={isSubmitting}
                >
                  Cancel
                </AdminButton>
                <AdminButton
                  type="submit"
                  variant="primary"
                  disabled={isSubmitting || !overrideEmail}
                >
                  {isSubmitting ? "Sending…" : "🚀 Send Email Now"}
                </AdminButton>
              </div>
            </Form>
          </div>
        </div>
      )}

      {/* Set Remaining Days Modal */}
      {setDaysLead && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0, 0, 0, 0.45)",
            backdropFilter: "blur(2px)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 1000,
            padding: 16,
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget) setSetDaysLead(null);
          }}
        >
          <div
            style={{
              background: "#fff",
              borderRadius: 12,
              boxShadow: "0 20px 25px -5px rgba(0, 0, 0, 0.1), 0 10px 10px -5px rgba(0, 0, 0, 0.04)",
              maxWidth: 480,
              width: "100%",
              padding: 24,
              boxSizing: "border-box",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 16 }}>
              <div>
                <h3 style={{ margin: 0, fontSize: 17, fontWeight: 700, color: "#111827" }}>
                  ⏱️ Adjust Remaining Promotional Days
                </h3>
                <p style={{ margin: "4px 0 0", fontSize: 13, color: "#6b7280" }}>
                  Target store: <strong>{setDaysLead.storeName || setDaysLead.shop}</strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSetDaysLead(null)}
                style={{
                  background: "transparent",
                  border: "none",
                  fontSize: 20,
                  cursor: "pointer",
                  color: "#9ca3af",
                  lineHeight: 1,
                  padding: "2px 6px",
                }}
              >
                &times;
              </button>
            </div>

            <Form method="post">
              <input type="hidden" name="intent" value="set_remaining_days" />
              <input type="hidden" name="shop" value={setDaysLead.shop} />

              <div style={{ marginBottom: 14 }}>
                <label style={adminLabel}>Quick Preset Days (For Testing)</label>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 8, marginBottom: 12 }}>
                  {[
                    { label: "1 Day (24h warning)", val: "1" },
                    { label: "2 Days (48h warning)", val: "2" },
                    { label: "7 Days (1 Week)", val: "7" },
                    { label: "14 Days (Full Trial)", val: "14" },
                    { label: "30 Days (1 Month)", val: "30" },
                    { label: "0 Days (Expired)", val: "0" },
                  ].map((preset) => (
                    <button
                      key={preset.val}
                      type="button"
                      onClick={() => setSetDaysValue(preset.val)}
                      style={{
                        padding: "8px 10px",
                        borderRadius: 6,
                        border: setDaysValue === preset.val ? `2px solid ${ADMIN_ACCENT}` : "1px solid #d1d5db",
                        background: setDaysValue === preset.val ? "#eef2ff" : "#fff",
                        color: setDaysValue === preset.val ? ADMIN_ACCENT : "#374151",
                        fontSize: 12,
                        fontWeight: 600,
                        cursor: "pointer",
                        textAlign: "center",
                      }}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              <div style={{ marginBottom: 20 }}>
                <label style={adminLabel}>Days Remaining</label>
                <input
                  type="number"
                  name="days"
                  min="0"
                  max="365"
                  value={setDaysValue}
                  onChange={(e) => setSetDaysValue(e.target.value)}
                  required
                  style={adminInput}
                />
                <span style={{ fontSize: 11.5, color: "#9ca3af", marginTop: 4, display: "block" }}>
                  Setting to <strong>1</strong> or <strong>2</strong> simulates the trial expiring in 24h/48h so you can test the pre-expiration health digest email flow.
                </span>
              </div>

              <div style={{ display: "flex", justifyContent: "flex-end", gap: 10 }}>
                <AdminButton
                  variant="secondary"
                  onClick={() => setSetDaysLead(null)}
                  disabled={isSubmitting}
                >
                  Cancel
                </AdminButton>
                <AdminButton
                  type="submit"
                  variant="primary"
                  disabled={isSubmitting}
                >
                  {isSubmitting ? "Updating…" : "⏱️ Update Expiry Date"}
                </AdminButton>
              </div>
            </Form>
          </div>
        </div>
      )}
    </>
  );
}
