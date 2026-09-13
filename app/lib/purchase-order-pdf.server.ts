import PDFDocument from "pdfkit";
import { cleanPlatformUrl } from "./platform-orders";

export interface PurchaseOrderPdfData {
  poNumber: number;
  referenceNumber?: string | null;
  status: string;
  orderType?: string;
  platformName?: string | null;
  platformUrl?: string | null;
  platformOrderId?: string | null;
  trackingNumber?: string | null;
  trackingUrl?: string | null;
  carrier?: string | null;
  currency: string;
  createdAt: string | Date;
  expectedDeliveryAt?: string | Date | null;
  terms?: string | null;
  supplierNote?: string | null;
  totalCost?: number | null;
  discountAmount?: number | null;
  shippingCost?: number | null;
  taxAmount?: number | null;
  customsDuty?: number | null;
  otherFees?: number | null;

  store: {
    name: string;
    email?: string | null;
    address?:
      | string
      | {
          address1?: string | null;
          address2?: string | null;
          city?: string | null;
          province?: string | null;
          zip?: string | null;
          country?: string | null;
          phone?: string | null;
        }
      | null;
    phone?: string | null;
    brandSenderName?: string | null;
  };

  supplier?: {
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
    paymentTerms?: string | null;
  } | null;

  shipTo?: {
    name?: string | null;
    contactName?: string | null;
    phone?: string | null;
    address1?: string | null;
    address2?: string | null;
    city?: string | null;
    province?: string | null;
    zip?: string | null;
    country?: string | null;
  } | null;

  lineItems: Array<{
    productTitle?: string | null;
    variantTitle?: string | null;
    sku?: string | null;
    quantityOrdered: number;
    unitCost?: number | null;
    locationName?: string | null;
    supplierUrl?: string | null;
  }>;
}

function formatMoney(amount: number | null | undefined, currency = "USD"): string {
  if (amount == null) return "—";
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: currency.toUpperCase(),
    }).format(amount);
  } catch {
    return `${currency} ${amount.toFixed(2)}`;
  }
}

function formatDate(date: string | Date | null | undefined): string {
  if (!date) return "—";
  try {
    const d = typeof date === "string" ? new Date(date) : date;
    return d.toLocaleDateString("en-US", {
      year: "numeric",
      month: "short",
      day: "numeric",
    });
  } catch {
    return String(date);
  }
}

/**
 * Generates a high-quality, professional vector PDF document buffer
 * for any Stockly Purchase Order.
 */
export async function generatePurchaseOrderPdf(data: PurchaseOrderPdfData): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({
        margin: 40,
        size: "A4",
        info: {
          Title: `Purchase Order #${String(data.poNumber).padStart(4, "0")}`,
          Author: data.store.brandSenderName || data.store.name || "Stockly",
          Subject: `Purchase Order PO-${String(data.poNumber).padStart(4, "0")}`,
          Keywords: "Purchase Order, Inventory, Stockly",
        },
      });

      const chunks: Buffer[] = [];
      doc.on("data", (chunk) => chunks.push(chunk));
      doc.on("end", () => resolve(Buffer.concat(chunks)));
      doc.on("error", (err) => reject(err));

      const primaryColor = "#0f172a";
      const secondaryColor = "#475569";
      const accentColor = "#2563eb";
      const borderColor = "#e2e8f0";
      const tableHeaderBg = "#f1f5f9";

      const leftMargin = 40;
      const rightMargin = 555;
      const pageWidth = rightMargin - leftMargin;

      // ── Centered Header Title ───────────────────────────────────
      const formattedPoNumber = String(data.poNumber).padStart(4, "0");

      let y = 38;
      doc
        .fontSize(21)
        .font("Helvetica-Bold")
        .fillColor(accentColor)
        .text("PURCHASE ORDER", leftMargin, y, { width: pageWidth, align: "center", characterSpacing: 1.5 });
      y += 28;

      // Subtle divider under title
      doc.moveTo(leftMargin, y).lineTo(rightMargin, y).strokeColor(borderColor).lineWidth(0.75).stroke();
      y += 14;

      // ── Company Info (Left) & PO Metadata (Right) ───────────────
      const headerBlockY = y;

      // Left: Company Information
      const storeName = data.store.brandSenderName || data.store.name || "Store";
      let storeY = headerBlockY;
      doc.fontSize(13).font("Helvetica-Bold").fillColor(primaryColor).text(storeName, leftMargin, storeY, { width: 250 });
      storeY += 17;

      doc.fontSize(8.5).font("Helvetica").fillColor(secondaryColor);
      if (data.store.email) {
        doc.text(`Email: ${data.store.email}`, leftMargin, storeY, { width: 250 });
        storeY += 12;
      }
      if (data.store.phone) {
        doc.text(`Phone: ${data.store.phone}`, leftMargin, storeY, { width: 250 });
        storeY += 12;
      }
      if (data.store.address) {
        const addrStr =
          typeof data.store.address === "string"
            ? data.store.address
            : [
                data.store.address.address1,
                data.store.address.city,
                data.store.address.province,
                data.store.address.zip,
                data.store.address.country,
              ]
                .filter(Boolean)
                .join(", ");
        if (addrStr) {
          doc.text(addrStr, leftMargin, storeY, { width: 250 });
          storeY += 12;
        }
      }

      // Right: Purchase Order Metadata
      const rightColX = 330;
      const rightColWidth = rightMargin - rightColX;
      let metaY = headerBlockY;

      const metaRow = (label: string, value: string, isHighlight = false) => {
        doc.fontSize(8.5).font("Helvetica-Bold").fillColor(secondaryColor).text(label, rightColX, metaY, { width: 95, align: "left" });
        doc
          .fontSize(8.5)
          .font(isHighlight ? "Helvetica-Bold" : "Helvetica")
          .fillColor(isHighlight ? accentColor : primaryColor)
          .text(value, rightColX + 95, metaY, { width: rightColWidth - 95, align: "right" });
        metaY += 13;
      };

      metaRow("PO Number:", `#${formattedPoNumber}`, true);
      if (data.referenceNumber) {
        metaRow("Ref Number:", data.referenceNumber);
      }
      metaRow("Date:", formatDate(data.createdAt));
      metaRow("Status:", data.status.toUpperCase());
      if (data.expectedDeliveryAt) {
        metaRow("Delivery Due:", formatDate(data.expectedDeliveryAt));
      }
      if (data.terms || data.supplier?.paymentTerms) {
        metaRow("Payment Terms:", data.terms || data.supplier?.paymentTerms || "—");
      }
      if (data.trackingNumber) {
        const trackLabel = data.carrier ? `${data.carrier}:` : "Tracking:";
        if (data.trackingUrl?.trim()) {
          const rawTrack = data.trackingUrl.trim();
          const trackClick = rawTrack.startsWith("http") ? rawTrack : `https://${rawTrack}`;
          doc.fontSize(8.5).font("Helvetica-Bold").fillColor(secondaryColor).text(trackLabel, rightColX, metaY, { width: 95, align: "left" });
          doc
            .fontSize(8.5)
            .font("Helvetica-Bold")
            .fillColor(accentColor)
            .text(data.trackingNumber, rightColX + 95, metaY, {
              width: rightColWidth - 95,
              align: "right",
              link: trackClick,
              underline: true,
            });
          metaY += 13;
        } else {
          metaRow(trackLabel, data.trackingNumber);
        }
      }

      y = Math.max(storeY, metaY) + 14;

      // Divider line before vendor & shipping blocks
      doc.moveTo(leftMargin, y).lineTo(rightMargin, y).strokeColor(borderColor).lineWidth(1).stroke();
      y += 16;

      // ── Vendor & Ship-To Blocks ─────────────────────────────────
      const boxWidth = (pageWidth - 20) / 2;
      const col2X = leftMargin + boxWidth + 20;

      // Vendor / Sourcing Platform Box
      const isPlatformOrder = data.orderType === "platform" || (!data.supplier && Boolean(data.platformName || data.platformUrl));
      const vendorBoxTitle = isPlatformOrder ? "SOURCING PLATFORM" : "VENDOR / SUPPLIER";
      doc.fontSize(10).font("Helvetica-Bold").fillColor(accentColor).text(vendorBoxTitle, leftMargin, y);
      // Ship To Box
      doc.fontSize(10).font("Helvetica-Bold").fillColor(accentColor).text("SHIP TO / DELIVER TO", col2X, y);
      y += 15;

      const vendorY = y;
      let vY = y;
      if (isPlatformOrder) {
        const pName = data.platformName || (data.platformUrl ? cleanPlatformUrl(data.platformUrl).platformLabel : null) || "Online Marketplace";
        doc.fontSize(9).font("Helvetica-Bold").fillColor(primaryColor);
        doc.text(pName, leftMargin, vY);
        vY += 13;

        doc.font("Helvetica").fontSize(8.5).fillColor(secondaryColor);
        if (data.platformOrderId) {
          doc.text(`Platform Order ID: #${data.platformOrderId}`, leftMargin, vY);
          vY += 12;
        }
        if (data.platformUrl?.trim()) {
          const rawPlatUrl = data.platformUrl.trim();
          const { cleanUrl, platformLabel } = cleanPlatformUrl(rawPlatUrl);
          const clickPlatUrl = cleanUrl || (rawPlatUrl.startsWith("http") ? rawPlatUrl : `https://${rawPlatUrl}`);
          const platLabel = platformLabel ? `Sourcing Link (${platformLabel})` : "Sourcing Link";
          doc.fontSize(8.5).font("Helvetica-Bold").fillColor(accentColor);
          doc.text(platLabel, leftMargin, vY, {
            width: boxWidth,
            link: clickPlatUrl,
            underline: true,
          });
          vY += 14;
        }
      } else {
        doc.fontSize(9).font("Helvetica-Bold").fillColor(primaryColor);
        doc.text(data.supplier?.name || "Unassigned Supplier", leftMargin, vY);
        vY += 13;
        doc.font("Helvetica").fillColor(secondaryColor);
        if (data.supplier?.contactName) {
          doc.text(`Attn: ${data.supplier.contactName}`, leftMargin, vY);
          vY += 12;
        }
        if (data.supplier?.email) {
          doc.text(`Email: ${data.supplier.email}`, leftMargin, vY);
          vY += 12;
        }
        if (data.supplier?.phone) {
          doc.text(`Phone: ${data.supplier.phone}`, leftMargin, vY);
          vY += 12;
        }
        const supAddr = [
          data.supplier?.address1,
          data.supplier?.address2,
          [data.supplier?.city, data.supplier?.province, data.supplier?.zip].filter(Boolean).join(", "),
          data.supplier?.country,
        ].filter(Boolean).join("\n");
        if (supAddr) {
          doc.text(supAddr, leftMargin, vY, { width: boxWidth });
          vY += 24;
        }
      }

      // Ship To Content
      let sY = vendorY;
      doc.fontSize(9).font("Helvetica-Bold").fillColor(primaryColor);
      doc.text(data.shipTo?.name || storeName, col2X, sY);
      sY += 13;
      doc.font("Helvetica").fillColor(secondaryColor);
      if (data.shipTo?.contactName) {
        doc.text(`Attn: ${data.shipTo.contactName}`, col2X, sY);
        sY += 12;
      }
      if (data.shipTo?.phone) {
        doc.text(`Phone: ${data.shipTo.phone}`, col2X, sY);
        sY += 12;
      }
      const shipAddr = [
        data.shipTo?.address1,
        data.shipTo?.address2,
        [data.shipTo?.city, data.shipTo?.province, data.shipTo?.zip].filter(Boolean).join(", "),
        data.shipTo?.country,
      ].filter(Boolean).join("\n");
      if (shipAddr) {
        doc.text(shipAddr, col2X, sY, { width: boxWidth });
        sY += 24;
      }

      y = Math.max(vY, sY) + 16;

      // ── Line Items Table ─────────────────────────────────────────
      const tableX = leftMargin;
      const colWidths = {
        idx: 25,
        desc: 235,
        loc: 95,
        qty: 45,
        cost: 55,
        total: 60,
      };

      // Header row background
      doc.rect(tableX, y, pageWidth, 20).fillColor(tableHeaderBg).fill();
      doc.rect(tableX, y, pageWidth, 20).strokeColor(borderColor).lineWidth(0.5).stroke();

      doc.fontSize(8.5).font("Helvetica-Bold").fillColor(primaryColor);
      doc.text("#", tableX + 6, y + 6, { width: colWidths.idx });
      doc.text("ITEM DESCRIPTION & SKU", tableX + colWidths.idx + 6, y + 6, { width: colWidths.desc });
      doc.text("LOCATION", tableX + colWidths.idx + colWidths.desc + 4, y + 6, { width: colWidths.loc });
      doc.text("QTY", tableX + colWidths.idx + colWidths.desc + colWidths.loc, y + 6, { width: colWidths.qty, align: "center" });
      doc.text("COST", tableX + colWidths.idx + colWidths.desc + colWidths.loc + colWidths.qty, y + 6, { width: colWidths.cost, align: "right" });
      doc.text("TOTAL", tableX + colWidths.idx + colWidths.desc + colWidths.loc + colWidths.qty + colWidths.cost, y + 6, { width: colWidths.total - 6, align: "right" });

      y += 20;

      // Rows
      let subtotal = 0;
      data.lineItems.forEach((line, index) => {
        // Dynamic row height based on whether SKU and/or Sourcing URL are present
        const hasSku = Boolean(line.sku);
        const hasUrl = Boolean(line.supplierUrl?.trim());
        const rowHeight = hasSku && hasUrl ? 38 : (hasSku || hasUrl ? 28 : 22);

        // Page break check
        if (y + rowHeight > 740) {
          doc.addPage();
          y = 40;
        }

        const lineCost = line.unitCost ?? 0;
        const lineTotal = line.quantityOrdered * lineCost;
        subtotal += lineTotal;

        const isEven = index % 2 === 0;
        if (!isEven) {
          doc.rect(tableX, y, pageWidth, rowHeight).fillColor("#fafafa").fill();
        }
        doc.rect(tableX, y, pageWidth, rowHeight).strokeColor(borderColor).lineWidth(0.5).stroke();

        // Index
        doc.fontSize(8.5).font("Helvetica").fillColor(secondaryColor).text(String(index + 1), tableX + 6, y + 6, { width: colWidths.idx });

        // Item Title & Variant & SKU & Sourcing Link
        let textY = y + 4;
        doc.fontSize(8.5).font("Helvetica-Bold").fillColor(primaryColor);
        const titleStr = line.variantTitle && line.variantTitle !== "Default Title"
          ? `${line.productTitle || "Product"} (${line.variantTitle})`
          : (line.productTitle || "Product");
        doc.text(titleStr, tableX + colWidths.idx + 6, textY, { width: colWidths.desc - 10, height: 12, ellipsis: true });
        textY += 12;

        if (hasSku) {
          doc.fontSize(7.5).font("Helvetica").fillColor(secondaryColor);
          doc.text(`SKU: ${line.sku}`, tableX + colWidths.idx + 6, textY, { width: colWidths.desc - 10, height: 10, ellipsis: true });
          textY += 11;
        }

        if (hasUrl) {
          const rawUrl = line.supplierUrl!.trim();
          const { cleanUrl, platformLabel } = cleanPlatformUrl(rawUrl);
          const clickUrl = cleanUrl || (rawUrl.startsWith("http") ? rawUrl : `https://${rawUrl}`);
          const linkText = platformLabel ? `Sourcing Link (${platformLabel})` : "Sourcing Link";

          doc.fontSize(7.5).font("Helvetica-Bold").fillColor(accentColor);
          doc.text(linkText, tableX + colWidths.idx + 6, textY, {
            width: colWidths.desc - 10,
            height: 10,
            ellipsis: true,
            link: clickUrl,
            underline: true,
          });
        }

        // Location
        doc.fontSize(8).font("Helvetica").fillColor(secondaryColor);
        doc.text(line.locationName || "—", tableX + colWidths.idx + colWidths.desc + 4, y + 6, { width: colWidths.loc, ellipsis: true });

        // Qty
        doc.fontSize(8.5).font("Helvetica-Bold").fillColor(primaryColor);
        doc.text(String(line.quantityOrdered), tableX + colWidths.idx + colWidths.desc + colWidths.loc, y + 6, { width: colWidths.qty, align: "center" });

        // Unit Cost
        doc.fontSize(8.5).font("Helvetica").fillColor(primaryColor);
        doc.text(formatMoney(line.unitCost, data.currency), tableX + colWidths.idx + colWidths.desc + colWidths.loc + colWidths.qty, y + 6, { width: colWidths.cost, align: "right" });

        // Line Total
        doc.fontSize(8.5).font("Helvetica-Bold").fillColor(primaryColor);
        doc.text(formatMoney(lineTotal, data.currency), tableX + colWidths.idx + colWidths.desc + colWidths.loc + colWidths.qty + colWidths.cost, y + 6, { width: colWidths.total - 6, align: "right" });

        y += rowHeight;
      });

      y += 12;

      // ── Notes, Terms and Totals Section ──────────────────────────
      if (y > 660) {
        doc.addPage();
        y = 40;
      }

      const summaryY = y;
      const notesWidth = 270;
      let nY = summaryY;

      // Notes and Terms on the Left (dynamically measured to eliminate clashes)
      if (data.supplierNote || data.terms) {
        doc.fontSize(9).font("Helvetica-Bold").fillColor(primaryColor).text("INSTRUCTIONS & TERMS", leftMargin, nY);
        nY += 14;

        if (data.supplierNote) {
          doc.fontSize(8).font("Helvetica-Bold").fillColor(primaryColor).text("Notes / Instructions:", leftMargin, nY);
          nY += 11;
          doc.fontSize(8).font("Helvetica").fillColor(secondaryColor);
          const noteHeight = doc.heightOfString(data.supplierNote, { width: notesWidth, lineGap: 1.5 });
          doc.text(data.supplierNote, leftMargin, nY, { width: notesWidth, lineGap: 1.5 });
          nY += noteHeight + 10;
        }

        if (data.terms) {
          doc.fontSize(8).font("Helvetica-Bold").fillColor(primaryColor).text("Terms & Conditions / Payment Terms:", leftMargin, nY);
          nY += 11;
          doc.fontSize(8).font("Helvetica").fillColor(secondaryColor);
          const termsHeight = doc.heightOfString(data.terms, { width: notesWidth, lineGap: 1.5 });
          doc.text(data.terms, leftMargin, nY, { width: notesWidth, lineGap: 1.5 });
          nY += termsHeight + 10;
        }
      }

      // Totals Box on the Right
      const totX = 350;
      const totWidth = pageWidth - (totX - leftMargin);
      let tY = summaryY;

      const addTotalRow = (label: string, val: number | null | undefined, isBold = false, isNegative = false) => {
        if (val == null && !isBold) return;
        doc.fontSize(8.5).font(isBold ? "Helvetica-Bold" : "Helvetica").fillColor(secondaryColor);
        doc.text(label, totX, tY, { width: 100, align: "left" });
        doc.fontSize(8.5).font(isBold ? "Helvetica-Bold" : "Helvetica").fillColor(primaryColor);
        const formatted = val != null ? (isNegative ? `-${formatMoney(val, data.currency)}` : formatMoney(val, data.currency)) : "—";
        doc.text(formatted, totX + 100, tY, { width: totWidth - 100, align: "right" });
        tY += 14;
      };

      addTotalRow("Subtotal:", subtotal);
      if (data.discountAmount) addTotalRow("Discount:", data.discountAmount, false, true);
      if (data.shippingCost) addTotalRow("Shipping / Freight:", data.shippingCost);
      if (data.customsDuty) addTotalRow("Customs / Tariff:", data.customsDuty);
      if (data.otherFees) addTotalRow("Handling / Fees:", data.otherFees);
      if (data.taxAmount) addTotalRow("Tax:", data.taxAmount);

      tY += 4;
      // Grand Total Highlight Box
      const totalAmount = data.totalCost || (subtotal - (data.discountAmount || 0) + (data.shippingCost || 0) + (data.taxAmount || 0));
      doc.rect(totX - 8, tY - 4, totWidth + 8, 24).fillColor("#eff6ff").fill();
      doc.rect(totX - 8, tY - 4, totWidth + 8, 24).strokeColor("#bfdbfe").lineWidth(1).stroke();

      doc.fontSize(10).font("Helvetica-Bold").fillColor(accentColor).text("TOTAL DUE:", totX, tY + 2, { width: 100, align: "left" });
      doc.fontSize(11).font("Helvetica-Bold").fillColor(primaryColor).text(formatMoney(totalAmount, data.currency), totX + 90, tY + 2, { width: totWidth - 90, align: "right" });

      // ── Footer ───────────────────────────────────────────────────
      const footerY = 780;
      doc.moveTo(leftMargin, footerY - 10).lineTo(rightMargin, footerY - 10).strokeColor(borderColor).lineWidth(0.5).stroke();
      doc.fontSize(8).font("Helvetica").fillColor("#94a3b8");
      doc.text("Stockly Purchase Order Management • Powered by stockly.app", leftMargin, footerY, { align: "left" });
      doc.text("Support & Compliance: info@nazmulcodes.org", leftMargin, footerY, { align: "right" });

      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}
