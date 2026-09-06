import type { LoaderFunctionArgs, ActionFunctionArgs, HeadersFunction } from "react-router";
import { useLoaderData, useActionData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { getCachedSession } from "../lib/shop-cache.server";
import { requestPlanSubscription } from "../lib/billing-request.server";
import type { PlanKey } from "../lib/billing-plans";
import { TRIAL_DAYS } from "../lib/plan-limits";
import { BillingPlanCards } from "../components/billing/BillingPlanCards";
import { BillingFeatureComparisonTable } from "../components/billing/BillingFeatureComparisonTable";

import { getPromotionalStatus } from "../services/promotions.server";

// session.plan is kept in sync by the app_subscriptions/update webhook handler
// and by the billing confirm action — no Shopify billing API call needed here.
export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const [dbSession, promo] = await Promise.all([
    prisma.session.findFirst({ where: { shop: session.shop, isOnline: false }, select: { plan: true } }),
    getPromotionalStatus(session.shop),
  ]);

  const hasPaidPlan = Boolean(dbSession?.plan);
  const isPromo = !hasPaidPlan && promo.isPromotionalActive;

  return {
    activePlan: (dbSession?.plan ?? null) as PlanKey | null,
    isPromotionalActive: isPromo,
    promotionalDaysRemaining: promo.daysRemaining,
    promotionalEndsAt: promo.promotionalEndsAt ? promo.promotionalEndsAt.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : null,
  };
};

// Any existing subscription is cancelled in app.billing.confirm.tsx, only
// after the merchant actually approves this new one — not here. Cancelling
// eagerly, before Shopify's approval screen even loads, left a window where
// a merchant who backed out (or just hadn't finished yet) had zero active
// subscription and all their products got deactivated for nothing.
export const action = async ({ request }: ActionFunctionArgs) => {
  const auth = await authenticate.admin(request);
  const form = await request.formData();
  return requestPlanSubscription(auth, form.get("plan") as string);
};

export default function BillingPage() {
  const { activePlan, isPromotionalActive, promotionalDaysRemaining, promotionalEndsAt } = useLoaderData<typeof loader>();
  const actionData = useActionData<typeof action>();

  return (
    <s-page heading="Billing &amp; Plans" sub-heading={`All plans include a ${TRIAL_DAYS}-day free trial`}>
      {/* @ts-expect-error — suppressHydrationWarning is valid at runtime but missing from Button's generated JSX type */}
      <s-button slot="primary-action" variant="primary" href="/app" suppressHydrationWarning>Back to Dashboard</s-button>

      {isPromotionalActive && (
        <div style={{ background: "#ecfdf5", border: "1px solid #a7f3d0", borderRadius: 10, padding: "16px 20px", marginBottom: 20 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <span style={{ fontSize: 20 }}>🎁</span>
            <div>
              <div style={{ fontSize: 15, fontWeight: 700, color: "#065f46" }}>
                Active Promotional Full Access ({promotionalDaysRemaining} days remaining)
              </div>
              <div style={{ fontSize: 13, color: "#047857", marginTop: 2 }}>
                You are currently enjoying unrestricted Enterprise access until <strong>{promotionalEndsAt}</strong>. When you select a plan below, your <strong>{TRIAL_DAYS}-day free trial</strong> will automatically apply to your new subscription.
              </div>
            </div>
          </div>
        </div>
      )}

      {actionData && "error" in actionData && (
        <div style={{ background: "#fee2e2", border: "1px solid #fca5a5", borderRadius: 6, padding: "12px 16px", marginBottom: 16, color: "#991b1b" }}>
          <p style={{ margin: "0 0 4px", fontWeight: 600 }}>Billing error</p>
          <p style={{ margin: 0, fontSize: 13, whiteSpace: "pre-wrap" }}>{actionData.error}</p>
        </div>
      )}

      <s-section heading="Plans">
        <BillingPlanCards activePlan={activePlan} isPromotionalActive={isPromotionalActive} />
      </s-section>

      <s-section heading="Compare features">
        <BillingFeatureComparisonTable />
      </s-section>

      <s-section heading={`${TRIAL_DAYS}-day free trial`}>
        <s-paragraph>
          Every plan starts with a {TRIAL_DAYS}-day free trial — no charge until the trial ends. Cancel anytime before the trial expires and you won't be billed.
        </s-paragraph>
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
