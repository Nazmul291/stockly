import { TRIAL_DAYS } from "../../lib/plan-limits";

export function LandingFinalCta({ appStoreUrl }: { appStoreUrl: string }) {
  return (
    <section className="sa-finalCta">
      <div className="sa-container">
        <div className="sa-finalCtaCard">
          <div className="sa-finalCtaGlow" />
          <span className="sa-badge sa-badgeSuccess">Start in 2 Minutes</span>
          <h2 className="sa-finalCtaHeading">Ready to Stop Losing Sales to Stockouts?</h2>
          <p className="sa-finalCtaText">
            Join growing Shopify & Shopify Plus brands that trust Stockly for real-time inventory alerts, sales velocity forecasts, and automated purchase orders.
          </p>
          <div className="sa-finalCtaActions">
            <a
              className="sa-primaryButton sa-primaryButtonLarge"
              href={appStoreUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              <img src="/shopify-logo.svg" alt="Shopify" className="sa-btnLogo" width="22" height="22" loading="lazy" decoding="async" />
              <span>Add to Shopify — Free {TRIAL_DAYS}-day trial</span>
            </a>
          </div>
          <p className="sa-finalCtaNote">
            ⚡ Instant 1-click install · Full access during trial · Cancel anytime
          </p>
        </div>
      </div>
    </section>
  );
}
