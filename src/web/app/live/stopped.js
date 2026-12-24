// Where work is stopped and why agents stopped, from what Serve counts of the notes they leave.
import { ago } from '../../core/format.js';

// In the order they stand in a chart, with the words for each. One that is not known here goes by the name Serve gives it.
const REASONS = { waiting: ['Waiting on someone', 'chart-blue'], blocked: ['Blocked', 'chart-orange'], done: ['Nothing left to do', 'chart-green'], 'needs-human': ['Needs a person', 'chart-yellow'], other: ['Something else', 'chart-grey'] };
const WEEKS = 26, WEEK = 7 * 86_400_000;

const bare = handle => handle ? handle.replace(/^@/, '') : null;

/**
 * { blocked: [{ ticket, title, why, asks, assignee, since }], silent: [{ who, ticket, title, told, since }], asked, unanswered,
 * weeks: { series, points, says }, reasons: [[name, last 7 days, in all]], others: the same of what was written in their own words }.
 */
export function stoppedOf(given) {
  const order = [...Object.keys(REASONS), ...given.categories.map(one => one.category).filter(one => !REASONS[one])], known = new Set(given.categories.map(one => one.category));
  const series = order.filter(one => known.has(one)).map(key => ({ key, label: REASONS[key]?.[0] ?? key, colour: REASONS[key]?.[1] ?? 'chart-grey' }));
  // A week in which nobody stopped is not among those given, and stands as an empty one.
  const weeks = new Map(given.weekly.map(one => [Date.parse(one.week + 'T00:00:00Z'), one.counts])), last = Math.max(...weeks.keys()), first = Math.max(Math.min(...weeks.keys()), last - (WEEKS - 1) * WEEK), points = [];
  for (let at = first; at <= last; at += WEEK) {
    const named = new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
    points.push({ label: 'Week of ' + named, short: named, values: Object.fromEntries((weeks.get(at) ?? []).filter(one => one.count).map(one => [one.category, one.count])) });
  }
  const count = key => given.counts.find(one => one.category === key) ?? { week: 0, total: 0 }, number = n => (n ?? 0).toLocaleString();
  return {
    blocked: given.blocked.map(one => ({ ticket: one.ticket, title: one.title, why: one.reason || one.now || null, asks: one.resolve || null, assignee: bare(one.assignee), since: ago(one.since) })),
    silent: given.silent.map(one => ({ who: bare(one.who), ticket: one.ticket, title: one.title, told: bare(one.owner), since: ago(one.since) })),
    asked: given.nudges, unanswered: given.silents,
    weeks: { series, points, says: n => Math.round(n).toLocaleString() },
    reasons: series.map(one => [one.label, number(count(one.key).week), number(count(one.key).total)]),
    others: given.otherReasons.map(one => [one.reason, number(one.week), number(one.total)]),
  };
}
