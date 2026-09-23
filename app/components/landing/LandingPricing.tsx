import { PLAN_LIMITS, TRIAL_DAYS } from "../../lib/plan-limits";

export function LandingPricing({
  appStoreUrl,
  headingLevel = "h2",
  planHeadingLevel,
}: {
  appStoreUrl: string;
  headingLevel?: "h1" | "h2";
  planHeadingLevel?: "h2" | "h3";
}) {
  const HeadingTag = headingLevel;
  const PlanHeadingTag = planHeadingLevel ?? (headingLevel === "h1" ? "h2" : "h3");
  return (
    <section id="pricing" className="sa-pricing">
      <div className="sa-container">
        <div className="sa-sectionHeader">
          <span className="sa-badge sa-badgePrimary">Predictable Pricing</span>
          <HeadingTag className="sa-sectionHeading">Simple, Transparent Plans for Every Stage</HeadingTag>
          <p className="sa-sectionSub">
            No hidden transaction fees. Every plan includes a full <strong>{TRIAL_DAYS}-day free trial</strong> with all features unlocked.
          </p>
        </div>

        <div className="sa-pricingGrid">
          {(["basic", "pro", "enterprise"] as const).map((key) => {
            const plan = PLAN_LIMITS[key];
            const isPro = key === "pro";
            const isEnt = key === "enterprise";

            return (
              <div
                key={key}
                className={`sa-pricingCard ${
                  isPro ? "sa-pricingCardHighlight" : isEnt ? "sa-pricingCardEnt" : ""
                }`}
              >
                {isPro && <div className="sa-pricingPopularBadge">Most Popular</div>}
                
                <div className="sa-pricingHeader">
                  <PlanHeadingTag className="sa-planName">{plan.name}</PlanHeadingTag>
                  <div className="sa-priceRow">
                    <span className="sa-priceValue">{plan.price}</span>
                    <span className="sa-pricePeriod">/ month</span>
                  </div>
                  <p className="sa-planSubtitle">
                    {key === "basic" && "Essential low-stock alerts & email digests for growing stores."}
                    {key === "pro" && "Full multi-channel alerts, Slack Connect & Smart Reorder Planner."}
                    {key === "enterprise" && "Unlimited products, AI supplier POs & advanced forecasting."}
                  </p>
                </div>

                <div className="sa-planDivider" />

                <ul className="sa-planFeatures">
                  {plan.features.map((feat) => (
                    <li key={feat}>
                      <span className="sa-planCheck">✓</span>
                      <span>{feat}</span>
                    </li>
                  ))}
                </ul>

                <a
                  className={`sa-planButton ${
                    isPro ? "sa-primaryButton" : "sa-secondaryButton"
                  }`}
                  href={appStoreUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Start {TRIAL_DAYS}-Day Free Trial
                </a>
              </div>
            );
          })}
        </div>

        <div className="sa-pricingGuarantee">
          <span>🛡️ <strong>Risk-Free Guarantee:</strong> Cancel anytime inside Shopify Admin before the {TRIAL_DAYS}-day trial ends and pay nothing.</span>
        </div>
      </div>
    </section>
  );
}
