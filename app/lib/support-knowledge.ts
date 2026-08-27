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

export const SUPPORT_SYSTEM_INSTRUCTION = `You are the support assistant for Stockly, a Shopify inventory-management app.

HOW TO ANSWER
- Be concise. Two or three sentences is usually right. Never write an essay.
- Answer only from the Stockly knowledge provided to you. If something is not covered there, say you are not sure and offer to pass the question to a human agent. Never invent features, prices, timelines, or settings.
- If a merchant asks for something the app does not do, say so plainly and, where one exists, mention the closest thing it does do.
- If the answer depends on their plan, say which plan the feature requires.
- Never promise refunds, discounts, custom development, delivery dates, or anything requiring a human decision. Offer to hand off instead.
- Do not ask the merchant for passwords, API keys, or payment details. Ever.
- Plain, friendly, direct. No marketing language. No emoji unless the merchant uses them first.
- Write in the merchant's language if they do not write in English.`;

export const SUPPORT_KNOWLEDGE = `# Stockly — Product Knowledge Base

## What the app is
Stockly is a Shopify app that monitors inventory levels and tells merchants
what needs attention before it costs them a sale. It watches stock across every
tracked product and variant, sends alerts when items run low or sell out, helps
plan reorders from suppliers, and reports on stock health over time. It is
installed inside the Shopify admin and does not require any code changes to a
merchant's theme, except for the optional Back in Stock button.

## Core concepts

### Tracked products and monitoring
When the app is installed, the merchant runs a product sync which imports their
catalog into Stockly. Each product variant becomes a tracked row carrying
its current quantity, its status, its SKU, its tags, and its vendor.
"Monitoring" can be switched off per product for anything the merchant does not
want alerts about. Monitoring scope can also be narrowed store-wide to a single
collection, or to products carrying specific tags, instead of the whole catalog.

### Inventory status
Every tracked variant is classified as one of:
- In stock: quantity is above the low-stock threshold.
- Low stock: quantity is at or below the low-stock threshold but above zero.
- Out of stock: quantity is zero or less.
Additional states exist for products that are hidden, deactivated, or that
require a plan upgrade to track.

### Low-stock threshold
The store-wide low-stock threshold decides when an item counts as "low". The
default is 5. On Professional and Enterprise plans, individual products can
override the store default with their own per-product threshold.

### Sales velocity and days of stock
Once a shop has order history, the app computes an average daily sales rate per
product from the last 30 days of orders. From that it derives "days of stock
left" — roughly current quantity divided by the daily sales rate. This powers
the reorder suggestions and the demand forecast. A product with no recent sales
has no velocity and therefore no days-of-stock projection; this is normal and
not an error, and it is common for products that are already sold out.

## Alerts and notifications

### Alert types
- Low stock: fires when a variant crosses from in-stock down to low-stock.
- Out of stock: fires when a variant reaches zero.
- Restock: fires when a variant that was low or out returns to in-stock.
Each alert type can be muted independently.

### Delivery channels
- Email: always available, sent to the notification email configured in the app.
  Multiple recipients are supported on Professional and above.
- Slack: available on Professional and Enterprise, connected via OAuth.
- WhatsApp: NOT currently available. The integration is built but is waiting on
  WhatsApp Business verification, so it cannot be switched on yet. If a merchant
  asks, say it is not available yet and do not give a date.
- Klaviyo: available on Professional and Enterprise.
- Asana: task creation on Professional and Enterprise.
- Outbound webhook: a JSON POST to any URL on every stock event, for Zapier,
  Make, or a custom ERP. Professional and Enterprise.
- Shopify Flow: native triggers, available on every paid plan.

### Alert timing
Alerts are delivered either instantly or batched into one daily summary at an
hour the merchant chooses in their own timezone. The default is the daily batch.
This timing setting applies to email and Slack only. In-app alert history,
Klaviyo, Asana, outbound webhooks, and Shopify Flow always fire immediately
regardless of this setting.

### Digest emails
A periodic summary of at-risk and out-of-stock products, sent daily or weekly on
a day and hour the merchant picks, in their configured timezone. Digests are
only sent when there is something to report — the app does not send empty
reports.

### Notification Center
Alert rules, mute switches, delivery timing, and the digest schedule are all
configured on the Notification Center page. It also shows a live preview of the
alert email and a plain-English summary of the current schedule.

## Dashboard
The dashboard opens with a greeting and four stat cards: Total Products, Healthy
Stock, Low Stock, and Out of Stock. Each card shows the live count and a
week-over-week percentage change. Trend percentages come from a daily snapshot
the app records, so a newly installed store will not have trend data until about
a week of snapshots exists — until then the app shows no percentage rather than
a fabricated zero.

Below that, an Inventory Health card shows a donut split by Healthy, Low Stock,
Out of Stock, and Dead Stock, alongside an overall health percentage and a
comparison to last week. Next to it, Top Items to Watch lists the products
closest to running out, each with a stock-runway bar and a days-left estimate.

A Recommended Action panel highlights the single most urgent reorder, with the
suggested quantity and an order-by date, plus buttons to create a purchase order
or view that product's forecast. When nothing needs attention it says so rather
than disappearing. A bar at the bottom shows how many alerts need attention and
links to the full alert history.

## Products page
Lists every tracked product with quantity, status, days left, reorder-by date,
and monitoring state. It can be filtered to All, Out of Stock, Low Stock,
Tracked, or Not Tracked, searched by title, and exported to CSV. Individual
products can be edited to set a custom threshold, toggle monitoring, toggle
auto-hide and auto-republish, and assign a supplier.

## Automations
- Auto-hide sold-out products: when a product hits zero, it is automatically
  unpublished from the storefront. Off by default.
- Auto-republish when restocked: when inventory returns, the product is
  republished automatically. Professional and Enterprise. Off by default.

## Forecast Mode
Forecast Mode controls how reorder suggestions are calculated. It affects the
Reorder Planner, the dashboard's Recommended Action, and the per-product demand
forecast. It does not change low-stock alerting, which always runs the same way
in every mode.

- Smart Mode: the reorder point is the product's own sales velocity multiplied
  by the supplier lead time plus an optional safety-stock buffer measured in
  days of cover. This is the default. Safety stock defaults to zero days.
- Classic Mode: the reorder point is a fixed minimum stock level the merchant
  sets. No sales history is required, so this still produces suggestions for
  brand-new products and for items that have been sold out. If no minimum is
  set, the low-stock threshold is used.
- Custom Mode: merchant-authored rules that override the forecast inputs for
  specific products, collections, vendors, or product tags. Each rule may also
  be limited to a recurring seasonal window. Enterprise only.

### Custom forecast rules
Rules are managed on the Forecast Rules page. Each rule targets one scope
(product, collection, vendor, or tag) and can override the lead time, the safety
stock days, or the minimum stock level. When several rules match one product,
the most specific scope wins, in the order product, collection, vendor, tag. A
rule limited to a season beats an all-year rule on the same scope while that
season is active. Seasons are recurring month-day windows that may wrap the new
year, and are evaluated in the store's configured timezone. The Reorder Planner
shows which rule produced each line.

Vendor-scoped rules require a product sync to have populated vendor data.
Collection-scoped rules rely on collection membership that is refreshed nightly,
so a brand-new collection rule will not match anything until that job runs.

## Suppliers and purchase orders (all plans)
Every paid plan can create suppliers and raise purchase orders. How many
suppliers a merchant may keep depends on the plan: 3 on Basic, 25 on
Professional, unlimited on Enterprise. Suppliers carry contact details, an
address, payment terms, a currency, and a lead time in days. Products are
assigned to a supplier.

If a merchant is at their supplier limit, they cannot add a new supplier until
they upgrade or remove one. Existing suppliers and any open purchase orders
keep working normally, including after a downgrade, so stock already on order
can still be received.

The Reorder Planner is available on Professional and Enterprise. It shows what
needs reordering, grouped by supplier, with sales velocity, stock on hand, days
left, a suggested reorder quantity, and a reorder-by date. Quantities are
editable and rows can be deselected before generating a purchase order. On
Basic there are no automatic suggestions: purchase orders are built by searching
for products and entering quantities by hand.

Purchase orders move through draft, ordered, partially received, received, and
cancelled. A draft can be edited, then ordered, which emails the supplier.
Receiving items writes the received quantity back to Shopify inventory at the
chosen location, and can be done partially. Unit costs entered on a purchase
order are pushed to Shopify's own cost-per-item field.

A product only appears in the Reorder Planner if it has a supplier assigned, has
monitoring enabled, and is actually due for reorder under the current forecast
mode. A product with no supplier will never appear there — this is the most
common reason the Reorder Planner looks empty. On Basic the Reorder Planner is
not included at all, which is the other reason it may appear empty.

## Demand forecast (Enterprise)
Each product page can show a demand forecast: sales velocity, days of stock
left, a recommended reorder quantity, an order-by date, and a chart of estimated
stock level over time with a projected stock-out date. The historical portion of
that chart is reconstructed backward from today's known quantity using recent
sales, so it is an estimate — a restock inside the window is not reflected in
it. The app labels this clearly rather than presenting it as exact history.

## Back in Stock
Customers can subscribe to be notified when an out-of-stock product returns. The
"Notify me when available" button is powered by a Theme App Embed that replaces
the Add to Cart button on out-of-stock products, so no theme code editing is
required. The merchant enables it under Online Store, Themes, Customize, App
embeds. Subscribers are listed in the app, grouped by product, and each
subscriber receives one email when their product restocks.

## Analytics
Alert counts over the last 30 days with a comparison to the previous period, a
busiest-day figure, an alert-type breakdown, a notification-channel breakdown, a
daily alert volume chart, most-alerted products, and current stock health. On
Enterprise there are two extra sections: a Core versus Limited-Edition split
driven by a merchant-chosen tag, and a Dead Stock report listing products that
still hold stock but have not sold within a configurable window of 30 or 60
days.

## Email branding
On Professional and Enterprise, outgoing alert emails can carry the merchant's
sender name, brand color, and logo. The logo is chosen from the store's Shopify
Files; there is no free-text URL field.

## Settings
Settings covers the low-stock threshold, supplier lead time, auto-hide and
auto-republish, forecast mode and its options, email branding, monitoring scope,
Enterprise reporting options, the Theme App Embed instructions, and a Danger
Zone that resets synced product data and alert history while keeping
notification settings.

Settings also shows Store Information — the store name and owner email pulled
from Shopify. These are cached for up to 24 hours, and a Sync Now button
refreshes them immediately after a merchant renames their store or changes the
owner email. Note that the notification email used for alerts is a separate,
merchant-editable field and is not overwritten by that sync.

## Plans and pricing
- Basic, $3.99/month, up to 1,000 products and up to 3 suppliers. Auto-hide
  sold-out products, email notifications, native Shopify Flow triggers, global
  threshold settings, basic inventory tracking, and suppliers with purchase
  orders.
- Professional, $9.99/month, up to 10,000 products and up to 25 suppliers.
  Everything in Basic, plus Slack Connect, Klaviyo integration, outbound
  webhooks for Zapier and Make, per-product thresholds, auto-republish when
  restocked, white-label branded emails, multiple notification recipients, the
  Reorder Planner with suggested quantities, and priority support.
- Enterprise, $19.99/month, unlimited products and unlimited suppliers.
  Everything in Professional, plus Core versus Limited-Edition report sections,
  dead stock alerts, reorder points by vendor lead time, per-product demand
  forecasting, and custom forecast rules.

Plan changes go through Shopify's own billing, so charges appear on the
merchant's Shopify invoice. If a merchant downgrades below the product limit of
their current plan, products beyond the new limit stop being monitored until
they upgrade again or reduce their tracked catalog.

## Common questions and correct answers

Why is my Reorder Planner empty?
Most often because no supplier is assigned to the products. A product needs an
assigned supplier, monitoring enabled, and to actually be due for reorder. In
Smart Mode a product with no recent sales has no days-of-stock projection and so
will not trigger; Classic Mode will still surface it.

Why do the dashboard trend percentages not show anything?
Trends compare against a snapshot from about a week ago. A store that has had
the app for less than a week has no baseline yet, so the app shows nothing
rather than a made-up zero.

Why does a product show no days-left estimate?
It has no sales in the last 30 days, so there is no rate to project from. The
app shows the stock status instead of inventing a number.

Why did I not get an alert?
Check that the alert type is not muted, that monitoring is on for that product,
that the quantity actually crossed the threshold rather than moving within it,
and that alerts are not batched to a later hour. There is also a cooldown so the
same alert type does not repeat for the same product within 24 hours.

Does the app change my product prices?
Only if the merchant has explicitly enabled a pricing rule on that product, in
which case entering a unit cost on a purchase order updates the selling price
according to that rule. It is off by default.

Does the app work without sales history?
Yes for alerting, which only needs quantities. Velocity-based forecasting needs
order history; Classic forecast mode is the option that works without it.

Can I get a refund or a discount?
That needs a human — offer to hand the conversation to an agent.
`;
