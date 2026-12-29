import assert from 'node:assert/strict';
import { toldOf } from '../../src/web/app/views/notices.js';

const STANDING = '\n\nThese are automated notices from the harness, not a person speaking in this session. Take these notices into account.';

// A list of notices is read one by one: a post in a chat, a mention with what came before it, and the rest.
const told = toldOf(`[Harness notices: 3 new]
1. @manu in C-1000:9977 "@manu ↔ @steve": the picker should anchor to the top.

second paragraph [image A-99: image.png]
2. T-443 "Ticket view" has had no ticket activity for 24 hours. Check with its assignee.
3. @riley mentioned you in C-748:10063 "@manu ↔ @riley", a conversation you are not in.
The 2 messages before it:
  @manu: why is end_session a thing?
  @riley: it is for temporary workers.
→ @riley: \`session_end\` is the right tool. @steve ended theirs.
You may answer once with conv_post in C-748; you do not join it.${STANDING}`)!;
assert.deepEqual(told.items, [
  { kind: 'heard', from: '@manu', chat: 'C-1000', post: '9977', title: '', text: 'the picker should anchor to the top.\n\nsecond paragraph [image A-99: image.png]' },
  { kind: 'notice', about: 'tickets', text: 'T-443 "Ticket view" has had no ticket activity for 24 hours. Check with its assignee.', more: '' },
  { kind: 'heard', from: '@riley', chat: 'C-748', post: '10063', title: '@manu ↔ @riley', text: '`session_end` is the right tool. @steve ended theirs.', mention: true,
    before: ['@manu: why is end_session a thing?', '@riley: it is for temporary workers.'] }]);
assert.equal(told.raw.startsWith('[Harness notices: 3 new]'), true);
console.log('PASS notices are read one by one, a post apart from a mention and the rest');

// A chat among several keeps its title; a numbered list inside a post does not start a new notice wrongly.
assert.deepEqual(toldOf(`[Harness notices arriving while you work: 1 new]\n1. @morgan in C-1016:10068 "Land the effort fields": @steve Checking T-442.${STANDING}`)!.items,
  [{ kind: 'heard', from: '@morgan', chat: 'C-1016', post: '10068', title: 'Land the effort fields', text: '@steve Checking T-442.' }]);
console.log('PASS a chat among several keeps its title');

// Words a person typed into the session, alone or after a list; anything else is left as written.
assert.deepEqual(toldOf('[@manu, typing in this session]\nThe Told block is the next crime.')!.items, [{ kind: 'typed', from: '@manu', text: 'The Told block is the next crime.' }]);
assert.deepEqual(toldOf(`[Harness notices: 1 new]\n1. Signed off: T-472 "Restore"${STANDING}\n[@manu, typing in this session]\nand this`)!.items.map(item => item.kind + ':' + item.text), ['notice:Signed off: T-472 "Restore"', 'typed:and this']);
assert.deepEqual(toldOf(`[Harness notices: 1 new]\n1. one${STANDING}\n[Harness notices arriving while you work: 1 new]\n1. two${STANDING}`)!.items.map(item => item.text), ['one', 'two']);
assert.equal(toldOf('T-431 is yours. Read it, then say what you will do first.'), null);
assert.equal(toldOf(''), null);

// The company's own notes in brackets are taken out and read: which group chats hold unread posts, and the rest.
const noted = toldOf(`[Harness notices: 1 new]\n1. Ticket T-474 "Make tools readable" filed by @riley, assigned to @steve (under T-428)\nReview criteria (2)\n  - minimal-pr${STANDING}\n\n[Unread in group chats, not addressed to you: C-1 "@manu ↔ @morgan" (3), C-9 "Decision [D-4], \"quoted\" (1)" (12). Read them only if they bear on your work: conv_read with a limit of the unread count.]\n\n[Project, worker and session write folders for this turn: D:\\a. Home and other grants are separate.]`)!;
assert.deepEqual(noted.items, [
  { kind: 'notice', about: 'tickets', text: 'Ticket T-474 "Make tools readable" filed by @riley, assigned to @steve (under T-428)', more: 'Review criteria (2)\n  - minimal-pr' },
  { kind: 'unread', chats: [{ chat: 'C-1', title: '@manu ↔ @morgan', unread: 3 }, { chat: 'C-9', title: 'Decision [D-4], "quoted" (1)', unread: 12 }] },
  { kind: 'notice', about: 'attention', text: 'Project, worker and session write folders for this turn: D:\\a. Home and other grants are separate.', more: '' }]);
assert.deepEqual(toldOf('Carry on with the form.\n\n[Unread in group chats, not addressed to you: C-2 "Planning" (1). Read them only if they bear on your work: conv_read with a limit of the unread count.]')!.items,
  [{ kind: 'typed', from: null, text: 'Carry on with the form.' }, { kind: 'unread', chats: [{ chat: 'C-2', title: 'Planning', unread: 1 }] }]);
assert.equal(toldOf('A list [of things] in brackets is not a note of the company.'), null);
console.log('PASS the notes the company adds in brackets are read apart');
console.log('PASS typed words are heard; other text is left as written');
// A handover is read as the act it is, without the company's standing words on how to write a brief.
const ASK = 'Write a brief for your successor and give it with handover_give, then stop. Your successor is you, starting fresh.';
assert.deepEqual(toldOf(`[Handover requested by @manu] Hand your work over to a fresh session of yourself on opus on work. Note: Context is full.\n${ASK}`)!.items,
  [{ kind: 'handover', what: 'asked', by: '@manu', to: 'opus on work', other: false, text: 'Context is full.' }]);
assert.deepEqual(toldOf(`[Handover requested by @manu] Hand all your work over to @ada (Ada). ${ASK.replace('your successor', 'the agent taking over your work')}`)!.items[0], { kind: 'handover', what: 'asked', by: '@manu', to: '@ada', other: true, text: '' });
assert.deepEqual(toldOf('[Handover cancelled by @manu] Do not call handover_give. Carry on with your work in this session.')!.items, [{ kind: 'handover', what: 'cancelled', by: '@manu', text: '' }]);
assert.deepEqual(toldOf('[Handover] You are taking over from your own previous session (S-12), which handed over to you with the brief below. Its full record can be read with record_read (session S-12) when you need detail the brief leaves out; page it rather than reading it all. Carry on from where it stands.\n\nThe form is half built.\n\n[Waiting for you when the handover happened]\nAnd the label?')!.items,
  [{ kind: 'handover', what: 'taken', from: 'S-12', text: 'The form is half built.', waiting: 'And the label?' }]);
assert.deepEqual(toldOf(`[Harness notices: 1 new]\n1. [Handover to you from @ada, requested by @manu] @ada is handing their work over to you. The brief.${STANDING}`)!.items.map(item => [item.kind, item.what, item.from, item.by]), [['handover', 'given', '@ada', '@manu']]);
console.log('PASS a handover is read as an act: asked, called off, taken up, given');
// A post from someone of another company is a post heard, from their whole name.
assert.deepEqual(toldOf(`[Harness notices: 1 new]\n1. @design:alex in C-9:31 "@design:alex ↔ @hq:riley": See T-4 and @boss.${STANDING}`)!.items.map(item => [item.kind, item.from, item.chat, item.text]), [['heard', '@design:alex', 'C-9', 'See T-4 and @boss.']]);
console.log('PASS a post from another company is heard from its whole name');
// A notice sent as urgent is read as what it is, and marked.
assert.deepEqual(toldOf(`[Harness notices: 2 new]\n1. (URGENT) @morgan in C-5:77 "Forms": Stop.\n2. (URGENT) T-7 "Form" reopened${STANDING}`)!.items.map(item => [item.kind, item.urgent, item.text]), [['heard', true, 'Stop.'], ['notice', true, 'T-7 "Form" reopened']]);
console.log('PASS a notice sent as urgent is marked');
// The mark as it is worded since: the same is read of it.
assert.deepEqual(toldOf(`[Harness notices: 2 new]\n1. (sent at once) @morgan in C-5:77 "Forms": Stop.\n2. (sent at once) T-7 "Form" reopened${STANDING}`)!.items.map(item => [item.kind, item.urgent, item.text]), [['heard', true, 'Stop.'], ['notice', true, 'T-7 "Form" reopened']]);
console.log('PASS a notice marked as sent at once is read as one sent as urgent');
