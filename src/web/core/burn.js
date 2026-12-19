// Cost and token figures as text. Estimates stay labelled as estimates, and each class of cost is kept apart.

/** Money where unknown is never shown as zero: "unknown", "$0", "<$0.01", "$12.34", "$1,234". */
export const burnUsd = v => v == null ? 'unknown' : v === 0 ? '$0' : Math.abs(v) < 0.01 ? '<$0.01' : '$' + (Math.abs(v) < 100 ? v.toFixed(2) : Math.round(v).toLocaleString());
/** A count in at most a few characters: "950", "1.2k", "34M", "1.5B". */
export const compactCount = v => v == null ? 'unknown' : v < 1000 ? String(Math.round(v)) : v < 1e6 ? (v / 1e3).toFixed(v < 1e4 ? 1 : 0) + 'k' : v < 1e9 ? (v / 1e6).toFixed(v < 1e7 ? 1 : 0) + 'M' : (v / 1e9).toFixed(1) + 'B';
export const tokenSum = t => [t.input, t.output, t.cache_read, t.cache_write].every(x => x == null) ? null : (t.input || 0) + (t.output || 0) + (t.cache_read || 0) + (t.cache_write || 0);
/** Antigravity's plan estimate: fully estimated turns only; partial and unestimated turns are never in the figure. */
export const agyHeadline = a => a.estimated_turns
  ? `Antigravity ≈${burnUsd(a.usd)} plan estimate, estimated for ${a.estimated_turns} of ${a.turns} turns`
  : `Antigravity plan estimate unavailable (${a.turns} turn${a.turns === 1 ? '' : 's'})`;
/** Codex and Antigravity estimates together (both hypothetical), or null when neither has a figure. */
export const estimateUsd = t => [t.codex_estimate.usd, t.agy_estimate?.usd].every(x => x == null) ? null : (t.codex_estimate.usd || 0) + (t.agy_estimate?.usd || 0);
export const claudeUsd = c => [c.api_key, c.signin, c.unknown].every(x => x.usd == null) ? null : (c.api_key.usd || 0) + (c.signin.usd || 0) + (c.unknown.usd || 0);
/** The label of a time bucket, as coarse as the bucket is long (in seconds). */
export const bucketLabel = (iso, bucket) => {
  const d = new Date(iso);
  return bucket >= 86400 ? d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: bucket > 7 * 86400 ? '2-digit' : undefined })
    : d.toLocaleString(undefined, { month: bucket >= 6 * 3600 ? 'short' : undefined, day: bucket >= 6 * 3600 ? 'numeric' : undefined, hour: '2-digit', minute: '2-digit' });
};

/** The cost of a totals record as one line of text, each class kept apart. */
export function costLine(t) {
  const parts = [];
  if (t.claude.turns) parts.push(`Claude ${burnUsd(claudeUsd(t.claude))} SDK estimate`);
  if (t.codex_estimate.turns) parts.push(`Codex ≈${burnUsd(t.codex_estimate.usd)} estimate (${t.codex_estimate.covered_turns}/${t.codex_estimate.turns} turns)`);
  const a = t.agy_estimate;
  if (a?.turns) parts.push(agyHeadline(a));
  for (const o of t.other_reported) parts.push(`${o.runtime} ${burnUsd(o.usd)} reported`);
  return parts.length ? parts.join(' · ') : t.turns ? 'cost unknown' : 'no turns';
}
