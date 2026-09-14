import { useState } from "react";
import logoMark from "../../assets/logo-mark.png";

export function LandingHeader({
  appName,
  appStoreUrl,
}: {
  appName: string;
  appStoreUrl: string;
}) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const closeMenu = () => setMobileMenuOpen(false);

  return (
    <header className="sa-header">
      <div className="sa-headerInner">
        <a href="/" className="sa-brand" onClick={closeMenu}>
          <img
            src={logoMark}
            alt={appName}
            width={40}
            height={40}
            className="sa-brandLogo"
            style={{ width: 40, height: 40, aspectRatio: "1 / 1" }}
          />
          <span className="sa-brandName">{appName}</span>
        </a>

        {/* Desktop Navigation */}
        <nav className="sa-nav sa-hideMobile">
          <a href="/#features">Features</a>
          <a href="/#integrations">Integrations</a>
          <a href="/pricing">Pricing</a>
          <a href="/#faq">FAQ</a>
          <a href="/docs">Docs</a>
          <a href="/blog">Blog</a>
        </nav>

        <div className="sa-headerRight">
          <a
            className="sa-headerCta sa-hideMobile"
            href={appStoreUrl}
            target="_blank"
            rel="noopener noreferrer"
          >
            <img src="/shopify-logo.svg" alt="" aria-hidden="true" className="sa-btnLogo" width="16" height="16" />
            <span>Add to Shopify</span>
          </a>

          {/* Mobile Menu Toggle Button */}
          <button
            type="button"
            className="sa-mobileMenuBtn sa-showMobile"
            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
            aria-label="Toggle Navigation Menu"
            aria-expanded={mobileMenuOpen}
          >
            {mobileMenuOpen ? (
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M18 6L6 18M6 6l12 12" />
              </svg>
            ) : (
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M4 6h16M4 12h16M4 18h16" />
              </svg>
            )}
          </button>
        </div>
      </div>

      {/* Mobile Drawer Menu */}
      {mobileMenuOpen && (
        <div className="sa-mobileDrawer sa-showMobile">
          <nav className="sa-mobileNav">
            <div className="sa-mobileNavLinks">
              <a href="/#features" onClick={closeMenu}>Features</a>
              <a href="/#integrations" onClick={closeMenu}>Integrations</a>
              <a href="/pricing" onClick={closeMenu}>Pricing</a>
              <a href="/#faq" onClick={closeMenu}>FAQ</a>
              <a href="/docs" onClick={closeMenu}>Documentation</a>
              <a href="/blog" onClick={closeMenu}>Blog</a>
            </div>
            <div className="sa-mobileNavAction">
              <a
                className="sa-primaryButton sa-mobileDrawerCta"
                href={appStoreUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={closeMenu}
              >
                <img src="/shopify-logo.svg" alt="" aria-hidden="true" className="sa-btnLogo" width="18" height="18" />
                <span>Add to Shopify — Free Trial</span>
              </a>
            </div>
          </nav>
        </div>
      )}
    </header>
  );
}
