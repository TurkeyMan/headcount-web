// Draws the workspace from its layout and turns what the person does there into changes to the layout.
import * as L from '../../core/workspace-layout.js';
import { el, fill, keepTyping } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { showMenu } from '../ui/menu.js';
import { sayRefused, travelOverlay } from '../ui/overlay.js';
import { idOf } from '../ui/parts.js';
import { createMark, enableDrag } from './drag.js';
import { findAgain, openFind } from '../ui/find.js';
import { createUnsent } from './unsent.js';

const MIN_COLUMN_WIDTH = 360;   // a new column is taken only while every column can be this wide
const EDGE = 0.22;              // the share of a stack, from each side, that means "a new column here"
const PATIENCE = 4000;          // milliseconds a view that goes to another window waits for a message being sent
const HALF = 0.28;              // the share of a stack, from top and bottom, that means "split into rows"

/**
 * layout: a store holding the layout. describe(address) says what an address is.
 * renderView(address) gives the element that shows it. The element of a view may hold what was typed and not yet sent: it is
 * asked for with a 'packing' event, whose detail it adds to, and given to the view that takes its place with 'unpacking'.
 * What it gives up later, such as a message that could not be sent, it hands back with a 'returned' event of the same detail.
 * It tells of a message being sent with 'sending': { ended, typed }, a promise of the end of it, and what it hands back if that
 * is never known, as after a reload. Where it can be told later whether it arrived, that has `going`, for reached(going).
 * empty(), when given, makes what stands in the workspace while nothing is open, or gives null for the usual hints. It is asked
 * again with retitle(), and an element it gives twice is left as it is.
 * unsent keeps what was typed and not sent for the next start: { read(), write(entries), reached(going) }.
 * windows, in the desktop app only, moves views between windows: { secondary, carry, carryBack, drop, openWindow, toMain, taking, received, onCarriedOver, onLanded }.
 * opened() is called after something was asked to be open, also where it was so already.
 * linkOf(address, post), when given, is the address of the page that opens a thing, or one post of it, for another person; null for what has none.
 * Gives { open, openBeside, openInTab, menuForAddress, maxColumns }.
 */
export function createWorkspace({ root, layout, describe, renderView, unsent, empty = null, windows = null, opened = () => {}, linkOf = null }) {
  const change = fn => layout.set(fn);
  const maxColumns = () => Math.max(1, Math.floor(root.clientWidth / MIN_COLUMN_WIDTH));
  const open = address => { change(l => L.open(l, address)); opened(); };
  const openBeside = address => { change(l => L.openBeside(l, address, { maxColumns: maxColumns() })); opened(); };
  const openInTab = address => { change(l => L.openInTab(l, address)); opened(); };

  // The element of each view is kept while the view stays on the same address, so what was typed or scrolled is not lost.
  // What was typed in a view that has gone waits here, by address, for the next view of the same.
  // What is being sent is known by address too, as it may yet come back when the view it was sent from has gone.
  const shown = new Map(), waiting = new Map(), sending = new Map();
  const kept = createUnsent(unsent);
  const unpack = (element, typed) => element.dispatchEvent(new CustomEvent('unpacking', { detail: typed }));
  const keep = (address, typed) => waiting.set(address, [...waiting.get(address) ?? [], typed]);
  const pack = element => { const typed = {}; element.dispatchEvent(new CustomEvent('packing', { detail: typed })); return typed; };
  /** Puts what was typed where it is seen next: in the view of that address, or with what waits for one. */
  const giveBack = (address, typed) => {
    if (ending.signal.aborted) return;
    const now = L.viewAt(layout.get(), address);
    if (now) unpack(elementFor(now), typed); else keep(address, typed);
    saveSoon();
  };
  const underWay = (address, one) => {
    sending.set(address, [...sending.get(address) ?? [], one]);
    one.ended.then(() => { sending.set(address, sending.get(address).filter(other => other !== one)); save(); });
  };
  /** Gives back what was not sent. Where that is not known, it stays under way until it is found to have arrived or not. */
  const comeBack = (address, { going, ...typed }) => going
    ? underWay(address, { ended: unsent.reached(going).catch(() => false).then(was => { if (!was) giveBack(address, typed); }), typed: { ...typed, going } }) : giveBack(address, typed);
  const elementFor = view => {
    const address = L.addressOf(view), key = view.id + ' ' + address;
    if (shown.has(key)) return shown.get(key);
    const element = renderView(address), held = waiting.get(address) ?? [];
    shown.set(key, element);
    waiting.delete(address);
    for (const typed of held) unpack(element, typed);
    kept.take(address).then(left => { for (const typed of left) comeBack(address, typed); });
    element.addEventListener('sending', ({ detail }) => {
      underWay(address, detail);
    });
    element.addEventListener('returned', event => comeBack(address, event.detail));
    return element;
  };
  const moving = new Set();   // the elements of views on their way to another window, which have what was typed with them
  const forget = current => {
    const stays = new Set(current.columns.flatMap(c => c.stacks.flatMap(s => s.views.map(v => v.id + ' ' + L.addressOf(v)))));
    for (const [key, element] of shown) if (!stays.has(key)) {
      const address = key.slice(key.indexOf(' ') + 1), typed = moving.has(element) ? {} : pack(element);
      shown.delete(key);
      if (Object.keys(typed).length) keep(address, typed);
      element.dispatchEvent(new Event('gone'));
    }
  };
  // Text is kept shortly after it was typed, and at once when the page goes.
  let saving = null;
  const save = () => {
    clearTimeout(saving); saving = null;
    if (ending.signal.aborted) return;
    const typed = new Map(waiting);
    for (const [address, all] of sending) if (all.length) typed.set(address, [...typed.get(address) ?? [], ...all.map(one => one.typed)]);
    for (const [key, element] of shown) { const address = key.slice(key.indexOf(' ') + 1); typed.set(address, [...typed.get(address) ?? [], pack(element)]); }
    kept.save(typed);
  };
  const saveSoon = () => { saving ??= setTimeout(save, 400); };

  function tab(stack, view) {
    const what = describe(L.addressOf(view)), active = view.id === stack.active;
    return el('div', { class: 'tab' + (active ? ' active' : ''), role: 'tab', 'aria-selected': String(active), tabindex: active ? '0' : '-1', title: what.title, dataset: { view: view.id } },
      icon(what.icon), el('span', { class: 'title truncate' }, what.short ?? what.title),
      !active && what.unread ? el('span', { class: 'unread', title: 'New since you last looked' }) : null,
      el('button', { class: 'icon-button', 'aria-label': 'Close ' + what.title, dataset: { close: view.id } }, icon('close')));
  }
  function stackElement(stack, focused) {
    const view = stack.views.find(one => one.id === stack.active);
    const act = (name, label, enabled, run) => el('button', { class: 'icon-button', 'aria-label': label, title: label, disabled: !enabled, onclick: run }, icon(name));
    return el('section', { class: 'stack' + (focused ? ' focused' : ''), style: `flex: ${stack.size} 1 0`, dataset: { stack: stack.id } },
      el('header', { class: 'tabs' },
        el('div', { class: 'tab-list', role: 'tablist' }, stack.views.map(one => tab(stack, one))),
        el('div', { class: 'tab-actions' },
          act('back', 'Back', L.canGoBack(layout.get(), view), () => change(l => L.travel(l, view.id, -1))),
          act('forward', 'Forward', L.canGoForward(layout.get(), view), () => change(l => L.travel(l, view.id, 1))),
          act('more', 'More for this view', true, event => { const r = event.currentTarget.getBoundingClientRect(); showMenu(r.left, r.bottom + 4, menuForView(view.id)); }))),
      el('div', { class: 'view-host', role: 'tabpanel' }, elementFor(view)));
  }
  /** The gap between two panes: dragged, or moved with the arrows when it has the focus. */
  const splitter = (way, dataset, before, after) => el('div', { class: 'splitter ' + way, role: 'separator', tabindex: '0', 'aria-orientation': way, 'aria-label': way === 'vertical' ? 'Width of the columns beside this' : 'Height of the parts above and below this',
    'aria-valuenow': String(Math.round(100 * before / (before + after))), dataset });
  function draw(current) {
    forget(current);
    if (current.columns.length === 0) return drawEmpty();
    // A view keeps its element as the frame is rebuilt around it, but an element taken out and put back is scrolled to
    // its top. So where each was is put back: at its end if it was there, and otherwise where it stood.
    const scrolled = [...root.querySelectorAll('.scroll')].filter(node => node.scrollTop > 0)
      .map(node => ({ node, top: node.scrollTop, atEnd: node.scrollHeight - node.scrollTop - node.clientHeight < 40 }));
    keepTyping(root, () => fill(root, current.columns.flatMap((column, index) => [
      index > 0 ? splitter('vertical', { before: String(index) }, current.columns[index - 1].size, column.size) : null,
      el('div', { class: 'column', style: `flex: ${column.size} 1 0`, dataset: { column: column.id } }, column.stacks.flatMap((stack, row) => [
        row > 0 ? splitter('horizontal', { rows: column.id, before: String(row) }, column.stacks[row - 1].size, stack.size) : null,
        stackElement(stack, stack.id === current.focus)])),
    ])));
    for (const { node, top, atEnd } of scrolled) if (node.isConnected) node.scrollTop = atEnd ? node.scrollHeight : top;
  }
  let hints = null;
  function drawEmpty() {
    const stands = empty?.() ?? (hints ??= emptyState());
    if (stands.parentNode !== root || root.childNodes.length > 1) { fill(root, stands); stands.querySelector('[autofocus]')?.focus(); }
  }
  const emptyState = () => el('div', { class: 'workspace-empty' }, el('h2', {}, 'Nothing open'), el('ul', {},
    el('li', {}, 'Click anything on the left to open it here.'),
    el('li', {}, 'Middle-click or Ctrl+click opens it beside what you have.'),
    el('li', {}, 'Drag a tab to an edge to split the space.'),
    el('li', {}, el('kbd', {}, 'Ctrl'), ' ', el('kbd', {}, 'K'), ' finds anything.')));

  // A change of focus alone only moves the highlight: rebuilding under the pointer would lose the click that caused it.
  const stopDrawing = layout.subscribe((current, previous) => {
    saveSoon();
    if (current.columns !== previous.columns) return draw(current);
    for (const stack of root.querySelectorAll('.stack')) stack.classList.toggle('focused', stack.dataset.stack === current.focus);
  });

  root.addEventListener('pointerdown', event => {
    const stack = event.target.closest('.stack');
    if (stack) change(l => L.focusStack(l, stack.dataset.stack));
    if (event.button === 1) event.preventDefault();   // no scroll-by-dragging on a middle click
  }, true);
  root.addEventListener('click', event => {
    const close = event.target.closest('[data-close]'), onTab = event.target.closest('.tab');
    if (close) change(l => L.close(l, close.dataset.close));
    else if (onTab) change(l => L.activate(l, onTab.dataset.view));
  });
  root.addEventListener('auxclick', event => {
    const onTab = event.target.closest('.tab');
    if (onTab && event.button === 1) change(l => L.close(l, onTab.dataset.view));
  });
  root.addEventListener('contextmenu', event => {
    const onTab = event.target.closest('.tab');
    if (!onTab) return;
    event.preventDefault();
    showMenu(event.clientX, event.clientY, menuForView(onTab.dataset.view));
  });
  root.addEventListener('keydown', event => {
    const onTab = event.target.closest('.tab');
    if (!onTab || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return;
    const next = event.key === 'ArrowLeft' ? onTab.previousElementSibling : onTab.nextElementSibling;
    if (!next) return;
    change(l => L.activate(l, next.dataset.view));
    root.querySelector(`.tab[data-view="${next.dataset.view}"]`)?.focus();
  });

  // The side buttons of a mouse go back and forward in the view under the pointer; Alt+Left and Alt+Right in the view in use.
  // While something lies over the workspace, such as the settings, both go back and forward in that.
  const travel = (step, stackId = layout.get().focus) => {
    if (travelOverlay(step)) return;
    const stack = L.findStack(layout.get(), stackId)?.stack;
    if (stack) change(l => L.travel(L.focusStack(l, stack.id), stack.active, step));
  };
  const sideButton = event => event.button === 3 ? -1 : event.button === 4 ? 1 : 0;
  const ending = new AbortController(), whileShown = { signal: ending.signal };   // what listens on the window stops with the workspace
  for (const kind of ['input', 'click']) root.addEventListener(kind, saveSoon);
  addEventListener('pagehide', save, whileShown);
  addEventListener('mousedown', event => { if (sideButton(event)) event.preventDefault(); }, whileShown);
  addEventListener('mouseup', event => {
    if (!sideButton(event)) return;
    event.preventDefault();   // the browser's own back and forward would leave the app
    travel(sideButton(event), event.target.closest?.('.stack')?.dataset.stack);
  }, whileShown);
  addEventListener('keydown', event => {
    if (!event.altKey || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return;
    event.preventDefault();
    travel(event.key === 'ArrowLeft' ? -1 : 1);
  }, whileShown);

  // Ctrl+F, or Cmd+F, finds in the view in use, and F3 or Ctrl+G goes on to the next match, or with Shift to the one before,
  // in place of the browser's own search of the whole page. Where something lies over the workspace, such as the
  // settings, the keys are left alone.
  addEventListener('keydown', event => {
    const held = event.ctrlKey || event.metaKey, key = event.key.toLowerCase();
    const again = (key === 'f3' && !held) || (key === 'g' && held);
    if (!again && !(key === 'f' && held) || event.altKey || document.querySelector('.overlay')) return;
    const stack = event.target.closest?.('.stack') ?? root.querySelector('.stack.focused') ?? root.querySelector('.stack');
    if (!stack?.querySelector('.view-body')) return;
    event.preventDefault();
    if (again) findAgain(stack, event.shiftKey ? -1 : 1); else openFind(stack);
  }, whileShown);

  // Ctrl+W, or Cmd+W, closes the view in use. In a browser the key is the browser's.
  if (windows) addEventListener('keydown', event => {
    if (event.key.toLowerCase() !== 'w' || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
    event.preventDefault();
    const view = L.focusedView(layout.get());
    if (view && !document.querySelector('.overlay')) change(l => L.close(l, view.id));
  }, whileShown);

  /**
   * Puts the plain id of a thing on the clipboard, since a link shows it as something to open and an article shows its
   * title instead; or the address that opens it, to send to someone.
   */
  const copyItems = (address, post) => {
    const id = idOf(address, post), link = linkOf?.(address, post) ?? null;
    const copies = (label, text, what) => ({ label, run: async () => {
      try { await navigator.clipboard.writeText(text); } catch { sayRefused(`${what} was not copied`, 'This page may not write to the clipboard here.'); }
    } });
    return !id && !link ? [] : ['divider', ...(id ? [copies('Copy ' + id, id, id)] : []), ...(link ? [copies('Copy link', link, 'The link')] : [])];
  };

  /** Everything a drag can do to a view, as menu items: the keyboard's way to the same places. */
  function menuForView(viewId) {
    const current = layout.get(), found = L.findView(current, viewId);
    const to = (label, target) => ({ label, disabled: !L.canMove(current, viewId, target), run: () => change(l => L.move(l, viewId, target)) });
    const neighbour = by => current.columns[found.columnIndex + by]?.stacks[0].id ?? '';
    const otherRow = found.column.stacks[found.stackIndex === 0 ? 1 : 0];
    return [
      to('Move to a new column on the right', { column: found.columnIndex + 1 }),
      to('Move to a new column on the left', { column: found.columnIndex }),
      to('Move to the column on the right', { stack: neighbour(1) }),
      to('Move to the column on the left', { stack: neighbour(-1) }),
      otherRow ? to('Move to the other row', { stack: otherRow.id }) : to('Split off below', { split: found.stack.id, half: 'bottom' }),
      ...(windows ? ['divider',
        { label: 'Move to a window of its own', disabled: windows.secondary && current.columns.length === 1 && current.columns[0].stacks.length === 1 && found.stack.views.length === 1, run: () => sendAway(L.addressOf(found.view), windows.openWindow) },
        ...(windows.secondary ? [{ label: 'Move to the main window', run: () => sendAway(L.addressOf(found.view), windows.toMain) }] : [])] : []),
      ...copyItems(L.addressOf(found.view)), 'divider',
      { label: 'Close', run: () => change(l => L.close(l, viewId)) },
      { label: 'Close the other tabs', disabled: found.stack.views.length < 2,
        run: () => change(l => found.stack.views.filter(one => one.id !== viewId).reduce((next, one) => L.close(next, one.id), l)) },
    ];
  }
  const menuForAddress = (address, post) => [
    { label: 'Open', run: () => open(address) },
    { label: 'Open beside', hint: 'Ctrl+click', run: () => openBeside(address) },
    { label: 'Open in a new tab', run: () => openInTab(address) },
    ...(windows ? [{ label: 'Open in a new window', run: async () => { const { title } = describe(address); if (!await windows.openWindow({ address, title })) sayRefused(`${title} was not opened`, 'The new window did not start.'); } }] : []),
    ...copyItems(address, post),
  ];

  // Resizing: move the gap between two columns, or between the two rows of a column.
  const STEP = 32;   // how far one press of an arrow goes
  function resizing(splitter) {
    const across = splitter.classList.contains('vertical'), min = across ? 220 : 120, [before, after] = [splitter.previousElementSibling, splitter.nextElementSibling];
    const size = node => across ? node.getBoundingClientRect().width : node.getBoundingClientRect().height;
    // Every pane is first held at the size it has, so only the two beside the gap change.
    const panes = [...splitter.parentElement.children].filter(node => !node.classList.contains('splitter')), held = panes.map(size), [startBefore, startAfter] = [size(before), size(after)];
    panes.forEach((node, index) => { node.style.flex = `${held[index]} 1 0`; });
    return { across,
      move(far) {
        const by = Math.max(min - startBefore, Math.min(startAfter - min, far));
        before.style.flex = `${startBefore + by} 1 0`; after.style.flex = `${startAfter - by} 1 0`;
      },
      keep() {
        // Shares are kept small and relative, so a stored layout fits a window of any size.
        const sizes = panes.map(size), least = Math.min(...sizes), relative = sizes.map(one => Math.round(one / least * 1000) / 1000);
        change(l => across ? L.resizeColumns(l, relative) : L.resizeRows(l, splitter.dataset.rows, relative));
      } };
  }
  root.addEventListener('pointerdown', down => {
    const splitter = down.target.closest('.splitter');
    if (!splitter || down.button !== 0 || root.querySelector('.splitter.dragging')) return;   // one at a time, by the finger that began it
    down.preventDefault();
    const { across, move, keep } = resizing(splitter);
    splitter.classList.add('dragging');
    const moved = event => { if (event.pointerId === down.pointerId) move(across ? event.clientX - down.clientX : event.clientY - down.clientY); };
    const up = event => {
      if (event.pointerId !== down.pointerId) return;
      removeEventListener('pointermove', moved); removeEventListener('pointerup', up); removeEventListener('pointercancel', up);
      splitter.classList.remove('dragging');
      keep();
    };
    addEventListener('pointermove', moved); addEventListener('pointerup', up); addEventListener('pointercancel', up);
  });
  root.addEventListener('keydown', event => {
    if (!event.target.matches('.splitter')) return;
    const by = (event.target.matches('.vertical') ? { ArrowLeft: -STEP, ArrowRight: STEP } : { ArrowUp: -STEP, ArrowDown: STEP })[event.key];
    if (!by) return;
    event.preventDefault();
    const { rows, before } = event.target.dataset, { move, keep } = resizing(event.target);
    move(by); keep();
    // The panes were drawn anew around the same gap.
    [...root.querySelectorAll('.splitter')].find(one => one.dataset.rows === rows && one.dataset.before === before)?.focus();
  });

  /** Where something dragged to (x, y) would land. */
  function targetAt(x, y, source) {
    const current = layout.get();
    const allowed = target => L.canOpenAt(current, source.address, target);
    const box = (rect, part) => ({ left: rect.left + rect.width * (part.x ?? 0), top: rect.top + rect.height * (part.y ?? 0), width: rect.width * (part.w ?? 1), height: rect.height * (part.h ?? 1) });
    const bounds = root.getBoundingClientRect();
    if (x < bounds.left || x > bounds.right || y < bounds.top || y > bounds.bottom) return null;
    if (current.columns.length === 0) return { target: { column: 0 }, rect: box(bounds, { x: .02, y: .02, w: .96, h: .96 }) };
    const under = document.elementFromPoint(x, y);
    const line = (left, rect) => ({ left: left - 1.5, top: rect.top + 4, width: 3, height: rect.height - 8 });

    const gap = under?.closest('.splitter.vertical');
    if (gap) { const target = { column: Number(gap.dataset.before) }, rect = gap.getBoundingClientRect(); return allowed(target) ? { target, line: true, rect: line(rect.left + rect.width / 2, bounds) } : null; }

    const stackNode = under?.closest('.stack');
    if (!stackNode) {
      // The margin of the workspace: a new column at that end.
      const target = { column: x < bounds.left + bounds.width / 2 ? 0 : current.columns.length };
      return allowed(target) ? { target, line: true, rect: line(target.column === 0 ? bounds.left + 4 : bounds.right - 4, bounds) } : null;
    }
    const { stack, columnIndex } = L.findStack(current, stackNode.dataset.stack);
    const strip = under.closest('.tabs');
    if (strip) {
      const tabs = [...strip.querySelectorAll('.tab')].map(node => node.getBoundingClientRect());
      const index = tabs.findIndex(rect => x < rect.left + rect.width / 2), at = index < 0 ? tabs.length : index;
      const target = { stack: stack.id, index: at }, stripRect = strip.getBoundingClientRect();
      return allowed(target) ? { target, line: true, rect: line(at < tabs.length ? tabs[at].left : tabs.at(-1).right, stripRect) } : null;
    }
    const rect = stackNode.getBoundingClientRect(), [px, py] = [(x - rect.left) / rect.width, (y - rect.top) / rect.height];
    const columnRect = stackNode.closest('.column').getBoundingClientRect();
    const choices = [
      px < EDGE && { target: { column: columnIndex }, rect: box(columnRect, { w: .5 }) },
      px > 1 - EDGE && { target: { column: columnIndex + 1 }, rect: box(columnRect, { x: .5, w: .5 }) },
      py < HALF && { target: { split: stack.id, half: 'top' }, rect: box(rect, { h: .5 }) },
      py > 1 - HALF && { target: { split: stack.id, half: 'bottom' }, rect: box(rect, { y: .5, h: .5 }) },
      { target: { stack: stack.id }, rect: box(rect, {}) },
    ];
    return choices.find(choice => choice && allowed(choice.target)) ?? null;
  }
  const sourceOf = node => {
    const onTab = node.closest?.('.tab'), named = node.closest?.('[data-address]');
    if (onTab) { const view = L.findView(layout.get(), onTab.dataset.view)?.view; return view ? { address: L.addressOf(view), title: describe(L.addressOf(view)).title } : null; }
    return named ? { address: named.dataset.address, title: describe(named.dataset.address).title } : null;
  };
  // A view that goes to another window goes whole: where it has been, and what was typed in it and not sent.
  const packed = address => {
    const view = L.viewAt(layout.get(), address), carried = { address, title: describe(address).title };
    if (!view) return carried;
    return { ...carried, trail: view.trail, at: view.at, typed: pack(elementFor(view)) };
  };
  /** Gives a view to another window by `way`, and closes it here once it has a place there. What was not open here is only opened there. */
  const leaving = new Set();
  async function sendAway(address, way) {
    if (leaving.has(address)) return;
    leaving.add(address);
    const view = L.viewAt(layout.get(), address), element = view && elementFor(view);
    // The tab can be closed meanwhile, and the same opened again: that is another view, and stays with what is typed in it.
    const still = () => { const now = L.viewAt(layout.get(), address); return now && elementFor(now) === element ? now : null; };
    if (element) element.inert = true;   // what was typed from here on would not go along
    const stays = () => { leaving.delete(address); if (element) element.inert = false; };
    // A message on its way may yet come back unsent, and only here, so it is waited for.
    const first = view && sending.get(address) || [];
    if (first.length && !await Promise.race([Promise.all(first.map(one => one.ended)).then(() => true), new Promise(done => setTimeout(done, PATIENCE, false))])) {
      stays(); windows.carryBack();
      return sayRefused(`${describe(address).title} was not moved`, 'A message in it is still being sent. Move it once that is done.');
    }
    if (view && !still()) { stays(); return windows.carryBack(); }
    // From here until the other window has answered, what was typed is on its way, whatever becomes of the view here.
    const carried = packed(address);
    moving.add(element);
    const got = await way(carried).catch(() => false), left = view && still();
    if (got && left) change(l => L.close(l, left.id));
    moving.delete(element);
    stays();
    if (got) return;
    if (view && !left) giveBack(address, carried.typed);
    sayRefused(`${carried.title} was not moved`, 'The other window did not take it in. It is still here as it was.');
  }
  /** Takes in a view another window gave, at a point of this one where it can land there, else as a tab of the stack in use. True when it is held here. */
  function takeIn({ x, y, carried }) {
    const target = x === undefined ? null : targetAt(x, y, carried)?.target;
    change(l => {
      const opened = target ? L.openAt(l, carried.address, target) : L.openInTab(l, carried.address), view = L.viewAt(opened, carried.address);
      return view && carried.trail ? L.withTrail(opened, view.id, carried.trail, carried.at) : opened;
    });
    const view = L.viewAt(layout.get(), carried.address);
    if (view && carried.typed) unpack(elementFor(view), carried.typed);
    return Boolean(view);
  }
  /** Takes in what another window gave as `landing`, unless that window has been told meanwhile that it stays there. */
  async function land({ landing, ...landed }) {
    if (!await windows.taking(landing)) return;
    let got = false;
    try { got = takeIn(landed); } finally { windows.received(landing, got); }
  }
  enableDrag(document.body, { sourceOf, targetAt, drop: (source, target) => change(l => L.openAt(l, source.address, target)),
    outside: windows && { over: source => windows.carry(source), back: () => windows.carryBack(), drop: source => sendAway(source.address, windows.drop) } });
  let over = null;
  const noLonger = () => { over?.remove(); over = null; };
  const stopWindows = windows ? [
    windows.onCarriedOver(at => { if (!at) return noLonger(); over ??= createMark(); over.show(targetAt(at.x, at.y, at)); }),
    windows.onLanded(landed => { noLonger(); land(landed); }),
  ] : [];

  draw(layout.get());
  /** Names the tabs again, in place: what a tab stands for may have been read or renamed since it was drawn. */
  const retitle = () => {
    if (layout.get().columns.length === 0) return drawEmpty();
    for (const tabElement of root.querySelectorAll('.tab')) {
      const found = L.findView(layout.get(), tabElement.dataset.view);
      if (!found) continue;
      const what = describe(L.addressOf(found.view));
      tabElement.title = what.title;
      tabElement.querySelector('.title').textContent = what.short ?? what.title;
    }
  };
  /** Ends the workspace: its views stop following what they show, and nothing listens any more. */
  const stop = () => { save(); kept.stop(); stopDrawing(); ending.abort(); noLonger(); for (const stopOne of stopWindows) stopOne(); for (const element of shown.values()) element.dispatchEvent(new Event('gone')); shown.clear(); };
  return { open, openBeside, openInTab, menuForAddress, land, retitle, stop };
}
