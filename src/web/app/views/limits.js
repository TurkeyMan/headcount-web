// How the limits of the model accounts were used over time: how full each was whenever it reset. What was left by then
// was paid for and not used.
import { columns, table } from '../ui/columns.js';
import { el, fill } from '../ui/dom.js';
import { skeleton } from '../ui/parts.js';

let chosen = null;   // the account last looked at: the next view opened starts at the same

export function limitsView({ sample, life }) {
  const root = el('article', { class: 'view limits-view' }), body = el('div', { class: 'view-body scroll' }), gone = sample.watch.goneAccounts();
  let source = null, stop = null, of = null;
  const pick = el('select', { class: 'field', 'aria-label': 'Account', onchange: () => { chosen = pick.value; read(); } });
  // An account that was deleted is known by its name alone, and another may have that name by now.
  const names = () => [...sample.accounts.map(one => ({ value: one.name, label: one.name })), ...(gone.value ?? []).map(one => ({ value: 'gone:' + one.name, label: one.name + ' (deleted)' }))];
  const now = () => of?.startsWith('gone:') ? gone.value?.find(one => 'gone:' + one.name === of) : source?.value;
  const draw = () => {
    const offered = names(), said = JSON.stringify(offered);
    if (pick.dataset.of !== said) { pick.dataset.of = said; fill(pick, offered.map(one => el('option', { value: one.value }, one.label))); }
    const wanted = offered.some(one => one.value === chosen) ? chosen : offered[0]?.value ?? null;
    pick.value = wanted ?? ''; pick.hidden = !offered.length;
    if (wanted !== of) return void read();
    // Where a bar at the foot of the list shows the part of a limit one model used, it is said here in words.
    const partOf = label => (w => w?.part ? `${w.part.name} used about ${w.part.used}% of the limit, other models ${w.used - w.part.used}%.` : null)(sample.accounts.find(one => one.name === of)?.windows.find(w => w.label === label));
    const shown = now(), error = source?.error ?? null, open = new Set([...body.querySelectorAll('details[open]')].map(one => one.dataset.of)), top = body.scrollTop;
    fill(body, !offered.length ? el('p', { class: 'quiet' }, 'There is no model account yet. They are added in the settings.')
      : !shown ? error ? el('p', { class: 'quiet' }, 'This could not be read: ' + error.message) : skeleton(40, 90, 90, 60)
      : el('div', { class: 'measured' }, error ? el('p', { class: 'refused', role: 'alert' }, 'Not up to date: ' + error.message) : null, shown.plan ? el('p', { class: 'quiet' }, shown.plan) : null,
        !shown.windows.length ? el('p', { class: 'quiet' }, 'Nothing is known of its limits yet.') : shown.windows.map(one => el('section', { class: 'limit' },
          el('h3', {}, one.label), el('p', { class: 'quiet' }, [one.now && one.now + '.', one.now && partOf(one.label), one.usual ?? 'It has not been seen to reset yet.'].filter(Boolean).join(' ')),
          one.points.length ? [columns({ series: one.series, points: one.points, says: one.says, top: 100, about: `${one.label} of ${shown.name}: how full it was each time it reset` }),
            el('details', { class: 'fold numbers', dataset: { of: one.label }, open: open.has(one.label) }, el('summary', {}, 'The numbers'),
              one.months.length > 1 ? table(['Month', 'Used on average', 'Times'], one.months) : null,
              table(['Reset', 'Used by then', 'Turns', 'Cost', 'Tokens'], one.rows), one.more ? el('p', { class: 'faint' }, one.more) : null)] : null)),
        shown.windows.some(one => one.points.length) ? el('p', { class: 'faint' }, 'Each column is how full the limit was at the last look before it reset; what was used after that look is not in it. ≈ is before money that is estimated and not told. The limits of an account cover the same turns.') : null));
    body.scrollTop = top;
  };
  const read = () => {
    stop?.(); stop = source = null;
    of = names().some(one => one.value === chosen) ? chosen : names()[0]?.value ?? null;
    if (of && !of.startsWith('gone:')) { source = sample.watch.fullness(of); stop = source.subscribe(draw); }
    draw();
  };
  life.until(() => stop?.());
  root.append(el('header', { class: 'view-head' }, el('div', { class: 'main' }, el('h2', {}, 'Limits over time'), el('div', { class: 'facts' }, 'How much of each limit was used by the time it reset')), pick), body);
  life.follow(gone, draw); life.follow(sample.revision, draw);
  read();
  return root;
}
