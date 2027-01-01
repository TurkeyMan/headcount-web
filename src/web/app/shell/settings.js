// Settings: a window of its own over the workspace. Every page is drawn from its description (see sample/settings.js),
// so each reads the same way: what a thing is, a line on what it does, and its control; long text and lists get the
// width of the page; what cannot be undone stands apart and asks before it acts. Values are kept until saved; the bar
// at the foot says when there is something to save. Where one thing is set at several levels (the company, then a
// project, then a role), one page stacks the levels in the order they apply (see `stack`): each level under the one
// above it, with a choice beside its name of which project or role is shown, so what applies is read downward in one place. A page may have to be read first (load) and saving or acting may be
// refused; both are waited for, and a refusal is said where it happened.
import { PLAIN, el, fill } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { showOverlay } from '../ui/overlay.js';
import { skeleton } from '../ui/parts.js';
import { THEMES } from './theme.js';

const SCOPES = ['Personal', 'Company', 'Server'];
const clone = value => JSON.parse(JSON.stringify(value));
const sectionsOf = page => typeof page.sections === 'function' ? page.sections() : page.sections ?? [];   // a page's sections may depend on what it read
/**
 * One page made of levels that apply in order, each drawn under the one above. A level is
 *   { title, about, load(), pick: { label, options(), get(), set(id) }, page() }
 * where page() gives what the level shows now (values, save, sections, load), or nothing when its choice shows none.
 * The levels are saved together: only those that were changed are sent.
 */
export function stack(levels) {
  let pages = [];
  const own = (values, at) => Object.fromEntries(Object.entries(values).filter(([key]) => key.startsWith(at + '.')).map(([key, value]) => [key.slice(String(at).length + 1), value]));
  return {
    async load() {
      for (const level of levels) await level.load?.();
      pages = levels.map(level => level.page() ?? null);
      await Promise.all(pages.map(page => page?.load?.()));
    },
    values: () => Object.assign({}, ...pages.map((page, at) => Object.fromEntries(Object.entries(page?.values?.() ?? {}).map(([key, value]) => [`${at}.${key}`, value])))),
    async save(values) {
      for (const [at, page] of pages.entries()) if (page?.save && JSON.stringify(own(values, at)) !== JSON.stringify(page.values())) await page.save(own(values, at));
    },
    sections: () => levels.flatMap((level, at) => {
      const [first, ...rest] = pages[at] ? sectionsOf(pages[at]).map(section => ({ ...section, fields: section.fields.map(field => ({ ...field, key: `${at}.${field.key}` })) })) : [];
      const pick = level.pick ? { label: level.pick.label, options: level.pick.options(), value: level.pick.get(), set: level.pick.set } : null;
      return [{ level: true, title: level.title, pick, about: first && !first.title ? first.about ?? level.about : level.about, fields: first && !first.title ? first.fields : [] }, ...(first?.title ? [first] : []), ...rest];
    }),
  };
}
const option = one => typeof one === 'string' ? { value: one, label: one || 'Not set' } : one;
/** A text to hand to someone: all of it, and a button that copies it. */
function handed(text, label) {
  const button = el('button', { class: 'button', type: 'button', onclick: () => Promise.resolve(navigator.clipboard?.writeText(text)).then(() => {
    button.textContent = 'Copied'; setTimeout(() => { button.textContent = 'Copy'; }, 1500); }, () => {}) }, 'Copy');
  return el('span', { class: 'handed' }, el('code', { 'aria-label': label, tabindex: '0' }, text), button);
}

/** The page that is the app's own: how it looks on this computer. It applies as it is changed. */
const appearance = state => ({ id: 'appearance', scope: 'Personal', title: 'Appearance', about: 'How the app looks on this computer.', atOnce: true,
  values: () => ({ theme: state.get().theme }), save: values => state.set(now => ({ ...now, theme: values.theme })),
  sections: [{ fields: [{ key: 'theme', label: 'Colours', help: 'A scheme for the whole app.', kind: 'choice', name: 'Theme', options: THEMES.map(theme => ({ value: theme.id, label: theme.title })) }] }] });

/**
 * state: the store of the person's choices, or null where they have none to make: then the pages given are all there are. pages: the settings the company offers, or none where they are not joined
 * yet. first: the page to open on, by its id, or "page/item" for one of its things; without it the first page, or in a
 * narrow window the list of them. alone: only that is shown, without the list of pages, as a window about the one thing.
 * A page marked `apart` is reached only that way.
 * key: the setting of that page to show.
 * unsaved: where changes that wait to be saved are kept, so that a reload does not lose them: { read(), write(changes) }.
 * then: called once the settings are closed. Gives a function that closes them.
 */
export function showSettings(state, pages = [], first = null, { alone = false, key = null, unsaved = null, then = () => {} } = {}) {
  const all = [...(state ? [appearance(state)] : []), ...pages];
  const body = el('div', { class: 'pane-body scroll' }), heading = el('h3'), bar = el('div', { class: 'save-bar', hidden: '' });
  const rows = new Map(), withheld = new Set();
  const trail = [];   // the pages gone through, for going back and forward; `step` is where in it the reader is
  let step = -1;
  let at = { page: null, item: null }, shown = null, saved = {}, draft = {};

  const same = (one, other) => JSON.stringify(one) === JSON.stringify(other), dirty = () => !same(draft, saved);
  const picksNow = () => sectionsOf(shown).flatMap(section => section.pick ? [section.pick] : []);
  const keep = () => {
    const keys = Object.keys(draft).filter(key => !same(draft[key], saved[key])), only = values => Object.fromEntries(keys.map(key => [key, values[key]]));
    unsaved?.write(keys.length ? { page: at.page, item: at.item, alone, picks: picksNow().map(pick => pick.value), was: only(saved), now: only(draft) } : null);
  };
  /** Puts back what a reload interrupted, where it was typed: on the same page, with the same project or role chosen. */
  let left = unsaved?.read() ?? null;
  const putBack = async mine => {
    const { page, item, picks, was, now } = left ?? {};
    if (page !== at.page || item !== at.item) return;
    left = null;
    let there = true;
    for (const [index, value] of picks.entries()) {
      const pick = picksNow()[index];
      if (!pick?.options.map(option).some(one => one.value === value)) { if (value) { there = false; break; } continue; }   // what it was written for is gone
      if (pick.value === value) continue;
      await pick.set(value); await shown.load?.();
      if (mine !== opening) return;
    }
    saved = shown.values(); draft = clone(saved);
    if (!there || !same(picksNow().map(pick => pick.value), picks)) return;
    const keys = Object.keys(now).filter(key => key in saved);
    for (const key of keys) draft[key] = now[key];
    if (dirty()) barSays.textContent = keys.every(key => same(saved[key], was[key])) ? 'Your changes are still here, not saved yet' : 'Your changes are still here. Somebody changed the same meanwhile; saving puts yours in its place';
  };
  const drawBar = () => {
    keep();
    bar.hidden = !dirty();
    bar.classList.remove('insist');
    if (!bar.hidden && !bar.firstChild) fill(bar, barSays,
      el('button', { class: 'button', onclick: () => open(at.page, at.item) }, 'Discard'),
      el('button', { class: 'button primary', onclick: async () => {
        // Nothing can be changed until the answer is in: a change made meanwhile would be taken for one that was saved.
        // The window itself still takes a press, which would otherwise count as one outside it and close it.
        const parts = [...bar.closest('.settings').children];
        for (const part of parts) part.inert = true;
        barSays.textContent = 'Saving…';
        try { await shown.save(clone(draft), clone(saved)); saved = clone(draft); await open(at.page, at.item); }
        catch (error) {
          // A page saved in part names the values that were not; the others are no longer changes. It is drawn again, as
          // what it says may follow from those, and what was not saved stands in it as it was given.
          // Where somebody changed the same meanwhile, under the key `newer`, the page has read that by now. What was changed here
          // stands over it, and the reader is taken there.
          if (error.unsaved || error.newer) {
            if (error.newer) {
              const mine = Object.fromEntries(Object.keys(draft).filter(key => !same(draft[key], saved[key])).map(key => [key, draft[key]]));
              saved = shown.values(); draft = { ...clone(saved), ...mine };
            } else for (const key of Object.keys(draft)) if (!error.unsaved.includes(key)) saved[key] = clone(draft[key]);
            const top = body.scrollTop;
            draw();
            body.scrollTop = top;
            if (error.newer) point(error.newer);
          }
          barSays.textContent = error.unsaved ? error.message : 'Not saved: ' + error.message; bar.classList.add('insist');
        }
        for (const part of parts) part.inert = false;
      } }, 'Save'));
  };
  const barSays = el('span', {}, 'Changes not saved');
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
    if (field.kind === 'number') return el('span', { class: 'number-field' }, el('input', { class: 'field', type: 'number', min: field.min, max: field.max, placeholder: field.placeholder, value: value ?? '', 'aria-label': name,
      oninput: event => onChange(event.target.value === '' ? '' : Number(event.target.value)) }), field.unit ? el('span', { class: 'faint' }, field.unit) : null);
    return el('input', { class: 'field', type: field.kind === 'secret' ? 'password' : field.kind === 'date' ? 'date' : 'text', ...(field.kind === 'secret' ? { autocomplete: 'off' } : PLAIN), placeholder: field.placeholder, value: value ?? '', 'aria-label': name, oninput: event => onChange(event.target.value) });
  };
  // Something done at once. What cannot be undone asks first, in place.
  // `confirm` may be a function that finds out what to ask. `file` names the kinds of file to pick one of, for run(file).
  const act = (label, { danger, primary, disabled, confirm, keep = 'Keep', file, run }, after) => {
    const holder = el('span', { class: 'act' });
    const pick = () => { const picker = el('input', { type: 'file', accept: file, onchange: () => { if (picker.files[0]) done(picker.files[0]); } }); picker.click(); };
    const rest = () => fill(holder, el('button', { class: 'button' + (danger ? ' danger' : primary ? ' primary' : ''), disabled, onclick: () => confirm ? ask() : file ? pick() : done() }, label));
    const ask = async () => {
      let says = confirm;
      if (typeof confirm === 'function') try { holder.firstChild.disabled = true; says = await confirm(); } catch (error) { return refuse(error); }
      fill(holder, el('span', { class: 'confirm' }, says), el('button', { class: 'button danger', onclick: () => done() }, label), el('button', { class: 'button', onclick: rest }, keep));
    };
    const refuse = error => fill(holder, el('span', { class: 'confirm refused', role: 'alert' }, error.message), el('button', { class: 'button', onclick: rest }, 'Close'));
    const done = async given => {
      const mine = opening;
      for (const button of holder.querySelectorAll('button')) button.disabled = true;   // once is enough
      try {
        const doing = run(given);
        if (shown.again?.()) draw();   // a page that says what is under way says it from the start
        await doing;
        if (mine === opening) await after();
      } catch (error) { refuse(error); }
    };
    rest();
    return holder;
  };
  // After something is done the page is read again, since what it shows may have changed.
  const redraw = async () => {
    const mine = opening;
    if (shown.load) await shown.load();
    if (mine !== opening) return;   // another page was opened meanwhile
    const top = body.scrollTop;
    if (!dirty()) { saved = shown.values ? shown.values() : {}; draft = clone(saved); }
    draw(); body.scrollTop = top;
  };
  // A page with something under way says how soon it is to be read again. That waits while a question, a list of choices
  // or a form is open, and while something on the page is selected. A page that can say what it shows (`mark`) is drawn
  // again only when that has changed, so that reading it over and over moves nothing under the reader.
  let timer = null;
  const typing = () => [...body.querySelectorAll('.add-form:not([hidden])')].some(form => form.contains(document.activeElement) || [...form.querySelectorAll('input, textarea')].some(one => one.value !== one.defaultValue));
  const held = () => { const chosen = getSelection(); return Boolean(find.value || body.querySelector('.confirm:not(.refused), select:focus') || typing() || (!chosen.isCollapsed && body.contains(chosen.anchorNode))); };
  const follow = () => {
    clearTimeout(timer);
    const wait = shown.again?.(), mine = opening;
    const read = async () => {
      if (!shown.mark) return redraw();
      const was = shown.mark();
      await shown.load?.();
      if (mine !== opening) return;
      if (shown.mark() === was || held()) return follow();
      const top = body.scrollTop;
      draw(); body.scrollTop = top;
    };
    if (wait) timer = setTimeout(() => { if (!body.isConnected || mine !== opening) return; if (held()) follow(); else read().catch(follow); }, wait);
  };

  const list = field => {
    const items = draft[field.key], holder = el('div', { class: 'edit-list' });
    const move = (index, to) => { items.splice(to, 0, ...items.splice(index, 1)); changed(field.key, items); drawList(); };
    const drawList = () => fill(holder,
      items.length && field.columns.length === 1 ? null : items.length ? el('div', { class: 'edit-list-head' }, field.columns.map(column => el('span', { style: column.width ? `flex: 0 0 ${column.width}` : 'flex: 1' }, column.label)), el('span', { class: 'tools' })) : field.columns.some(column => column.options?.length === 0) ? null : el('p', { class: 'quiet' }, 'None yet.'),
      items.map((item, index) => el('div', { class: 'edit-list-row' },
        field.columns.map(column => el('span', { style: column.width ? `flex: 0 0 ${column.width}` : 'flex: 1' }, input({ ...column, name: `${column.label} ${index + 1}` }, item, value => { item[column.key] = value; changed(field.key, items); }))),
        el('span', { class: 'tools' },
          field.anyOrder ? null : [el('button', { class: 'icon-button', 'aria-label': `Move ${index + 1} up`, title: 'Move up', disabled: index === 0 ? '' : null, onclick: () => move(index, index - 1) }, '↑'),
          el('button', { class: 'icon-button', 'aria-label': `Move ${index + 1} down`, title: 'Move down', disabled: index === items.length - 1 ? '' : null, onclick: () => move(index, index + 1) }, '↓')],
          el('button', { class: 'icon-button', 'aria-label': `Remove ${index + 1}`, title: 'Remove', onclick: () => { items.splice(index, 1); changed(field.key, items); drawList(); } }, icon('close'))))),
      field.columns.some(column => column.options?.length === 0) ? el('p', { class: 'quiet' }, field.none ?? 'There is nothing to choose from.')
        : !field.max || items.length < field.max ? el('button', { class: 'button', onclick: () => { items.push(Object.fromEntries(field.columns.map(column => [column.key, column.options ? option(column.options[0]).value : '']))); changed(field.key, items); drawList(); } }, icon('plus'), field.add ?? 'Add') : null);
    drawList();
    return holder;
  };
  // Adding a thing: a button that opens a few fields in place. `then` is given what adding made, once it is made.
  // Where something has to be chosen and nothing is left to choose from, that is said in its place, in the words of add.none.
  // `shown`: the fields stand open from the start, with nothing to open or to cancel.
  const adder = (add, then, shown = false) => {
    const fieldsNow = () => { const fields = typeof add.fields === 'function' ? add.fields() : add.fields; return fields.some(one => one.options?.length === 0) ? null : fields; };
    if (!fieldsNow()) return el('p', { class: 'quiet' }, add.none ?? 'There is nothing to choose from.');
    const adding = el('div', { class: 'add-form', hidden: '' }), made = {};
    const addButton = el('button', { class: 'button', onclick: () => {
      const fields = fieldsNow();
      if (!fields) return draw();
      for (const one of fields) made[one.key] = one.value ?? (one.options ? option(one.options[0]).value : '');
      fill(adding, fields.map(one => el('label', {}, el('span', {}, one.label), input(one, made, value => { made[one.key] = value; }))),
        el('span', { class: 'act' }, el('button', { class: 'button primary', onclick: async event => {
          const button = event.currentTarget; button.disabled = true;
          try { await then(await add.run({ ...made })); }
          catch (error) { button.disabled = false; adding.querySelector('.refused')?.remove(); adding.append(el('span', { class: 'confirm refused', role: 'alert' }, error.message)); }
        } }, add.label), shown ? null : el('button', { class: 'button', onclick: () => { adding.hidden = true; addButton.hidden = false; } }, 'Cancel')));
      adding.hidden = false; addButton.hidden = true; if (!shown) adding.querySelector('input, select')?.focus();
    } }, icon('plus'), add.label);
    if (shown) addButton.click();
    return [addButton, adding];
  };
  const table = field => {
    const rowsNow = field.rows();
    return el('div', { class: 'things' },
      rowsNow.length ? el('table', {}, el('thead', {}, el('tr', {}, field.columns.map(([, title]) => el('th', {}, title)), el('th'))),
        el('tbody', {}, rowsNow.map(row => el('tr', {}, field.columns.map(([key]) => el('td', {}, [row[key]].flat().map((line, index) => index ? el('small', {}, line) : line))),
          el('td', { class: 'tools' }, (typeof field.actions === 'function' ? field.actions(row) : field.actions ?? []).map(one => act(one.label, { ...one, run: () => one.run(row) }, redraw))))))) : el('p', { class: 'quiet' }, 'None.'),
      field.add ? [field.add].flat().map(add => adder(add, redraw)) : null);
  };
  // Choosing which thing a level shows stands beside the level's name. It is not a change to save, and is refused while
  // there is one, as leaving the page is.
  const pickOf = pick => el('select', { class: 'field', 'aria-label': pick.label, onchange: async event => {
    if (dirty()) { event.target.value = pick.value; return void bar.classList.add('insist'); }
    await pick.set(event.target.value); await redraw();
  } }, pick.options.map(option).map(one => el('option', { value: one.value, selected: one.value === pick.value }, one.label)));
  // What was shown is gone, and with it what was not saved of it: the list it stood in is shown.
  const leave = () => { draft = clone(saved); return open(at.page); };
  const fieldRow = field => {
    const wide = ['long', 'list', 'table', 'adder', 'form', 'part'].includes(field.kind);
    const control = field.kind === 'list' ? list(field) : field.kind === 'table' ? table(field) : field.kind === 'info' ? field.copy ? handed(field.value, field.label) : el('span', { class: 'value' }, field.value)
      : field.kind === 'action' ? act(field.button ?? field.label, field, field.leaves ? leave : redraw)
      // A part draws itself, and says when the page is to be read again.
      : field.kind === 'part' ? field.draw(redraw)
      // What is added from a field is opened, to be filled in.
      : field.kind === 'adder' ? el('div', { class: 'things' }, adder(field.add, made => open(at.page, made)))
      // A few fields filled in and sent at once, after which the page is read again.
      : field.kind === 'form' ? el('div', { class: 'things' }, adder(field.add, redraw, true)) : input(field, draft, value => changed(field.key, value));
    return el('div', { class: 'setting' + (wide ? ' wide' : ''), role: field.alert ? 'alert' : null, dataset: { key: field.key } },
      el('span', { class: 'label' }, field.label), field.help ? el('span', { class: 'help' }, field.help) : null,
      el('span', { class: 'control' }, control, field.source ? el('span', { class: 'source' }, field.source) : null));
  };

  /** Marks a setting and brings it into view. */
  const point = key => { const found = body.querySelector(`[data-key="${key}"]`); found?.classList.add('found'); found?.scrollIntoView({ block: 'center' }); };
  function draw() {
    const page = all.find(one => one.id === at.page);
    heading.replaceChildren(...(at.item && !alone ? [el('button', { class: 'crumb', onclick: () => open(page.id) }, page.title), el('span', { class: 'faint' }, ' › '), shown.title] : [at.item ? shown.title : page.title]));
    fill(body, el('p', { class: 'about' }, at.item ? null : page.about),
      page.items && !at.item ? el('div', { class: 'item-list' },
        page.items.list().map(item => el('button', { class: 'row tall', onclick: () => open(page.id, item.id) }, el('span', { class: 'text' }, el('span', { class: 'title' }, item.title), el('span', { class: 'detail' }, item.detail)), icon('forward'))),
        // A thing added to the list is opened, to be filled in.
        typeof page.items.add === 'string' ? el('button', { class: 'button', disabled: '', title: 'Not yet' }, icon('plus'), page.items.add)
          : page.items.add ? adder(page.items.add, id => open(page.id, id)) : null) : null,
      sectionsOf(shown).map(section => el('section', { class: 'settings-section' + (section.danger ? ' danger' : '') + (section.level ? ' level' : '') },
        section.pick ? el('div', { class: 'level-head' }, el('h4', {}, section.title), pickOf(section.pick)) : section.title ? el('h4', {}, section.title) : null, section.about ? el('p', { class: 'about' }, section.about) : null, section.fields.map(fieldRow))));
    drawBar();
    follow();
  }
  /** Goes back or forward to a page that was open before, past any thing that is no longer there. Refused as `open` is. */
  function travel(by) {
    for (let to = step + by; trail[to]; to += by) {
      const { page, item } = trail[to], items = all.find(one => one.id === page).items;
      if (item && !items.list().some(one => one.id === item)) continue;
      if (dirty()) return void bar.classList.add('insist');
      at = trail[step = to];
      return void open(page, item);
    }
  }
  /** Goes to a page, or to one of its items. Refused while there are changes to save or discard. */
  let opening = 0;
  async function open(id, item = null, key = null) {
    if (shown && dirty() && (id !== at.page || item !== at.item)) { bar.classList.add('insist'); return false; }
    const page = all.find(one => one.id === id) ?? all[0], mine = ++opening;
    if (page.id !== at.page || item !== at.item) { trail.splice(++step); trail.push({ page: page.id, item }); }
    at = { page: page.id, item };
    shown = item ? page.items.page(item) : page;
    saved = {}; draft = {};
    for (const [pageId, row] of rows) row.setAttribute('aria-current', String(pageId === page.id));
    find.value = ''; frame.classList.remove('finding', 'at-pages');
    // What has to be read is read first: the page itself, and for one of its items the list it belongs to.
    if (page.load || shown.load) {
      heading.textContent = !item ? shown.title : alone ? '' : page.title; bar.hidden = true;
      fill(body, skeleton(40, 80, 65, 30));
      try { if (item && page.load && !page.items.list().length) await page.load(); await shown.load?.(); }
      catch (error) { if (mine === opening) fill(body, el('p', { class: 'quiet' }, 'Could not read this: ' + error.message)); return false; }
      if (mine !== opening) return false;
    }
    saved = shown.values ? shown.values() : {}; draft = clone(saved);
    barSays.textContent = 'Changes not saved';
    if (left) await putBack(mine);
    if (mine !== opening) return false;
    draw();
    body.scrollTop = 0;
    if (key) point(key);
    return true;
  }

  // Finding a setting by what it is called or what it does, across every page.
  const quietly = read => { try { return read(); } catch { return []; } };   // a page not read yet has nothing to find in it
  const everything = () => all.filter(page => !withheld.has(page.id)).flatMap(page => [
    { page, label: page.title, help: page.about },
    ...quietly(() => sectionsOf(page).flatMap(section => section.fields.map(field => ({ page, key: field.key, label: field.label, help: field.help })))),
    ...(page.items ? quietly(() => page.items.list().flatMap(item => [{ page, item, label: item.title, help: item.detail },
      ...quietly(() => sectionsOf(page.items.page(item.id))).flatMap(section => section.fields.map(field => ({ page, item, key: field.key, label: field.label, help: field.help })))])) : [])]);
  const find = el('input', { class: 'field', type: 'search', placeholder: 'Find a setting', 'aria-label': 'Find a setting', oninput: () => {
    const words = find.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    frame.classList.toggle('finding', words.length > 0);
    if (!words.length) return draw();
    if (dirty()) { bar.classList.add('insist'); find.value = ''; return; }
    const found = everything().filter(one => words.every(word => `${one.label} ${one.help ?? ''} ${one.page.title} ${one.item?.title ?? ''}`.toLowerCase().includes(word))).slice(0, 40);
    heading.textContent = 'Found';
    fill(body, found.length ? el('div', { class: 'item-list' }, found.map(one => el('button', { class: 'row tall', onclick: () => open(one.page.id, one.item?.id ?? null, one.key) },
      el('span', { class: 'text' }, el('span', { class: 'title' }, one.label), el('span', { class: 'detail' }, [one.page.scope, one.page.title, one.item?.title].filter(Boolean).join(' › ')))))) : el('p', { class: 'quiet' }, 'Nothing is called that.'));
  } });

  const closer = () => el('button', { class: 'icon-button', 'aria-label': 'Close settings', onclick: () => { if (mayClose()) close(); } }, icon('close'));
  const nav = el('nav', {}, el('h2', {}, 'Settings', closer()), find, SCOPES.map(scope => {
    const inScope = all.filter(page => page.scope === scope && !page.apart);
    return inScope.length ? [el('div', { class: 'section-title' }, scope),
      inScope.map(page => {
        const row = el('button', { class: 'row', onclick: () => open(page.id) }), says = page.news?.says;
        const name = () => { const news = says?.get(); row.title = news ?? ''; fill(row, page.title, news ? el('span', { class: 'news' }) : null); };
        const stop = says?.subscribe(() => row.isConnected ? name() : stop());
        rows.set(page.id, row); name();
        return row;
      })] : null;
  }));
  // A page the server may not have is listed once it says that it does.
  for (const page of all.filter(one => one.offered)) {
    withheld.add(page.id); rows.get(page.id).hidden = true;
    void page.offered().then(yes => { if (yes) { withheld.delete(page.id); rows.get(page.id).hidden = false; } });
  }
  // A narrow window has room for one of the two, the list of pages or a page. See styles/narrow.css.
  const frame = el('div', { class: 'window settings' + (alone ? ' alone' : '') + (first === null ? ' at-pages' : '') }, alone ? null : nav,
    el('div', { class: 'pane' }, el('header', { class: 'pane-head' }, alone ? null : el('button', { class: 'icon-button to-pages', 'aria-label': 'All settings', onclick: () => { if (mayClose()) frame.classList.add('at-pages'); } }, icon('back')), heading, closer()), body, bar));
  // Closing would lose what is not saved, so that is saved or discarded first.
  const mayClose = () => { if (dirty()) bar.classList.add('insist'); return !dirty(); };
  const close = showOverlay(frame, { label: 'Settings', travel, mayClose, onClose: then });
  const [page, item = null] = (first ?? all[0].id).split('/');
  open(page, item, key);
  if (first === null) frame.classList.add('at-pages');
  return close;
}
