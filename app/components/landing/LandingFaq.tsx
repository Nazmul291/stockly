import { useState } from "react";
import { TRIAL_DAYS } from "../../lib/plan-limits";

export interface FaqItem {
  question: string;
  answer: string;
}

export const FAQ_ITEMS: FaqItem[] = [
  {
    question: "How does Stockly monitor Shopify inventory in real time?",
    answer:
      "Stockly listens directly to native Shopify inventory level webhooks. When an order is placed, an inventory adjustment occurs, or a restock happens, Stockly's high-speed buffer processes the update within seconds and triggers your configured alert rules immediately.",
  },
  {
    question: "Can I set custom low-stock thresholds for individual products or variants?",
    answer:
      "Yes! You can set a global default threshold (e.g. 5 units) across your entire catalog, and also define custom thresholds per product or SKU for your fastest-selling variants.",
  },
  {
    question: "How does the Back-in-Stock customer recovery widget work?",
    answer:
      "When a product sells out, Stockly displays an elegant 'Notify Me When Available' button on your storefront. Shoppers enter their email, and the second inventory returns to stock in Shopify, Stockly automatically sends them a restock notification email.",
  },
  {
    question: "How does the Reorder Planner forecast demand and suggest purchase orders?",
    answer:
      "Stockly calculates 30-day sales velocity across all tracked items. By factoring in current stock on hand and supplier lead times, it calculates exact projected stockout dates ('~X days left') and recommends the ideal reorder quantity so you never run out of inventory.",
  },
  {
    question: "Does Stockly support multi-location inventory and warehouses?",
    answer:
      "Yes, Stockly fully supports multi-location stores. You can track inventory health across all active Shopify locations, warehouses, and retail storefronts.",
  },
  {
    question: "Can I automatically hide sold-out products from my storefront?",
    answer:
      "Yes, Stockly's smart catalog automation allows you to automatically hide out-of-stock products from your online store catalog to preserve customer experience, and automatically republishes them when restocked.",
  },
  {
    question: "What channels are supported for merchant low-stock notifications?",
    answer:
      "You can receive notifications via instant email, scheduled daily/weekly executive digests, Slack channels via Slack Connect, Asana task creation, Klaviyo event streams, and outbound webhooks.",
  },
  {
    question: `How does the ${TRIAL_DAYS}-Day Free Trial work?`,
    answer:
      `All plans (Basic, Pro, and Enterprise) come with a full-featured ${TRIAL_DAYS}-day free trial. You can test all alerts, automations, and integrations risk-free. No credit card is required to install and test on development stores.`,
  },
  {
    question: "Is Stockly a good replacement for the discontinued Shopify Stocky app?",
    answer:
      "Yes! With Shopify officially discontinuing Stocky in August 2026, Stockly is the premier modern alternative. Stockly replaces Stocky's legacy purchase orders and reorder planning with an ultra-fast modern interface, real-time inventory webhooks, sales velocity forecasts, and instant Slack and email restock alerts.",
  },
  {
    question: "How does warehouse inbound receiving and Goods Receipt Note (GRN) generation work?",
    answer:
      "When an incoming purchase order arrives at your warehouse or facility, your team can receive items by location and log inspection details. Stockly automatically generates an official sequential Goods Receipt Note (GRN) voucher (e.g., GRN-1007-01) with clean, print-ready styling for physical staff signatures, accounting verification, and audit trails.",
  },
  {
    question: "How does Stockly protect my store from damaged, defective, or short-shipped items?",
    answer:
      "During inbound receiving, warehouse staff can record damaged, defective, wrong, or missing items. Stockly isolates and excludes these discrepant units from your sellable Shopify inventory to prevent accidental overselling. Staff have a 48-hour inspection protection window to adjust counts, and can resolve supplier claims with one-click replacement delivery tracking, automated stock sync, or credit/refund recording.",
  },
];

export function LandingFaq() {
  const [openIndex, setOpenIndex] = useState<number | null>(0);

  const toggleFaq = (index: number) => {
    setOpenIndex(openIndex === index ? null : index);
  };

  return (
    <section id="faq" className="sa-faq">
      <div className="sa-container">
        <div className="sa-sectionHeader">
          <span className="sa-badge sa-badgePrimary">Got Questions?</span>
          <h2 className="sa-sectionHeading">Frequently Asked Questions</h2>
          <p className="sa-sectionSub">
            Everything you need to know about Stockly's inventory alerts, back-in-stock recovery, and reorder planning.
          </p>
        </div>

        <div className="sa-faqList">
          {FAQ_ITEMS.map((item, idx) => {
            const isOpen = openIndex === idx;
            return (
              <div
                key={item.question}
                className={`sa-faqItem ${isOpen ? "sa-faqItemOpen" : ""}`}
              >
                <button
                  type="button"
                  className="sa-faqQuestion"
                  onClick={() => toggleFaq(idx)}
                  aria-expanded={isOpen}
                >
                  <span>{item.question}</span>
                  <span className="sa-faqIcon">{isOpen ? "−" : "+"}</span>
                </button>
                {isOpen && (
                  <div className="sa-faqAnswer">
                    <p>{item.answer}</p>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
