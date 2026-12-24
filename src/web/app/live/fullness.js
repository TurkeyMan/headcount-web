// How full the limits of a model account were each time they reset, from what Serve saw of them.
import { burnUsd, compactCount, tokenSum } from '../../core/burn.js';
import { resetsAt } from '../../core/format.js';
import { apart } from './spend.js';

const percent = n => n == null ? 'unknown' : Math.round(n) + '%';
const day = at => new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

/** What ran in a period, in words. Several limits of an account cover the same turns, so these are not added up. */
function ranIn(spend) {
  if (!spend?.turns) return { turns: '0', cost: '', tokens: '' };
  const { api_estimate: api, plan_estimate: plan } = spend, guess = api?.usd ?? plan?.usd ?? null;
  const untold = (spend.unknown_cost_turns ?? 0) - (api?.usd != null ? api.covered_turns : plan?.usd != null ? plan.estimated_turns : 0), cost = apart(spend.cost_usd, guess);
  return { turns: spend.turns.toLocaleString(), cost: untold > 0 && cost !== 'unknown' ? `${cost}, ${untold.toLocaleString()} ${untold === 1 ? 'turn' : 'turns'} unknown` : cost, tokens: compactCount(tokenSum({ input: spend.tokens_in, output: spend.tokens_out, cache_read: spend.cache_read, cache_write: spend.cache_write })) };
}

/**
 * The history of one account as the view of it draws: { name, plan, windows: [{ label, now, usual, series, points, says, rows,
 * months, more }] }. Each point is one time the limit reset, the oldest first, and how full it was just before.
 */
export const fullnessOf = history => {
  const plan = history.plan_estimate?.['30d'];
  return {
    name: history.account,
    plan: plan?.estimated_turns ? `About ${burnUsd(plan.usd)} of its plan was used in the last 30 days, as far as that could be worked out.` : null,
    windows: history.windows.map(one => ({
      label: one.label,
      now: history.archived ? null : [`${percent(one.used_pct)} used now`, resetsAt(one.resets_at)].filter(Boolean).join(', '),
      usual: one.periods ? one.periods === 1 ? `${percent(100 - one.waste_pct)} used the one time it reset.` : `${percent(100 - one.waste_pct)} used on average when it reset, over ${one.periods.toLocaleString()} times.` : null,
      series: [{ key: 'used', label: 'Used', colour: 'chart-blue' }], says: percent,
      points: one.resets.toReversed().map(reset => ({ label: new Date(reset.detected_at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }), short: day(reset.detected_at),
        values: { used: reset.previous_used_pct }, note: reset.timing === 'early' ? 'It reset before its time' : undefined })),
      rows: one.resets.map(reset => { const ran = history.archived ? { turns: 'unknown', cost: 'unknown', tokens: 'unknown' } : ranIn(reset.spend); return [new Date(reset.detected_at).toLocaleString() + (reset.timing === 'early' ? ', before its time' : ''), percent(reset.previous_used_pct), ran.turns, ran.cost, ran.tokens]; }),
      months: one.months.toReversed().map(month => [new Date(month.month + '-01T00:00:00Z').toLocaleDateString(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' }), percent(100 - month.waste_pct), month.periods.toLocaleString()]),
      more: one.periods > one.resets.length ? `The latest ${one.resets.length} of ${one.periods.toLocaleString()} are shown.` : null,
    })),
  };
};
