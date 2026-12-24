// Which view shows which kind of thing.
import { el } from '../ui/dom.js';
import { createLifetime } from '../ui/follow.js';
import { articleView } from './article.js';
import { chatView } from './chat.js';
import { costView } from './cost.js';
import { decisionView } from './decision.js';
import { limitsView } from './limits.js';
import { noticesView } from './notice-list.js';
import { pullView } from './pull.js';
import { stoppedView } from './stopped.js';
import { ticketView } from './ticket.js';

const VIEWS = { chat: chatView, ticket: ticketView, article: articleView, decision: decisionView, pull: pullView, notices: noticesView, cost: costView, limits: limitsView, stopped: stoppedView };

/**
 * The element that shows `address`. A view follows what it shows through `life` and so stays current;
 * send the element a "gone" event when it will not be shown again, and it stops following.
 */
export function renderView(address, sample) {
  const what = sample.describe(address), life = createLifetime();
  const element = VIEWS[what.kind]?.({ what, sample, life })
    ?? el('article', { class: 'view' }, el('div', { class: 'view-body' }, el('p', { class: 'quiet' }, `Nothing is known as ${address}.`)));
  element.addEventListener('gone', life.end, { once: true });
  return element;
}
