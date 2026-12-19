// The knowledge base search list. The search itself is in core/knowledge-search.js.
import { createKnowledgeSearch, resultTypes } from './core/knowledge-search.js';
export { createKnowledgeSearch, resultTypes };
const labels = { articles: 'Articles', conversations: 'Conversations', tickets: 'Tickets' };

export function createKnowledgeList({ el, tool, state, onChange, articleSlug = '' }) {
  const change = focus => { state.focus = focus; onChange(); };
  const query = el('input', { value: state.query, 'data-focus': 'query', style: 'min-width:0;flex:1', placeholder: 'Search articles, conversations and tickets', 'aria-label': 'Search Knowledge Base', onkeydown: e => {
    if (e.key === 'Enter') { state.query = query.value.trim(); change('query'); }
  } });
  const types = el('div', { class: 'bar', role: 'group', style: 'flex-wrap:wrap', 'aria-label': 'Result types' }, resultTypes.map(type => el('button', {
    type: 'button', 'data-focus': 'type:' + type, class: 'chip' + (state.types.includes(type) ? ' on' : ''), 'aria-pressed': String(state.types.includes(type)),
    onclick: () => { state.types = state.types.includes(type) ? state.types.filter(t => t !== type) : [...state.types, type]; change('type:' + type); },
  }, labels[type])), el('span', { class: 'sub' }, state.types.length ? 'Any selected type' : 'All types'));
  const facets = el('div', { class: 'bar', role: 'group', style: 'flex-wrap:wrap', 'aria-label': 'Filter tags' });
  const status = el('div', { class: 'bar', role: 'status', 'aria-live': 'polite', style: 'flex-wrap:wrap' });
  const results = el('div', {});
  const node = el('div', { class: 'list', 'data-knowledge-list': '' }, el('div', { class: 'bar' }, query,
    el('a', { href: '#/kb/new' }, el('button', { class: 'primary' }, 'New'))), types, facets, status, results);
  const search = createKnowledgeSearch(tool, data => {
    const focusedKey = node.contains(document.activeElement) ? document.activeElement?.getAttribute('data-focus') : null;
    facets.replaceChildren(...data.tags.map(({ tag, uses }) => el('button', { type: 'button', 'data-focus': 'tag:' + tag, class: 'chip' + (state.tags.includes(tag) ? ' on' : ''),
      'aria-pressed': String(state.tags.includes(tag)), onclick: () => { state.tags = state.tags.includes(tag) ? state.tags.filter(t => t !== tag) : [...state.tags, tag]; change('tag:' + tag); },
    }, `${tag} ${uses}${data.complete ? '' : '+'}`)));
    const total = Object.values(data.counts).reduce((a, b) => a + b, 0);
    status.replaceChildren(el('span', {}, data.error ? `${data.error} Counts incomplete.` : data.complete
      ? `${total} matching items. Scan complete.` : `${total} matches so far. Counts incomplete. ${data.running ? 'Searching…' : 'Search paused.'}`));
    if (data.error) status.append(el('button', { 'data-focus': 'scan', onclick: onChange }, 'Search again'));
    else if (!data.complete) status.append(el('button', { 'data-focus': 'scan', onclick: () => data.running ? search.pause() : search.resume() }, data.running ? 'Stop search' : 'Continue search'));
    results.replaceChildren();
    for (const type of resultTypes) {
      if (!data.rows[type].length) continue;
      results.append(el('h2', { style: 'margin:14px 16px 6px' }, labels[type]));
      for (const row of data.rows[type]) {
        const href = type === 'articles' ? '#/kb/' + row.ref.slice(3) : type === 'conversations' ? '#/conversations/' + row.ref : '#/tickets/' + row.ref;
        results.append(el('a', { class: 'row' + (row.ref === 'kb:' + articleSlug ? ' on' : ''), href }, row.title,
          el('div', { class: 'sub' }, `${row.ref} · ${row.status || ''} · ${row.tags.map(t => '#' + t).join(' ')} · ${row.updated_at}`), el('div', { class: 'sub' }, row.snippet)));
      }
      if (data.counts[type] > 200) results.append(el('div', { class: 'empty' }, `Showing the first 200 ${labels[type].toLowerCase()}; counts include matches beyond the display cap.`));
    }
    if (!total && data.complete) results.append(el('div', { class: 'empty' }, 'Nothing matches.'));
    if (focusedKey) (Array.from(node.querySelectorAll('[data-focus]')).find(e => e.getAttribute('data-focus') === focusedKey) || query).focus();
  });
  return { node, start: () => {
    const pending = search.start({ query: state.query || undefined, tags: [...state.tags], types: [...state.types] });
    if (state.focus) {
      (Array.from(node.querySelectorAll('[data-focus]')).find(e => e.getAttribute('data-focus') === state.focus) || query).focus();
      state.focus = null;
    }
    return pending;
  }, dispose: () => search.dispose() };
}
