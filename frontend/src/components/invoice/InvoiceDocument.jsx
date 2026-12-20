import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  CreditCard,
  ShieldCheck,
  Lock,
  ExternalLink,
  Clock3,
  CheckCircle2,
} from 'lucide-react';
import { baseUnitsPlain, baseUnitsToDisplay, formatDate, shortHash } from '../../utils/format';

const STATUS_PAPER = {
  DRAFT: 'bg-slate-100 text-slate-600 border-slate-200',
  SENT: 'bg-sky-50 text-sky-700 border-sky-200',
  VIEWED: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  PARTIALLY_PAID: 'bg-amber-50 text-amber-700 border-amber-200',
  PAID: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  OVERDUE: 'bg-rose-50 text-rose-700 border-rose-200',
  CANCELLED: 'bg-slate-100 text-slate-500 border-slate-200',
};

function paymentUri(invoice) {
  const amount = baseUnitsPlain(invoice.totalUnits).replace(/,/g, '');
  const params = new URLSearchParams();
  params.set('destination', invoice.freelancerWallet || '');
  params.set('amount', amount);
  params.set('memo', invoice.invoiceNumber || '');
  params.set('memo_type', 'MEMO_TEXT');
  params.set('asset_code', invoice.assetCode || 'USDC');
  const issuer = import.meta.env.VITE_USDC_ISSUER;
  if (invoice.assetCode === 'USDC' && issuer) params.set('asset_issuer', issuer);
  return `web+stellar:pay?${params.toString()}`;
}

function PaperField({ label, value, mono = false }) {
  return (
    <div>
      <p className="text-[9.5px] font-bold uppercase tracking-[0.12em] text-slate-400">{label}</p>
      <p
        className={`mt-1 break-all text-[12.5px] leading-snug text-slate-900 ${
          mono ? 'invoice-mono text-[11px] text-slate-600' : 'font-semibold'
        }`}
      >
        {value || '—'}
      </p>
    </div>
  );
}

export default function InvoiceDocument({ invoice, compact = false }) {
  const [qr, setQr] = useState(null);

  useEffect(() => {
    let active = true;
    if (!invoice) return;
    QRCode.toDataURL(paymentUri(invoice), {
      width: 220,
      margin: 1,
      color: { dark: '#0B1324', light: '#FFFFFF' },
    })
      .then((url) => {
        if (active) setQr(url);
      })
      .catch(() => {
        if (active) setQr(null);
      });
    return () => {
      active = false;
    };
  }, [invoice]);

  if (!invoice) return null;

  const status = invoice.status || 'DRAFT';
  const items = invoice.lineItems || [];
  const hasDiscount = BigInt(invoice.discountUnits || '0') > 0n;
  const hasTax = Number(invoice.taxBps || 0) > 0;
  const escrow = invoice.escrow;
  const payments = invoice.payments || [];

  return (
    <div className={`invoice-paper ${compact ? 'text-[13px]' : ''}`}>
      <div className="h-1.5 w-full bg-gradient-to-r from-emerald-600 via-emerald-500 to-sky-500" />

      <div className="p-6 sm:p-9">
        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-6">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#0A7F62] text-[15px] font-extrabold text-white shadow-sm">
              IP
            </div>
            <div>
              <p className="invoice-serif text-[21px] font-extrabold tracking-tight text-[#0B1324]">
                InvoicePilot
              </p>
              <p className="mt-0.5 text-[8.5px] font-semibold uppercase tracking-[0.16em] text-slate-400">
                Invoice &amp; milestone payments · Stellar
              </p>
            </div>
          </div>

          <div className="flex flex-col items-end gap-2">
            <p className="invoice-serif text-[34px] font-extrabold leading-none tracking-tight text-[#0B1324]">
              INVOICE
            </p>
            <p className="invoice-mono text-[12px] font-medium text-slate-500">
              {invoice.invoiceNumber}
            </p>
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[9px] font-bold uppercase tracking-[0.1em] ${
                STATUS_PAPER[status] || STATUS_PAPER.DRAFT
              }`}
            >
              <span className="h-1.5 w-1.5 rounded-full bg-current" />
              {status.replace(/_/g, ' ')}
            </span>
          </div>
        </div>

        <div className="my-6 h-px w-full bg-slate-200" />

        {/* Parties & meta */}
        <div className="grid gap-6 md:grid-cols-[1.25fr_1.25fr_1fr]">
          <PaperField
            label="Billed to"
            value={invoice.clientName || 'Client'}
            mono={false}
          />
          <PaperField
            label="From"
            value={invoice.freelancerUsername || 'Freelancer'}
            mono={false}
          />
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-3 text-[11.5px]">
              <span className="text-slate-500">Issue date</span>
              <span className="font-semibold text-slate-900">{formatDate(invoice.issueDate)}</span>
            </div>
            <div className="flex items-center justify-between gap-3 text-[11.5px]">
              <span className="text-slate-500">Due date</span>
              <span className="font-semibold text-slate-900">{formatDate(invoice.dueDate)}</span>
            </div>
            <div className="flex items-center justify-between gap-3 text-[11.5px]">
              <span className="text-slate-500">Payment asset</span>
              <span className="font-semibold text-slate-900">{invoice.assetCode}</span>
            </div>
            <div className="flex items-center justify-between gap-3 text-[11.5px]">
              <span className="text-slate-500">Network</span>
              <span className="font-semibold text-slate-900">Stellar Testnet</span>
            </div>
          </div>
        </div>

        <div className="mt-3 grid gap-6 md:grid-cols-[1.25fr_1.25fr_1fr]">
          <div>
            <p className="invoice-mono break-all text-[10.5px] leading-relaxed text-slate-500">
              {invoice.clientWallet || 'Wallet not provided'}
            </p>
          </div>
          <div>
            <p className="invoice-mono break-all text-[10.5px] leading-relaxed text-slate-500">
              {invoice.freelancerWallet || '—'}
            </p>
          </div>
        </div>

        {invoice.description && (
          <div className="mt-7">
            <p className="text-[9.5px] font-bold uppercase tracking-[0.12em] text-slate-400">
              Description of services
            </p>
            <p className="mt-1.5 max-w-3xl text-[12.5px] leading-relaxed text-slate-700">
              {invoice.description}
            </p>
          </div>
        )}

        {/* Line items */}
        <div className="mt-6 overflow-hidden rounded-xl border border-slate-200">
          <table>
            <thead>
              <tr>
                <th style={{ width: '50%' }}>Description</th>
                <th className="text-right" style={{ width: '12%' }}>
                  Qty
                </th>
                <th className="text-right" style={{ width: '19%' }}>
                  Unit ({invoice.assetCode})
                </th>
                <th className="text-right" style={{ width: '19%' }}>
                  Amount ({invoice.assetCode})
                </th>
              </tr>
            </thead>
            <tbody>
              {items.map((item, idx) => (
                <tr key={`${item.description}-${idx}`}>
                  <td className="font-medium text-slate-800">{item.description}</td>
                  <td className="invoice-mono text-right text-slate-700">{item.quantity}</td>
                  <td className="invoice-mono text-right text-slate-700">
                    {baseUnitsPlain(item.unitPriceUnits)}
                  </td>
                  <td className="invoice-mono text-right font-semibold text-slate-900">
                    {baseUnitsPlain(item.lineTotalUnits)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Totals */}
        <div className="mt-5 flex justify-end">
          <div className="w-full max-w-[280px] space-y-2">
            <div className="flex justify-between text-[12px] text-slate-500">
              <span>Subtotal</span>
              <span className="invoice-mono text-slate-800">
                {baseUnitsPlain(invoice.subtotalUnits)} {invoice.assetCode}
              </span>
            </div>
            {hasDiscount && (
              <div className="flex justify-between text-[12px] text-slate-500">
                <span>Discount</span>
                <span className="invoice-mono text-slate-800">
                  - {baseUnitsPlain(invoice.discountUnits)} {invoice.assetCode}
                </span>
              </div>
            )}
            {hasTax && (
              <div className="flex justify-between text-[12px] text-slate-500">
                <span>Tax ({(Number(invoice.taxBps) / 100).toFixed(2)}%)</span>
                <span className="invoice-mono text-slate-800">
                  {baseUnitsPlain(invoice.taxUnits)} {invoice.assetCode}
                </span>
              </div>
            )}
            <div className="flex items-center justify-between rounded-xl bg-[#0B1324] px-3.5 py-3 text-white">
              <span className="text-[9.5px] font-bold uppercase tracking-[0.12em] text-slate-300">
                Total due
              </span>
              <span className="invoice-mono text-[16px] font-bold">
                {baseUnitsToDisplay(invoice.totalUnits, invoice.assetCode)}
              </span>
            </div>
          </div>
        </div>

        {/* Payment info */}
        <div className="mt-6 rounded-2xl border border-slate-200 bg-slate-50/70 p-4 sm:p-5">
          <div className="flex flex-wrap items-start justify-between gap-5">
            <div className="min-w-0 flex-1 space-y-2.5">
              <p className="invoice-serif text-[13px] font-bold text-[#0B1324]">
                Payment information
              </p>
              <div className="grid gap-2 text-[11.5px] sm:grid-cols-[130px_1fr]">
                <span className="text-slate-500">Asset / network</span>
                <span className="font-semibold text-slate-900">
                  {invoice.assetCode} on Stellar Testnet
                </span>
                <span className="text-slate-500">Destination wallet</span>
                <span className="invoice-mono break-all text-[10.5px] text-slate-800">
                  {invoice.freelancerWallet || '—'}
                </span>
                <span className="text-slate-500">Payment reference</span>
                <span className="invoice-mono text-slate-800">{invoice.invoiceNumber}</span>
              </div>
              <p className="max-w-md text-[11px] leading-relaxed text-slate-600">
                {invoice.paymentInstructions ||
                  `Send ${invoice.assetCode} on Stellar Testnet to the destination wallet and include memo ${invoice.invoiceNumber}.`}
              </p>
            </div>
            {qr && (
              <div className="flex flex-col items-center">
                <img src={qr} alt="Stellar payment QR code" className="h-24 w-24 rounded-lg border border-slate-200 bg-white p-1" />
                <span className="mt-1 text-[8.5px] uppercase tracking-wider text-slate-400">
                  Scan to pay
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Escrow distinction */}
        {escrow && (
          <div className="mt-4 rounded-2xl border border-sky-200 bg-sky-50/60 p-4">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="flex items-start gap-2.5">
                <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-sky-200 bg-white text-sky-600">
                  <Lock className="h-3.5 w-3.5" />
                </div>
                <div>
                  <p className="invoice-serif text-[12px] font-bold text-[#0B1324]">
                    Linked escrow custody — tracked separately from invoice status
                  </p>
                  <p className="mt-0.5 max-w-xl text-[10.5px] leading-relaxed text-slate-600">
                    Escrow funds are held by the Soroban contract and released per milestone. A
                    funded escrow is secured capital, not automatic invoice payment.
                  </p>
                </div>
              </div>
              <div className="text-right">
                <p className="text-[9px] uppercase tracking-wider text-slate-500">Escrow status</p>
                <p className="text-[11.5px] font-bold text-sky-700">
                  {(escrow.status || 'CREATED').replace(/_/g, ' ')}
                </p>
                <p className="invoice-mono mt-0.5 text-[10.5px] text-slate-600">
                  Secured {baseUnitsToDisplay(escrow.securedAmountUnits, invoice.assetCode)}
                </p>
                <p className="invoice-mono text-[10px] text-slate-500">
                  Released {baseUnitsToDisplay(escrow.releasedAmountUnits, invoice.assetCode)}
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Payment history */}
        {payments.length > 0 && (
          <div className="mt-6">
            <p className="text-[9.5px] font-bold uppercase tracking-[0.12em] text-slate-400">
              Verified payment history
            </p>
            <div className="mt-2 space-y-1.5">
              {payments.map((p) => (
                <div
                  key={p.id || p.txHash}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-[11px]"
                >
                  <span className="flex items-center gap-2 text-slate-700">
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                    {baseUnitsToDisplay(p.amountUnits, p.assetCode)}
                    <span className="text-slate-400">· {formatDate(p.paidAt)}</span>
                  </span>
                  <a
                    href={`https://stellar.expert/explorer/testnet/tx/${p.txHash}`}
                    target="_blank"
                    rel="noreferrer"
                    className="invoice-mono inline-flex items-center gap-1 text-[10px] text-slate-500 hover:text-sky-600"
                  >
                    {shortHash(p.txHash, 6, 5)}
                    <ExternalLink className="h-2.5 w-2.5" />
                  </a>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Footer */}
        <div className="mt-8 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-4 text-[9.5px] text-slate-400">
          <span className="inline-flex items-center gap-1.5">
            <ShieldCheck className="h-3 w-3 text-emerald-600" />
            Generated by InvoicePilot · Non-custodial Stellar invoicing
          </span>
          <span className="invoice-mono">
            {invoice.shareToken ? `Ref ${shortHash(invoice.shareToken, 6, 4)}` : 'Draft document'}
          </span>
        </div>
      </div>
    </div>
  );
}
