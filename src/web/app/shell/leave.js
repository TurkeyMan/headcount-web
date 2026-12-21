// Retiring an agent, bringing one back, or deleting it and its records. Each asks first and says what it does; the company may refuse,
// and why is shown in place.
import { el, fill } from '../ui/dom.js';
import { showOverlay } from '../ui/overlay.js';

const SAYS = {
  retire: person => ({ title: `Retire ${person.name}?`, go: 'Retire', lead: `@${person.handle} stops for good. Messages, mentions and new assignments will no longer start a session for them.`,
    points: ['Their conversations, tickets, sessions and records stay as they are.', 'An idle session is closed; its home folder is kept.',
      'Open decisions and requests for help they asked are withdrawn.',
      'This is refused while they are working or have open tickets, review checks, decisions waiting on their answer or undelivered notices. Reassign or finish those first.'] }),
  restore: person => ({ title: `Restore ${person.name}?`, go: 'Restore', safe: true, lead: `@${person.handle} returns to their pool and can be given work again.`,
    points: ['No turn is started: the next message or assignment starts one.', 'Where their last session can still be carried on, it is reopened idle.'] }),
  delete: person => ({ title: `Delete ${person.name}?`, go: 'Delete for good', lead: `This removes @${person.handle} and their records, and cannot be undone.`,
    points: [person.state === 'retired' ? null : 'They are retired first. This is refused while they are working or have open tickets, review checks, decisions or undelivered notices; reassign or finish those first.',
      'Deleted: their sessions and transcripts, session folders, seats, notices, subscriptions and notes.',
      'Kept: their messages, tickets, reviews, landings and cost, shown as "Deleted worker".',
      `@${person.handle} is never given to anyone else. Text that mentions it is not changed.`] }),
};

/**
 * Asks before retiring (`what` "retire"), restoring ("restore") or deleting ("delete") a person, then does it through
 * the company:
 *   retire(handle)   retires them
 *   restore(handle)  brings back one who has retired
 *   remove(handle)   deletes them and gives { left: [what could not be removed or found] }
 * Cancel has the focus. `then()` is called once it is done.
 */
export function showLeave(company, person, what, { then } = {}) {
  const says = SAYS[what](person);
  const refused = el('p', { class: 'refused', role: 'alert', hidden: true });
  const cancel = el('button', { class: 'button', type: 'button', autofocus: '', onclick: () => close() }, 'Cancel');
  const go = el('button', { class: says.safe ? 'button primary' : 'button danger', type: 'submit' }, says.go);
  const form = el('form', { class: 'import leave' }, el('header', {}, el('h2', {}, says.title)), el('p', {}, says.lead),
    el('ul', {}, says.points.filter(Boolean).map(point => el('li', {}, point))), refused, el('footer', {}, cancel, go));
  form.addEventListener('submit', async event => {
    event.preventDefault();
    go.disabled = cancel.disabled = true; refused.hidden = true;
    try {
      const done = await { retire: company.retire, restore: company.restore, delete: company.remove }[what](person.handle);
      then?.();
      const left = done?.left ?? [];
      if (!left.length) return close();
      // The records are gone, so this is the one account of what is left on the machine.
      fill(form, el('header', {}, el('h2', {}, `${person.name}: deleted, with files left over`)),
        el('p', {}, 'Their records were deleted, but these could not be removed or found. Check each, and remove it by hand if it was theirs. Remove a link to a shared folder itself, never what it points at.'),
        el('ul', { class: 'left-over' }, left.map(one => el('li', {}, el('code', {}, one)))),
        el('footer', {}, el('button', { class: 'button primary', type: 'button', onclick: () => close() }, 'Close')));
    } catch (error) {
      refused.textContent = error.message; refused.hidden = false;
      go.disabled = cancel.disabled = false;
    }
  });
  const close = showOverlay(form, { label: says.title });
  return close;
}
