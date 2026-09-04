import type { LoaderFunctionArgs, ActionFunctionArgs } from "react-router";
import { useLoaderData, useActionData, useNavigation, Form, useSearchParams } from "react-router";
import { useState, useEffect } from "react";
import { requireAdmin } from "../lib/admin-auth.server";
import {
  getShopsAdmin,
  createManualShop,
  sendCategorizedShopEmail,
  deleteShop,
  checkAndSendTokenExpiryReminders,
  type TokenStatus,
  type ShopAdminRow,
} from "../services/shops.server";
import {
  createManualPromotionalLead,
  DEFAULT_PROMOTIONAL_DURATION_DAYS,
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
  const planFilter = (url.searchParams.get("plan") ?? "ALL") as
    | "ALL"
    | "PAID"
    | "FREE"
    | "BASIC"
    | "PRO"
    | "ENTERPRISE";
  const tokenFilter = (url.searchParams.get("token") ?? "ALL") as
    | "ALL"
    | "ACTIVE"
    | "EXPIRING_SOON"
    | "EXPIRED"
    | "NO_TOKEN";
  const page = parseInt(url.searchParams.get("page") ?? "1", 10) || 1;

  const result = await getShopsAdmin({
    query,
    planFilter,
    tokenFilter,
    page,
    pageSize: 25,
  });

  return {
    ...result,
    query,
    planFilter,
    tokenFilter,
    shops: result.shops.map((s) => ({
      ...s,
      tokenExpiresAt: s.tokenExpiresAt?.toISOString() ?? null,
      refreshTokenExpiresAt: s.refreshTokenExpiresAt?.toISOString() ?? null,
      installedAt: s.installedAt.toISOString(),
      updatedAt: s.updatedAt.toISOString(),
    })),
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  await requireAdmin(request);
  const form = await request.formData();
  const intent = form.get("intent") as string;
  const shop = ((form.get("shop") as string) ?? "").trim();

  try {
    // 1. Create Manual Shop
    if (intent === "create_manual_shop") {
      if (!shop) return { error: "Store domain is required." };
      const storeName = (form.get("storeName") as string) || undefined;
      const ownerEmail = ((form.get("ownerEmail") as string) || "").trim();
      if (!ownerEmail || !ownerEmail.includes("@")) {
        return { error: "A valid merchant contact email is required to send promotional access." };
      }
      const promoDaysRaw = form.get("promoDays") as string;
      const promoDays = promoDaysRaw ? parseInt(promoDaysRaw, 10) : 14;
      const sendWelcomeEmail = form.get("sendWelcomeEmail") === "true";

      const res = await createManualShop({
        shop,
        storeName,
        ownerEmail,
        promoDays: promoDays && !isNaN(promoDays) ? promoDays : 14,
        sendWelcomeEmail,
      });

      return {
        success: `Store ${res.session.shop} registered successfully.${
          res.emailSent ? ` Promotional welcome email sent to ${ownerEmail}.` : ""
        }${res.emailError ? ` (Email notice error: ${res.emailError})` : ""}`,
      };
    }

    // 2. Send Categorized Email
    if (intent === "send_shop_email") {
      if (!shop) return { error: "Store domain is required." };
      const category = form.get("category") as "PROMOTIONAL" | "TOKEN_EXPIRY" | "STORE_HEALTH";
      const emailType = form.get("emailType") as string;
      const overrideEmail = (form.get("overrideEmail") as string) || undefined;
      const durationDaysRaw = form.get("durationDays") as string;
      const durationDays = durationDaysRaw ? parseInt(durationDaysRaw, 10) : undefined;

      const res = await sendCategorizedShopEmail({
        shop,
        category,
        emailType,
        overrideEmail,
        durationDays,
      });

      if (!res.success) {
        return { error: `Failed to send email: ${res.error}` };
      }

      return {
        success: `Successfully sent ${category} email (${emailType}) to ${res.recipient} for store ${shop}.`,
      };
    }

    // 3. Grant Promo to Shop
    if (intent === "grant_promo") {
      if (!shop) return { error: "Store domain is required." };
      const storeName = (form.get("storeName") as string) || undefined;
      const ownerEmail = (form.get("ownerEmail") as string) || undefined;
      const durationDaysRaw = form.get("durationDays") as string;
      const durationDays = parseInt(durationDaysRaw || "14", 10);
      const sendEmail = form.get("sendEmail") === "true";

      const res = await createManualPromotionalLead({
        shop,
        storeName,
        ownerEmail,
        durationDays: isNaN(durationDays) || durationDays <= 0 ? 14 : durationDays,
        sendEmail,
      });

      return {
        success: `Granted ${res.lead.promotionalDurationDays}-day promotional access to ${shop}.${
          res.emailSent ? " Email notice sent." : ""
        }${res.emailError ? ` (Email error: ${res.emailError})` : ""}`,
      };
    }

    // 4. Delete Shop
    if (intent === "delete_shop") {
      if (!shop) return { error: "Store domain is required." };
      await deleteShop(shop);
      return { success: `Store ${shop} and its session records were deleted.` };
    }

    // 5. Trigger Token Expiry Reminders Check
    if (intent === "check_token_expiry_now") {
      const res = await checkAndSendTokenExpiryReminders();
      return {
        success: `Token expiry check complete: ${res.warning7dSent} 7-day warnings sent, ${
          res.warning1dSent
        } 24h urgent warnings sent.${
          res.errors.length > 0 ? ` Errors: ${res.errors.join("; ")}` : ""
        }`,
      };
    }

    return { error: `Unknown intent: ${intent}` };
  } catch (err) {
    return {
      error: err instanceof Error ? err.message : "An unexpected error occurred.",
    };
  }
};

export default function AdminShopsRoute() {
  const { shops, stats, totalCount, page, totalPages, query, planFilter, tokenFilter } =
    useLoaderData<typeof loader>();
  const actionData = useActionData<{ success?: string; error?: string }>();
  const navigation = useNavigation();
  const [searchParams, setSearchParams] = useSearchParams();

  const isSubmitting = navigation.state === "submitting";

  // Modal States
  const [showAddModal, setShowAddModal] = useState(false);
  const [emailModalShop, setEmailModalShop] = useState<any | null>(null);
  const [promoModalShop, setPromoModalShop] = useState<any | null>(null);
  const [deleteModalShop, setDeleteModalShop] = useState<string | null>(null);

  // Add Store Modal Form State (Controlled for rock-solid typing and backspace handling)
  const [addShopDomain, setAddShopDomain] = useState("");
  const [addStoreName, setAddStoreName] = useState("");
  const [addOwnerEmail, setAddOwnerEmail] = useState("");
  const [addPromoDays, setAddPromoDays] = useState("14");
  const [addSendEmail, setAddSendEmail] = useState(true);

  // Email Modal Form State
  const [emailCategory, setEmailCategory] = useState<"PROMOTIONAL" | "TOKEN_EXPIRY" | "STORE_HEALTH">("PROMOTIONAL");
  const [emailType, setEmailType] = useState<string>("free_access_offer");
  const [overrideEmail, setOverrideEmail] = useState<string>("");
  const [promoDuration, setPromoDuration] = useState<number>(14);

  // Toast / feedback dismissal
  const [banner, setBanner] = useState<{ tone: "success" | "error"; msg: string } | null>(null);

  useEffect(() => {
    if (actionData?.success) {
      setBanner({ tone: "success", msg: actionData.success });
      setShowAddModal(false);
      setEmailModalShop(null);
      setPromoModalShop(null);
      setDeleteModalShop(null);
    } else if (actionData?.error) {
      setBanner({ tone: "error", msg: actionData.error });
    }
  }, [actionData]);

  const handleOpenAddModal = () => {
    setAddShopDomain("");
    setAddStoreName("");
    setAddOwnerEmail("");
    setAddPromoDays("14");
    setAddSendEmail(true);
    setShowAddModal(true);
  };

  const handleOpenEmailModal = (shopItem: any) => {
    setEmailModalShop(shopItem);
    setOverrideEmail(shopItem.ownerEmail || "");
    setEmailCategory("PROMOTIONAL");
    setEmailType("free_access_offer");
    setPromoDuration(14);
  };

  const handleOpenPromoModal = (shopItem: any) => {
    setPromoModalShop(shopItem);
    setPromoDuration(14);
  };

  const renderTokenBadge = (
    status: TokenStatus,
    daysRemaining: number | null,
    expiresAt: string | null,
    hasRefreshToken?: boolean
  ) => {
    if (status === "ACTIVE") {
      return (
        <div>
          <span
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 4,
              padding: "3px 8px",
              borderRadius: 12,
              fontSize: 11.5,
              fontWeight: 600,
              background: "#ecfdf5",
              color: "#065f46",
              border: "1px solid #a7f3d0",
            }}
            title={expiresAt ? `Active Connection. Expires: ${new Date(expiresAt).toLocaleDateString()}` : "Permanent / No Expiry"}
          >
            <span style={{ width: 6, height: 6, borderRadius: "50%", background: "#10b981" }} />
            Active {daysRemaining !== null ? `(${daysRemaining}d)` : ""}
          </span>
          {hasRefreshToken && (
            <div style={{ fontSize: 10.5, color: "#059669", marginTop: 2, fontWeight: 500 }}>
              🔄 90d auto-renewing
            </div>
          )}
        </div>
      );
    }
    if (status === "EXPIRING_SOON") {
      return (
        <div>
          <span
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 4,
              padding: "3px 8px",
              borderRadius: 12,
              fontSize: 11.5,
              fontWeight: 600,
              background: "#fffbeb",
              color: "#92400e",
              border: "1px solid #fde68a",
            }}
            title={expiresAt ? `Expires: ${new Date(expiresAt).toLocaleDateString()}` : "Expiring soon"}
          >
            <span style={{ width: 6, height: 6, borderRadius: "50%", background: "#f59e0b" }} />
            Expiring in {daysRemaining ?? 0}d
          </span>
          <div style={{ fontSize: 10.5, color: "#d97706", marginTop: 2 }}>
            Needs merchant login
          </div>
        </div>
      );
    }
    if (status === "EXPIRED") {
      return (
        <div>
          <span
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 4,
              padding: "3px 8px",
              borderRadius: 12,
              fontSize: 11.5,
              fontWeight: 600,
              background: "#fef2f2",
              color: "#991b1b",
              border: "1px solid #fecaca",
            }}
            title={expiresAt ? `Expired on: ${new Date(expiresAt).toLocaleDateString()}` : "Expired token"}
          >
            <span style={{ width: 6, height: 6, borderRadius: "50%", background: "#ef4444" }} />
            Expired
          </span>
          <div style={{ fontSize: 10.5, color: "#dc2626", marginTop: 2 }}>
            Requires reconnection
          </div>
        </div>
      );
    }
    return (
      <span
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: 4,
          padding: "3px 8px",
          borderRadius: 12,
          fontSize: 11.5,
          fontWeight: 600,
          background: "#f3f4f6",
          color: "#4b5563",
          border: "1px solid #e5e7eb",
        }}
        title="Manual store without live offline token"
      >
        <span style={{ width: 6, height: 6, borderRadius: "50%", background: "#9ca3af" }} />
        No Token
      </span>
    );
  };

  const renderPlanBadge = (shopItem: any) => {
    if (shopItem.plan) {
      return (
        <span
          style={{
            padding: "3px 8px",
            borderRadius: 6,
            fontSize: 11.5,
            fontWeight: 700,
            textTransform: "uppercase",
            background: "#ede9fe",
            color: "#5b21b6",
            border: "1px solid #ddd6fe",
          }}
        >
          {shopItem.plan}
        </span>
      );
    }
    if (shopItem.isPromotionalActive) {
      return (
        <span
          style={{
            padding: "3px 8px",
            borderRadius: 6,
            fontSize: 11.5,
            fontWeight: 600,
            background: "#eff6ff",
            color: "#1e40af",
            border: "1px solid #bfdbfe",
          }}
        >
          🎁 Promo ({shopItem.promotionalDaysRemaining}d left)
        </span>
      );
    }
    return (
      <span
        style={{
          padding: "3px 8px",
          borderRadius: 6,
          fontSize: 11.5,
          fontWeight: 500,
          background: "#f3f4f6",
          color: "#6b7280",
        }}
      >
        Free Tier
      </span>
    );
  };

  return (
    <div>
      {/* Header */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "flex-start",
          marginBottom: 20,
          flexWrap: "wrap",
          gap: 12,
        }}
      >
        <div>
          <h1 style={{ margin: 0, fontSize: 22, fontWeight: 800, color: "#111827" }}>
            Stores & Access Token Management
          </h1>
          <p style={{ margin: "4px 0 0", fontSize: 13.5, color: "#6b7280" }}>
            Manage installed Shopify stores, offline access tokens, expiry notifications, and merchant outreach.
          </p>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <Form method="post" style={{ display: "inline" }}>
            <input type="hidden" name="intent" value="check_token_expiry_now" />
            <AdminButton type="submit" variant="secondary" disabled={isSubmitting} title="Scan for expiring tokens and send warning emails immediately">
              ⚡ Check Expiry Now
            </AdminButton>
          </Form>
          <AdminButton variant="primary" onClick={handleOpenAddModal}>
            ➕ Add Store Manually
          </AdminButton>
        </div>
      </div>

      {/* Banner */}
      {banner && (
        <AdminBanner tone={banner.tone}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span>{banner.msg}</span>
            <button
              onClick={() => setBanner(null)}
              style={{ background: "none", border: "none", cursor: "pointer", fontSize: 16, color: "inherit" }}
            >
              ✕
            </button>
          </div>
        </AdminBanner>
      )}

      {/* KPI Stats */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))",
          gap: 12,
          marginBottom: 20,
        }}
      >
        <AdminStat label="Total Installed Stores" value={stats.totalShops} accent />
        <AdminStat label="Active Access Tokens" value={stats.activeTokensCount} />
        <AdminStat label="Expiring in ≤ 7 Days" value={stats.expiringTokensCount} />
        <AdminStat label="Expired Access Tokens" value={stats.expiredTokensCount} />
        <AdminStat label="Manual / No Token" value={stats.noTokenCount} />
        <AdminStat label="Paid Subscriptions" value={stats.paidShopsCount} />
      </div>

      {/* Main Table Card */}
      <AdminCard>
        {/* Search & Filters */}
        <div
          style={{
            display: "flex",
            gap: 10,
            marginBottom: 16,
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <Form
            method="get"
            style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", flex: 1 }}
          >
            <input
              type="search"
              name="q"
              defaultValue={query}
              onKeyDown={(e) => e.stopPropagation()}
              placeholder="Search domain, store name, email..."
              style={{ ...adminInput, width: 260, padding: "7px 11px", fontSize: 13 }}
            />
            <select
              name="plan"
              defaultValue={planFilter}
              style={{ ...adminInput, width: 140, padding: "7px 11px", fontSize: 13 }}
            >
              <option value="ALL">All Plans</option>
              <option value="PAID">Paid Plans</option>
              <option value="FREE">Free Tier</option>
              <option value="BASIC">Basic</option>
              <option value="PRO">Pro</option>
              <option value="ENTERPRISE">Enterprise</option>
            </select>
            <select
              name="token"
              defaultValue={tokenFilter}
              style={{ ...adminInput, width: 160, padding: "7px 11px", fontSize: 13 }}
            >
              <option value="ALL">All Token Statuses</option>
              <option value="ACTIVE">🟢 Active</option>
              <option value="EXPIRING_SOON">🟡 Expiring Soon (&le;7d)</option>
              <option value="EXPIRED">🔴 Expired</option>
              <option value="NO_TOKEN">⚪ No Token</option>
            </select>
            <AdminButton type="submit" variant="secondary" small>
              Filter
            </AdminButton>
            {(query || planFilter !== "ALL" || tokenFilter !== "ALL") && (
              <AdminButton
                type="button"
                variant="secondary"
                small
                onClick={() => setSearchParams({})}
              >
                Reset
              </AdminButton>
            )}
          </Form>
          <div style={{ fontSize: 12.5, color: "#6b7280" }}>
            Showing <strong>{shops.length}</strong> of <strong>{totalCount}</strong> stores
          </div>
        </div>

        {/* Table */}
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", textAlign: "left" }}>
            <thead>
              <tr style={{ borderBottom: "1px solid #e5e7eb", background: "#f9fafb" }}>
                <th style={adminTh}>Store Domain & Name</th>
                <th style={adminTh}>Merchant Contact</th>
                <th style={adminTh}>Plan / Promo</th>
                <th style={adminTh}>Access Token</th>
                <th style={adminTh}>Inventory Data</th>
                <th style={adminTh}>Installed Date</th>
                <th style={{ ...adminTh, textAlign: "right" }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {shops.length === 0 ? (
                <tr>
                  <td colSpan={7} style={{ ...adminTd, textAlign: "center", padding: "32px 12px", color: "#9ca3af" }}>
                    No stores matching your search and filter criteria.
                  </td>
                </tr>
              ) : (
                shops.map((s) => {
                  const cleanShop = s.shop.replace(".myshopify.com", "");
                  const shopAdminUrl = `https://admin.shopify.com/store/${cleanShop}`;
                  return (
                    <tr
                      key={s.id}
                      style={{
                        borderBottom: "1px solid #f3f4f6",
                        background: s.tokenStatus === "EXPIRED" ? "#fffafa" : undefined,
                      }}
                    >
                      {/* Domain & Store Name */}
                      <td style={adminTd}>
                        <div style={{ fontWeight: 700, color: "#111827", fontSize: 13.5 }}>
                          {s.storeName}
                        </div>
                        <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 2 }}>
                          <span style={{ fontSize: 12, color: "#6b7280" }}>{s.shop}</span>
                          <a
                            href={shopAdminUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            style={{ fontSize: 11, color: ADMIN_ACCENT, textDecoration: "none" }}
                            title="Open Shopify Merchant Admin"
                          >
                            ↗
                          </a>
                        </div>
                      </td>

                      {/* Contact Email */}
                      <td style={adminTd}>
                        {s.ownerEmail && !s.ownerEmail.endsWith("@shopify-merchant.com") ? (
                          <span style={{ fontSize: 12.5, color: "#374151" }}>{s.ownerEmail}</span>
                        ) : (
                          <span style={{ fontSize: 12, color: "#9ca3af", fontStyle: "italic" }}>
                            {s.ownerEmail || "No email on record"}
                          </span>
                        )}
                      </td>

                      {/* Plan / Promo */}
                      <td style={adminTd}>{renderPlanBadge(s)}</td>

                      {/* Access Token Status */}
                      <td style={adminTd}>
                        {renderTokenBadge(
                          s.tokenStatus as TokenStatus,
                          s.tokenDaysRemaining,
                          s.tokenExpiresAt,
                          s.hasRefreshToken
                        )}
                      </td>

                      {/* Inventory Data */}
                      <td style={adminTd}>
                        <div style={{ fontSize: 12, color: "#374151" }}>
                          📦 <strong>{s.trackedProductsCount}</strong> variants
                        </div>
                        <div style={{ fontSize: 11, color: "#6b7280", marginTop: 1 }}>
                          🔔 {s.alertsCount} alerts logged
                        </div>
                      </td>

                      {/* Installed Date */}
                      <td style={adminTd}>
                        <div style={{ fontSize: 12, color: "#4b5563" }}>
                          {new Date(s.installedAt).toLocaleDateString("en-US", {
                            month: "short",
                            day: "numeric",
                            year: "numeric",
                          })}
                        </div>
                      </td>

                      {/* Actions */}
                      <td style={{ ...adminTd, textAlign: "right" }}>
                        <div style={{ display: "inline-flex", gap: 6 }}>
                          <AdminButton
                            variant="secondary"
                            small
                            onClick={() => handleOpenEmailModal(s)}
                            title="Send categorized email (Promotional, Token Expiry, Store Health)"
                          >
                            ✉️ Email
                          </AdminButton>
                          <AdminButton
                            variant="secondary"
                            small
                            onClick={() => handleOpenPromoModal(s)}
                            title="Grant or extend free promotional access"
                          >
                            🎁 Promo
                          </AdminButton>
                          <AdminButton
                            variant="danger"
                            small
                            onClick={() => setDeleteModalShop(s.shop)}
                            title="Delete store session record"
                          >
                            🗑️
                          </AdminButton>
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
        {totalPages > 1 && (
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              marginTop: 16,
              paddingTop: 14,
              borderTop: "1px solid #e5e7eb",
            }}
          >
            <div style={{ fontSize: 12.5, color: "#6b7280" }}>
              Page <strong>{page}</strong> of <strong>{totalPages}</strong>
            </div>
            <div style={{ display: "flex", gap: 6 }}>
              <AdminButton
                variant="secondary"
                small
                disabled={page <= 1}
                onClick={() => {
                  const params = new URLSearchParams(searchParams);
                  params.set("page", String(page - 1));
                  setSearchParams(params);
                }}
              >
                Previous
              </AdminButton>
              <AdminButton
                variant="secondary"
                small
                disabled={page >= totalPages}
                onClick={() => {
                  const params = new URLSearchParams(searchParams);
                  params.set("page", String(page + 1));
                  setSearchParams(params);
                }}
              >
                Next
              </AdminButton>
            </div>
          </div>
        )}
      </AdminCard>

      {/* ── MODAL: Add Store Manually ────────────────────────────────────── */}
      {showAddModal && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,0.5)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 1000,
            padding: 16,
          }}
        >
          <div
            style={{
              background: "#fff",
              borderRadius: 12,
              padding: 24,
              width: "100%",
              maxWidth: 500,
              boxShadow: "0 20px 25px -5px rgba(0,0,0,0.1), 0 10px 10px -5px rgba(0,0,0,0.04)",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
              <h2 style={{ margin: 0, fontSize: 17, fontWeight: 700, color: "#111827" }}>
                ➕ Register Store Manually
              </h2>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                style={{ background: "none", border: "none", fontSize: 18, cursor: "pointer", color: "#6b7280" }}
              >
                ✕
              </button>
            </div>

            <Form method="post">
              <input type="hidden" name="intent" value="create_manual_shop" />

              <div style={{ marginBottom: 14 }}>
                <label style={adminLabel}>Store Domain (Required) *</label>
                <input
                  type="text"
                  name="shop"
                  required
                  value={addShopDomain}
                  onChange={(e) => setAddShopDomain(e.target.value)}
                  onKeyDown={(e) => e.stopPropagation()}
                  placeholder="e.g. store-name.myshopify.com"
                  style={adminInput}
                  autoComplete="off"
                />
                <span style={{ fontSize: 11, color: "#6b7280", marginTop: 3, display: "block" }}>
                  Enter the full myshopify domain or store handle.
                </span>
              </div>

              <div style={{ marginBottom: 14 }}>
                <label style={adminLabel}>Store Display Name (Optional)</label>
                <input
                  type="text"
                  name="storeName"
                  value={addStoreName}
                  onChange={(e) => setAddStoreName(e.target.value)}
                  onKeyDown={(e) => e.stopPropagation()}
                  placeholder="e.g. QuickStart Apparel"
                  style={adminInput}
                  autoComplete="off"
                />
              </div>

              <div style={{ marginBottom: 14 }}>
                <label style={adminLabel}>Merchant Contact Email (Required) *</label>
                <input
                  type="email"
                  name="ownerEmail"
                  required
                  value={addOwnerEmail}
                  onChange={(e) => setAddOwnerEmail(e.target.value)}
                  onKeyDown={(e) => e.stopPropagation()}
                  placeholder="e.g. owner@store.com"
                  style={adminInput}
                  autoComplete="off"
                />
                <span style={{ fontSize: 11, color: "#6b7280", marginTop: 3, display: "block" }}>
                  Required to dispatch promotional access invitation &amp; claim link.
                </span>
              </div>

              <div style={{ marginBottom: 16 }}>
                <label style={adminLabel}>Promotional Free Trial Offer *</label>
                <select
                  name="promoDays"
                  value={addPromoDays}
                  onChange={(e) => setAddPromoDays(e.target.value)}
                  style={adminInput}
                >
                  <option value="7">7 Days Complimentary Full Access</option>
                  <option value="14">14 Days Complimentary Full Access (Default)</option>
                  <option value="30">30 Days Complimentary Full Access</option>
                  <option value="60">60 Days Complimentary Full Access</option>
                  <option value="90">90 Days Complimentary Full Access</option>
                </select>
              </div>

              <div style={{ marginBottom: 20 }}>
                <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer", fontSize: 13 }}>
                  <input
                    type="checkbox"
                    name="sendWelcomeEmail"
                    value="true"
                    checked={addSendEmail}
                    onChange={(e) => setAddSendEmail(e.target.checked)}
                  />
                  <span>Send Promotional Claim &amp; Welcome Email immediately</span>
                </label>
              </div>

              <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
                <AdminButton variant="secondary" onClick={() => setShowAddModal(false)}>
                  Cancel
                </AdminButton>
                <AdminButton type="submit" variant="primary" disabled={isSubmitting}>
                  {isSubmitting ? "Registering..." : "Create Store"}
                </AdminButton>
              </div>
            </Form>
          </div>
        </div>
      )}

      {/* ── MODAL: Send Categorized Email ────────────────────────────────── */}
      {emailModalShop && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,0.5)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 1000,
            padding: 16,
          }}
        >
          <div
            style={{
              background: "#fff",
              borderRadius: 12,
              padding: 24,
              width: "100%",
              maxWidth: 560,
              boxShadow: "0 20px 25px -5px rgba(0,0,0,0.1), 0 10px 10px -5px rgba(0,0,0,0.04)",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
              <div>
                <h2 style={{ margin: 0, fontSize: 17, fontWeight: 700, color: "#111827" }}>
                  ✉️ Send Outreach Email
                </h2>
                <span style={{ fontSize: 12.5, color: "#6b7280" }}>
                  Target: <strong>{emailModalShop.storeName}</strong> ({emailModalShop.shop})
                </span>
              </div>
              <button
                onClick={() => setEmailModalShop(null)}
                style={{ background: "none", border: "none", fontSize: 18, cursor: "pointer", color: "#6b7280" }}
              >
                ✕
              </button>
            </div>

            <Form method="post">
              <input type="hidden" name="intent" value="send_shop_email" />
              <input type="hidden" name="shop" value={emailModalShop.shop} />

              <div style={{ marginBottom: 14 }}>
                <label style={adminLabel}>Recipient Email *</label>
                <input
                  type="email"
                  name="overrideEmail"
                  value={overrideEmail}
                  onChange={(e) => setOverrideEmail(e.target.value)}
                  onKeyDown={(e) => e.stopPropagation()}
                  required
                  placeholder="merchant@example.com"
                  style={adminInput}
                  autoComplete="off"
                />
              </div>

              <div style={{ marginBottom: 14 }}>
                <label style={adminLabel}>Email Category *</label>
                <select
                  name="category"
                  value={emailCategory}
                  onChange={(e) => {
                    const cat = e.target.value as any;
                    setEmailCategory(cat);
                    if (cat === "PROMOTIONAL") setEmailType("free_access_offer");
                    if (cat === "TOKEN_EXPIRY") setEmailType("token_warning_7d");
                    if (cat === "STORE_HEALTH") setEmailType("expiry_reminder_health");
                  }}
                  style={adminInput}
                >
                  <option value="PROMOTIONAL">🎁 Promotional & Free Access Offers</option>
                  <option value="TOKEN_EXPIRY">🔑 Access Token Expiry & Security Warning</option>
                  <option value="STORE_HEALTH">📊 Store Health & Live Inventory Digest</option>
                </select>
              </div>

              <div style={{ marginBottom: 14 }}>
                <label style={adminLabel}>Email Template / Purpose *</label>
                <select
                  name="emailType"
                  value={emailType}
                  onChange={(e) => setEmailType(e.target.value)}
                  style={adminInput}
                >
                  {emailCategory === "PROMOTIONAL" && (
                    <>
                      <option value="free_access_offer">
                        🎁 Free Access Offer / Extension (Custom Days)
                      </option>
                      <option value="abandoned_install">
                        ⚡ 10-Minute Abandoned Install Promo Offer (14 Days Free)
                      </option>
                      <option value="promo_welcome">
                        👋 Promotional Welcome / Claim Invitation
                      </option>
                    </>
                  )}
                  {emailCategory === "TOKEN_EXPIRY" && (
                    <>
                      <option value="token_warning_7d">
                        🟡 7-Day Access Expiry Warning (Friendly reminder to visit app)
                      </option>
                      <option value="token_warning_24h">
                        🔴 24-Hour Urgent Expiry Notice (Action required today)
                      </option>
                      <option value="token_expired">
                        ⛔ Access Token Expired (Re-authentication required)
                      </option>
                    </>
                  )}
                  {emailCategory === "STORE_HEALTH" && (
                    <>
                      <option value="expiry_reminder_health">
                        📊 Trial Expiration Warning with Live Inventory At-Risk Digest
                      </option>
                    </>
                  )}
                </select>
              </div>

              {emailCategory === "PROMOTIONAL" && emailType === "free_access_offer" && (
                <div style={{ marginBottom: 14 }}>
                  <label style={adminLabel}>Free Access Duration (Days)</label>
                  <input
                    type="number"
                    name="durationDays"
                    value={promoDuration}
                    onChange={(e) => setPromoDuration(parseInt(e.target.value, 10) || 14)}
                    onKeyDown={(e) => e.stopPropagation()}
                    min={1}
                    max={365}
                    style={adminInput}
                  />
                  <span style={{ fontSize: 11, color: "#6b7280", marginTop: 3, display: "block" }}>
                    The email will offer the merchant {promoDuration} days of complimentary Pro access.
                  </span>
                </div>
              )}

              <div
                style={{
                  background: "#f9fafb",
                  border: "1px solid #e5e7eb",
                  borderRadius: 8,
                  padding: 12,
                  marginBottom: 18,
                  fontSize: 12,
                  color: "#4b5563",
                  lineHeight: 1.5,
                }}
              >
                <strong>Template Details:</strong>
                {emailCategory === "TOKEN_EXPIRY" && (
                  <p style={{ margin: "4px 0 0" }}>
                    Notifies merchant that their Shopify offline session is scheduled to expire and provides a 1-click button to open Stockly. Visiting the app triggers automatic token renewal.
                  </p>
                )}
                {emailCategory === "PROMOTIONAL" && (
                  <p style={{ margin: "4px 0 0" }}>
                    Invites the merchant to claim free full-access Stockly features without requiring a credit card or upfront charge.
                  </p>
                )}
                {emailCategory === "STORE_HEALTH" && (
                  <p style={{ margin: "4px 0 0" }}>
                    Compiles real-time out-of-stock and low-stock products from their store to illustrate the value of active inventory monitoring.
                  </p>
                )}
              </div>

              <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
                <AdminButton variant="secondary" onClick={() => setEmailModalShop(null)}>
                  Cancel
                </AdminButton>
                <AdminButton type="submit" variant="primary" disabled={isSubmitting}>
                  {isSubmitting ? "Sending..." : "Send Email Now"}
                </AdminButton>
              </div>
            </Form>
          </div>
        </div>
      )}

      {/* ── MODAL: Quick Grant Promo ─────────────────────────────────────── */}
      {promoModalShop && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,0.5)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 1000,
            padding: 16,
          }}
        >
          <div
            style={{
              background: "#fff",
              borderRadius: 12,
              padding: 24,
              width: "100%",
              maxWidth: 480,
              boxShadow: "0 20px 25px -5px rgba(0,0,0,0.1), 0 10px 10px -5px rgba(0,0,0,0.04)",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
              <h2 style={{ margin: 0, fontSize: 17, fontWeight: 700, color: "#111827" }}>
                🎁 Grant Promotional Access
              </h2>
              <button
                onClick={() => setPromoModalShop(null)}
                style={{ background: "none", border: "none", fontSize: 18, cursor: "pointer", color: "#6b7280" }}
              >
                ✕
              </button>
            </div>

            <Form method="post">
              <input type="hidden" name="intent" value="grant_promo" />
              <input type="hidden" name="shop" value={promoModalShop.shop} />
              <input type="hidden" name="storeName" value={promoModalShop.storeName} />
              <input type="hidden" name="ownerEmail" value={promoModalShop.ownerEmail} />

              <div style={{ marginBottom: 14 }}>
                <label style={adminLabel}>Store</label>
                <input
                  type="text"
                  disabled
                  value={`${promoModalShop.storeName} (${promoModalShop.shop})`}
                  style={{ ...adminInput, background: "#f3f4f6", color: "#6b7280" }}
                />
              </div>

              <div style={{ marginBottom: 14 }}>
                <label style={adminLabel}>Duration</label>
                <select
                  name="durationDays"
                  defaultValue="14"
                  style={adminInput}
                  onChange={(e) => setPromoDuration(parseInt(e.target.value, 10))}
                >
                  <option value="7">7 Days Complimentary Access</option>
                  <option value="14">14 Days Complimentary Access (Default)</option>
                  <option value="30">30 Days Complimentary Access</option>
                  <option value="60">60 Days Complimentary Access</option>
                  <option value="90">90 Days Complimentary Access</option>
                </select>
              </div>

              <div style={{ marginBottom: 20 }}>
                <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer", fontSize: 13 }}>
                  <input type="checkbox" name="sendEmail" value="true" defaultChecked />
                  <span>Send invitation & claim email to merchant immediately</span>
                </label>
              </div>

              <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
                <AdminButton variant="secondary" onClick={() => setPromoModalShop(null)}>
                  Cancel
                </AdminButton>
                <AdminButton type="submit" variant="primary" disabled={isSubmitting}>
                  {isSubmitting ? "Granting..." : "Grant Promo Access"}
                </AdminButton>
              </div>
            </Form>
          </div>
        </div>
      )}

      {/* ── MODAL: Delete Shop Confirmation ──────────────────────────────── */}
      {deleteModalShop && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,0.5)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 1000,
            padding: 16,
          }}
        >
          <div
            style={{
              background: "#fff",
              borderRadius: 12,
              padding: 24,
              width: "100%",
              maxWidth: 440,
              boxShadow: "0 20px 25px -5px rgba(0,0,0,0.1), 0 10px 10px -5px rgba(0,0,0,0.04)",
            }}
          >
            <h2 style={{ margin: "0 0 10px", fontSize: 17, fontWeight: 700, color: "#991b1b" }}>
              ⚠️ Delete Store Session
            </h2>
            <p style={{ margin: "0 0 18px", fontSize: 13.5, color: "#4b5563", lineHeight: 1.5 }}>
              Are you sure you want to delete session and promotional records for <strong>{deleteModalShop}</strong>?
              This cannot be undone.
            </p>

            <Form method="post">
              <input type="hidden" name="intent" value="delete_shop" />
              <input type="hidden" name="shop" value={deleteModalShop} />

              <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
                <AdminButton variant="secondary" onClick={() => setDeleteModalShop(null)}>
                  Cancel
                </AdminButton>
                <AdminButton type="submit" variant="danger" disabled={isSubmitting}>
                  {isSubmitting ? "Deleting..." : "Yes, Delete Store"}
                </AdminButton>
              </div>
            </Form>
          </div>
        </div>
      )}
    </div>
  );
}
