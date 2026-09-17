export function LandingIntegrations() {
  const integrations = [
    {
      name: "Shopify Flow",
      tag: "Native Trigger",
      description: "Trigger automated Shopify Flow actions the moment stock drops low, runs out, or gets restocked.",
      icon: "⚡",
      logo: "/shopify-flow.webp",
    },
    {
      name: "Slack Connect",
      tag: "1-Click OAuth",
      description: "Send instant low-stock alerts and daily/weekly digest summaries directly to your team Slack channels.",
      icon: "💬",
    },
    {
      name: "Klaviyo",
      tag: "Marketing Events",
      description: "Sync low-stock events and trigger personalized back-in-stock marketing email sequences.",
      icon: "✉️",
    },
    {
      name: "Asana",
      tag: "Task Automation",
      description: "Automatically generate reordering tasks in your warehouse or procurement projects on stockouts.",
      icon: "📋",
    },
    {
      name: "Outbound Webhooks",
      tag: "Custom ERP & API",
      description: "Stream real-time inventory change payloads to any custom webhook endpoint or ERP system.",
      icon: "🔗",
    },
    {
      name: "Transactional Email",
      tag: "White-Label Alerts",
      description: "Instant alerts and scheduled executive digests delivered straight to your inbox with custom branding.",
      icon: "📬",
    },
  ];

  return (
    <section id="integrations" className="sa-integrations">
      <div className="sa-container">
        <div className="sa-sectionHeader">
          <span className="sa-badge sa-badgePrimary">Seamless Ecosystem</span>
          <h2 className="sa-sectionHeading">Integrates With Your Existing Tech Stack</h2>
          <p className="sa-sectionSub">
            Connect Stockly with the communication, marketing, and workflow tools your e-commerce team already uses daily.
          </p>
        </div>

        <div className="sa-integrationsGrid">
          {integrations.map((item) => (
            <div key={item.name} className="sa-integrationCard">
              <div className="sa-integrationTop">
                <span className="sa-integrationIcon">
                  {item.logo ? (
                    <img
                      src={item.logo}
                      alt={item.name}
                      width={28}
                      height={28}
                      loading="lazy"
                      decoding="async"
                      style={{ width: 28, height: 28, objectFit: "contain" }}
                    />
                  ) : (
                    item.icon
                  )}
                </span>
                <span className="sa-integrationTag">{item.tag}</span>
              </div>
              <h3 className="sa-integrationName">{item.name}</h3>
              <p className="sa-integrationDesc">{item.description}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
