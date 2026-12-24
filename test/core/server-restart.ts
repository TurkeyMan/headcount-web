// What the updates page makes of a restart that does not come, with the time and the server's answers played.
import assert from 'node:assert/strict';
import { updatesPage } from '../../src/web/app/live/updates.js';

const pass = (name: string) => console.log('PASS ' + name);
const ready = { service: true, version: '0.1.0', trying: false, staged: '0.2.0', previous: null, rejected: null, doing: null, error: null, checked_at: new Date(0).toISOString(), latest: null };

/** The page with version 0.2.0 ready, once the restart into it was asked for and `answer` came. */
async function restarted(answer: () => unknown) {
  const server = { said: { ...ready } as Record<string, unknown>, away: false, now: 0, restarts: 0 };
  const page = updatesPage(async (path: string) => {
    if (path.endsWith('/restart')) { server.restarts++; return answer(); }
    if (server.away) throw new TypeError('Failed to fetch');
    return server.said;
  }, () => server.now);
  const field = (key: string): any => page.sections().flatMap((section: any) => section.fields).find((one: any) => one.key === key);
  const at = async (seconds: number) => { server.now = seconds * 1000; await page.load(); };
  await page.load();
  await field('restart').run();
  return { server, page, field, at };
}

for (const [how, answer] of [['acknowledged', () => ({ interrupted: [], queued: [] })], ['left unanswered', () => { throw new TypeError('Failed to fetch'); }]] as const) {
  const { server, page, field, at } = await restarted(answer);
  await at(59);
  assert.equal(field('doing').label, 'Restarting into version 0.2.0');
  assert.equal(field('restart'), undefined);
  await at(61);
  assert.equal(field('error').label, 'The server has not restarted. It still runs version 0.1.0.');
  assert.deepEqual([field('doing'), page.again()], [undefined, null]);
  assert.deepEqual(['restart', 'version', 'file'].map(key => [field(key).kind, field(key).disabled]), Array(3).fill(['action', false]));
  await field('restart').run();
  assert.equal(server.restarts, 2);
  assert.deepEqual([field('doing').label, field('error')], ['Restarting into version 0.2.0', undefined], 'it can be asked for again');
  pass(`a restart that was ${how} and does not come is given up after a minute`);
}

// One whose server is away for longer is waited for: it may be bringing its databases up to date.
const { server, page, field, at } = await restarted(() => ({ interrupted: [], queued: [] }));
server.away = true;
await at(300);
assert.match(field('doing').help, /^No answer for 5 minutes/);
assert.equal(page.again(), 2000);
Object.assign(server, { away: false, said: { ...ready, version: '0.2.0', staged: null, trying: true, previous: '0.1.0' } });
await at(302);
assert.match(field('version').help, /^It is on trial/);
pass('a server that is away is waited for');
