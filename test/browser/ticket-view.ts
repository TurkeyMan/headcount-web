// The ticket view of the new interface on its sample company, in a real browser:
// what it sums up, what it folds, and how it sits in a wide pane and a narrow one.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { startFileServer } from '../fixtures/file-server.ts';
import { webDir } from '../../tools/server-checkout.ts';

const pass = (name: string) => console.log('PASS ' + name);
const files = await startFileServer(webDir);
const browser = await chromium.launch({ executablePath: process.env.WEB_BOOT_CHROMIUM });
const shots = process.env.SCAFFOLD_SHOTS;   // a folder to save pictures in, when looking at the result by eye
try {
  const page = await browser.newPage({ viewport: { width: 1500, height: 900 } });
  const problems: string[] = [];
  page.on('pageerror', error => problems.push(String(error)));
  page.on('console', message => { if (message.type() === 'error') problems.push(message.text()); });
  const shot = async (name: string) => { if (shots) { await page.waitForTimeout(250); await page.screenshot({ path: `${shots}/${name}.png` }); } };
  const openTicket = async (title: string) => { await page.locator('.navigator .row', { hasText: title }).first().click(); await page.locator('.ticket h2', { hasText: title }).waitFor(); };
  const ticket = page.locator('.ticket');
  const tiles = async () => (await ticket.locator('.tile').allInnerTexts()).map(text => text.replace(/\s+/g, ' ').trim());
  const section = (key: string) => ticket.locator(`.fold[data-section="${key}"]`);
  const toTop = () => page.evaluate(() => document.querySelector('.ticket .view-body')!.scrollTo(0, 0));
  const top = async (selector: string) => (await ticket.locator(selector).boundingBox())!;

  await page.goto(files.origin + '/app/sample.html');
  await page.getByRole('button', { name: 'Tickets', exact: true }).click();

  // A loaded ticket: where it is and what holds it up come first, then tiles that sum up the rest.
  await openTicket('Sign in from a separately hosted client');
  assert.match(await ticket.locator('.now-line').innerText(), /Round 2 with the reviewer/);
  assert.match(await ticket.locator('.held-line').innerText(), /Ada asked for a test account/);
  assert.deepEqual(await tiles(), ['SCOPE 5/6', 'RISKS 1/2', 'CHECKS 2/4', 'REVIEW Round 2 Changes requested', 'PULL REQUEST #186 in review', 'HELD BY T-425 not done yet']);
  pass('a ticket says where it is, what holds it up, and sums up the rest in tiles');

  // Sections that still have something to do are open, with the settled items behind a line; the rest are closed and say what they hold.
  assert.equal(await section('items').getByText('Desktop app keeps the credential out of the page').isVisible(), true);
  assert.equal(await section('items').getByText('Token sign-in route with exact allowed origins').isVisible(), false);
  await section('items').getByText('5 settled').click();
  assert.equal(await section('items').getByText('Token sign-in route with exact allowed origins').isVisible(), true);
  assert.equal(await section('items').getByText('Dropped: a link carries a token in a URL').isVisible(), true);
  assert.equal(await section('brief').getAttribute('open'), null);
  assert.match(await section('brief').locator('.digest').innerText(), /The client can only sign in when Serve itself serves it/);
  assert.match(await section('review').locator('summary').first().innerText(), /Review/);
  assert.equal(await section('review').getByText('Supply CI evidence for the revised head.').isVisible(), true);
  assert.match(await section('log').locator('.digest').innerText(), /40 min ago: Asked for help/);
  pass('open work is in sight, settled work and the long text are one step away');

  // A tile opens the section it sums up.
  await section('review').locator('summary').first().click();
  assert.equal(await section('review').getByText('Supply CI evidence for the revised head.').isVisible(), false);
  await ticket.getByRole('button', { name: /Review/ }).click();
  assert.equal(await section('review').getByText('Supply CI evidence for the revised head.').isVisible(), true);
  pass('a tile opens its section');
  await toTop();
  await shot('t1-ticket-wide');

  // In a wide pane what the ticket is tied to stands beside the rest; in a narrow one it follows below.
  assert.ok((await top('.ticket-side')).x > (await top('.ticket-main')).x + 300);
  await page.setViewportSize({ width: 900, height: 900 });
  assert.ok((await top('.ticket-side')).y > (await top('.ticket-main')).y + 100);
  assert.equal(await page.evaluate(() => { const body = document.querySelector('.ticket .view-body')!; return body.scrollWidth <= body.clientWidth; }), true, 'nothing is wider than a narrow pane');
  await toTop();
  await shot('t2-ticket-narrow');
  await page.setViewportSize({ width: 1500, height: 900 });
  pass('the side column folds under in a narrow pane');

  // References behave as links do everywhere, and what holds the ticket up goes to it.
  await ticket.locator('.held-line').click();
  await page.locator('.tab.active', { hasText: 'Ada' }).waitFor();
  await page.keyboard.press('Alt+ArrowLeft');
  await ticket.locator('.ticket-side').getByText('T-425', { exact: true }).click();
  await page.locator('.ticket h2', { hasText: 'Event stream for live state' }).waitFor();
  assert.match(await ticket.locator('.held-line').innerText(), /needs a decision/);
  pass('what holds a ticket up, and what it is tied to, open as links');
  await shot('t3-ticket-blocked');

  // An epic sums up its sub-tickets; a ticket with almost nothing in it stays almost empty.
  await openTicket('Redesign the web client');
  assert.ok((await tiles()).some(text => /^SUB-TICKETS \d\/6$/.test(text)));
  await shot('t4-ticket-epic');
  await openTicket('Cost view by project');
  assert.deepEqual(await tiles(), ['HELD BY T-431 not done yet']);
  assert.equal(await section('brief').getAttribute('open'), '');
  assert.equal(await section('items').count(), 0);
  await shot('t5-ticket-empty');
  pass('an epic sums up its sub-tickets; an empty ticket stays small');

  assert.deepEqual(problems, []);
} finally {
  await browser.close();
  files.close();
}
