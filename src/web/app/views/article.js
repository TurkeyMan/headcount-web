// A knowledge article, set for reading.
import { el } from '../ui/dom.js';
import { ref, skeleton } from '../ui/parts.js';

export function articleView({ what }) {
  const article = what.article;
  return el('article', { class: 'view' },
    el('header', { class: 'view-head' }, el('div', { class: 'main' }, el('h2', {}, article.title),
      el('div', { class: 'facts' }, article.tags.map(tag => el('span', { class: 'pill' }, tag)), 'Updated ' + article.updated)),
      el('button', { class: 'button' }, 'Edit')),
    el('div', { class: 'view-body scroll' }, el('div', { class: 'article' },
      el('p', {}, 'This is where the article reads as a page: a comfortable measure, plain headings, and references such as ',
        ref('ticket/T-428', 'T-428'), ' or ', ref('kb/review-criteria', 'What a review checks'), ' that open like anything else.'),
      el('h3', {}, 'A section'), skeleton(96, 90, 94, 60),
      el('h3', {}, 'Another section'), skeleton(92, 97, 45))));
}
