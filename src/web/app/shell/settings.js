// Settings: a window of its own over the workspace, with its categories grouped by whose settings they are.
import { PLAIN, el, fill } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { showOverlay } from '../ui/overlay.js';
import { skeleton } from '../ui/parts.js';
import { THEMES } from './theme.js';

const SCOPES = [
  { title: 'Personal', pages: ['Appearance', 'Notifications', 'Accounts'] },
  { title: 'Company', pages: ['General', 'Roles', 'Projects', 'Integrations'] },
  { title: 'Server', pages: ['Users', 'Updates'] },
];

/** state: the store of the person's choices; only the theme is live in the scaffold. page: the one to show first. */
export function showSettings(state, page = 'Appearance') {
  const body = el('div', { class: 'pane-body scroll' }), heading = el('h3');
  const setting = (label, help, control) => el('div', { class: 'setting' }, el('span', { class: 'label' }, label), el('span', { class: 'help' }, help), el('span', { class: 'control' }, control));
  const appearance = () => [
    setting('Colours', 'A scheme for the whole app. More can be added; tell us which you keep.', el('select', { class: 'field', 'aria-label': 'Theme',
      onchange: event => state.set(now => ({ ...now, theme: event.target.value })) },
      THEMES.map(theme => el('option', { value: theme.id, selected: theme.id === state.get().theme }, theme.title))))];
  const placeholder = () => [
    setting(skeleton(30), skeleton(70), el('span', { class: 'source' }, 'Default')),
    setting(skeleton(40), skeleton(55), el('span', { class: 'source' }, 'Set by the company')),
    setting(skeleton(25), skeleton(62), el('span', { class: 'source' }, 'Default')),
    el('p', { class: 'placeholder-note', style: 'margin-top: 16px' }, 'Each setting will say where its value comes from.')];

  const rows = [];
  const show = page => {
    heading.textContent = page;
    fill(body, page === 'Appearance' ? appearance() : placeholder());
    for (const one of rows) one.setAttribute('aria-current', String(one.textContent === page));
  };
  const nav = el('nav', {}, el('h2', {}, 'Settings'), SCOPES.map(scope => [
    el('div', { class: 'section-title' }, scope.title),
    scope.pages.map(page => { const one = el('button', { class: 'row', onclick: () => show(page) }, page); rows.push(one); return one; })]));
  const close = showOverlay(el('div', { class: 'window settings' }, nav,
    el('div', { class: 'pane' }, el('header', { class: 'pane-head' }, heading,
      el('button', { class: 'icon-button', 'aria-label': 'Close settings', onclick: () => close() }, icon('close'))), body)), { label: 'Settings' });
  show(page);
}
