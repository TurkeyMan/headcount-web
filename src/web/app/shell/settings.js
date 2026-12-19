// Settings: a window of its own over the workspace. Every page is drawn from its description (see sample/settings.js),
// so each reads the same way: what a thing is, a line on what it does, and its control; long text and lists get the
// width of the page; what cannot be undone stands apart and asks before it acts. Values are kept until saved; the bar
// at the foot says when there is something to save.
import { PLAIN, el, fill } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { showOverlay } from '../ui/overlay.js';
import { THEMES } from './theme.js';

const SCOPES = ['Personal', 'Company', 'Server'];
const clone = value => JSON.parse(JSON.stringify(value));
const option = one => typeof one === 'string' ? { value: one, label: one || 'Not set' } : one;

/** The page that is the app's own: how it looks on this computer. It applies as it is changed. */
const appearance = state => ({ id: 'appearance', scope: 'Personal', title: 'Appearance', about: 'How the app looks on this computer.', atOnce: true,
  values: () => ({ theme: state.get().theme }), save: values => state.set(now => ({ ...now, theme: values.theme })),
  sections: [{ fields: [{ key: 'theme', label: 'Colours', help: 'A scheme for the whole app.', kind: 'choice', name: 'Theme', options: THEMES.map(theme => ({ value: theme.id, label: theme.title })) }] }] });

/**
 * state: the store of the person's choices. pages: the settings the company offers, or none where they are not joined
 * yet. first: the id of the page to open on.
 */
export function showSettings(state, pages = [], first = 'appearance') {
  const all = [appearance(state), ...pages];
  const body = el('div', { class: 'pane-body scroll' }), heading = el('h3'), bar = el('div', { class: 'save-bar', hidden: '' });
  const rows = new Map();
  let at = { page: null, item: null }, shown = null, saved = {}, draft = {};

  const dirty = () => JSON.stringify(draft) !== JSON.stringify(saved);
  const drawBar = () => {
    bar.hidden = !dirty();
    bar.classList.remove('insist');
    if (!bar.hidden && !bar.firstChild) fill(bar, el('span', {}, 'Changes not saved'),
      el('button', { class: 'button', onclick: () => open(at.page, at.item) }, 'Discard'),
      el('button', { class: 'button primary', onclick: () => { shown.save(clone(draft)); open(at.page, at.item); } }, 'Save'));
  };
  const changed = (key, value) => { draft[key] = value; if (shown.atOnce) { shown.save(clone(draft)); saved = clone(draft); } drawBar(); };

  // One control for each kind of value. Each reads and writes the draft.
  const input = (field, target, onChange) => {
    const value = target[field.key], name = field.name ?? field.label;
    if (field.options) return el('select', { class: 'field', 'aria-label': name, onchange: event => onChange(event.target.value) },
      field.options.map(option).map(one => el('option', { value: one.value, selected: one.value === value }, one.label)));
    if (field.kind === 'toggle') { const sw = el('button', { class: 'switch', role: 'switch', 'aria-checked': String(Boolean(value)), 'aria-label': name,
      onclick: () => { const next = sw.getAttribute('aria-checked') !== 'true'; sw.setAttribute('aria-checked', String(next)); onChange(next); } }); return sw; }
    if (field.kind === 'long' || field.long) {
      const area = el('textarea', { class: 'field long', 'aria-label': name, rows: String(Math.min(18, Math.max(2, String(value ?? '').split('\n').length + Math.floor(String(value ?? '').length / 90)))),
        maxlength: field.max ? String(field.max) : null, oninput: () => { onChange(area.value); if (count) count.textContent = `${area.value.length} of ${field.max}`; } }, value ?? '');
      const count = field.max ? el('span', { class: 'length' }, `${String(value ?? '').length} of ${field.max}`) : null;
      return count ? el('div', { class: 'long-field' }, area, count) : area;
    }
    if (field.kind === 'number') return el('span', { class: 'number-field' }, el('input', { class: 'field', type: 'number', min: field.min, max: field.max, value: value ?? '', 'aria-label': name,
      oninput: event => onChange(event.target.value === '' ? '' : Number(event.target.value)) }), field.unit ? el('span', { class: 'faint' }, field.unit) : null);
    return el('input', { class: 'field', type: field.kind === 'secret' ? 'password' : 'text', ...(field.kind === 'secret' ? { autocomplete: 'off' } : PLAIN), value: value ?? '', 'aria-label': name, oninput: event => onChange(event.target.value) });
  };
  // Something done at once. What cannot be undone asks first, in place.
  const act = (label, { danger, confirm, run }, after) => {
    const holder = el('span', { class: 'act' });
    const rest = () => fill(holder, el('button', { class: 'button' + (danger ? ' danger' : ''), onclick: () => confirm ? ask() : done() }, label));
    const ask = () => fill(holder, el('span', { class: 'confirm' }, confirm), el('button', { class: 'button danger', onclick: () => done() }, label), el('button', { class: 'button', onclick: rest }, 'Keep'));
    const done = () => { run(); after(); };
    rest();
    return holder;
  };
  const redraw = () => { const top = body.scrollTop; draw(); body.scrollTop = top; };

  const list = field => {
    const items = draft[field.key], holder = el('div', { class: 'edit-list' });
    const move = (index, to) => { items.splice(to, 0, ...items.splice(index, 1)); changed(field.key, items); drawList(); };
    const drawList = () => fill(holder,
      items.length ? el('div', { class: 'edit-list-head' }, field.columns.map(column => el('span', { style: column.width ? `flex: 0 0 ${column.width}` : 'flex: 1' }, column.label)), el('span', { class: 'tools' })) : el('p', { class: 'quiet' }, 'None yet.'),
      items.map((item, index) => el('div', { class: 'edit-list-row' },
        field.columns.map(column => el('span', { style: column.width ? `flex: 0 0 ${column.width}` : 'flex: 1' }, input({ ...column, name: `${column.label} ${index + 1}` }, item, value => { item[column.key] = value; changed(field.key, items); }))),
        el('span', { class: 'tools' },
          el('button', { class: 'icon-button', 'aria-label': `Move ${index + 1} up`, title: 'Move up', disabled: index === 0 ? '' : null, onclick: () => move(index, index - 1) }, '↑'),
          el('button', { class: 'icon-button', 'aria-label': `Move ${index + 1} down`, title: 'Move down', disabled: index === items.length - 1 ? '' : null, onclick: () => move(index, index + 1) }, '↓'),
          el('button', { class: 'icon-button', 'aria-label': `Remove ${index + 1}`, title: 'Remove', onclick: () => { items.splice(index, 1); changed(field.key, items); drawList(); } }, icon('close'))))),
      !field.max || items.length < field.max ? el('button', { class: 'button', onclick: () => { items.push(Object.fromEntries(field.columns.map(column => [column.key, column.options ? option(column.options[0]).value : '']))); changed(field.key, items); drawList(); } }, icon('plus'), field.add ?? 'Add') : null);
    drawList();
    return holder;
  };
  const table = field => {
    const rowsNow = field.rows(), adding = el('div', { class: 'add-form', hidden: '' }), made = {};
    const addButton = field.add ? el('button', { class: 'button', onclick: () => {
      for (const one of field.add.fields) made[one.key] = one.options ? option(one.options[0]).value : '';
      fill(adding, field.add.fields.map(one => el('label', {}, el('span', {}, one.label), input(one, made, value => { made[one.key] = value; }))),
        el('span', { class: 'act' }, el('button', { class: 'button primary', onclick: () => { field.add.run({ ...made }); redraw(); } }, field.add.label), el('button', { class: 'button', onclick: () => { adding.hidden = true; addButton.hidden = false; } }, 'Cancel')));
      adding.hidden = false; addButton.hidden = true; adding.querySelector('input, select')?.focus();
    } }, icon('plus'), field.add.label) : null;
    return el('div', { class: 'things' },
      rowsNow.length ? el('table', {}, el('thead', {}, el('tr', {}, field.columns.map(([, title]) => el('th', {}, title)), el('th'))),
        el('tbody', {}, rowsNow.map(row => el('tr', {}, field.columns.map(([key]) => el('td', {}, row[key])),
          el('td', { class: 'tools' }, (field.actions ?? []).map(one => act(one.label, { ...one, run: () => one.run(row) }, redraw))))))) : el('p', { class: 'quiet' }, 'None.'),
      addButton, adding);
  };
  const fieldRow = field => {
    const wide = ['long', 'list', 'table'].includes(field.kind);
    const control = field.kind === 'list' ? list(field) : field.kind === 'table' ? table(field) : field.kind === 'info' ? el('span', { class: 'value' }, field.value)
      : field.kind === 'action' ? act(field.label, field, redraw) : input(field, draft, value => changed(field.key, value));
    return el('div', { class: 'setting' + (wide ? ' wide' : ''), dataset: { key: field.key } },
      el('span', { class: 'label' }, field.label), field.help ? el('span', { class: 'help' }, field.help) : null,
      el('span', { class: 'control' }, control, field.source ? el('span', { class: 'source' }, field.source) : null));
  };

  function draw() {
    const page = all.find(one => one.id === at.page);
    heading.replaceChildren(...(at.item ? [el('button', { class: 'crumb', onclick: () => open(page.id) }, page.title), el('span', { class: 'faint' }, ' › '), shown.title] : [page.title]));
    fill(body, el('p', { class: 'about' }, at.item ? null : page.about),
      page.items && !at.item ? el('div', { class: 'item-list' },
        page.items.list().map(item => el('button', { class: 'row tall', onclick: () => open(page.id, item.id) }, el('span', { class: 'text' }, el('span', { class: 'title' }, item.title), el('span', { class: 'detail' }, item.detail)), icon('forward'))),
        page.items.add ? el('button', { class: 'button', disabled: '', title: 'Not in the sample' }, icon('plus'), page.items.add) : null) : null,
      (shown.sections ?? []).map(section => el('section', { class: 'settings-section' + (section.danger ? ' danger' : '') },
        section.title ? el('h4', {}, section.title) : null, section.about ? el('p', { class: 'about' }, section.about) : null, section.fields.map(fieldRow))));
    drawBar();
  }
  /** Goes to a page, or to one of its items. Refused while there are changes to save or discard. */
  function open(id, item = null, key = null) {
    if (shown && dirty() && (id !== at.page || item !== at.item)) { bar.classList.add('insist'); return false; }
    const page = all.find(one => one.id === id) ?? all[0];
    at = { page: page.id, item };
    shown = item ? page.items.page(item) : page;
    saved = shown.values ? shown.values() : {}; draft = clone(saved);
    for (const [pageId, row] of rows) row.setAttribute('aria-current', String(pageId === page.id));
    find.value = '';
    draw();
    body.scrollTop = 0;
    if (key) { const found = body.querySelector(`[data-key="${key}"]`); found?.classList.add('found'); found?.scrollIntoView({ block: 'center' }); }
    return true;
  }

  // Finding a setting by what it is called or what it does, across every page.
  const everything = all.flatMap(page => [
    { page, label: page.title, help: page.about },
    ...(page.sections ?? []).flatMap(section => section.fields.map(field => ({ page, key: field.key, label: field.label, help: field.help }))),
    ...(page.items ? page.items.list().flatMap(item => [{ page, item, label: item.title, help: item.detail },
      ...page.items.page(item.id).sections.flatMap(section => section.fields.map(field => ({ page, item, key: field.key, label: field.label, help: field.help })))]) : [])]);
  const find = el('input', { class: 'field', type: 'search', placeholder: 'Find a setting', 'aria-label': 'Find a setting', oninput: () => {
    const words = find.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return draw();
    if (dirty()) { bar.classList.add('insist'); find.value = ''; return; }
    const found = everything.filter(one => words.every(word => `${one.label} ${one.help ?? ''} ${one.page.title} ${one.item?.title ?? ''}`.toLowerCase().includes(word))).slice(0, 40);
    heading.textContent = 'Found';
    fill(body, found.length ? el('div', { class: 'item-list' }, found.map(one => el('button', { class: 'row tall', onclick: () => open(one.page.id, one.item?.id ?? null, one.key) },
      el('span', { class: 'text' }, el('span', { class: 'title' }, one.label), el('span', { class: 'detail' }, [one.page.scope, one.page.title, one.item?.title].filter(Boolean).join(' › ')))))) : el('p', { class: 'quiet' }, 'Nothing is called that.'));
  } });

  const nav = el('nav', {}, el('h2', {}, 'Settings'), find, SCOPES.map(scope => {
    const inScope = all.filter(page => page.scope === scope);
    return inScope.length ? [el('div', { class: 'section-title' }, scope),
      inScope.map(page => { const row = el('button', { class: 'row', onclick: () => open(page.id) }, page.title); rows.set(page.id, row); return row; })] : null;
  }), pages.length ? null : el('p', { class: 'quiet' }, 'The settings of the company and the server are not joined to Serve yet.'));
  const close = showOverlay(el('div', { class: 'window settings' }, nav,
    el('div', { class: 'pane' }, el('header', { class: 'pane-head' }, heading,
      el('button', { class: 'icon-button', 'aria-label': 'Close settings', onclick: () => close() }, icon('close'))), body, bar)), { label: 'Settings' });
  open(first);
}
