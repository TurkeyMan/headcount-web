// The frame of the new interface on its sample company, in a real browser:
// opening, opening beside, docking by drag and by menu, going back, the overlays, and the layout surviving a reload.
import assert from 'node:assert/strict';
import { chromium, type Locator, type Page } from 'playwright';
import { startFileServer } from '../fixtures/file-server.ts';
import { webDir } from '../../tools/server-checkout.ts';

const pass = (name: string) => console.log('PASS ' + name);
const files = await startFileServer(webDir);
const browser = await chromium.launch({ executablePath: process.env.WEB_BOOT_CHROMIUM });
const shots = process.env.SCAFFOLD_SHOTS;   // a folder to save pictures in, when looking at the result by eye
try {
  const context = await browser.newContext({ viewport: { width: 1500, height: 900 } }), page = await context.newPage();
  const problems: string[] = [];
  page.on('pageerror', error => problems.push(String(error)));
  page.on('console', message => { if (message.type() === 'error') problems.push(message.text()); });
  const shot = async (name: string) => { if (shots) { await page.waitForTimeout(250); await page.screenshot({ path: `${shots}/${name}.png` }); } };

  /** The workspace as a picture: columns " | ", rows " / ", the shown tab in [brackets], the focused stack starred. */
  const picture = (target: Page = page) => target.evaluate(() => [...document.querySelectorAll('.workspace > .column')].map(column =>
    [...column.querySelectorAll('.stack')].map(stack => (stack.classList.contains('focused') ? '*' : '') +
      [...stack.querySelectorAll('.tab')].map(tab => { const name = tab.querySelector('.title')!.textContent; return tab.classList.contains('active') ? `[${name}]` : name; }).join(' ')).join(' / ')).join(' | '));
  const row = (name: string) => page.locator('.navigator .row', { hasText: name }).first();
  const mode = (name: string) => page.getByRole('button', { name, exact: true }).click();
  const tab = (name: string) => page.locator('.tab', { hasText: name });
  /** Drags from one element to a point inside another, given as shares of its width and height. */
  const drag = async (from: ReturnType<typeof tab>, onto: ReturnType<typeof tab>, x: number, y: number) => {
    const [a, b] = [(await from.boundingBox())!, (await onto.boundingBox())!];
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(a.x + a.width / 2 + 10, a.y + a.height / 2 + 10);
    await page.mouse.move(b.x + b.width * x, b.y + b.height * y, { steps: 4 });
    assert.equal(await page.locator('.drop-mark:not([hidden])').count(), 1, 'the place it will land is marked');
    await page.mouse.up();
  };

  await page.goto(files.origin + '/app/sample.html');
  await page.getByText('Nothing open').waitFor();
  assert.equal(await page.locator('.rail-button[aria-pressed="true"]').getAttribute('aria-label'), 'Attention');
  await shot('0-empty');

  // A click goes; a second click goes on in the same view; back returns.
  await mode('Team');
  await row('Riley').click();
  assert.equal(await picture(), '*[Riley]');
  await row('Ada').click();
  assert.equal(await picture(), '*[Ada]');
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  assert.equal(await picture(), '*[Riley]');
  assert.equal(await row('Riley').evaluate(node => node.classList.contains('open')), true, 'the navigator marks what is open');
  pass('a click goes there in the view in use, and back returns');

  // What was typed in a view is there again when the reader is: gone from and come back to, or closed and opened again.
  const message = page.getByLabel('Message');
  await message.fill('half a thought');
  await row('Ada').click();
  assert.equal(await message.inputValue(), '');
  await message.fill('for Ada');
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  assert.equal(await message.inputValue(), 'half a thought');
  await tab('Riley').getByRole('button').click();
  await page.getByText('Nothing open').waitFor();
  await row('Ada').click();
  assert.equal(await message.inputValue(), 'for Ada');
  await message.fill('');
  await row('Riley').click();
  assert.equal(await message.inputValue(), 'half a thought');
  await message.fill('');
  await page.reload();
  await tab('Riley').waitFor();
  pass('what was typed waits where it was typed');

  // An agent's row says what matters at a glance, and each part opens on its own.
  const riley = page.locator('.navigator .row.person', { hasText: 'Riley' });
  assert.match((await riley.innerText()).replace(/\s+/g, ' '), /Riley T-425 Needs a decision: replay depth/);
  assert.equal(await riley.locator('.model-badge').getAttribute('aria-label'), 'Fable 5.2, max effort');
  assert.match((await riley.locator('.model-badge').getAttribute('title'))!, /Account: Claude Max · work/, 'the badge names the account the usage is counted against');
  await riley.hover();
  await riley.getByRole('button', { name: 'More for Riley' }).click();
  assert.equal(await page.getByRole('menuitem', { name: 'Open beside' }).isVisible(), true, 'the row button gives the menu a right-click gives');
  await page.keyboard.press('Escape');
  assert.equal(await picture(), '*[Riley]');
  assert.match((await page.getByRole('button', { name: 'Usage limits' }).innerText()).replace(/\s+/g, ' '), /Claude Max · work 5h 71% wk 38%/);
  // The dot is the warmth of the cache, and the badge of an agent in the middle of a turn pulses.
  assert.equal(await row('Morgan').locator('.warmth-dot.warm').count(), 1);
  assert.equal(await row('Morgan').locator('.model-badge.working').count(), 1);
  assert.equal(await row('Quinn').locator('.warmth-dot.cold').count(), 1);
  assert.equal(await row('Quinn').locator('.model-badge.working').count(), 0);
  pass('an agent row shows model, state and work in hand; usage limits stay in sight');
  await shot('1-team');
  // A usage bar tells of its limit when pointed at, without what is written beside it.
  assert.match((await page.locator('.meter').first().getAttribute('title'))!, /^5 hours, resets (tomorrow )?at .*, 66% of the period gone$/);

  // The count on a row goes to what waits: straight there for one thing, through a choice for several.
  await page.getByRole('button', { name: '1 waiting on you from Morgan' }).click();
  assert.equal(await picture(), '*[Release planning]');
  await page.getByRole('button', { name: '2 waiting on you from Riley' }).focus();
  await page.keyboard.press('Enter');
  await page.getByRole('menuitem', { name: /How far back should the event stream replay/ }).click();
  assert.equal(await picture(), '*[D-14]');
  assert.equal(await page.getByRole('radio', { name: /Everything since the last seen event/ }).isVisible(), true, 'a decision shows its choices');
  await page.keyboard.press('Alt+ArrowLeft');
  await page.keyboard.press('Alt+ArrowLeft');
  assert.equal(await picture(), '*[Riley]');
  pass('the count on a row opens what waits, by pointer or keyboard');

  // What the agent is doing shows above the chat and unfolds; its context is one of its faces.
  const activity = page.locator('.activity');
  assert.match(await activity.locator('summary').innerText(), /Needs a decision: replay depth/);
  await activity.locator('summary').click();
  assert.equal(await activity.getByText('Ran the tests: 102 passed').isVisible(), true);
  // However much there is, it takes no more than two fifths of the view and scrolls within that.
  const tall = await activity.evaluate(node => [node.getBoundingClientRect().height / node.closest('.view')!.getBoundingClientRect().height, node.scrollHeight > node.clientHeight]);
  assert.ok(tall[0] <= 0.41 && tall[1] === true, 'the activity is held to part of the view: ' + tall);
  await activity.locator('summary').click();
  await page.getByRole('button', { name: 'Context', exact: true }).click();
  assert.equal(await page.getByText('How it is prompted').isVisible(), true);
  assert.equal(await page.getByText('Role guidance').isVisible(), true);
  await shot('1-context');
  await page.getByRole('button', { name: 'Chat', exact: true }).click();

  // Model and effort are changed in place from the agent's view, and the same picker opens from the agent's menu.
  await page.getByRole('button', { name: 'Change model and effort' }).click();
  // Accounts fold; the one in use is open. Models no longer current are behind a button.
  assert.equal(await page.getByRole('radio').count(), 4);
  await page.getByRole('button', { name: 'Older models (3)' }).click();
  assert.equal(await page.getByRole('radio').count(), 7);
  await page.locator('.model-picker').getByText('ChatGPT Pro').click();
  assert.equal(await page.getByRole('radio', { name: /Astra/ }).isVisible(), true);
  await page.locator('.model-picker').getByText('Claude Max · work').click();
  await page.getByRole('radio', { name: /Opus 5\.5/ }).click();
  // The default effort depends on the maker of the chosen model, and the picker says how far the choice is from it.
  assert.match(await page.locator('.effort-note').innerText(), /2 above the default for Opus 5\.5 \(medium\)/);
  await page.getByRole('group', { name: 'Effort' }).getByRole('button', { name: 'medium' }).click();
  assert.match(await page.locator('.effort-note').innerText(), /The default for Opus 5\.5/);
  await shot('1-model-picker');
  // A change of model says how it will be carried out; a change within one Google sign-in needs no choice.
  assert.equal(await page.getByRole('group', { name: 'How to change' }).getByRole('button', { name: 'Direct swap' }).getAttribute('aria-pressed'), 'true');
  await page.getByRole('button', { name: 'Hand over' }).click();
  await page.getByRole('button', { name: 'Apply' }).click();
  assert.match(await page.getByRole('button', { name: 'Change model and effort' }).innerText(), /Opus 5\.5 · medium/);
  assert.equal(await riley.locator('.model-badge').getAttribute('aria-label'), 'Opus 5.5, medium effort');
  await riley.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Change model and effort…' }).click();
  assert.equal(await page.getByRole('radio', { name: /Opus 5\.5/ }).getAttribute('aria-checked'), 'true');
  await page.keyboard.press('Escape');
  // The side buttons of a mouse go back and forward in the view under the pointer.
  await row('Ada').click();
  // The browser driver cannot press them, so the release is sent as the browser would send it.
  const side = (button: number) => page.locator('.view-host').dispatchEvent('mouseup', { button, bubbles: true, cancelable: true });
  await side(3);
  assert.equal(await picture(), '*[Riley]');
  await side(4);
  assert.equal(await picture(), '*[Ada]');
  await page.keyboard.press('Control+k');
  await side(3);
  await page.keyboard.press('Alt+ArrowLeft');
  assert.equal(await picture(), '*[Ada]', 'nothing moves behind the search');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Alt+ArrowLeft');
  assert.equal(await picture(), '*[Riley]');
  pass('model and effort change in place; mouse side buttons and Alt+arrows go back and forward');

  // Middle-click and Ctrl+click open beside; a third column, then tabs.
  await mode('Tickets');
  await row('Event stream').click({ button: 'middle' });
  assert.equal(await picture(), '[Riley] | *[T-425]');
  await row('Redesign the web client').click({ modifiers: ['Control'] });
  assert.equal(await picture(), '[Riley] | [T-425] | *[T-428]');
  await row('Cost view').click({ button: 'middle' });
  assert.equal(await picture(), '[Riley] | *T-425 [T-437] | [T-428]', 'no room for a fourth column: a tab in the neighbour');
  await row('Event stream').click();
  assert.equal(await picture(), '[Riley] | *[T-425] T-437 | [T-428]', 'what is open is shown, not opened twice');
  // A reference inside a view behaves as a row does.
  await page.locator('.view:visible .ref', { hasText: '@riley' }).first().click();
  assert.equal(await picture(), '*[Riley] | [T-425] T-437 | [T-428]');
  pass('middle-click and Ctrl+click open beside, references included');
  await shot('2-three-columns');

  // Dragging one gap moves only that gap: twice, since the second drag starts from saved shares.
  const widths = () => page.evaluate(() => [...document.querySelectorAll('.workspace > .column')].map(column => Math.round(column.getBoundingClientRect().width)));
  // What a view was scrolled to stays where it was through the drag.
  assert.equal(await page.evaluate(() => {
    const long = [...document.querySelectorAll('.workspace .scroll')].find(node => node.scrollHeight > node.clientHeight + 200);
    if (!long) return false;
    long.setAttribute('data-held', ''); long.scrollTop = 120;
    return true;
  }), true, 'a view long enough to scroll is open');
  for (const by of [60, -30]) {
    const before = await widths(), gap = (await page.locator('.workspace > .splitter').nth(1).boundingBox())!;
    await page.mouse.move(gap.x + gap.width / 2, gap.y + 200);
    await page.mouse.down();
    await page.mouse.move(gap.x + gap.width / 2 + by / 2, gap.y + 200);
    assert.ok(Math.abs((await widths())[0] - before[0]) <= 1, 'the other gap stays put while dragging');
    await page.mouse.move(gap.x + gap.width / 2 + by, gap.y + 200);
    await page.mouse.up();
    const after = await widths();
    assert.ok(Math.abs(after[0] - before[0]) <= 1 && Math.abs(after[1] - before[1] - by) <= 2 && Math.abs(after[2] - before[2] + by) <= 2, `${before} then ${after}`);
    assert.equal(await page.evaluate(() => document.querySelector('[data-held]')!.scrollTop), 120, 'the view keeps its place');
  }
  pass('dragging a gap resizes only the two panes beside it');
  // The arrows do the same, one press after another, and stop where a pane would get too narrow.
  const second = page.locator('.workspace > .splitter').nth(1), start = await widths(), says = async () => Number(await second.getAttribute('aria-valuenow')), said = await says();
  await second.focus();
  await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight');
  const wider = await widths();
  assert.ok(Math.abs(wider[0] - start[0]) <= 1 && Math.abs(wider[1] - start[1] - 64) <= 2 && Math.abs(wider[2] - start[2] + 64) <= 2, `${start} then ${wider}`);
  assert.ok(await says() > said);
  assert.equal(await page.evaluate(() => document.querySelector('[data-held]')!.scrollTop), 120, 'the view keeps its place');
  const styled = () => page.locator('.workspace > .column').evaluateAll(all => all.map(node => node.getAttribute('style'))), shares = await styled();
  await page.keyboard.press('ArrowUp'); await page.keyboard.press('Shift');
  assert.deepEqual([await widths(), await styled()], [wider, shares], 'any other key does nothing');
  for (let press = 0; press < 40; press++) await page.keyboard.press('ArrowLeft');
  assert.ok(Math.abs((await widths())[1] - 220) <= 2, 'it stops at the least width');
  assert.ok(await second.evaluate(node => node === document.activeElement), 'the gap keeps the focus');
  while ((await widths())[1] < start[1]) await page.keyboard.press('ArrowRight');
  pass('the arrows move a gap as well');

  // Docking by drag: onto the lower half splits a column into two rows; onto a tab strip joins it; to an edge makes a column.
  await drag(tab('T-437'), page.locator('.stack', { has: tab('T-428') }).locator('.view-host'), 0.5, 0.9);
  assert.equal(await picture(), '[Riley] | [T-425] | [T-428] / *[T-437]');
  await shot('3-split');
  const upper = async () => (await page.locator('.stack', { has: tab('T-428') }).boundingBox())!.height, high = await upper();
  await page.locator('.splitter.horizontal').focus();
  await page.keyboard.press('ArrowUp');
  assert.ok(Math.abs(await upper() - high + 32) <= 2);
  await page.keyboard.press('ArrowDown');
  await drag(tab('T-425'), page.locator('.stack', { has: tab('Riley') }).locator('.tabs'), 0.9, 0.5);
  assert.equal(await picture(), '*Riley [T-425] | [T-428] / [T-437]');
  await drag(tab('T-425'), page.locator('.stack', { has: tab('T-428') }).locator('.view-host'), 0.95, 0.5);
  assert.equal(await picture(), 'Riley | [T-428] / [T-437] | *[T-425]'.replace('Riley', '[Riley]'));
  // From the navigator, straight to a place.
  await mode('Knowledge');
  await drag(row('How we deploy'), page.locator('.stack', { has: tab('Riley') }).locator('.view-host'), 0.5, 0.5);
  assert.equal(await picture(), '*Riley [How we deploy] | [T-428] / [T-437] | [T-425]');
  // A reference to one post of a chat is one link, to that chat.
  await page.locator('.ref[data-address="chat/C-88"]', { hasText: /^C-88:412$/ }).first().waitFor();
  pass('a drag docks a view as a tab, a column or a row, from a tab or from the navigator');

  // What a link names is copied as it is written, so it can be pasted anywhere.
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text: string) => { (window as any).__copied = text; } } }));
  const copies = async (link: Locator, id: string) => {
    await link.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Copy ' + id, exact: true }).click();
    assert.equal(await page.evaluate(() => (window as any).__copied), id);
  };
  await copies(page.locator('.ref[data-address="chat/C-88"]', { hasText: /^C-88:412$/ }).first(), 'C-88:412');
  await copies(page.locator('.view-host .ref[data-address^="ticket/"]').first(), (await page.locator('.view-host .ref[data-address^="ticket/"]').first().innerText()));
  await copies(row('How we deploy'), 'kb:deploy-process');
  await copies(tab('How we deploy'), 'kb:deploy-process');
  await page.evaluate(() => { navigator.clipboard.writeText = async () => { throw new Error('refused'); }; });
  await tab('Riley').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Copy @riley', exact: true }).click();
  await page.getByText('@riley was not copied').waitFor();
  await page.keyboard.press('Escape');
  pass('a right-click copies the id of what a link, a row or a tab names');

  // The same moves from the menu, for the keyboard.
  await tab('How we deploy').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Move to a new column on the right' }).click();
  assert.equal(await picture(), '[Riley] | *[How we deploy] | [T-428] / [T-437] | [T-425]');
  await tab('How we deploy').click({ button: 'right' });
  assert.equal(await page.getByRole('menuitem', { name: 'Move to the column on the right' }).isEnabled(), true);
  await page.keyboard.press('Escape');
  await tab('How we deploy').locator('button').click();
  assert.equal(await picture(), '[Riley] | *[T-428] / [T-437] | [T-425]');
  pass('every move is also in the menu of a tab; closing gives the space back');

  // Overlays: search and settings, each closing back to the same workspace.
  const before = await picture();
  await page.keyboard.press('Control+k');
  await page.getByRole('textbox', { name: 'Search' }).fill('review checks');
  await shot('4-palette');
  await page.keyboard.press('Control+Enter');
  assert.equal(await page.locator('.overlay').count(), 0);
  assert.match(await picture(), /What a review checks/);
  await page.keyboard.press('Control+k');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Find a setting');
  await page.getByLabel('Theme').selectOption('midnight');
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'midnight');
  await shot('5-settings-dark');

  // Every page of settings is the same kind of form. A change waits to be saved, and leaving is refused until it is saved or discarded.
  const settings = page.locator('.settings'), nav = (name: string) => settings.locator('nav').getByRole('button', { name, exact: true });
  await page.getByLabel('Theme').selectOption('slate');
  await nav('Roles').click();
  await settings.locator('.item-list .row').first().click();
  await shot('7-settings-role');
  await settings.getByLabel('Title').fill('Chief of everything');
  await settings.locator('.save-bar').getByText('Changes not saved').waitFor();
  await nav('Projects').click();
  assert.equal(await settings.getByLabel('Title').count(), 1, 'the page stays until the change is saved or discarded');
  await settings.getByRole('button', { name: 'Save', exact: true }).click();
  assert.equal(await settings.locator('.save-bar').isVisible(), false);
  assert.equal(await settings.getByLabel('Title').inputValue(), 'Chief of everything');
  // A list is ordered, added to and removed from in place.
  await nav('Review criteria').click();
  // One thing set at several levels is one page: the company's, then under it the project's, chosen from a list.
  const level = (at: number) => settings.locator('.settings-section.level').nth(at);
  assert.deepEqual(await settings.locator('.settings-section.level h4').allInnerTexts(), ['Company', 'Project', 'Role']);
  await level(2).getByLabel('Role', { exact: true }).selectOption({ label: 'Coder' });
  assert.equal(await level(2).getByLabel('Short name 1').inputValue(), 'own-tests');
  assert.equal(await level(1).getByLabel('Short name 1').inputValue(), 'browser-test');
  await level(0).getByRole('button', { name: 'Add a criterion' }).click();
  await level(0).getByLabel('Short name 3').fill('tested');
  await level(0).getByRole('button', { name: 'Move 3 up' }).click();
  assert.equal(await level(0).getByLabel('Short name 2').inputValue(), 'tested');
  // Which project is shown is not changed while there is something to save.
  await level(1).getByLabel('Project', { exact: true }).selectOption({ label: 'Android' });
  assert.equal(await level(1).getByLabel('Short name 1').inputValue(), 'browser-test');
  await settings.getByRole('button', { name: 'Discard' }).click();
  assert.equal(await level(0).getByLabel('Short name 3').count(), 0);
  await shot('8-settings-criteria');
  await level(1).getByLabel('Project', { exact: true }).selectOption({ label: 'Android' });
  await level(1).getByText('None yet').or(level(1).getByRole('button', { name: 'Add a criterion' })).first().waitFor();
  assert.equal(await level(1).getByLabel('Short name 1').count(), 0);
  // Guidance has three: choosing a project shows its text and narrows the roles to its own.
  await nav('Guidance').click();
  assert.deepEqual(await settings.locator('.settings-section.level h4').allInnerTexts(), ['Company', 'Project', 'Role']);
  assert.equal(await level(1).getByLabel('Text').count(), 0, 'company-wide shows no project text');
  await level(1).getByLabel('Project', { exact: true }).selectOption({ label: 'Web client' });
  assert.match(await level(1).getByLabel('Text').inputValue(), /plain modules/);
  assert.deepEqual(await level(2).getByLabel('Role', { exact: true }).locator('option').allInnerTexts(), ['Epic lead', 'Coder', 'Designer']);
  await level(2).getByLabel('Text').fill('Changed for the role.');
  await level(1).getByLabel('Text').fill('Changed for the project.');
  await settings.getByRole('button', { name: 'Save', exact: true }).click();
  assert.equal(await settings.locator('.save-bar').isVisible(), false);
  assert.equal(await level(2).getByLabel('Text').inputValue(), 'Changed for the role.');
  await shot('8b-settings-guidance');
  // A long text has room: its box grows as it is written, and no further than leaves the page around it in sight.
  const wordy = page.locator('.settings textarea').first(), boxed = async () => (await wordy.boundingBox())!.height, short = await boxed(), text = await wordy.inputValue();
  await wordy.fill(text + '\nOne more line'.repeat(8));
  assert.ok(await boxed() > short + 100, `${short} then ${await boxed()}`);
  await wordy.fill(text + '\nOne more line'.repeat(200));
  assert.ok(await boxed() <= page.viewportSize()!.height * 0.65 + 1);
  await wordy.fill(text);
  // A thing added to a list is opened to be filled in; a name already taken is refused in place.
  await nav('Projects').click();
  await settings.getByRole('button', { name: 'New project' }).click();
  await settings.locator('.add-form').getByLabel('Name').fill('Server');
  await settings.locator('.add-form').getByRole('button', { name: 'New project' }).click();
  await settings.locator('.add-form [role=alert]', { hasText: 'taken' }).waitFor();
  await settings.locator('.add-form').getByLabel('Name').fill('Field kit');
  await settings.locator('.add-form').getByRole('button', { name: 'New project' }).click();
  assert.equal(await settings.getByLabel('Name', { exact: true }).inputValue(), 'Field kit');
  await settings.locator('.crumb').click();
  await settings.locator('.item-list .row', { hasText: 'Field kit' }).waitFor();
  // What cannot be undone asks first, in place.
  await nav('Access tokens').click();
  await settings.getByRole('button', { name: 'Revoke' }).first().click();
  await settings.getByText('Revoke this token? Whatever uses it stops working.').waitFor();
  await settings.getByRole('button', { name: 'Revoke' }).first().click();
  assert.equal(await settings.locator('.things tbody tr').count(), 1);
  await shot('9-settings-tokens');
  // A setting is found by what it is called, on whichever page it lives.
  await settings.getByLabel('Find a setting').fill('rebase');
  await settings.locator('.item-list .row', { hasText: 'Remind to rebase' }).filter({ hasText: 'Company › Pull requests and checks' }).click();
  assert.equal(await settings.locator('.setting.found .label').innerText(), 'Remind to rebase when behind by');
  await shot('10-settings-found');
  await nav('How it runs').click();
  await shot('11-settings-running');
  pass('settings pages are one kind of form: saved or discarded, listed, confirmed and found');

  // Back and forward, by mouse or keys, go through the settings pages visited, and nothing behind them moves.
  const behind = await picture(), press = (button: number) => settings.dispatchEvent('mouseup', { button, bubbles: true, cancelable: true });
  const titled = (title: string) => settings.locator('.pane-head h3').filter({ hasText: new RegExp(`^${title}$`) }).waitFor();
  await nav('Projects').click();
  await settings.locator('.item-list .row', { hasText: 'Field kit' }).click();
  await titled('Projects › Field kit');
  await press(3);
  await titled('Projects');
  await page.keyboard.press('Alt+ArrowLeft');
  await titled('How it runs');
  await press(4);
  await press(4);
  await titled('Projects › Field kit');
  await press(4);
  await titled('Projects › Field kit');
  // What is not saved is not lost to it.
  await settings.getByLabel('Name', { exact: true }).fill('Field kit 2');
  await press(3);
  await settings.locator('.save-bar.insist').waitFor();
  assert.equal(await settings.getByLabel('Name', { exact: true }).inputValue(), 'Field kit 2');
  await settings.getByRole('button', { name: 'Discard' }).click();
  await press(3);
  await titled('Projects');
  // A page gone to from there takes the place of those that were ahead.
  await nav('Appearance').click();
  await press(4);
  await titled('Appearance');
  await nav('How it runs').click();
  assert.equal(await picture(), behind);
  pass('back and forward go through the settings while they are open');
  // Nothing closes the settings while a change waits, and a reload brings it back where it was made.
  await nav('Guidance').click();
  await level(1).getByLabel('Project', { exact: true }).selectOption({ label: 'Android' });
  await level(1).getByLabel('Text').fill('Written for Android.');
  const waits = async (by: () => Promise<void>) => { await settings.locator('.save-bar').evaluate(bar => bar.classList.remove('insist')); await by(); await settings.locator('.save-bar.insist').waitFor(); assert.equal(await level(1).getByLabel('Text').inputValue(), 'Written for Android.'); };
  await waits(() => page.keyboard.press('Escape'));
  await waits(() => page.mouse.click(4, 4));
  await waits(() => settings.getByRole('button', { name: 'Close settings' }).click());
  await waits(() => page.keyboard.press('Control+k'));
  await page.reload();
  await settings.getByText('Your changes are still here, not saved yet').waitFor();
  assert.equal(await level(1).getByLabel('Project', { exact: true }).evaluate(node => (node as HTMLSelectElement).selectedOptions[0].text), 'Android');
  assert.equal(await level(1).getByLabel('Text').inputValue(), 'Written for Android.');
  await shot('8d-settings-after-reload');
  // Another window does not show it, and may have a change of its own: each keeps its own.
  const aside = await context.newPage(), others = aside.locator('.settings');
  await aside.goto(page.url());
  await aside.locator('.navigator .row').first().waitFor();
  assert.equal(await aside.locator('.overlay').count(), 0);
  await aside.keyboard.press('Control+,');
  await others.locator('nav').getByRole('button', { name: 'Guidance', exact: true }).click();
  await others.getByLabel('Heading').fill('Named in the other window');
  await page.reload();
  await settings.getByText('Your changes are still here').waitFor();
  assert.equal(await level(1).getByLabel('Text').inputValue(), 'Written for Android.');
  assert.notEqual(await settings.getByLabel('Heading').inputValue(), 'Named in the other window');
  await level(1).getByLabel('Text').fill('Written for Android, again.');
  await aside.reload();
  await others.getByText('Your changes are still here').waitFor();
  assert.equal(await others.getByLabel('Heading').inputValue(), 'Named in the other window');
  await others.getByRole('button', { name: 'Discard' }).click();
  await aside.close();
  await level(1).getByLabel('Text').fill('Written for Android.');
  // Where the same was changed meanwhile, that is said; where the project it was written for is gone, it is not put into another.
  const alter = (change: string) => page.evaluate(change => { const key = 'headcount:sample:settings', kept = JSON.parse(sessionStorage.getItem(key)!); if (change === 'was') kept.was['1.text'] = 'Another text'; else kept.picks[0] = 'gone'; sessionStorage.setItem(key, JSON.stringify(kept)); }, change);
  await alter('was');
  await page.reload();
  await settings.getByText('Somebody changed the same meanwhile').waitFor();
  assert.equal(await level(1).getByLabel('Text').inputValue(), 'Written for Android.');
  await settings.getByRole('button', { name: 'Discard' }).click();
  assert.notEqual(await level(1).getByLabel('Text').inputValue(), 'Written for Android.');
  await page.reload();
  await page.locator('.navigator .row').first().waitFor();
  assert.equal(await page.locator('.overlay').count(), 0);
  await page.keyboard.press('Control+,');
  await nav('Guidance').click();
  await level(1).getByLabel('Project', { exact: true }).selectOption({ label: 'Android' });
  await level(1).getByLabel('Text').fill('Written for Android.');
  await alter('picks');
  await page.reload();
  await nav('Guidance').and(settings.locator('[aria-current=true]')).waitFor();
  assert.equal(await settings.locator('.save-bar').isVisible(), false);
  assert.equal(await settings.locator('textarea').evaluateAll(all => all.some(node => (node as HTMLTextAreaElement).value === 'Written for Android.')), false);
  pass('changes of the settings wait through a press beside them, Escape and a reload');
  await nav('Appearance').click();
  await page.getByLabel('Theme').selectOption('midnight');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.overlay').count(), 0);
  await shot('6-dark');
  pass('search and settings open over the workspace and close back to it');

  // An agent's earlier session is read by choosing it in its Session face.
  await mode('Team');
  await row('Riley').click();
  const talk = page.locator('.view', { has: page.locator('.composer') }).first();
  await talk.getByRole('button', { name: 'Session', exact: true }).click();
  // The session before the one read is put above it on asking, each under a line that names it; the reader keeps their place,
  // and the heading names whichever session is in sight.
  const picked = talk.getByLabel('Session'), newest = await picked.inputValue();
  await talk.locator('.session .rested').waitFor();
  const whereWas = await talk.locator('.session .rested').evaluate(node => node.getBoundingClientRect().top);
  // Pressed where it stands: a pointer would first bring it into sight, and coming to the top reads that session by itself.
  await talk.getByRole('button', { name: /Show the session before this: S-\d+ · ended · imported/ }).evaluate(node => (node as HTMLButtonElement).click());
  await talk.locator('.session .said', { hasText: 'Carried over from the earlier session' }).waitFor();
  assert.deepEqual(await talk.locator('.session .session-start').evaluateAll(nodes => nodes.map(node => [node.dataset.session, node.children[1].textContent])),
    [[newest.replace('S-4', 'S-3'), 'The first session'], [newest, 'A new session']]);
  assert.ok(Math.abs(await talk.locator('.session .rested').evaluate(node => node.getBoundingClientRect().top) - whereWas) < 2, 'what was being read stays where it was');
  assert.equal(await talk.getByRole('button', { name: /Show the session before/ }).count(), 0, 'there is none before the first');
  await talk.locator('.view-body').evaluate(node => { node.scrollTop = 0; });
  await page.waitForFunction(([pick, want]) => (document.querySelectorAll('select.session-pick')[0] as HTMLSelectElement)?.value === want, [0, newest.replace('S-4', 'S-3')]);
  await shot('27a-sessions-stacked');
  await picked.selectOption(newest);
  await page.waitForFunction(want => (document.querySelectorAll('select.session-pick')[0] as HTMLSelectElement)?.value === want, newest);
  assert.equal(await talk.locator('.session .session-start').count(), 2, 'going to a session on the page keeps the page');
  pass('the session before stands above the one read, under a line of its own; the heading names the one in sight');
  // Steps stay folded and say what they were: a command by what it was for, an action in Headcount in words.
  const face = talk.locator('.session'), groups = face.locator('details.steps');
  assert.match(await groups.last().locator('> summary').innerText(), /Actions\s*1\s*Headcount/);
  assert.match(await groups.nth(3).locator('> summary').innerText(), /Actions\s*2\s*shell, Headcount/);
  await groups.nth(3).locator('> summary').click();
  const shell = groups.nth(3).locator('details.step.ran'), action = groups.nth(3).locator('details.step.ours');
  assert.match(await shell.locator('> summary').innerText(), /Run the layout tests\s*cd ui && npm test/);
  assert.match(await action.locator('> summary').innerText(), /Update ticket\s*T-431\s*The check is in and tested/);
  assert.equal(await action.locator('> summary .ref[data-address="ticket/T-431"]').count(), 1);
  await groups.nth(1).locator('> summary').click();
  await groups.nth(2).locator('> summary').click();
  await face.locator('details.step.filed .path').nth(1).waitFor();
  assert.deepEqual(await face.locator('details.step.filed .path').allInnerTexts(), ['src/web/core/workspace-layout.js', '/work/headcount-web/src/web/core/workspace-layout.js']);
  // A whole path can be shown in its folder where the app offers it, and one that is not there says so.
  const revealing = face.locator('details.step.filed .reveal');
  assert.equal(await revealing.count(), 1, 'part of a path leads nowhere');
  await face.locator('details.step.filed').nth(1).locator('> summary').hover();
  await revealing.click();
  await face.getByRole('button', { name: 'Not found' }).waitFor();
  assert.equal(await face.locator('details.step.filed[open]').count(), 0, 'the row stays folded');
  assert.match(await face.locator('.status-note').innerText(), /Running the layout tests\s*T-431/);
  // Words sent to someone, a line on where the work stands and the note left on stopping stand in the session itself, not among the steps.
  assert.match(await face.locator('.sent', { hasText: 'The layout check is in' }).first().innerText(), /→\s*@\w+(, @\w+)*\s*in\s*C-88[\s\S]*The layout check is in\. Saving on change is next/);
  // Notices are read apart: a post heard in a chat stands as a post, the rest as a list, and the words the company adds are left out.
  assert.match(await face.locator('.heard').first().innerText(), /←\s*@morgan\s*in\s*C-88:413\s*Planning\s*Good\. Does saving cost anything/);
  // Every other notice is a row of one list that stays folded until asked for, the notes the company adds among them.
  const notices = face.locator('details.notices');
  assert.match(await notices.locator('> summary').innerText(), /Notifications\s*3/);
  assert.equal(await face.getByText('has had no ticket activity').count(), 0);
  assert.equal(await face.getByText('Unread in group chats').count(), 0);
  await notices.locator('> summary').click();
  await notices.locator('.notice').first().waitFor();
  assert.deepEqual((await notices.locator('.notice-list > .notice').allInnerTexts()).map(text => text.replace(/\s+/g, ' ').trim()),
    ['T-437 "Cost view by project" has had no ticket activity for 24 hours.', 'C-91 Standup 4 unread, not addressed to it', 'C-92 Release [draft] 1 unread, not addressed to it']);
  assert.equal(await notices.locator('.notice .ref[data-address="chat/C-91"]').count(), 1);
  await notices.locator('details.notice > summary').click();
  await notices.locator('.notice-more', { hasText: 'Check with its assignee and record the next step.' }).waitFor();
  // A thread is told by a thick edge and a tint in its own tone.
  assert.equal(await face.locator('.threaded').first().evaluate(node => getComputedStyle(node).borderLeftWidth), '5px');
  assert.equal(await face.getByText('These are automated notices').count(), 0);
  // What is typed into the session stands across from what the agent says, as a turn of a talk, with who typed it.
  assert.match(await face.locator('.asked', { hasText: 'Push it' }).innerText(), /^@riley\s*Good\. Push it when the tests pass\.$/);
  assert.equal(await face.locator('.asked', { hasText: 'Push it' }).locator('strong').count(), 1);
  assert.equal(await face.locator('.asked', { hasText: 'T-431 is yours.' }).locator('.label').count(), 0);
  assert.equal(await face.getByText('Told', { exact: true }).count(), 0);
  // What is heard and sent in one chat shares a lane, another chat takes the next; pointing at one picks out its thread.
  const laneOf = (text: string) => face.locator('.threaded', { hasText: text }).evaluate(node => [...node.classList].find(name => name.startsWith('lane-')));
  const lanesOf = [await laneOf('The layout check is in'), await laneOf('Does saving cost anything'), await laneOf('No: it is one small value'), await laneOf('Unrelated: can you look')];
  assert.ok(lanesOf[0] === lanesOf[1] && lanesOf[1] === lanesOf[2] && lanesOf[3] !== lanesOf[0] && lanesOf.every(lane => /^lane-\d$/.test(lane!)), 'one chat keeps one lane and another takes another: ' + lanesOf);
  await face.locator('.heard', { hasText: 'Does saving cost anything' }).hover();
  assert.deepEqual(await face.locator('.threaded.same').evaluateAll(nodes => nodes.map(node => node.dataset.thread)), ['C-88', 'C-88', 'C-88', 'C-88', 'C-88']);
  // What waits for the agent stands after the record, faint; what it has taken that the record lacks stands in full, and both join their thread.
  assert.deepEqual(await face.locator('.arriving > *').evaluateAll(nodes => nodes.map(node => [node.className.split(' ')[0], node.classList.contains('waiting')])),
    [['heard', false], ['arriving-line', false], ['notice', true], ['heard', true]]);
  assert.equal(await face.locator('.sent strong', { hasText: 'Saving on change' }).count(), 1);
  assert.match(await face.locator('.rested').innerText(), /Rested: waiting on\s*@morgan\s*Pushed the layout check; waiting on the review\./);
  assert.equal(await face.getByText('mcp__harness__').count(), 0);
  // A command is coloured by its parts, and a long result keeps where it was scrolled to when the session is drawn again.
  await shell.locator('> summary').click();
  await shell.locator('pre.command').waitFor();
  assert.deepEqual(await shell.locator('pre.command span').evaluateAll(spans => spans.map(span => span.className + ' ' + span.textContent).slice(0, 4)), ['sh-command cd', 'sh-operator &&', 'sh-command npm', 'sh-operator 2>&1']);
  const output = shell.locator('pre.result');
  await output.evaluate(node => { node.scrollTop = 300; });
  await action.locator('> summary').click();
  await action.locator('.fields dt', { hasText: 'now' }).waitFor();
  assert.equal(await shell.locator('pre.result').evaluate(node => node.scrollTop), 300);
  // What the agent said stands in the session, one under the other; nothing of a session leaves its place on the page.
  const words = await face.locator('.said').evaluateAll(nodes => nodes.map(node => { const { top, bottom } = node.getBoundingClientRect(); return { top, bottom }; }));
  assert.ok(words.length > 1 && words.every((one, at) => at === 0 || one.top >= words[at - 1].bottom), 'the words of the agent follow each other');
  assert.deepEqual(await face.evaluate(node => [...node.querySelectorAll('*')].filter(one => getComputedStyle(one).position === 'fixed').map(one => one.className)), []);
  await shot('28-session-steps');
  pass('steps say what they were; what was sent stands in the session; a long result keeps its place');
  await talk.getByLabel('Session').selectOption((await talk.getByLabel('Session').locator('option', { hasText: 'imported' }).getAttribute('value'))!);
  await talk.locator('.session .said', { hasText: 'Carried over from the earlier session' }).waitFor();
  // A handover asked of the agent is an act with a row of its own, not words typed to it; the standing words on how to write a brief are left out.
  assert.match(await talk.locator('.session .handover.asked > .label').innerText(), /Handover asked by\s*@manu\s*to\s*Opus 5\.5 on Claude Max · work/);
  assert.equal((await talk.locator('.session .handover.asked .prose').innerText()).trim(), 'The context is nearly full.');
  assert.equal(await talk.locator('.session').getByText('Write a brief for your successor').count(), 0);
  // A script one program wrote says how many actions it ran; those stand under it, and what one of them sent stands in the session.
  const scripted = talk.locator('.session details.steps', { hasText: 'script' }).first();
  assert.match(await scripted.locator('> summary').innerText(), /Actions\s*2\s*script, shell/);
  await scripted.locator('> summary').click();
  assert.match(await scripted.locator('details.step.script > summary').innerText(), /Script\s*ran 2 actions, shown after it/);
  assert.equal(await scripted.locator('details.step.ran.of-script > summary code').innerText(), 'npm test');
  await talk.locator('.session .sent', { hasText: 'The port clash is fixed.' }).waitFor();
  // The heading that chooses the session stays put while the session scrolls under it.
  const gap = () => talk.locator('.session-line').evaluate(node => { const body = node.closest('.view-body')!; body.scrollTop = 1e6; return [node.getBoundingClientRect().top - body.getBoundingClientRect().top, body.scrollTop]; });
  assert.equal(await talk.locator('.session-line').evaluate(node => getComputedStyle(node).position), 'sticky');
  assert.ok(Math.abs((await gap())[0]) < 1, 'the heading stands against the top of what scrolls: ' + await gap());
  await shot('27-earlier-session');
  // Someone at the end is not moved by a redraw that adds nothing, though the wheel stopped a pixel short; what is added is followed.
  assert.deepEqual(await page.evaluate(async () => {
    const { keepPlace } = await import(new URL('/app/ui/scroll.js', location.href).href);
    const box = document.createElement('div'), content = document.createElement('div');
    box.style.cssText = 'position:fixed;top:0;height:300px;width:200px;overflow:auto'; content.style.height = '900px';
    box.append(content); document.body.append(box);
    const place = keepPlace(box), left = () => box.scrollHeight - box.clientHeight - box.scrollTop, settled = () => new Promise(done => setTimeout(done, 60)), seen: number[] = [];
    place.toEnd(); seen.push(left());
    box.scrollTop -= 1; await settled(); place.change(() => {}); await settled(); seen.push(left());
    place.change(() => { content.style.height = '1200px'; }); await settled(); seen.push(left());
    place.stop(); box.remove();
    return seen;
  }), [0, 1, 0]);
  // Going elsewhere and back finds the session still chosen, not the chat.
  await row('Ada').click();
  await page.locator('button[aria-label="Back"]:not([disabled])').first().click();
  await talk.locator('.session-line').waitFor();
  assert.equal(await talk.getByRole('button', { name: 'Session', exact: true }).getAttribute('aria-pressed'), 'true');
  await talk.locator('.session details.steps:not([open])').first().waitFor();
  // Ctrl+F finds in the view in use: what matches is counted and marked, also inside a fold that was never opened,
  // and going to one opens the fold that holds it.
  const marked = (name: string) => page.evaluate(which => (CSS as any).highlights.get(which)?.size ?? 0, name);
  const holderOpen = () => page.evaluate(() => { const [range] = (CSS as any).highlights.get('find-current') ?? []; return !!range && !range.startContainer.parentElement.closest('details:not([open])'); });
  await talk.locator('.session .said').last().click();
  await page.keyboard.press('Control+f');
  const find = page.locator('.find-bar');
  await find.getByLabel('Find in this view').fill('NPM TEST');
  await find.locator('.find-count', { hasText: /^1 of \d+$/ }).waitFor();
  assert.equal(await marked('find-current'), 1);
  assert.equal(await holderOpen(), true);
  // Going up to a match can read the session before in above it. The reader stays on the words they were on, whatever
  // number those now have.
  const standsIn = () => page.evaluate(() => { const [range] = (CSS as any).highlights.get('find-current') ?? []; return range?.startContainer.parentElement?.closest('[data-key]')?.dataset.key ?? null; });
  const counted = async () => (await find.locator('.find-count').innerText()).split(' of ').map(Number);
  const stoodIn = await page.evaluate(() => {
    const field = document.querySelector('.find-bar input') as HTMLInputElement;
    field.value = 'the'; field.dispatchEvent(new Event('input', { bubbles: true }));
    const [range] = (CSS as any).highlights.get('find-current');
    return range.startContainer.parentElement.closest('[data-key]').dataset.key as string;
  });
  // Whether the match itself lies near enough to the top to ask for it depends on how it is laid out, so the view is taken
  // there, and again where the folds still opening moved it away.
  const sessionsShown = await talk.locator('.view-body').evaluate(async node => {
    const shown = () => document.querySelectorAll('.session .session-start').length;
    for (let tries = 0; shown() < 2 && tries < 100; tries++) {
      node.scrollTop = 0; node.dispatchEvent(new Event('scroll'));
      await new Promise(done => setTimeout(done, 100));
    }
    return shown();
  });
  assert.ok(sessionsShown >= 2, 'at the top, the session before was not read in; sessions shown: ' + sessionsShown);
  await page.waitForFunction(() => { const marks = [...(CSS as any).highlights.get('find')]; return marks.length > 1 && marks.every((range: Range) => range.startContainer.nodeType === 3 && range.startContainer.isConnected) && marks[0].startContainer.parentElement.closest('.session-start, [data-key]').compareDocumentPosition(document.querySelectorAll('.session .session-start')[1]) & Node.DOCUMENT_POSITION_FOLLOWING; });
  assert.equal(await standsIn(), stoodIn);
  const [first, all] = await counted();
  assert.ok(all >= 2, 'a common word is found more than once: ' + all);
  assert.equal(await marked('find'), all);
  await page.keyboard.press('Enter');
  await find.locator('.find-count', { hasText: first + 1 + ' of ' + all }).waitFor();
  assert.equal(await holderOpen(), true);
  await page.keyboard.press('Shift+Enter');
  await find.locator('.find-count', { hasText: first + ' of ' + all }).waitFor();
  // The browser's keys for the next match go on in the same search, wherever the reader is, and the browser's own stays away.
  await page.evaluate(() => { (window as any).left = []; addEventListener('keydown', event => { if (!event.defaultPrevented) (window as any).left.push(event.key); }); });
  await talk.locator('.session .said').last().click();
  for (const [key, at] of [['F3', first + 1], ['Shift+F3', first], ['Control+g', first + 1], ['Control+Shift+G', first]] as const) {
    await page.keyboard.press(key);
    await find.locator('.find-count', { hasText: at + ' of ' + all }).waitFor();
  }
  assert.deepEqual(await page.evaluate(() => (window as any).left.filter((key: string) => !['Shift', 'Control'].includes(key))), []);
  await find.getByLabel('Find in this view').fill('no such words anywhere');
  await find.locator('.find-count', { hasText: 'None' }).waitFor();
  assert.equal(await marked('find'), 0);
  await find.getByLabel('Find in this view').fill('npm test');
  await find.locator('.find-count', { hasText: /^1 of \d+$/ }).waitFor();
  await shot('29-find');
  // Asked for again it is the same bar; Esc puts it away with its marks.
  await page.keyboard.press('Control+f');
  assert.equal(await page.locator('.find-bar').count(), 1);
  await page.keyboard.press('Escape');
  await find.waitFor({ state: 'detached' });
  assert.equal(await marked('find'), 0);
  await page.keyboard.press('F3');
  await find.getByLabel('Find in this view').waitFor();
  await page.keyboard.press('Escape');
  await talk.getByRole('button', { name: 'Chat', exact: true }).click();
  // The same in a chat.
  await talk.locator('.message').first().waitFor();
  const word = (await talk.locator('.message .prose').first().innerText()).trim().split(/\s+/)[0];
  await page.keyboard.press('Control+f');
  await find.getByLabel('Find in this view').fill(word);
  await find.locator('.find-count', { hasText: /^1 of \d+$/ }).waitFor();
  assert.ok(await marked('find') >= 1);
  await page.keyboard.press('Escape');
  await find.waitFor({ state: 'detached' });
  pass('an earlier session of an agent is read by choosing it; words are found in a session and in a chat');

  // A link to one post of a chat opens the chat with that post marked.
  await mode('Knowledge');
  await row('How we deploy').click();
  await page.locator('.ref[data-post="412"]').first().click();
  await page.locator('.message.pointed', { hasText: 'It does.' }).waitFor();
  assert.equal(await page.locator('.message.pointed').count(), 1);
  // A post from before what the chat shows is read with those around it, and a line parts them from the latest.
  await page.locator('.view:visible .ref[data-post="207"]').first().click();
  await page.locator('.message.pointed', { hasText: 'An older post, from before what is shown.' }).waitFor();
  assert.equal(await page.locator('.view:visible .messages .between').count(), 1);
  assert.equal(await page.locator('.view:visible .message.pointed').count(), 1);
  pass('a link to a post of a chat marks that post');

  // Those who have retired are listed under a heading of their own, shut until asked for.
  await mode('Team');
  const village = page.locator('.navigator .retired-row');
  assert.equal(await village.getAttribute('aria-expanded'), 'false');
  assert.equal(await page.locator('.navigator .row.person[data-address="chat/@olaf"]').count(), 0);
  await village.click();
  await page.locator('.navigator .row.person[data-address="chat/@olaf"]').getByText('Finished 2 h ago').waitFor();
  await shot('26-retired');
  // An agent is retired from the menu of its row, after asking; one with work in hand is refused, and why is said.
  const leave = page.locator('.leave');
  await row('Abel').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Retire Abel…' }).click();
  assert.equal(await leave.getByRole('button', { name: 'Cancel' }).evaluate(node => node === document.activeElement), true);
  await leave.getByRole('button', { name: 'Retire', exact: true }).click();
  await leave.getByRole('alert').getByText(/still holds T-456/).waitFor();
  await leave.getByRole('button', { name: 'Cancel' }).click();
  await row('Kira').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Retire Kira…' }).click();
  await leave.getByRole('button', { name: 'Retire', exact: true }).click();
  await page.locator('.navigator .row.person[data-address="chat/@kira"]').getByText('Retired by a person just now').waitFor();
  // One who has retired is brought back from the same menu, and is on the team again.
  const kira = page.locator('.navigator .row.person[data-address="chat/@kira"]');
  await kira.click({ button: 'right' });
  assert.equal(await page.getByRole('menuitem', { name: 'Retire Kira…' }).count(), 0);
  await page.getByRole('menuitem', { name: 'Restore Kira…' }).click();
  await leave.getByRole('button', { name: 'Restore', exact: true }).click();
  await kira.getByText('Restored just now').waitFor();
  await kira.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Retire Kira…' }).click();
  await leave.getByRole('button', { name: 'Retire', exact: true }).click();
  await kira.getByText('Retired by a person just now').waitFor();
  // Or deleted with their records.
  await kira.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Delete Kira…' }).click();
  await leave.getByRole('button', { name: 'Delete for good' }).click();
  await page.locator('.navigator .row.person[data-address="chat/@kira"]').waitFor({ state: 'detached' });
  await village.click();
  pass('those who have retired are listed apart; an agent is retired, restored and deleted from its row');

  // A session is brought into a pool: what is held shows at once, and a spinner turns while newer ones are read.
  await mode('Team');
  await page.locator('.navigator .pool-row', { hasText: 'Coder' }).getByRole('button', { name: 'Add an agent to Coder' }).click();
  await page.locator('.pool-form').getByRole('button', { name: 'Import a session…' }).click();
  const bring = page.getByRole('dialog', { name: 'Import a session into Coder' });
  const offered = bring.locator('.import-row'), turning = bring.getByRole('img', { name: 'Loading newer sessions' });
  await bring.getByLabel('Account').selectOption('openai');
  await offered.nth(2).waitFor();
  assert.equal(await turning.isVisible(), true);
  assert.equal(await offered.count(), 3);
  await offered.filter({ hasText: 'Sketch the billing export' }).click();
  await bring.getByText('D:/Code/billing').last().waitFor();
  await shot('24-import-refreshing');
  // The newer list arrives: the spinner stops and the choice is kept.
  await offered.nth(3).waitFor();
  await turning.waitFor({ state: 'hidden' });
  assert.equal(await offered.filter({ hasText: 'Sketch the billing export' }).getAttribute('aria-selected'), 'true');
  await bring.getByLabel('Search sessions').fill('sign-in');
  await offered.filter({ hasText: 'Sketch' }).waitFor({ state: 'detached' });
  assert.deepEqual(await offered.locator('.title').allTextContents(), ['Rework the sign-in form']);
  await bring.getByLabel('Search sessions').fill('');
  await offered.nth(3).waitFor();
  // Nothing is brought in until a session is chosen, the folder agreed and a name given.
  const bringIn = bring.getByRole('button', { name: 'Import', exact: true });
  await offered.filter({ hasText: 'Notes on the migration' }).click();
  await bring.getByText('The agent will start in its own home.').waitFor();
  assert.equal(await bringIn.isDisabled(), true);
  await bring.getByLabel('What to call the new agent').fill('Ada');
  assert.equal(await bringIn.isDisabled(), true);
  await bring.getByRole('checkbox').check();
  // A refusal is said in the form, which stays as it was.
  await bringIn.click();
  await bring.getByRole('alert').filter({ hasText: /taken/ }).waitFor();
  assert.equal(await offered.filter({ hasText: 'Notes on the migration' }).getAttribute('aria-selected'), 'true');
  await bring.getByLabel('What to call the new agent').fill('Imp One');
  await shot('25-import-chosen');
  await bringIn.click();
  await bring.waitFor({ state: 'detached' });
  await row('Imp One').waitFor();
  // The new agent opens in the workspace. The sample forgets it on a reload, so its tab is closed again.
  await tab('Imp One').locator('button').click();
  await mode('Knowledge');
  pass('a session is brought into a pool, from what is held while newer ones are read');
  assert.notEqual(before, '');

  // The layout and the choices come back after a reload.
  const kept = await picture();
  await page.reload();
  await page.locator('.tab').first().waitFor();
  assert.equal(await picture(), kept);
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'midnight');
  assert.equal(await page.locator('.rail-button[aria-pressed="true"]').getAttribute('aria-label'), 'Knowledge');
  pass('the layout, mode and theme survive a reload');

  assert.deepEqual(problems, []);
} finally {
  await browser.close();
  files.close();
}
