import crypto from 'crypto';

/**
 * Compute deterministic SHA-256 hex digest for agreements & deliverables.
 */
export function canonicalSha256(obj) {
  const sortKeys = (val) => {
    if (Array.isArray(val)) return val.map(sortKeys);
    if (val && typeof val === 'object') {
      return Object.keys(val)
        .sort()
        .reduce((acc, k) => {
          acc[k] = sortKeys(val[k]);
          return acc;
        }, {});
    }
    return val;
  };
  const json = JSON.stringify(sortKeys(obj));
  return crypto.createHash('sha256').update(json).digest('hex');
}
