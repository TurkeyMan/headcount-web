// The menu under the right mouse button, and the zoom keys.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { menuFor, zoomOf } from '../src/manners.js';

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
