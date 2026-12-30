// The forms that write an article, change one and put it away. The company does the work, through company.articleWork
// (see live/company.js).
import { el, fill } from '../ui/dom.js';
import { showForm } from '../ui/form.js';
import { showOverlay } from '../ui/overlay.js';
import { skeleton } from '../ui/parts.js';
import { tagsOf } from './ticket-forms.js';

const LONGEST = 8000;   // what Serve takes

/**
 * Writes an article, or changes one: { slug, version, title, body, tags }, as it was read. then(slug) is called once it is
 * written. earlier: a version of it to bring back, which the form begins with.
 */
export function showArticle(company, article, { then, earlier } = {}) {
  let from = article?.version, away = article?.archived;
  const note = earlier ? `Back to version ${earlier.version}` : '';
  return showForm({ title: earlier ? `Bring back version ${earlier.version}` : article ? 'Change the article' : 'New article', about: article ? null : 'What others will need to know again: how something works, or what was decided. Short, and about one thing.', go: article ? 'Save' : 'Publish',
    fields: [{ key: 'title', label: 'Title', value: (earlier ?? article)?.title, required: true, max: 160 },
      { key: 'body', label: 'Text', kind: 'long', rows: 18, value: (earlier ?? article)?.body, required: true, max: LONGEST, help: 'Plain text. # makes a heading, - a list, ** strong words. T-12, @someone and kb:an-article become links.' },
      { key: 'tags', label: 'Tags', value: article?.tags.join(', '), help: 'With commas between them.' },
      article ? { key: 'note', label: 'What changed', value: note, max: 200, help: 'A line for its history.' } : null].filter(Boolean),
    async run(values, { tags, ...changed }) {
      const given = { ...changed, ...(tags === undefined ? {} : { tags: tagsOf(tags) }) };
      if (!article) return void then?.(await company.articleWork.write(given));
      // Somebody else may have changed or archived it meanwhile. That is said once; saving again then is meant.
      const look = async () => {
        const now = await company.articleWork.read(article.slug);
        const archived = now.archived && !away;
        if (now.version === from && !archived) return;
        from = now.version; away = now.archived;
        throw new Error(archived ? 'This article was archived while you were writing. Save again to bring it back with your text.'
          : `@${now.by} changed this article while you were writing. Save again to put yours in its place; theirs stays among its earlier versions.`);
      };
      await look();
      // Serve looks once more as it saves, so nothing slips in between.
      try { await company.articleWork.write({ slug: article.slug, expected_version: from, ...(earlier ? { title: values.title, body: values.body, note: values.note } : {}), ...given }); }
      catch (error) { if (error.code === 'VERSION_CHANGED') await look(); throw error; }
      then?.(article.slug);
    } });
}

/** Puts an article away. */
export const showArchive = (company, { slug, title }) => showForm({ title: 'Archive this article?', about: `“${title}” no longer turns up in lists and searches. Links to it still work, and changing it brings it back.`, go: 'Archive', fields: [],
  run: () => company.articleWork.archive(slug) });

/** The versions of an article, newest first. look(version) is called with the one chosen. */
export function showVersions(company, { slug }, look) {
  const list = el('div', { class: 'import-list scroll versions' }, skeleton(70, 85, 60));
  const close = showOverlay(el('div', { class: 'import' }, el('header', {}, el('h2', {}, 'Versions')), list,
    el('footer', {}, el('button', { class: 'button', type: 'button', autofocus: '', onclick: () => close() }, 'Close'))), { label: 'Versions' });
  company.articleWork.versions(slug).then(versions => fill(list, versions.map((one, at) => el('button', { class: 'import-row', type: 'button', onclick: () => { close(); look(at ? one.version : null); } },
    el('span', {}, el('b', {}, `Version ${one.version}`), at ? null : ' · as it is now'), el('span', { class: 'quiet' }, [`@${one.by}`, one.when, one.note].filter(Boolean).join(' · '))))),
  error => fill(list, el('p', { class: 'quiet' }, 'These could not be read: ' + error.message)));
}
