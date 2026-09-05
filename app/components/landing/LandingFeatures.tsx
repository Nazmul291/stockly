export function LandingFeatures() {
  const deepFeatures = [
    {
      id: "feature-alerts",
      badge: "Real-Time Protection",
      title: "Real-Time Low Stock & Out-of-Stock Alerts",
      description:
        "Never get caught off guard by sudden spikes in sales. Stockly watches your inventory levels around the clock and dispatches instant notifications via Email and Slack the exact second any SKU reaches your threshold.",
      bullets: [
        "Per-product and per-variant custom low-stock thresholds",
        "Multi-channel instant alerts via Email and Slack Connect",
        "Scheduled daily or weekly executive summary digests",
        "Native Shopify Flow triggers for custom automated workflows",
      ],
      image: "/marketing/02-realtime-low-stock-products-at-risk-alerts.png",
      alt: "Real-time low stock and out of stock products at risk tracker",
      reverse: false,
    },
    {
      id: "feature-forecasting",
      badge: "Intelligent Forecasting",
      title: "Sales Velocity & Predictive Stockout Curve",
      description:
        "Transform raw sales numbers into actionable future predictions. Stockly analyzes your 30-day velocity to calculate exactly how many days of stock remain, pinning the precise date you will run out.",
      bullets: [
        "Dynamic '~3 days of stock left' indicators on at-risk products",
        "Interactive sales trend curve vs forecasted demand trajectory",
        "Dead-stock and slow-moving SKU analytics to optimize cash flow",
        "Core vs Limited-Edition collection segmentation",
      ],
      image: "/marketing/04-demand-forecasting-sales-velocity-stockout-curve.png",
      alt: "AI demand forecasting and sales velocity stockout curve",
      reverse: true,
    },
    {
      id: "feature-reorder",
      badge: "Supply Chain & POs",
      title: "Smart Reorder Planner & 1-Click Purchase Orders",
      description:
        "Eliminate guesswork from supplier ordering. Stockly combines sales velocity with vendor lead times to calculate exact restock quantities and creates professional purchase orders with a single click.",
      bullets: [
        "Supplier directory with lead times and minimum order quantities",
        "Auto-calculated reorder points factoring in factory delivery timelines",
        "Multi-currency purchase orders (USD, EUR, GBP, CNY, and more)",
        "Direct embedded deep links to Shopify admin and supplier portals",
      ],
      image: "/marketing/05-shopify-reorder-planner-automated-purchase-order.png",
      alt: "Shopify reorder planner and automated purchase order PO",
      reverse: false,
    },
    {
      id: "feature-automation",
      badge: "End-to-End Automation",
      title: "Automated Back-in-Stock Recovery & Catalog Cleanliness",
      description:
        "Turn out-of-stock product pages into high-converting revenue drivers. Capture shopper emails with no-code storefront 'Notify Me' forms and keep your online store catalog pristine automatically.",
      bullets: [
        "No-code customizable storefront 'Notify Me When Available' widget",
        "Automatic customer email notification the moment inventory restocks",
        "Auto-hide sold-out products to protect store conversion rates",
        "Auto-republish previously hidden items when restocked in Shopify",
      ],
      image: "/marketing/07-all-in-one-inventory-automation-workflow.png",
      alt: "All-in-one inventory flow: Detect, Recommend & Reorder",
      reverse: true,
    },
  ];

  return (
    <section id="features" className="sa-features">
      <div className="sa-container">
        <div className="sa-sectionHeader">
          <span className="sa-badge sa-badgePrimary">Comprehensive Feature Suite</span>
          <h2 className="sa-sectionHeading">Everything You Need to Master Your Inventory</h2>
          <p className="sa-sectionSub">
            Powerful real-time monitoring, intelligent restock prediction, and automated purchase orders engineered for high-growth Shopify stores.
          </p>
        </div>

        <div className="sa-featureShowcases">
          {deepFeatures.map((feat) => (
            <div
              key={feat.id}
              className={`sa-showcaseRow ${feat.reverse ? "sa-showcaseRowReverse" : ""}`}
            >
              <div className="sa-showcaseText">
                <span className="sa-showcaseBadge">{feat.badge}</span>
                <h3 className="sa-showcaseTitle">{feat.title}</h3>
                <p className="sa-showcaseDescription">{feat.description}</p>
                <ul className="sa-showcaseBullets">
                  {feat.bullets.map((b) => (
                    <li key={b}>
                      <span className="sa-bulletCheck">✓</span>
                      <span>{b}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="sa-showcaseMedia">
                <div className="sa-showcaseFrame">
                  <img
                    src={feat.image}
                    alt={feat.alt}
                    width={1600}
                    height={900}
                    loading="lazy"
                    decoding="async"
                    className="sa-showcaseImage"
                  />
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
