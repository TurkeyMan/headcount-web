// The new interface under a finger, in a browser that has a touch screen and no pointer to hover with, on the made-up company.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { startFileServer } from '../fixtures/file-server.ts';
import { webDir } from '../../tools/server-checkout.ts';

const pass = (name: string) => console.log('PASS ' + name);
const files = await startFileServer(webDir), browser = await chromium.launch({ executablePath: process.env.WEB_BOOT_CHROMIUM });
try {
  const page = await (await browser.newContext({ viewport: { width: 1180, height: 600 }, hasTouch: true, isMobile: true })).newPage(), problems: string[] = [];
  page.on('pageerror', error => problems.push(String(error)));
  await page.goto(files.origin + '/app/sample.html');
  const finger = await page.context().newCDPSession(page);
  const drag = async (from: { x: number; y: number }, by: { x: number; y: number }) => {
    await finger.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] });
    for (let i = 1; i <= 10; i++) { await finger.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: from.x + by.x * i / 10, y: from.y + by.y * i / 10 }] }); await page.waitForTimeout(20); }
    await finger.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  const middle = async (what: string) => { const box = (await page.locator(what).first().boundingBox())!; return { x: box.x + box.width / 2, y: box.y + box.height / 2 }; };
  const people = page.locator('.navigator .row.person');

  await page.getByRole('button', { name: 'Team', exact: true }).tap();
  await people.first().getByRole('button', { name: /^More for/ }).tap();
  await page.getByRole('menuitem', { name: /beside/i }).first().waitFor();
  await page.keyboard.press('Escape');
  pass('the menu of a row can be reached without pointing at it');

  await page.evaluate(() => { new MutationObserver(all => { for (const one of all) for (const node of one.addedNodes) if ((node as Element).matches?.('.drag-chip')) (window as any).picked = true; }).observe(document.body, { childList: true }); });
  const list = page.locator('.navigator .scroll').first();
  await drag({ x: 200, y: 300 }, { x: 0, y: -150 });
  assert.ok(await list.evaluate(one => one.scrollTop) > 0, 'the list did not scroll');
    assert.equal(await page.evaluate(() => (window as any).picked), undefined, 'scrolling picked a row up');
  pass('a finger scrolls a list and picks nothing up');

  await people.first().getByRole('button', { name: /^More for/ }).tap(); await page.getByRole('menuitem', { name: /^Open/ }).first().tap();
  await page.getByRole('button', { name: 'Chats', exact: true }).tap();
  await page.locator('.navigator .row[data-address]').first().getByRole('button', { name: /^More for/ }).tap(); await page.getByRole('menuitem', { name: /beside/i }).first().tap();
  await page.locator('.splitter.vertical').first().waitFor();
  const width = () => page.locator('.column').first().evaluate(one => one.getBoundingClientRect().width), before = await width();
  await drag(await middle('.splitter.vertical'), { x: 60, y: 0 });
  assert.ok(Math.abs(await width() - before - 60) < 8, `the gap moved ${await width() - before} px, not 60`);
  // Another finger, put on the same gap, moved and lifted, changes nothing for the first.
  const first = await middle('.splitter.vertical'), other = { x: first.x, y: first.y + 120 }, wide = await width();
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', ...points: { x: number; y: number; id: number }[]) => finger.send('Input.dispatchTouchEvent', { type, touchPoints: points });
  const near = async (by: number, when: string) => { await page.waitForTimeout(50); assert.ok(Math.abs(await width() - wide - by) < 8, `${when} the gap stands at ${await width() - wide} px, not ${by}`); };
  await touch('touchStart', { ...first, id: 1 });
  await touch('touchMove', { x: first.x - 20, y: first.y, id: 1 });
  await touch('touchStart', { x: first.x - 20, y: first.y, id: 1 }, { ...other, x: other.x - 20, id: 2 });
  await touch('touchMove', { x: first.x - 20, y: first.y, id: 1 }, { ...other, x: other.x + 60, id: 2 });
  await near(-20, 'with a second finger moved');
  await touch('touchEnd', { ...other, x: other.x + 60, id: 2 });
  await touch('touchMove', { x: first.x - 40, y: first.y, id: 1 });
  await near(-40, 'with the second finger lifted');
  await touch('touchEnd', { x: first.x - 40, y: first.y, id: 1 });
  assert.equal(await page.locator('.splitter.dragging').count(), 0);
  pass('a finger moves the gap between two panes, whatever another does');
  assert.deepEqual(problems, []);
} finally { await browser.close(); files.close(); }
