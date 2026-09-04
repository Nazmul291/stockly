import { Form } from "react-router";
import type { PlanKey } from "../../lib/billing-plans";
import { TRIAL_DAYS } from "../../lib/plan-limits";
import { BillingPlanCards } from "./BillingPlanCards";
import { BillingFeatureComparisonTable } from "./BillingFeatureComparisonTable";

// Step 3 of the inline wizard on app._index.tsx — same content as
// app.billing._index.tsx (used later for plan switches/upgrades), just
// without the <s-page> chrome since the nav menu is hidden here. Clicking a
// plan still bounces out to Shopify's billing approval screen and back
// through app.billing.confirm.tsx — that hop is inherent to Shopify billing
// and can't be avoided, but viewing the plans themselves needs no navigation.
export function PlanSelectionStep({
  activePlan,
  error,
  isPromoConsumed,
  onSubmitPromo,
}: {
  activePlan: PlanKey | null;
  error: string | null;
  isPromoConsumed?: boolean;
  onSubmitPromo?: () => void;
}) {
  return (
    <div style={{ minHeight: "100vh", background: "#f6f6f7", padding: "40px 16px", fontFamily: "Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif" }}>
      <div style={{ maxWidth: 960, margin: "0 auto" }}>
        <div style={{ textAlign: "center", marginBottom: 32 }}>
          <div style={{ display: "inline-flex", alignItems: "center", gap: 6, background: "#d1fae5", borderRadius: 20, padding: "4px 12px", marginBottom: 16 }}>
            <span style={{ color: "#065f46", fontSize: 12, fontWeight: 700, letterSpacing: 1 }}>✦ ALMOST THERE</span>
          </div>
          <h1 style={{ margin: "0 0 8px", fontSize: 26, fontWeight: 700, color: "#111827" }}>Choose your plan</h1>
          <p style={{ margin: 0, fontSize: 14, color: "#6b7280" }}>Every plan includes a {TRIAL_DAYS}-day free trial — no charge until it ends.</p>
        </div>

        {error && (
          <div style={{ background: "#fee2e2", border: "1px solid #fca5a5", borderRadius: 6, padding: "12px 16px", marginBottom: 16, color: "#991b1b" }}>
            <p style={{ margin: "0 0 4px", fontWeight: 600 }}>Billing error</p>
            <p style={{ margin: 0, fontSize: 13, whiteSpace: "pre-wrap" }}>{error}</p>
          </div>
        )}

        {isPromoConsumed ? (
          <div style={{ background: "#fffbeb", border: "1px solid #fde68a", borderRadius: 12, padding: "20px 24px", color: "#92400e", marginBottom: 28, display: "flex", alignItems: "center", gap: 14, boxShadow: "0 2px 8px rgba(0,0,0,0.04)" }}>
            <span style={{ fontSize: 26 }}>ℹ️</span>
            <div>
              <div style={{ fontSize: 15, fontWeight: 700, color: "#78350f", marginBottom: 3 }}>
                You have already used your promotional free access period
              </div>
              <div style={{ fontSize: 13.5, color: "#92400e", lineHeight: 1.5 }}>
                Your promotional trial has previously been used. Please select a subscription plan below to activate tracking and all features for your store (every plan includes a {TRIAL_DAYS}-day free trial).
              </div>
            </div>
          </div>
        ) : (
          <div style={{ background: "linear-gradient(135deg, #064e3b 0%, #065f46 50%, #047857 100%)", borderRadius: 16, padding: "32px 28px", color: "#fff", marginBottom: 28, boxShadow: "0 10px 25px -5px rgba(6, 95, 70, 0.3)" }}>
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 20 }}>
              <div style={{ flex: "1 1 500px" }}>
                <div style={{ display: "inline-flex", alignItems: "center", gap: 6, background: "rgba(255,255,255,0.2)", borderRadius: 20, padding: "3px 10px", marginBottom: 12, backdropFilter: "blur(4px)" }}>
                  <span style={{ fontSize: 12, fontWeight: 700, letterSpacing: 0.5, color: "#a7f3d0" }}>🎉 CONGRATULATIONS! SPECIAL GIFT</span>
                </div>
                <h2 style={{ margin: "0 0 8px", fontSize: 22, fontWeight: 800, color: "#fff" }}>
                  Congratulations, You Got 14 Days Free Full Access!
                </h2>
                <p style={{ margin: "0 0 16px", fontSize: 14, color: "#d1fae5", lineHeight: 1.5 }}>
                  Enjoy every single Enterprise feature with <strong>zero restrictions</strong> and <strong>no credit card required</strong>. Explore the full power of Stockly before deciding on a plan.
                </p>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 8, fontSize: 13, color: "#ecfdf5" }}>
                  <div>✓ Unlimited products & suppliers</div>
                  <div>✓ Smart Reorder Planner & AI forecasts</div>
                  <div>✓ Instant Slack, Klaviyo & Webhooks</div>
                  <div>✓ 7-Day extra trial if you upgrade later</div>
                </div>
              </div>

              <div style={{ textAlign: "center", minWidth: 240 }}>
                <Form method="post" onSubmit={() => onSubmitPromo?.()}>
                  <input type="hidden" name="intent" value="claim_promotional_access" />
                  <button
                    type="submit"
                    style={{
                      background: "#fff",
                      color: "#065f46",
                      border: "none",
                      borderRadius: 10,
                      padding: "14px 24px",
                      fontSize: 15,
                      fontWeight: 800,
                      cursor: "pointer",
                      boxShadow: "0 4px 12px rgba(0,0,0,0.15)",
                      transition: "transform 0.15s ease",
                      width: "100%",
                    }}
                    onMouseOver={(e) => (e.currentTarget.style.transform = "scale(1.02)")}
                    onMouseOut={(e) => (e.currentTarget.style.transform = "scale(1)")}
                  >
                    🎁 Claim 14 Days Free Access Now
                  </button>
                </Form>
                <p style={{ margin: "8px 0 0", fontSize: 12, color: "#a7f3d0" }}>100% Free · No credit card required</p>
              </div>
            </div>
          </div>
        )}

        <div style={{ display: "flex", alignItems: "center", gap: 12, margin: "20px 0 24px" }}>
          <div style={{ flex: 1, height: 1, background: "#e5e7eb" }} />
          <span style={{ fontSize: 12, fontWeight: 700, color: "#9ca3af", letterSpacing: 1 }}>OR SELECT A PAID PLAN ({TRIAL_DAYS}-DAY SHOPIFY TRIAL)</span>
          <div style={{ flex: 1, height: 1, background: "#e5e7eb" }} />
        </div>

        <div style={{ background: "#fff", borderRadius: 12, boxShadow: "0 4px 24px rgba(0,0,0,0.08)", padding: 32, marginBottom: 24 }}>
          <BillingPlanCards activePlan={activePlan} />
        </div>

        <div style={{ background: "#fff", borderRadius: 12, boxShadow: "0 4px 24px rgba(0,0,0,0.08)", padding: 32 }}>
          <BillingFeatureComparisonTable />
        </div>
      </div>
    </div>
  );
}
