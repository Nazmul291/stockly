const FLOW_TRIGGERS = [
  {
    name: "Low Stock Trigger",
    event: "stockly/low_stock",
    badge: "Inventory Alert",
    desc: "Fires instantly when a product or variant's available inventory drops to or below its defined safety threshold.",
    example: "Automate: Create purchase order draft, email warehouse manager, or alert Slack channel.",
  },
  {
    name: "Out of Stock Trigger",
    event: "stockly/out_of_stock",
    badge: "Urgent Stockout",
    desc: "Fires the exact moment available stock reaches zero.",
    example: "Automate: Pause Google/Meta ad campaigns, tag customer service, or hide product from storefront.",
  },
  {
    name: "Restock Trigger",
    event: "stockly/restocked",
    badge: "Back in Stock",
    desc: "Fires when a previously depleted or low-stock product is replenished and inventory increases.",
    example: "Automate: Re-publish product, resume marketing ad sets, and trigger customer restock email flows.",
  },
];

export function FlowIntegrationSection() {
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
                  background: "#ffffff",
                  border: "1px solid #e2e8f0",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  boxShadow: "0 4px 14px rgba(0, 0, 0, 0.06)",
                  overflow: "hidden",
                  padding: 6,
                  flexShrink: 0,
                }}
              >
                <img
                  src="/shopify-flow.webp"
                  alt="Shopify Flow Logo"
                  width={36}
                  height={36}
                  style={{ width: "100%", height: "100%", objectFit: "contain" }}
                />
              </div>
              <div>
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <h3 style={{ margin: 0, fontSize: "1.125rem", fontWeight: 700, color: "#0f172a" }}>
                    Shopify Flow — Native Workflow Automation
                  </h3>
                  <span
                    style={{
                      background: "rgba(99, 102, 241, 0.1)",
                      color: "#4f46e5",
                      fontSize: "0.75rem",
                      fontWeight: 700,
                      padding: "2px 8px",
                      borderRadius: 999,
                      border: "1px solid rgba(99, 102, 241, 0.25)",
                    }}
                  >
                    Native Shopify App
                  </span>
                  <span
                    style={{
                      background: "rgba(16, 185, 129, 0.1)",
                      color: "#059669",
                      fontSize: "0.75rem",
                      fontWeight: 600,
                      padding: "2px 8px",
                      borderRadius: 999,
                      border: "1px solid rgba(16, 185, 129, 0.2)",
                    }}
                  >
                    Zero Setup Required
                  </span>
                </div>
                <p style={{ margin: "4px 0 0", color: "#64748b", fontSize: "0.875rem", lineHeight: 1.4 }}>
                  Stockly automatically publishes real-time triggers to Shopify Flow. Build custom no-code automations around low-stock, stockouts, and restocks.
                </p>
              </div>
            </div>

            <a
              href="https://admin.shopify.com/admin/apps/flow"
              target="_blank"
              rel="noopener noreferrer"
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 8,
                background: "#0f172a",
                color: "#ffffff",
                padding: "10px 18px",
                borderRadius: 8,
                fontWeight: 600,
                fontSize: "0.875rem",
                textDecoration: "none",
                boxShadow: "0 2px 6px rgba(15, 23, 42, 0.18)",
                transition: "all 0.15s ease",
              }}
            >
              <span>Open Shopify Flow</span>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path>
                <polyline points="15 3 21 3 21 9"></polyline>
                <line x1="10" y1="14" x2="21" y2="3"></line>
              </svg>
            </a>
          </div>

          {/* Trigger Cards */}
          <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 18, marginBottom: 16 }}>
            {FLOW_TRIGGERS.map((t) => (
              <div
                key={t.name}
                style={{
                  display: "flex",
                  alignItems: "flex-start",
                  gap: 14,
                  border: "1px solid var(--p-color-border-subdued, #e2e8f0)",
                  borderRadius: 8,
                  padding: "12px 16px",
                  background: "var(--p-color-bg-surface-secondary, #f8fafc)",
                }}
              >
                <div
                  style={{
                    width: 32,
                    height: 32,
                    borderRadius: 8,
                    background: "#ffffff",
                    border: "1px solid #e2e8f0",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    flexShrink: 0,
                    marginTop: 2,
                    padding: 4,
                  }}
                >
                  <img
                    src="/shopify-flow.webp"
                    alt="Flow"
                    width={20}
                    height={20}
                    style={{ width: "100%", height: "100%", objectFit: "contain" }}
                  />
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <div style={{ fontWeight: 700, fontSize: "0.875rem", color: "#0f172a" }}>{t.name}</div>
                    <span
                      style={{
                        fontSize: "0.75rem",
                        color: "#475569",
                        background: "#ffffff",
                        border: "1px solid #cbd5e1",
                        padding: "1px 6px",
                        borderRadius: 4,
                        fontFamily: "monospace",
                      }}
                    >
                      {t.event}
                    </span>
                  </div>
                  <div style={{ fontSize: "0.8125rem", color: "#64748b", marginTop: 4, lineHeight: 1.4 }}>
                    {t.desc}
                  </div>
                  <div style={{ fontSize: "0.75rem", color: "#4f46e5", fontWeight: 600, marginTop: 4 }}>
                    💡 {t.example}
                  </div>
                </div>
              </div>
            ))}
          </div>

          <div
            style={{
              padding: "10px 14px",
              borderRadius: 6,
              background: "rgba(99, 102, 241, 0.05)",
              border: "1px solid rgba(99, 102, 241, 0.2)",
              fontSize: "0.8125rem",
              color: "#334155",
              display: "flex",
              alignItems: "center",
              gap: 8,
            }}
          >
            <span style={{ fontSize: "1rem" }}>⚡</span>
            <span>
              <strong>How to use:</strong> Open Shopify Flow, click <strong>Create workflow</strong>, select <strong>Select a trigger</strong>, search for <strong>Stockly</strong>, and choose any trigger above.
            </span>
          </div>
        </div>
      </s-section>
    </div>
  );
}
