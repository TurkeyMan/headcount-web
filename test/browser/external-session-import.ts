import { disposableHome } from '../fixtures/disposable-home.ts';
import assert from 'node:assert/strict';
import { mkdirSync, realpathSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { seedModelCatalog } from '../fixtures/model-catalog.ts';
import { seedFixtureLogin } from '../fixtures/auth-client.ts';

const root = disposableHome('harness-import-browser-');
process.env.HARNESS_HOME = join(root, 'company');
process.env.CODEX_HOME = join(root, 'codex-profile');
process.env.HARNESS_CODEX_BIN = fileURLToPath(new URL('../fixtures/local-codex-fork.cjs', import.meta.url));
mkdirSync(process.env.CODEX_HOME);
for (const key of ['HARNESS_COMPANY', 'HARNESS_SESSION', 'HARNESS_TOKEN']) delete process.env[key];
const { Harness } = await import('#headcount/harness.ts');
const { startWeb } = await import('../fixtures/start-serve.ts');
const { SessionImports } = await import('#headcount/external-session-import.ts');
const { DB } = await import('#headcount/db.ts');
const { CompanyContext } = await import('#headcount/company.ts');
const { registerCompany } = await import('#headcount/company-registration.ts');
const { openWebCompanies } = await import('#headcount/web-companies.ts');
const { ServeAuth } = await import('#headcount/serve-auth.ts');
const { Host } = await import('#headcount/host.ts');
const h = new Harness(new DB(new CompanyContext(process.env.HARNESS_HOME, 'primary')));
const secondary = new Harness(new DB(new CompanyContext(join(root, 'secondary'), 'secondary')));
const worktree = join(root, 'checkout');
mkdirSync(worktree);
const cwd = realpathSync.native(worktree);

try {
  const owner = h.hire({ handle: 'owner', kind: 'human' });
  h.definePosition({ slug: 'pool', title: 'Import pool', kind: 'worker' });
  h.defineAccount({ name:'codex', provider:'codex' });
  seedModelCatalog(h, 'codex', 'gpt-fixture');
  const manager = secondary.hire({ handle: 'owner', kind: 'human' });
  secondary.definePosition({ slug: 'pool', title: 'Second pool', kind: 'worker' });
  secondary.defineAccount({ name:'codex', provider:'codex' });
  seedModelCatalog(secondary, 'codex', 'gpt-fixture');
  secondary.defineAccount({ name:'claude', provider:'claude' });
  seedModelCatalog(secondary, 'claude', 'claude-fixture');
  for (const company of [h, secondary]) registerCompany(company.db, { name: company.context.id, owner: 'owner' });
  const companies = openWebCompanies(h, 'owner', { version: 2, revision: 'fixture', companies:
    [h, secondary].map(({context}) => ({ id: context.id, home: context.home, operator: 'owner' })) });
  secondary.setPeerCompanyHomes(companies.get('secondary')!.h.peerHomes);
  let offerLead = false;
  const imports = new SessionImports(companies.list.map(c => c.h), async (selected, account) => {
    assert.ok(selected === h || selected === secondary);
    assert.equal(account.name,'codex');
    return [
      ...(selected === h ? [{ id:'existing-recent', title:'Existing external session', cwd, updated:Date.now() + 1000 }] : []),
      { id:'external-two', title:'Second external session', cwd, model:'gpt-fixture' },
      { id:'external-one', title:'Existing external session', cwd, model:'gpt-fixture', updated:Date.now() },
      { id:'internal-one', title:'Headcount session', cwd:join(h.context.homesDir,'S-10-worker') },
      { id:'protected-one', title:'Protected original folder', cwd:h.context.home },
      ...(offerLead ? [{ id:'lead-one', title:'Lead session', cwd:h.context.home }] : []),
      ...(selected === h ? [
        ...Array.from({length:156}, (_, i) => ({ id:`recent-${i}`,
          title: i < 120 ? (i % 2 ? 'Energy Pi Watch' : 'energy  pi watch') : 'Side Chat', cwd })),
        { id:'last-by-date', title:'Older external session', cwd },
      ] : []),
    ];
  }, cwd);
  const authDb = join(root, 'auth.db');
  const credentials = await seedFixtureLogin(authDb, [{ company_id: h.context.id, staff_id: owner.id }]);
  let web!: ReturnType<typeof startWeb>;
  await new Promise<void>(onListening => { web=startWeb(h,{ me:'owner', port:0, companies, scheduled: id => id === 'secondary' ? secondary : undefined,
    sessionImports:imports, authDb, publicOrigin:'', onListening }); });
  const browser=await chromium.launch({executablePath:process.env.WEB_BOOT_CHROMIUM});
  try {
    const page=await browser.newPage();
    const errors:string[]=[];
    page.on('pageerror',error=>errors.push(error.message));
    await page.route('**/*',route=>new URL(route.request().url()).origin===web.url?route.continue():route.abort());
    assert.equal((await page.request.get(web.url + '/api/session-import/accounts')).status(), 401);
    await page.goto(web.url+'/#/team');
    await page.getByLabel('Username or email').fill(credentials.login);
    await page.getByLabel('Password', { exact: true }).fill(credentials.password);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.getByRole('button',{name:'Add an agent to the Import pool pool'}).click();
    const dialog=page.getByRole('dialog');
    await dialog.getByRole('button',{name:'Import session'}).click();
    await dialog.getByRole('combobox',{name:'Import account'}).selectOption('codex');
    const sessions=dialog.getByRole('combobox',{name:'External session'});
    const search=dialog.getByRole('searchbox',{name:'Search sessions'});
    await sessions.getByRole('option',{name:'Side Chat'}).waitFor({ state:'attached' });
    assert.equal(await sessions.getByRole('option',{name:'Older external session'}).count(),1);
    assert.equal(await sessions.getByRole('option',{name:/energy\s+pi watch/i}).count(),1);
    assert.equal(await sessions.getByRole('option',{name:'Side Chat'}).count(),1);
    assert.equal(await sessions.locator('option[value="external-one"]').count(),0);
    await search.fill('Side Chat');
    await sessions.locator('option[value="recent-155"]').waitFor({ state:'attached' });
    assert.ok(await sessions.getByRole('option',{name:'Side Chat'}).count() > 1);
    await search.fill('recent-155');
    await sessions.selectOption('recent-155');
    await dialog.getByText(cwd,{exact:true}).waitFor();
    await search.fill('SECOND EXTERNAL');
    await sessions.getByRole('option',{name:'Second external session'}).waitFor({ state:'attached' });
    assert.equal(await sessions.getByRole('option',{name:'Existing external session'}).count(),0);
    await search.fill('checkout');
    await sessions.locator('option[value="external-one"]').waitFor({ state:'attached' });
    assert.equal(await sessions.getByRole('option',{name:'Protected original folder'}).count(),0);
    await search.fill('last-by-date');
    await sessions.getByRole('option',{name:'Older external session'}).waitFor({ state:'attached' });
    await search.clear();
    await sessions.selectOption('protected-one');
    await dialog.getByText(/worker will start in its Headcount home/).waitFor();
    assert.equal(await sessions.getByRole('option',{name:'Headcount session'}).count(),0);
    await search.fill('external-one');
    await sessions.selectOption('external-one');
    await dialog.getByText(/overlaps the live Serve checkout/).waitFor();
    await dialog.getByText(cwd,{exact:true}).waitFor();
    await dialog.getByText(/gpt-fixture/).last().waitFor();
    await dialog.getByLabel('Worker name').fill('Imported Worker');
    const submit=dialog.getByRole('button',{name:'Import worker'});
    assert.equal(await submit.isDisabled(),true);
    await dialog.getByRole('checkbox').check();
    await submit.click();
    await page.waitForURL(/#\/team\/imported-worker\/session$/);
    await page.getByText('Preserved native history', { exact:true }).waitFor();
    await page.getByText('Preserved native answer', { exact:true }).waitFor();
    assert.equal(await page.getByLabel('Session', { exact:true }).getByRole('option').count(), 1);
    const worker=h.staff('imported-worker');
    assert.deepEqual(h.additionalWorkdirs(owner.id,'worker',worker.id).configured,[cwd]);
    const pending=h.activeSession(worker.id)!;
    assert.equal(pending.model,'gpt-fixture');
    assert.equal(pending.import_source,'external-one');
    assert.equal(pending.turns, 0);
    assert.equal(pending.import_pending, 0);
    assert.match(pending.prompt!,/imported into Headcount.*rest_note/s);

    const path = web.url + '/api/companies/secondary/session-import';
    const request = page.request;
    const post = (data: object) => request.post(path, { headers: { origin: web.url }, data });
    assert.equal((await request.get(path + '/accounts')).status(), 404);
    assert.equal((await request.get(path + '/list?account=codex')).status(), 404);
    assert.equal((await post({})).status(), 404);
    const auth = new ServeAuth(authDb);
    try {
      const user = await (await request.get(web.url + '/api/auth/me')).json();
      auth.setGrant(user.id, 'secondary', manager.id);
    } finally { auth.close(); }
    const accounts = await (await request.get(path + '/accounts')).json();
    assert.ok(accounts.some((a: { name: string }) => a.name === 'codex'));
    const rows = await (await request.get(path + '/list?account=codex')).json();
    assert.deepEqual(rows.map((r: { id: string }) => r.id).sort(), ['external-two', 'protected-one']);
    const protectedRow = rows.find((r: { id: string }) => r.id === 'protected-one');
    assert.equal(protectedRow.launch, 'home');
    const forged = await post({ ...protectedRow, position:'pool', name:'Unsafe', handle:'unsafe',
      account:'codex', launch:'original', confirmed:true });
    assert.equal(forged.status(), 400);
    assert.match((await forged.json()).error, /working folder changed/);

    await page.goto(web.url + '/c/secondary/#/team');
    secondary.pauseAccount(secondary.account('codex').id, '2099-01-01T00:00:00Z', 'limit');
    await page.getByRole('button',{name:'Add an agent to the Second pool pool'}).click();
    await dialog.getByRole('button',{name:'Import session'}).click();
    await dialog.getByRole('combobox',{name:'Import account'}).selectOption('codex');
    await sessions.selectOption('external-two');
    await dialog.getByLabel('Worker name').fill('Imported Worker');
    await dialog.getByRole('checkbox').check();
    await submit.click();
    await page.waitForURL(/\/c\/secondary\/#\/team\/imported-worker\/session$/);
    await page.getByText('Preserved native history', { exact:true }).waitFor();
    await page.getByText('Preserved native answer', { exact:true }).waitFor();
    assert.equal(await page.getByLabel('Session', { exact:true }).getByRole('option').count(), 1);
    const second = secondary.staff('imported-worker');
    const secondSession = secondary.activeSession(second.id)!;
    assert.equal(secondSession.import_source, 'external-two');
    assert.equal(secondSession.turns, 0);
    assert.deepEqual(secondary.additionalWorkdirs(manager.id,'worker',second.id).configured,[cwd]);
    assert.equal(h.activeSession(worker.id)!.import_source, 'external-one');

    const change = page.locator('details').filter({ hasText:'Change model or account' });
    await change.locator('summary').click();
    await change.locator('select').first().selectOption('claude');
    await change.locator('input[list]').fill('claude-fixture');
    await change.getByRole('button', { name:'Switch, keeping full history' }).click();
    await change.getByText(/switches to claude-fixture on claude/).waitFor();
    assert.equal(secondary.session(secondSession.id).turns, 0);

    const host = new Host(secondary, { log:()=>{}, backends:{
      query: (({options,prompt}:any) => (async function*(){
        const entries = await options.sessionStore.load({ sessionId:options.resume });
        assert.match(JSON.stringify(entries), /Preserved native history.*Preserved native answer/s);
        const input = (await prompt[Symbol.asyncIterator]().next()).value;
        assert.match(input.message.content, /moved from.*imported into Headcount.*rest_note/s);
        yield {type:'system',subtype:'init',model:'claude-fixture',session_id:options.resume};
        yield {...input,isReplay:true};
        yield {type:'result',subtype:'success',is_error:false,result:'',user_message_uuids:[input.uuid]};
      })()) as any,
    } });
    try { await host.runTurn(secondSession.id); }
    finally { await host.stop(); }
    const switched = secondary.session(secondSession.id);
    assert.equal(switched.runtime, 'claude');
    assert.equal(switched.turns, 1);
    assert.equal(switched.error, null);
    await page.getByText(/Runs in Claude Code on the claude account/).waitFor();
    assert.equal(await page.getByLabel('Session', { exact:true }).getByRole('option').count(), 1);

    const fallback = await post({ ...protectedRow, position:'pool', name:'Home import', handle:'home-import',
      account:'codex', confirmed:true });
    assert.equal(fallback.status(), 200, await fallback.text());
    const homeSession = secondary.activeSession(secondary.staff('home-import').id)!;
    assert.equal(homeSession.launch_cwd, null);
    assert.equal(homeSession.import_pending, 0);
    assert.deepEqual(secondary.additionalWorkdirs(manager.id,'worker',homeSession.staff_id).configured, []);

    // A standing role takes an import from its own page, in any company, beside whoever holds it already.
    offerLead = true;
    secondary.definePosition({ slug:'lead', title:'Lead' });
    secondary.hire({ handle:'first-lead', kind:'agent', position:'lead' });
    await page.goto(web.url + '/c/secondary/#/roles/lead');
    await page.reload();
    await page.getByRole('button',{name:'Import session…'}).click();
    await dialog.getByRole('heading',{name:'Import a session as Lead'}).waitFor();
    await dialog.getByText('@first-lead already holds this role and will keep it.').waitFor();
    await dialog.getByRole('button',{name:'Cancel'}).click();
    await dialog.waitFor({ state:'detached' });
    await page.getByRole('button',{name:'Import session…'}).click();
    await dialog.getByRole('combobox',{name:'Import account'}).selectOption('codex');
    await sessions.selectOption('lead-one');
    await dialog.getByText(/The agent will start in its Headcount home/).waitFor();
    await dialog.getByLabel('Agent name').fill('Imported Lead');
    await dialog.getByRole('checkbox').check();
    await dialog.getByRole('button',{name:'Import agent'}).click();
    await page.waitForURL(/\/c\/secondary\/#\/team\/imported-lead\/session$/);
    const lead = secondary.staff('imported-lead');
    assert.equal(lead.manager_id, null);
    assert.equal(secondary.activeSession(lead.id)!.position_id, secondary.position('lead').id);
    assert.deepEqual(secondary.occupants(secondary.position('lead').id).map(s => s.handle), ['first-lead', 'imported-lead']);
    // Pools offer it on their page as well.
    await page.goto(web.url + '/c/secondary/#/roles/pool');
    await page.getByRole('button',{name:'Import session…'}).waitFor();

    // The picker shows what Serve holds at once and turns a spinner while newer choices are read.
    const row = (id: string, title: string) => ({ id, title, cwd, profile:'main', launch:'original' });
    const asked: URL[] = [];
    let answer: (url: URL, nth: number) => object | Promise<object> = () => [];
    const lists = (url: URL) => url.pathname.endsWith('/session-import/list');
    await page.route(lists, async route => {
      const url = new URL(route.request().url());
      asked.push(url);
      await route.fulfill({ json: await answer(url, asked.length) }).catch(() => {});
    });
    const spinner = dialog.getByRole('img',{name:'Loading newer sessions'});
    const account = dialog.getByRole('combobox',{name:'Import account'});
    const reopen = async () => { asked.length = 0; await account.selectOption(''); await account.selectOption('codex'); };
    await page.goto(web.url+'/#/team');
    await page.getByRole('button',{name:'Add an agent to the Import pool pool'}).click();
    await dialog.getByRole('button',{name:'Import session'}).click();

    // Nothing held yet: the box is empty and the spinner turns until the first choices arrive.
    let step = 0;
    answer = url => url.searchParams.has('q') ? { sessions:[row('found','Found by search')], refreshing:step < 2 }
      : step === 0 ? { sessions:[], refreshing:true }
      : step === 1 ? { sessions:[row('a','Held A'),row('b','Held B')], refreshing:true }
      : { sessions:[row('a','Held A'),row('b','Held B'),row('c','Newer C')], refreshing:false };
    await account.selectOption('codex');
    await spinner.waitFor();
    await dialog.getByText('Loading sessions…').waitFor();
    assert.equal(await sessions.isDisabled(), true);
    assert.equal(asked[0].searchParams.get('cache'), '1');
    assert.equal(asked[0].searchParams.get('refresh'), '1');
    assert.equal(asked[0].searchParams.get('group_titles'), '1');
    // What is held can be chosen while the spinner still turns, and the choice survives the newer list.
    step = 1;
    await sessions.locator('option[value="a"]').waitFor({ state:'attached' });
    assert.equal(await spinner.isVisible(), true);
    await sessions.selectOption('a');
    await dialog.getByText(cwd,{exact:true}).waitFor();
    await search.fill('found');
    await sessions.locator('option[value="found"]').waitFor({ state:'attached' });
    assert.equal(await search.inputValue(), 'found');
    await search.clear();
    await sessions.selectOption('a');
    step = 2;
    await sessions.locator('option[value="c"]').waitFor({ state:'attached' });
    await spinner.waitFor({ state:'hidden' });
    assert.equal(await sessions.inputValue(), 'a');
    await dialog.getByText(cwd,{exact:true}).waitFor();
    assert.ok(asked.length >= 3);
    assert.ok(asked.slice(1).every(url => url.searchParams.get('cache') === '1' && !url.searchParams.has('refresh')));
    const settled = asked.length;
    await page.waitForTimeout(1800);
    assert.equal(asked.length, settled, 'nothing is asked once Serve has finished');

    // A search typed while newer sessions are read stays, and is asked again when the reading ends: its choice is
    // kept while it is still offered, and what no longer matches goes.
    let done = false;
    answer = url => url.searchParams.has('q')
      ? { sessions:[row('m1','Match one'), done ? row('m3','Match three') : row('m2','Match two')], refreshing:!done }
      : { sessions:[row('a','Held A')], refreshing:!done };
    await reopen();
    await sessions.locator('option[value="a"]').waitFor({ state:'attached' });
    await search.fill('match');
    await sessions.locator('option[value="m2"]').waitFor({ state:'attached' });
    await sessions.selectOption('m1');
    done = true;
    await sessions.locator('option[value="m3"]').waitFor({ state:'attached' });
    await spinner.waitFor({ state:'hidden' });
    assert.equal(await sessions.locator('option[value="m2"]').count(), 0);
    assert.equal(await sessions.inputValue(), 'm1');
    assert.equal(await search.inputValue(), 'match');

    // The answer to an earlier search cannot replace what a later one shows.
    let letGo!: () => void;
    const slow = new Promise<void>(go => { letGo = go; });
    answer = async url => url.searchParams.get('q') === 'slow' ? (await slow, { sessions:[row('s','Slow answer')], refreshing:false })
      : { sessions:[row('q','Quick answer')], refreshing:false };
    await search.fill('slow');
    await page.waitForTimeout(400);
    await search.fill('quick');
    await sessions.locator('option[value="q"]').waitFor({ state:'attached' });
    letGo();
    await page.waitForTimeout(300);
    assert.equal(await sessions.locator('option[value="s"]').count(), 0);
    assert.equal(await sessions.locator('option[value="q"]').count(), 1);

    // An import refused while newer sessions are read leaves the picker reading: the refusal stays in sight and the
    // choice that has gone is taken away.
    done = false;
    answer = () => ({ sessions:done ? [row('b','Held B')] : [row('a','Held A'),row('b','Held B')], refreshing:!done });
    // Serve itself refuses the import, as it holds no session with this id.
    await reopen();
    await sessions.selectOption('a');
    await dialog.getByLabel('Worker name').fill('Refused Worker');
    await dialog.getByRole('checkbox').check();
    await dialog.getByRole('button',{name:'Import worker'}).click();
    const refusal = dialog.getByRole('status').filter({ hasText:/\S/ }).filter({ hasNotText:/Importing/ });
    await refusal.waitFor();
    const refused = await refusal.innerText();
    assert.equal(await sessions.locator('option[value="a"]').count(), 1);
    done = true;
    await sessions.locator('option[value="a"]').waitFor({ state:'detached' });
    await spinner.waitFor({ state:'hidden' });
    assert.equal(await sessions.inputValue(), '');
    assert.equal(await refusal.innerText(), refused);
    assert.ok(asked.slice(1).every(url => !url.searchParams.has('refresh')));

    // A failed refresh says so and leaves what is held usable.
    answer = () => ({ sessions:[row('a','Held A')], refreshing:false, refresh_error:'Codex did not answer.' });
    await reopen();
    await dialog.getByText('Newer sessions could not be loaded: Codex did not answer.').waitFor();
    await spinner.waitFor({ state:'hidden' });
    await sessions.selectOption('a');
    assert.equal(asked.length, 1);

    // An answer for an earlier choice of account is dropped.
    let release!: () => void;
    const held = new Promise<void>(done => { release = done; });
    answer = async (_url, nth) => nth === 1 ? (await held, { sessions:[row('old','Earlier answer')], refreshing:true })
      : { sessions:[row('new','Later answer')], refreshing:false };
    asked.length = 0;
    await account.selectOption('');
    await account.selectOption('codex');
    await account.selectOption('');
    await account.selectOption('codex');
    await sessions.locator('option[value="new"]').waitFor({ state:'attached' });
    release();
    await page.waitForTimeout(300);
    assert.equal(await sessions.locator('option[value="old"]').count(), 0);
    assert.equal(await dialog.getByText('Newer sessions could not be loaded').count(), 0);
    await spinner.waitFor({ state:'hidden' });
    await page.unroute(lists);
    assert.deepEqual(errors,[]);
  } finally { await browser.close();await web.close(); }
} finally {
  secondary.db.raw.close();
  h.db.raw.close();
  rmSync(root,{recursive:true,force:true,maxRetries:3});
}
console.log('PASS pool and standing role import, confirmation, filtering, immediate history and in-place switching in a scheduled company');
