import logoMark from "../../assets/logo-mark.webp";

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
                loading="lazy"
                decoding="async"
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
                href="https://www.nazmulcodes.org"
                target="_blank"
                rel="nofollow noopener noreferrer"
                style={{ color: "#818cf8", textDecoration: "none", fontWeight: 600 }}
              >
                NazmulCodes
              </a>
              . Built for high-growth Shopify merchants worldwide.
            </p>
            <div style={{ marginTop: "16px", display: "flex", alignItems: "center", gap: "12px", flexWrap: "wrap" }}>
              {/* Dofollow on purpose — Fazier's listing links back to us as
                  dofollow, so this reciprocates. StartupBase below stays
                  nofollow because its listing links to us as nofollow. */}
              <a href="https://fazier.com/launches/stockly.nazmulcodes.org" target="_blank" rel="noopener noreferrer">
                <img
                  src="https://fazier.com/api/v1//public/badges/launch_badges.svg?badge_type=launched&theme=light"
                  width={120}
                  height={32}
                  loading="lazy"
                  decoding="async"
                  alt="Fazier badge"
                  style={{ display: "inline-block" }}
                />
              </a>
              <a
                href="https://startupbase.io/products/stockly?utm_source=startupbase&utm_medium=badge&utm_campaign=launch-badge-light"
                target="_blank"
                rel="noopener noreferrer nofollow"
              >
                <img
                  src="https://statics.startupbase.io/site/badges/launched-on-sb.svg"
                  alt="Launched on StartupBase"
                  width={180}
                  height={40}
                  loading="lazy"
                  decoding="async"
                  style={{ height: "40px", width: "auto", display: "inline-block" }}
                />
              </a>
              {/* Deliberately dofollow (no "nofollow") — LaunchIt requires this
                  badge link as a reciprocal backlink to accept the listing. */}
              <a href="https://launchit.fast" target="_blank" rel="noopener noreferrer">
                <img
                  src="https://launchit.fast/img/launching.svg"
                  alt="Featured on LaunchIt"
                  height={40}
                  loading="lazy"
                  decoding="async"
                  style={{ height: "40px", width: "auto", display: "inline-block" }}
                />
              </a>
            </div>

            <div className="sa-footerSocialRow" aria-label="Social media profiles">
              <a
                href="https://x.com/Stockly054"
                target="_blank"
                rel="nofollow noopener noreferrer"
                className="sa-footerSocialLink"
                aria-label="Follow Stockly on X (Twitter)"
                title="Follow on X (Twitter)"
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"/>
                </svg>
              </a>
              <a
                href="https://www.linkedin.com/in/nazmul-hawlader-a7bb14144/"
                target="_blank"
                rel="nofollow noopener noreferrer"
                className="sa-footerSocialLink"
                aria-label="Connect on LinkedIn"
                title="Connect on LinkedIn"
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M19 3a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h14m-.5 15.5v-5.3a3.26 3.26 0 0 0-3.26-3.26c-.85 0-1.84.52-2.28 1.3v-1.11h-2.79v8.37h2.79v-4.93c0-.77.62-1.4 1.39-1.4a1.4 1.4 0 0 1 1.4 1.4v4.93h2.75M6.46 10.9v8.37H9.2V10.9H6.46M7.83 6.45a1.6 1.6 0 0 0-1.6 1.6 1.6 1.6 0 0 0 1.6 1.6 1.6 1.6 0 0 0 1.6-1.6 1.6 1.6 0 0 0-1.6-1.6z"/>
                </svg>
              </a>
              <a
                href="https://www.youtube.com/@nazmul-codes-org"
                target="_blank"
                rel="nofollow noopener noreferrer"
                className="sa-footerSocialLink"
                aria-label="Subscribe on YouTube"
                title="Subscribe on YouTube"
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z"/>
                </svg>
              </a>
              <a
                href="https://www.producthunt.com/products/stockly-2"
                target="_blank"
                rel="nofollow noopener noreferrer"
                className="sa-footerSocialLink"
                aria-label="Stockly on Product Hunt"
                title="Stockly on Product Hunt"
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1.33 14H10.5v-3.2h2.83c1.38 0 2.5-1.12 2.5-2.5s-1.12-2.5-2.5-2.5H9.5v8.2H8V6.8h5.33c2.02 0 3.67 1.64 3.67 3.67s-1.64 3.53-3.67 3.53z"/>
                </svg>
              </a>
              <a
                href="https://github.com/Nazmul291"
                target="_blank"
                rel="nofollow noopener noreferrer"
                className="sa-footerSocialLink"
                aria-label="GitHub Profile"
                title="GitHub Profile"
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
                  <path fillRule="evenodd" clipRule="evenodd" d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0 1 12 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0 0 22 12.017C22 6.484 17.522 2 12 2z"/>
                </svg>
              </a>
            </div>
          </div>

          <div className="sa-footerLinksGrid">
            <div className="sa-footerCol">
              <h3>Product</h3>
              <a href="/#features">Features</a>
              <a href="/#integrations">Integrations</a>
              <a href="/pricing">Pricing Plans</a>
              <a href="/#faq">FAQ</a>
            </div>

            <div className="sa-footerCol">
              <h3>Resources</h3>
              <a href="/docs">Documentation & Setup</a>
              <a href="/blog">E-commerce Blog</a>
              <a href="https://apps.shopify.com/stock-alert-4" target="_blank" rel="noopener noreferrer">
                Shopify App Store
              </a>
              <a href="https://www.nazmulcodes.org" target="_blank" rel="nofollow noopener noreferrer">
                Developer: NazmulCodes
              </a>
            </div>

            <div className="sa-footerCol">
              <h3>Connect</h3>
              <a href="https://x.com/Stockly054" target="_blank" rel="nofollow noopener noreferrer">
                X (Twitter)
              </a>
              <a href="https://www.linkedin.com/in/nazmul-hawlader-a7bb14144/" target="_blank" rel="nofollow noopener noreferrer">
                LinkedIn
              </a>
              <a href="https://www.youtube.com/@nazmul-codes-org" target="_blank" rel="nofollow noopener noreferrer">
                YouTube
              </a>
              <a href="https://www.producthunt.com/products/stockly-2" target="_blank" rel="nofollow noopener noreferrer">
                Product Hunt
              </a>
              <a href="https://www.crunchbase.com/organization/stockly-0787" target="_blank" rel="nofollow noopener noreferrer">
                Crunchbase
              </a>
              <a href="https://github.com/Nazmul291" target="_blank" rel="nofollow noopener noreferrer">
                GitHub
              </a>
            </div>

            <div className="sa-footerCol">
              <h3>Legal & Support</h3>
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
