// What was sent to the reader: messages they were named in, changes to what is theirs or what they follow, and
// announcements. Looking at the list marks nothing as read; that is a thing to do by itself.
import { showAnnounce } from '../shell/announce.js';
import { el, fill } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { linked, ref, segments, skeleton } from '../ui/parts.js';

export function noticesView({ sample, life }) {
  const source = sample.watch.notices(), root = el('article', { class: 'view notice-view' }), body = el('div', { class: 'view-body scroll' });
  const facts = el('div', { class: 'facts' }), refused = el('p', { class: 'refused', role: 'alert', hidden: '' });
  let shown = 'All';
  const labelOf = reference => reference.startsWith('kb:') ? sample.describe(sample.addressOfRef(reference)).title : reference;
  const mark = el('button', { class: 'button', type: 'button', disabled: '', onclick: async () => {
    mark.disabled = true; refused.hidden = true;
    try { await sample.readNotices(); } catch (error) { refused.textContent = error.message; refused.hidden = false; }
    draw();
  } }, 'Mark all as read');
  // What came from another company names its own people and tickets, which are not ours to link.
  const row = one => el('li', { class: 'notice-row' + (one.read ? '' : ' unread') }, el('time', { title: one.at }, one.when),
    el('div', {}, el('p', {}, one.read ? null : el('span', { class: 'unread-dot', role: 'img', 'aria-label': 'Not read' }), one.urgent ? el('span', { class: 'urgent' }, 'Urgent ') : null, one.announced ? el('span', { class: 'pill' }, 'Announcement') : null,
      one.announced ? ' ' : null, one.afar ? one.text : linked(one.text, sample.addressOfRef, labelOf)), one.chat ? el('p', {}, ref('chat/' + one.chat, 'Open the chat')) : null,
      // A request for access is among the settings of the company, which the shell opens at it.
      one.access ? el('p', {}, el('button', { class: 'link', type: 'button', dataset: { accessRequest: one.access } }, 'Open the request')) : null));
  const draw = () => {
    // More may wait than the list holds: the server counts all of them, and all are marked at once.
    const rows = source.value, unread = rows?.filter(one => !one.read) ?? [], top = body.scrollTop, some = shown === 'All' ? rows : unread, waiting = Math.max(unread.length, sample.unreadNotices ?? 0), older = waiting - unread.length;
    mark.disabled = !waiting;
    fill(facts, rows ? waiting ? `${waiting < sample.MOST_UNREAD ? waiting : sample.MOST_UNREAD + ' or more'} not read` : 'All read' : null);
    fill(body, refused, source.error && !rows ? el('p', { class: 'quiet' }, 'These could not be read: ' + source.error.message) : !rows ? skeleton(80, 65, 75)
      : some.length ? [el('ol', { class: 'notice-list' }, some.map(row)), rows.length >= sample.NOTICES ? el('p', { class: 'quiet' }, `The latest ${sample.NOTICES}.`) : null] : el('p', { class: 'quiet' }, shown === 'All' ? 'Nothing was sent to you yet.' : older ? `You have read the latest ${rows.length}. Older ones are not read yet, and are not listed here.` : 'You have read them all.'));
    body.scrollTop = top;
  };
  root.append(el('header', { class: 'view-head' }, el('div', { class: 'main' }, el('h2', {}, 'Notices'), facts), segments(['All', 'Not read'], name => { shown = name; draw(); }), mark,
    sample.announce ? el('button', { class: 'button', type: 'button', onclick: () => showAnnounce(sample) }, icon('attention'), 'Announce…') : null), body);
  // The count is read more often than the list: when it changes, there is something to list.
  let counted = sample.unreadNotices;
  life.follow(source, draw); life.follow(sample.revision, () => { if (counted !== sample.unreadNotices) { counted = sample.unreadNotices; void source.refresh(); } draw(); });
  draw();
  return root;
}
