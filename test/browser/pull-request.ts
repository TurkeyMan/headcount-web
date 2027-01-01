// A pull request's tab in a real browser on a company read from Serve: two of one number in two repositories are two
// tabs, and the tab says what the server tells of one and nothing it does not. No GitHub is asked: the server here
// cannot read one, and where a server can, its answers are played.
import assert from 'node:assert/strict';
import { pass, signedIn } from '../fixtures/signed-in.ts';

const pr = (repo: string, n: number) => `https://github.com/${repo}/pull/${n}`;

await signedIn((h, me) => {
  h.prHeadReader = () => ({ head: 'a'.repeat(40), state: 'OPEN' });
  h.definePosition({ slug: 'worker', title: 'Worker', reports_to: 'manager' });
  const at = new Date().toISOString();
  for (const [handle, name, repo] of [['ada', 'Ada', 'example/site'], ['bo', 'Bo', 'example/docs']]) {
    h.hire({ handle, name, kind: 'agent', position: 'worker' });
    const ticket = h.createTicket({ by: me.id, owner: me.handle, assignee: handle, title: 'Work of ' + name });
    h.db.insert('INSERT INTO sessions(staff_id,status,ticket_id,runtime,model,created_at,updated_at) VALUES (?,?,?,?,?,?,?)', h.staff(handle).id, 'idle', ticket, 'codex', 'gpt-fixture', at, at);
    h.saveCodeRef(ticket, me.id, { repo_url: 'https://github.com/' + repo, pr_url: pr(repo, 7), title: 'Change of ' + name });
  }
}, async ({ page, shot }) => {
  const view = page.locator('.view.pull'), part = (name: string) => view.locator(`[data-part="${name}"]`), flat = async (of: ReturnType<typeof part>) => (await of.innerText()).replace(/\s+/g, ' ').trim();
  const asked: string[] = [];
  page.on('request', request => { const tool = /\/tool\/(pr_get|forge_ci_runs|pr_comments)$/.exec(new URL(request.url()).pathname); if (tool && request.method() === 'POST') asked.push(`${tool[1]} ${request.postDataJSON().pr ?? request.postDataJSON().url}`); });
  const row = (handle: string) => page.locator(`.navigator .row.person[data-address="chat/@${handle}"]`);

  // 1. Two pull requests of one number, in two repositories: each person's row leads to their own.
  await page.getByRole('button', { name: 'Team', exact: true }).click();
  await row('ada').locator('.ref[data-address="pr/example/site#7"]').click();
  await view.getByText('example/site #7', { exact: true }).waitFor();
  await view.getByRole('heading', { name: 'Change of Ada' }).waitFor();
  await row('bo').locator('.ref[data-address="pr/example/docs#7"]').click({ modifiers: ['Control'] });
  await page.locator('.view.pull', { hasText: 'example/docs #7' }).getByRole('heading', { name: 'Change of Bo' }).waitFor();
  assert.deepEqual(await page.locator('.tab .title').allInnerTexts(), ['site#7', 'docs#7'], 'two tabs, one for each, called by their repositories');
  assert.equal(await page.locator('.view.pull').count(), 2);
  pass('two pull requests of one number in two repositories are told apart');

  // 2. A server that cannot read a pull request: the tab says its state, leads to GitHub and to its ticket, and shows no part it has nothing for.
  const site = page.locator('.view.pull', { hasText: 'example/site #7' }), tab = (name: string) => page.locator('.tab', { hasText: name });
  assert.equal(await site.locator('.view-head .pill').innerText(), 'Not read');
  assert.equal(await site.getByRole('link', { name: 'Open on GitHub' }).getAttribute('href'), pr('example/site', 7));
  assert.equal(await site.locator('.view-head .ref').innerText(), 'T-1');
  assert.deepEqual([await site.getByText('Placeholder').count(), await site.locator('.skeleton').count(), await site.locator('[data-part="checks"]').count()], [0, 0, 0], 'no placeholder, nothing left loading, no checks it was not told of');
  assert.deepEqual(asked.filter(one => one.endsWith(pr('example/site', 7))).sort(), ['forge_ci_runs', 'pr_comments', 'pr_get'].map(tool => `${tool} ${pr('example/site', 7)}`), 'each thing is asked once, by the address of the pull request');
  assert.equal(await flat(site.locator('.view-body')), 'REVIEWS AND COMMENTS The server could not read this: Headcount has not observed this PR. Link it to a live ticket in a project bound to its GitHub repository; Serve reads it within a minute. '
    + 'This server does not read the title and description of a pull request. They are on GitHub.', 'what the server answers is said in its words, and what it cannot be asked is said once');
  await shot('pull-request-untold');
  pass('on a server that cannot read one, the tab says its state and no more');

  // 3. A server that can: title, state, checks, reviews, comments and description, every word of GitHub's as text.
  const answers: Record<string, unknown> = {
    pr_get: { pull_request: { title: 'Say <b class="injected">why</b> a sign-in failed', author: 'ada-example', body: 'Says **why**.\n\n<script>window.injected = 1</script>\n\n- by the field\n\nSee T-1 and @operator.\n\nRead http://plain.example/a and [the notes](http://notes.example/b), or https://safe.example/c and [the docs](https://docs.example/d).', state: 'open', draft: false,
      head_branch: 'ada/why', base: 'main', mergeable: false, commits: 2, changed_files: 1234, additions: 40, deletions: 1180, labels: ['client'], requested_reviewers: ['quinn-example'], created_at: new Date(Date.now() - 86_400_000).toISOString() } },
    forge_ci_runs: { runs: [{ workflow: 'CI', status: 'completed', conclusion: 'failure', url: 'https://github.com/example/site/actions/runs/1' }, { workflow: 'Installers', status: 'in_progress', conclusion: null, url: 'https://github.com/example/site/actions/runs/2' },
      { workflow: 'Odd', status: 'completed', conclusion: 'success', url: 'javascript:alert(1)' }] },
    pr_comments: { observed_at: new Date().toISOString(), threads: [{ is_resolved: true, comment_ids: [2] }],
      reviews: [{ review_id: 1, state: 'CHANGES_REQUESTED', author: 'quinn-example', body: 'One thing, on the line I marked. See http://plain.example/r and [why](http://notes.example/r).', created_at: new Date(Date.now() - 7_200_000).toISOString(), url: pr('example/site', 7) + '#r1' }],
      conversation: [{ comment_id: 3, author: 'ada-example', body: 'Rebased, as [asked](https://docs.example/asked). Not http://plain.example/c.', created_at: new Date(Date.now() - 600_000).toISOString(), url: pr('example/site', 7) + '#c3', posted_by_headcount: true }],
      inline: [{ comment_id: 2, author: 'quinn-example', body: 'This name says what it was.', path: 'src/sign-in.js', line: 42, created_at: new Date(Date.now() - 7_100_000).toISOString(), url: pr('example/site', 7) + '#c2' }] },
  };
  // GitHub is not waited for: the server answers with the number of a read it has begun, and is asked by that number how it went.
  let refuse: string | null = null, fail: string | null = null;
  const begun = new Map<number, { tool: string, asked: number }>(), followed: unknown[] = [];
  await page.route(/\/tool\/(pr_get|forge_ci_runs|pr_comments|forge_artifact_status)$/, route => {
    const tool = /([a-z_]+)$/.exec(new URL(route.request().url()).pathname)![1], headers = { 'access-control-allow-origin': '*' };
    const answer = (result: unknown) => route.fulfill({ headers, json: { ok: true, result } });
    if (tool === refuse) return route.fulfill({ status: 400, headers, json: { ok: false, error: 'This repository is not linked to a project.' } });
    if (tool === 'pr_comments') return answer(answers[tool]);
    if (tool !== 'forge_artifact_status') { begun.set(begun.size + 1, { tool, asked: 0 }); return answer({ repository: 'example/site', operation: begun.size, status: 'pending', next: 'Words for an agent: ask forge_artifact_status.' }); }
    const operation = route.request().postDataJSON().operation, read = begun.get(operation)!;
    followed.push(operation);
    return answer(read.tool === 'pr_get' && !read.asked++ ? { status: 'pending', operation } : read.tool === fail ? { status: 'failed', error: 'GitHub rate limited this read. Try again later.' } : { status: 'ready', ...(answers[read.tool] as object) });
  });
  asked.length = 0;
  await site.getByRole('button', { name: 'Read again' }).click();
  await site.getByRole('heading', { name: 'Say <b class="injected">why</b> a sign-in failed' }).waitFor();
  assert.equal(await site.locator('.view-head .pill').innerText(), 'Checks failed');
  assert.match(await flat(site.locator('.view-head .facts')), /^example\/site #7 Checks failed T-1 by ada-example Read just now$/);
  assert.equal(await flat(site.locator('.now-line')), 'It conflicts with main, and cannot be merged until that is resolved. ada/why into main · 2 commits · 1,234 files · +40 −1,180');
  assert.deepEqual(await site.locator('.check-row').evaluateAll(rows => rows.map(one => [one.querySelector('.pill')!.textContent, one.querySelector('a')?.getAttribute('href') ?? null, one.textContent])),
    [['Failed', 'https://github.com/example/site/actions/runs/1', 'FailedCI'], ['Running', 'https://github.com/example/site/actions/runs/2', 'RunningInstallers'], ['Passed', null, 'PassedOdd']], 'each run in a word, leading to the run; an address that is no https one leads nowhere');
  assert.equal(await flat(site.locator('[data-part="talk"]')), 'REVIEWS AND COMMENTS quinn-example asked for changes 2 h ago One thing, on the line I marked. See http://plain.example/r and [why](http://notes.example/r). quinn-example src/sign-in.js:42 settled 2 h ago This name says what it was. ada-example posted from here 10 min ago Rebased, as asked. Not http://plain.example/c.');
  assert.equal(await flat(site.locator('[data-part="about"]')), 'DESCRIPTION Says why. <script>window.injected = 1</script> by the field See T-1 and @operator. Read http://plain.example/a and [the notes](http://notes.example/b), or https://safe.example/c and the docs. Labels client Asked to review quinn-example');
  // An address in GitHub's words is a link only where it is an https one: any other stays as it was written, in the description, a review and a comment alike.
  assert.deepEqual(await site.locator('.prose a').evaluateAll(links => links.map(one => one.getAttribute('href'))), ['https://docs.example/asked', 'https://safe.example/c', 'https://docs.example/d']);
  assert.deepEqual([await site.locator('.injected, script').count(), await page.evaluate(() => (window as any).injected ?? null), await site.locator('[data-part="about"] .ref').count()], [0, null, 0], 'nothing of GitHub\'s is made into the page, and its words name nobody here');
  assert.deepEqual(asked.sort(), ['forge_ci_runs', 'pr_comments', 'pr_get'].map(tool => `${tool} ${pr('example/site', 7)}`));
  assert.deepEqual(followed.map(operation => [typeof operation, begun.get(operation as number)!.tool]).sort(), [['number', 'forge_ci_runs'], ['number', 'pr_get'], ['number', 'pr_get']], 'each read of GitHub is followed by its number until it is done');
  assert.equal(await site.getByText('Words for an agent').count(), 0, 'what the server tells an agent to do next is not shown');
  // The lists say what was read too.
  await page.getByRole('button', { name: 'Tickets', exact: true }).click();
  await shot('pull-request');
  pass('a server that can read one: state, checks, reviews, comments and description, all as text');

  // 4. A part the server refuses is said in its words; the rest still shows.
  refuse = 'forge_ci_runs';
  await site.getByRole('button', { name: 'Read again' }).click();
  await site.locator('[data-part="checks"]').getByText('The server could not read this: This repository is not linked to a project.').waitFor();
  assert.equal(await site.locator('.view-head .pill').innerText(), 'Open', 'with no checks told, it is open and no more is claimed');
  assert.equal(await site.locator('[data-part="talk"] .round').count(), 3);
  refuse = null;
  // A read GitHub refused is told when the read is asked after, and is said the same way.
  fail = 'forge_ci_runs';
  await site.getByRole('button', { name: 'Read again' }).click();
  await site.locator('[data-part="checks"]').getByText('The server could not read this: GitHub rate limited this read. Try again later.').waitFor();
  fail = null;
  pass('a refused part is said in the server\'s words beside the parts that were read');

  // 5. Opened again soon after, the tab is told what it was told; only "Read again" asks GitHub anew.
  await site.getByRole('button', { name: 'Read again' }).click();
  await site.locator('.check-row').first().waitFor();
  asked.length = 0;
  await page.getByRole('button', { name: 'Team', exact: true }).click();
  await tab('site#7').locator('button[data-close]').click();
  await site.waitFor({ state: 'detached' });
  await row('ada').locator('.ref[data-address="pr/example/site#7"]').click();
  await site.locator('.check-row').first().waitFor();
  assert.deepEqual(asked, [], 'nothing is asked of the server again');
  assert.equal(await row('ada').locator('.ref[data-address="pr/example/site#7"]').count(), 1);
  pass('a tab opened again soon after asks nothing anew');

  // 6. From its ticket: the same pull request, with the state that was read.
  await site.locator('.view-head .ref', { hasText: 'T-1' }).click();
  const ticket = page.locator('.view.ticket', { hasText: 'Work of Ada' });
  await ticket.locator('.ref[data-address="pr/example/site#7"]').first().waitFor();
  assert.match(await flat(ticket.locator('.tied', { has: page.locator('.ref[data-address="pr/example/site#7"]') }).first()), /Say <b class="injected">why<\/b> a sign-in failed Checks failed$/);
  pass('its ticket shows it by the same name, with its title and state as read');

  // 7. After a reload its tab is there before any list has told of it: it is known by its name, and read as before.
  await ticket.locator('.ref[data-address="pr/example/site#7"]').first().click({ modifiers: ['Control'] });
  await site.locator('.check-row').first().waitFor();
  await page.reload();
  await site.getByRole('heading', { name: 'Say <b class="injected">why</b> a sign-in failed' }).waitFor();
  assert.equal(await page.getByText('Nothing is known as').count(), 0);
  assert.match(await flat(site.locator('.view-head .facts')), /^example\/site #7 Checks failed T-1 by ada-example Read just now$/);
  assert.ok((await page.locator('.tab .title').allInnerTexts()).includes('site#7'));
  pass('a tab kept through a reload shows its pull request');
});
