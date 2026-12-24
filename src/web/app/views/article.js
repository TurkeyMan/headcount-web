// A knowledge article, set for reading. The view follows the article, so an edit elsewhere shows; an earlier version that
// was chosen stays until the reader goes back to the latest.
import { showArchive, showArticle, showVersions } from '../shell/article-forms.js';
import { el, fill } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { showMenu } from '../ui/menu.js';
import { ref, skeleton } from '../ui/parts.js';
import { prose } from '../ui/prose.js';

export function articleView({ what, sample, life }) {
  const slug = what.article.slug, source = sample.watch.article(slug), root = el('article', { class: 'view' });
  const labelOf = reference => reference.startsWith('kb:') ? sample.describe(sample.addressOfRef(reference)).title : reference;
  let old = null, wanted = null;   // the earlier version read, and the one that was asked for last
  const look = version => {
    old = null; wanted = version; draw();
    if (version) sample.articleWork.read(slug, version).then(read => { if (wanted === version) { old = read; draw(); } }, error => { if (wanted === version) { wanted = null; draw(`Version ${version} could not be read: ${error.message}`); } });
  };
  const draw = says => {
    const now = source.value, article = wanted ? old : now, work = sample.articleWork && now, scrolled = root.querySelector('.view-body')?.scrollTop ?? 0;
    const latest = el('button', { class: 'link', onclick: () => look(null) }, 'Back to the latest');
    fill(root,
      el('header', { class: 'view-head' }, el('div', { class: 'main' }, el('h2', {}, article?.title ?? what.article.title),
        el('div', { class: 'facts' }, (now?.tags ?? what.article.tags).map(tag => el('span', { class: 'pill' }, tag)),
          now?.updated ? 'Updated ' + now.updated : null, now?.by ? [' by ', ref('chat/@' + now.by, '@' + now.by)] : null)),
        work ? [el('button', { class: 'button', onclick: () => showArticle(sample, { ...now, slug }) }, 'Change…'),
          el('button', { class: 'icon-button', 'aria-label': 'More for this article', title: 'More for this article', 'aria-haspopup': 'menu', onclick: event => {
            const at = event.currentTarget.getBoundingClientRect();
            showMenu(at.left, at.bottom + 4, [{ label: 'Earlier versions…', disabled: !(now.version > 1), run: () => showVersions(sample, { slug }, look) }, { label: 'Archive…', disabled: now.archived, run: () => showArchive(sample, { slug, title: now.title }) }]);
          } }, icon('more'))] : null),
      wanted ? el('div', { class: 'now-line outcome-line' }, el('b', {}, `Version ${wanted}${now ? ' of ' + now.version : ''}`), el('p', {}, 'This is how it read before. ', latest,
        old ? [' · ', el('button', { class: 'link', onclick: () => showArticle(sample, { ...now, slug }, { earlier: old, then: () => look(null) }) }, 'Bring it back…')] : null)) : null,
      now?.archived ? el('div', { class: 'now-line outcome-line' }, el('b', {}, 'Archived'), el('p', {}, 'It no longer turns up in lists and searches. Changing it brings it back.')) : null,
      typeof says === 'string' ? el('p', { class: 'refused article-says', role: 'alert' }, says) : null,
      el('div', { class: 'view-body scroll' }, el('div', { class: 'article prose' },
        source.error && !article ? el('p', { class: 'quiet' }, 'Could not read this article: ' + source.error.message) : !article ? skeleton(96, 90, 94, 60)
          : prose(article.body, sample.addressOfRef, labelOf))));
    root.querySelector('.view-body').scrollTop = scrolled;
  };
  life.follow(source, () => draw());
  draw();
  return root;
}
