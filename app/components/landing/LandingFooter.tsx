import logoMark from "../../assets/logo-mark.png";

export function LandingFooter({
  appName,
  year,
}: {
  appName: string;
  year: number;
}) {
  return (
    <footer className="sa-footer">
      <div className="sa-container">
        <div className="sa-footerInner">
          <div className="sa-footerColBrand">
            <a href="/" className="sa-footerBrandLink">
              <img
                src={logoMark}
                alt={appName}
                width={36}
                height={36}
                className="sa-footerLogo"
                style={{ width: 36, height: 36, aspectRatio: "1 / 1" }}
              />
              <span className="sa-footerBrandName">{appName}</span>
            </a>
            <p className="sa-footerTagline">
              Real-time Shopify inventory monitoring, low-stock alerts, demand forecasting, and automated purchase orders.
            </p>
            <p className="sa-footerCopyright">
              © {year} {appName}. Engineered by{" "}
              <a
                href="https://nazmulcodes.org"
                target="_blank"
                rel="noopener"
                style={{ color: "var(--sa-primary, #6366f1)", textDecoration: "none", fontWeight: 600 }}
              >
                NazmulCodes
              </a>
              . Built for high-growth Shopify merchants worldwide.
            </p>
            <div style={{ marginTop: "16px", display: "flex", alignItems: "center", gap: "12px", flexWrap: "wrap" }}>
              <a href="https://fazier.com/launches/stockly.nazmulcodes.org" target="_blank" rel="noopener noreferrer">
                <img
                  src="https://fazier.com/api/v1//public/badges/launch_badges.svg?badge_type=launched&theme=light"
                  width={120}
                  height={32}
                  alt="Fazier badge"
                  style={{ display: "inline-block" }}
                />
              </a>
              <a
                href="https://startupbase.io/products/stockly?utm_source=startupbase&utm_medium=badge&utm_campaign=launch-badge-light"
                target="_blank"
                rel="noopener noreferrer"
              >
                <img
                  src="https://statics.startupbase.io/site/badges/launched-on-sb.svg"
                  alt="Launched on StartupBase"
                  width={180}
                  height={40}
                  style={{ height: "40px", width: "auto", display: "inline-block" }}
                />
              </a>
            </div>
          </div>

          <div className="sa-footerLinksGrid">
            <div className="sa-footerCol">
              <h4>Product</h4>
              <a href="/#features">Features</a>
              <a href="/#integrations">Integrations</a>
              <a href="/pricing">Pricing Plans</a>
              <a href="/#faq">FAQ</a>
            </div>

            <div className="sa-footerCol">
              <h4>Resources</h4>
              <a href="/docs">Documentation & Setup</a>
              <a href="/blog">E-commerce Blog</a>
              <a href="https://apps.shopify.com/stock-alert-4" target="_blank" rel="noopener noreferrer">
                Shopify App Store
              </a>
              <a href="https://nazmulcodes.org" target="_blank" rel="noopener">
                Developer: NazmulCodes
              </a>
            </div>

            <div className="sa-footerCol">
              <h4>Legal & Support</h4>
              <a href="/privacy">Privacy Policy</a>
              <a href="/terms">Terms of Service</a>
              <a href="mailto:info@nazmulcodes.org">Contact Support</a>
            </div>
          </div>
        </div>
      </div>
    </footer>
  );
}
