// A chat with someone of another company while the two companies are not paired, one the other company refused, and
// one that no pairing opens again: in a real browser on a company read from Serve. The server these tests run on tells nothing of either, so what one that
// pairs companies would tell of the chat is played here, on a chat of this company.
import assert from 'node:assert/strict';
import { callTool } from '#headcount/tools.ts';
import { pass, signedIn } from '../fixtures/signed-in.ts';

await signedIn((h, me) => {
  h.hire({ handle: 'pat', name: 'Pat', kind: 'human', position: 'manager' });
  callTool({ h, staffId: me.id }, 'conv_open', { members: ['pat'], title: 'Across', message: 'A first word across' });
}, async ({ page, shot }) => {
  page.setDefaultTimeout(8000);
  // Two of its messages wait, and the server still takes more: that is said under them.
  const chat: Record<string, unknown> = { delivery: 'held', sending: 'open', waiting: 2 };
  await page.route(url => /\/conversation\/(C-)?\d+$/.test(url.pathname), async route => {
    const response = await route.fetch(), given = await response.json();
    return route.fulfill({ response, json: { ...given, cross_company: true, ...chat } });
  });
  await page.getByRole('button', { name: 'Chats', exact: true }).click();
  await page.locator('.navigator .row', { hasText: 'Across' }).first().click();
  const view = page.locator('.view:visible'), field = view.locator('.composer textarea'), note = view.locator('.composer .foot > span').first();
  await view.locator('.delivery.held').waitFor({ timeout: 15_000 });
  assert.equal(await view.locator('.delivery').innerText(), 'Your last 2 messages wait here: the two companies are not paired at present. They are sent by themselves once a manager of each has agreed.');
  await field.fill('Half a thought');
  assert.equal(await field.isDisabled(), false, 'while the server takes more, more can be written');
  // The companies are apart: nothing more is taken, and what was typed stays.
  Object.assign(chat, { sending: 'apart', waiting: 1 });
  await view.locator('.delivery', { hasText: 'Your last message waits here' }).waitFor({ timeout: 15_000 });
  assert.deepEqual([await field.isDisabled(), await view.getByRole('button', { name: 'Send', exact: true }).isDisabled(), await field.inputValue(), await note.innerText()],
    [true, true, 'Half a thought', 'Nothing more can be sent until a manager of each company has agreed to pair them.']);
  await shot('pair-chat-held');
  // Paired again and delivered: it is as any chat.
  Object.assign(chat, { delivery: 'delivered', sending: 'open', waiting: 0 });
  await view.locator('.delivery').waitFor({ state: 'detached', timeout: 15_000 });
  assert.deepEqual([await field.isDisabled(), await field.inputValue(), await note.innerText()], [false, 'Half a thought', 'Enter sends, Shift+Enter breaks the line']);
  // The other company would not take it: said with its reason, and the chat takes no more.
  Object.assign(chat, { delivery: 'refused', sending: 'closed', refused: 'Cross-company recipient unavailable.', waiting: 1 });
  await view.locator('.delivery.refused').waitFor({ timeout: 15_000 });
  assert.equal(await view.locator('.delivery').innerText(), 'Not delivered. Their company did not accept this chat: Cross-company recipient unavailable.');
  assert.deepEqual([await field.isDisabled(), await note.innerText()], [true, 'This chat takes no more messages.']);
  pass('a chat whose companies are apart says what waits and takes no more; one that was refused says why');

  // A chat from before pairs whose company cannot be told any more is over for good. Nothing says that what waits in it
  // will be sent, or that it opens again once managers agree. The reason stands under the messages, or else at the field.
  const promises = async () => /agreed|by itself|by themselves/.test(await view.innerText());
  Object.assign(chat, { delivery: 'held', sending: 'apart', certain: false, refused: null, waiting: 1 });
  await view.locator('.delivery.held').waitFor({ timeout: 15_000 });
  assert.deepEqual([await view.locator('.delivery').innerText(), await field.isDisabled(), await note.innerText(), await promises()],
    ['Your last message waits here, and pairing the companies will not send it. It can no longer be told for certain which company this chat was with.', true, 'This chat takes no more messages.', false]);
  // The server closes such a chat and says why in words of its own, which are used.
  const why = 'Nobody can say for certain any more which company this chat was with: it was begun before companies were paired. Nothing more is sent in it. Start a new chat with the company you mean.';
  Object.assign(chat, { sending: 'closed', refused: why, waiting: 2 });
  await view.locator('.delivery.held', { hasText: 'Nobody can say' }).waitFor({ timeout: 15_000 });
  assert.deepEqual([await view.locator('.delivery').innerText(), await field.isDisabled(), await note.innerText(), await promises()],
    ['Your last 2 messages wait here, and pairing the companies will not send them. ' + why, true, 'This chat takes no more messages.', false]);
  await shot('pair-chat-over');
  Object.assign(chat, { delivery: 'delivered', waiting: 0 });
  await view.locator('.delivery').waitFor({ state: 'detached', timeout: 15_000 });
  assert.deepEqual([await field.isDisabled(), await note.innerText(), await promises()], [true, 'This chat takes no more messages. ' + why, false]);
  await shot('pair-chat-over-empty');
  pass('a chat that no pairing opens again promises nothing: not that what waits is sent, nor that it takes more later');
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});
