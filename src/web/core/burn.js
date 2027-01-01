// Cost and token figures as text.

/** Money where unknown is never shown as zero: "unknown", "$0", "<$0.01", "$12.34", "$1,234". */
export const burnUsd = v => v == null ? 'unknown' : v === 0 ? '$0' : Math.abs(v) < 0.01 ? '<$0.01' : '$' + (Math.abs(v) < 100 ? v.toFixed(2) : Math.round(v).toLocaleString());
/** A count in at most a few characters: "950", "1.2k", "34M", "1.5B". */
export const compactCount = v => v == null ? 'unknown' : v < 1000 ? String(Math.round(v)) : v < 1e6 ? (v / 1e3).toFixed(v < 1e4 ? 1 : 0) + 'k' : v < 1e9 ? (v / 1e6).toFixed(v < 1e7 ? 1 : 0) + 'M' : (v / 1e9).toFixed(1) + 'B';
export const tokenSum = t => [t.input, t.output, t.cache_read, t.cache_write].every(x => x == null) ? null : (t.input || 0) + (t.output || 0) + (t.cache_read || 0) + (t.cache_write || 0);
export const claudeUsd = c => [c.api_key, c.signin, c.unknown].every(x => x.usd == null) ? null : (c.api_key.usd || 0) + (c.signin.usd || 0) + (c.unknown.usd || 0);
