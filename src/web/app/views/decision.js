// A decision or a request for help that someone is waiting on: the question, who asks and why, and the answer.
// The view follows the company: once answered or withdrawn, it says so.
import { el, fill, keepTyping } from '../ui/dom.js';
import { ref } from '../ui/parts.js';
import { inline, prose } from '../ui/prose.js';

export function decisionView({ what, sample, life }) {
  const id = what.decision.id, root = el('article', { class: 'view' });
  const chosen = { choice: null }, note = el('textarea', { rows: '3', 'aria-label': 'Note' }), problem = el('p', { class: 'problem', role: 'alert' });
  const text = words => inline(words, sample.addressOfRef);
  let drawn = null;

  // The company changes often and the decision seldom, so it is drawn again only when it did, with the reader's place and
  // what they are typing kept.
  function follow() {
    const now = JSON.stringify(sample.decisions.find(one => one.id === id) ?? null);
    if (now === drawn) return;
    drawn = now;
    const scrolled = root.querySelector('.view-body')?.scrollTop ?? 0;
    keepTyping(root, draw);
    root.querySelector('.view-body').scrollTop = scrolled;
  }
  function draw() {
    const decision = sample.decisions.find(one => one.id === id);
    if (!decision) return fill(root, el('header', { class: 'view-head' }, el('div', { class: 'main' }, el('h2', {}, what.decision.question))),
      el('div', { class: 'view-body' }, el('p', { class: 'quiet' }, 'This has been answered or withdrawn.')));
    const help = decision.kind === 'help', choices = decision.choices ?? [];
    note.placeholder = help ? 'What you did, or why it cannot be done' : choices.length ? 'A note with your answer (optional)' : 'Your answer';
    const answer = el('button', { class: 'button primary', onclick: async () => {
      if (!sample.answer) return;
      answer.disabled = true; problem.textContent = '';
      try { await sample.answer(id, { choice: chosen.choice, note: note.value.trim() }); }
      catch (error) { problem.textContent = 'Not answered: ' + error.message; answer.disabled = false; }
    } }, help ? 'Done' : 'Answer');
    const ready = () => { answer.disabled = choices.length ? chosen.choice === null : !note.value.trim(); };
    note.oninput = ready;
    const options = el('div', { class: 'choices', role: 'radiogroup', 'aria-label': 'Choices' });
    const drawOptions = () => fill(options, choices.map((choice, index) => el('button', { class: 'button', role: 'radio', 'aria-checked': String(chosen.choice === index),
      onclick: () => { chosen.choice = index; drawOptions(); ready(); } }, el('b', {}, String.fromCharCode(65 + index)), el('span', {}, text(choice)), index === 0 && choices.length > 1 ? el('span', { class: 'pill' }, 'recommended') : null)));
    drawOptions();
    ready();
    fill(root,
      el('header', { class: 'view-head' }, el('div', { class: 'main' }, el('h2', {}, decision.question),
        el('div', { class: 'facts' }, el('span', { class: 'pill waiting' }, (help ? 'Help wanted for ' : 'Blocked for ') + decision.blocked),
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
