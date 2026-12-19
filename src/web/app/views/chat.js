// A conversation: with one person, or a group. For an agent the same view also shows what it is doing now,
// its session, and its context: what it was told and what it has in hand.
// The view follows the messages, the agent's activity and the company, so each part stays current.
import { el, fill } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { showModelPicker } from '../shell/model-picker.js';
import { avatar, inHand, linked, modelBadge, modelText, ref, segments, skeleton, statePill } from '../ui/parts.js';

/** What the agent has just done, newest first. One line shows; the rest unfold. */
function activityStrip(source, life) {
  const strip = el('details', { class: 'activity' });
  const line = item => el('div', { class: 'activity-line' }, el('time', {}, item.at), el('span', { class: 'truncate' }, item.text));
  const draw = () => {
    const lines = source.value ?? [];
    strip.hidden = lines.length === 0;
    if (lines.length) fill(strip, el('summary', { 'aria-label': 'Recent activity' }, line(lines[0]), lines.length > 1 ? el('span', { class: 'faint' }, `${lines.length - 1} more`) : null), lines.slice(1).map(line));
  };
  life.follow(source, draw);
  draw();
  return strip;
}

/** What shapes the agent: everything attached to it, then how it is prompted and what it can remember. */
function contextFace(person, sample, context) {
  const part = (title, note, ...content) => el('details', { class: 'fold', open: true }, el('summary', {}, title, note ? el('span', { class: 'faint' }, ' · ' + note) : null), content);
  const facts = pairs => el('dl', { class: 'fact-grid' }, pairs.filter(([, value]) => value != null).flatMap(([name, value]) => [el('dt', {}, name), el('dd', {}, value)]));
  const reports = sample.people.filter(p => p.reportsTo === person.handle);
  const runsOn = [modelText(person), person.account].filter(Boolean).join(' · ');
  return [
    part('Attached', null, facts([
      ['Reports to', person.reportsTo ? ref('chat/@' + person.reportsTo, '@' + person.reportsTo) : null],
      ['Tickets', person.tickets.length ? person.tickets.map(id => ref('ticket/' + id, id)) : 'None'],
      ['Pull requests', person.prs.length ? person.prs.map(id => ref('pr/' + id, '#' + id)) : 'None'],
      ['Sub-agents', reports.length ? reports.map(p => ref('chat/@' + p.handle, '@' + p.handle)) : 'None'],
      ['Runs on', runsOn || null]])),
    !context ? skeleton(60, 80, 50) : [
      part('How it is prompted', context.prompt.length > 1 ? 'in the order it reads them' : null, context.prompt.map(one =>
        el('details', { class: 'prompt-part' }, el('summary', {}, one.title, one.note ? el('span', { class: 'faint' }, ' · ' + one.note) : null),
          one.text != null ? el('pre', { class: 'prompt-text' }, one.text) : skeleton(88, 74, 60)))),
      part('Memories it can read', context.memories ? String(context.memories.length) : null, context.memories
        ? el('dl', { class: 'memories' }, context.memories.map(memory => [el('dt', {}, el('span', { class: 'faint' }, memory.scope + ' · '), memory.key), el('dd', {}, memory.summary)]))
        : skeleton(52, 64, 40)),
    ],
  ];
}

export function chatView({ what, sample, life }) {
  // A person is looked up each time, since what they run on and what they are doing changes.
  const personNow = () => what.person ? sample.people.find(p => p.handle === what.person.handle) ?? what.person : null;
  const agent = what.person?.kind === 'agent', id = what.person ? '@' + what.person.handle : what.chat.id;
  const talk = sample.watch.chat(id), context = agent ? sample.watch.context(what.person.handle) : null;
  const speaker = handle => sample.people.find(p => p.handle === handle) ?? { name: handle, handle, kind: 'human' };
  const labelOf = reference => reference.startsWith('kb:') ? sample.describe(sample.addressOfRef(reference)).title : reference;

  const messages = el('div', { class: 'messages' });
  const body = el('div', { class: 'view-body scroll' }, messages);
  let face = 'Chat';
  const drawTalk = () => {
    const atEnd = body.scrollHeight - body.scrollTop - body.clientHeight < 40;
    fill(messages, talk.error ? el('p', { class: 'quiet' }, 'Could not read this chat: ' + talk.error.message) : null,
      !talk.value ? (talk.error ? null : skeleton(60, 85, 45)) : talk.value.messages.length === 0 ? el('p', { class: 'quiet' }, 'Nothing has been said here yet.')
        : talk.value.messages.map(message => { const from = speaker(message.from); return el('div', { class: 'message' }, avatar(from),
          el('div', {}, el('div', { class: 'who' }, el('b', {}, from.name), el('time', {}, message.when)), el('p', {}, linked(message.text, sample.addressOfRef, labelOf)))); }));
    // New messages keep the end in sight for someone reading the end.
    if (atEnd && face === 'Chat') body.scrollTop = body.scrollHeight;
  };
  const faces = { Chat: () => messages, Session: () => skeleton(70, 92, 55, 84, 40), Context: () => contextFace(personNow(), sample, context.value) };
  const show = name => { face = name; fill(body, faces[name]()); composer.hidden = name === 'Context'; if (name === 'Chat') drawTalk(); };

  // Writing. Where the company can send, the text goes and the field clears; a failure is said beside the button.
  const field = el('textarea', { rows: '2', placeholder: 'Write to ' + what.title, 'aria-label': 'Message' });
  const note = el('span', {}, 'Drafts stay with this chat');
  const send = el('button', { class: 'button primary', onclick: async () => {
    const text = field.value.trim();
    if (!text || !sample.send) return;
    send.disabled = true;
    try { await sample.send(id, text); field.value = ''; note.textContent = 'Sent'; }
    catch (error) { note.textContent = 'Not sent: ' + error.message; }
    send.disabled = false;
  } }, 'Send');
  const composer = el('div', { class: 'composer' }, field, el('div', { class: 'foot' }, note, send));

  // The header: who, their state, and what they run on, with model and effort changed in place where the company offers it.
  const facts = el('div', { class: 'facts' }), mark = el('span', { class: 'head-mark' });
  const drawHead = () => {
    const person = personNow();
    if (!person) return fill(facts, what.subtitle);
    fill(mark, avatar(person, { large: true, warmth: sample.warmthOf(person) }));
    const model = person.model ? sample.modelOf(person) : null;
    const modelFace = model ? [modelBadge(model, { working: person.state === 'working' }), modelText(person), person.account ? el('span', { class: 'account' }, 'on ' + person.account) : null] : null;
    const canChange = model && sample.models?.length;
    fill(facts, statePill(person.state), el('span', {}, person.role),
      !model ? null : !canChange ? el('span', { class: 'pill choice' }, modelFace)
        : el('button', { class: 'pill choice', 'aria-label': 'Change model and effort', title: 'Change model and effort', onclick: event => {
          const at = event.currentTarget.getBoundingClientRect();
          showModelPicker(at.left, at.bottom + 4, { person, company: sample, onChoose: choice => { sample.setModel(person.handle, choice); drawHead(); } });
        } }, modelFace, icon('down')),
      inHand(person));
  };

  life.follow(talk, drawTalk);
  life.follow(sample.revision, drawHead);
  if (context) life.follow(context, () => { if (face === 'Context') show('Context'); });
  drawHead();
  drawTalk();
  return el('article', { class: 'view' },
    el('header', { class: 'view-head' }, what.person ? mark : null,
      el('div', { class: 'main' }, el('h2', { class: 'truncate' }, what.title), facts),
      agent ? segments(Object.keys(faces), show) : null),
    agent ? activityStrip(sample.watch.activity(what.person.handle), life) : null,
    body, composer);
}
