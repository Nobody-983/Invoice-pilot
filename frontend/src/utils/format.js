/**
 * Format integer base units (7 decimals on Stellar = 10_000_000 base units per 1.00 token)
 * Never uses floating-point arithmetic for financial persistence.
 */
export const STROOPS_PER_UNIT = 10_000_000n;

export function baseUnitsToDisplay(baseUnits, asset = 'USDC', decimals = 2) {
  const big = typeof baseUnits === 'bigint' ? baseUnits : BigInt(baseUnits || 0);
  const negative = big < 0n;
  const abs = negative ? -big : big;
  const whole = abs / STROOPS_PER_UNIT;
  const frac = abs % STROOPS_PER_UNIT;
  const fracStr = frac.toString().padStart(7, '0').slice(0, decimals);
  const wholeFormatted = whole.toLocaleString('en-US');
  const sign = negative ? '-' : '';
  if (asset === 'USDC' || asset === 'USD') {
    return `${sign}$${wholeFormatted}.${fracStr}`;
  }
  return `${sign}${wholeFormatted}.${fracStr} ${asset}`;
}

export function displayToBaseUnits(amountStr) {
  const cleaned = String(amountStr || '0').replace(/[^0-9.]/g, '');
  if (!cleaned) return '0';
  const [wholePart = '0', fracPart = ''] = cleaned.split('.');
  const paddedFrac = (fracPart + '0000000').slice(0, 7);
  const total = BigInt(wholePart || '0') * STROOPS_PER_UNIT + BigInt(paddedFrac);
  return total.toString();
}

export function baseUnitsToInput(baseUnits) {
  const big = typeof baseUnits === 'bigint' ? baseUnits : BigInt(baseUnits || 0);
  const whole = big / STROOPS_PER_UNIT;
  const frac = big % STROOPS_PER_UNIT;
  if (frac === 0n) return whole.toString();
  return `${whole}.${frac.toString().padStart(7, '0').replace(/0+$/, '')}`;
}

export function baseUnitsPlain(baseUnits) {
  const big = typeof baseUnits === 'bigint' ? baseUnits : BigInt(baseUnits || 0);
  const whole = big / STROOPS_PER_UNIT;
  const frac = big % STROOPS_PER_UNIT;
  const fracStr = frac.toString().padStart(7, '0').slice(0, 2);
  return `${whole.toLocaleString('en-US')}.${fracStr}`;
}

/** Parse a percentage input string (e.g. "7.5") to integer basis points without float math. */
export function parsePercentToBps(value) {
  const cleaned = String(value ?? '').trim();
  if (!cleaned) return 0;
  if (!/^\d+(\.\d{0,2})?$/.test(cleaned)) return NaN;
  const [whole = '0', frac = ''] = cleaned.split('.');
  const bps = BigInt(whole) * 100n + BigInt((frac + '00').slice(0, 2));
  return Number(bps);
}

export function formatDateTime(dateStr) {
  if (!dateStr) return '—';
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return dateStr;
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function shortHash(hash, start = 8, end = 6) {
  if (!hash) return '—';
  if (hash.length <= start + end + 3) return hash;
  return `${hash.slice(0, start)}…${hash.slice(-end)}`;
}

export function truncateAddress(addr, start = 6, end = 5) {
  if (!addr) return 'Not connected';
  if (addr.length <= start + end + 3) return addr;
  return `${addr.slice(0, start)}...${addr.slice(-end)}`;
}

export function formatDate(dateStr) {
  if (!dateStr) return '—';
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

export async function computeSha256Hex(payload) {
  const text = typeof payload === 'string' ? payload : JSON.stringify(payload);
  const bytes = new TextEncoder().encode(text);
  const hashBuffer = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function cn(...classes) {
  return classes.filter(Boolean).join(' ');
}
