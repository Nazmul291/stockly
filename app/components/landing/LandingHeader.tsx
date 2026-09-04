import logoMark from "../../assets/logo-mark.png";

export function LandingHeader({ appName, appStoreUrl }: { appName: string; appStoreUrl: string }) {
  return (
    <header className="sa-header">
      <div className="sa-headerInner">
        <a href="/" className="sa-brand">
          <img
            src={logoMark}
            alt={appName}
            width={28}
            height={28}
            className="sa-brandLogo"
            style={{ width: 28, height: 28, aspectRatio: "1 / 1" }}
          />
          <span>{appName}</span>
        </a>
        <nav className="sa-nav">
          <a href="/pricing">Pricing</a>
          <a href="/blog">Blogs</a>
          <a href="/privacy">Privacy</a>
          <a href="/terms">Terms</a>
          <a href="/docs">Docs</a>
        </nav>
        <a
          className="sa-headerCta"
          href={appStoreUrl}
          target="_blank"
          rel="noopener noreferrer"
        >
          Add to Shopify
        </a>
      </div>
    </header>
  );
}
