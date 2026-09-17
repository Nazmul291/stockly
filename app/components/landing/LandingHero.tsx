import { TRIAL_DAYS } from "../../lib/plan-limits";

export function LandingHero({
  description,
  appStoreUrl,
}: {
  description: string;
  appStoreUrl: string;
}) {
  return (
    <section className="sa-hero">
      <div className="sa-container">
        <div className="sa-heroContent">
          <div className="sa-heroBadge">
            <span className="sa-badgeDot" />
            <span>⚡ All-in-One Shopify Inventory Management &amp; Automation</span>
          </div>

          <h1 className="sa-heroHeading">
            Shopify Inventory Management, <br className="sa-hideMobile" />
            <span className="sa-textGradient">Forecasting &amp; Smart Stock Alerts.</span>
          </h1>

          <p className="sa-heroText">
            {description}
          </p>

          <div className="sa-heroActions">
            <a
              className="sa-primaryButton"
              href={appStoreUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              <img src="/shopify-logo.svg" alt="Shopify" className="sa-btnLogo" width="20" height="20" />
              <span>Add to Shopify — Free {TRIAL_DAYS}-day trial</span>
            </a>
            <a className="sa-secondaryButton" href="#features">
              Explore Live Features ↓
            </a>
          </div>

          <div className="sa-heroTrust">
            <div className="sa-trustItem">
              <span className="sa-trustIcon">⭐</span>
              <span><strong>5.0</strong> Shopify App Rating</span>
            </div>
            <div className="sa-trustDivider">·</div>
            <div className="sa-trustItem">
              <span className="sa-trustIcon">⚡</span>
              <span><strong>2-Min</strong> No-Code Setup</span>
            </div>
            <div className="sa-trustDivider">·</div>
            <div className="sa-trustItem">
              <span className="sa-trustIcon">🛡️</span>
              <span><strong>Zero Risk</strong> {TRIAL_DAYS}-Day Free Trial</span>
            </div>
          </div>
        </div>

        <div className="sa-heroMockupWrapper">
          <div className="sa-heroMockupGlow" />
          <div className="sa-heroMockupCard">
            <div className="sa-mockupHeader">
              <div className="sa-mockupDots">
                <span className="sa-dot sa-dotRed" />
                <span className="sa-dot sa-dotYellow" />
                <span className="sa-dot sa-dotGreen" />
              </div>
              <div className="sa-mockupAddressBar">
                <span>stockly.nazmulcodes.org/app</span>
              </div>
              <div className="sa-mockupLiveBadge">
                <span className="sa-pulseDot" />
                <span>Live Sync Active</span>
              </div>
            </div>

            <div className="sa-mockupImageContainer">
              <img
                src="/marketing/01-stockly-shopify-inventory-management-dashboard.webp"
                srcSet="/marketing/01-stockly-shopify-inventory-management-dashboard-480w.webp 480w, /marketing/01-stockly-shopify-inventory-management-dashboard-800w.webp 800w, /marketing/01-stockly-shopify-inventory-management-dashboard.webp 1600w"
                sizes="(max-width: 768px) calc(100vw - 32px), (max-width: 1200px) 50vw, 1200px"
                alt="Stockly Real-Time Shopify Inventory Management Dashboard"
                width={1600}
                height={900}
                loading="eager"
                {...{ fetchpriority: "high" }}
                decoding="async"
                className="sa-mockupImage"
              />

              <div className="sa-floatingBadge sa-floatingBadgeLeft">
                <span className="sa-floatingIcon">🚨</span>
                <div>
                  <strong>Instant Low Stock Alert</strong>
                  <p>Triggered at &lt; 5 units threshold</p>
                </div>
              </div>

              <div className="sa-floatingBadge sa-floatingBadgeRight">
                <span className="sa-floatingIcon">📦</span>
                <div>
                  <strong>Auto PO Suggested</strong>
                  <p>500 units based on 14d velocity</p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
