// What a person expects of any program's window, which a browser gives its pages and Electron does not: a menu under the
// right mouse button, and keys for the zoom.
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

export function giveManners(contents, { Menu, clipboard }) {
  const zoom = step => contents.setZoomLevel(step === 0 ? 0 : Math.min(MOST, Math.max(LEAST, contents.getZoomLevel() + step * STEP)));
  contents.on('context-menu', (event, params) => {
    const items = menuFor(params, { contents, clipboard });
    if (items.length) Menu.buildFromTemplate(items).popup();
  });
  contents.on('before-input-event', (event, input) => { const step = zoomOf(input); if (step !== null) { event.preventDefault(); zoom(step); } });
  contents.on('zoom-changed', (event, direction) => zoom(direction === 'in' ? 1 : -1));   // Ctrl and the wheel
}
