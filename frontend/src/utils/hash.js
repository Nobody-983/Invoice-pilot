/**
 * Browser equivalent of backend canonicalSha256 (sorted-key JSON + SHA-256 hex).
 * Used to compute the deliverable evidence hash before signing submit_milestone.
 */
function sortKeys(val) {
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
}

export async function canonicalSha256(obj) {
  const json = JSON.stringify(sortKeys(obj));
  const bytes = new TextEncoder().encode(json);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}
