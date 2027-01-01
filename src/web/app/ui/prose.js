// Written text set for reading: headings, paragraphs, lists, quotes, tables and code, from the plain marks people write
// them with, and within a line emphasis, code and links. Nothing in the text is taken as markup of the page: every piece
// is made as an element or as text. References in it become links to what they name.
import { el } from './dom.js';
import { linked } from './parts.js';

const INLINE = /(`[^`\n]+`|\*\*[^*\n]+?\*\*|(?<![\w*])\*[^*\s][^*\n]*?\*(?![\w*])|(?<![\w_])_[^_\s][^_\n]*?_(?![\w_])|\[[^\]\n]+\]\(https?:\/\/[^\s)]+\)|https?:\/\/[^\s<>)\]]+)/;

/**
 * One line's words: code, strong and soft emphasis, links, and references. `leads(url)`, when given, says whether an
 * address in the text may become a link: one that may not stays as it was written.
 */
export function inline(text, addressOf, labelOf, leads = null) {
  return String(text).split(INLINE).flatMap((part, index) => {
    if (index % 2 === 0) return part ? linked(part, addressOf, labelOf) : [];
    if (part.startsWith('`')) return [el('code', {}, part.slice(1, -1))];
    if (part.startsWith('**')) return [el('strong', {}, inline(part.slice(2, -2), addressOf, labelOf, leads))];
    if (part.startsWith('*') || part.startsWith('_')) return [el('em', {}, inline(part.slice(1, -1), addressOf, labelOf, leads))];
    const named = /^\[([^\]]+)\]\((.+)\)$/.exec(part), url = named ? named[2] : part.replace(/[.,;:!?]+$/, '');
    if (leads && !leads(url)) return [part];
    return [el('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, named ? named[1] : url), named ? '' : part.slice(url.length)];
  });
}

const cells = line => line.trim().replace(/^\||\|$/g, '').split('|').map(cell => cell.trim());

/** The elements of `text`. addressOf and labelOf are those of `linked` (see parts.js), and `leads` that of `inline`. */
export function prose(text, addressOf, labelOf, leads = null) {
  const out = [], words = line => inline(line, addressOf, labelOf, leads);
  let paragraph = [], list = null, code = null, quote = [], table = null;
  const endParagraph = () => { if (paragraph.length) out.push(el('p', {}, paragraph.flatMap((line, index) => index ? [el('br'), ...words(line)] : words(line)))); paragraph = []; };
  const endList = () => { if (list) out.push(el(list.ordered ? 'ol' : 'ul', {}, list.items.map(item => el('li', {}, words(item))))); list = null; };
  const endQuote = () => { if (quote.length) out.push(el('blockquote', {}, prose(quote.join('\n'), addressOf, labelOf, leads))); quote = []; };
  const endTable = () => {
    if (table) out.push(el('div', { class: 'table-wrap' }, el('table', {}, el('thead', {}, el('tr', {}, table.head.map(cell => el('th', {}, words(cell))))),
      el('tbody', {}, table.rows.map(row => el('tr', {}, row.map(cell => el('td', {}, words(cell)))))))));
    table = null;
  };
  const end = () => { endParagraph(); endList(); endQuote(); endTable(); };
  const lines = String(text ?? '').replaceAll('\r\n', '\n').split('\n');
  for (let at = 0; at < lines.length; at++) {
    const line = lines[at];
    if (code) { if (line.trim().startsWith('```')) { out.push(el('pre', {}, code.join('\n'))); code = null; } else code.push(line); continue; }
    const heading = /^(#{1,4})\s+(.*)$/.exec(line), item = /^\s*(?:([-*+])|(\d+)[.)])\s+(.*)$/.exec(line), quoted = /^\s*>\s?(.*)$/.exec(line);
    if (line.trim().startsWith('```')) { end(); code = []; }
    else if (table) { if (line.includes('|')) table.rows.push(cells(line)); else { endTable(); at--; } }
    else if (line.includes('|') && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(lines[at + 1] ?? '')) { end(); table = { head: cells(line), rows: [] }; at++; }
    else if (heading) { end(); out.push(el('h' + Math.min(6, heading[1].length + 2), {}, words(heading[2]))); }
    else if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) { end(); out.push(el('hr')); }
    else if (quoted) { endParagraph(); endList(); quote.push(quoted[1]); }
    else if (item) { endParagraph(); endQuote(); if (!list) list = { ordered: Boolean(item[2]), items: [] }; list.items.push(item[3]); }
    else if (!line.trim()) end();
    else if (list && /^\s+\S/.test(line)) list.items[list.items.length - 1] += ' ' + line.trim();   // a list item carried over a line
    else { endList(); endQuote(); paragraph.push(line.trim()); }
  }
  if (code) out.push(el('pre', {}, code.join('\n')));
  end();
  return out;
}
