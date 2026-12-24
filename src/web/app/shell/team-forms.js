// The forms that move work between people: an agent's work handed to another, and a worker started on something. The company
// does the work, through company.teamWork (see live/company.js).
import { showForm } from '../ui/form.js';
import { sayRefused } from '../ui/overlay.js';

/** Hands all that an agent has in hand to another who is at work. */
export function showHandOver(company, person) {
  const others = company.people.filter(one => one.kind === 'agent' && one.live && one.handle !== person.handle && !['paused', 'pausing'].includes(one.state)).sort((a, b) => a.name.localeCompare(b.name));
  if (!others.length) return sayRefused(`${person.name} cannot hand over now`, 'Another agent has to be at work to take it in, and none is.');
  return showForm({
    title: `Hand over the work of ${person.name}`, go: 'Hand over',
    about: `${person.name} writes a brief for the one you choose. Once that has arrived, their open tickets and review checks go along with it, and ${person.name} is retired. Until then they keep everything.`,
    fields: [{ key: 'to', label: 'To', kind: 'choice', options: others.map(one => ({ value: one.handle, label: `${one.name} · ${one.role}` })) },
      { key: 'note', label: 'Note', kind: 'long', rows: 3, max: 2000, help: 'What the brief should cover, if anything in particular.' }],
    run: ({ to, note }) => company.teamWork.handOver(person.handle, to, note.trim()),
  });
}

/** Whether a worker can be started on a ticket: it is nobody's, and not finished. */
export const isFree = ticket => !ticket.assignee && !['done', 'cancelled', 'signed off'].includes(ticket.status);

/** Starts a worker of a pool on a ticket, on what is written here, or on both. pool, ticket: chosen from the start; the ticket need not be among those the company lists. then(handle) is called with who was started. */
export async function showWorker(company, { pool, ticket, then } = {}) {
  let models;
  try { models = await company.teamWork.models(); } catch (error) { return sayRefused('No worker can be started now', error.message); }
  const free = [...(ticket ? [ticket] : []), ...company.tickets.filter(one => one.id !== ticket?.id && isFree(one))];
  return showForm({
    title: 'Start a worker', go: 'Start', about: 'A worker does one thing in a session of its own, and is gone when that is done.',
    fields: [
      { key: 'position', label: 'As', kind: 'choice', value: pool ?? company.pools[0].id, options: company.pools.map(one => ({ value: one.id, label: one.title })) },
      { key: 'ticket', label: 'Ticket', kind: 'choice', value: ticket?.id ?? '', options: [{ value: '', label: 'None, only what is written below' }, ...free.map(one => ({ value: one.id, label: `${one.id} ${one.title}` }))], help: 'It is given to the worker.' },
      { key: 'brief', label: 'What to do', kind: 'long', rows: 5, help: 'With a ticket, only what the ticket does not say.' },
      { fold: 'What it runs on', fields: [
        { key: 'model', label: 'Model', kind: 'choice', options: [{ value: '', label: 'As its role has it' }, ...models] },
        { key: 'effort', label: 'Effort', kind: 'choice', options: [{ value: '', label: 'The usual' }, ...company.teamWork.efforts.map(one => ({ value: one, label: one }))] }] }],
    async run({ position, ticket, brief, model, effort }) {
      if (!ticket && !brief.trim()) throw new Error('Choose a ticket, or write what the worker is to do.');
      const [account, name] = model ? JSON.parse(model) : [];
      const worker = await company.teamWork.start({ position, ...(ticket ? { ticket } : {}), ...(brief.trim() ? { brief: brief.trim() } : {}), ...(model ? { account, model: name } : {}), ...(effort ? { effort } : {}) });
      then?.(worker);
    },
  });
}
