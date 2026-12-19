// A pull request: where it stands, and what it belongs to.
import { el } from '../ui/dom.js';
import { ref, skeleton } from '../ui/parts.js';

const TONE = { merged: 'working', 'in review': 'waiting' };

export function pullView({ what }) {
  const pull = what.pull;
  return el('article', { class: 'view' },
    el('header', { class: 'view-head' }, el('div', { class: 'main' }, el('h2', {}, pull.title),
      el('div', { class: 'facts' }, el('span', { class: 'faint' }, '#' + pull.id), el('span', { class: 'pill ' + (TONE[pull.state] ?? '') }, pull.state),
        ref('chat/@' + pull.author, '@' + pull.author), ref('ticket/' + pull.ticket, pull.ticket)))),
    el('div', { class: 'view-body scroll' }, el('div', { class: 'now-line' }, el('b', {}, 'Checks'), 'Placeholder for checks, review and merge state'), skeleton(80, 66, 72, 40)));
}
