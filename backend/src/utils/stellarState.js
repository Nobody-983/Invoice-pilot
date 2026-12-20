/**
 * Helpers for interpreting native values returned by scValToNative for the
 * InvoicePilot escrow contract. Soroban encodes unit enum variants in a few
 * shapes depending on SDK version, so normalize defensively.
 */
export function enumValue(value) {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) {
    if (!value.length) return '';
    return enumValue(value[0]);
  }
  if (value && typeof value === 'object') {
    if (typeof value.tag === 'string') return value.tag;
    if (typeof value.name === 'string') return value.name;
    const values = Object.values(value);
    if (values.length) return enumValue(values[0]);
  }
  return value == null ? '' : String(value);
}

const ESCROW_STATUSES = ['Created', 'Funded', 'Completed'];
const MILESTONE_STATUSES = [
  'Pending',
  'Submitted',
  'RevisionRequested',
  'Approved',
  'Disputed',
  'Resolved',
  'Refunded',
];

function normalizeStatus(value, mapping) {
  const raw = enumValue(value);
  if (/^\d+$/.test(raw)) return mapping[Number(raw)] || raw;
  return raw;
}

export function escrowStatus(state) {
  return normalizeStatus(state?.status, ESCROW_STATUSES);
}

export function milestoneStatus(milestone) {
  return normalizeStatus(milestone?.status, MILESTONE_STATUSES);
}

export function allMilestonesFinal(state) {
  const finalStatuses = new Set(['Approved', 'Resolved', 'Refunded']);
  const milestones = state?.milestones || [];
  return milestones.length > 0 && milestones.every((m) => finalStatuses.has(milestoneStatus(m)));
}

/** Compute released/refunded totals from authoritative on-chain milestones. */
export function computeEscrowTotals(state) {
  let released = 0n;
  let refunded = 0n;
  for (const m of state?.milestones || []) {
    released += BigInt(m?.freelancer_award ?? 0);
    refunded += BigInt(m?.client_award ?? 0);
  }
  return {
    releasedAmountUnits: released.toString(),
    refundedAmountUnits: refunded.toString(),
  };
}

export function normalizeHex(value) {
  if (value instanceof Uint8Array || Buffer.isBuffer(value)) {
    return Buffer.from(value).toString('hex').toLowerCase();
  }
  if (typeof value === 'string') {
    return value.toLowerCase().replace(/^0x/, '');
  }
  return '';
}

export function bytesEqualHex(a, b) {
  return normalizeHex(a) === normalizeHex(b);
}
