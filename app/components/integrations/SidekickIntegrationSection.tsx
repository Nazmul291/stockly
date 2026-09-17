import { useState } from "react";

interface TestResult {
  ok: boolean;
  status: number;
  latencyMs: number;
  data?: any;
  error?: string;
}

const SIDEKICK_TOOLS = [
  {
    id: "check_stockout_risks",
    name: "Demand Forecasting & Stockout Risks",
    tool: "check_stockout_risks",
    icon: "📈",
    desc: "Predicts imminent stockouts based on sales velocity and supplier lead times (30-day forecast).",
    payload: { actionType: "check_stockout_risks", daysAhead: 30 },
  },
  {
    id: "get_low_stock_summary",
    name: "Low Stock Inventory Summary",
    tool: "get_low_stock_summary",
    icon: "⚠️",
    desc: "Discovers products at or below threshold or depleted (0 stock).",
    payload: { actionType: "get_low_stock_summary", limit: 5 },
  },
  {
    id: "search_back_in_stock_subscribers",
    name: "Back in Stock Restock Waitlist",
    tool: "search_back_in_stock_subscribers",
    icon: "📋",
    desc: "Queries customer subscribers waiting for restock alerts.",
    payload: { actionType: "search_back_in_stock_subscribers", first: 5 },
  },
  {
    id: "find_transfer_recommendations",
    name: "Multi-Location Inventory Transfers",
    tool: "find_transfer_recommendations",
    icon: "🔄",
    desc: "Balances stock distribution between store locations and warehouses.",
    payload: { actionType: "find_transfer_recommendations" },
  },
  {
    id: "search",
    name: "Unified AI Search",
    tool: "search",
    icon: "🔍",
    desc: "Queries across products, purchase orders, suppliers, and waitlists.",
    payload: { actionType: "search", query: "forecast", first: 5 },
  },
];

const EXAMPLE_PROMPTS = [
  "In Stock Alert, check stockout risks for the next 30 days",
  "Show me low stock products in Stock Alert",
  "Search subscribers waiting for restock in Stock Alert",
  "Suggest inventory transfer recommendations across locations",
  "Calculate purchase order draft for my out of stock products",
];

export function SidekickIntegrationSection() {
  const [selectedToolId, setSelectedToolId] = useState("check_stockout_risks");
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<TestResult | null>(null);
  const [copiedPrompt, setCopiedPrompt] = useState<string | null>(null);

  const activeTool = SIDEKICK_TOOLS.find((t) => t.id === selectedToolId) || SIDEKICK_TOOLS[0];

  async function handleRunTest() {
    setTesting(true);
    setTestResult(null);
    const start = performance.now();

    try {
      const res = await fetch("/api/sidekick/actions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(activeTool.payload),
      });
      const latencyMs = Math.round(performance.now() - start);

      if (!res.ok) {
        const text = await res.text().catch(() => "");
        setTestResult({
          ok: false,
          status: res.status,
          latencyMs,
          error: `HTTP ${res.status}: ${text || "Request failed"}`,
        });
      } else {
        const json = await res.json();
        setTestResult({
          ok: true,
          status: res.status,
          latencyMs,
          data: json,
        });
      }
    } catch (err) {
      const latencyMs = Math.round(performance.now() - start);
      setTestResult({
        ok: false,
        status: 0,
        latencyMs,
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setTesting(false);
    }
  }

  function handleCopy(text: string) {
    navigator.clipboard.writeText(text);
    setCopiedPrompt(text);
    setTimeout(() => setCopiedPrompt(null), 2000);
  }

  return (
    <div style={{ marginTop: 24 }}>
      <s-section heading="Shopify Sidekick AI Assistant">
        <p style={{ fontSize: 14, color: "#6b7280", marginTop: 0, marginBottom: 16 }}>
          Stockly is integrated with Shopify Sidekick via the <code>admin.app.tools.data</code> extension.
          Merchants can query inventory, run predictive demand forecasts, balance stock across locations,
          and stage purchase orders directly in Sidekick.
        </p>

        {/* ── Status Banner ── */}
        <div
          style={{
            background: "#f0fdf4",
            border: "1px solid #bbf7d0",
            borderRadius: 8,
            padding: "14px 16px",
            marginBottom: 16,
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            flexWrap: "wrap",
            gap: 12,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <span style={{ fontSize: 20 }}>🤖</span>
            <div>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <strong style={{ fontSize: 14, color: "#166534" }}>Sidekick AI Integration</strong>
                <span
                  style={{
                    background: "#22c55e",
                    color: "#ffffff",
                    fontSize: 11,
                    fontWeight: 700,
                    padding: "2px 8px",
                    borderRadius: 9999,
                    letterSpacing: "0.05em",
                    textTransform: "uppercase",
                  }}
                >
                  Active & Connected
                </span>
              </div>
              <p style={{ margin: "2px 0 0", fontSize: 12, color: "#15803d" }}>
                Target: <code>admin.app.tools.data</code> • Extension: <code>stockly-ai-assistant</code> • 6 Tools Active
              </p>
            </div>
          </div>
          <a
            href="https://shopify.dev/docs/apps/build/sidekick"
            target="_blank"
            rel="noopener noreferrer"
            style={{ fontSize: 12, color: "#15803d", textDecoration: "underline" }}
          >
            Shopify Sidekick Docs ↗
          </a>
        </div>

        {/* ── Registered Tools Grid ── */}
        <div style={{ marginBottom: 16 }}>
          <div style={{ fontWeight: 600, fontSize: 13, color: "#374151", marginBottom: 8 }}>
            Registered AI Capabilities & Tools (6)
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: 8 }}>
            {SIDEKICK_TOOLS.map((t) => (
              <div
                key={t.id}
                onClick={() => setSelectedToolId(t.id)}
                style={{
                  border: selectedToolId === t.id ? "2px solid #2563eb" : "1px solid #e5e7eb",
                  background: selectedToolId === t.id ? "#eff6ff" : "#ffffff",
                  borderRadius: 8,
                  padding: "10px 12px",
                  cursor: "pointer",
                  transition: "all 0.15s ease",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
                  <span style={{ fontSize: 16 }}>{t.icon}</span>
                  <span style={{ fontWeight: 600, fontSize: 13, color: "#111827" }}>{t.name}</span>
                </div>
                <div style={{ fontSize: 11, color: "#6b7280", lineHeight: 1.4 }}>{t.desc}</div>
                <div style={{ marginTop: 4, fontSize: 11, fontFamily: "monospace", color: "#4b5563" }}>
                  Tool ID: <code>{t.tool}</code>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* ── Live Connection & Tool Test Simulator ── */}
        <div
          style={{
            background: "#f8fafc",
            border: "1px solid #e2e8f0",
            borderRadius: 8,
            padding: "16px",
            marginBottom: 16,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12 }}>
            <div>
              <div style={{ fontWeight: 600, fontSize: 14, color: "#1e293b" }}>
                🧪 Live Sidekick Connection & Tool Simulator
              </div>
              <div style={{ fontSize: 12, color: "#64748b", marginTop: 2 }}>
                Send a real test payload to <code>/api/sidekick/actions</code> to verify authentication, latency, and card responses.
              </div>
            </div>
            <button
              type="button"
              disabled={testing}
              onClick={handleRunTest}
              style={{
                background: testing ? "#94a3b8" : "#2563eb",
                color: "#ffffff",
                border: "none",
                borderRadius: 6,
                padding: "8px 16px",
                fontSize: 13,
                fontWeight: 600,
                cursor: testing ? "not-allowed" : "pointer",
                display: "flex",
                alignItems: "center",
                gap: 8,
                boxShadow: "0 1px 2px rgba(0, 0, 0, 0.05)",
              }}
            >
              {testing ? "Testing..." : `Test "${activeTool.name}"`}
            </button>
          </div>

          {/* Test results banner */}
          {testResult && (
            <div
              style={{
                marginTop: 12,
                background: testResult.ok ? "#ecfdf5" : "#fef2f2",
                border: `1px solid ${testResult.ok ? "#a7f3d0" : "#fecaca"}`,
                borderRadius: 6,
                padding: "12px 14px",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 6 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <span style={{ fontSize: 16 }}>{testResult.ok ? "✅" : "❌"}</span>
                  <strong style={{ fontSize: 13, color: testResult.ok ? "#065f46" : "#991b1b" }}>
                    {testResult.ok ? "Connection Successful (HTTP 200 OK)" : "Connection Test Failed"}
                  </strong>
                </div>
                <span style={{ fontSize: 12, color: "#64748b" }}>
                  Latency: <strong>{testResult.latencyMs}ms</strong>
                </span>
              </div>

              {testResult.error && (
                <div style={{ fontSize: 12, color: "#b91c1c", marginTop: 4 }}>{testResult.error}</div>
              )}

              {testResult.ok && testResult.data && (
                <div style={{ marginTop: 8 }}>
                  <div style={{ fontSize: 12, color: "#065f46", marginBottom: 6 }}>
                    Status: <strong>{testResult.data.status}</strong> • Returned{" "}
                    <strong>{testResult.data.results?.length || 0} card(s)</strong>
                    {testResult.data.message ? ` — "${testResult.data.message}"` : ""}
                  </div>

                  {/* Render simulated cards */}
                  {testResult.data.results && testResult.data.results.length > 0 && (
                    <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 8 }}>
                      {testResult.data.results.map((card: any, idx: number) => (
                        <div
                          key={card.id || idx}
                          style={{
                            background: "#ffffff",
                            border: "1px solid #d1fae5",
                            borderRadius: 6,
                            padding: "8px 10px",
                            display: "flex",
                            alignItems: "flex-start",
                            justifyContent: "space-between",
                            gap: 10,
                          }}
                        >
                          <div>
                            <div style={{ fontWeight: 600, fontSize: 12, color: "#111827" }}>
                              {card.title || card.name}
                            </div>
                            <div style={{ fontSize: 11, color: "#4b5563", marginTop: 2 }}>
                              {card.description || card.type}
                            </div>
                          </div>
                          {card.url && (
                            <a
                              href={card.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              style={{
                                fontSize: 11,
                                color: "#2563eb",
                                textDecoration: "none",
                                fontWeight: 500,
                                whiteSpace: "nowrap",
                              }}
                            >
                              Open Preview ↗
                            </a>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* ── Suggested Sidekick Prompts ── */}
        <div>
          <div style={{ fontWeight: 600, fontSize: 13, color: "#374151", marginBottom: 6 }}>
            💬 Try These In Your Sidekick Chat:
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {EXAMPLE_PROMPTS.map((prompt) => (
              <div
                key={prompt}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  background: "#ffffff",
                  border: "1px solid #e5e7eb",
                  borderRadius: 6,
                  padding: "8px 12px",
                  fontSize: 13,
                  color: "#1f2937",
                }}
              >
                <span>“{prompt}”</span>
                <button
                  type="button"
                  onClick={() => handleCopy(prompt)}
                  style={{
                    background: "none",
                    border: "1px solid #d1d5db",
                    borderRadius: 4,
                    padding: "3px 8px",
                    fontSize: 11,
                    cursor: "pointer",
                    color: "#374151",
                  }}
                >
                  {copiedPrompt === prompt ? "Copied! ✓" : "Copy"}
                </button>
              </div>
            ))}
          </div>
        </div>
      </s-section>
    </div>
  );
}
