// Which view shows which kind of thing.
import { el } from '../ui/dom.js';
import { articleView } from './article.js';
import { chatView } from './chat.js';
import { decisionView } from './decision.js';
import { pullView } from './pull.js';
import { ticketView } from './ticket.js';

const VIEWS = { chat: chatView, ticket: ticketView, article: articleView, decision: decisionView, pull: pullView };

/** The element that shows `address`. */
export function renderView(address, sample) {
  const what = sample.describe(address);
  return VIEWS[what.kind]?.({ what, sample })
    ?? el('article', { class: 'view' }, el('div', { class: 'view-body' }, el('p', { class: 'quiet' }, `Nothing is known as ${address}.`)));
}
