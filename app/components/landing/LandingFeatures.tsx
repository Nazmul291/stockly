import { useState } from "react";

interface FeatureItem {
  id: string;
  badge: string;
  title: string;
  description: string;
  bullets: string[];
  image: string;
  alt: string;
  reverse: boolean;
  youtubeVideoId?: string;
  videoTitle?: string;
}

function FeatureMedia({ feat }: { feat: FeatureItem }) {
  const [activeTab, setActiveTab] = useState<"video" | "screenshot">("screenshot");

  if (!feat.youtubeVideoId) {
    return (
      <div className="sa-showcaseFrame">
        <img
          src={feat.image}
          srcSet={`${feat.image.replace(".webp", "-480w.webp")} 480w, ${feat.image.replace(".webp", "-800w.webp")} 800w, ${feat.image} 1600w`}
          sizes="(max-width: 768px) calc(100vw - 32px), (max-width: 1200px) 50vw, 800px"
          alt={feat.alt}
          width={1600}
          height={900}
          className="sa-showcaseImage"
          loading="lazy"
          decoding="async"
        />
      </div>
    );
  }

  return (
    <div className="sa-showcaseFrame sa-videoShowcaseFrame">
      <div className="sa-showcaseHeader">
        <div className="sa-mockupDots">
          <span className="sa-dot sa-dotRed" />
          <span className="sa-dot sa-dotYellow" />
          <span className="sa-dot sa-dotGreen" />
        </div>
        <div className="sa-showcaseTabs">
          <button
            type="button"
            className={`sa-showcaseTabBtn ${activeTab === "video" ? "sa-showcaseTabBtnActive" : ""}`}
            onClick={() => setActiveTab("video")}
            aria-label="Video Walkthrough"
          >
            <span className="sa-tabIcon">▶</span>
            <span>Video Walkthrough</span>
          </button>
          <button
            type="button"
            className={`sa-showcaseTabBtn ${activeTab === "screenshot" ? "sa-showcaseTabBtnActive" : ""}`}
            onClick={() => setActiveTab("screenshot")}
            aria-label="Screenshot View"
          >
            <span className="sa-tabIcon">📸</span>
            <span>Screenshot View</span>
          </button>
        </div>
        <div className="sa-showcasePill">
          <span className="sa-pulseDot" />
          <span>1-Click PO</span>
        </div>
      </div>

      {activeTab === "video" ? (
        <div className="sa-videoWrapper">
          <iframe
            src={`https://www.youtube-nocookie.com/embed/${feat.youtubeVideoId}?rel=0`}
            title={feat.videoTitle || feat.title}
            className="sa-showcaseIframe"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
            allowFullScreen
            loading="lazy"
          />
        </div>
      ) : (
        <img
          src={feat.image}
          srcSet={`${feat.image.replace(".webp", "-480w.webp")} 480w, ${feat.image.replace(".webp", "-800w.webp")} 800w, ${feat.image} 1600w`}
          sizes="(max-width: 768px) calc(100vw - 32px), (max-width: 1200px) 50vw, 800px"
          alt={feat.alt}
          width={1600}
          height={900}
          className="sa-showcaseImage"
          loading="lazy"
          decoding="async"
        />
      )}
    </div>
  );
}

export function LandingFeatures() {
  const deepFeatures: FeatureItem[] = [
    {
      id: "feature-alerts",
      badge: "Real-Time Protection",
      title: "Know Before You Run Out.",
      description:
        "Never get caught off guard by sudden spikes in sales. Stockly watches your inventory levels around the clock and dispatches instant notifications via Email and Slack the exact second any SKU reaches your threshold.",
      bullets: [
        "Per-product and per-variant custom low-stock thresholds",
        "Multi-channel instant alerts via Email and Slack Connect",
        "Scheduled daily or weekly executive summary digests",
        "Native Shopify Flow triggers for custom automated workflows",
      ],
      image: "/marketing/02-realtime-low-stock-products-at-risk-alerts.webp",
      alt: "Real-time low stock and out of stock products at risk tracker",
      reverse: false,
    },
    {
      id: "feature-forecasting",
      badge: "AI Demand Intelligence",
      title: "Forecast smarter, stock better.",
      description:
        "Transform raw sales numbers into predictive intelligence. Stockly's AI analyzes 30-day sales curves to detect intermittent buying bursts, calculate forward-looking momentum multipliers, and project exact stockout dates.",
      bullets: [
        "AI intermittent burst detection with dynamic lead-time safety buffers",
        "Interactive smooth Bézier demand curves vs forecasted depletion trajectories",
        "Seasonal-protected dead-stock analytics (zero false off-season alarms)",
        "Core vs Limited-Edition collection segmentation & custom forecast rules",
      ],
      image: "/marketing/04-demand-forecasting-sales-velocity-stockout-curve.webp",
      alt: "AI demand forecasting and sales velocity stockout curve",
      reverse: true,
    },
    {
      id: "feature-reorder",
      badge: "Supply Chain & POs",
      title: "Smart reorder plan, one-click purchase order.",
      description:
        "Eliminate guesswork from supplier ordering. Stockly combines sales velocity with vendor lead times to calculate exact restock quantities, while the 1-click reorder planner lets you generate complete supplier purchase orders in seconds to fix oversold and low-stock products.",
      bullets: [
        "1-Click PO generation to instantly restock oversold & low-stock products",
        "AI invoice & order receipt extractor (1688, Taobao, AliExpress, Amazon)",
        "Auto-calculated reorder points factoring in factory lead times & buffers",
        "Multi-currency purchase orders (USD, EUR, GBP, CNY, and more)",
        "Multi-location stock transfers with carrier tracking numbers",
      ],
      image: "/marketing/05-shopify-reorder-planner-automated-purchase-order.webp",
      alt: "Shopify reorder planner and automated purchase order PO",
      reverse: false,
      youtubeVideoId: "Ml7TprfmLQc",
      videoTitle: "Fix Oversold Shopify Products in 1-Click! Reorder Planner Walkthrough",
    },
    {
      id: "feature-receiving",
      badge: "Warehouse & Quality Control",
      title: "Precision Inbound Receiving & Claim Resolution.",
      description:
        "Stop receiving blind shipments. Generate formal sequential Goods Receipt Notes (GRN), inspect arrived stock, quarantine damaged or missing units from sellable inventory, and resolve supplier claims with one-click replacement stock sync.",
      bullets: [
        "Sequential Goods Receipt Note (GRN) vouchers with auto-print & physical sign-offs",
        "Discrepancy isolation (damaged, defective, wrong item, short-shipped) excluded from Shopify stock",
        "48-hour inspection protection window for precise count and quantity adjustments",
        "One-click supplier claim resolution: Replacement stock sync, refund memo, or write-off",
      ],
      image: "/marketing/08-stockly-multi-location-inventory-warehouse-banner.webp",
      alt: "Warehouse Goods Receipt Note GRN and Supplier Discrepancy Claims",
      reverse: true,
    },
    {
      id: "feature-automation",
      badge: "End-to-End Automation",
      title: "From insight to action, all in one flow.",
      description:
        "Turn out-of-stock product pages into high-converting revenue drivers. Capture shopper emails with no-code storefront 'Notify Me' forms and keep your online store catalog pristine automatically.",
      bullets: [
        "No-code customizable storefront 'Notify Me When Available' widget",
        "Automatic customer email notification the moment inventory restocks",
        "Auto-hide sold-out products to protect store conversion rates",
        "Auto-republish previously hidden items when restocked in Shopify",
      ],
      image: "/marketing/07-all-in-one-inventory-automation-workflow.webp",
      alt: "All-in-one inventory flow: Detect, Recommend & Reorder",
      reverse: false,
    },
  ];

  return (
    <section id="features" className="sa-features">
      <div className="sa-container">
        <div className="sa-sectionHeader">
          <span className="sa-badge sa-badgePrimary">Comprehensive Feature Suite</span>
          <h2 className="sa-sectionHeading">Everything You Need to Master Your Inventory</h2>
          <p className="sa-sectionSub">
            Powerful real-time monitoring, AI demand forecasting, and automated purchase orders engineered for high-growth Shopify stores.
          </p>
        </div>

        <div className="sa-featureShowcases">
          {deepFeatures.map((feat) => (
            <div
              key={feat.id}
              className={`sa-showcaseRow ${feat.reverse ? "sa-showcaseRowReverse" : ""}`}
            >
              <div className="sa-showcaseText">
                <div className="sa-showcaseBadgeRow">
                  <span className="sa-showcaseBadge">{feat.badge}</span>
                  {feat.youtubeVideoId && (
                    <span className="sa-showcaseVideoBadge">
                      <span className="sa-playIconSmall">▶</span> Watch Video Demo
                    </span>
                  )}
                </div>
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
                <FeatureMedia feat={feat} />
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
