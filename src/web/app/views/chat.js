// A conversation: with one person, or a group. For an agent the same view also shows what it is doing now,
// its session, and its context: what it was told and what it has in hand.
import { el, fill } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { showModelPicker } from '../shell/model-picker.js';
import { avatar, inHand, modelBadge, modelText, ref, segments, skeleton, statePill } from '../ui/parts.js';

/** What the agent has just done, newest first. One line shows; the rest unfold. */
function activityStrip(person, sample) {
  const lines = sample.activityOf(person);
  const line = item => el('div', { class: 'activity-line' }, el('time', {}, item.at), el('span', { class: 'truncate' }, item.text));
  return el('details', { class: 'activity' },
    el('summary', { 'aria-label': 'Recent activity' }, line(lines[0]), el('span', { class: 'faint' }, `${lines.length - 1} more`)),
    lines.slice(1).map(line));
}

/** What shapes the agent: how it is prompted, then everything attached to it. */
function contextFace(person, sample) {
  const part = (title, note, ...content) => el('details', { class: 'fold', open: true }, el('summary', {}, title, note ? el('span', { class: 'faint' }, ' · ' + note) : null), content);
  const facts = pairs => el('dl', { class: 'fact-grid' }, pairs.filter(([, value]) => value != null).flatMap(([name, value]) => [el('dt', {}, name), el('dd', {}, value)]));
  const reports = sample.people.filter(p => p.reportsTo === person.handle);
  return [
    part('Attached', null, facts([
      ['Reports to', ref('chat/@' + person.reportsTo, '@' + person.reportsTo)],
      ['Tickets', person.tickets.length ? person.tickets.map(id => ref('ticket/' + id, id)) : 'None'],
      ['Pull requests', person.prs.length ? person.prs.map(id => ref('pr/' + id, '#' + id)) : 'None'],
      ['Sub-agents', reports.length ? reports.map(p => ref('chat/@' + p.handle, '@' + p.handle)) : 'None'],
      ['Runs on', `${modelText(person)} · ${person.account}`]])),
    part('How it is prompted', 'in the order it reads them', sample.promptParts.map(([title, note]) =>
      el('details', { class: 'prompt-part' }, el('summary', {}, title, el('span', { class: 'faint' }, ' · ' + note)), skeleton(88, 74, 60)))),
    part('Memories it can read', '3 personal, 2 for its role, 4 for the project', skeleton(52, 64, 40)),
    el('p', { class: 'placeholder-note' }, 'Sample context. Each part will open to the exact text the agent is given.'),
  ];
}

export function chatView({ what, sample }) {
  const person = what.person, people = sample.people, agent = person?.kind === 'agent';
  const speakers = person ? [person, people[0]] : what.chat.members.map(handle => people.find(p => p.handle === handle));
  const message = (from, when, ...text) => el('div', { class: 'message' }, avatar(from),
    el('div', {}, el('div', { class: 'who' }, el('b', {}, from.name), el('time', {}, when)), el('p', {}, text)));
  const talk = el('div', { class: 'messages' },
    message(speakers[0], '10:02', 'I have the first pass ready. The open question is on ', ref('ticket/T-425', 'T-425'), '.'),
    message(speakers[1], '10:05', 'Good. Does it follow ', ref('kb/deploy-process', 'How we deploy'), '?'),
    message(speakers[0], '10:09', 'It does. ', ref('chat/@quinn', '@Quinn'), ' is reviewing ', ref('ticket/T-431', 'T-431'), ' in the meantime.'),
    el('p', { class: 'placeholder-note' }, 'Sample messages. Click a reference to go there; middle-click to open it beside.'));
  const faces = { Chat: () => talk, Session: () => skeleton(70, 92, 55, 84, 40), Context: () => contextFace(person, sample) };
  const body = el('div', { class: 'view-body scroll' }, talk);
  const composer = el('div', { class: 'composer' }, el('textarea', { rows: '2', placeholder: 'Write to ' + what.title, 'aria-label': 'Message' }),
    el('div', { class: 'foot' }, el('span', {}, 'Drafts stay with this chat'), el('button', { class: 'button primary' }, 'Send')));
  // The model and effort, changed in place.
  const modelButton = person?.model ? el('button', { class: 'pill choice', 'aria-label': 'Change model and effort', title: 'Change model and effort', onclick: event => {
    const at = event.currentTarget.getBoundingClientRect();
    showModelPicker(at.left, at.bottom + 4, { person, company: sample, onChoose: choice => { sample.setModel(person.handle, choice); fill(modelButton, modelFace()); } });
  } }) : null;
  const modelFace = () => [modelBadge(sample.modelOf(person), { working: person.state === 'working' }), modelText(person), el('span', { class: 'account' }, 'on ' + person.account), icon('down')];
  if (modelButton) fill(modelButton, modelFace());

  return el('article', { class: 'view' },
    el('header', { class: 'view-head' },
      person ? avatar(person, { large: true, warmth: sample.warmthOf(person) }) : null,
      el('div', { class: 'main' }, el('h2', { class: 'truncate' }, what.title),
        el('div', { class: 'facts' }, person ? [statePill(person.state), el('span', {}, person.role), modelButton, inHand(person)] : what.subtitle)),
      agent ? segments(Object.keys(faces), name => { fill(body, faces[name]()); composer.hidden = name === 'Context'; }) : null),
    agent ? activityStrip(person, sample) : null,
    body, composer);
}
