// The workspace layout: opening, opening beside, tabs, closing, going back, and moving a view to each kind of target.
import assert from 'node:assert/strict';
import { activate, addressOf, canGoBack, canGoForward, canMove, canOpenAt, close, emptyLayout, findView, focusedView, focusStack, move, open, openAt, openBeside, openInTab,
  resizeColumns, resizeRows, restoreLayout, travel, viewAt, withTrail } from '../../src/web/core/workspace-layout.js';

/** The layout as a picture: columns separated by " | ", rows by " / ", the shown tab in [brackets], the focused stack starred. */
const picture = layout => layout.columns.map(column => column.stacks.map(stack =>
  (stack.id === layout.focus ? '*' : '') + stack.views.map(view => view.id === stack.active ? `[${addressOf(view)}]` : addressOf(view)).join(' ')).join(' / ')).join(' | ');
const id = (layout, address) => viewAt(layout, address).id;
const stackOf = (layout, address) => findView(layout, id(layout, address)).stack.id;
const frozen = value => { Object.freeze(value); if (value && typeof value === 'object') Object.values(value).forEach(frozen); return value; };
/** Builds a layout through the public functions, freezing each step so any function that changed its input would throw. */
const build = (...steps) => steps.reduce((layout, step) => frozen(step(layout)), frozen(emptyLayout()));

// Opening.
let l = build(x => open(x, 'chat/@riley'));
assert.equal(picture(l), '*[chat/@riley]');
l = build(() => l, x => open(x, 'ticket/T-1'));
assert.equal(picture(l), '*[ticket/T-1]', 'a click goes: the view moves on');
assert.ok(canGoBack(l, focusedView(l)) && !canGoForward(l, focusedView(l)));
l = build(() => l, x => travel(x, focusedView(x).id, -1));
assert.equal(picture(l), '*[chat/@riley]');
assert.ok(canGoForward(l, focusedView(l)));
l = build(() => l, x => travel(x, focusedView(x).id, -5), x => travel(x, focusedView(x).id, 9));
assert.equal(picture(l), '*[ticket/T-1]', 'travel stops at the ends of the trail');
l = build(() => l, x => travel(x, focusedView(x).id, -1), x => open(x, 'kb/notes'));
assert.deepEqual(focusedView(l).trail, ['chat/@riley', 'kb/notes'], 'going somewhere new after going back drops the forward trail');

// Opening beside: a new column while there is room, then a tab in the neighbour.
l = build(x => open(x, 'chat/@riley'), x => openBeside(x, 'ticket/T-1'));
assert.equal(picture(l), '[chat/@riley] | *[ticket/T-1]');
l = build(() => l, x => activate(x, id(x, 'chat/@riley')), x => openBeside(x, 'chat/@sam'));
assert.equal(picture(l), '[chat/@riley] | *[chat/@sam] | [ticket/T-1]', 'beside means to the right of what is focused');
l = build(() => l, x => openBeside(x, 'kb/notes'));
assert.equal(picture(l), '[chat/@riley] | [chat/@sam] | *ticket/T-1 [kb/notes]', 'no room: a tab in the column to the right');
l = build(() => l, x => openBeside(x, 'ticket/T-2'));
assert.equal(picture(l), '[chat/@riley] | *chat/@sam [ticket/T-2] | ticket/T-1 [kb/notes]', 'from the last column: a tab in the column to the left');
assert.equal(picture(build(x => open(x, 'a'), x => openBeside(x, 'b', { maxColumns: 1 }))), '*a [b]');
assert.equal(picture(build(x => openBeside(x, 'a'))), '*[a]');

// One home: opening what is already open goes to it, from anywhere and by any way of opening.
for (const again of [open, openBeside, openInTab]) {
  const there = build(() => l, x => again(x, 'chat/@riley'));
  assert.equal(picture(there), '*[chat/@riley] | chat/@sam [ticket/T-2] | ticket/T-1 [kb/notes]');
}
l = build(() => l, x => openInTab(x, 'kb/other'));
assert.equal(picture(l), '[chat/@riley] | *chat/@sam ticket/T-2 [kb/other] | ticket/T-1 [kb/notes]');
l = build(() => l, x => activate(x, id(x, 'chat/@sam')));
assert.equal(picture(l), '[chat/@riley] | *[chat/@sam] ticket/T-2 kb/other | ticket/T-1 [kb/notes]');

// Closing.
l = build(() => l, x => close(x, id(x, 'chat/@sam')));
assert.equal(picture(l), '[chat/@riley] | *[ticket/T-2] kb/other | ticket/T-1 [kb/notes]', 'the tab beside shows next');
l = build(() => l, x => close(x, id(x, 'kb/other')));
assert.equal(picture(l), '[chat/@riley] | *[ticket/T-2] | ticket/T-1 [kb/notes]', 'closing a hidden tab changes nothing else');
l = build(() => l, x => close(x, id(x, 'ticket/T-2')));
assert.equal(picture(l), '[chat/@riley] | *ticket/T-1 [kb/notes]', 'an emptied column goes and the focus moves to its neighbour');
l = build(() => l, x => close(x, id(x, 'kb/notes')), x => close(x, id(x, 'ticket/T-1')));
assert.equal(picture(l), '*[chat/@riley]');
l = build(() => l, x => close(x, id(x, 'chat/@riley')));
assert.deepEqual(l, { columns: [], focus: null, next: l.next });
assert.equal(close(l, 'v999'), l);

// Moving: onto a stack as a tab.
const three = build(x => open(x, 'a'), x => openBeside(x, 'b'), x => openInTab(x, 'c'), x => openBeside(x, 'd'));
assert.equal(picture(three), '[a] | b [c] | *[d]');
l = build(() => three, x => move(x, id(x, 'd'), { stack: stackOf(x, 'a') }));
assert.equal(picture(l), '*a [d] | b [c]', 'joins the stack at the end, shown and focused; its empty column goes');
l = build(() => three, x => move(x, id(x, 'd'), { stack: stackOf(x, 'b'), index: 1 }));
assert.equal(picture(l), '[a] | *b [d] c', 'joins at the place it was dropped on the tab strip');
l = build(() => three, x => move(x, id(x, 'b'), { stack: stackOf(x, 'b'), index: 2 }));
assert.equal(picture(l), '[a] | *c [b] | [d]', 'reordering within a strip counts positions before the move');
l = build(() => three, x => move(x, id(x, 'c'), { stack: stackOf(x, 'b'), index: 0 }));
assert.equal(picture(l), '[a] | *[c] b | [d]');

// Moving: to a new column.
l = build(() => three, x => move(x, id(x, 'c'), { column: 0 }));
assert.equal(picture(l), '*[c] | [a] | [b] | [d]');
l = build(() => three, x => move(x, id(x, 'c'), { column: 3 }));
assert.equal(picture(l), '[a] | [b] | [d] | *[c]');
l = build(() => three, x => move(x, id(x, 'a'), { column: 3 }));
assert.equal(picture(l), 'b [c] | [d] | *[a]', 'a whole column moved across keeps the order of the rest');
assert.equal(canMove(three, id(three, 'a'), { column: 0 }), false, 'a column cannot move next to itself');
assert.equal(canMove(three, id(three, 'a'), { column: 1 }), false);
assert.equal(canMove(three, id(three, 'c'), { column: 1 }), true, 'one tab of several can become its own column right there');
assert.equal(canMove(three, id(three, 'a'), { column: 9 }), false);

// Moving: splitting a column into two rows, and no further.
l = build(() => three, x => move(x, id(x, 'd'), { split: stackOf(x, 'a'), half: 'bottom' }));
assert.equal(picture(l), '[a] / *[d] | b [c]');
const split = l;
l = build(() => three, x => move(x, id(x, 'd'), { split: stackOf(x, 'a'), half: 'top' }));
assert.equal(picture(l), '*[d] / [a] | b [c]');
l = build(() => three, x => move(x, id(x, 'c'), { split: stackOf(x, 'b'), half: 'top' }));
assert.equal(picture(l), '[a] | *[c] / [b] | [d]', 'one tab of a stack can split off within its own column');
assert.equal(canMove(three, id(three, 'a'), { split: stackOf(three, 'a'), half: 'top' }), false, 'a lone view cannot split from itself');
assert.equal(canMove(split, id(split, 'b'), { split: stackOf(split, 'a'), half: 'top' }), false, 'a column holds two rows at most');
assert.equal(move(split, id(split, 'b'), { split: stackOf(split, 'a'), half: 'top' }), split, 'a move that is not allowed changes nothing');
l = build(() => split, x => move(x, id(x, 'd'), { split: stackOf(x, 'a'), half: 'top' }));
assert.equal(picture(l), '*[d] / [a] | b [c]', 'the two rows of a column can swap');
l = build(() => split, x => move(x, id(x, 'b'), { stack: stackOf(x, 'd') }));
assert.equal(picture(l), '[a] / *d [b] | [c]', 'a row takes tabs like any stack');
l = build(() => split, x => close(x, id(x, 'd')));
assert.equal(picture(l), '*[a] | b [c]', 'closing the focused row focuses the other row');
assert.equal(canMove(three, 'v999', { column: 0 }), false);
assert.equal(canMove(three, id(three, 'a'), { stack: 's999' }), false);
assert.equal(canMove(three, id(three, 'a'), { split: stackOf(three, 'b'), half: 'left' }), false);
assert.equal(canMove(three, id(three, 'a'), {}), false);

// Opening at a target: a drop from outside the workspace.
assert.equal(picture(build(x => openAt(x, 'a', { column: 0 }))), '*[a]', 'an empty workspace takes its first column');
l = build(() => three, x => openAt(x, 'e', { column: 0 }));
assert.equal(picture(l), '*[e] | [a] | b [c] | [d]');
l = build(() => three, x => openAt(x, 'e', { stack: stackOf(x, 'b'), index: 1 }));
assert.equal(picture(l), '[a] | *b [e] c | [d]');
l = build(() => three, x => openAt(x, 'e', { stack: stackOf(x, 'd'), index: 0 }));
assert.equal(picture(l), '[a] | b [c] | *[e] d', 'a place on the strip of the focused stack is kept');
l = build(() => three, x => openAt(x, 'e', { split: stackOf(x, 'd'), half: 'top' }));
assert.equal(picture(l), '[a] | b [c] | *[e] / [d]');
l = build(() => three, x => openAt(x, 'a', { stack: stackOf(x, 'd') }));
assert.equal(picture(l), 'b [c] | *d [a]', 'what is already open is moved, not opened twice');
assert.equal(canOpenAt(split, 'e', { split: stackOf(split, 'a'), half: 'top' }), false);
assert.equal(openAt(split, 'e', { split: stackOf(split, 'a'), half: 'top' }), split);
assert.equal(canOpenAt(three, 'e', { stack: 's999' }), false);
assert.equal(canOpenAt(three, 'e', { column: 4 }), false);
assert.equal(canOpenAt(three, 'a', { column: 0 }), false, 'for something open, the rules of moving apply');

// Focus and sizes.
l = build(() => three, x => focusStack(x, stackOf(x, 'a')));
assert.equal(picture(l), '*[a] | b [c] | [d]');
assert.equal(focusStack(three, 's999'), three);
l = build(() => three, x => resizeColumns(x, [2, 1, 1]));
assert.deepEqual(l.columns.map(column => column.size), [2, 1, 1]);
assert.equal(resizeColumns(three, [1, 1]), three, 'sizes must match the columns');
assert.equal(resizeColumns(three, [1, 0, 1]), three);
l = build(() => split, x => resizeRows(x, x.columns[0].id, [3, 1]));
assert.deepEqual(l.columns[0].stacks.map(stack => stack.size), [3, 1]);

// Ids never repeat, whatever was closed or moved.
{
  const busy = build(() => three, x => close(x, id(x, 'a')), x => openBeside(x, 'e'), x => move(x, id(x, 'e'), { column: 0 }), x => openInTab(x, 'f'));
  const ids = busy.columns.flatMap(column => [column.id, ...column.stacks.flatMap(stack => [stack.id, ...stack.views.map(view => view.id)])]);
  assert.equal(new Set(ids).size, ids.length);
}

// Storing and restoring.
assert.deepEqual(restoreLayout(JSON.stringify(split)), JSON.parse(JSON.stringify(split)));
assert.deepEqual(restoreLayout(JSON.stringify(emptyLayout())), emptyLayout());
const damaged = change => { const copy = JSON.parse(JSON.stringify(split)); change(copy); return restoreLayout(JSON.stringify(copy)); };
assert.equal(restoreLayout('not json'), null);
assert.equal(restoreLayout(null), null);
assert.equal(damaged(x => { x.focus = 's999'; }), null, 'focus on a stack that is not there');
assert.equal(damaged(x => { x.columns[0].stacks[0].active = 'v999'; }), null);
assert.equal(damaged(x => { x.columns[0].stacks.push({ ...x.columns[1].stacks[0], id: 's77' }); }), null, 'three rows, and a view open twice');
assert.equal(damaged(x => { x.columns[1].stacks[0].views[0].id = x.columns[0].stacks[0].views[0].id; }), null, 'a repeated id');
assert.equal(damaged(x => { x.columns[1].stacks[0].views[0].trail = [addressOf(x.columns[0].stacks[0].views[0])]; x.columns[1].stacks[0].views[0].at = 0; }), null, 'one thing open twice');
assert.equal(damaged(x => { x.columns[0].stacks[0].views[0].at = 4; }), null);
assert.equal(damaged(x => { x.columns[0].size = 0; }), null);
assert.equal(damaged(x => { x.next = 2; }), null, 'a counter behind the ids in use');
assert.equal(damaged(x => { x.columns[0].stacks = []; }), null);
// Going back passes over what another view shows, so a thing is never open twice and what is saved can be restored.
{
  let t = build(x => open(x, 'kb/a'), x => open(x, 'kb/b'), x => openBeside(x, 'kb/a'));
  assert.equal(picture(t), '[kb/b] | *[kb/a]');
  const first = id(t, 'kb/b');
  assert.ok(!canGoBack(t, findView(t, first).view), 'the only earlier place is open beside');
  t = build(() => t, x => travel(x, first, -1));
  assert.equal(picture(t), '[kb/b] | *[kb/a]', 'back stays where it is');
  assert.ok(restoreLayout(JSON.stringify(t)), 'the saved workspace restores');
  t = build(x => open(x, 'kb/c'), x => open(x, 'kb/a'), x => open(x, 'kb/b'), x => openBeside(x, 'kb/a'));
  const walker = id(t, 'kb/b');
  assert.ok(canGoBack(t, findView(t, walker).view));
  t = build(() => t, x => travel(x, walker, -1));
  assert.equal(picture(t), '[kb/c] | *[kb/a]', 'back passes over the place open beside');
  assert.ok(!canGoBack(t, findView(t, walker).view));
  t = build(() => t, x => travel(x, walker, 1));
  assert.equal(picture(t), '[kb/b] | *[kb/a]', 'and forward passes over it again');
  assert.ok(restoreLayout(JSON.stringify(t)));
  t = build(() => t, x => close(x, id(x, 'kb/a')), x => travel(x, walker, -1));
  assert.equal(picture(t), '*[kb/a]', 'once it is closed beside, back reaches it');
}
// A view that comes from another window brings where it has been.
{
  let t = build(x => open(x, 'kb/a'), x => openBeside(x, 'kb/b'));
  const came = id(t, 'kb/b');
  t = withTrail(t, came, ['kb/c', 'kb/b', 'kb/d'], 1);
  assert.equal(picture(travel(t, came, -1)), '[kb/a] | *[kb/c]');
  assert.equal(picture(travel(t, came, 1)), '[kb/a] | *[kb/d]');
  assert.equal(withTrail(t, came, ['kb/c'], 0), t, 'a trail to somewhere else is not taken');
  assert.equal(withTrail(t, came, 'kb/b', 0), t);
}

console.log('PASS workspace layout: open, beside, tabs, close, travel, move to stack, column and split, restore');
