import { AppError } from '../middleware/errorHandler.js';

export const STROOPS_PER_UNIT = 10_000_000n;

export function parseUnits(value, field = 'amount') {
  if (typeof value === 'bigint') {
    if (value < 0n) throw new AppError(400, `${field} must be non-negative`);
    return value;
  }
  const str = String(value ?? '').trim();
  if (!/^\d+$/.test(str)) {
    throw new AppError(400, `${field} must be an integer base-unit string`);
  }
  return BigInt(str);
}

/**
 * Pure integer invoice mathematics. No floating point anywhere.
 * line item: quantity (integer) * unitPriceUnits (base units)
 * tax is expressed in basis points (1 bp = 0.01%): tax = floor(subtotal * taxBps / 10000)
 */
export function computeInvoiceTotals({ lineItems, discountUnits = '0', taxBps = 0 }) {
  if (!Array.isArray(lineItems) || lineItems.length === 0) {
    throw new AppError(400, 'At least one line item is required');
  }
  const normalized = [];
  let subtotal = 0n;

  for (const item of lineItems) {
    const description = String(item.description || '').trim();
    if (!description) throw new AppError(400, 'Each line item requires a description');
    const qtyStr = String(item.quantity ?? '').trim();
    if (!/^\d+$/.test(qtyStr) || BigInt(qtyStr) <= 0n) {
      throw new AppError(400, 'Line item quantity must be a positive integer');
    }
    const quantity = BigInt(qtyStr);
    const unitPrice = parseUnits(item.unitPriceUnits, 'unitPriceUnits');
    if (unitPrice <= 0n) {
      throw new AppError(400, 'Line item unit price must be positive');
    }
    const lineTotal = quantity * unitPrice;
    subtotal += lineTotal;
    normalized.push({
      description,
      quantity: quantity.toString(),
      unitPriceUnits: unitPrice.toString(),
      lineTotalUnits: lineTotal.toString(),
    });
  }

  const discount = parseUnits(discountUnits ?? '0', 'discountUnits');
  const bps = Number(taxBps ?? 0);
  if (!Number.isInteger(bps) || bps < 0 || bps > 10000) {
    throw new AppError(400, 'taxBps must be an integer between 0 and 10000');
  }
  if (discount > subtotal) {
    throw new AppError(400, 'Discount cannot exceed the subtotal');
  }
  const taxBase = subtotal - discount;
  const taxUnits = (taxBase * BigInt(bps)) / 10000n;
  const total = taxBase + taxUnits;
  if (total <= 0n) {
    throw new AppError(400, 'Invoice total must be greater than zero');
  }

  return {
    lineItems: normalized,
    subtotalUnits: subtotal.toString(),
    discountUnits: discount.toString(),
    taxBps: bps,
    taxUnits: taxUnits.toString(),
    totalUnits: total.toString(),
  };
}

export function deriveInvoiceStatus({ currentStatus, totalUnits, paidUnits, dueDate }) {
  if (currentStatus === 'CANCELLED') return 'CANCELLED';
  if (currentStatus === 'DRAFT') return 'DRAFT';
  const total = BigInt(totalUnits);
  const paid = BigInt(paidUnits || 0);
  if (paid >= total) return 'PAID';
  if (paid > 0n) {
    return 'PARTIALLY_PAID';
  }
  const due = new Date(dueDate).getTime();
  if (Number.isFinite(due) && due < Date.now()) return 'OVERDUE';
  if (currentStatus === 'OVERDUE') return 'VIEWED';
  return currentStatus === 'VIEWED' ? 'VIEWED' : 'SENT';
}

export function formatBaseUnits(baseUnits, assetCode, decimals = 2) {
  const big = BigInt(baseUnits || 0);
  const negative = big < 0n;
  const abs = negative ? -big : big;
  const whole = abs / STROOPS_PER_UNIT;
  const frac = abs % STROOPS_PER_UNIT;
  const fracStr = frac.toString().padStart(7, '0').slice(0, decimals);
  const wholeStr = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${negative ? '-' : ''}${wholeStr}.${fracStr}${assetCode === 'USDC' ? ' USDC' : ` ${assetCode}`}`;
}

export function formatBaseUnitsPlain(baseUnits) {
  const big = BigInt(baseUnits || 0);
  const whole = big / STROOPS_PER_UNIT;
  const frac = big % STROOPS_PER_UNIT;
  if (frac === 0n) return whole.toString();
  const fracStr = frac.toString().padStart(7, '0').replace(/0+$/, '');
  return `${whole}.${fracStr}`;
}

/**
 * Verify a classic Stellar payment operation matches the invoice payment
 * expectations. Exported for unit tests; used by stellarService.
 */
export function findMatchingPaymentOperation(operations, expected) {
  const wantAmount = BigInt(expected.amountUnits);
  for (const op of operations || []) {
    if (op.type !== 'payment') continue;
    if (expected.destination && op.to !== expected.destination) continue;
    if (expected.assetCode === 'XLM') {
      if (op.asset_type !== 'native') continue;
    } else {
      if (op.asset_type === 'native' || op.asset_code !== expected.assetCode) continue;
    }
    // Horizon op.amount is a decimal string; convert exactly without float math
    const opUnits = decimalStringToBaseUnits(op.amount);
    if (opUnits >= wantAmount) {
      return { operation: op, amountUnits: opUnits.toString() };
    }
  }
  return null;
}

export function decimalStringToBaseUnits(decimal) {
  const cleaned = String(decimal || '0').trim();
  if (!/^\d+(\.\d+)?$/.test(cleaned)) return 0n;
  const [whole, frac = ''] = cleaned.split('.');
  const padded = (frac + '0000000').slice(0, 7);
  return BigInt(whole) * STROOPS_PER_UNIT + BigInt(padded || '0');
}
