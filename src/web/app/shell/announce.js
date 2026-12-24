// The form that tells many people one thing, without a chat and without an answer.
import { showForm } from '../ui/form.js';
import { peopleOptions } from './ticket-forms.js';

export const showAnnounce = company => {
  const tickets = company.tickets.filter(one => !['done', 'cancelled'].includes(one.status));
  return showForm({
    title: 'Announce', about: 'Something short that others should know now. It goes to each of them as a notice, and nobody is asked to answer. What must be found again later belongs in an article.', go: 'Send it',
    fields: [
      { key: 'message', label: 'What', kind: 'long', rows: 4, max: 500, required: true },
      { key: 'to', label: 'To', kind: 'many', options: [...company.roles.map(one => ({ value: `@[${one.id}]`, label: `Everyone who is ${one.title}` })),
        ...peopleOptions(company).filter(one => one.value !== company.company.me.handle).map(one => ({ ...one, value: '@' + one.value }))] },
      { key: 'delivery', label: 'Agents see it', kind: 'choice', options: [{ value: 'next_turn', label: 'at their next turn' }, { value: 'wake_related_idle', label: 'at once if it is about the ticket they are on; others at their next turn' }, { value: 'wake_all_idle', label: 'at once, which wakes those who are idle' }],
        help: 'One that is working sees it at its next turn. None is started for it.' },
      { fold: 'About a ticket', fields: [
        { key: 'ticket', label: 'Ticket', kind: 'choice', options: [{ value: '', label: 'None' }, ...tickets.map(one => ({ value: one.id, label: `${one.id} ${one.title}` }))] },
        { key: 'followers', label: 'Its followers', kind: 'choice', options: [{ value: '', label: 'are not told' }, { value: 'yes', label: 'are told as well' }] }] }],
    async run({ message, to, delivery, ticket, followers }) {
      if (followers && !ticket) throw new Error('Choose the ticket whose followers are to be told.');
      const recipients = [...to, ...(followers ? ['#' + ticket] : [])];
      if (!recipients.length) throw new Error('Choose who is to be told.');
      await company.announce({ message: message.trim(), recipients, delivery, ...(ticket ? { ticket } : {}) });
    } });
};
