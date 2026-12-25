// The settings page of what the server is run with, in a real browser. The company is read from Serve; the settings and
// the restarts are played here, as a server that takes its settings up while it runs gives them.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { CompanyContext } from '#headcount/company.ts';
import { registerCompany } from '#headcount/company-registration.ts';
import { DB } from '#headcount/db.ts';
import { Harness } from '#headcount/harness.ts';
import { openWebCompanies } from '#headcount/web-companies.ts';
import { startWeb } from '#headcount/web.ts';
import { seedFixtureLogin } from '../fixtures/auth-client.ts';
import { startFileServer } from '../fixtures/file-server.ts';
import { webDir } from '../../tools/server-checkout.ts';

const pass = (name: string) => console.log('PASS ' + name);
const files = await startFileServer(webDir), shots = process.env.SCAFFOLD_SHOTS;
const root = mkdtempSync(join(tmpdir(), 'headcount-server-settings-')), authDb = join(root, 'auth.db');
const h = new Harness(new DB(new CompanyContext(join(root, 'company'), 'fixture')));
h.definePosition({ slug: 'manager', title: 'Manager', can_manage: true });
const operator = h.hire({ handle: 'operator', name: 'Olive Operator', kind: 'human', position: 'manager' });
registerCompany(h.db, { name: 'Fixture Company', owner: operator.handle });
const allowedBefore = process.env.HARNESS_ALLOWED_ORIGINS;
process.env.HARNESS_ALLOWED_ORIGINS = files.origin;
let web: ReturnType<typeof startWeb> | undefined;
const browser = await chromium.launch({ executablePath: process.env.WEB_BOOT_CHROMIUM });
try {
  await new Promise<void>(onListening => { web = startWeb(h, { me: operator.handle, companies: openWebCompanies(h, operator.handle, undefined), authDb, port: 0, publicOrigin: '', onListening }); });
  const login = await seedFixtureLogin(authDb, [{ company_id: 'fixture', staff_id: operator.id }]);
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } }), problems: string[] = [];
  page.on('pageerror', error => problems.push(String(error)));

  // The server, as this page sees it. Each setting as it is kept: what the file says, and what holds.
  type Setting = { key: string; about: string; kind: string; takes: string; value: string | null; saved: string | null; default: string | null; from: string; editable: boolean; why_not?: string; choices?: string[]; least?: number; most?: number };
  const one = (key: string, about: string, kind: string, takes: string, more: Partial<Setting> = {}): Setting => ({ key, about, kind, takes, value: null, saved: null, default: null, from: 'default', editable: true, ...more });
  const kept = [
    one('serve_home', 'the folder holding companies.json', 'text', 'restart', { value: 'D:\\Companies\\a folder with a rather long name\\that goes on for a good while\\home', from: 'environment', editable: false, why_not: 'It is changed in the settings file only.' }),
    one('web_dir', 'the folder the web client is served from', 'text', 'restart', { editable: false, why_not: 'It is changed in the settings file only.' }),
    one('port', 'the port answered on', 'number', 'restart', { default: '4780', least: 0, most: 65535 }),
    one('max_agents', 'the most agent turns run at once', 'number', 'now', { value: '12', saved: '12', from: 'file', default: '100', least: 1, most: 1000 }),
    one('paused', 'true starts with all agents paused until someone resumes them', 'toggle', 'restart', { default: 'false' }),
    one('web_port', 'serve the web client on this port by itself', 'number', 'restart', { value: '4781', from: 'command line', editable: false, why_not: 'It was given on the command line.' }),
    one('remember_days', 'how many days a remembered sign-in lasts', 'number', 'now', { from: 'command line', default: '30', editable: false }),
    one('allowed_origins', 'other origins whose pages may call the API', 'text', 'now', { value: files.origin, from: 'environment' }),
    one('model', 'the Claude model sessions use when nothing names one', 'text', 'turn'),
    one('codex_network', 'off removes network access from Codex agents', 'choice', 'turn', { choices: ['on', 'off'], default: 'on' }),
    one('log_requests', 'true reports what each request cost', 'toggle', 'now', { default: 'false' }),
    one('later_thing', 'something this page has not heard of', 'text', 'now')];
  let fault: string | null = null, up = true, old = false, silent = false, garbled = false, admins = true, places: { taken: number; of: number } | null = null, stays = false;
  /** Whether a restart is needed for it, as the server tells: not where the file could not be read, or where it does not count. */
  const held = (one: Setting) => !fault && one.takes === 'restart' && !['command line', 'environment'].includes(one.from) && one.saved !== one.value;
  const asked: { path: string; body: any }[] = [], headers = { 'access-control-allow-origin': files.origin };
  const saves = () => asked.filter(one => one.body?.changes).map(one => one.body.changes);
  await page.route(/\/api\/serve\/(settings|restart)$/, async route => {
    const request = route.request(), path = new URL(request.url()).pathname.replace('/api/serve/', '');
    if (!up) return route.abort('connectionrefused');
    // The page a server hosts itself is refused a plain read.
    if (request.method() !== 'POST') return route.fulfill({ status: 403, headers, json: { error: 'Cross-origin request refused' } });
    const body = request.postDataJSON();
    asked.push({ path, body });
    if (!admins) return route.fulfill({ status: 403, headers, json: { error: 'Not an administrator' } });
    if (path === 'restart') {
      if (!body.dry_run && !stays) { up = false; for (const one of kept) if (held(one)) Object.assign(one, { value: one.saved, from: one.saved === null ? 'default' : 'file' }); }
      return route.fulfill({ headers, json: { interrupted: [{}, {}], queued: [] } });
    }
    if (old) return route.fulfill({ headers, json: { rows: [] } });
    if (garbled && body.changes) return route.fulfill({ headers, contentType: 'text/html', body: '<p>Welcome</p>' });
    for (const [key, value] of Object.entries((body.changes ?? {}) as Record<string, string | null>)) {
      const setting = kept.find(one => one.key === key)!;
      if (setting.kind === 'number' && value !== null && !(+value >= setting.least! && +value <= setting.most!)) return route.fulfill({ status: 400, headers, json: { error: `"${key}" must be a whole number from ${setting.least} to ${setting.most}, not "${value}". See max_agents.` } });
    }
    for (const [key, value] of Object.entries((body.changes ?? {}) as Record<string, string | null>)) {
      const setting = kept.find(one => one.key === key)!;
      Object.assign(setting, { saved: value, ...(setting.takes === 'restart' ? {} : { value, from: value === null ? 'default' : 'file' }) });
    }
    if (silent) return route.abort('connectionreset');
    return route.fulfill({ headers, json: { file: '/srv/headcount.conf', settings: kept.map(one => ({ ...one, restart_needed: held(one) })), rows: [], ...(fault ? { fault } : {}), restart_needed: kept.some(held) } });
  });
  // What the company says of itself, with how many agents work where that is played.
  await page.route(url => url.pathname.endsWith('/state'), async route => { const response = await route.fetch(); return route.fulfill({ response, json: { ...await response.json(), ...(places ? { places } : {}) } }); });
  const settings = page.locator('.settings'), row = (key: string) => settings.locator(`.setting[data-key="${key}"]`), entry = settings.locator('nav').getByRole('button', { name: 'How it runs', exact: true });
  const open = async () => { await page.getByRole('button', { name: 'Settings', exact: true }).click(); await settings.waitFor(); };
  const save = async () => { await settings.getByRole('button', { name: 'Save' }).click(); await settings.locator('.save-bar').waitFor({ state: 'hidden' }); };
  const shut = async () => { await page.keyboard.press('Escape'); await settings.waitFor({ state: 'detached' }); };
  const shot = async (name: string) => { if (shots) await page.screenshot({ path: `${shots}/${name}.png` }); };

  await page.goto(files.origin + '/app/');
  await page.getByLabel('Serve address').fill(web!.url);
  await page.getByRole('button', { name: 'Connect' }).click();
  await page.getByLabel('Name').fill(login.login);
  await page.getByLabel('Password').fill(login.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.locator('.company-mark').waitFor();

  // Each setting is called by what it is, and says what it does, where its value is from and when a change counts.
  await open();
  await entry.click();
  await row('max_agents').waitFor();
  assert.equal(await row('max_agents').locator('.label').innerText(), 'Agents working at once');
  assert.equal(await row('max_agents').locator('.help').innerText(), 'In all companies together. Those beyond it wait for a free place. A change counts at once.');
  assert.equal(await row('max_agents').locator('input').inputValue(), '12');
  assert.deepEqual([await row('port').locator('input').inputValue(), await row('port').locator('input').getAttribute('placeholder'), await row('port').locator('.source').innerText()], ['', '4780', 'Default']);
  assert.match(await row('model').locator('.help').innerText(), /from each agent's next turn/);
  assert.equal(await row('codex_network').locator('option:checked').innerText(), 'on (default)');
  assert.deepEqual([await row('serve_home').locator('input').count(), await row('web_port').locator('input').count()], [0, 0]);
  assert.match(await row('web_port').innerText(), /It was given on the command line\.[\s\S]*4781[\s\S]*From the command line/);
  assert.equal(await row('remember_days').locator('.control').innerText(), 'From the command line', 'the default is not what holds');
  assert.equal(await row('later_thing').locator('.label').innerText(), 'Later thing');
  assert.equal(await row('later_thing').locator('.help').innerText(), 'Something this page has not heard of. A change counts at once.');
  assert.equal(await settings.locator('nav').getByRole('button', { name: 'How it was started' }).isVisible(), false, 'that page would say the same again');
  await shot('g1-running');
  await settings.locator('.pane-body').evaluate(body => { body.scrollTop = body.scrollHeight; });
  await shot('g2-running-end');
  pass('the page says what each setting is, where it is from and when a change counts');

  // Only what was changed is sent, and what holds at once is said to hold.
  await row('max_agents').locator('input').fill('40');
  await row('log_requests').getByRole('switch').click();
  await row('codex_network').locator('select').selectOption('off');
  await save();
  assert.deepEqual(saves().at(-1), { max_agents: '40', log_requests: 'true', codex_network: 'off' });
  assert.equal(await row('restart').count(), 0);
  // An emptied one goes back to what the server does without it.
  await row('max_agents').locator('input').fill('');
  await row('codex_network').locator('select').selectOption('');
  await save();
  assert.deepEqual(saves().at(-1), { max_agents: null, codex_network: null });
  assert.equal(await row('max_agents').locator('.source').innerText(), 'Default');
  pass('a change is saved and holds without a restart; an emptied field brings the default back');

  // What the server refuses is said by the name the setting has here, and stays to be put right.
  await row('max_agents').locator('input').fill('0');
  await settings.getByRole('button', { name: 'Save' }).click();
  await settings.locator('.save-bar').getByText('Not saved: "Agents working at once" must be a whole number from 1 to 1000, not "0". See "Agents working at once".').waitFor();
  assert.equal(await row('max_agents').locator('input').inputValue(), '0');
  // An answer that is lost is not taken for a refusal.
  await row('max_agents').locator('input').fill('30');
  silent = true;
  await settings.getByRole('button', { name: 'Save' }).click();
  await settings.locator('.save-bar').getByText('No clear answer came, so this may have been saved. Saving again does no harm.').waitFor();
  assert.equal(await settings.locator('.save-bar').getByText('Not saved').count(), 0);
  silent = false;
  await save();
  assert.equal(await row('max_agents').locator('input').inputValue(), '30');
  // Neither is one that cannot be read, from whatever answered in the server's place. What was typed stays.
  garbled = true;
  await row('max_agents').locator('input').fill('31');
  await settings.getByRole('button', { name: 'Save' }).click();
  await settings.locator('.save-bar').getByText('No clear answer came, so this may have been saved. Saving again does no harm.').waitFor();
  assert.deepEqual([await row('max_agents').locator('input').inputValue(), kept.find(one => one.key === 'max_agents')!.saved], ['31', '30']);
  garbled = false;
  await save();
  assert.deepEqual(saves().at(-1), { max_agents: '31' });
  await row('max_agents').locator('input').fill('30');
  await save();
  // Nobody shuts out the page they are using.
  const before = saves().length;
  await row('allowed_origins').locator('input').fill('https://other.example');
  await settings.getByRole('button', { name: 'Save' }).click();
  await settings.locator('.save-bar').getByText(`this page is at ${files.origin}, and could not connect any more.`).waitFor();
  assert.equal(saves().length, before);
  await settings.getByRole('button', { name: 'Discard' }).click();
  pass('a refusal, a lost answer and a change that would shut this page out are told apart');

  // One that waits for a restart says so, and the restart is asked for there.
  await row('paused').getByRole('switch').click();
  await save();
  await row('restart').getByText('“Start with all agents paused” waits for a restart').waitFor();
  assert.equal(await row('paused').locator('.source').innerText(), 'Waits for a restart. In use now: Off');
  await shot('g3-waits');
  // Put back to the default that still holds, nothing of it stays in the file, and nothing waits.
  await row('paused').getByRole('switch').click();
  await save();
  assert.deepEqual([saves().at(-1), await row('restart').count(), await row('paused').locator('.source').innerText()], [{ paused: null }, 0, 'Default']);
  await row('paused').getByRole('switch').click();
  await save();
  await row('restart').getByRole('button', { name: 'Restart' }).click();
  await row('restart').getByText('Restart now? 2 agents are working, and will be stopped and started again.').waitFor();
  await row('restart').getByRole('button', { name: 'Restart' }).click();
  await row('doing').getByText('The server restarts').waitFor();
  assert.equal(await row('max_agents').count(), 0);
  await page.waitForTimeout(2500);   // it is away meanwhile, which is not a failure
  assert.equal(await row('doing').isVisible(), true);
  up = true;
  await row('max_agents').waitFor();
  assert.deepEqual([await row('restart').count(), await row('paused').locator('.source').innerText()], [0, 'From the settings file']);
  // One that is changed in the file only waits like any other once that is done.
  Object.assign(kept.find(one => one.key === 'web_dir')!, { saved: '/srv/pages', from: 'file' });
  await shut(); await open(); await entry.click();
  await row('restart').getByText('“Folder of the web client” waits for a restart').waitFor();
  assert.match(await row('web_dir').innerText(), /Not set\s+After a restart: \/srv\/pages/);
  await row('restart').getByRole('button', { name: 'Restart' }).click();
  await row('restart').getByRole('button', { name: 'Restart' }).click();
  await row('doing').waitFor();
  up = true;
  await row('web_dir').getByText('/srv/pages').waitFor();
  // Another port is another address, which is said before and after.
  await row('port').locator('input').fill('4790');
  await save();
  await row('restart').getByText('“Port” waits for a restart').waitFor();
  await row('restart').getByText('The server answers at another address then').waitFor();
  await row('restart').getByRole('button', { name: 'Restart' }).click();
  await row('restart').getByRole('button', { name: 'Restart' }).click();
  await row('doing').getByText('It answers at another address once it is back. Open it there.').waitFor();
  up = true;
  await row('port').waitFor();
  pass('what waits for a restart is said, and the server is restarted from there');

  // An error in the file is shown, with the settings as they are.
  fault = 'headcount.conf line 3: expected key = value';
  await shut(); await open(); await entry.click();
  await settings.getByRole('alert').getByText('headcount.conf line 3: expected key = value. Nothing can be changed here until that is put right in the file.').waitFor();
  assert.equal(await settings.locator('.setting').locator('input, select, [role=switch]').count(), 0);
  await row('max_agents').getByText('30').waitFor();
  await shot('g4-fault');
  fault = null;
  pass('an error in the settings file is said, and nothing can be changed until it is put right');

  // Where agents wait for a free place, whoever runs the server gets to the limit from there.
  await shut();
  places = { taken: 30, of: 30 };
  const full = page.locator('.navigator .full');
  await full.getByText('30 of 30 agents working').waitFor({ timeout: 20_000 });
  await shot('g5-full');
  // Only where it can be changed there.
  const limit = kept.find(one => one.key === 'max_agents')!;
  for (const [fixed, change] of [[true, () => { limit.editable = false; }], [true, () => { limit.editable = true; fault = 'headcount.conf line 3: expected key = value'; }], [false, () => { fault = null; }]] as const) {
    change();
    const told = page.waitForResponse(response => response.url().endsWith('/api/serve/settings'));
    await page.reload();
    await full.waitFor({ timeout: 20_000 });
    await told;
    if (fixed) { await page.waitForTimeout(300); assert.equal(await full.getByRole('button').count(), 0); }
  }
  await full.getByRole('button', { name: 'Change the limit' }).click();
  await settings.locator('.setting.found[data-key="max_agents"]').waitFor();
  pass('the limit is opened from where it is said to be reached');

  // A server that knows nothing of this, or not of this person, does not have the page.
  for (const without of [() => { old = true; }, () => { old = false; admins = false; }]) {
    without();
    await page.reload();
    await full.waitFor({ timeout: 20_000 });
    await open();
    await settings.locator('nav').getByRole('button', { name: 'How it was started' }).waitFor();
    assert.equal(await entry.isVisible(), false);
    assert.equal(await full.getByRole('button').count(), 0);
    await shut();
  }
  pass('a server without these settings is shown as before');

  assert.deepEqual(problems, []);
} finally {
  await browser.close();
  if (allowedBefore === undefined) delete process.env.HARNESS_ALLOWED_ORIGINS; else process.env.HARNESS_ALLOWED_ORIGINS = allowedBefore;
  await web?.close();
  files.close();
  h.db.raw.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 3 });
}
