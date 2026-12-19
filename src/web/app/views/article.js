// A knowledge article, set for reading. The view follows the article, so an edit elsewhere shows.
import { el, fill } from '../ui/dom.js';
import { skeleton } from '../ui/parts.js';
import { prose } from '../ui/prose.js';

export function articleView({ what, sample, life }) {
  const source = sample.watch.article(what.article.slug), root = el('article', { class: 'view' });
  const labelOf = reference => reference.startsWith('kb:') ? sample.describe(sample.addressOfRef(reference)).title : reference;
  const draw = () => {
    const article = source.value, scrolled = root.querySelector('.view-body')?.scrollTop ?? 0;
    fill(root,
      el('header', { class: 'view-head' }, el('div', { class: 'main' }, el('h2', {}, article?.title ?? what.article.title),
        el('div', { class: 'facts' }, (article?.tags ?? what.article.tags).map(tag => el('span', { class: 'pill' }, tag)),
          article?.updated ? 'Updated ' + article.updated : null, article?.by ? ['by', el('span', { class: 'ref', role: 'link', tabindex: '0', dataset: { address: 'chat/@' + article.by } }, '@' + article.by)] : null))),
      el('div', { class: 'view-body scroll' }, el('div', { class: 'article prose' },
        source.error && !article ? el('p', { class: 'quiet' }, 'Could not read this article: ' + source.error.message) : !article ? skeleton(96, 90, 94, 60)
          : prose(article.body, sample.addressOfRef, labelOf))));
    root.querySelector('.view-body').scrollTop = scrolled;
  };
  life.follow(source, draw);
  draw();
  return root;
}
