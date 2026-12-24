// A decision or a request for help that someone is waiting on: the question, who asks and why, and the answer.
// Under it stands the conversation about it, for asking before answering. The view follows the company: once answered or
// withdrawn, it says so, and the conversation stays.
import { el, fill, keepTyping } from '../ui/dom.js';
import { ref, skeleton } from '../ui/parts.js';
import { inline, prose } from '../ui/prose.js';
import { chatView } from './chat.js';

export function decisionView({ what, sample, life }) {
  const id = what.decision.id, asked = el('div', { class: 'request' }), aside = el('section', { class: 'questions', 'aria-label': 'Questions', hidden: true }), root = el('article', { class: 'view decision' }, asked, aside);
  const chosen = { choice: null }, note = el('textarea', { rows: '3', 'aria-label': 'Note' }), problem = el('p', { class: 'problem', role: 'alert' });
  const text = words => inline(words, sample.addressOfRef);
  let drawn = null, answering = false;

  // The company changes often and the decision seldom, so it is drawn again only when it did, with the reader's place and
  // what they are typing kept.
  function follow() {
    const now = JSON.stringify([sample.decisions.find(one => one.id === id) ?? null, sample.ready]);
    if (now === drawn) return;
    drawn = now;
    const scrolled = asked.querySelector('.view-body')?.scrollTop ?? 0;
    keepTyping(asked, draw);
    asked.querySelector('.view-body').scrollTop = scrolled;
    openTalk();
  }
  // The conversation is made once, as soon as it is known which it is, and is not drawn again with the decision.
  // Until then, what was typed for it is held here.
  let talk = null, held = [];
  function openTalk() {
    const decision = sample.decisions.find(one => one.id === id) ?? what.decision;
    if (talk || !decision.chat) return;
    const who = sample.people.find(p => p.handle === decision.from)?.name ?? '@' + decision.from;
    talk = chatView({ what: sample.describe('chat/' + decision.chat), sample, life, inside: { ask: `Ask ${who} a question` + (decision.kind === 'help' ? '' : ' before you answer'), none: 'No questions yet.' } });
    // The view speaks to the workspace for the conversation in it.
    talk.addEventListener('sending', event => root.dispatchEvent(new CustomEvent('sending', { detail: { ended: event.detail.ended, typed: { talk: [event.detail.typed] } } })));
    talk.addEventListener('returned', event => root.dispatchEvent(new CustomEvent('returned', { detail: { talk: [event.detail] } })));
    aside.hidden = false;
    fill(aside, el('h3', { class: 'section-title' }, 'Questions'), talk);
    for (const typed of held.splice(0)) talk.dispatchEvent(new CustomEvent('unpacking', { detail: typed }));
  }
  // What was typed and not sent, in the answer and in the conversation, goes along when the view goes. An answer on its way
  // is not among it: it comes back by itself if it is refused.
  root.addEventListener('packing', event => {
    const inside = {};
    talk?.dispatchEvent(new CustomEvent('packing', { detail: inside }));
    const asking = Object.values(inside.unsent ?? {}).some(text => text.trim()) || inside.pictures?.length;
    const questions = [...held, ...(asking ? [inside] : [])];
    if (!answering && (note.value.trim() || chosen.choice !== null)) Object.assign(event.detail, { note: note.value, choice: chosen.choice, ...(problem.textContent ? { says: problem.textContent } : {}) });
    if (questions.length) event.detail.talk = questions;
  });
  root.addEventListener('unpacking', event => {
    const { note: words = '', choice = null, says = '', talk: questions = [] } = event.detail;
    if (words.trim() && words !== note.value) note.value = note.value.trim() ? note.value + '\n\n' + words : words;
    chosen.choice ??= choice;
    if (says) problem.textContent = says;
    drawn = null; follow();
    for (const typed of questions) if (talk) talk.dispatchEvent(new CustomEvent('unpacking', { detail: typed })); else held.push(typed);
  });
  function draw() {
    const decision = sample.decisions.find(one => one.id === id);
    // In a new window the view may be here before the company has been read.
    const seen = sample.describe('decision/' + id).decision ?? what.decision;
    if (!decision) return fill(asked, el('header', { class: 'view-head' }, el('div', { class: 'main' }, el('h2', {}, seen.question))),
      el('div', { class: 'view-body' }, sample.ready === false ? skeleton(60, 85, 45)
        : el('p', { class: 'quiet' }, seen.from ? 'This has been answered or withdrawn.' : 'This does not wait on you. It has been answered or withdrawn, or was asked of someone else.')));
    const help = decision.kind === 'help', choices = decision.choices ?? [];
    note.readOnly = answering;
    const answer = el('button', { class: 'button primary', onclick: async () => {
      if (!sample.answer || answering) return;
      // Until Serve has said, what was answered stays as it is and in sight.
      const given = { choice: chosen.choice, note: note.value }, settled = Promise.withResolvers();
      answering = true; problem.textContent = ''; draw();
      const doubt = { ...given, says: 'This may not have been answered. Check before answering again.', going: { decision: id } };
      root.dispatchEvent(new CustomEvent('sending', { detail: { ended: settled.promise, typed: doubt } }));
      try { await sample.answer(id, { choice: given.choice, note: given.note.trim() }); answering = false; note.value = ''; chosen.choice = null; }
      catch (error) {
        answering = false;
        // It goes back to where it was given, which may by now be another view of this decision, or none yet.
        root.dispatchEvent(new CustomEvent('returned', { detail: error.code === 'OUTCOME_UNKNOWN' ? doubt : { ...given, says: 'Not answered: ' + error.message } }));
      } finally { settled.resolve(); }
    } }, help ? 'Done' : 'Answer');
    // A choice, the reader's own words, or both will do.
    const ready = () => {
      answer.disabled = answering || chosen.choice === null && !note.value.trim();
      note.placeholder = help ? 'What you did, or why it cannot be done' : !choices.length ? 'Your answer' : chosen.choice === null ? 'Or answer in your own words' : 'A note with your answer (optional)';
    };
    note.oninput = ready;
    const options = el('div', { class: 'choices', role: 'radiogroup', 'aria-label': 'Choices' });
    const drawOptions = () => fill(options, choices.map((choice, index) => el('button', { class: 'button', role: 'radio', 'aria-checked': String(chosen.choice === index), disabled: answering ? '' : null,
      onclick: () => { chosen.choice = chosen.choice === index ? null : index; drawOptions(); ready(); options.children[index].focus(); } }, el('b', {}, String.fromCharCode(65 + index)), el('span', {}, text(choice)), index === 0 && choices.length > 1 ? el('span', { class: 'pill' }, 'recommended') : null)));
    drawOptions();
    ready();
    fill(asked,
      el('header', { class: 'view-head' }, el('div', { class: 'main' }, el('h2', {}, decision.question),
        el('div', { class: 'facts' }, el('span', { class: 'pill waiting' }, decision.blocked === 'just now' ? 'Asked just now' : (help ? 'Help wanted for ' : 'Blocked for ') + decision.blocked),
          'Asked by', ref('chat/@' + decision.from, '@' + decision.from), decision.ticket ? ['for', ref('ticket/' + decision.ticket, decision.ticket)] : null,
          decision.chat ? ['· talk in', ref('chat/' + decision.chat, decision.chat)] : null))),
      el('div', { class: 'view-body scroll' },
        decision.workingOn ? el('div', { class: 'now-line' }, el('b', {}, 'They are working on'), text(decision.workingOn)) : null,
        decision.context ? el('div', { class: 'decision-context prose' }, prose(decision.context, sample.addressOfRef)) : null,
        decision.whyYours ? el('p', { class: 'quiet' }, el('b', {}, 'Why you: '), text(decision.whyYours)) : null,
        options, note, problem, el('div', {}, answer)));
  }
  life.follow(sample.revision, follow);
  follow();
  return root;
}
