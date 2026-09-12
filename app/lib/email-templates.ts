import { realVariantTitle } from "./variant-display";

// Derives a readable plain-text alternative from an email's HTML body.
// Every transporter.sendMail() call in notifications.ts was HTML-only
// (no multipart/alternative text part) — on its own a real, if minor, spam
// signal: legitimate transactional mail almost always ships both parts, and
// spam-filter training data over-represents HTML-only mail. Doesn't need to
// be a pixel-perfect rendering, just a genuine text equivalent for clients
// that fall back to it and for that multipart signal to be present at all.
export function htmlToPlainText(html: string): string {
  return html
    // <head> (title, meta tags) is document metadata, not body content —
    // shell()'s <title>Stockly</title> would otherwise duplicate the
    // real "Stockly" brand text that also appears in the visible body.
    .replace(/<head[\s\S]*?<\/head>/gi, '')
    // HTML comments first — shell()'s MSO conditional comment
    // (`<!--[if mso]><o:PixelsPerInch>96</o:PixelsPerInch>...`) has its inner
    // tags stripped by the generic tag-removal pass below, but that would
    // leave its *text* content ("96") behind as if it were real body text.
    .replace(/<!--[\s\S]*?-->/g, '')
    // shell()'s hidden inbox-preview div (display:none) — its whole point is
    // to be invisible, including here; stripping only the wrapping tag
    // instead of the block would leak the preview text + its zero-width-space
    // padding straight into the visible plain-text body.
    .replace(/<div[^>]*display:\s*none[^>]*>[\s\S]*?<\/div>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|table|h[1-6]|section)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&zwnj;/g, '')
    .replace(/&middot;/g, '·')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export interface EmailTemplateData {
  storeName: string;
  shopDomain: string;
  productTitle: string;
  productId: string | number;
  variantId?: string | null;
  sku?: string | null;
  currentQuantity?: number;
  threshold?: number;
  variantTitle?: string | null;
  imageUrl?: string | null;
}

// Deep-links to the specific variant's admin page when known, so merchants
// land exactly where they need to act instead of the product's default
// (first) variant.
function productAdminUrl(data: EmailTemplateData): string {
  const base = `https://${data.shopDomain}/admin/products/${data.productId}`;
  return data.variantId ? `${base}/variants/${data.variantId}` : base;
}

// "Product — Variant" when the alert is for a specific variant, so subject
// lines and preview text are unambiguous for multi-variant products.
function displayTitle(data: EmailTemplateData): string {
  const variant = realVariantTitle(data.variantTitle);
  return variant ? `${data.productTitle} — ${variant}` : data.productTitle;
}

export interface BrandConfig {
  logoUrl?: string | null;
  color?: string | null;
  senderName?: string | null;
}

const DEFAULT_COLOR = '#4f46e5';

function brandBg(color: string | null | undefined): string {
  const c = color || DEFAULT_COLOR;
  return `background:${c};`;
}

function esc(str: string | null | undefined): string {
  if (!str) return '';
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// maxWidth is a parameter because the purchase order is a document, not a
// notification: seven columns of line items don't fit the 600px that suits
// the alert emails.
function shell(previewText: string, body: string, brand: BrandConfig = {}, maxWidth = 600): string {
  const accentColor = brand.color || DEFAULT_COLOR;
  const padding = '&nbsp;&zwnj;'.repeat(40);
  return `<!DOCTYPE html>
<html lang="en" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1.0">
<meta http-equiv="X-UA-Compatible" content="IE=edge">
<title>Stockly</title>
<!--[if mso]><noscript><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml></noscript><![endif]-->
<style>
  /* Side-by-side panels become full-width rows on a phone. Clients that
     ignore <style> (older Outlook) keep the desktop layout, which is why
     the columns are tables with explicit widths rather than floats. */
  @media only screen and (max-width:600px) {
    .sa-col { display:block !important; width:100% !important; max-width:100% !important; }
    .sa-col + .sa-col { margin-top:12px !important; }
    .sa-hide-sm { display:none !important; }
    /* The paired party cards; they carry their own bottom margin because the
       spacer cell between them is hidden at this width. */
    .sa-card-col { display:block !important; width:100% !important; margin-bottom:12px !important; }
    .sa-stack { display:block !important; width:100% !important; text-align:left !important; }
  }
</style>
</head>
<body style="margin:0;padding:0;background:#f3f4f6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased;">
<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;">${esc(previewText)}${padding}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f6;">
  <tr><td style="padding:32px 16px;" align="center">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:${maxWidth}px;background:#ffffff;border-radius:12px;overflow:hidden;box-shadow:0 4px 24px rgba(0,0,0,0.08);">
      ${body}
      <!-- Footer -->
      <tr><td style="background:#f9fafb;border-top:1px solid #e5e7eb;padding:24px 32px;text-align:center;font-size:13px;color:#9ca3af;line-height:1.6;">
        Sent by
        <a href="https://stockly.nazmulcodes.org" style="color:${accentColor};text-decoration:none;font-weight:500;">Stockly</a>
        &nbsp;&middot;&nbsp;
        Automated inventory monitoring for Shopify
        &nbsp;&middot;&nbsp;
        <a href="mailto:info@nazmulcodes.org" style="color:${accentColor};text-decoration:none;">Support</a>
      </td></tr>
    </table>
  </td></tr>
</table>
</body>
</html>`;
}

function header(emoji: string, title: string, subtitle: string, brand: BrandConfig = {}): string {
  const senderLabel = brand.senderName ? esc(brand.senderName) : 'Stockly';
  return `
  <tr>
    <td style="${brandBg(brand.color)} padding:28px 32px;">
      ${brand.logoUrl
        ? `<div style="margin-bottom:14px;"><img src="${esc(brand.logoUrl)}" alt="${senderLabel}" height="40" style="max-height:40px;max-width:160px;object-fit:contain;display:block;" /></div>`
        : `<div style="font-size:12px;font-weight:600;color:rgba(255,255,255,0.65);text-transform:uppercase;letter-spacing:0.1em;margin-bottom:10px;">${senderLabel}</div>`
      }
      <div style="font-size:26px;font-weight:800;color:#ffffff;margin-bottom:4px;">${emoji} ${esc(title)}</div>
      <div style="font-size:14px;color:rgba(255,255,255,0.8);">${esc(subtitle)}</div>
    </td>
  </tr>`;
}

function productCard(
  data: EmailTemplateData,
  badge: { text: string; bg: string; color: string },
  stats: Array<{ label: string; value: string; color: string }>,
  ctaLabel: string,
  brand: BrandConfig = {},
): string {
  const variantTitle = realVariantTitle(data.variantTitle);
  return `
  <tr>
    <td style="padding:28px 32px 20px;">

      <!-- Product row -->
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
        <tr>
          ${data.imageUrl ? `
          <td width="88" valign="top" style="padding-right:16px;">
            <img src="${esc(data.imageUrl)}" alt="${esc(data.productTitle)}" width="80" height="80"
              style="border-radius:8px;object-fit:cover;border:1px solid #e5e7eb;display:block;" />
          </td>` : ''}
          <td valign="top">
            <div style="font-size:18px;font-weight:700;color:#111827;line-height:1.3;margin-bottom:8px;">${esc(data.productTitle)}</div>
            <span style="display:inline-block;padding:3px 10px;background:${badge.bg};color:${badge.color};font-size:12px;font-weight:600;border-radius:20px;">${badge.text}</span>
          </td>
        </tr>
      </table>

      ${(variantTitle || data.sku) ? `
      <!-- Variant details -->
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:14px;border:1px solid #e5e7eb;border-radius:8px;overflow:hidden;">
        ${variantTitle ? `
        <tr>
          <td style="padding:9px 14px;background:#f9fafb;font-size:12px;font-weight:600;color:#6b7280;width:100px;border-bottom:${data.sku ? '1px solid #e5e7eb' : '0'};">Variant</td>
          <td style="padding:9px 14px;font-size:13px;color:#111827;font-weight:600;border-left:1px solid #e5e7eb;border-bottom:${data.sku ? '1px solid #e5e7eb' : '0'};">${esc(variantTitle)}</td>
        </tr>` : ''}
        ${data.sku ? `
        <tr>
          <td style="padding:9px 14px;background:#f9fafb;font-size:12px;font-weight:600;color:#6b7280;width:100px;">SKU</td>
          <td style="padding:9px 14px;font-size:13px;color:#111827;font-weight:600;border-left:1px solid #e5e7eb;">${esc(data.sku)}</td>
        </tr>` : ''}
      </table>` : ''}

      <!-- Stats -->
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:20px 0;border:1px solid #e5e7eb;border-radius:8px;overflow:hidden;">
        <tr>
          ${stats.map((s, i) => `
          <td style="padding:16px 20px;background:#f9fafb;text-align:center;${i < stats.length - 1 ? 'border-right:1px solid #e5e7eb;' : ''}">
            <div style="font-size:11px;font-weight:600;color:#9ca3af;text-transform:uppercase;letter-spacing:0.06em;margin-bottom:6px;">${esc(s.label)}</div>
            <div style="font-size:30px;font-weight:800;color:${s.color};line-height:1;">${esc(s.value)}</div>
          </td>`).join('')}
        </tr>
      </table>

      <div style="font-size:13px;color:#6b7280;margin-bottom:22px;">
        Store: <strong style="color:#374151;">${esc(data.storeName)}</strong>
      </div>

      <!-- CTA -->
      <table role="presentation" cellpadding="0" cellspacing="0">
        <tr>
          <td style="border-radius:8px;${brandBg(brand.color)}">
            <a href="${productAdminUrl(data)}"
              style="display:inline-block;padding:13px 28px;font-size:15px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:8px;line-height:1;">
              ${esc(ctaLabel)} &rarr;
            </a>
          </td>
        </tr>
      </table>

    </td>
  </tr>`;
}

function tip(text: string, bg: string, borderColor: string, color: string): string {
  return `
  <tr>
    <td style="padding:0 32px 28px;">
      <div style="background:${bg};border-left:4px solid ${borderColor};border-radius:0 6px 6px 0;padding:12px 16px;font-size:14px;color:${color};line-height:1.5;">
        ${text}
      </div>
    </td>
  </tr>`;
}

export function getLowStockEmailTemplate(data: EmailTemplateData, brand: BrandConfig = {}): { subject: string; html: string } {
  return {
    subject: `⚠️ Low Stock: ${displayTitle(data)} (${data.currentQuantity} left)`,
    html: shell(
      `${displayTitle(data)} is running low — ${data.currentQuantity} units remaining`,
      `${header('⚠️', 'Low Stock Alert', `${displayTitle(data)} needs your attention`, brand)}
       ${productCard(
         data,
         { text: '⚠️ Low Stock', bg: '#fef3c7', color: '#92400e' },
         [
           { label: 'Current Stock', value: String(data.currentQuantity ?? 0), color: '#d97706' },
           { label: 'Threshold', value: String(data.threshold ?? 0), color: '#374151' },
         ],
         'Manage Inventory',
         brand,
       )}
       ${tip('<strong>Restock soon</strong> — this product will sell out before the next delivery window if not replenished.', '#fffbeb', '#f59e0b', '#92400e')}`,
      brand,
    ),
  };
}

export function getOutOfStockEmailTemplate(data: EmailTemplateData, brand: BrandConfig = {}): { subject: string; html: string } {
  return {
    subject: `❌ Out of Stock: ${displayTitle(data)}`,
    html: shell(
      `${displayTitle(data)} is now out of stock`,
      `${header('❌', 'Out of Stock', `${displayTitle(data)} has sold out`, brand)}
       ${productCard(
         data,
         { text: '❌ Sold Out', bg: '#fee2e2', color: '#991b1b' },
         [{ label: 'Current Stock', value: '0', color: '#dc2626' }],
         'Restock Product',
         brand,
       )}
       ${tip('<strong>Action required</strong> — customers cannot purchase this product until inventory is restored.', '#fef2f2', '#dc2626', '#991b1b')}`,
      brand,
    ),
  };
}

export function getRestockEmailTemplate(data: EmailTemplateData, brand: BrandConfig = {}): { subject: string; html: string } {
  return {
    subject: `🎉 Back in Stock: ${displayTitle(data)} (${data.currentQuantity} units)`,
    html: shell(
      `${displayTitle(data)} is back in stock — ${data.currentQuantity} units available`,
      `${header('🎉', 'Back in Stock', `${displayTitle(data)} is available again`, brand)}
       ${productCard(
         data,
         { text: '✅ In Stock', bg: '#d1fae5', color: '#065f46' },
         [{ label: 'Available Now', value: String(data.currentQuantity ?? 0), color: '#059669' }],
         'View Product',
         brand,
       )}
       ${tip('<strong>Great news!</strong> — customers can now purchase this product again. Consider promoting it to boost sales.', '#f0fdf4', '#059669', '#065f46')}`,
      brand,
    ),
  };
}

export interface BackInStockCustomerData {
  storeName: string;
  shopDomain: string;
  productTitle: string;
  productId: string;
  productUrl?: string | null;
  imageUrl?: string | null;
  unsubscribeUrl: string;
  firstName?: string | null;
}

export function getBackInStockCustomerTemplate(data: BackInStockCustomerData, brand: BrandConfig = {}): { subject: string; html: string } {
  const productUrl = data.productUrl ?? `https://${data.shopDomain}/products/${data.productId}`;
  const greeting = data.firstName ? `Hi ${esc(data.firstName)},` : 'Good news!';
  return {
    subject: `🎉 Back in stock: ${data.productTitle}`,
    html: shell(
      `${data.productTitle} is back in stock at ${data.storeName} — grab it before it sells out again`,
      `${header('🎉', 'Back in Stock!', `${data.productTitle} is available again at ${data.storeName}`, brand)}
      <tr>
        <td style="padding:28px 32px 20px;">
          <div style="font-size:18px;font-weight:600;color:#111827;margin-bottom:16px;">${greeting}</div>
          ${data.imageUrl ? `
          <div style="text-align:center;margin-bottom:20px;">
            <img src="${esc(data.imageUrl)}" alt="${esc(data.productTitle)}" width="180" height="180"
              style="border-radius:10px;object-fit:cover;border:1px solid #e5e7eb;" />
          </div>` : ''}
          <div style="font-size:20px;font-weight:700;color:#111827;margin-bottom:8px;">${esc(data.productTitle)}</div>
          <div style="font-size:14px;color:#6b7280;margin-bottom:24px;">
            You signed up to be notified when this item returned to <strong>${esc(data.storeName)}</strong>. It's back — but it may sell out again quickly.
          </div>
          <table role="presentation" cellpadding="0" cellspacing="0" style="margin-bottom:24px;">
            <tr>
              <td style="border-radius:8px;${brandBg(brand.color)}">
                <a href="${esc(productUrl)}"
                  style="display:inline-block;padding:14px 32px;font-size:16px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:8px;line-height:1;">
                  Shop Now &rarr;
                </a>
              </td>
            </tr>
          </table>
          <p style="font-size:12px;color:#9ca3af;margin:0;">
            You're receiving this because you signed up for a back-in-stock notification.
            <a href="${esc(data.unsubscribeUrl)}" style="color:#9ca3af;">Unsubscribe</a>
          </p>
        </td>
      </tr>`,
      brand,
    ),
  };
}

export interface DigestProduct {
  productTitle: string | null;
  sku: string | null;
  currentQuantity: number;
  inventoryStatus: string;
  imageUrl?: string | null;
  productUrl?: string | null;
}

export interface DigestEmailData {
  shop: string;
  frequency: 'Daily' | 'Weekly';
  outOfStock: DigestProduct[];
  lowStock: DigestProduct[];
  storeName?: string | null;
  recipientName?: string | null;
  // Store-wide low-stock threshold, used as the Reorder Point column.
  defaultReorderPoint?: number | null;
  totalNeedingAction?: number | null;
  dashboardUrl?: string | null;
  settingsUrl?: string | null;
  unsubscribeUrl?: string | null;
}

export function getDigestEmailTemplate(data: DigestEmailData, brand: BrandConfig = {}): { subject: string; html: string } {
  const toItem = (p: DigestProduct): InventoryReportItem => ({
    productTitle: p.productTitle,
    sku: p.sku,
    currentQuantity: p.currentQuantity,
    reorderPoint: data.defaultReorderPoint ?? null,
    imageUrl: p.imageUrl ?? null,
    productUrl: p.productUrl ?? null,
  });

  return getInventoryReportTemplate({
    storeName: data.storeName || data.shop.replace('.myshopify.com', ''),
    recipientName: data.recipientName,
    frequency: data.frequency,
    outOfStock: data.outOfStock.map(toItem),
    lowStock: data.lowStock.map(toItem),
    // A digest is a point-in-time snapshot of what's at risk; it carries no
    // record of what came *back* into stock, so that section is omitted
    // rather than shown empty.
    backInStock: [],
    totalNeedingAction: data.totalNeedingAction ?? null,
    dashboardUrl: data.dashboardUrl,
    settingsUrl: data.settingsUrl,
    unsubscribeUrl: data.unsubscribeUrl,
  }, brand);
}

export interface AlertBatchEvent {
  productTitle: string | null;
  variantTitle: string | null;
  sku: string | null;
  quantityAtAlert: number | null;
  // The threshold that actually fired this alert, straight from
  // AlertHistory — exact, unlike the digest's store-wide default.
  thresholdTriggered?: number | null;
  imageUrl?: string | null;
  productUrl?: string | null;
}

export interface AlertBatchEmailData {
  shop: string;
  outOfStock: AlertBatchEvent[];
  lowStock: AlertBatchEvent[];
  restock: AlertBatchEvent[];
  criticalItems?: InventoryReportItem[];
  criticalUrl?: string | null;
  storeName?: string | null;
  recipientName?: string | null;
  dashboardUrl?: string | null;
  settingsUrl?: string | null;
  unsubscribeUrl?: string | null;
}

// The once-daily batched summary for merchants who've turned off instant
// Email/Slack alerts (see processAlertBatches in notifications.ts) — lists
// the day's actual logged events, unlike getDigestEmailTemplate above which
// queries live current-state and is a wholly separate feature.
export function getAlertBatchEmailTemplate(data: AlertBatchEmailData, brand: BrandConfig = {}): { subject: string; html: string } {
  const toItem = (e: AlertBatchEvent): InventoryReportItem => ({
    productTitle: e.productTitle,
    variantTitle: e.variantTitle,
    sku: e.sku,
    currentQuantity: e.quantityAtAlert,
    reorderPoint: e.thresholdTriggered ?? null,
    imageUrl: e.imageUrl ?? null,
    productUrl: e.productUrl ?? null,
  });

  return getInventoryReportTemplate({
    storeName: data.storeName || data.shop.replace('.myshopify.com', ''),
    recipientName: data.recipientName,
    frequency: 'Daily',
    criticalItems: data.criticalItems,
    criticalUrl: data.criticalUrl,
    outOfStock: data.outOfStock.map(toItem),
    lowStock: data.lowStock.map(toItem),
    backInStock: data.restock.map(toItem),
    dashboardUrl: data.dashboardUrl,
    settingsUrl: data.settingsUrl,
    unsubscribeUrl: data.unsubscribeUrl,
  }, brand);
}

export interface PurchaseOrderEmailLine {
  productTitle: string | null;
  variantTitle: string | null;
  sku: string | null;
  quantityOrdered: number;
  unitCost: number | null;
  // Snapshotted on the line at creation, so the email shows the product as
  // it was ordered. Absent on every PO created before the column existed —
  // the row then renders without a thumbnail rather than a broken image.
  imageUrl?: string | null;
  supplierUrl?: string | null;
}

// One of the three address blocks at the top of the document.
export interface PurchaseOrderEmailParty {
  name: string;
  contactName?: string | null;
  email?: string | null;
  phone?: string | null;
  address1?: string | null;
  address2?: string | null;
  city?: string | null;
  province?: string | null;
  zip?: string | null;
  country?: string | null;
}

export interface PurchaseOrderEmailData {
  poNumber: number;
  storeName: string;
  lines: PurchaseOrderEmailLine[];
  totalCost: number | null;
  currency?: string | null;
  terms?: string | null;
  referenceNumber?: string | null;
  supplierNote?: string | null;

  // The three address blocks. `buyer` and `shipTo` are optional so a PO
  // created before these fields existed still renders — the block is simply
  // omitted rather than shown empty.
  supplier: PurchaseOrderEmailParty;
  buyer?: PurchaseOrderEmailParty | null;
  shipTo?: PurchaseOrderEmailParty | null;

  orderDate?: Date | string | null;
  expectedDeliveryAt?: Date | string | null;

  // Money breakdown. Null means "not set on this order" and renders as zero;
  // the subtotal is always computed from the lines so it can't drift from
  // what's printed above it.
  discountAmount?: number | null;
  shippingCost?: number | null;
  taxRate?: number | null;
  taxAmount?: number | null;

  paymentMethod?: string | null;
  storeWebsite?: string | null;
  // How long the supplier has to confirm, and the exact date that runs out.
  // Printed in the terms so the deadline is in writing, not just implied by
  // a link that stops working.
  confirmDays?: number | null;
  confirmDeadline?: Date | string | null;
  // When present, the supplier gets a one-click confirm button instead of
  // only being asked to reply.
  confirmUrl?: string | null;
}


// Common currency codes only — good enough for the merchants this app
// targets. Falls back to the code itself (e.g. "kr 12.00" for an
// unrecognized currency) rather than guessing at a symbol.
const CURRENCY_SYMBOLS: Record<string, string> = {
  USD: '$', CAD: '$', AUD: '$', NZD: '$', SGD: '$', HKD: '$', MXN: '$',
  EUR: '€', GBP: '£', JPY: '¥', CNY: '¥', INR: '₹', KRW: '₩', BRL: 'R$', ZAR: 'R',
};

function currencyPrefix(currency: string | null | undefined): string {
  if (!currency) return '$';
  return CURRENCY_SYMBOLS[currency.toUpperCase()] ?? `${currency.toUpperCase()} `;
}

const PO_NAVY = '#0f2a5c';
const PO_BLUE = '#2563eb';

function fmtDate(d: Date | string | null | undefined): string | null {
  if (!d) return null;
  const date = typeof d === 'string' ? new Date(d) : d;
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

// The three party blocks on a purchase order.
//
// Laid out as a card with a labelled header strip over a body, rather than
// one flat run of text: the supplier's own address and the person to contact
// about the order are different questions, and reading them as a single
// column made the merchant hunt for the one they wanted.
//
// The supplier takes a full-width card with its address and contact details
// side by side, because it carries the most detail. Buyer and Ship To sit
// underneath as a pair — the two together answer "who ordered this, and
// where does it go", which is the comparison a reader actually makes.

const CARD_CHROME = 'border:1px solid #e8edf5;border-radius:10px;background:#ffffff;';

// The inside of a card, without its frame.
//
// Split out because the frame lives in two different places. A card that
// stands alone gets its own table (partyCard below). The two paired cards
// instead put the frame on the <td> itself: cells in a table row always share
// the row's height, so a short Ship To block stretches to match a taller
// Buyer block. Nesting a table inside the cell would undo that — the inner
// table shrinks to its own content and the cards come out ragged.
//
// There is no flexbox or grid to fall back on here; equal-height columns in
// email are a table-row property or nothing.
function cardInner(icon: string, label: string, body: string): string {
  return `
    <div style="padding:10px 16px;border-bottom:1px solid #eef2f7;font-size:11px;font-weight:700;color:#64748b;letter-spacing:0.08em;text-transform:uppercase;">
      ${icon}&nbsp; ${esc(label)}
    </div>
    <div style="padding:14px 16px;">${body}</div>`;
}

function partyCard(icon: string, label: string, body: string): string {
  return `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="${CARD_CHROME}">
      <tr><td style="padding:0;">${cardInner(icon, label, body)}</td></tr>
    </table>`;
}

// Name over street address — the postal half of a party.
function partyAddress(party: PurchaseOrderEmailParty): string {
  const cityLine = [party.city, party.province].filter(Boolean).join(', ');
  const regionLine = [cityLine, party.zip].filter(Boolean).join(', ');
  const lines = [party.address1, party.address2, regionLine, party.country]
    .filter((l) => l && l.trim().length > 0) as string[];

  return `
    <div style="font-size:14px;font-weight:700;color:#0f172a;margin-bottom:4px;">${esc(party.name)}</div>
    ${lines.map((l) => `<div style="font-size:12.5px;color:#475569;line-height:1.65;">${esc(l)}</div>`).join('')}`;
}

// Who to talk to — labelled, because "Jane Doe" on its own is ambiguous next
// to a company name.
function partyContact(party: PurchaseOrderEmailParty, opts: { showEmail?: boolean } = {}): string {
  const row = (label: string, value: string, isLink = false) => `
    <div style="font-size:12.5px;color:#475569;line-height:1.75;">
      <em style="color:#64748b;">${label}:</em>
      ${isLink ? `<a href="mailto:${esc(value)}" style="color:#2563eb;text-decoration:underline;">${esc(value)}</a>` : esc(value)}
    </div>`;

  const parts = [
    party.contactName ? row('Contact', party.contactName) : '',
    party.email && opts.showEmail !== false ? row('Email', party.email, true) : '',
    party.phone ? row('Phone', party.phone) : '',
  ].filter(Boolean);
  return parts.join('');
}

export function getPurchaseOrderEmailTemplate(data: PurchaseOrderEmailData, brand: BrandConfig = {}): { subject: string; html: string } {
  const symbol = currencyPrefix(data.currency);
  // Grouped thousands: a four-figure line total is common on a purchase
  // order and "$5200.00" reads as a typo next to "$5,200.00".
  const money = (amount: number) =>
    `${symbol}${amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const accent = brand.color || PO_BLUE;

  // Computed from the lines rather than taken from the caller: the printed
  // rows and the subtotal under them must agree by construction.
  const subtotal = data.lines.reduce((sum, l) => sum + (l.unitCost != null ? l.unitCost * l.quantityOrdered : 0), 0);
  const discount = data.discountAmount ?? 0;
  const shipping = data.shippingCost ?? 0;
  const taxRate = data.taxRate ?? 0;
  const tax = data.taxAmount ?? (taxRate > 0 ? (subtotal - discount) * (taxRate / 100) : 0);
  // totalCost is what the merchant saw when creating the order; falling back
  // to the computed figure keeps older POs (which have no stored total)
  // consistent with their own line items.
  const total = data.totalCost ?? subtotal - discount + shipping + tax;
  const missingCostCount = data.lines.filter((l) => l.unitCost == null).length;

  const orderDate = fmtDate(data.orderDate);
  const deliveryDate = fmtDate(data.expectedDeliveryAt);
  const confirmBy = fmtDate(data.confirmDeadline);
  const confirmDays = data.confirmDays ?? null;
  // Spells out both the window and the date it lands on, so the supplier
  // doesn't have to count days from whenever they happened to open the mail.
  const confirmTerm = confirmBy
    ? `Please confirm this order by <strong style="color:#0f172a;">${esc(confirmBy)}</strong>${confirmDays ? ` (within ${confirmDays} day${confirmDays === 1 ? '' : 's'})` : ''}. After that the confirmation link expires and the order will need to be reissued.`
    : 'Please confirm the order within 24 hours of receiving this purchase order.';

  const lineRow = (l: PurchaseOrderEmailLine, i: number) => {
    const variant = realVariantTitle(l.variantTitle);
    return `
    <tr>
      <td style="padding:12px 10px;border-bottom:1px solid #eef2f7;font-size:13px;color:#64748b;text-align:center;">${i + 1}</td>
      <td style="padding:12px 6px;border-bottom:1px solid #eef2f7;">
        <table role="presentation" cellpadding="0" cellspacing="0"><tr>
          ${l.imageUrl ? `<td style="padding-right:10px;" valign="top"><img src="${esc(l.imageUrl)}" alt="" width="40" height="40" style="width:40px;height:40px;object-fit:cover;border-radius:6px;border:1px solid #e8edf5;display:block;" /></td>` : ''}
          <td valign="middle">
            <div style="font-size:13px;font-weight:600;color:#0f172a;line-height:1.4;">${esc(l.productTitle ?? 'Unknown product')}</div>
            ${l.supplierUrl ? `
              <div style="margin-top:4px;font-size:11.5px;line-height:1.4;">
                <a href="${esc(l.supplierUrl)}" target="_blank" rel="noopener noreferrer" style="color:#2563eb;text-decoration:none;font-weight:600;display:inline-flex;align-items:center;gap:3px;">
                  <span>🔗 Sourcing Link</span>
                  <span style="font-size:10px;">↗</span>
                </a>
              </div>` : ''}
          </td>
        </tr></table>
      </td>
      <td style="padding:12px 10px;border-bottom:1px solid #eef2f7;font-size:12.5px;color:#475569;">${l.sku ? esc(l.sku) : '—'}</td>
      <td class="sa-hide-sm" style="padding:12px 10px;border-bottom:1px solid #eef2f7;font-size:12.5px;color:#475569;line-height:1.5;">${variant ? esc(variant) : '—'}</td>
      <td style="padding:12px 10px;border-bottom:1px solid #eef2f7;font-size:13px;color:#0f172a;text-align:center;">${l.quantityOrdered}</td>
      <td style="padding:12px 10px;border-bottom:1px solid #eef2f7;font-size:13px;color:#0f172a;text-align:right;white-space:nowrap;">${l.unitCost != null ? money(l.unitCost) : '—'}</td>
      <td style="padding:12px 10px;border-bottom:1px solid #eef2f7;font-size:13px;font-weight:700;color:#0f172a;text-align:right;white-space:nowrap;">${l.unitCost != null ? money(l.unitCost * l.quantityOrdered) : '—'}</td>
    </tr>`;
  };

  const th = (label: string, align = 'left', cls = '') =>
    `<th class="${cls}" style="padding:11px 10px;text-align:${align};font-size:11px;font-weight:700;color:#ffffff;letter-spacing:0.06em;text-transform:uppercase;">${label}</th>`;

  const totalsRow = (label: string, value: string, strong = false) => `
    <tr>
      <td style="padding:5px 0;font-size:13px;color:${strong ? '#0f172a' : '#475569'};font-weight:${strong ? '700' : '400'};">${label}</td>
      <td style="padding:5px 0;font-size:13px;color:#0f172a;text-align:right;font-weight:${strong ? '700' : '600'};white-space:nowrap;">${value}</td>
    </tr>`;

  const supplierContact = partyContact(data.supplier);
  const buyerBody = `${partyAddress(data.buyer ?? { name: data.storeName })}${partyContact(data.buyer ?? { name: data.storeName })}`;
  const shipToBody = data.shipTo
    ? `${partyAddress(data.shipTo)}${partyContact(data.shipTo, { showEmail: false })}`
    : '';

  const body = `
    <!-- Document header -->
    <tr><td style="background:#eef4ff;padding:22px 28px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
        <td class="sa-stack" valign="middle">
          ${brand.logoUrl ? `<img src="${esc(brand.logoUrl)}" alt="${esc(data.storeName)}" height="40" style="max-height:40px;max-width:150px;object-fit:contain;display:block;margin-bottom:8px;" />` : ''}
          <div style="font-size:23px;font-weight:800;color:#0f172a;letter-spacing:-0.01em;">${esc(data.storeName)}</div>
        </td>
        <td class="sa-stack" valign="middle" align="right">
          <div style="font-size:19px;font-weight:800;color:${PO_NAVY};letter-spacing:0.01em;margin-bottom:8px;">PURCHASE ORDER</div>
          <div style="display:inline-block;background:${accent};color:#ffffff;font-size:14px;font-weight:700;padding:8px 18px;border-radius:6px;">PO-${data.poNumber}</div>
        </td>
      </tr></table>
    </td></tr>

    <!-- Greeting + dates -->
    <tr><td style="padding:24px 28px 0;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
        <td class="sa-col" valign="top" width="58%">
          <div style="font-size:17px;font-weight:800;color:#0f172a;margin-bottom:10px;">Dear ${esc(data.supplier.contactName || 'Supplier Team')},</div>
          <div style="font-size:13.5px;color:#475569;line-height:1.7;">Please find below the purchase order details from ${esc(data.storeName)}.<br />Kindly confirm the order and share the estimated delivery date.</div>
        </td>
        <td class="sa-col" valign="top" width="42%" style="padding-left:14px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#fbfcfe;border:1px solid #e8edf5;border-radius:10px;">
            <tr><td style="padding:14px 16px;">
              ${orderDate ? `<table role="presentation" width="100%"><tr><td style="font-size:12.5px;color:#475569;">&#128197;&nbsp; Order Date</td><td style="font-size:13px;font-weight:700;color:#0f172a;text-align:right;">${esc(orderDate)}</td></tr></table>` : ''}
              ${deliveryDate ? `<table role="presentation" width="100%" style="margin-top:10px;"><tr><td style="font-size:12.5px;color:#475569;">&#128667;&nbsp; Expected Delivery</td><td style="font-size:13px;font-weight:700;color:#0f172a;text-align:right;">${esc(deliveryDate)}</td></tr></table>` : ''}
              ${data.referenceNumber ? `<table role="presentation" width="100%" style="margin-top:10px;"><tr><td style="font-size:12.5px;color:#475569;">&#128196;&nbsp; Reference</td><td style="font-size:13px;font-weight:700;color:#0f172a;text-align:right;">${esc(data.referenceNumber)}</td></tr></table>` : ''}
            </td></tr>
          </table>
        </td>
      </tr></table>
    </td></tr>

    <!-- Parties -->
    <tr><td style="padding:20px 28px 0;">
      ${partyCard('&#127970;', 'Supplier', `
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
          <td class="sa-col" valign="top" width="54%">${partyAddress(data.supplier)}</td>
          <td class="sa-col" valign="top" width="46%" style="padding-left:12px;">${supplierContact}</td>
        </tr></table>`)}

      ${shipToBody
        ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:12px;"><tr>
             <td class="sa-card-col" valign="top" width="49%" style="${CARD_CHROME}padding:0;">
               ${cardInner('&#128100;', 'From (Buyer)', buyerBody)}
             </td>
             <!-- Spacer cell rather than a margin: adjacent table cells can't
                  be separated any other way without cellspacing, which would
                  also push the borders apart. -->
             <td class="sa-hide-sm" width="2%" style="font-size:0;line-height:0;">&nbsp;</td>
             <td class="sa-card-col" valign="top" width="49%" style="${CARD_CHROME}padding:0;">
               ${cardInner('&#128205;', 'Ship To', shipToBody)}
             </td>
           </tr></table>`
        : `<div style="margin-top:12px;">${partyCard('&#128100;', 'From (Buyer)', buyerBody)}</div>`}
    </td></tr>

    <!-- Line items -->
    <tr><td style="padding:22px 28px 0;">
      <div style="font-size:14px;font-weight:800;color:${PO_NAVY};letter-spacing:0.04em;text-transform:uppercase;margin-bottom:12px;">&#128722;&nbsp; Order Details</div>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #e8edf5;border-radius:10px;overflow:hidden;">
        <tr style="background:${PO_NAVY};">
          ${th('#', 'center')}${th('Product')}${th('SKU')}${th('Description', 'left', 'sa-hide-sm')}${th('Qty', 'center')}${th('Unit Price', 'right')}${th('Total', 'right')}
        </tr>
        ${data.lines.map(lineRow).join('')}
      </table>
      ${missingCostCount > 0 ? `<div style="margin-top:8px;font-size:12px;color:#92400e;text-align:right;">Excludes ${missingCostCount} item${missingCostCount !== 1 ? 's' : ''} with no unit price set — this total is incomplete.</div>` : ''}
    </td></tr>

    <!-- Payment + totals -->
    <tr><td style="padding:20px 28px 0;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
        <td class="sa-col" valign="top" width="54%">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#fbfcfe;border:1px solid #e8edf5;border-radius:10px;">
            <tr><td style="padding:16px;">
              <div style="font-size:12px;font-weight:800;color:${PO_NAVY};letter-spacing:0.06em;text-transform:uppercase;margin-bottom:12px;">&#128179;&nbsp; Payment Information</div>
              ${data.terms ? `<div style="font-size:12.5px;color:#475569;line-height:1.9;"><strong style="color:#0f172a;">Payment Terms:</strong> ${esc(data.terms)}</div>` : ''}
              ${data.currency ? `<div style="font-size:12.5px;color:#475569;line-height:1.9;"><strong style="color:#0f172a;">Currency:</strong> ${esc(data.currency.toUpperCase())}</div>` : ''}
              ${data.paymentMethod ? `<div style="font-size:12.5px;color:#475569;line-height:1.9;"><strong style="color:#0f172a;">Payment Method:</strong> ${esc(data.paymentMethod)}</div>` : ''}
              ${data.supplierNote ? `<div style="font-size:12.5px;color:#475569;line-height:1.7;margin-top:8px;"><strong style="color:#0f172a;">Notes:</strong> ${esc(data.supplierNote)}</div>` : ''}
            </td></tr>
          </table>
        </td>
        <td class="sa-col" valign="top" width="46%" style="padding-left:12px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #e8edf5;border-radius:10px;">
            <tr><td style="padding:16px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
                ${totalsRow('Subtotal', money(subtotal))}
                ${totalsRow('Discount', discount > 0 ? `- ${money(discount)}` : money(0))}
                ${totalsRow('Shipping', money(shipping))}
                ${totalsRow(`Tax${taxRate ? ` (${taxRate}%)` : ' (0%)'}`, money(tax))}
              </table>
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:2px solid #e8edf5;margin-top:10px;">
                <tr>
                  <td style="padding-top:12px;font-size:15px;font-weight:800;color:#0f172a;">TOTAL</td>
                  <td style="padding-top:12px;font-size:19px;font-weight:800;color:${accent};text-align:right;white-space:nowrap;">${money(total)}</td>
                </tr>
              </table>
            </td></tr>
          </table>
        </td>
      </tr></table>
    </td></tr>

    <!-- Terms + confirmation -->
    <tr><td style="padding:16px 28px 24px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
        <td class="sa-col" valign="top" width="54%">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f8ff;border:1px solid #dbe7ff;border-radius:10px;">
            <tr><td style="padding:16px;">
              <div style="font-size:12px;font-weight:800;color:${PO_NAVY};letter-spacing:0.06em;text-transform:uppercase;margin-bottom:10px;">&#128196;&nbsp; Terms &amp; Conditions</div>
              <div style="font-size:12.5px;color:#475569;line-height:1.9;">
                &bull; ${confirmTerm}<br />
                &bull; Ensure all items are delivered in good condition as per the specified quantity.<br />
                &bull; Notify us immediately in case of any issues or delays.
              </div>
            </td></tr>
          </table>
        </td>
        <td class="sa-col" valign="top" width="46%" style="padding-left:12px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#fffbeb;border:1px solid #fde68a;border-radius:10px;">
            <tr><td style="padding:16px;">
              <div style="font-size:14px;font-weight:800;color:#0f172a;margin-bottom:8px;">&#9993;&nbsp; Need to confirm this order?</div>
              ${data.confirmUrl
                ? `<div style="font-size:12.5px;color:#475569;line-height:1.7;margin-bottom:12px;">We&rsquo;ll email a short code to confirm it&rsquo;s you.${confirmBy ? ` Expires ${esc(confirmBy)}.` : ''}</div>
                   <a href="${esc(data.confirmUrl)}" style="display:inline-block;background:${accent};color:#ffffff;font-size:13px;font-weight:700;text-decoration:none;padding:11px 22px;border-radius:6px;">Confirm this order</a>`
                : `<div style="font-size:12.5px;color:#475569;line-height:1.7;">Reply to this email with your confirmation and estimated delivery date.</div>`}
            </td></tr>
          </table>
        </td>
      </tr></table>
    </td></tr>

    <!-- Contact strip -->
    <tr><td style="border-top:1px solid #eef2f7;padding:18px 28px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
        <td class="sa-stack" valign="middle" style="font-size:12.5px;color:#475569;line-height:1.7;">
          Thank you for your business!<br />We look forward to a successful partnership.
        </td>
        <td class="sa-stack" valign="middle" align="right" style="font-size:12.5px;color:#475569;line-height:1.9;">
          ${data.buyer?.phone ? `<div>&#128222;&nbsp; ${esc(data.buyer.phone)}</div>` : ''}
          ${data.buyer?.email ? `<div>&#9993;&nbsp; ${esc(data.buyer.email)}</div>` : ''}
          ${data.storeWebsite ? `<div>&#127760;&nbsp; ${esc(data.storeWebsite.replace(/^https?:\/\//, ''))}</div>` : ''}
        </td>
      </tr></table>
    </td></tr>`;

  return {
    subject: `Purchase Order PO-${data.poNumber} from ${data.storeName}`,
    html: shell(`Purchase Order PO-${data.poNumber} from ${data.storeName} — ${money(total)}`, body, brand, 680),
  };
}

// ── Inventory report ─────────────────────────────────────────────────────────
//
// One renderer behind both scheduled emails — the daily/weekly digest and the
// batched alert flush. They were separate templates that had drifted into
// looking like different products; the merchant receives both, so they need
// to read as one thing.
//
// Sections render only when they have rows. A digest has no back-in-stock
// data to draw on, so that section (and its summary card) is simply absent
// rather than reporting a misleading zero.

export interface InventoryReportItem {
  productTitle: string | null;
  variantTitle?: string | null;
  sku: string | null;
  currentQuantity: number | null;
  // The threshold this product is measured against. Precise for batched
  // alerts (AlertHistory records the value that actually fired); the store
  // default for digests, where a per-product metafield override would cost
  // one Shopify call per row.
  reorderPoint?: number | null;
  imageUrl?: string | null;
  productUrl?: string | null;
  statusLabel?: string | null;
  urgencyLabel?: string | null;
}

export interface InventoryReportData {
  storeName: string;
  recipientName?: string | null;
  reportDate?: Date | string | null;
  frequency?: 'Daily' | 'Weekly';
  criticalItems?: InventoryReportItem[];
  outOfStock: InventoryReportItem[];
  lowStock: InventoryReportItem[];
  backInStock?: InventoryReportItem[];
  // Total products needing attention store-wide. The section tables are
  // capped, so this is usually larger than the rows shown.
  totalNeedingAction?: number | null;
  criticalUrl?: string | null;
  dashboardUrl?: string | null;
  settingsUrl?: string | null;
  unsubscribeUrl?: string | null;
}

const REPORT_DARK = '#0b1220';

function statCard(value: string, label: string, tint: string, ring: string, glyph: string): string {
  return `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #e8edf5;border-radius:10px;">
      <tr><td style="padding:14px 12px;text-align:center;">
        <div style="width:30px;height:30px;line-height:30px;border-radius:50%;background:${tint};color:${ring};font-size:15px;margin:0 auto 8px;">${glyph}</div>
        <div style="font-size:24px;font-weight:800;color:${ring};line-height:1.1;">${esc(value)}</div>
        <div style="font-size:11.5px;color:#64748b;line-height:1.45;margin-top:4px;">${esc(label)}</div>
      </td></tr>
    </table>`;
}

function reportTh(label: string, align = 'left', cls = ''): string {
  return `<th class="${cls}" style="padding:10px 12px;text-align:${align};font-size:11px;font-weight:700;color:#ffffff;letter-spacing:0.05em;text-transform:uppercase;">${esc(label)}</th>`;
}

function productCell(item: InventoryReportItem): string {
  const variant = realVariantTitle(item.variantTitle);
  return `
    <td style="padding:11px 12px;border-bottom:1px solid #eef2f7;">
      <table role="presentation" cellpadding="0" cellspacing="0"><tr>
        ${item.imageUrl ? `<td style="padding-right:10px;" valign="middle"><img src="${esc(item.imageUrl)}" alt="" width="34" height="34" style="width:34px;height:34px;object-fit:cover;border-radius:6px;border:1px solid #e8edf5;display:block;" /></td>` : ''}
        <td valign="middle">
          <div style="font-size:13px;font-weight:600;color:#0f172a;line-height:1.4;">${esc(item.productTitle ?? 'Unknown product')}</div>
          ${variant ? `<div style="font-size:11.5px;color:#94a3b8;margin-top:1px;">${esc(variant)}</div>` : ''}
        </td>
      </tr></table>
    </td>`;
}

function pill(text: string, bg: string, color: string): string {
  return `<span style="display:inline-block;background:${bg};color:${color};font-size:11px;font-weight:700;padding:3px 9px;border-radius:20px;">${esc(text)}</span>`;
}

function actionLink(label: string, url: string | null | undefined, accent: string): string {
  if (!url) return `<span style="font-size:12.5px;color:#cbd5e1;">—</span>`;
  return `<a href="${esc(url)}" style="font-size:12.5px;font-weight:600;color:${accent};text-decoration:none;">${esc(label)} &rsaquo;</a>`;
}

function reportSection(
  heading: string, description: string, headers: string, rows: string,
): string {
  if (!rows) return '';
  return `
    <tr><td style="padding:22px 28px 0;">
      <div style="font-size:15px;font-weight:800;color:#0f172a;margin-bottom:4px;">${heading}</div>
      <div style="font-size:12.5px;color:#94a3b8;font-style:italic;margin-bottom:12px;">${esc(description)}</div>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #e8edf5;border-radius:10px;overflow:hidden;">
        <tr style="background:${REPORT_DARK};">${headers}</tr>
        ${rows}
      </table>
    </td></tr>`;
}

export function getInventoryReportTemplate(data: InventoryReportData, brand: BrandConfig = {}): { subject: string; html: string } {
  const accent = brand.color || DEFAULT_COLOR;
  const senderLabel = brand.senderName || 'Stockly';
  const dateLabel = fmtDate(data.reportDate ?? new Date()) ?? '';
  const kind = data.frequency === 'Weekly' ? 'Weekly' : 'Daily';
  const title = `${kind} Inventory Report: ${data.storeName} critical stock alerts for ${dateLabel}`;

  // Build unified critical items list: prioritize criticalItems if provided,
  // or merge outOfStock + lowStock items (capped at top 10).
  const criticalList: InventoryReportItem[] = (
    data.criticalItems && data.criticalItems.length > 0
      ? data.criticalItems
      : [
          ...data.outOfStock.map((i) => ({ ...i, statusLabel: 'Sold Out', urgencyLabel: 'Out of Stock' })),
          ...data.lowStock.map((i) => ({ ...i, statusLabel: i.currentQuantity != null ? `${i.currentQuantity} Left` : 'Low Stock', urgencyLabel: i.reorderPoint != null ? `Min ${i.reorderPoint}` : 'Low Stock' })),
        ]
  ).slice(0, 10);

  const criticalRows = criticalList.map((i) => {
    const isOut = i.currentQuantity != null && i.currentQuantity <= 0;
    const statusPill = isOut
      ? pill(i.statusLabel || 'Sold Out', '#fee2e2', '#b91c1c')
      : pill(i.statusLabel || (i.currentQuantity != null ? `${i.currentQuantity} Left` : 'Low'), '#ffedd5', '#c2410c');
    const urgencyBadge = i.urgencyLabel
      ? pill(i.urgencyLabel, '#f1f5f9', '#334155')
      : isOut
      ? pill('High Risk', '#fee2e2', '#b91c1c')
      : i.reorderPoint != null
      ? `<span style="font-size:12px;color:#64748b;">Min ${i.reorderPoint}</span>`
      : '—';

    return `
      <tr>
        ${productCell(i)}
        <td style="padding:11px 12px;border-bottom:1px solid #eef2f7;font-size:12.5px;color:#475569;">${i.sku ? esc(i.sku) : '—'}</td>
        <td style="padding:11px 12px;border-bottom:1px solid #eef2f7;">${statusPill}</td>
        <td class="sa-hide-sm" style="padding:11px 12px;border-bottom:1px solid #eef2f7;">${urgencyBadge}</td>
        <td style="padding:11px 12px;border-bottom:1px solid #eef2f7;text-align:right;">${actionLink('View Item', i.productUrl, accent)}</td>
      </tr>`;
  }).join('');

  const totalNeedingAction = data.totalNeedingAction ?? (data.outOfStock.length + data.lowStock.length);
  const cards = [
    statCard(String(totalNeedingAction), 'Products require restocking or action', '#fee2e2', '#b91c1c', '&#9888;'),
    statCard(String(data.outOfStock.length), 'Out of Stock items', '#fee2e2', '#b91c1c', '&#128230;'),
    statCard(String(data.lowStock.length), 'Low Stock items', '#ffedd5', '#c2410c', '&#9888;'),
  ];
  const cardWidth = Math.floor(100 / cards.length);

  const targetAppUrl = data.criticalUrl || data.dashboardUrl;

  const body = `
    <!-- Dark header -->
    <tr><td style="background:${REPORT_DARK};padding:18px 28px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
        <td class="sa-stack" valign="middle">
          <table role="presentation" cellpadding="0" cellspacing="0"><tr>
            <td valign="middle" style="padding-right:10px;">
              ${brand.logoUrl
                ? `<img src="${esc(brand.logoUrl)}" alt="${esc(senderLabel)}" height="34" style="max-height:34px;max-width:120px;object-fit:contain;display:block;border-radius:8px;" />`
                : `<div style="width:34px;height:34px;line-height:34px;text-align:center;background:${accent};border-radius:9px;font-size:17px;">&#128276;</div>`}
            </td>
            <td valign="middle">
              <div style="font-size:16px;font-weight:800;color:#ffffff;line-height:1.2;">${esc(senderLabel)}</div>
              <div style="font-size:11.5px;color:rgba(255,255,255,0.55);">Inventory Management</div>
            </td>
          </tr></table>
        </td>
        <td class="sa-stack" valign="middle" align="right" style="font-size:12.5px;color:rgba(255,255,255,0.75);white-space:nowrap;">
          &#128197;&nbsp; ${esc(dateLabel)}
        </td>
      </tr></table>
    </td></tr>

    <!-- Greeting -->
    <tr><td style="padding:22px 28px 0;">
      <div style="font-size:14.5px;font-weight:700;color:#0f172a;line-height:1.5;margin-bottom:14px;">&#9888;&nbsp; ${esc(title)}</div>
      <div style="font-size:19px;font-weight:800;color:#0f172a;margin-bottom:10px;">Hi${data.recipientName ? ` ${esc(data.recipientName)}` : ''},</div>
      <div style="font-size:13.5px;color:#475569;line-height:1.7;">Here is your ${kind.toLowerCase()} inventory summary. As of today, several items in your store require attention to ensure you don't miss out on potential sales.</div>
    </td></tr>

    <!-- Quick summary -->
    <tr><td style="padding:20px 28px 0;">
      <div style="font-size:15px;font-weight:800;color:#0f172a;margin-bottom:12px;">&#128202;&nbsp; Quick Summary</div>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
        ${cards.map((c, i) => `<td class="sa-col" valign="top" width="${cardWidth}%" style="${i > 0 ? 'padding-left:8px;' : ''}">${c}</td>`).join('')}
      </tr></table>
    </td></tr>

    ${reportSection(
      '&#128680; Critical Stock Alerts (Top Priorities)',
      `Showing top ${criticalList.length} most critical items requiring attention based on stockout risk and sales velocity.`,
      `${reportTh('Product Name')}${reportTh('SKU')}${reportTh('Stock Status')}${reportTh('Urgency / Risk', 'left', 'sa-hide-sm')}${reportTh('Action', 'right')}`,
      criticalRows)}

    <!-- In-App Action Button -->
    ${targetAppUrl ? `
    <tr><td style="padding:20px 28px 12px;text-align:center;">
      <table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 auto;">
        <tr>
          <td style="background:${accent};border-radius:8px;text-align:center;">
            <a href="${esc(targetAppUrl)}" style="display:inline-block;padding:13px 32px;color:#ffffff;font-size:13.5px;font-weight:700;text-decoration:none;letter-spacing:0.02em;">
              View All Critical Products in Stockly &rarr;
            </a>
          </td>
        </tr>
      </table>
    </td></tr>` : ''}

    <!-- Settings CTA -->
    <tr><td style="padding:16px 28px 24px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f8fafc;border:1px solid #e8edf5;border-radius:10px;">
        <tr><td style="padding:16px;">
          <div style="font-size:13.5px;font-weight:700;color:#0f172a;margin-bottom:5px;">&#9881;&nbsp; Need to adjust your alert settings?</div>
          <div style="font-size:12.5px;color:#64748b;line-height:1.6;">You can update your low-stock thresholds, notification schedules, and vendor settings directly from your dashboard.</div>
          ${(data.dashboardUrl || data.settingsUrl) ? `<div style="margin-top:10px;font-size:12.5px;">
            ${data.dashboardUrl ? `<a href="${esc(data.dashboardUrl)}" style="color:${accent};text-decoration:none;font-weight:600;">Open App Dashboard</a>` : ''}
            ${data.dashboardUrl && data.settingsUrl ? '<span style="color:#cbd5e1;">&nbsp;&bull;&nbsp;</span>' : ''}
            ${data.settingsUrl ? `<a href="${esc(data.settingsUrl)}" style="color:${accent};text-decoration:none;font-weight:600;">Manage Alert Thresholds</a>` : ''}
          </div>` : ''}
        </td></tr>
      </table>
      ${data.unsubscribeUrl ? `<div style="margin-top:14px;font-size:11.5px;color:#94a3b8;line-height:1.7;">
        You're receiving this email because inventory alerts are enabled.
        <a href="${esc(data.unsubscribeUrl)}" style="color:#94a3b8;text-decoration:underline;">Unsubscribe</a>
      </div>` : ''}
    </td></tr>`;

  return { subject: `⚠️ ${title}`, html: shell(title, body, brand, 680) };
}

export interface PromoStockHealthItem {
  productTitle: string | null;
  variantTitle?: string | null;
  sku?: string | null;
  currentQuantity: number;
  imageUrl?: string | null;
  productUrl?: string | null;
  threshold?: number | null;
}

export interface PromoExpiryReminderEmailData {
  storeName: string;
  shopDomain: string;
  billingUrl: string;
  expiryDateFormatted: string;
  daysRemaining?: number;
  totalTrackedCount?: number;
  outOfStockCount?: number;
  lowStockCount?: number;
  outOfStockItems?: PromoStockHealthItem[];
  lowStockItems?: PromoStockHealthItem[];
}

export interface PromoExpiryWithDigestEmailData extends PromoExpiryReminderEmailData {
  outOfStockCount: number;
  lowStockCount: number;
}

export function getPromoExpiryWithDigestEmailTemplate(
  data: PromoExpiryWithDigestEmailData,
  brand: BrandConfig = {}
): { subject: string; html: string } {
  const accent = brand.color || DEFAULT_COLOR;
  const storeDisplay = esc(data.storeName || data.shopDomain);
  const daysText = data.daysRemaining && data.daysRemaining <= 1 ? "in 24 Hours" : `in ${data.daysRemaining || 2} Days`;
  const subject = `⏳ Action Required: 14-Day Free Access Expiring (${daysText}) · Stock Health Report for ${storeDisplay}`;

  const outOfStockItems = data.outOfStockItems || [];
  const lowStockItems = data.lowStockItems || [];

  const outRows = outOfStockItems.slice(0, 5).map((i) => `
    <tr>
      ${productCell({
        productTitle: i.productTitle,
        variantTitle: i.variantTitle ?? null,
        sku: i.sku ?? null,
        currentQuantity: i.currentQuantity,
        imageUrl: i.imageUrl,
      })}
      <td style="padding:10px 12px;border-bottom:1px solid #eef2f7;font-size:12px;color:#475569;">${i.sku ? esc(i.sku) : "—"}</td>
      <td style="padding:10px 12px;border-bottom:1px solid #eef2f7;">${pill("Sold Out", "#fee2e2", "#b91c1c")}</td>
    </tr>
  `).join("");

  const lowRows = lowStockItems.slice(0, 5).map((i) => `
    <tr>
      ${productCell({
        productTitle: i.productTitle,
        variantTitle: i.variantTitle ?? null,
        sku: i.sku ?? null,
        currentQuantity: i.currentQuantity,
        imageUrl: i.imageUrl,
      })}
      <td style="padding:10px 12px;border-bottom:1px solid #eef2f7;font-size:12px;color:#475569;">${i.sku ? esc(i.sku) : "—"}</td>
      <td style="padding:10px 12px;border-bottom:1px solid #eef2f7;font-size:12px;font-weight:700;color:#c2410c;">${i.currentQuantity} Left</td>
    </tr>
  `).join("");

  const body = `
    <!-- Header Hero Banner -->
    <tr><td style="padding:28px 28px 22px;text-align:center;background:linear-gradient(135deg, #1e1b4b 0%, #312e81 60%, #4338ca 100%);color:#fff;border-radius:12px 12px 0 0;">
      <div style="display:inline-block;background:rgba(255,255,255,0.18);padding:4px 14px;border-radius:20px;font-size:11.5px;font-weight:700;letter-spacing:0.5px;color:#c7d2fe;margin-bottom:12px;">
        ⏳ PROMOTIONAL ENTERPRISE PASS ENDING
      </div>
      <h1 style="margin:0 0 10px;font-size:22px;font-weight:800;color:#fff;line-height:1.3;">
        Your Free Access Expires ${daysText}
      </h1>
      <p style="margin:0;font-size:14px;color:#e0e7ff;line-height:1.5;">
        Review your store's live inventory health and upgrade now to keep automated monitoring active.
      </p>
    </td></tr>

    <!-- Greeting -->
    <tr><td style="padding:24px 28px 0;background:#fff;">
      <div style="font-size:16px;font-weight:700;color:#0f172a;margin-bottom:10px;">
        Hi ${storeDisplay},
      </div>
      <p style="font-size:14px;color:#475569;line-height:1.65;margin:0 0 16px;">
        Your 14-day promotional period for <strong>Stockly Enterprise</strong> is concluding on <strong>${esc(data.expiryDateFormatted)}</strong>. Over the last two weeks, Stockly has continuously monitored your inventory to prevent stockouts and protect revenue.
      </p>
    </td></tr>

    <!-- Stock Health Cards -->
    <tr><td style="padding:0 28px 16px;background:#fff;">
      <div style="font-size:14px;font-weight:800;color:#0f172a;margin-bottom:12px;text-transform:uppercase;letter-spacing:0.04em;">
        📊 Live Store Stock Health
      </div>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
        <tr>
          <td class="sa-col" valign="top" width="33%" style="padding-right:6px;">
            ${statCard(String(data.outOfStockCount), "Out of Stock", "#fee2e2", "#b91c1c", "&#128680;")}
          </td>
          <td class="sa-col" valign="top" width="34%" style="padding-left:3px;padding-right:3px;">
            ${statCard(String(data.lowStockCount), "Low Stock Items", "#ffedd5", "#c2410c", "&#9888;")}
          </td>
          <td class="sa-col" valign="top" width="33%" style="padding-left:6px;">
            ${statCard(String(data.totalTrackedCount ?? 0), "Total Monitored", "#e0e7ff", "#4338ca", "&#128230;")}
          </td>
        </tr>
      </table>
    </td></tr>

    ${outRows ? `
      <tr><td style="padding:0 28px 16px;background:#fff;">
        <div style="font-size:13.5px;font-weight:700;color:#b91c1c;margin-bottom:8px;">
          🚨 Items Currently Sold Out (${data.outOfStockCount})
        </div>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #e8edf5;border-radius:8px;overflow:hidden;">
          <tr style="background:${REPORT_DARK};">
            ${reportTh("Product")}${reportTh("SKU")}${reportTh("Status")}
          </tr>
          ${outRows}
        </table>
      </td></tr>
    ` : ""}

    ${lowRows ? `
      <tr><td style="padding:0 28px 16px;background:#fff;">
        <div style="font-size:13.5px;font-weight:700;color:#c2410c;margin-bottom:8px;">
          ⚠️ Items Running Low (${data.lowStockCount})
        </div>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #e8edf5;border-radius:8px;overflow:hidden;">
          <tr style="background:${REPORT_DARK};">
            ${reportTh("Product")}${reportTh("SKU")}${reportTh("Stock Left")}
          </tr>
          ${lowRows}
        </table>
      </td></tr>
    ` : ""}

    <!-- Upgrade Callout & Value Prop -->
    <tr><td style="padding:8px 28px 24px;background:#fff;">
      <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:18px;margin-bottom:20px;">
        <div style="font-size:14px;font-weight:800;color:#0f172a;margin-bottom:8px;">
          ⚠️ You have almost consumed your promotional trial period.
        </div>
        <div style="font-size:13px;color:#475569;line-height:1.6;margin-bottom:12px;">
          When your trial expires, real-time restock alerts, supplier purchase orders, and AI forecast analytics will be paused. Upgrade now to keep full protection active seamlessly.
        </div>
        <div style="background:#ecfdf5;border:1px solid #a7f3d0;border-radius:6px;padding:10px 14px;font-size:12.5px;color:#065f46;font-weight:600;">
          🎁 Bonus: Every paid plan includes an <strong>additional 7-day Shopify free trial</strong>!
        </div>
      </div>

      <!-- Action Button -->
      <div style="text-align:center;margin:24px 0 10px;">
        <a href="${esc(data.billingUrl)}" style="display:inline-block;background:${accent};color:#fff;font-size:15px;font-weight:700;text-decoration:none;padding:14px 32px;border-radius:8px;box-shadow:0 4px 14px rgba(79,70,229,0.35);">
          Upgrade to a Plan &amp; Continue Full Access &rarr;
        </a>
      </div>

      <p style="font-size:12px;color:#94a3b8;text-align:center;margin:12px 0 0;">
        Have questions about plans? Simply reply to this email or chat with us in the app.
      </p>
    </td></tr>
  `;

  return { subject, html: shell(subject, body, brand, 620) };
}

export function getPromoExpiryReminderEmailTemplate(
  data: PromoExpiryReminderEmailData,
  brand: BrandConfig = {}
): { subject: string; html: string } {
  if (data.outOfStockCount !== undefined || data.lowStockCount !== undefined) {
    return getPromoExpiryWithDigestEmailTemplate({
      ...data,
      outOfStockCount: data.outOfStockCount ?? 0,
      lowStockCount: data.lowStockCount ?? 0,
    }, brand);
  }

  const accent = brand.color || DEFAULT_COLOR;
  const storeDisplay = esc(data.storeName || data.shopDomain);
  const title = `Your Stockly Free Access expires tomorrow — Upgrade now to keep tracking`;

  const body = `
    <!-- Header Hero Banner -->
    <tr><td style="padding:28px 28px 20px;text-align:center;background:linear-gradient(135deg, #1e1b4b 0%, #312e81 100%);color:#fff;border-radius:12px 12px 0 0;">
      <div style="display:inline-block;background:rgba(255,255,255,0.15);padding:4px 12px;border-radius:20px;font-size:12px;font-weight:700;letter-spacing:0.5px;color:#a5b4fc;margin-bottom:12px;">
        ⏳ PROMOTIONAL ACCESS ENDING SOON
      </div>
      <h1 style="margin:0 0 10px;font-size:22px;font-weight:800;color:#fff;line-height:1.3;">
        Your Free Full Access Expires in 24 Hours
      </h1>
      <p style="margin:0;font-size:14px;color:#c7d2fe;line-height:1.5;">
        Continue protecting your inventory and sales without interruption.
      </p>
    </td></tr>

    <!-- Body content -->
    <tr><td style="padding:28px 28px 20px;background:#fff;">
      <div style="font-size:16px;font-weight:700;color:#0f172a;margin-bottom:12px;">
        Hi ${storeDisplay},
      </div>
      <p style="font-size:14px;color:#475569;line-height:1.7;margin:0 0 18px;">
        Your promotional trial for <strong>Stockly Enterprise</strong> is scheduled to end tomorrow on <strong>${esc(data.expiryDateFormatted)}</strong>.
      </p>
      <p style="font-size:14px;color:#475569;line-height:1.7;margin:0 0 20px;">
        To keep your automated inventory alerts, purchase order workflows, and stock tracking active, select a plan for your store:
      </p>

      <!-- Key features to retain -->
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;margin-bottom:24px;">
        <tr><td style="padding:18px;">
          <div style="font-size:13.5px;font-weight:800;color:#1e293b;margin-bottom:10px;">
            ✨ What you get to keep with a Stockly plan:
          </div>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
            <tr>
              <td style="padding:4px 0;font-size:13px;color:#334155;">🔔 <strong>Real-time Stock Alerts:</strong> Instant Email, Slack &amp; Klaviyo notifications</td>
            </tr>
            <tr>
              <td style="padding:4px 0;font-size:13px;color:#334155;">📦 <strong>Smart Reorder &amp; POs:</strong> Automate supplier replenishment and purchase orders</td>
            </tr>
            <tr>
              <td style="padding:4px 0;font-size:13px;color:#334155;">🤖 <strong>AI Forecasts &amp; Rules:</strong> Demand velocity predictions and custom seasonal rules</td>
            </tr>
            <tr>
              <td style="padding:4px 0;font-size:13px;color:#334155;">🔄 <strong>Auto-Hide &amp; Republish:</strong> Zero manual work when inventory changes</td>
            </tr>
          </table>
        </td></tr>
      </table>

      <!-- Bonus Trial Callout -->
      <div style="background:#ecfdf5;border:1px solid #a7f3d0;border-radius:8px;padding:12px 16px;margin-bottom:24px;font-size:13px;color:#065f46;">
        🎁 <strong>Special Offer:</strong> Every paid plan includes an <strong>additional 7-day Shopify free trial</strong>. You can choose a plan now with zero upfront risk!
      </div>

      <!-- Action Button -->
      <div style="text-align:center;margin:28px 0;">
        <a href="${esc(data.billingUrl)}" style="display:inline-block;background:${accent};color:#fff;font-size:15px;font-weight:700;text-decoration:none;padding:14px 32px;border-radius:8px;box-shadow:0 4px 12px rgba(79,70,229,0.3);">
          Upgrade to a Plan &amp; Keep Full Access &rarr;
        </a>
      </div>

      <p style="font-size:12.5px;color:#94a3b8;text-align:center;margin:16px 0 0;">
        Questions or need help choosing a plan? Reply directly to this email or visit our in-app live support.
      </p>
    </td></tr>
  `;

  return { subject: title, html: shell(title, body, brand, 620) };
}

export interface PromoWelcomeEmailData {
  storeName: string;
  shopDomain: string;
  durationDays: number;
  expiryDateFormatted: string;
  dashboardUrl: string;
  isPendingClaim?: boolean;
}

export function getPromoWelcomeEmailTemplate(
  data: PromoWelcomeEmailData,
  brand: BrandConfig = {}
): { subject: string; html: string } {
  const accent = brand.color || DEFAULT_COLOR;
  const storeDisplay = esc(data.storeName || data.shopDomain);
  const title = `🎁 You've been granted ${data.durationDays} days of free Stockly Enterprise access!`;

  const validityText = data.isPendingClaim
    ? `available to claim inside your app dashboard`
    : `valid until <strong>${esc(data.expiryDateFormatted)}</strong>`;

  const body = `
    <!-- Header Hero Banner -->
    <tr><td style="padding:28px 28px 20px;text-align:center;background:linear-gradient(135deg, #064e3b 0%, #065f46 50%, #047857 100%);color:#fff;border-radius:12px 12px 0 0;">
      <div style="display:inline-block;background:rgba(255,255,255,0.2);padding:4px 12px;border-radius:20px;font-size:12px;font-weight:700;letter-spacing:0.5px;color:#a7f3d0;margin-bottom:12px;">
        🎉 SPECIAL ACCESS UNLOCKED
      </div>
      <h1 style="margin:0 0 10px;font-size:22px;font-weight:800;color:#fff;line-height:1.3;">
        ${data.durationDays} Days of Full Enterprise Access
      </h1>
      <p style="margin:0;font-size:14px;color:#d1fae5;line-height:1.5;">
        Enjoy unrestricted inventory monitoring, alerts, and replenishment tools.
      </p>
    </td></tr>

    <!-- Body content -->
    <tr><td style="padding:28px 28px 20px;background:#fff;">
      <div style="font-size:16px;font-weight:700;color:#0f172a;margin-bottom:12px;">
        Hi ${storeDisplay},
      </div>
      <p style="font-size:14px;color:#475569;line-height:1.7;margin:0 0 18px;">
        Great news! Your store (<strong>${esc(data.shopDomain)}</strong>) has been granted <strong>${data.durationDays} days of free Full Access</strong> to the Stockly Enterprise plan (${validityText}).
      </p>
      <p style="font-size:14px;color:#475569;line-height:1.7;margin:0 0 20px;">
        All Enterprise features are ready for your account with <strong>zero restrictions</strong> and no credit card required:
      </p>

      <!-- Key features -->
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;margin-bottom:24px;">
        <tr><td style="padding:18px;">
          <div style="font-size:13.5px;font-weight:800;color:#1e293b;margin-bottom:10px;">
            🚀 Unlocked Enterprise Features:
          </div>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
            <tr>
              <td style="padding:4px 0;font-size:13px;color:#334155;">🔔 <strong>Instant Stock Alerts:</strong> Real-time alerts via Email, Slack, Klaviyo &amp; WhatsApp</td>
            </tr>
            <tr>
              <td style="padding:4px 0;font-size:13px;color:#334155;">📦 <strong>Smart Reorder &amp; POs:</strong> Automated purchase orders &amp; supplier lead-time tracking</td>
            </tr>
            <tr>
              <td style="padding:4px 0;font-size:13px;color:#334155;">🤖 <strong>AI Demand Forecasting:</strong> Sales velocity calculations &amp; custom seasonal forecast rules</td>
            </tr>
            <tr>
              <td style="padding:4px 0;font-size:13px;color:#334155;">🔄 <strong>Auto-Hide &amp; Republish:</strong> Keep your storefront clean automatically</td>
            </tr>
            <tr>
              <td style="padding:4px 0;font-size:13px;color:#334155;">🏢 <strong>Unlimited Scale:</strong> Track unlimited products and manage multiple suppliers</td>
            </tr>
          </table>
        </td></tr>
      </table>

      <!-- Bonus Notice -->
      <div style="background:#ecfdf5;border:1px solid #a7f3d0;border-radius:8px;padding:12px 16px;margin-bottom:24px;font-size:13px;color:#065f46;">
        💡 <strong>Bonus Trial:</strong> When you choose to upgrade to a paid plan, you will still receive an <strong>additional 7-day Shopify free trial</strong> on top of this promotional access.
      </div>

      <!-- Action Button -->
      <div style="text-align:center;margin:28px 0;">
        <a href="${esc(data.dashboardUrl)}" style="display:inline-block;background:${accent};color:#fff;font-size:15px;font-weight:700;text-decoration:none;padding:14px 32px;border-radius:8px;box-shadow:0 4px 12px rgba(6,95,70,0.3);">
          ${data.isPendingClaim ? "Claim Your 14 Days Free Access &rarr;" : "Open Stockly Dashboard &rarr;"}
        </a>
      </div>

      <p style="font-size:12.5px;color:#94a3b8;text-align:center;margin:16px 0 0;">
        Have questions or need assistance? Reply directly to this email or chat with our team inside the app.
      </p>
    </td></tr>
  `;

  return { subject: title, html: shell(title, body, brand, 620) };
}

export function getAbandonedInstallPromoEmailTemplate(
  data: PromoWelcomeEmailData,
  brand: BrandConfig = {}
): { subject: string; html: string } {
  const accent = brand.color || DEFAULT_COLOR;
  const storeDisplay = esc(data.storeName || data.shopDomain);
  const title = `🎁 Special Gift: 14 Days Free Enterprise Access for ${storeDisplay}`;

  const body = `
    <!-- Header Hero Banner -->
    <tr><td style="padding:28px 28px 20px;text-align:center;background:linear-gradient(135deg, #064e3b 0%, #065f46 50%, #047857 100%);color:#fff;border-radius:12px 12px 0 0;">
      <div style="display:inline-block;background:rgba(255,255,255,0.2);padding:4px 12px;border-radius:20px;font-size:12px;font-weight:700;letter-spacing:0.5px;color:#a7f3d0;margin-bottom:12px;">
        ⭐ EXCLUSIVE WELCOME GIFT
      </div>
      <h1 style="margin:0 0 10px;font-size:22px;font-weight:800;color:#fff;line-height:1.3;">
        Claim 14 Days of Free Enterprise Access
      </h1>
      <p style="margin:0;font-size:14px;color:#d1fae5;line-height:1.5;">
        Automate your inventory monitoring, avoid stockouts, and grow sales.
      </p>
    </td></tr>

    <!-- Body content -->
    <tr><td style="padding:28px 28px 20px;background:#fff;">
      <div style="font-size:16px;font-weight:700;color:#0f172a;margin-bottom:12px;">
        Hi ${storeDisplay},
      </div>
      <p style="font-size:14px;color:#475569;line-height:1.7;margin:0 0 18px;">
        We noticed you recently installed Stockly on <strong>${esc(data.shopDomain)}</strong>. We'd love to help you get the most out of your store's inventory management from day one!
      </p>
      <p style="font-size:14px;color:#475569;line-height:1.7;margin:0 0 20px;">
        We’ve reserved a <strong>14-day free Enterprise pass</strong> for you. Zero commitments, no upfront payment required:
      </p>

      <!-- Key features -->
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;margin-bottom:24px;">
        <tr><td style="padding:18px;">
          <div style="font-size:13.5px;font-weight:800;color:#1e293b;margin-bottom:10px;">
            ✨ What you get with Enterprise Access:
          </div>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
            <tr>
              <td style="padding:4px 0;font-size:13px;color:#334155;">🔔 <strong>Instant Stock Alerts:</strong> Real-time alerts via Email, Slack, Klaviyo &amp; WhatsApp</td>
            </tr>
            <tr>
              <td style="padding:4px 0;font-size:13px;color:#334155;">📦 <strong>Automated POs:</strong> Smart reorder points with lead-time tracking</td>
            </tr>
            <tr>
              <td style="padding:4px 0;font-size:13px;color:#334155;">🤖 <strong>AI Demand Forecasting:</strong> Predict when you'll run out of stock</td>
            </tr>
            <tr>
              <td style="padding:4px 0;font-size:13px;color:#334155;">🏢 <strong>Unlimited Scale:</strong> Track unlimited products and manage multiple locations</td>
            </tr>
          </table>
        </td></tr>
      </table>

      <!-- Action Button -->
      <div style="text-align:center;margin:28px 0;">
        <a href="${esc(data.dashboardUrl)}" style="display:inline-block;background:${accent};color:#fff;font-size:15px;font-weight:700;text-decoration:none;padding:14px 32px;border-radius:8px;box-shadow:0 4px 12px rgba(6,95,70,0.3);">
          Claim Your 14 Days Free Access &rarr;
        </a>
      </div>

      <p style="font-size:12.5px;color:#94a3b8;text-align:center;margin:16px 0 0;">
        Have questions or need assistance setting up? Reply directly to this email or chat with our team.
      </p>
    </td></tr>
  `;

  return { subject: title, html: shell(title, body, brand, 620) };
}

export interface TokenExpiryWarningEmailData {
  storeName: string;
  shopDomain: string;
  daysRemaining?: number;
  expiryDateFormatted: string;
  appUrl: string;
  isExpired?: boolean;
}

export function getTokenExpiryWarningEmailTemplate(
  data: TokenExpiryWarningEmailData,
  brand: BrandConfig = {}
): { subject: string; html: string } {
  const accent = brand.color || DEFAULT_COLOR;
  const storeDisplay = esc(data.storeName || data.shopDomain);
  const isUrgent = (data.daysRemaining !== undefined && data.daysRemaining <= 1) || data.isExpired;
  const isExpired = data.isExpired || (data.daysRemaining !== undefined && data.daysRemaining <= 0);

  const subject = isExpired
    ? `🚨 Action Required: Reconnect Stockly for ${storeDisplay} (Connection Expired)`
    : isUrgent
    ? `🚨 Urgent: Stockly Connection for ${storeDisplay} Expires Tomorrow (Action Required)`
    : `⚠️ Notice: Stockly Connection for ${storeDisplay} Expires in ${data.daysRemaining || 7} Days`;

  const bannerBadge = isExpired
    ? "❌ CONNECTION EXPIRED"
    : isUrgent
    ? "🚨 URGENT: 24 HOURS REMAINING"
    : "⏳ CONNECTION REFRESH REQUIRED";

  const bannerTitle = isExpired
    ? "Stockly Connection Has Expired"
    : isUrgent
    ? "Your Shopify Connection Expires Tomorrow"
    : `Connection Refresh Required in ${data.daysRemaining || 7} Days`;

  const bannerSubtitle = isExpired
    ? "Please visit the Stockly app to restore real-time stock sync and notifications."
    : "Please open the Stockly app to refresh your secure connection in 1 click.";

  const body = `
    <!-- Header Hero Banner -->
    <tr><td style="padding:28px 28px 22px;text-align:center;background:${isExpired ? "linear-gradient(135deg, #7f1d1d 0%, #991b1b 100%)" : isUrgent ? "linear-gradient(135deg, #7c2d12 0%, #c2410c 100%)" : "linear-gradient(135deg, #1e1b4b 0%, #312e81 60%, #4338ca 100%)"};color:#fff;border-radius:12px 12px 0 0;">
      <div style="display:inline-block;background:rgba(255,255,255,0.2);padding:4px 14px;border-radius:20px;font-size:11.5px;font-weight:700;letter-spacing:0.5px;color:#fff;margin-bottom:12px;">
        ${bannerBadge}
      </div>
      <h1 style="margin:0 0 10px;font-size:22px;font-weight:800;color:#fff;line-height:1.3;">
        ${bannerTitle}
      </h1>
      <p style="margin:0;font-size:14px;color:rgba(255,255,255,0.9);line-height:1.5;">
        ${bannerSubtitle}
      </p>
    </td></tr>

    <!-- Greeting & Info -->
    <tr><td style="padding:24px 28px 20px;background:#fff;">
      <div style="font-size:16px;font-weight:700;color:#0f172a;margin-bottom:12px;">
        Hi ${storeDisplay},
      </div>
      <p style="font-size:14px;color:#475569;line-height:1.65;margin:0 0 16px;">
        Shopify requires third-party applications to periodically refresh access tokens to safeguard your store's security (<strong>${esc(data.shopDomain)}</strong>).
      </p>
      <p style="font-size:14px;color:#475569;line-height:1.65;margin:0 0 20px;">
        ${isExpired
          ? `Your store's token expired on <strong>${esc(data.expiryDateFormatted)}</strong>. Automated inventory tracking and out-of-stock alerts are currently paused until you re-authenticate.`
          : `Your current access token is scheduled to expire on <strong>${esc(data.expiryDateFormatted)}</strong>.`}
      </p>

      <!-- Why Refresh Box -->
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;margin-bottom:24px;">
        <tr><td style="padding:18px;">
          <div style="font-size:13.5px;font-weight:800;color:#1e293b;margin-bottom:10px;">
            🔒 How to refresh your connection (Takes 5 seconds):
          </div>
          <ol style="margin:0;padding-left:20px;font-size:13px;color:#334155;line-height:1.7;">
            <li>Click the button below to open the Stockly app in your Shopify admin.</li>
            <li>Shopify will automatically renew your secure API token on load.</li>
            <li>Your inventory alerts and purchase orders will continue running seamlessly!</li>
          </ol>
        </td></tr>
      </table>

      <!-- Action Button -->
      <div style="text-align:center;margin:28px 0 16px;">
        <a href="${esc(data.appUrl)}" style="display:inline-block;background:${accent};color:#fff;font-size:15px;font-weight:700;text-decoration:none;padding:14px 34px;border-radius:8px;box-shadow:0 4px 14px rgba(79,70,229,0.35);">
          ${isExpired ? "Reconnect Stockly Now &rarr;" : "Open Stockly &amp; Refresh Connection &rarr;"}
        </a>
      </div>

      <p style="font-size:12px;color:#94a3b8;text-align:center;margin:12px 0 0;">
        Need help? Reply directly to this email and our support team will assist you immediately.
      </p>
    </td></tr>
  `;

  return { subject, html: shell(subject, body, brand, 620) };
}


