// The forms that start a chat with several people, and change one: who is in it, what it is called and found by, and what
// came of it. The company does the work, through company.chatWork (see live/company.js).
import { showForm } from '../ui/form.js';
import { peopleOptions, tagsOf } from './ticket-forms.js';

const TAGS = 'With commas between them.', AGENDA = 'What it is meant to settle, if anything.';
const chosen = people => { if (!people.length) throw new Error('Choose who it is with.'); return people; };

/** Starts a chat. then(id) is called with it. */
export const showNewChat = (company, { then }) => showForm({
  title: 'New chat', about: 'With several people, or one about a thing of its own. In a chat of more than two, only the agents you name with @ are woken.', go: 'Start the chat',
  fields: [{ key: 'members', label: 'With', kind: 'many', options: peopleOptions(company).filter(one => one.value !== company.company.me.handle) },
    { key: 'title', label: 'Title', max: 160, help: 'Without one it goes by who is in it.' },
    { key: 'message', label: 'First message', kind: 'long', rows: 5 },
    { fold: 'More', fields: [{ key: 'agenda', label: 'Purpose', help: AGENDA }, { key: 'tags', label: 'Tags', help: TAGS }] }],
  async run({ members }, { tags, members: _, ...rest }) { then(await company.chatWork.open({ members: chosen(members), ...rest, ...(tags ? { tags: tagsOf(tags) } : {}) })); } });

/** Brings more people into a chat. */
export const showAddPeople = (company, id, { members }) => showForm({
  title: 'Add people', about: 'They see all that was said in it.', go: 'Add', fields: [{ key: 'people', label: 'Add', kind: 'many', options: peopleOptions(company).filter(one => !members.includes(one.value)) }],
  run: ({ people }) => company.chatWork.add(id, chosen(people)) });

/** Changes what a chat is called and found by. */
export const showNameChat = (company, id, { title, agenda, tags }) => showForm({
  title: 'Name and tags', go: 'Save', fields: [{ key: 'title', label: 'Title', value: title, required: true, max: 160 }, { key: 'agenda', label: 'Purpose', value: agenda, help: AGENDA }, { key: 'tags', label: 'Tags', value: tags.join(', '), help: TAGS }],
  run: (values, { tags, ...rest }) => company.chatWork.edit(id, { ...rest, ...(tags === undefined ? {} : { tags: tagsOf(tags) }) }) });

/** Ends a chat with what came of it, or says that anew. */
export const showConclude = (company, id, { summary }) => showForm({
  title: 'Conclude the chat', about: 'Everyone in it is told. It leaves the list of open chats, and opens again when someone writes in it.', go: 'Conclude',
  fields: [{ key: 'summary', label: 'What came of it', kind: 'long', rows: 5, value: summary, required: true, help: 'What was decided and what follows. This is what people will find later.' }],
  run: ({ summary }) => company.chatWork.conclude(id, summary.trim()) });
