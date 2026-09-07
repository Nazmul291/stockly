import { useState, useEffect } from "react";
import { useDashboardStore } from "../../stores/dashboard-store";

const REVIEW_URL = "https://apps.shopify.com/stock-alert-4#reviews";
const STORAGE_STATUS_KEY = "stockly_review_prompt_status";
const STORAGE_SNOOZE_KEY = "stockly_review_prompt_snooze";

export function InAppReviewPrompt() {
  const [visible, setVisible] = useState(false);
  const data = useDashboardStore((s) => s.data);
  const progressPct = data?.progressPct ?? 0;
  const totalProducts = data?.stats?.totalProducts ?? 0;

  useEffect(() => {
    try {
      const status = localStorage.getItem(STORAGE_STATUS_KEY);
      if (status === "reviewed" || status === "dismissed") {
        return;
      }
      const snoozeUntil = localStorage.getItem(STORAGE_SNOOZE_KEY);
      if (snoozeUntil && parseInt(snoozeUntil, 10) > Date.now()) {
        return;
      }
      // Show prompt if merchant has at least completed onboarding or synced products
      if (progressPct >= 20 || totalProducts > 0) {
        setVisible(true);
      }
    } catch {
      // Ignore localStorage errors (e.g. iframe sandbox / private browsing)
    }
  }, [progressPct, totalProducts]);

  if (!visible) return null;

  const handleReviewClick = () => {
    try {
      localStorage.setItem(STORAGE_STATUS_KEY, "reviewed");
    } catch {}
    setVisible(false);
  };

  const handleSnoozeClick = () => {
    try {
      // Snooze for 7 days
      localStorage.setItem(STORAGE_SNOOZE_KEY, String(Date.now() + 7 * 24 * 60 * 60 * 1000));
    } catch {}
    setVisible(false);
  };

  const handleDismiss = () => {
    try {
      localStorage.setItem(STORAGE_STATUS_KEY, "dismissed");
    } catch {}
    setVisible(false);
  };

  return (
    <div
      style={{
        marginTop: 16,
        marginBottom: 8,
        borderRadius: 16,
        background: "linear-gradient(135deg, #fbfbfd 0%, #f4f2ff 100%)",
        border: "1px solid #e0dbfd",
        padding: "18px 22px",
        boxShadow: "0 4px 16px rgba(109, 74, 255, 0.06)",
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 18,
        flexWrap: "wrap",
        position: "relative",
      }}
    >
      <div style={{ display: "flex", alignItems: "flex-start", gap: 14, flex: "1 1 450px" }}>
        <div
          style={{
            width: 44,
            height: 44,
            borderRadius: 12,
            background: "#6d4aff",
            color: "#fff",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            fontSize: 22,
            flexShrink: 0,
            boxShadow: "0 4px 10px rgba(109, 74, 255, 0.25)",
          }}
        >
          ⭐
        </div>
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4, flexWrap: "wrap" }}>
            <span style={{ fontSize: 15, fontWeight: 700, color: "#15151f" }}>
              Enjoying Stockly? Help us with a 5-Star Review!
            </span>
            <span style={{ color: "#f59e0b", fontSize: 13, letterSpacing: 2 }}>★★★★★</span>
          </div>
          <p style={{ margin: 0, fontSize: 13, color: "#5b5870", lineHeight: 1.45 }}>
            Your review helps other Shopify merchants discover automated inventory alerts and supports our small team!
          </p>
        </div>
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <a
          href={REVIEW_URL}
          target="_blank"
          rel="noopener noreferrer"
          onClick={handleReviewClick}
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 6,
            background: "#6d4aff",
            color: "#fff",
            padding: "9px 18px",
            borderRadius: 8,
            fontSize: 13,
            fontWeight: 700,
            textDecoration: "none",
            boxShadow: "0 2px 8px rgba(109, 74, 255, 0.25)",
            transition: "transform 0.15s ease, background 0.15s ease",
          }}
          onMouseOver={(e) => (e.currentTarget.style.background = "#5835eb")}
          onMouseOut={(e) => (e.currentTarget.style.background = "#6d4aff")}
        >
          <span>Rate 5 Stars on Shopify</span>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M18 13v6a2 2 0 01-2 2H5a2 2 0 01-2-2V8a2 2 0 012-2h6" /><path d="M15 3h6v6" /><path d="M10 14L21 3" /></svg>
        </a>

        <button
          type="button"
          onClick={handleSnoozeClick}
          style={{
            background: "none",
            border: "1px solid #dcd7fa",
            borderRadius: 8,
            padding: "8px 14px",
            fontSize: 12.5,
            fontWeight: 600,
            color: "#5b5870",
            cursor: "pointer",
            transition: "background 0.15s ease",
          }}
          onMouseOver={(e) => (e.currentTarget.style.background = "#ece8fc")}
          onMouseOut={(e) => (e.currentTarget.style.background = "none")}
        >
          Remind me later
        </button>

        <button
          type="button"
          onClick={handleDismiss}
          aria-label="Dismiss review banner"
          title="Dismiss"
          style={{
            background: "none",
            border: "none",
            color: "#9995b0",
            cursor: "pointer",
            padding: "6px 8px",
            borderRadius: 6,
            fontSize: 16,
            lineHeight: 1,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
          onMouseOver={(e) => (e.currentTarget.style.color = "#15151f")}
          onMouseOut={(e) => (e.currentTarget.style.color = "#9995b0")}
        >
          ✕
        </button>
      </div>
    </div>
  );
}
