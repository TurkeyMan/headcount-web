// Short display forms of times, counts and money.

/** A clock time, with the date in front when it is not today. */
export function when(iso) {
  const date = new Date(iso), today = new Date().toDateString() === date.toDateString();
  return (today ? '' : date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + ' ') +
    date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

/** How long ago something happened: "just now", "5 min ago", "3 h ago", "2 d ago". */
export function ago(at) {
  if (!at) return '';
  const minutes = Math.round((Date.now() - Date.parse(at)) / 60000);
  return minutes < 1 ? 'just now' : minutes < 60 ? minutes + ' min ago' : minutes < 1440 ? Math.round(minutes / 60) + ' h ago' : Math.round(minutes / 1440) + ' d ago';
}

/** How long until a usage limit resets. */
export function until(at) {
  if (!at) return '';
  const minutes = Math.round((Date.parse(at) - Date.now()) / 60000);
  return minutes <= 0 ? 'resetting' : minutes < 60 ? `resets in ${minutes} min` : minutes < 1440 ? `resets in ${Math.round(minutes / 60)} h` : `resets in ${Math.round(minutes / 1440)} d`;
}

/** When a usage limit resets: at a time today, tomorrow at a time, or on a date. */
export function resetsAt(at, now = Date.now()) {
  if (!at) return '';
  const then = new Date(at);
  if (then <= now) return 'resetting';
  const day = date => new Date(date).toDateString(), next = new Date(now);
  next.setDate(next.getDate() + 1);
  const time = then.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  return day(then) === day(now) ? 'resets at ' + time : day(then) === day(next) ? 'resets tomorrow at ' + time
    : `resets ${then.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })} at ${time}`;
}

/** A token count: "?", "950", "12k", "3.4M". */
export const tokens = n => n == null ? '?' : n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? Math.round(n / 1e3) + 'k' : String(n);

/** US dollars, with four decimals below one dollar. */
export const usd = n => '$' + n.toFixed(n < 1 ? 4 : 2);

/** The trimmed, non-empty parts of a comma-separated field. */
export const commaList = text => text.split(',').map(part => part.trim()).filter(Boolean);
