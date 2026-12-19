// A decision someone is waiting for: the question, who asks, and the choices.
import { el } from '../ui/dom.js';
import { ref } from '../ui/parts.js';

export function decisionView({ what }) {
  const decision = what.decision;
  return el('article', { class: 'view' },
    el('header', { class: 'view-head' }, el('div', { class: 'main' }, el('h2', {}, decision.question),
      el('div', { class: 'facts' }, el('span', { class: 'pill waiting' }, 'Blocked for ' + decision.blocked),
        'Asked by', ref('chat/@' + decision.from, '@' + decision.from), decision.ticket ? ['for', ref('ticket/' + decision.ticket, decision.ticket)] : null))),
    el('div', { class: 'view-body scroll' },
      el('div', { class: 'choices' }, decision.choices.map(choice => el('button', { class: 'button' }, choice))),
      el('p', { class: 'placeholder-note' }, 'Sample decision. Answering is not wired up.')));
}
