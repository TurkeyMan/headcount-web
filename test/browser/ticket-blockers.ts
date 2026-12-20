import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { DB } from '#headcount/db.ts';
import { Harness } from '#headcount/harness.ts';
import { startWeb } from '../fixtures/web-authenticated.ts';

const h = new Harness(new DB(':memory:'));
h.definePosition({ slug: 'manager', title: 'Manager', can_manage: true });
const by = h.hire({ handle: 'operator', kind: 'human', position: 'manager' }).id;
const prerequisite = h.createTicket({ by, title: 'Finish prerequisites' });
const ticket = h.createTicket({ by, title: 'Resume work', depends_on: [prerequisite] });
h.updateTicket(ticket, by, { status: 'in_progress', now: 'Ready to continue when the prerequisite finishes' });

const web = await new Promise<ReturnType<typeof startWeb>>(resolve => {
  const server = startWeb(h, { me: 'operator', port: 0, onListening: () => resolve(server) });
});
const browser = await chromium.launch({ executablePath: process.env.WEB_BOOT_CHROMIUM });
try {
  const page = await browser.newPage();
  await page.route('**/*', route => new URL(route.request().url()).origin === web.url ? route.continue() : route.abort());
  let legacy = false;
  let dependencyOpen = true;
  const dependency = { kind: 'dependency', ref: `T-${prerequisite}`, title: 'Finish prerequisites', status: 'open' };
  await page.route(url => url.pathname.endsWith(`/ticket/T-${ticket}`), async route => {
    // The web suite also runs against a pinned older Serve. Exercise the new contract and its legacy fallback on either version.
    const response = await route.fetch(), body = await response.json();
    if (legacy) {
      delete body.blocked;
      delete body.blockers;
    } else if (!Object.hasOwn(body, 'blocked')) {
      body.blockers = [...(body.status === 'blocked' ? [{ kind: 'explicit', reason: body.now }] : []), ...(dependencyOpen ? [dependency] : [])];
      body.blocked = body.blockers.length > 0;
    }
    await route.fulfill({ response, json: body });
  });
  await page.goto(`${web.url}/#/tickets/T-${ticket}`);
  const detail = page.locator('.tk');
  const blockers = detail.getByRole('region', { name: 'Ticket blockers' });
  const prerequisiteLink = blockers.getByRole('link', { name: new RegExp(dependency.title) });
  await prerequisiteLink.waitFor();
  assert.equal(await prerequisiteLink.getAttribute('href'), `#/tickets/T-${prerequisite}`);
  assert.equal(await detail.locator('.st.in_progress').count(), 1, 'blocked work retains its lifecycle status');

  h.updateTicket(ticket, by, { status: 'blocked', now: 'Waiting for a test credential' });
  await page.reload();
  const explicit = blockers.getByText(/Explicit blocker.*test credential/);
  await explicit.waitFor();
  assert.equal(await blockers.getByRole('listitem').count(), 2);
  dependencyOpen = false;
  h.updateTicket(prerequisite, by, { status: 'done' });
  await prerequisiteLink.waitFor({ state: 'detached' });
  assert.equal(await explicit.count(), 1, 'clearing the prerequisite preserves the explicit blocker');

  h.updateTicket(ticket, by, { status: 'in_progress', now: 'Continuing work' });
  await blockers.waitFor({ state: 'detached' });
  await detail.getByText('Continuing work').waitFor();

  legacy = true;
  h.updateTicket(ticket, by, { status: 'blocked', now: 'Legacy blocker reason' });
  await page.reload();
  await blockers.getByText(/Explicit blocker.*Legacy blocker reason/).waitFor();
  h.updateTicket(ticket, by, { status: 'in_progress', now: 'Legacy Serve works' });
  await blockers.waitFor({ state: 'detached' });
  await detail.getByText('Legacy Serve works').waitFor();
  console.log('PASS ticket blockers keep lifecycle status, refresh independently, and support older Serve responses');
} finally {
  await browser.close();
  await web.close();
  h.db.raw.close();
}
