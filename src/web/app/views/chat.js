// A conversation: with one person, or a group. For an agent the same view also shows what it is doing now,
// its session, and its context: what it was told and what it has in hand.
// The view follows the messages, the agent's activity and the company, so each part stays current.
import { el, fill } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { showAddPeople, showConclude, showNameChat } from '../shell/chat-forms.js';
import { showMenu } from '../ui/menu.js';
import { showModelPicker } from '../shell/model-picker.js';
import { avatar, changingText, inHand, linked, modelBadge, modelText, movedText, ref, segments, skeleton, statePill, stateTone, wakingText } from '../ui/parts.js';
import { showPicture } from '../ui/picture-viewer.js';
import { onPoint, takePoint } from '../ui/pointed.js';
import { keepPlace } from '../ui/scroll.js';
import { prose } from '../ui/prose.js';
import { sessionFace } from './session.js';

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
function contextFace(person, sample, context, kept) {
  // What was opened stays open, and what was read stays read, as the context is drawn again.
  const opens = id => ({ open: kept.open.has(id) ? '' : null, ontoggle: event => { if (event.currentTarget.open) kept.open.add(id); else kept.open.delete(id); } });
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
      ['Runs on', runsOn || null],
      ['Cost', sample.watch.cost ? ref('cost/@' + person.handle, 'What their work has cost') : null]])),
    !context ? skeleton(60, 80, 50) : [
      part('How it is prompted', context.prompt.length > 1 ? 'in the order it reads them' : null, context.prompt.map(one =>
        el('details', { class: 'prompt-part', ...opens('prompt:' + one.title) }, el('summary', {}, one.title, one.note ? el('span', { class: 'faint' }, ' · ' + one.note) : null),
          one.text != null ? el('div', { class: 'prompt-text prose' }, prose(one.text, sample.addressOfRef)) : skeleton(88, 74, 60)))),
      // The memories stand under whose they are, each kind folding away. A memory shows its one line; opening it reads the whole of it, once.
      part('Memories it can read', context.memories ? String(context.memories.length) : null, !context.memories ? skeleton(52, 64, 40)
        : context.memories.length === 0 ? el('p', { class: 'quiet' }, 'None.') : [...new Set(context.memories.map(memory => memory.scope))].map(scope => { const held = context.memories.filter(memory => memory.scope === scope); return el('details', { class: 'memory-scope', open: kept.shut.has(scope) ? null : '',
            ontoggle: event => { if (event.currentTarget.open) kept.shut.delete(scope); else kept.shut.add(scope); } },
          el('summary', {}, scope, el('span', { class: 'faint' }, ' · ' + held.length)),
          held.map(memory => {
            const id = `memory:${scope}:${memory.key}`, text = el('div', { class: 'memory-text prose' }, skeleton(70, 85, 40));
            const show = read => fill(text, prose(read.text, sample.addressOfRef), read.updated ? el('p', { class: 'faint' }, `Updated ${read.updated}${read.by ? ' by @' + read.by : ''}`) : null);
            const read = () => {
              if (kept.read.has(id)) return show(kept.read.get(id));
              Promise.resolve(sample.memory(memory)).then(got => { kept.read.set(id, got); show(got); }, error => fill(text, el('p', { class: 'quiet' }, 'Could not read it: ' + error.message)));
            };
            const toggles = opens(id);
            if (kept.open.has(id)) read();
            return el('details', { class: 'memory', open: toggles.open, ontoggle: event => { toggles.ontoggle(event); if (event.currentTarget.open && !text.dataset.read) { text.dataset.read = 'yes'; read(); } } },
              el('summary', {}, el('b', {}, memory.key), el('span', { class: 'truncate' }, memory.summary)), text);
          })); })),
    ],
  ];
}

// Which of chat, session and context was last read for each person, so coming back to one finds it as it was left.
const lastFace = new Map();

/**
 * inside, when given, is for a chat that stands within another view: it has no header, is only the chat, and leaves out its
 * first message, which is what that view shows. { ask, none }: what its box says before anything is typed, and what stands
 * there while nothing has been said.
 */
export function chatView({ what, sample, life, inside = null }) {
  // A person is looked up each time, since what they run on and what they are doing changes.
  // A chat of two is with a person as well, once the company has been read, and no longer once more people are in it.
  const personNow = () => { const now = sample.describe('chat/' + id), person = now.person ?? (now.chat?.members.length > 2 ? null : what.person); return person ? sample.people.find(p => p.handle === person.handle) ?? person : null; };
  const handleNow = () => personNow().handle;
  // Whether this is an agent is asked each time too: a view restored before the company has been read does not know yet.
  const isAgent = () => personNow()?.kind === 'agent', id = what.chat ? what.chat.id : '@' + what.person.handle;
  const talk = sample.watch.chat(id);
  let wanted = takePoint('chat/' + id), back = [];
  const pointed = wanted !== null;   // opened by a link to one post, so on the chat
  life.until(onPoint(address => { if (address === 'chat/' + id) { wanted = takePoint(address); if (face === 'Chat') drawTalk(); } }));
  let context = null;
  const contextKept = { open: new Set(), shut: new Set(), read: new Map() };
  const contextNow = () => {
    if (!context) { context = sample.watch.context(handleNow()); life.follow(context, () => { if (face === 'Context') { const top = body.scrollTop; fill(body, faces.Context()); body.scrollTop = top; } }); }
    return context;
  };
  // Someone of another company is known by their whole name, the company first; no one here is looked up for it.
  const speaker = handle => String(handle).includes(':') ? { name: '@' + handle, initial: String(handle).split(':')[1][0].toUpperCase(), handle, kind: 'human', afar: true } : sample.people.find(p => p.handle === handle) ?? { name: handle, handle, kind: 'human' };
  const labelOf = reference => reference.startsWith('kb:') ? sample.describe(sample.addressOfRef(reference)).title : reference;

  // A message's text, with each picture posted in it shown where its mark stands.
  // Looking at one picture offers the others of the chat, in the order they were said.
  const look = image => {
    const all = [...messages.querySelectorAll('img.picture')].filter(one => one.src);
    if (image.src) showPicture(all.map(one => ({ src: one.src, name: one.alt })), all.indexOf(image));
  };
  const picture = (id, name) => {
    const image = el('img', { class: 'picture', alt: name, title: name + ' (click to look closer)', role: 'button', tabindex: '0', 
      onclick: () => look(image), onkeydown: event => { if (event.key === 'Enter') look(image); } });
    Promise.resolve(sample.picture(id)).then(url => { image.src = url; }, () => image.replaceWith(el('span', { class: 'faint' }, `[${name} could not be read]`)));
    return image;
  };
  const worded = text => String(text).split(/\[image A-(\d+): ([^\]\n]*)\]\n?/).flatMap((part, index, parts) =>
    index % 3 === 0 ? (part.trim() ? prose(part, sample.addressOfRef, labelOf) : []) : index % 3 === 1 ? [sample.picture ? picture(part, parts[index + 1]) : el('span', { class: 'faint' }, `[${parts[index + 1]}]`)] : []);

  const messages = el('div', { class: 'messages' });
  const body = el('div', { class: 'view-body scroll' }, messages);
  let face = 'Chat', session = null;
  // The session is read only once its face is asked for.
  const sessionNow = () => {
    if (!session) { place.watch((session = sessionFace(sample.watch.session(handleNow()), { addressOf: sample.addressOfRef, labelOf, costs: Boolean(sample.watch.cost), stateOf: one => one.status === 'queued' && sample.full ? 'crowded' : one.status, redraw: () => drawSession(),
      peopleOf: chat => sample.chats.find(one => one.id === chat)?.members?.filter(handle => String(handle).replace(/^@/, '') !== handleNow()) })).root); life.follow(session.source, () => { if (face === 'Session') drawSession(); }); }
    return session;
  };
  const drawSession = () => place.change(() => session.draw());
  // The reader keeps their place (see ui/scroll.js). A message already drawn is kept as it is, so a picture in it is
  // not read again; new ones are added and ones no longer in what Serve gives are dropped.
  // What the reader has just said stands in the chat at once, marked as on its way, until Serve gives it back.
  const place = keepPlace(body), drawn = new Map(), sending = [];
  let sent = 0;
  place.watch(messages);
  life.until(place.stop);
  const drawTalk = () => place.change(() => {
    // Posts read from further back, to show one a link named, stand before the latest with a line between.
    const read = talk.value?.messages ?? [], latest = inside && talk.value?.whole ? read.slice(1) : read, has = new Set(latest.map(message => String(message.id)));
    const older = back.filter(message => !has.has(String(message.id)));
    const list = [...older, ...(older.length && older.length === back.length ? [{ id: 'between', between: true }] : []), ...latest, ...sending];
    if (!list.length) {
      drawn.clear();
      return fill(messages, talk.error ? el('p', { class: 'quiet' }, 'Could not read this chat: ' + talk.error.message) : !talk.value ? skeleton(60, 85, 45) : el('p', { class: 'quiet' }, inside?.none ?? 'Nothing has been said here yet.'));
    }
    if (!drawn.size) fill(messages);
    const keys = list.map((message, index) => String(message.id ?? index));
    for (const [key, made] of drawn) if (!keys.includes(key)) { made.node.remove(); drawn.delete(key); }
    list.forEach((message, index) => {
      const key = keys[index], had = drawn.get(key);
      if (had && had.text === message.text) return void messages.append(had.node);   // in order, where it already stands
      const from = message.between ? null : speaker(message.from), node = message.between ? el('p', { class: 'quiet between', dataset: { key } }, 'Posts between these and the latest are not shown.') : el('div', { class: 'message' + (message.sending ? ' sending' : ''), dataset: { key } }, avatar(from),
        el('div', {}, el('div', { class: 'who' }, el('b', {}, from.name), el('time', {}, message.when)), el('div', { class: 'prose' }, message.afar ? prose(message.text, null) : worded(message.text))));
      had?.node.remove();
      messages.append(node);
      drawn.set(key, { text: message.text, node });
    });
    // What was last sent to another company is said to be on its way, or not to have arrived, until it has: held while
    // the two companies are not paired, and refused for good where the other company would not take it. Where pairing
    // sends nothing, as in a chat from before pairs whose company cannot be told any more, no sending is promised.
    messages.querySelector(':scope > .delivery')?.remove();
    const delivery = talk.value?.delivery, held = talk.value?.waiting > 1 ? talk.value.waiting : 1, waits = held === 1 ? 'Your last message waits' : `Your last ${held} messages wait`;
    const says = { queued: 'Your last message is on its way to their company.', failed: 'Your last message has not reached their company yet. Serve keeps trying; there is no need to send it again.',
      held: over() ? `${waits} here, and pairing the companies will not send ${held === 1 ? 'it' : 'them'}.${whyOver() ? ' ' + whyOver() : ''}`
        : `${waits} here: the two companies are not paired at present. ${held === 1 ? 'It is sent by itself' : 'They are sent by themselves'} once a manager of each has agreed.`,
      refused: 'Not delivered. Their company did not accept this chat' + (talk.value?.refused ? ': ' + talk.value.refused : '.') }[delivery];
    told = Boolean(says) && (delivery === 'refused' || (delivery === 'held' && over()));
    if (says) messages.append(el('p', { class: 'delivery ' + delivery, role: 'status' }, says));
    drawShut();
    // The post a link pointed at is marked and brought into sight, once the chat has been read.
    if (wanted !== null && talk.value) {
      const post = wanted, made = drawn.get(String(post));
      wanted = null;
      messages.querySelector('.pointed')?.classList.remove('pointed');
      messages.querySelector('.point-missing')?.remove();
      const missing = why => messages.append(el('p', { class: 'quiet point-missing' }, why));
      if (made) { made.node.classList.add('pointed'); queueMicrotask(() => place.toPart(made.node)); }
      // A post from before what is shown is read with those around it.
      else if (sample.chatAround && !back.some(message => String(message.id) === String(post))) Promise.resolve(sample.chatAround(id, post)).then(read => {
        if (!read.some(message => String(message.id) === String(post))) throw new Error('it is not in this chat');
        back = read; wanted = post; drawTalk();
      }).catch(error => missing('The post that link names could not be read: ' + error.message));
      else missing('The post that link names is not among those shown here.');
    }
  });
  const faces = { Chat: () => messages, Session: () => sessionNow().root, Context: () => contextFace(personNow(), sample, contextNow().value, contextKept) };
  // The chat and the session each keep what was typed for them and not sent: it goes to one or the other, never both.
  const unsent = { Chat: '', Session: '' }, reasons = { Chat: '', Session: '' };   // reasons: why what stands there was not sent
  let writing = 'Chat';
  const show = name => { face = name; lastFace.set(id, name); fill(body, faces[name]()); composer.hidden = name === 'Context';
    if (name in unsent && name !== writing) { unsent[writing] = field.value; writing = name; field.value = unsent[name]; }
    invite(name);
    note.textContent = reasons[name] || (name === 'Session' ? 'Arrives at once, mid-turn if it is working' : 'Enter sends, Shift+Enter breaks the line');
    tray.hidden = name !== 'Chat' || !pictures.length;
    if (name === 'Chat') drawTalk();
    if (name === 'Session') session.draw();
    if (name === 'Context') body.scrollTop = 0; else place.toEnd();
  };

  // Writing. Where the company can send, the text goes and the field clears; a failure is said beside the button.
  // Enter sends and Shift+Enter breaks the line. Pictures pasted or dropped wait in a tray until sent.
  const pictures = [], tray = el('div', { class: 'tray', hidden: '' });
  const drawTray = () => { tray.hidden = face !== 'Chat' || !pictures.length; fill(tray, pictures.map(one => el('span', { class: 'waiting-picture' }, el('img', { src: one.data, alt: one.name }),
    el('button', { 'aria-label': 'Remove ' + one.name, title: 'Remove', onclick: () => { pictures.splice(pictures.indexOf(one), 1); drawTray(); } }, '×')))); };
  const take = files => {
    const found = [...files].filter(file => /^image\/(png|jpeg|gif|webp)$/.test(file.type));
    for (const file of found) {
      if (pictures.length >= 4) { note.textContent = 'A message takes four pictures at most'; break; }
      if (file.size > 5 * 1024 * 1024) { note.textContent = `${file.name} is over 5 MB`; continue; }
      const reader = new FileReader();
      reader.onload = () => { if (pictures.length < 4) { pictures.push({ name: file.name || 'pasted.' + file.type.slice(6), data: reader.result }); drawTray(); } };
      reader.readAsDataURL(file);
    }
    return found.length > 0;
  };
  const invite = name => { field.placeholder = name === 'Session' ? 'Type into the session, as if at its terminal' : inside?.ask ?? 'Write to ' + sample.describe('chat/' + id).title; };
  const field = el('textarea', { rows: '2', placeholder: inside?.ask ?? 'Write to ' + what.title, 'aria-label': inside ? 'Question' : 'Message',
    onkeydown: event => { if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); send.click(); } },
    onpaste: event => { if (sample.picture && face === 'Chat' && take(event.clipboardData?.files ?? [])) event.preventDefault(); },
    ondragover: event => { if (sample.picture && face === 'Chat' && event.dataTransfer?.types.includes('Files')) event.preventDefault(); },
    ondrop: event => { if (sample.picture && face === 'Chat' && take(event.dataTransfer?.files ?? [])) event.preventDefault(); } });
  const note = el('span', {}, 'Enter sends, Shift+Enter breaks the line');
  const send = el('button', { class: 'button primary', onclick: async () => {
    const text = field.value.trim(), to = writing, chat = to === 'Chat';
    const attached = chat ? pictures.map(({ name, data }) => ({ name, data })) : [];
    const say = chat ? sample.send && (() => sample.send(id, text, attached)) : sample.tell && (() => sample.tell(handleNow(), text));
    if (!text && !attached.length || !say) return;
    // The field clears and the message shows before Serve answers, so writing is never held up by the network.
    const kept = chat ? pictures.splice(0) : [], mine = { id: 'sending:' + ++sent, from: sample.company.me.handle, when: 'sending', text: text + (attached.length ? `\n\n*${attached.length === 1 ? 'A picture' : attached.length + ' pictures'} on the way*` : ''), sending: true };
    const settled = Promise.withResolvers();
    const back = says => ({ unsent: { [to]: text }, pictures: kept, says: { [to]: says } });
    // Nothing in the chat says which message came of this one, as the same words may have been sent from elsewhere. In doubt it is kept.
    const doubt = back('This may not have been sent. Check the chat before sending it again.');
    root.dispatchEvent(new CustomEvent('sending', { detail: { ended: settled.promise, typed: doubt } }));
    field.value = reasons[to] = ''; note.textContent = 'Sending…'; drawTray();
    if (chat) { sending.push(mine); drawTalk(); place.toEnd(); }
    const done = () => { if (sending.includes(mine)) { sending.splice(sending.indexOf(mine), 1); if (face === 'Chat') drawTalk(); } };
    try { await say(); note.textContent = 'Sent'; }
    catch (error) {
      // It goes back to where it was written, which may by now be another view of this chat, or none yet.
      done(); root.dispatchEvent(new CustomEvent('returned', { detail: error.code === 'OUTCOME_UNKNOWN' ? doubt : back('Not sent: ' + error.message) }));
      return;
    } finally { settled.resolve(); }
    try { await talk.refresh?.(); } finally { done(); }
  } }, 'Send');
  // While the agent is in a turn, that can be stopped: the one shown as the button is pressed, and no later one. The button
  // waits for as long as that turn goes on. How it ended is not known, only that it did, so no more is said.
  let turn = null, asked = null;
  const turnNow = () => { if (!turn && sample.stop && isAgent()) life.follow(turn = sample.watch.turn(handleNow()), drawStop); return isAgent() ? turn?.value ?? null : null; };
  let shownTurn = null;
  const stop = el('button', { class: 'button', hidden: '', title: 'Stops the turn it is in at once, maybe midway through a step. It is not paused.', onclick: async () => {
    const mine = { turn: shownTurn, taken: false };
    asked = mine;
    try { await sample.stop(mine.turn); mine.taken = true; }
    catch (error) {
      if (asked === mine) asked = null;
      note.textContent = error.code === 'OUTCOME_UNKNOWN' ? 'It is not known whether the turn was stopped.' : 'Not stopped: ' + error.message;
    }
    drawStop();
  } }, 'Stop');
  const drawStop = () => {
    const now = shownTurn = turnNow(), waiting = Boolean(now) && sample.isStopping(now);
    if (asked?.taken && asked.turn.key !== now?.key) { asked = null; note.textContent = now ? 'That turn has ended. It is in another now.' : 'That turn has ended. It carries on with your next message.'; }
    stop.hidden = !now; stop.disabled = waiting; stop.textContent = waiting ? 'Stopping…' : 'Stop';
  };
  const composer = el('div', { class: 'composer' }, tray, field, el('div', { class: 'foot' }, note, el('span', { class: 'does' }, stop, send)));
  // A chat with another company takes nothing while the two are not paired, and no more once it is over: the other
  // company refused it, or it is from before pairs and its company cannot be told for certain any more, so that no
  // pairing opens it again. Why is said here unless it stands under the messages. What was typed stays where it is.
  let shut = false, told = false;
  const over = () => talk.value?.sending === 'closed' || (talk.value?.certain === false && talk.value?.sending !== 'open');
  const whyOver = () => talk.value?.refused || (talk.value?.certain === false ? 'It can no longer be told for certain which company this chat was with.' : '');
  function drawShut() {
    const why = face !== 'Chat' ? null : over() ? 'This chat takes no more messages.' + (whyOver() && !told ? ' ' + whyOver() : '')
      : talk.value?.sending === 'apart' ? 'Nothing more can be sent until a manager of each company has agreed to pair them.' : null;
    if (!why && !shut) return;
    field.disabled = send.disabled = shut = Boolean(why);
    note.textContent = why ?? (reasons.Chat || 'Enter sends, Shift+Enter breaks the line');
  }

  // The header: who, their state, and what they run on, with model and effort changed in place where the company offers it.
  const facts = el('div', { class: 'facts' }), mark = el('span', { class: 'head-mark' });
  const heading = el('h2', { class: 'truncate' }, what.title);
  const faceChoice = segments(Object.keys(faces), show), strip = el('div', { class: 'activity-place' });
  // The shell opens a person's settings from here, as it does from their menu.
  const settings = el('button', { class: 'icon-button' }, icon('settings'));
  // A chat of its own, unlike the one with a person, can take more people in, be named, and be concluded.
  const manage = el('button', { class: 'icon-button', hidden: '', 'aria-label': 'Change this chat', title: 'Change this chat', 'aria-haspopup': 'menu', onclick: event => {
    const at = event.currentTarget.getBoundingClientRect(), about = talk.value.about;
    showMenu(at.left, at.bottom + 4, [{ label: 'Add people…', run: () => showAddPeople(sample, id, about) }, { label: 'Name and tags…', run: () => showNameChat(sample, id, about) },
      { label: about.concluded ? 'Change what came of it…' : 'Conclude…', run: () => showConclude(sample, id, about) }]);
  } }, icon('more'));
  const outcome = el('div', { class: 'now-line outcome-line', hidden: '' });
  const drawAbout = () => {
    const about = talk.value?.about;
    manage.hidden = !about || !sample.chatWork || id.startsWith('@') || talk.value.peer;
    outcome.hidden = !about?.concluded;
    if (about?.concluded) fill(outcome, el('b', {}, 'Concluded'), about.summary ? prose(about.summary, sample.addressOfRef, labelOf) : null, el('p', { class: 'quiet' }, 'It opens again when someone writes in it.'));
  };
  const SHOWN_MEMBERS = 8;
  /** Who is in a chat of several, and what it is for and found by. */
  const groupFacts = about => {
    const others = about.members.filter(handle => handle !== sample.company.me.handle);
    return [about.members.includes(sample.company.me.handle) ? el('span', {}, 'You and') : null, others.slice(0, SHOWN_MEMBERS).map(handle => ref('chat/@' + handle, '@' + handle)), others.length > SHOWN_MEMBERS ? el('span', { title: others.slice(SHOWN_MEMBERS).map(handle => '@' + handle).join(', ') }, `and ${others.length - SHOWN_MEMBERS} more`) : null,
      about.agenda ? el('span', { class: 'truncate', title: about.agenda }, about.agenda) : null, about.tags.map(tag => el('span', { class: 'pill' }, tag))];
  };
  let queued = null, recalled = faces[lastFace.get(id)] ? lastFace.get(id) : null;
  const queuedNow = () => { if (!queued && sample.watch.queued && isAgent()) life.follow(queued = sample.watch.queued(handleNow()), drawHead); return queued; };
  const asks = el('div', { class: 'asks' });
  let failure = null;
  const failureNow = () => { if (!failure && sample.watch.failure) life.follow(failure = sample.watch.failure(handleNow()), drawHead); return failure; };
  const drawHead = () => {
    const person = personNow();
    drawAsks(person);
    drawStop();
    heading.textContent = sample.describe('chat/' + id).title;
    invite(face);
    faceChoice.hidden = strip.hidden = !isAgent();
    if (faceChoice.hidden && face !== 'Chat') { faceChoice.press('Chat'); show('Chat'); }
    mark.hidden = settings.hidden = !person;
    if (person) { settings.dataset.settingsOf = person.handle; settings.title = `Settings for ${person.name}`; settings.setAttribute('aria-label', settings.title); }
    // A link to one post is an ask for the chat; otherwise the view opens on what was last read here.
    if (recalled && isAgent()) { const name = recalled; recalled = null; if (!wanted && name !== face) { faceChoice.press(name); show(name); } }
    if (isAgent() && !strip.firstChild) strip.append(activityStrip(sample.watch.activity(handleNow()), life));
    if (!inside) drawAbout();
    if (!person) return fill(facts, talk.value?.about && !talk.value.peer ? groupFacts(talk.value.about) : what.subtitle);
    fill(mark, avatar(person, { large: true, warmth: sample.warmthOf(person) }));
    const model = person.model ? sample.modelOf(person) : null;
    const modelFace = model ? [modelBadge(model, { working: person.state === 'working' }), modelText(person), person.account ? el('span', { class: 'account' }, 'on ' + person.account) : null] : null;
    const canChange = person.kind === 'agent' && sample.modelChoices;   // also for an agent whose model is not known yet
    // While a change of model waits on the session, the choice gives way to what is waiting and a way to withdraw it.
    const waiting = canChange ? queuedNow()?.value : null;
    const why = person.state === 'failed' ? failureNow()?.value : person.state === 'crowded' ? sample.full : null;
    // A model the provider moved the agent to by itself stands out, and says so under it, until someone chooses again.
    // The model an agent that is not in a turn will wake on is the one shown, and says beside it what it has until then.
    // In a turn it is the other way about: what it runs on is shown, and what it changes to is said beside it. Serve tells
    // that with the agent as what it will really run on, which says more than the ask that waits on its session.
    const choice = 'pill choice' + (person.moved ? ' moved' : '') + (person.until ? ' waking' : '');
    const until = person.until ? wakingText(person.until) : person.changing ? changingText(person.changing) : null;
    fill(facts, statePill(person.state, person.stop), why ? el('span', { class: `why truncate ${stateTone(person.state)}`, role: 'status', title: why }, why) : null, el('span', {}, person.role),
      !model && !canChange ? null : !canChange ? [el('span', { class: choice }, modelFace), until ? el('span', { class: 'queued-swap' }, el('span', {}, until)) : null]
        : waiting ? [el('span', { class: choice }, modelFace), el('span', { class: 'queued-swap' }, el('span', {}, until ?? waiting.says),
          el('button', { class: 'button', title: 'Withdraw the change', onclick: async event => {
            const button = event.currentTarget; button.disabled = true;
            try { await waiting.cancel(); } catch (error) { button.disabled = false; button.title = error.message; button.textContent = 'Not cancelled'; }
          } }, 'Cancel'))]
        : [el('button', { class: choice, 'aria-label': 'Change model and effort', title: 'Change model and effort', onclick: event => {
          const at = event.currentTarget.getBoundingClientRect();
          showModelPicker(at.left, at.bottom + 4, { person, company: sample });
        } }, modelFace ?? 'Choose a model', icon('down')), until ? el('span', { class: 'queued-swap' }, el('span', {}, until)) : null],
      inHand(person),
      person.moved ? el('span', { class: 'moved-note', role: 'status', title: person.moved.detail ?? '' }, icon('handover'), movedText(person.moved)) : null);
  };

  // What this person waits on the reader for stands at the top, so it is not missed: each opens where it is answered.
  function drawAsks(person) {
    const waiting = person ? sample.decisions.filter(one => one.from === person.handle) : [];
    fill(asks, stopNote(person), waiting.map(one => el('button', { class: 'ask', dataset: { address: 'decision/' + one.id } },
      icon(one.kind === 'help' ? 'attention' : 'decision'), el('b', {}, one.kind === 'help' ? 'Needs your help' : 'Waiting for your decision'),
      el('span', { class: 'question truncate', title: one.question }, one.question), el('span', { class: 'since' }, one.blocked), icon('forward'))));
  }

  // One its provider stopped says so at the top as well: who stopped it, what it was doing, what the provider said, and the
  // ways to let it go on. Nothing that was said to it is changed here: what to do about it is for the person to say.
  let goingOn = null;   // what came of asking it to go on, for the stop that was asked of
  const linkTo = (address, words) => el('a', { class: 'link', href: address, target: '_blank', rel: 'noopener noreferrer' }, words);
  // The provider's words, as they came. Where they hold the address the server gives as its link, that address opens it.
  const said = stop => { const at = stop.link ? stop.message.indexOf(stop.link) : -1; return at < 0 ? stop.message : [stop.message.slice(0, at), linkTo(stop.link, stop.link), stop.message.slice(at + stop.link.length)]; };
  function stopNote(person) {
    const stop = person?.state === 'flagged' ? person.stop : null;
    if (goingOn && goingOn.of !== stop?.at) goingOn = null;
    if (!stop) return null;
    const again = async () => {
      const asked = goingOn = { of: stop.at, busy: true, says: '' };
      drawHead();
      try { asked.says = await sample.goOn(person) || 'Asked to go on.'; }
      catch (error) { asked.says = error.code === 'OUTCOME_UNKNOWN' ? 'It is not known whether it went on.' : 'Could not go on: ' + error.message; }
      asked.busy = false;
      drawHead();
    };
    return el('section', { class: 'stop-note', 'aria-label': stop.says }, icon('shield'),
      el('div', { class: 'main' },
        el('p', {}, el('b', {}, stop.says), stop.since ? el('span', { class: 'since' }, stop.since) : null),
        el('p', {}, stop.doing ? [`${person.name} was working on `, linked(stop.doing, sample.addressOfRef), '. '] : null, 'This may be a false alarm, and nothing is lost: try again, switch to another model, or write to go on.'),
        stop.message || stop.link ? el('p', { class: 'said' }, stop.message ? [stop.provider ? stop.provider + ': ' : null, el('q', {}, said(stop)), ' '] : null,
          stop.link && !stop.message?.includes(stop.link) ? linkTo(stop.link, 'Learn more') : null) : null),
      el('div', { class: 'acts' },
        sample.goOn ? el('button', { class: 'button primary', disabled: Boolean(goingOn?.busy), onclick: again }, 'Try again') : null,
        sample.modelChoices ? el('button', { class: 'button', onclick: event => { const at = event.currentTarget.getBoundingClientRect(); showModelPicker(at.left, at.bottom + 4, { person, company: sample }); } }, 'Switch model') : null,
        goingOn?.says ? el('span', { class: 'says', role: 'status' }, goingOn.says) : null));
  }

  if (sample.reading) life.until(sample.reading(id));   // what is open is being read, so it does not count as unread
  life.follow(talk, drawTalk);
  if (!inside) { life.follow(sample.revision, () => { drawHead(); if (session && face === 'Session') drawSession(); }); life.follow(talk, drawHead); drawHead(); }
  drawTalk();
  const root = inside ? el('div', { class: 'talk' }, body, composer) : el('article', { class: 'view' },
    el('header', { class: 'view-head' }, mark, el('div', { class: 'main' }, heading, facts), faceChoice, manage, settings),
    strip, asks, outcome,
    body, composer);
  // When the view goes, what was typed and not sent, for the chat and for the session, goes along to the next view of the
  // same, here or in another window. Where something unsent stands there already, that stays, and what comes goes under it.
  root.addEventListener('packing', event => {
    unsent[writing] = field.value;
    const stands = to => unsent[to].trim() || to === 'Chat' && pictures.length;
    Object.assign(event.detail, { face, unsent: { ...unsent }, pictures: [...pictures], says: Object.fromEntries(Object.entries(reasons).filter(([to, why]) => why && stands(to))) });
  });
  root.addEventListener('unpacking', event => {
    const { face: from, unsent: come = {}, pictures: more = [], says = {} } = event.detail, { selectionStart, selectionEnd } = field;
    const midway = Boolean(field.value);
    unsent[writing] = field.value;
    const idle = !pictures.length && !Object.values(unsent).some(text => text.trim());
    for (const to of Object.keys(unsent)) if (come[to]?.trim() && come[to] !== unsent[to]) unsent[to] = unsent[to].trim() ? unsent[to] + '\n\n' + come[to] : come[to];
    if (field.value !== unsent[writing]) { field.value = unsent[writing]; if (midway) field.setSelectionRange(selectionStart, selectionEnd); }
    for (const to of Object.keys(reasons)) if (says[to]) { reasons[to] = says[to]; if (to === writing) note.textContent = says[to]; }
    pictures.push(...more); drawTray();
    // Session and Context are an agent's; whether this is one may not be known until the company has been read.
    if (idle && faces[from] && from !== face && !pointed) { if (isAgent()) { faceChoice.press(from); show(from); } else recalled = from; }
  });
  return root;
}
