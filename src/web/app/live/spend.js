// What work has cost, in words. Some programs report money for each turn, others only tokens; what is missing is said.
import { burnUsd, claudeUsd, compactCount, tokenSum } from '../../core/burn.js';

export const count = n => n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? Math.round(n / 1e3) + 'k' : String(n ?? 0);
export const money = n => '$' + n.toFixed(n > 0 && n < 0.1 ? 4 : 2);

/** A sum of turns as Serve gives it, as { says, more }: a few words, and the whole of it. Null where nothing was spent yet. */
export function spendOf(sum) {
  if (!sum?.turns) return null;
  const { turns, unpriced = 0, uncounted = 0, api_estimate: guess } = sum, about = sum.estimate ? '≈ ' : '';
  const tokens = turns > uncounted ? `${count(sum.tokens_in)} tokens in, ${count(sum.tokens_out)} out` : null;
  return {
    says: about + (turns > unpriced ? money(sum.cost_usd) : tokens ?? `${turns} ${turns === 1 ? 'turn' : 'turns'}`),
    more: [`${turns} ${turns === 1 ? 'turn' : 'turns'}`, tokens && `${tokens}, ${count((sum.cache_read ?? 0) + (sum.cache_write ?? 0))} from or to the cache`,
      sum.estimate && 'A turn that several chats woke is shared evenly between them',
      unpriced && `${unpriced} of them told no price` + (guess?.usd != null ? `; at API prices, ${guess.covered_turns} of those would come to about ${money(guess.usd)}` : ''),
      uncounted && `${uncounted} of them told no tokens`].filter(Boolean).join('.\n') + '.',
  };
}

/** What `burn` of the core is asked for, by what the cost is of: "all" the company, "P:web", "@riley", "T-12" or "S-7". */
export const burnScope = of => of === 'all' ? { scope: 'company' } : of.startsWith('P:') ? { scope: 'project', id: of.slice(2) } : of[0] === '@' ? { scope: 'staff', id: of.slice(1) }
  : { scope: of.startsWith('S-') ? 'session' : 'ticket', id: of };

const plural = (n, word) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;
const about = usd => usd == null ? 'unknown' : '≈ ' + burnUsd(usd);
/** Money told and money estimated, side by side: they are not the same, so they are not added up. */
export const apart = (told, guess) => guess == null ? burnUsd(told) : told == null ? about(guess) : `${burnUsd(told)} + ${about(guess)}`;
const known = (...sums) => sums.every(one => one == null) ? null : sums.reduce((all, one) => all + (one ?? 0), 0);

/** Whose money Claude's was: spent on a key, covered by a plan, or not known. */
function basisOf({ api_key: key, signin, unknown }) {
  const parts = [[key, 'on an API key'], [signin, 'covered by a plan'], [unknown, 'on an account no longer known']].filter(([one]) => one.turns);
  const says = parts.length === 1 ? parts[0][1] : parts.filter(([one]) => one.usd != null).map(([one, how]) => `${burnUsd(one.usd)} ${how}`).join(', ');
  return says && says[0].toUpperCase() + says.slice(1);
}

/** The name of a stretch of time in a chart, in full and short. Those of a day or more begin at midnight UTC, and are named by that day. */
function stretch(iso, seconds) {
  const at = new Date(iso), day = { month: 'short', day: 'numeric' }, time = { hour: '2-digit', minute: '2-digit' };
  if (seconds >= 86400) {
    const named = at.toLocaleDateString(undefined, { ...day, timeZone: 'UTC' });
    return { label: seconds === 86400 ? named : `${seconds / 86400} days from ${named}`, short: named };
  }
  const end = new Date(at.getTime() + seconds * 1000).toLocaleTimeString(undefined, time);
  return { label: `${at.toLocaleDateString(undefined, day)}, ${at.toLocaleTimeString(undefined, time)} to ${end}`, short: seconds > 3600 ? at.toLocaleDateString(undefined, day) : at.toLocaleTimeString(undefined, time) };
}

const TABLES = { project: ['By project', 'Project'], staff: ['By person', 'Person'], ticket: ['By ticket', 'Ticket'] };
const SHOWN = 25;   // the most rows Serve gives of a kind

/**
 * What the core's `burn` gives, as the cost view draws it: { of, name, opens, turns, money, tokens, tables, notes }. `money`
 * and `tokens` are each { whole, series, points, says, untold }, as ui/columns.js takes them; tables are [{ title, each,
 * rows: [{ name, cost, money, more, tokens, turns }], cut }], `cost` being the address of that row's own cost.
 */
export function costOf(burn, addressOfRef) {
  const { totals, bucket_s: seconds } = burn, { claude, codex_estimate: codex, agy_estimate: agy, tokens } = totals, { kind, ref, label } = burn.scope;
  const other = known(...totals.other_reported.map(one => one.usd)), guessed = codex.usd != null || agy?.usd != null;
  const part = (spent, of) => spent < of ? `, for ${spent} of ${plural(of, 'turn')}` : '';
  const money = [
    claude.turns && { key: 'claude', label: 'Claude', colour: 'chart-orange', whole: burnUsd(claudeUsd(claude)), note: basisOf(claude) },
    codex.turns && { key: 'codex', label: 'Codex', colour: 'chart-green', says: about, whole: about(codex.usd), note: 'At API prices' + part(codex.covered_turns, codex.turns) },
    agy?.turns && { key: 'agy', label: 'Antigravity', colour: 'chart-blue', says: about, whole: about(agy.usd), note: 'Its share of the plan' + part(agy.estimated_turns, agy.turns) },
    other != null && { key: 'other', label: totals.other_reported.map(one => one.runtime).join(', '), colour: 'chart-grey', whole: burnUsd(other), note: totals.other_reported.length === 1 ? 'As it told it' : 'As they told it' },
  ].filter(Boolean);
  // What the sum is made of. Money spent, covered by a plan and estimated are three things; a sum of several says so.
  const made = [[claude.api_key.usd, 'spent on an API key'], [claude.signin.usd, 'covered by a plan'], [claude.unknown.usd, 'on an account no longer known'], [codex.usd, 'estimated at API prices'],
    [agy?.usd, 'estimated from the plan of Antigravity'], [other, 'told by ' + totals.other_reported.map(one => one.runtime).join(', ')]].filter(([usd]) => usd != null).map(([, how]) => how);
  const kinds = [['input', 'Input', 'chart-blue'], ['output', 'Output', 'chart-orange'], ['cache_read', 'From the cache', 'chart-green'], ['cache_write', 'To the cache', 'chart-yellow']]
    .map(([key, name, colour]) => ({ key, label: name, colour, whole: compactCount(tokens[key]) }));
  const spent = known(claudeUsd(claude), codex.usd, agy?.usd, other), uncounted = totals.turns - tokens.counted_turns;
  const points = burn.series.map(one => {
    const claudes = known(one.claude_api_key_usd, one.claude_signin_usd, one.claude_unknown_usd);
    return { ...stretch(one.t, seconds), turns: one.turns, tokens: one.tokens, note: plural(one.turns, 'turn') + (one.unpriced_turns ? `, ${one.unpriced_turns} told no price` : ''),
      // One that ran and told nothing is not known; one that did not run is left out.
      money: { claude: claudes ?? undefined, codex: one.codex_turns ? one.codex_estimate_usd : undefined, agy: one.agy_turns ? one.agy_estimate_usd : undefined, other: one.other_reported_usd ?? undefined } };
  });
  return {
    of: kind === 'company' ? null : label, turns: totals.turns,
    opens: kind === 'ticket' ? { address: addressOfRef(ref), says: 'Open the ticket' } : kind === 'staff' ? { address: addressOfRef(ref), says: 'Open the chat' } : null,
    money: { whole: guessed ? about(spent) : burnUsd(spent), about: made.length > 1 ? 'A mixed total: ' + made.join(', ') : made[0] ?? 'No price was told', says: burnUsd, series: money,
      points: points.map(({ label, short, note, money }) => ({ label, short, note, values: money })),
      untold: totals.unpriced_turns ? `${totals.unpriced_turns.toLocaleString()} of ${plural(totals.turns, 'turn')} told no price and could not be estimated, so it cost more than this.` : null },
    tokens: { whole: compactCount(tokenSum(tokens)), about: 'tokens', says: compactCount, series: kinds,
      points: points.map(({ label, short, turns, tokens }) => ({ label, short, note: plural(turns, 'turn'), values: turns ? { input: tokens.input, output: tokens.output, cache_read: tokens.cache_read, cache_write: tokens.cache_write } : {} })),
      untold: uncounted ? `${uncounted.toLocaleString()} of ${plural(totals.turns, 'turn')} told no tokens, so there were more than this.` : null },
    tables: burn.breakdowns.filter(one => one.rows.length).map(({ by, rows }) => ({ title: TABLES[by][0], each: TABLES[by][1], cut: rows.length >= SHOWN ? `The ${SHOWN} that used the most tokens.` : null,
      rows: rows.map(row => {
        const guess = known(row.codex_estimate_usd, row.agy_estimate_usd), told = row.claude_sdk_usd;
        return { name: row.label, cost: row.ref ? 'cost/' + row.ref : null, money: apart(told, guess), turns: row.turns, tokens: compactCount(row.tokens),
          more: [row.claude_sdk_usd != null && `Claude ${burnUsd(row.claude_sdk_usd)}`, row.codex_turns && `Codex ${about(row.codex_estimate_usd)}`, row.agy_turns && `Antigravity ${about(row.agy_estimate_usd)}`].filter(Boolean).join('\n') || null };
      }) })),
    notes: [
      made.length > 1 && 'The total adds up money that was spent, that a plan covered and that is estimated, so it is no bill. The parts beside it say how much is of each. In the tables, ≈ is before what is estimated.',
      claude.turns && 'What Claude cost is the estimate of its own program, at API prices. On an API key that is money spent; on a sign-in the plan covers it.',
      codex.turns && 'Codex tells its tokens and no price. Its figure is what they would come to at API prices; it is not a bill.',
      agy?.turns && 'Antigravity tells no price either. Its figure is the part of the plan that was used, where that could be worked out.',
      ['company', 'project'].includes(kind) && 'A turn counts for the ticket it was on, and for the project that ticket is in now. A turn on no ticket is in no project.',
      'A turn is counted when it ends. Days are those of UTC.',
      burn.unavailable.length && `Nothing is known of what these accounts cost: ${burn.unavailable.map(one => one.account).join(', ')}.`,
    ].filter(Boolean),
  };
}
