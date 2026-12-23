// The layout of the workspace: what is open and where, with no drawing.
//
// The workspace is a row of columns. A column holds one stack of views, or two stacks one above the other.
// A stack holds views as tabs and shows one of them. A view is one open thing, named by its address
// (such as "chat/@riley" or "ticket/T-425"), and remembers where it has been so it can go back and forward.
// A thing is open at most once: opening it again goes to where it already is.
//
// A layout is plain data and every function here returns a new layout, leaving the one it was given alone.
//
//   layout  { columns: [column], focus: stack id or null, next: number }
//   column  { id, size, stacks: [stack] }          one or two stacks
//   stack   { id, size, views: [view], active: view id }
//   view    { id, trail: [address], at: index into trail }

/** The most stacks a column may hold. */
export const MAX_ROWS = 2;

export const emptyLayout = () => ({ columns: [], focus: null, next: 1 });

/** The address a view shows now. */
export const addressOf = view => view.trail[view.at];

const stacksOf = layout => layout.columns.flatMap(column => column.stacks);
const viewsOf = layout => stacksOf(layout).flatMap(stack => stack.views);

/** Where a view is: { column, stack, view, columnIndex, stackIndex, viewIndex }, or null. */
export function findView(layout, viewId) {
  for (const [columnIndex, column] of layout.columns.entries())
    for (const [stackIndex, stack] of column.stacks.entries()) {
      const viewIndex = stack.views.findIndex(view => view.id === viewId);
      if (viewIndex >= 0) return { column, stack, view: stack.views[viewIndex], columnIndex, stackIndex, viewIndex };
    }
  return null;
}
/** Where a stack is: { column, stack, columnIndex, stackIndex }, or null. */
export function findStack(layout, stackId) {
  for (const [columnIndex, column] of layout.columns.entries()) {
    const stackIndex = column.stacks.findIndex(stack => stack.id === stackId);
    if (stackIndex >= 0) return { column, stack: column.stacks[stackIndex], columnIndex, stackIndex };
  }
  return null;
}
/** The view showing `address`, or null. */
export const viewAt = (layout, address) => viewsOf(layout).find(view => addressOf(view) === address) ?? null;
/** The focused stack, or null in an empty workspace. */
export const focusedStack = layout => findStack(layout, layout.focus)?.stack ?? null;
/** The view the person is looking at in the focused stack, or null. */
export function focusedView(layout) {
  const stack = focusedStack(layout);
  return stack ? stack.views.find(view => view.id === stack.active) ?? null : null;
}

// Building blocks. Each takes the layout's counter and returns what it made with the next counter.
const newView = (layout, address) => [{ id: 'v' + layout.next, trail: [address], at: 0 }, layout.next + 1];
const newStack = (next, views, active) => [{ id: 's' + next, size: 1, views, active }, next + 1];
const newColumn = (next, stacks) => [{ id: 'c' + next, size: 1, stacks }, next + 1];

const replaceStack = (layout, stackId, change) => ({ ...layout,
  columns: layout.columns.map(column => ({ ...column, stacks: column.stacks.map(stack => stack.id === stackId ? change(stack) : stack) })) });

/** Drops empty stacks and columns and keeps the focus on something that exists. */
function tidy(layout) {
  const columns = layout.columns
    .map(column => ({ ...column, stacks: column.stacks.filter(stack => stack.views.length > 0) }))
    .filter(column => column.stacks.length > 0)
    .map(column => ({ ...column, stacks: column.stacks.map(stack =>
      stack.views.some(view => view.id === stack.active) ? stack : { ...stack, active: stack.views[0].id }) }));
  const stacks = columns.flatMap(column => column.stacks);
  const focus = stacks.some(stack => stack.id === layout.focus) ? layout.focus : stacks[0]?.id ?? null;
  return { ...layout, columns, focus };
}

/** Shows a view that is already open and gives it the focus. */
export function activate(layout, viewId) {
  const found = findView(layout, viewId);
  if (!found) return layout;
  return { ...replaceStack(layout, found.stack.id, stack => ({ ...stack, active: viewId })), focus: found.stack.id };
}

/** Gives a stack the focus. */
export const focusStack = (layout, stackId) => findStack(layout, stackId) ? { ...layout, focus: stackId } : layout;

/** A new column holding one new view, placed at `index` among the columns. */
function insertColumn(layout, index, address) {
  const [view, afterView] = newView(layout, address);
  const [stack, afterStack] = newStack(afterView, [view], view.id);
  const [column, next] = newColumn(afterStack, [stack]);
  const columns = [...layout.columns.slice(0, index), column, ...layout.columns.slice(index)];
  return { columns, focus: stack.id, next };
}
/** A new view as a tab of a stack, at `index` among its tabs (the end when left out), shown and focused. */
function insertTab(layout, stackId, address, index) {
  const [view, next] = newView(layout, address);
  const changed = replaceStack(layout, stackId, stack => {
    const at = index ?? stack.views.length;
    return { ...stack, views: [...stack.views.slice(0, at), view, ...stack.views.slice(at)], active: view.id };
  });
  return { ...changed, focus: stackId, next };
}

/**
 * Goes to `address` in the view the person is looking at: that view moves on and can come back.
 * If the address is already open somewhere, that view is shown instead. An empty workspace gets its first column.
 */
export function open(layout, address) {
  const existing = viewAt(layout, address);
  if (existing) return activate(layout, existing.id);
  const view = focusedView(layout);
  if (!view) return insertColumn(layout, layout.columns.length, address);
  return replaceStack(layout, layout.focus, stack => ({ ...stack, views: stack.views.map(one => one.id !== view.id ? one
    : { ...one, trail: [...one.trail.slice(0, one.at + 1), address], at: one.at + 1 }) }));
}

/** Opens `address` as a new tab of the focused stack, leaving the view there as it is. */
export function openInTab(layout, address) {
  const existing = viewAt(layout, address);
  if (existing) return activate(layout, existing.id);
  return layout.focus ? insertTab(layout, layout.focus, address) : insertColumn(layout, 0, address);
}

/**
 * Opens `address` beside what the person is looking at: in a new column to its right while there are fewer
 * than `maxColumns`, otherwise as a tab of the neighbouring column (the one to the right, or to the left of the last).
 */
export function openBeside(layout, address, { maxColumns = 3 } = {}) {
  const existing = viewAt(layout, address);
  if (existing) return activate(layout, existing.id);
  const here = findStack(layout, layout.focus);
  if (!here) return insertColumn(layout, 0, address);
  if (layout.columns.length < maxColumns) return insertColumn(layout, here.columnIndex + 1, address);
  if (layout.columns.length === 1) return insertTab(layout, here.stack.id, address);
  const neighbour = layout.columns[here.columnIndex + 1 < layout.columns.length ? here.columnIndex + 1 : here.columnIndex - 1];
  return insertTab(layout, neighbour.stacks[0].id, address);
}

/** Closes a view. The tab beside it shows next; an emptied stack or column goes away. */
export function close(layout, viewId) {
  const found = findView(layout, viewId);
  if (!found) return layout;
  const remaining = found.stack.views.filter(view => view.id !== viewId);
  const active = found.stack.active !== viewId ? found.stack.active
    : (remaining[found.viewIndex] ?? remaining[found.viewIndex - 1])?.id;
  const changed = replaceStack(layout, found.stack.id, stack => ({ ...stack, views: remaining, active }));
  if (remaining.length > 0 || layout.focus !== found.stack.id) return tidy(changed);
  // The focused stack is gone: focus what was beside it.
  const columnStays = found.column.stacks.length > 1;
  const next = columnStays ? found.column.stacks[found.stackIndex === 0 ? 1 : 0]
    : (layout.columns[found.columnIndex + 1] ?? layout.columns[found.columnIndex - 1])?.stacks[0];
  return tidy({ ...changed, focus: next?.id ?? null });
}

/**
 * Where on its trail a view lands when it moves by `step`. A place another view is showing is passed over, since a thing
 * is open at most once: the view lands on the nearest place that way which is free, and stays where it is when none is.
 */
function landing(layout, view, step) {
  const way = Math.sign(step);
  let landed = view.at, left = Math.abs(step);
  for (let at = view.at + way; left > 0 && at >= 0 && at < view.trail.length; at += way) {
    const shownBy = viewAt(layout, view.trail[at]);
    if (!shownBy || shownBy.id === view.id) { landed = at; left--; }
  }
  return landed;
}
export const canGoBack = (layout, view) => landing(layout, view, -1) !== view.at;
export const canGoForward = (layout, view) => landing(layout, view, 1) !== view.at;
/** Moves a view along its own trail by `step` (-1 back, 1 forward), as far as the trail goes, passing over what another view shows. */
export function travel(layout, viewId, step) {
  const found = findView(layout, viewId);
  if (!found) return layout;
  const at = landing(layout, found.view, step);
  return replaceStack(layout, found.stack.id, stack => ({ ...stack, views: stack.views.map(view => view.id === viewId ? { ...view, at } : view) }));
}

/** Gives a view the trail it had somewhere else, standing at `at` on it. A trail that does not lead to what the view shows is not taken. */
export function withTrail(layout, viewId, trail, at) {
  const found = findView(layout, viewId);
  if (!found || !Array.isArray(trail) || !trail.every(one => typeof one === 'string' && one) || trail[at] !== addressOf(found.view)) return layout;
  return replaceStack(layout, found.stack.id, stack => ({ ...stack, views: stack.views.map(view => view.id === viewId ? { ...view, trail: [...trail], at } : view) }));
}

/**
 * Whether a view may be dropped on a target. Targets:
 *   { stack, index? }            join that stack as a tab, at `index` among its tabs (the end when left out)
 *   { column: index }            become a new column at `index` among the columns
 *   { split: stack, half }       split that stack's column into two rows, the view taking the 'top' or 'bottom'
 */
export function canMove(layout, viewId, target) {
  const found = findView(layout, viewId);
  if (!found) return false;
  const alone = found.stack.views.length === 1;
  if ('stack' in target) return findStack(layout, target.stack) !== null;
  if ('column' in target) {
    if (!(Number.isInteger(target.column) && target.column >= 0 && target.column <= layout.columns.length)) return false;
    // A view that is its column's only content gains nothing by moving next to itself.
    const onlyInColumn = alone && found.column.stacks.length === 1;
    return !(onlyInColumn && (target.column === found.columnIndex || target.column === found.columnIndex + 1));
  }
  if ('split' in target) {
    const onto = findStack(layout, target.split);
    if (!onto || (target.half !== 'top' && target.half !== 'bottom')) return false;
    if (onto.stack.id === found.stack.id) return !alone && onto.column.stacks.length < MAX_ROWS;
    // Moving the only view of the other row of the same column just swaps the rows.
    if (onto.column.id === found.column.id) return alone;
    return onto.column.stacks.length < MAX_ROWS;
  }
  return false;
}

/** Moves a view to a target (see canMove). A move that is not allowed changes nothing. The moved view gets the focus. */
export function move(layout, viewId, target) {
  if (!canMove(layout, viewId, target)) return layout;
  const { view, stack: from, viewIndex } = findView(layout, viewId);
  const without = replaceStack(layout, from.id, stack => {
    const views = stack.views.filter(one => one.id !== viewId);
    return { ...stack, views, active: stack.active === viewId ? (views[viewIndex] ?? views[viewIndex - 1])?.id : stack.active };
  });

  if ('stack' in target) {
    const joined = replaceStack(without, target.stack, stack => {
      // An index counted with the view still in its old place moves down by one once the view is taken out.
      const shift = target.stack === from.id && target.index !== undefined && target.index > viewIndex ? 1 : 0;
      const at = Math.max(0, Math.min(stack.views.length, (target.index ?? stack.views.length) - shift));
      return { ...stack, views: [...stack.views.slice(0, at), view, ...stack.views.slice(at)], active: view.id };
    });
    return tidy({ ...joined, focus: target.stack });
  }

  if ('column' in target) {
    const [stack, afterStack] = newStack(without.next, [view], view.id);
    const [column, next] = newColumn(afterStack, [stack]);
    // Mark the place before tidying removes an emptied column and shifts the indexes.
    const columns = [...without.columns.slice(0, target.column), column, ...without.columns.slice(target.column)];
    return tidy({ columns, focus: stack.id, next });
  }

  const [stack, next] = newStack(without.next, [view], view.id);
  const columns = without.columns.map(column => {
    if (!column.stacks.some(one => one.id === target.split)) return column;
    const others = column.stacks.filter(one => one.views.length > 0);
    return { ...column, stacks: target.half === 'top' ? [stack, ...others] : [...others, stack] };
  });
  return tidy({ columns, focus: stack.id, next });
}

/** Whether `address` may be opened at a target (see canMove). Something already open is moved there. */
export function canOpenAt(layout, address, target) {
  const existing = viewAt(layout, address);
  if (existing) return canMove(layout, existing.id, target);
  if ('stack' in target) return findStack(layout, target.stack) !== null;
  if ('column' in target) return Number.isInteger(target.column) && target.column >= 0 && target.column <= layout.columns.length;
  if ('split' in target) return (target.half === 'top' || target.half === 'bottom') && (findStack(layout, target.split)?.column.stacks.length ?? MAX_ROWS) < MAX_ROWS;
  return false;
}
/** Opens `address` at a target: what a drop from outside the workspace does. Something already open is moved there. */
export function openAt(layout, address, target) {
  const existing = viewAt(layout, address);
  if (existing) return move(layout, existing.id, target);
  if (!canOpenAt(layout, address, target)) return layout;
  // Open it as a tab first, then move it like any other view. In an empty workspace there is nowhere else to go.
  const opened = layout.focus ? insertTab(layout, layout.focus, address) : insertColumn(layout, 0, address);
  return move(opened, viewAt(opened, address).id, target);
}

/** Sets the relative widths of the columns, in order. Sizes are shares, not pixels. */
export function resizeColumns(layout, sizes) {
  if (sizes.length !== layout.columns.length || sizes.some(size => !(size > 0))) return layout;
  return { ...layout, columns: layout.columns.map((column, index) => ({ ...column, size: sizes[index] })) };
}
/** Sets the relative heights of a column's rows, in order. */
export function resizeRows(layout, columnId, sizes) {
  return { ...layout, columns: layout.columns.map(column => column.id !== columnId || sizes.length !== column.stacks.length || sizes.some(size => !(size > 0))
    ? column : { ...column, stacks: column.stacks.map((stack, index) => ({ ...stack, size: sizes[index] })) }) };
}

/**
 * A layout read back from storage, or null when it is not a layout this code can trust.
 * Anything stored is checked in full: a damaged layout is dropped, never half used.
 */
export function restoreLayout(stored) {
  try {
    const layout = typeof stored === 'string' ? JSON.parse(stored) : stored;
    const text = value => typeof value === 'string' && value.length > 0;
    const share = value => typeof value === 'number' && value > 0 && Number.isFinite(value);
    if (!layout || !Array.isArray(layout.columns) || !Number.isInteger(layout.next) || layout.next < 1) return null;
    const ids = new Set(), addresses = new Set();
    const fresh = id => text(id) && !ids.has(id) && Boolean(ids.add(id));
    for (const column of layout.columns) {
      if (!fresh(column?.id) || !share(column.size) || !Array.isArray(column.stacks) || column.stacks.length < 1 || column.stacks.length > MAX_ROWS) return null;
      for (const stack of column.stacks) {
        if (!fresh(stack?.id) || !share(stack.size) || !Array.isArray(stack.views) || stack.views.length < 1) return null;
        for (const view of stack.views) {
          if (!fresh(view?.id) || !Array.isArray(view.trail) || !view.trail.every(text) || !Number.isInteger(view.at) || view.at < 0 || view.at >= view.trail.length) return null;
          if (addresses.has(addressOf(view))) return null;
          addresses.add(addressOf(view));
        }
        if (!stack.views.some(view => view.id === stack.active)) return null;
      }
    }
    // Ids are "c7", "s8", "v9": the counter must be past every one of them so new ids never collide.
    for (const id of ids) { const number = Number(id.slice(1)); if (!(number < layout.next)) return null; }
    const stacks = layout.columns.flatMap(column => column.stacks);
    if (stacks.length === 0 ? layout.focus !== null : !stacks.some(stack => stack.id === layout.focus)) return null;
    return { columns: layout.columns, focus: layout.focus, next: layout.next };
  } catch { return null; }
}
