import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import { formatBaseUnits, formatBaseUnitsPlain } from './invoiceService.js';
import { config } from '../config/env.js';

const COLORS = {
  ink: '#0B1324',
  muted: '#5B6B82',
  line: '#DCE3EE',
  soft: '#F4F7FB',
  brand: '#0A7F62',
  brandDark: '#0B1324',
  accent: '#0EA5E9',
};

function fmtDate(value) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function statusLabel(status) {
  return String(status || '').replace(/_/g, ' ');
}

function buildPaymentUri(invoice) {
  const amount = formatBaseUnitsPlain(invoice.totalUnits);
  const params = new URLSearchParams();
  params.set('destination', invoice.freelancerWallet || '');
  params.set('amount', amount);
  params.set('memo', invoice.invoiceNumber);
  params.set('memo_type', 'MEMO_TEXT');
  if (invoice.assetCode === 'USDC') {
    params.set('asset_code', 'USDC');
    params.set('asset_issuer', config.stellar.usdcIssuer);
  } else {
    params.set('asset_code', 'XLM');
  }
  return `web+stellar:pay?${params.toString()}`;
}

function drawPill(doc, text, x, y) {
  const label = statusLabel(text).toUpperCase();
  doc.font('Helvetica-Bold').fontSize(8.5);
  const w = doc.widthOfString(label) + 18;
  const h = 20;
  doc.roundedRect(x - w, y, w, h, 10).fill(COLORS.brand);
  doc.fillColor('#FFFFFF').text(label, x - w + 9, y + 6, { lineBreak: false });
  return w;
}

/**
 * Generate a properly formatted PDF invoice document (not a webpage capture).
 */
export async function generateInvoicePdf(invoice) {
  let qrBuffer = null;
  try {
    qrBuffer = await QRCode.toBuffer(buildPaymentUri(invoice), {
      type: 'png',
      width: 240,
      margin: 1,
      color: { dark: '#0B1324', light: '#FFFFFF' },
    });
  } catch {
    qrBuffer = null;
  }

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margin: 48,
      bufferPages: true,
      info: {
        Title: `Invoice ${invoice.invoiceNumber}`,
        Author: 'InvoicePilot',
        Subject: `Invoice for ${invoice.projectName}`,
      },
    });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const pageWidth = doc.page.width;
    const left = 48;
    const right = pageWidth - 48;
    const contentWidth = right - left;

    // ---- Header ----
    doc.rect(0, 0, pageWidth, 8).fill(COLORS.brandDark);
    doc.roundedRect(left, 44, 30, 30, 8).fill(COLORS.brand);
    doc
      .fillColor('#FFFFFF')
      .font('Helvetica-Bold')
      .fontSize(14)
      .text('IP', left, 52, { width: 30, align: 'center' });

    doc
      .fillColor(COLORS.ink)
      .font('Helvetica-Bold')
      .fontSize(18)
      .text('InvoicePilot', left + 40, 46, { lineBreak: false });
    doc
      .fillColor(COLORS.muted)
      .font('Helvetica')
      .fontSize(8.5)
      .text('INVOICE & MILESTONE PAYMENTS · STELLAR', left + 40, 67, { lineBreak: false });

    doc
      .fillColor(COLORS.ink)
      .font('Helvetica-Bold')
      .fontSize(30)
      .text('INVOICE', right - 240, 42, { width: 240, align: 'right' });
    doc
      .fillColor(COLORS.muted)
      .font('Helvetica')
      .fontSize(10)
      .text(invoice.invoiceNumber, right - 240, 78, { width: 240, align: 'right' });

    drawPill(doc, invoice.status, right, 36);

    let y = 108;
    doc.moveTo(left, y).lineTo(right, y).lineWidth(1).strokeColor(COLORS.line).stroke();
    y += 22;

    // ---- Parties / meta ----
    const colW = contentWidth / 2 - 12;
    doc.fillColor(COLORS.muted).font('Helvetica-Bold').fontSize(7.5).text('BILLED TO', left, y);
    doc.text('FROM', left + colW + 24, y);
    doc.text('ISSUE DETAILS', right - 170, y);
    y += 14;

    doc.fillColor(COLORS.ink).font('Helvetica-Bold').fontSize(11.5);
    doc.text(invoice.clientName || 'Client', left, y, { width: colW });
    doc.text(invoice.freelancerUsername || 'Freelancer', left + colW + 24, y, { width: colW });

    y += 18;
    doc.fillColor(COLORS.muted).font('Courier').fontSize(8);
    doc.text(invoice.clientWallet || 'Wallet not provided', left, y, {
      width: colW,
      lineBreak: true,
    });
    doc.text(invoice.freelancerWallet || 'Wallet not provided', left + colW + 24, y, {
      width: colW - 4,
    });

    doc.font('Helvetica').fontSize(9).fillColor(COLORS.ink);
    let metaY = y - 2;
    const metaRows = [
      ['Issue date', fmtDate(invoice.issueDate)],
      ['Due date', fmtDate(invoice.dueDate)],
      ['Payment asset', invoice.assetCode],
      ['Network', 'Stellar Testnet'],
    ];
    for (const [k, v] of metaRows) {
      doc.fillColor(COLORS.muted).font('Helvetica').fontSize(8).text(k, right - 170, metaY);
      doc.fillColor(COLORS.ink).font('Helvetica-Bold').fontSize(8.5).text(String(v), right - 84, metaY, {
        width: 84,
        align: 'right',
      });
      metaY += 14;
    }

    y = Math.max(y + 30, metaY + 8);

    // ---- Description ----
    if (invoice.description) {
      doc.fillColor(COLORS.muted).font('Helvetica-Bold').fontSize(7.5).text('DESCRIPTION OF SERVICES', left, y);
      y += 12;
      const desc = invoice.description;
      doc.fillColor(COLORS.ink).font('Helvetica').fontSize(9.5);
      const descHeight = doc.heightOfString(desc, { width: contentWidth });
      doc.text(desc, left, y, { width: contentWidth });
      y += descHeight + 16;
    }

    // ---- Line items table ----
    if (y > 650) {
      doc.addPage();
      y = 56;
    }

    const cols = {
      desc: left,
      qty: right - 300,
      unit: right - 190,
      amount: right - 90,
    };

    doc.rect(left, y, contentWidth, 24).fill(COLORS.soft);
    doc.fillColor(COLORS.muted).font('Helvetica-Bold').fontSize(7.5);
    doc.text('DESCRIPTION', cols.desc + 8, y + 8);
    doc.text('QTY', cols.qty, y + 8, { width: 36, align: 'right' });
    doc.text(`UNIT (${invoice.assetCode})`, cols.unit, y + 8, { width: 64, align: 'right' });
    doc.text(`AMOUNT (${invoice.assetCode})`, cols.amount, y + 8, { width: 82, align: 'right' });
    y += 24;

    const items = invoice.lineItems || [];
    for (const item of items) {
      doc.font('Helvetica').fontSize(9);
      const descWidth = cols.qty - cols.desc - 16;
      const rowH = Math.max(doc.heightOfString(item.description, { width: descWidth }) + 14, 30);
      if (y + rowH > 760) {
        doc.addPage();
        y = 56;
      }
      doc.fillColor(COLORS.ink).font('Helvetica').fontSize(9.5);
      doc.text(item.description, cols.desc + 8, y + 8, { width: descWidth });
      doc.font('Courier').fontSize(8.5);
      doc.text(String(item.quantity), cols.qty, y + 8, { width: 36, align: 'right' });
      doc.text(formatBaseUnitsPlain(item.unitPriceUnits), cols.unit, y + 8, {
        width: 64,
        align: 'right',
      });
      doc.text(formatBaseUnitsPlain(item.lineTotalUnits), cols.amount, y + 8, {
        width: 82,
        align: 'right',
      });
      y += rowH;
      doc.moveTo(left, y).lineTo(right, y).lineWidth(0.6).strokeColor(COLORS.line).stroke();
    }

    y += 14;

    // ---- Financial summary ----
    if (y > 600) {
      doc.addPage();
      y = 56;
    }
    const summaryX = right - 250;
    const summaryW = 250;
    const summaryRows = [
      ['Subtotal', formatBaseUnitsPlain(invoice.subtotalUnits)],
      ...(BigInt(invoice.discountUnits || '0') > 0n
        ? [[`Discount`, `- ${formatBaseUnitsPlain(invoice.discountUnits)}`]]
        : []),
      ...(Number(invoice.taxBps || 0) > 0
        ? [[`Tax (${(Number(invoice.taxBps) / 100).toFixed(2)}%)`, formatBaseUnitsPlain(invoice.taxUnits)]]
        : []),
    ];

    for (const [label, value] of summaryRows) {
      doc.fillColor(COLORS.muted).font('Helvetica').fontSize(9).text(label, summaryX, y);
      doc.fillColor(COLORS.ink).font('Courier').fontSize(9).text(`${value} ${invoice.assetCode}`, summaryX, y, {
        width: summaryW,
        align: 'right',
      });
      y += 16;
    }
    y += 4;
    doc.roundedRect(summaryX, y, summaryW, 36, 8).fill(COLORS.brandDark);
    doc.fillColor('#C7D2E3').font('Helvetica-Bold').fontSize(8).text('TOTAL DUE', summaryX + 12, y + 13);
    doc
      .fillColor('#FFFFFF')
      .font('Courier-Bold')
      .fontSize(13)
      .text(formatBaseUnits(invoice.totalUnits, invoice.assetCode), summaryX, y + 10, {
        width: summaryW - 12,
        align: 'right',
      });
    y += 52;

    // ---- Payment information + QR ----
    if (y > 640) {
      doc.addPage();
      y = 56;
    }
    const payBoxH = 150;
    doc.roundedRect(left, y, contentWidth, payBoxH, 10).strokeColor(COLORS.line).lineWidth(1).stroke();
    doc.fillColor(COLORS.ink).font('Helvetica-Bold').fontSize(10).text('PAYMENT INFORMATION', left + 16, y + 14);
    doc.fillColor(COLORS.muted).font('Helvetica').fontSize(8.5);

    const qrSize = qrBuffer ? 104 : 0;
    const textWidth = contentWidth - (qrBuffer ? qrSize + 46 : 32);
    let py = y + 32;
    const lines = [
      [`Asset / network:`, `${invoice.assetCode} on Stellar Testnet`],
      [`Destination wallet:`, invoice.freelancerWallet || '—'],
      [`Payment reference (memo):`, invoice.invoiceNumber],
    ];
    for (const [label, value] of lines) {
      doc.fillColor(COLORS.muted).font('Helvetica-Bold').fontSize(8).text(label, left + 16, py);
      doc.fillColor(COLORS.ink).font('Courier').fontSize(8.2).text(value, left + 136, py, {
        width: textWidth - 120,
        lineBreak: true,
      });
      py += 15;
    }
    const instructions =
      invoice.paymentInstructions ||
      `Send ${invoice.assetCode} on Stellar Testnet to the destination wallet above and include memo ${invoice.invoiceNumber}.`;
    doc.fillColor(COLORS.ink).font('Helvetica').fontSize(8.3);
    doc.text(instructions, left + 16, py + 2, { width: textWidth });

    if (qrBuffer) {
      const qrX = right - qrSize - 16;
      const qrY = y + 26;
      doc.image(qrBuffer, qrX, qrY, { width: qrSize, height: qrSize });
      doc
        .fillColor(COLORS.muted)
        .font('Helvetica')
        .fontSize(6.5)
        .text('Scan to pay', qrX, qrY + qrSize + 4, { width: qrSize, align: 'center' });
    }
    y += payBoxH + 16;

    // ---- Payment history (if any) ----
    if (invoice.payments && invoice.payments.length) {
      if (y > 690) {
        doc.addPage();
        y = 56;
      }
      doc.fillColor(COLORS.muted).font('Helvetica-Bold').fontSize(7.5).text('PAYMENT HISTORY', left, y);
      y += 12;
      doc.fillColor(COLORS.ink).font('Helvetica').fontSize(8.5);
      for (const p of invoice.payments.slice(0, 6)) {
        const row = `${fmtDate(p.paidAt)} · ${formatBaseUnits(p.amountUnits, p.assetCode)} · tx ${p.txHash.slice(0, 18)}…`;
        doc.text(row, left, y, { width: contentWidth });
        y += 13;
      }
      y += 6;
    }

    // ---- Escrow distinction note ----
    if (invoice.escrow) {
      doc
        .fillColor(COLORS.muted)
        .font('Helvetica-Oblique')
        .fontSize(7.8)
        .text(
          `Linked escrow: ${invoice.escrow.status} · secured balance ${formatBaseUnits(
            (
              BigInt(invoice.escrow.totalAmountUnits) -
              BigInt(invoice.escrow.releasedAmountUnits) -
              BigInt(invoice.escrow.refundedAmountUnits)
            ).toString(),
            invoice.assetCode
          )}. Escrow custody is tracked separately from invoice payment status.`,
          left,
          Math.min(y, 790),
          { width: contentWidth }
        );
    }

    // ---- Footer ----
    const footerY = doc.page.height - 42;
    doc.moveTo(left, footerY - 8).lineTo(right, footerY - 8).lineWidth(0.6).strokeColor(COLORS.line).stroke();
    doc
      .fillColor(COLORS.muted)
      .font('Helvetica')
      .fontSize(7)
      .text(
        'Generated by InvoicePilot · Non-custodial Stellar invoicing · Wallet addresses verify payment destination',
        left,
        footerY,
        { width: contentWidth, align: 'center' }
      );

    doc.end();
  });
}
