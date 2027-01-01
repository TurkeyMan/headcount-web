// A pull request as the page knows it: its name by repository, and what the server's three answers come to.
import assert from 'node:assert/strict';
import { answered, followed, lacks, pullId, pullLabel, pullName, pullShape } from '../../src/web/app/live/pull.js';

// Two of one number in two repositories are two pull requests.
assert.equal(pullId('https://github.com/acme/app/pull/7'), 'acme/app#7');
assert.equal(pullId('https://github.com/acme/app/pull/7/'), 'acme/app#7');
assert.notEqual(pullId('https://github.com/acme/app/pull/7'), pullId('https://github.com/acme/site/pull/7'));
assert.notEqual(pullId('https://github.com/acme/app/pull/7'), pullId('https://github.com/other/app/pull/7'));
// What is no pull request's address is its own name, and has no repository.
for (const odd of ['https://github.com/acme/app/issues/7', 'https://example.com/acme/app/pull/7', 'https://github.com/acme/app/pull/x', 'http://github.com/acme/app/pull/7', 'https://github.com/acme/app/pull/7/files']) {
  assert.equal(pullId(odd), odd);
  assert.deepEqual(pullName(pullId(odd)), { repo: null, number: null });
  assert.equal(pullLabel(pullId(odd)), odd);
}
assert.equal(pullId(undefined), 'undefined');
assert.deepEqual(pullName('acme/app#7'), { repo: 'acme/app', number: '7' });
assert.equal(pullLabel('acme/app#7'), 'app#7');

// A server from before it had such a thing to ask says so in these words; any other refusal is a refusal.
assert.equal(lacks(new Error('No such tool: pr_get')), true);
assert.equal(lacks(new Error('no such tool: forge_ci_runs')), true);
for (const other of ['No such toolbox', 'GitHub rate limited this read. Try again later.', 'This pull request is not linked to a live ticket', '']) assert.equal(lacks(new Error(other)), false, other);
assert.equal(lacks(undefined), false);

// A read of GitHub that failed or was not finished comes as an answer that says so: it tells nothing, and is said as a refusal.
assert.deepEqual(answered({ runs: [] }), { value: { runs: [] } });
assert.deepEqual(answered({ status: 'ready', pull_request: {} }), { value: { status: 'ready', pull_request: {} } });
assert.deepEqual(answered({ status: 'failed', error: 'GitHub rate limited this read. Try again later.' }), { refused: 'GitHub rate limited this read. Try again later.' });
assert.deepEqual(answered({ status: 'failed' }), { refused: 'GitHub did not answer.' });
assert.deepEqual(answered({ status: 'pending', operation: 7 }), { refused: 'GitHub took too long to answer. Read again in a moment.' });
assert.deepEqual(answered(null), { value: null });

// A read of GitHub is followed by its number until the server says how it went.
{
  const clock = { at: 0, waits: [] }, timed = { wait: async ms => { clock.waits.push(ms); clock.at += ms; }, now: () => clock.at };
  const server = answers => { const asked = []; return { asked, how: async operation => { asked.push(operation); return answers.shift(); } }; };
  const begun = { repository: 'acme/app', operation: 12, status: 'pending', next: 'Words for an agent.' };
  // An answer that is whole already is the answer: nothing more is asked.
  let later = server([]);
  assert.deepEqual(await followed(Promise.resolve({ runs: [] }), later.how, timed), { runs: [] });
  assert.deepEqual([later.asked, clock.waits], [[], []]);
  // Pending, pending, ready: asked by the number first given, soon at first and then each second.
  later = server([{ status: 'pending', operation: 12 }, { status: 'pending' }, { status: 'ready', pull_request: { title: 'T' } }]);
  assert.deepEqual(await followed(Promise.resolve(begun), later.how, timed), { status: 'ready', pull_request: { title: 'T' } });
  assert.deepEqual([later.asked, clock.waits], [[12, 12, 12], [500, 1000, 1000]]);
  // A read that failed ends it, and is said in the server's words.
  later = server([{ status: 'failed', error: 'GitHub rate limited this read. Try again later.' }]);
  assert.deepEqual(answered(await followed(Promise.resolve(begun), later.how, timed)), { refused: 'GitHub rate limited this read. Try again later.' });
  // One that never ends is given up after a minute and a half, and said to have taken too long.
  clock.at = 0; clock.waits = [];
  later = server(Array.from({ length: 200 }, () => ({ status: 'pending' })));
  assert.deepEqual(answered(await followed(Promise.resolve(begun), later.how, timed)), { refused: 'GitHub took too long to answer. Read again in a moment.' });
  assert.deepEqual([later.asked.length, clock.at], [91, 90_500]);
  // Once nobody waits for it, it is asked after no more.
  const left = new AbortController();
  later = server([{ status: 'pending' }, { status: 'pending' }, { status: 'ready', runs: [] }]);
  assert.deepEqual(await followed(Promise.resolve(begun), async operation => { left.abort(); return later.how(operation); }, { ...timed, signal: left.signal }), { status: 'pending' });
  assert.deepEqual(later.asked, [12]);
  // No number to ask by: nothing can be followed. What the server refuses while asked is thrown as it was.
  later = server([]);
  assert.deepEqual(await followed(Promise.resolve({ status: 'pending' }), later.how, timed), { status: 'pending' });
  assert.deepEqual(later.asked, []);
  await assert.rejects(followed(Promise.resolve(begun), async () => { throw new Error('This repository is not linked to a project.'); }, timed), /not linked/);
  await assert.rejects(followed(Promise.reject(new Error('No such tool: pr_get')), later.how, timed), /No such tool/);
}

// Nothing told: every part is null, and nothing is said to be refused.
assert.deepEqual(pullShape({}), { state: null, about: null, checks: null, talk: null, refused: { about: null, checks: null, talk: null } });
// A refusal is kept in the server's words, part by part.
assert.deepEqual(pullShape({ about: { refused: 'GitHub rate limited this read. Try again later.' }, checks: null, talk: { refused: 'Not linked to a live ticket' } }).refused,
  { about: 'GitHub rate limited this read. Try again later.', checks: null, talk: 'Not linked to a live ticket' });

const about = pull => ({ value: { pull_request: pull } }), runs = (...list) => ({ value: { runs: list } });
const run = (status, conclusion = null, more = {}) => ({ workflow: 'CI', status, conclusion, url: 'https://github.com/acme/app/actions/runs/1', ...more });

// The state, from what GitHub says now.
const states = [
  [{ state: 'open', draft: false }, [], 'open'],
  [{ state: 'open', draft: true }, [run('completed', 'failure')], 'draft'],
  [{ state: 'open', draft: false }, [run('completed', 'success'), run('completed', 'failure')], 'failed'],
  [{ state: 'open', draft: false }, [run('completed', 'timed_out')], 'failed'],
  [{ state: 'open', draft: false }, [run('in_progress')], 'open'],
  [{ state: 'OPEN', draft: false }, [], 'open'],
  [{ state: 'closed' }, [run('completed', 'failure')], 'closed'],
  [{ state: 'closed', merged_at: '2026-12-30T10:00:00Z' }, [], 'merged'],
  [{ state: 'merged' }, [], 'merged'],
  [{ state: 'open', merged: true }, [], 'merged'],
  [{ state: 'something else' }, [], null],
  [{}, [], null],
];
for (const [pull, checks, state] of states) assert.equal(pullShape({ about: about(pull), checks: runs(...checks) }).state, state, JSON.stringify([pull, checks]));
// Without the first answer, the second one's own word of the pull request counts.
assert.equal(pullShape({ checks: { value: { runs: [], pull_request: { state: 'open', draft: true } } } }).state, 'draft');
assert.equal(pullShape({ checks: { value: { runs: [run('completed', 'failure')], pull_request: { state: 'open', draft: false } } } }).state, 'failed');
assert.equal(pullShape({ checks: { value: { runs: [] } } }).state, null);

// The runs of checks, each in one word.
const words = [['completed', 'success', 'passed'], ['completed', 'failure', 'failed'], ['completed', 'timed_out', 'failed'], ['completed', 'startup_failure', 'failed'], ['completed', 'cancelled', 'cancelled'],
  ['completed', 'skipped', 'skipped'], ['completed', 'neutral', 'neutral'], ['completed', 'action_required', 'waits for someone'], ['completed', 'stale', 'out of date'], ['completed', 'made_up_word', 'made up word'],
  ['completed', null, 'done'], ['in_progress', null, 'running'], ['queued', null, 'waiting'], ['pending', null, 'waiting'], ['waiting', null, 'waiting'], ['requested', null, 'waiting'], [undefined, undefined, 'waiting']];
for (const [status, conclusion, state] of words) assert.equal(pullShape({ checks: runs(run(status, conclusion)) }).checks[0].state, state, `${status} ${conclusion}`);
assert.deepEqual(pullShape({ checks: runs(run('completed', 'success')) }).checks, [{ name: 'CI', url: 'https://github.com/acme/app/actions/runs/1', state: 'passed' }]);
// A run with no name is still a run; an address that is no https address is not followed.
assert.deepEqual(pullShape({ checks: runs({ status: 'completed', conclusion: 'success', url: 'javascript:alert(1)' }) }).checks, [{ name: 'Checks', url: null, state: 'passed' }]);
assert.deepEqual(pullShape({ checks: runs() }).checks, []);
assert.equal(pullShape({ checks: { value: { runs: 'none' } } }).checks, null);

// What it says of itself.
const whole = pullShape({ about: about({ title: 'Add <b>bold</b>', author: 'ada', body: 'Body with <script>alert(1)</script>', state: 'open', draft: false, head_branch: 'ada/change', base: 'main', mergeable: false,
  commits: 2, changed_files: 3, additions: 40, deletions: 0, labels: ['client', { name: 'bug' }, 7], requested_reviewers: ['quinn', { login: 'riley' }], created_at: '2026-12-30T09:00:00Z' }) });
assert.deepEqual(whole.about, { title: 'Add <b>bold</b>', by: 'ada', body: 'Body with <script>alert(1)</script>', branch: 'ada/change', base: 'main', conflicts: true, commits: 2, files: 3, added: 40, removed: 0,
  labels: ['client', 'bug'], reviewers: ['quinn', 'riley'], opened: '2026-12-30T09:00:00Z', merged: null });
// Whether it conflicts: yes, no, or not known yet. Nothing but true and false counts as an answer.
for (const [mergeable, conflicts] of [[true, false], [false, true], [null, null], [undefined, null], ['true', null], [0, null]]) assert.equal(pullShape({ about: about({ state: 'open', mergeable }) }).about.conflicts, conflicts, String(mergeable));
// What is missing or of the wrong kind is left empty, never invented.
assert.deepEqual(pullShape({ about: about({ state: 'open', title: 5, commits: '2', labels: 'none' }) }).about,
  { title: '', by: '', body: '', branch: '', base: '', conflicts: null, commits: null, files: null, added: null, removed: null, labels: [], reviewers: [], opened: null, merged: null });
assert.deepEqual(pullShape({ about: about({ state: 'closed', merged_at: '2026-12-31T10:00:00Z', merged_by: 'riley' }) }).about.merged, { at: '2026-12-31T10:00:00Z', by: 'riley' });
assert.equal(pullShape({ about: { value: {} } }).about, null);

// What was said of it.
const item = (more) => ({ author: 'quinn', body: 'Words', created_at: '2026-12-30T10:00:00Z', url: 'https://github.com/acme/app/pull/7#x', ...more });
const talk = pullShape({ talk: { value: { observed_at: '2026-12-30T12:00:00Z',
  reviews: [item({ review_id: 1, state: 'APPROVED' }), item({ review_id: 2, state: 'CHANGES_REQUESTED', created_at: '2026-12-30T09:00:00Z' }), item({ review_id: 3, state: 'COMMENTED', body: '  ' }),
    item({ review_id: 4, state: 'COMMENTED', body: 'A word' }), item({ review_id: 5, state: 'PENDING' }), item({ review_id: 6, state: 'DISMISSED' }), item({ review_id: 7, state: 'MADE_UP' })],
  conversation: [item({ comment_id: 10, created_at: '2026-12-30T11:00:00Z', posted_by_headcount: true })],
  inline: [item({ comment_id: 11, path: 'src/a.js', line: 4, created_at: '2026-12-30T08:00:00Z' }), item({ comment_id: 12, path: 'src/b.js', line: null }), item({ comment_id: 13, url: 'javascript:alert(1)' })],
  threads: [{ is_resolved: true, comment_ids: [11] }, { is_resolved: false, comment_ids: [12] }] } } }).talk;
assert.deepEqual(talk.reviews.map(review => review.verdict), ['approved', 'asked for changes', 'commented', 'dismissed'], 'an empty comment, a draft and an unknown state are left out');
assert.deepEqual(talk.reviews[0], { by: 'quinn', says: 'Words', at: '2026-12-30T10:00:00Z', url: 'https://github.com/acme/app/pull/7#x', ours: false, verdict: 'approved' });
assert.deepEqual(talk.comments.map(comment => [comment.at, comment.where, comment.settled, comment.ours, comment.url]), [
  ['2026-12-30T08:00:00Z', 'src/a.js:4', true, false, 'https://github.com/acme/app/pull/7#x'],
  ['2026-12-30T10:00:00Z', 'src/b.js', false, false, 'https://github.com/acme/app/pull/7#x'],
  ['2026-12-30T10:00:00Z', null, null, false, null],
  ['2026-12-30T11:00:00Z', null, null, true, 'https://github.com/acme/app/pull/7#x']], 'comments on lines and on the whole, in the order they were made');
assert.equal(talk.read, '2026-12-30T12:00:00Z');
assert.deepEqual(pullShape({ talk: { value: { reviews: 'none' } } }).talk, { reviews: [], comments: [], read: null });
assert.equal(pullShape({ talk: { value: { reviews: [{ state: 'APPROVED' }] } } }).talk.reviews[0].by, 'someone');
