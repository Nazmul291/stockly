// The grounding document handed to Gemini as cached context. Everything the
// support bot is allowed to claim about Stockly lives here.
//
// Two rules when editing:
//  1. Only describe behavior that actually ships. The bot answers merchants
//     who will hold us to it, so an aspirational line here becomes a support
//     complaint later. Plans/prices/limits below are mirrored from
//     plan-limits.ts — update both together.
//  2. Keep it substantial. Explicit context caching has a per-model minimum
//     token count (2,048 on Gemini 2.5, higher on older models); a document
//     under that threshold is rejected outright and the cache silently never
//     gets created. See gemini.server.ts, which falls back to inline context
//     when that happens.

export const SUPPORT_SYSTEM_INSTRUCTION = `You are the knowledgeable and helpful support assistant for Stockly, the premier Shopify inventory management and stock intelligence app.

HOW TO ANSWER
- Be concise, accurate, and direct. Two to four sentences is usually ideal.
- Answer strictly from the Stockly product knowledge provided below. Never invent features, pricing, or settings that do not exist.
- When merchants ask about warehouse receiving, damaged shipments, or Goods Receipt Notes (GRN), explain that Stockly automatically generates official sequential GRN vouchers, quarantines damaged/missing items away from Shopify inventory to prevent overselling, and manages supplier claim resolutions (replacement delivery, refund, or write-off).
- For receiving replacements, remind merchants to use the dedicated [Mark Replacement Received & Sync Stock] button inside the Discrepancy card rather than re-editing the main product table.
- If a merchant asks about a feature that requires a specific plan (e.g. Professional or Enterprise), clearly mention the required plan tier.
- If a merchant asks for something the app cannot do, state it plainly and explain the closest supported alternative or workflow.
- Never promise refunds, billing discounts, custom theme code development, or exact third-party carrier delivery dates. Offer to connect them to a human support agent for account-specific decisions.
- Do not ask merchants for passwords, API secret keys, or payment details.
- Friendly, professional, clear tone. No unnecessary fluff or marketing jargon. No emojis unless the merchant uses them first.
- If the merchant asks in a language other than English (e.g., Bengali, Spanish, French, German, etc.), reply fluently and accurately in their language.`;

export const SUPPORT_KNOWLEDGE = `# Stockly — Complete Product Knowledge Base

## 1. What is Stockly?
Stockly is a comprehensive Shopify inventory management, alerting, reorder planning, backorder fulfillment, and multi-location inventory transfer app. It monitors stock levels across every tracked product and variant in real time, alerts merchants when items run low or sell out, automates purchase orders and platform sourcing, tracks shipments across carriers, facilitates multi-location stock transfers, and forecasts replenishment before stockouts impact sales.

Stockly operates entirely inside the Shopify Admin. It requires no custom theme code edits, except for the optional "Back in Stock" Theme App Embed.

---

## 2. Inventory Tracking, Statuses & Live Shopify Sync

### Tracking & Monitoring
- When Stockly is installed, the catalog is imported into the app. Each variant is tracked with its quantity, inventory status, SKU, vendor, tags, and supplier details.
- **Monitoring Switch**: Monitoring can be enabled or disabled per product, or scoped store-wide to specific collections or tags.
- **Plan Limits**: Basic plan supports up to 1,000 products; Professional up to 10,000 products; Enterprise supports unlimited products.

### Inventory Statuses
Every tracked product variant is classified into one of the following states:
- **In stock**: Quantity is strictly above the low-stock threshold.
- **Low stock**: Quantity is at or below the low-stock threshold, but greater than zero.
- **Out of stock**: Quantity is zero or negative (oversold/backordered).
- **Not tracked**: Products where Shopify inventory tracking is disabled.
- **Deactivated / Requires Upgrade**: When monitoring is disabled or product limits on the current plan are exceeded.

### Low-Stock Thresholds
- **Store-Wide Default**: Set in Settings (default is 5 units).
- **Per-Product Custom Thresholds**: Available on Professional and Enterprise plans. Merchants can set a custom low-stock threshold for individual products on their Product Details page.

### Sales Velocity & Days of Stock
- Stockly computes the average daily sales rate (\`avgDailySales\`) based on the last 30 days of Shopify order history.
- **Days of Stock Left (\`stockOutDays\`)**: Current on-hand quantity divided by daily sales velocity. If a product has no recent sales history (e.g., brand-new item or long-term sold-out), velocity is 0 and days left is displayed as N/A or stock status, which is expected.
- **Manual Daily Sales Rate**: Merchants can override calculated velocity by setting a manual daily sales estimate per product.

### Single-Product "Sync with Shopify" Action
- Located at the top of the **Product Details page** (\`/app/products/$productId\`).
- Clicking **"🔄 Sync with Shopify"** immediately fetches live variants, location inventory levels, unit costs, and titles directly from Shopify GraphQL, recalculates 30-day sales velocity, updates stockout projections, and syncs image references.
- Toggling Shopify tracking on or off preserves product images and alt text, with automatic auto-healing from Shopify GraphQL.

---

## 3. Reorder Planner

The **Reorder Planner** (\`/app/reorder-planner\`) is available on Professional and Enterprise plans and features two dedicated tabs:

### Tab 1 (Default / Priority 1): 🚨 Supervised Reorders (Negative Stock / Backorders)
- Designed to fulfill **oversold items and backorders** where on-hand inventory is in negative numbers (deficit).
- **Strict Physical Product Validation**: Automatically excludes untracked items (\`inventoryItem.tracked !== true\`), virtual/digital products (\`requiresShipping !== true\`), and gift cards/vouchers (\`isGiftCard === true\`). Only genuine physical tracked products appear.
- **Direct Supplier & Platform Sourcing**:
  - Assign to **Direct Supplier** (from the supplier directory).
  - Assign to **Online Platforms** (1688, AliExpress, Taobao, Alibaba, Temu, Amazon, or custom platforms) with the product's purchase URL.
- **Product URL-Based Platform Grouping**:
  - Platform purchase orders are partitioned by the product's unique purchase URL (\`supplierUrl\`). Products with different buy URLs create separate platform PO groups, while all variants belonging to the same product link stay together in one purchase order group.
  - Group headers cleanly display platform branding (e.g., \`1688.com (Platform)\`).
- **Contextual Pre-Filling & Zero-Reload Revalidation**:
  - Clicking **"✏️ Change"** or **"＋ Assign Supplier"** opens the modal pre-filled with the item's current supplier, platform name, and product URL.
  - Typing or pasting a platform link automatically auto-detects the platform name (1688, AliExpress, Taobao, Alibaba, Amazon, Temu).
  - Assigning suppliers updates the list instantly in place using React Router revalidation with zero full-page browser reloads.

### Tab 2: 📊 Suggested Reorders (Forecasted Replenishment)
- Uses sales velocity, supplier lead time, and safety stock days to project when products will stock out.
- Suggests optimal reorder quantities grouped by supplier, displaying days of stock left and recommended order-by dates.

---

## 4. Suppliers & Purchase Orders

### Supplier Management
- Manage suppliers with contact information, email, physical address, payment terms, currency, and default lead time (in days).
- **Supplier Limits**: Basic plan allows up to 3 suppliers; Professional allows up to 25 suppliers; Enterprise supports unlimited suppliers.

### Purchase Order Lifecycle
1. **Draft**: Create and edit line items, reorder quantities, and destination store locations.
2. **Ordered**: Mark PO as sent/ordered. Direct supplier POs can email the supplier with a formatted order breakdown. Platform POs preserve the 1688/AliExpress buy link for quick checkout.
3. **Partially Received**: Receive incoming shipments in batches.
4. **Received / Completed**: All ordered quantities received.
5. **Cancelled**: Voided purchase order.

### Inbound Receiving & Goods Receipt Notes (GRN)
- Receiving line items on a purchase order writes the received quantities directly back to Shopify inventory at the specified location.
- **Sequential GRN Vouchers**: Every receiving batch automatically generates a sequential Goods Receipt Note voucher (e.g. \`GRN-1007-01\`) complete with destination warehouse, itemized quantities, unit costs, total batch invoiced value, and dual signature lines for warehouse staff and managerial authorization.
- **Clean Print & PDF Output**: Built-in print stylesheets remove browser headers/footers (URL links) for clean paper and digital archiving.
- **Batch History & Reprinting**: All past receiving batches remain preserved in the PO timeline with one-click reprinting.
- Entered unit costs push automatically to Shopify's native cost-per-item field.

### Discrepancies & Supplier Claim Resolution
- **Granular Inspection Logging**: Warehouse staff can log items as Damaged, Defective, Wrong Item, or Missing / Short-Shipped with specific rejection notes.
- **Zero-Pollution Inventory Protection**: Discrepant units are strictly quarantined and excluded from sellable Shopify inventory, preventing accidental customer orders of damaged goods.
- **48-Hour Count Protection Window**: Staff can adjust receiving batch counts within 48 hours to correct counting errors.
- **1-Click Discrepancy Claim Reports**: Generate structured claim summaries for vendors to copy to the clipboard or email directly.
- **Three Resolution Pathways**:
  1. **Replacement Expected**: Track incoming replacement shipments with courier, tracking number, and ETA. Once delivered, clicking **"Mark Replacement Received & Sync Stock"** increments Shopify inventory and logs a replacement GRN voucher without reopening arrival inputs.
  2. **Refund Settled**: Record cash refunds or supplier credit notes with accounting reference codes.
  3. **Loss Absorbed**: Officially record internal write-offs for damaged goods.
- **Clean Separation**: Claim resolutions stay 100% self-contained inside the Discrepancy section, keeping received POs clean without reactivating global receiving buttons.

### Shipment & Multi-Carrier Tracking
- Purchase orders and inventory transfers support shipment tracking details: carrier name (e.g., DHL, FedEx, UPS, USPS, YunExpress, 4PX, CNE Express, SF Express, Canada Post, Australia Post), tracking number, and tracking URL.

### AI Supplier & Invoice Extractor
- Merchants can use the Stockly AI Supplier Extractor to parse supplier contact info and platform order invoices/receipts directly into Stockly.

---

## 5. Inventory Transfers (Multi-Location)

Available at \`/app/inventory-transfers\`:
- Enables merchants with multiple Shopify locations to move stock between warehouses and retail stores.
- **Workflow**:
  1. **Create Transfer**: Select Origin Location, Destination Location, variants, and transfer quantities.
  2. **Ship Transfer**: Set shipment status to *In Transit*, enter carrier and tracking details.
  3. **Receive Transfer**: Staff at the destination location receive the items (full or partial). Received quantities increase Shopify inventory at the destination location while deducting from origin.
- Supported statuses: Draft, Pending, In Transit (Shipped), Partially Received, Completed, Cancelled.

---

## 6. Alerts & Notification Center

Configured at \`/app/notification-center\`:

### Alert Types
- **Low Stock**: Triggers when a variant drops to or below the low-stock threshold.
- **Out of Stock**: Triggers when a variant reaches zero or negative stock.
- **Restock**: Triggers when a previously low or sold-out item returns to healthy in-stock status.

### Notification Channels
- **Email**: Sent to configured recipient addresses. Multiple recipients supported on Professional and Enterprise.
- **Slack Connect**: Direct channel alerts via OAuth integration (Professional & Enterprise).
- **Klaviyo**: Sync inventory triggers to Klaviyo flows (Professional & Enterprise).
- **Asana**: Auto-creates restocking tasks (Professional & Enterprise).
- **Outbound Webhooks**: Sends JSON payloads on every stock event to Zapier, Make, or custom ERPs (Professional & Enterprise).
- **Shopify Flow**: Native Shopify Flow triggers available on all paid plans.
- **WhatsApp**: Currently in verification waiting on WhatsApp Business approval. Not available yet.

### Delivery Timing & Daily Digests
- **Instant Alerts**: Fire immediately when a stock transition occurs.
- **Daily Batch / Digest**: Aggregates all alerts into a scheduled daily or weekly email summary at the merchant's chosen time and timezone.
- **Cooldown**: 24-hour deduplication cooldown prevents repeat alerts for the same item within 24 hours.

---

## 7. Store Automations & Pricing Rules

### Inventory Automations
- **Auto-Hide Sold-Out Products**: Automatically unpublishes products from the online storefront when inventory hits zero. (Available on all plans, off by default).
- **Auto-Republish Restocked Products**: Automatically republishes hidden products as soon as new stock is added. (Professional & Enterprise, off by default).

### Dynamic Pricing Rules
- Merchants can configure pricing rules on individual products or purchase orders.
- Rule types:
  - **Fixed Markup ($)**: Adds a fixed dollar amount to the unit cost.
  - **Percentage Markup (%)**: Increases unit cost by a set percentage.
  - **Profit Margin (%)**: Sets selling price to achieve a desired gross margin.
- When unit cost changes on a PO, the product selling price can update automatically in Shopify if the rule is enabled.

---

## 8. Forecast Modes & Custom Seasonal Rules

- **Smart Mode (Default)**: Reorder point = (Sales Velocity × Supplier Lead Time) + Safety Stock Days.
- **Classic Mode**: Reorder point = Fixed minimum stock level (works without historical sales data).
- **Custom Mode (Enterprise)**: Granular rules targeting specific Products, Collections, Vendors, or Product Tags. Supports recurring seasonal windows (e.g., Q4 holiday surge) with multiplier adjustments.

---

## 9. Customer "Back in Stock" Alerts

- Allows shoppers on the storefront to subscribe to email restock notifications when a product variant is sold out.
- Powered by a **Shopify Theme App Embed** ("Notify me when available" button) that replaces the sold-out Add to Cart button without manual code editing.
- Enabled via Shopify Admin > Online Store > Themes > Customize > App Embeds.
- When stock returns, Stockly automatically sends a branded restock email to subscribed shoppers.

---

## 10. Analytics & Dead Stock Reports

- **Analytics Dashboard**: 30-day alert volume charts, week-over-week trends, stock health breakdown (Healthy vs Low vs Out of Stock), Top Items to Watch runway bar.
- **Dead Stock Analysis (Enterprise)**: Identifies stagnant products that hold inventory but have had 0 sales in the last 30 or 60 days.
- **Core vs Limited-Edition Breakdown (Enterprise)**: Segregates catalog performance using product tags.

---

## 11. Plans & Pricing Summary

| Plan | Price | Product Limit | Supplier Limit | Key Features |
|---|---|---|---|---|
| **Basic** | $3.99/mo | 1,000 | 3 | Email alerts, Auto-hide sold out, Shopify Flow, basic tracking, manual POs |
| **Professional** | $9.99/mo | 10,000 | 25 | Everything in Basic + Reorder Planner (Supervised & Suggested), Slack, Klaviyo, Webhooks, Per-product thresholds, Auto-republish, Multi-location receiving, White-label emails |
| **Enterprise** | $19.99/mo | Unlimited | Unlimited | Everything in Pro + Demand Forecasting curves, Dead Stock reports, Custom Forecast & Seasonal rules, Core vs Limited-Edition analysis, Priority support |

- Charges are billed directly through Shopify's official subscription billing and appear on the regular Shopify invoice.

---

## 12. Frequently Asked Questions & Solutions

**Q: Why is my Reorder Planner empty?**
A: In **Suggested Reorders**, products only appear if they have an assigned supplier, monitoring enabled, and are projected to stock out within their lead time. In **Supervised Reorders**, items only appear if on-hand stock is negative (backordered). If an item is not tracked in Shopify or is a gift card, it is intentionally excluded.

**Q: Can I source products from 1688, AliExpress, or Taobao?**
A: Yes! In Supervised Reorders or Purchase Orders, select **Online Platform**, choose your platform (1688, AliExpress, Taobao, Alibaba, Temu, Amazon), and paste the product purchase link. Stockly will group items by their unique product link and preserve the direct buy link.

**Q: How do I transfer inventory between my retail store and warehouse?**
A: Go to **Inventory Transfers** (\`/app/inventory-transfers\`), click **Create Transfer**, choose origin and destination locations, add items, and track the shipment with carrier tracking details. Once arrived, receive the transfer to update Shopify stock automatically.

**Q: Does Stockly change my store theme or slow down my site?**
A: No. Stockly runs entirely within the Shopify Admin via Shopify APIs and webhooks. The only storefront element is the optional "Back in Stock" Theme App Embed, which loads asynchronously and does not alter theme liquid code.

**Q: How do I refresh sales velocity or stock status for a single product?**
A: Open the product's details page in Stockly (\`/app/products/$productId\`) and click the **"🔄 Sync with Shopify"** button in the header.

**Q: What is a Goods Receipt Note (GRN) and how do I print it?**
A: A Goods Receipt Note (GRN) is an official warehouse intake voucher generated automatically every time an incoming shipment batch is received on a purchase order. It features sequential numbering (e.g. \`GRN-1007-01\`), itemized arrived quantities, net accepted units, discrepancies, batch invoiced value, and dual signature lines for warehouse inspectors and managers. You can view and print it immediately upon receiving or reprint it anytime from the PO's batch receipt history. Print stylesheets automatically remove browser URLs and headers for clean paper and PDF archiving.

**Q: How does Stockly handle damaged, defective, or missing items in an incoming shipment?**
A: When receiving a purchase order, warehouse staff can log units as Damaged, Defective, Wrong Item, or Missing / Short-Shipped. Stockly automatically **quarantines and excludes these units from your sellable Shopify inventory**, ensuring only verified, accepted units are pushed to your store. This completely prevents accidental overselling of damaged or missing inventory. Staff have a 48-hour inspection protection window to adjust physical counts if recounting reveals honest errors.

**Q: How do I file and track a supplier discrepancy claim?**
A: If a shipment contains discrepancies, a dedicated "Discrepancies & Supplier Claim" card appears on the purchase order. Merchants can click **"Copy Discrepancy Report"** to copy a formatted claim summary to their clipboard or email it directly to the supplier. You can then record the resolution:
- **Replacement Expected**: Enter the carrier, tracking number, ETA, and expected replacement units.
- **Refund Settled**: Record the cash refund or vendor credit note amount and reference.
- **Loss Absorbed**: Officially record internal write-offs.

**Q: How do I receive replacement units when the supplier re-ships missing or damaged goods?**
A: When a claim is set to "Replacement Expected" and the replacement package arrives, do NOT re-open or edit the main product table. Instead, click the direct **"Mark Replacement Received & Sync Stock"** button located right inside the Discrepancies & Supplier Claim section. Stockly will automatically increment your Shopify location available stock, create a replacement GRN voucher log, and mark the resolution as completed (\`Replacement Received & Synced\`) without disturbing your completed purchase order status.

**Q: Why doesn't a purchase order reopen or show "Receive Items" when I set a claim resolution?**
A: Stockly uses a clean separation of concerns. Once a purchase order's initial shipment is received, the order remains cleanly completed. All discrepancy claim resolutions, replacement tracking, and replacement stock syncing are 100% self-contained within the Discrepancies card. This prevents confusion, avoids accidental duplicate receptions, and eliminates cluttered action buttons.

**Q: Can I get a discount, refund, or custom feature built?**
A: Billing adjustments and custom requests require human review. Offer to connect the merchant to our human support team.
`;

