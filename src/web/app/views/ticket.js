// A ticket: what is true now first, the rest folded below.
import { el } from '../ui/dom.js';
import { ref, skeleton } from '../ui/parts.js';

const TONE = { 'in progress': 'working', blocked: 'failed', review: 'waiting' };

export function ticketView({ what }) {
  const ticket = what.ticket;
  const fold = (title, open, ...content) => el('details', { class: 'fold', open }, el('summary', {}, title), content);
  return el('article', { class: 'view' },
    el('header', { class: 'view-head' }, el('div', { class: 'main' }, el('h2', {}, ticket.title),
      el('div', { class: 'facts' }, el('span', { class: 'faint' }, ticket.id), el('span', { class: 'pill ' + (TONE[ticket.status] ?? '') }, ticket.status),
        ticket.assignee ? ref('chat/@' + ticket.assignee, '@' + ticket.assignee) : el('span', {}, 'Unassigned'), el('span', {}, ticket.project)))),
    el('div', { class: 'view-body scroll' },
      el('div', { class: 'now-line' }, el('b', {}, 'Now'), ticket.now),
      fold('Checklist', true, skeleton(62, 78, 50, 70)),
      fold('Discussion', false, skeleton(85, 64, 72)),
      fold('Review', false, skeleton(40, 58)),
      fold('History', false, skeleton(52, 46, 60))));
}
