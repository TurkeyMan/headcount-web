// What a person expects of any program's window, which a browser gives its pages and Electron does not: a menu under the
// right mouse button, and keys for the zoom.
import { pageHost } from './addresses.js';
import { readJson, writeWhole } from './vault.js';

const STEP = 0.5, LEAST = -3, MOST = 5;

/** The menu for what was clicked, `params` being Electron's account of it. Empty where there is nothing to do with it. */
export function menuFor(params, { contents, clipboard }) {
  const { misspelledWord: word, isEditable, editFlags: can, linkURL } = params;
  const parts = [
    word ? [...(params.dictionarySuggestions.length ? params.dictionarySuggestions.slice(0, 5).map(label => ({ label, click: () => contents.replaceMisspelling(label) })) : [{ label: 'No suggestions', enabled: false }]),
      { label: 'Add to dictionary', click: () => contents.session.addWordToSpellCheckerDictionary(word) }] : [],
    /^https?:/i.test(linkURL) ? [{ label: 'Copy link', click: () => clipboard.writeText(linkURL) }] : [],
    isEditable ? [{ role: 'cut', enabled: can.canCut }, { role: 'copy', enabled: can.canCopy }, { role: 'paste', enabled: can.canPaste }, { role: 'selectAll', enabled: can.canSelectAll }]
      : params.selectionText.trim() ? [{ role: 'copy' }] : [],
  ].filter(part => part.length);
  return parts.flatMap((part, index) => index ? [{ type: 'separator' }, ...part] : part);
}

/** What a key does to the zoom: 1, -1, 0 for back to the whole size, or null for nothing. */
export function zoomOf({ type, control, meta, alt, key }) {
  if (type !== 'keyDown' || !(control || meta) || alt) return null;
  return { '+': 1, '=': 1, '-': -1, _: -1, 0: 0 }[key] ?? null;
}

/**
 * The zoom of each page of the app, as the app keeps it itself in the file that `file()` names: { of(url), keep(url, level) },
 * `of` giving null where none is kept. Chromium keeps the zoom of a page too, but writes it down late, and not at all when
 * the app ends before that. The whole size is kept like any other, or what Chromium wrote down earlier would come back.
 */
export function keptZooms(file) {
  let all = null;
  const read = () => { if (!all) { const kept = readJson(file()); all = kept && typeof kept === 'object' && !Array.isArray(kept) ? kept : {}; } return all; };
  return {
    of(url) { const host = pageHost(url), level = host && Object.hasOwn(read(), host) ? read()[host] : null; return Number.isFinite(level) ? Math.min(MOST, Math.max(LEAST, level)) : null; },
    // Where it cannot be written down, as on a full disk, the zoom is the page's until the app ends, and the next change writes it down again.
    keep(url, level) { const host = pageHost(url); if (host) { read()[host] = level; try { writeWhole(file(), JSON.stringify(all)); } catch { /* kept here alone for now */ } } },
  };
}

/** zooms: see keptZooms. */
export function giveManners(contents, { Menu, clipboard, zooms }) {
  const zoom = step => {
    const level = step === 0 ? 0 : Math.min(MOST, Math.max(LEAST, contents.getZoomLevel() + step * STEP));
    contents.setZoomLevel(level);
    zooms.keep(contents.getURL(), level);
  };
  // A page is shown at the zoom the app kept for it, whatever Chromium still knows of it.
  contents.on('did-navigate', (event, url) => { const level = zooms.of(url); if (level !== null) contents.setZoomLevel(level); });
  contents.on('context-menu', (event, params) => {
    const items = menuFor(params, { contents, clipboard });
    if (items.length) Menu.buildFromTemplate(items).popup();
  });
  contents.on('before-input-event', (event, input) => { const step = zoomOf(input); if (step !== null) { event.preventDefault(); zoom(step); } });
  contents.on('zoom-changed', (event, direction) => zoom(direction === 'in' ? 1 : -1));   // Ctrl and the wheel
}
