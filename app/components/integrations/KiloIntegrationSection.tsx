interface KiloIntegrationSectionProps {
  kiloConnectUrl?: string;
  kiloAppUrl?: string;
}

export function KiloIntegrationSection({
  kiloConnectUrl = "/api/kilo/connect",
  kiloAppUrl = "https://kilo.nazmulcodes.org",
}: KiloIntegrationSectionProps) {
  const normalizedAppUrl = kiloAppUrl.replace(/\/+$/, "");
  const logoUrl = `${normalizedAppUrl}/logo.png`;
  const workspaceUrl = `${normalizedAppUrl}/shopify`;

  return (
    <div style={{ marginTop: 24 }}>
      <s-section>
        <div style={{ padding: "4px 0" }}>
          {/* Header */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              flexWrap: "wrap",
              gap: 16,
              marginBottom: 16,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
              <div
                style={{
                  width: 48,
                  height: 48,
                  borderRadius: 12,
                  background: "#020617",
                  border: "1px solid rgba(16, 185, 129, 0.3)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  boxShadow: "0 4px 14px rgba(16, 185, 129, 0.15)",
                  overflow: "hidden",
                  padding: 7,
                  flexShrink: 0,
                }}
              >
                <img
                  src={logoUrl}
                  alt="Kilo Official Logo"
                  width={34}
                  height={34}
                  style={{ width: "100%", height: "100%", objectFit: "contain" }}
                />
              </div>
              <div>
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <h3 style={{ margin: 0, fontSize: "1.125rem", fontWeight: 700, color: "#0f172a" }}>
                    Kilo — Fast Media Compression & Format Converter
                  </h3>
                  <span
                    style={{
                      background: "rgba(16, 185, 129, 0.1)",
                      color: "#059669",
                      fontSize: "0.75rem",
                      fontWeight: 700,
                      padding: "2px 8px",
                      borderRadius: 999,
                      border: "1px solid rgba(16, 185, 129, 0.25)",
                    }}
                  >
                    Official Partner App
                  </span>
                  <span
                    style={{
                      background: "rgba(245, 158, 11, 0.1)",
                      color: "#d97706",
                      fontSize: "0.75rem",
                      fontWeight: 700,
                      padding: "2px 8px",
                      borderRadius: 999,
                      border: "1px solid rgba(245, 158, 11, 0.25)",
                    }}
                  >
                    ⚡ Super Fast
                  </span>
                  <span
                    style={{
                      background: "rgba(16, 185, 129, 0.1)",
                      color: "#059669",
                      fontSize: "0.75rem",
                      fontWeight: 700,
                      padding: "2px 8px",
                      borderRadius: 999,
                      border: "1px solid rgba(16, 185, 129, 0.25)",
                    }}
                  >
                    🛡️ 100% Secure
                  </span>
                </div>
                <p style={{ margin: "4px 0 0", color: "#64748b", fontSize: "0.875rem", lineHeight: 1.4 }}>
                  Turn heavy megabyte (MB) product assets into fast-loading kilobytes (KB). Next-gen WebP &amp; AVIF compression with zero server uploads.
                </p>
              </div>
            </div>

            <a
              href={kiloConnectUrl}
              target="_blank"
              rel="noopener noreferrer"
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 8,
                background: "linear-gradient(135deg, #059669 0%, #10b981 100%)",
                color: "#ffffff",
                padding: "10px 20px",
                borderRadius: 8,
                fontWeight: 700,
                fontSize: "0.875rem",
                textDecoration: "none",
                boxShadow: "0 2px 8px rgba(16, 185, 129, 0.35)",
                transition: "all 0.15s ease",
              }}
            >
              <span>Open in Kilo</span>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path>
                <polyline points="15 3 21 3 21 9"></polyline>
                <line x1="10" y1="14" x2="21" y2="3"></line>
              </svg>
            </a>
          </div>

          {/* Feature Grid */}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))",
              gap: 12,
              marginTop: 18,
              marginBottom: 16,
            }}
          >
            <div
              style={{
                padding: 14,
                borderRadius: 8,
                background: "var(--p-color-bg-surface-secondary, #f8fafc)",
                border: "1px solid var(--p-color-border-subdued, #e2e8f0)",
              }}
            >
              <div style={{ fontWeight: 700, fontSize: "0.875rem", color: "#0f172a", marginBottom: 4, display: "flex", alignItems: "center", gap: 6 }}>
                <span>🛡️</span> 100% Secure &amp; Private Guarantee
              </div>
              <div style={{ fontSize: "0.8125rem", color: "#64748b", lineHeight: 1.45 }}>
                100% secure client-side compression in browser RAM. Zero product media is ever uploaded, stored, or exposed to third-party servers.
              </div>
            </div>

            <div
              style={{
                padding: 14,
                borderRadius: 8,
                background: "var(--p-color-bg-surface-secondary, #f8fafc)",
                border: "1px solid var(--p-color-border-subdued, #e2e8f0)",
              }}
            >
              <div style={{ fontWeight: 700, fontSize: "0.875rem", color: "#0f172a", marginBottom: 4, display: "flex", alignItems: "center", gap: 6 }}>
                <span>⚡</span> Next-Gen WebP &amp; AVIF Conversion
              </div>
              <div style={{ fontSize: "0.8125rem", color: "#64748b", lineHeight: 1.45 }}>
                Convert bulky PNG and JPEG photography into modern WebP and AVIF formats, slashing file size by up to 70–80% with instantaneous speed.
              </div>
            </div>

            <div
              style={{
                padding: 14,
                borderRadius: 8,
                background: "var(--p-color-bg-surface-secondary, #f8fafc)",
                border: "1px solid var(--p-color-border-subdued, #e2e8f0)",
              }}
            >
              <div style={{ fontWeight: 700, fontSize: "0.875rem", color: "#0f172a", marginBottom: 4, display: "flex", alignItems: "center", gap: 6 }}>
                <span>📝</span> Smart Alt Text Generator
              </div>
              <div style={{ fontSize: "0.8125rem", color: "#64748b", lineHeight: 1.45 }}>
                Automatically generates descriptive, accurate image alt text for all catalog photos to improve accessibility and store catalog searchability.
              </div>
            </div>

            <div
              style={{
                padding: 14,
                borderRadius: 8,
                background: "var(--p-color-bg-surface-secondary, #f8fafc)",
                border: "1px solid var(--p-color-border-subdued, #e2e8f0)",
              }}
            >
              <div style={{ fontWeight: 700, fontSize: "0.875rem", color: "#0f172a", marginBottom: 4, display: "flex", alignItems: "center", gap: 6 }}>
                <span>🛍️</span> 1-Click Catalog Batch Sync
              </div>
              <div style={{ fontSize: "0.8125rem", color: "#64748b", lineHeight: 1.45 }}>
                Connect directly using your Stockly authentication token to batch-optimize store product collections and variant images with zero lag.
              </div>
            </div>
          </div>

          <div
            style={{
              padding: "10px 14px",
              borderRadius: 6,
              background: "rgba(16, 185, 129, 0.05)",
              border: "1px solid rgba(16, 185, 129, 0.2)",
              fontSize: "0.8125rem",
              color: "#334155",
              display: "flex",
              alignItems: "center",
              gap: 8,
            }}
          >
            <span style={{ fontSize: "1rem" }}>💡</span>
            <span>
              Clicking <strong>Open in Kilo</strong> opens your dedicated workspace on{" "}
              <a
                href={workspaceUrl}
                target="_blank"
                rel="noopener noreferrer"
                style={{ color: "#059669", fontWeight: 600, textDecoration: "underline" }}
              >
                {workspaceUrl.replace(/^https?:\/\//, "")}
              </a>{" "}
              with automatic authentication and instant catalog access.
            </span>
          </div>
        </div>
      </s-section>
    </div>
  );
}
