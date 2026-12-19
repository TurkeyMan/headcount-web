// A pull request: where it stands, and what it belongs to.
import { el } from '../ui/dom.js';
import { ref, skeleton } from '../ui/parts.js';

const TONE = { merged: 'working', 'in review': 'waiting', open: 'waiting', failed: 'failed' };

export function pullView({ what }) {
  const pull = what.pull;
  return el('article', { class: 'view' },
    el('header', { class: 'view-head' }, el('div', { class: 'main' }, el('h2', {}, pull.title),
      el('div', { class: 'facts' }, el('span', { class: 'faint' }, '#' + pull.id), el('span', { class: 'pill ' + (TONE[pull.state] ?? '') }, pull.state),
        pull.author ? ref('chat/@' + pull.author, '@' + pull.author) : null, pull.ticket ? ref('ticket/' + pull.ticket, pull.ticket) : null, pull.url ? el('span', { class: 'faint truncate' }, pull.url) : null))),
    el('div', { class: 'view-body scroll' }, el('div', { class: 'now-line' }, el('b', {}, 'Checks'), 'Placeholder for checks, review and merge state'), skeleton(80, 66, 72, 40)));
}
