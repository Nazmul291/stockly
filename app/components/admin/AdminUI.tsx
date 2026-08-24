import type { CSSProperties, ReactNode } from "react";

// Shared chrome for the standalone admin portal at /admin. Deliberately NOT
// Polaris: these pages render outside the Shopify admin frame (they're for
// the app's own staff, not merchants), so they can't rely on the s-* web
// components the embedded app uses.

export const ADMIN_ACCENT = "#5c6ac4";

export const adminInput: CSSProperties = {
  width: "100%",
  border: "1px solid #d1d5db",
  borderRadius: 6,
  padding: "9px 12px",
  fontSize: 14,
  boxSizing: "border-box",
};

export const adminLabel: CSSProperties = {
  display: "block",
  fontSize: 12,
  fontWeight: 600,
  color: "#6b7280",
  marginBottom: 5,
};

export function AdminButton({
  children, onClick, type = "button", variant = "primary", disabled, small, title,
}: {
  children: ReactNode;
  onClick?: () => void;
  type?: "button" | "submit";
  variant?: "primary" | "secondary" | "danger";
  disabled?: boolean;
  small?: boolean;
  /** Hover explanation, for buttons whose label can't carry the whole meaning. */
  title?: string;
}) {
  const palette =
    variant === "primary"
      ? { bg: disabled ? "#9ca3af" : ADMIN_ACCENT, color: "#fff", border: "none" }
      : variant === "danger"
      ? { bg: "#fff", color: "#991b1b", border: "1px solid #fca5a5" }
      : { bg: "#fff", color: "#374151", border: "1px solid #d1d5db" };
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      title={title}
      style={{
        padding: small ? "5px 11px" : "9px 18px",
        borderRadius: small ? 6 : 8,
        border: palette.border,
        background: palette.bg,
        color: palette.color,
        fontSize: small ? 12.5 : 14,
        fontWeight: 600,
        cursor: disabled ? "not-allowed" : "pointer",
      }}
    >
      {children}
    </button>
  );
}

export function AdminCard({ title, children, action }: { title?: string; children: ReactNode; action?: ReactNode }) {
  return (
    <div style={{ background: "#fff", border: "1px solid #e5e7eb", borderRadius: 10, padding: 20, marginBottom: 20 }}>
      {(title || action) && (
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 14 }}>
          {title && <h2 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: "#111827" }}>{title}</h2>}
          {action}
        </div>
      )}
      {children}
    </div>
  );
}

export function AdminStat({ label, value, accent }: { label: string; value: number | string; accent?: boolean }) {
  return (
    <div style={{ background: "#fff", border: "1px solid #e5e7eb", borderRadius: 10, padding: "14px 16px" }}>
      <div style={{ fontSize: 24, fontWeight: 700, color: accent ? ADMIN_ACCENT : "#111827" }}>{value}</div>
      <div style={{ fontSize: 12.5, color: "#6b7280", marginTop: 2 }}>{label}</div>
    </div>
  );
}

export function AdminBanner({ tone, children }: { tone: "error" | "success"; children: ReactNode }) {
  const c = tone === "error"
    ? { bg: "#fee2e2", border: "#fca5a5", color: "#991b1b" }
    : { bg: "#d1fae5", border: "#a7f3d0", color: "#065f46" };
  return (
    <div style={{ background: c.bg, border: `1px solid ${c.border}`, borderRadius: 8, padding: "10px 14px", marginBottom: 16, color: c.color, fontSize: 13 }}>
      {children}
    </div>
  );
}

export const adminTh: CSSProperties = {
  textAlign: "left",
  padding: "8px 12px",
  fontWeight: 600,
  color: "#374151",
  fontSize: 12.5,
  whiteSpace: "nowrap",
};

export const adminTd: CSSProperties = { padding: "10px 12px", fontSize: 13, color: "#374151" };
