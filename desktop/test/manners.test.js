// The menu under the right mouse button, and the zoom keys.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { giveManners, keptZooms, menuFor, zoomOf } from '../src/manners.js';

const can = { canCut: false, canCopy: false, canPaste: true, canSelectAll: true };
const clicked = given => ({ misspelledWord: '', dictionarySuggestions: [], isEditable: false, editFlags: can, linkURL: '', selectionText: '', ...given });
const named = items => items.map(one => one.label ?? one.role ?? '-').join(' ');

test('the menu offers what fits what was clicked', () => {
  const done = [], tools = { contents: { replaceMisspelling: word => done.push(word), session: { addWordToSpellCheckerDictionary: word => done.push('+' + word) } }, clipboard: { writeText: text => done.push(text) } };
  assert.deepEqual(menuFor(clicked({}), tools), []);
  assert.equal(named(menuFor(clicked({ selectionText: 'some words' }), tools)), 'copy');
  const typing = menuFor(clicked({ isEditable: true }), tools);
  assert.equal(named(typing), 'cut copy paste selectAll');
  assert.deepEqual(typing.map(one => one.enabled), [false, false, true, true]);
  const wrong = menuFor(clicked({ isEditable: true, misspelledWord: 'teh', dictionarySuggestions: ['the', 'ten'] }), tools);
  assert.equal(named(wrong), 'the ten Add to dictionary - cut copy paste selectAll');
  wrong[0].click(); wrong[2].click();
  assert.equal(named(menuFor(clicked({ isEditable: true, misspelledWord: 'xqz' }), tools)), 'No suggestions Add to dictionary - cut copy paste selectAll');
  const link = menuFor(clicked({ linkURL: 'https://serve.example/x', selectionText: 'x' }), tools);
  assert.equal(named(link), 'Copy link - copy');
  link[0].click();
  assert.deepEqual(done, ['the', '+teh', 'https://serve.example/x']);
  assert.deepEqual(menuFor(clicked({ linkURL: 'app://headcount/app/#x' }), tools), [], 'an address of the app is of no use elsewhere');
});

test('Ctrl with plus, minus and nought is the zoom, and nothing else is', () => {
  const press = (key, more = {}) => zoomOf({ type: 'keyDown', control: true, meta: false, alt: false, key, ...more });
  assert.deepEqual(['+', '=', '-', '0', 'w'].map(key => press(key)), [1, 1, -1, 0, null]);
  assert.deepEqual([press('-', { control: false }), press('-', { alt: true }), press('-', { type: 'keyUp' })], [null, null, null]);
});

test('the zoom of a page is kept by the app as it changes, and is the page\'s again the next time', () => {
  const folder = mkdtempSync(join(tmpdir(), 'headcount-zoom-')), file = join(folder, 'zoom.json'), page = 'app://s-one/app/';
  const window = (zooms, url = page) => {
    const contents = Object.assign(new EventEmitter(), { level: 0, url, getURL() { return this.url; }, getZoomLevel() { return this.level; }, setZoomLevel(level) { this.level = level; } });
    giveManners(contents, { Menu: null, clipboard: null, zooms });
    return contents;
  };
  const press = (contents, key) => contents.emit('before-input-event', { preventDefault() {} }, { type: 'keyDown', control: true, meta: false, alt: false, key });
  const written = () => JSON.parse(readFileSync(file, 'utf8'));
  try {
    const first = window(keptZooms(() => file));
    assert.equal(keptZooms(() => file).of(page), null);
    press(first, '-'); press(first, '-');
    assert.equal(first.level, -1);
    assert.deepEqual(written(), { 's-one': -1 }, 'it is written down as it changes');
    // Started again, a window that comes to the page is given its zoom, whatever Chromium made of it. Another page is left as it is.
    const again = window(keptZooms(() => file), 'about:blank');
    again.level = 2;
    again.emit('did-navigate', {}, 'app://s-two/app/');
    assert.equal(again.level, 2);
    again.emit('did-navigate', {}, page);
    assert.equal(again.level, -1);
    // The whole size is kept as well, so that an earlier one does not come back.
    press(first, '0');
    assert.deepEqual(written(), { 's-one': 0 });
    assert.equal(keptZooms(() => file).of(page), 0);
    // What is no page of the app has no zoom kept, and what the file says that is no zoom is not followed.
    first.url = 'https://elsewhere.example/app/';
    press(first, '=');
    assert.deepEqual(written(), { 's-one': 0 });
    for (const [kept, level] of [['not json', null], ['[1]', null], ['{"s-one":"big"}', null], ['{"s-one":99}', 5], ['{"s-one":-99}', -3]]) {
      writeFileSync(file, kept);
      assert.equal(keptZooms(() => file).of(page), level, kept);
    }
    // Where it cannot be written down, the zoom changes all the same, and is written down with the next change that can be.
    const blocked = join(folder, 'blocked'), inside = join(blocked, 'zoom.json'), unkept = keptZooms(() => inside), third = window(unkept);
    writeFileSync(blocked, 'a file where the folder would be');
    press(third, '-');
    assert.deepEqual([third.level, unkept.of(page)], [-0.5, -0.5]);
    rmSync(blocked);
    press(third, '-');
    assert.deepEqual([third.level, JSON.parse(readFileSync(inside, 'utf8'))], [-1, { 's-one': -1 }]);
  } finally { rmSync(folder, { recursive: true, force: true }); }
});
