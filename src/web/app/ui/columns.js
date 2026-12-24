// A chart of columns over time: one column for each stretch of time, its parts one above the other.
import { el, fill } from './dom.js';

/** A round number at or above `most` that `lines` equal steps reach. */
function roundUp(most, lines) {
  if (!(most > 0)) return lines;
  const step = most / lines, size = 10 ** Math.floor(Math.log10(step));
  return [1, 2, 2.5, 5, 10].find(one => one * size >= step * 0.999) * size * lines;
}

/**
 * series: [{ key, label, colour }], the lowest first, colour being the name of a colour token. points: [{ label, short,
 * values: { [key]: number or null }, note }], in the order of time; null is what is not known, and is said so. says(number)
 * gives a number as text; a series may have a says of its own. top fixes the end of the scale; whole keeps the scale to
 * whole numbers. about names the chart for those who do not see it.
 * A column says its numbers when pointed at; with the chart in focus the arrows go from one to the next.
 */
export function columns({ series, points, says, about, top = null, whole = false }) {
  const sum = point => series.reduce((all, one) => all + (point.values[one.key] ?? 0), 0);
  const lines = 4, most = Math.max(0, ...points.map(sum)), end = top ?? (whole ? Math.max(1, Math.ceil(roundUp(most, lines) / lines)) * lines : roundUp(most, lines));
  const tip = el('div', { class: 'chart-tip', role: 'status', hidden: '' });
  const bars = points.map(point => el('div', { class: 'bar' }, el('div', { class: 'pile', style: `height: ${100 * Math.min(1, sum(point) / end)}%` },
    series.filter(one => point.values[one.key] > 0).reverse().map(one => el('span', { style: `flex-grow: ${1000 * point.values[one.key] / sum(point)}; background: var(--${one.colour})` })))));
  let at = null;
  const show = index => {
    if (at !== null) bars[at].classList.remove('shown');
    at = index; tip.hidden = index === null;
    if (index === null) return;
    const point = points[index], given = series.filter(one => point.values[one.key] !== undefined);
    bars[index].classList.add('shown');
    fill(tip, el('b', {}, point.label), given.map(one => el('span', { class: 'chart-part' }, series.length > 1 ? swatch(one.colour) : null, el('span', {}, one.label), el('span', { class: 'n' }, point.values[one.key] === null ? 'unknown' : (one.says ?? says)(point.values[one.key])))),
      point.note ? el('span', { class: 'faint' }, point.note) : null);
    // It stands beside the column, on the side with more room, so it never covers what it speaks of.
    const left = 100 * (index + 0.5) / points.length;
    tip.style.cssText = left > 50 ? `right: calc(${100 - left}% + 14px)` : `left: calc(${left}% + 14px)`;
  };
  const move = event => {
    const to = { ArrowLeft: (at ?? points.length) - 1, ArrowRight: (at ?? -1) + 1, Home: 0, End: points.length - 1 }[event.key];
    if (to === undefined || !points.length) return;
    event.preventDefault(); show(Math.max(0, Math.min(points.length - 1, to)));
  };
  const plot = el('div', { class: 'plot', tabindex: '0', role: 'group', 'aria-label': about + '. The arrow keys go from one column to the next.', onkeydown: move, onblur: () => show(null),
    onpointermove: event => { const box = plot.getBoundingClientRect(); show(Math.max(0, Math.min(points.length - 1, Math.floor(points.length * (event.clientX - box.left) / box.width)))); },
    onpointerleave: () => show(null) },
  Array.from({ length: lines }, (_, index) => el('span', { class: 'line', style: `bottom: ${100 * (index + 1) / lines}%` })), bars, tip);
  // As many names under the columns as fit without touching, the last always among them.
  const step = Math.max(1, Math.ceil(points.length / 6));
  return el('figure', { class: 'chart' },
    el('div', { class: 'scale', 'aria-hidden': 'true' }, Array.from({ length: lines + 1 }, (_, index) => el('span', { style: `bottom: ${100 * index / lines}%` }, says(end * index / lines)))), plot,
    el('div', { class: 'times', 'aria-hidden': 'true' }, points.map((point, index) => (points.length - 1 - index) % step ? null : el('span', { style: `left: ${100 * (index + 0.5) / points.length}%` }, point.short ?? point.label))));
}

/** The colour of a part, beside its name. */
export const swatch = colour => el('span', { class: 'swatch', style: `background: var(--${colour})` });

/** What the parts of a chart are called; leave it out where there is only one. */
export const legend = series => el('div', { class: 'legend' }, series.map(one => el('span', {}, swatch(one.colour), one.label)));

/** The numbers of a chart as a table, folded away under `title`, the latest first. */
export const numbers = ({ series, points, says, title = 'The numbers', first = 'When' }) => el('details', { class: 'fold numbers' }, el('summary', {}, title),
  table([first, ...series.map(one => one.label)], points.filter(point => series.some(one => point.values[one.key] != null)).reverse()
    .map(point => [point.label, ...series.map(one => point.values[one.key] === undefined ? '' : point.values[one.key] === null ? 'unknown' : (one.says ?? says)(point.values[one.key]))])));

/** A table whose first column is words and the others numbers. */
export const table = (heads, rows) => el('div', { class: 'table-wrap' }, el('table', { class: 'figures' }, el('thead', {}, el('tr', {}, heads.map(head => el('th', { scope: 'col' }, head)))),
  el('tbody', {}, rows.map(row => el('tr', {}, row.map((cell, index) => el(index ? 'td' : 'th', index ? {} : { scope: 'row' }, cell)))))));
