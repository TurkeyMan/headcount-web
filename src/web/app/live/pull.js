// A pull request as the server tells of it. Every word in its answers comes from GitHub: names and bodies are kept as
// text, and nothing here is taken as an address of this page.

const ADDRESS = /^https:\/\/github\.com\/([^/\s]+)\/([^/\s]+)\/pull\/(\d+)\/?$/;

/**
 * What a pull request is known by here, from its address: "owner/name#12". Two of the same number in two repositories
 * are two pull requests. An address that is no pull request's is its own name.
 */
export function pullId(url) {
  const [, owner, name, number] = ADDRESS.exec(url ?? '') ?? [];
  return number ? `${owner}/${name}#${number}` : String(url);
}
/** The repository and number in such a name: { repo: "owner/name", number: "12" }; for any other name, neither. */
export function pullName(id) {
  const [, repo, number] = /^([^/\s]+\/[^/\s#]+)#(\d+)$/.exec(id) ?? [];
  return { repo: repo ?? null, number: number ?? null };
}
/** What to call it where the server gave no name: the repository's own name and the number. */
export const pullLabel = id => { const { repo, number } = pullName(id); return repo ? `${repo.split('/')[1]}#${number}` : id; };

const text = value => typeof value === 'string' ? value : '';
const count = value => Number.isFinite(value) ? value : null;
const names = list => Array.isArray(list) ? list.map(one => text(typeof one === 'string' ? one : one?.name ?? one?.login)).filter(Boolean) : [];

/** The state a pull request is in, from what GitHub says of it now. */
function stateOf(pull, checks) {
  const state = text(pull?.state).toLowerCase();
  if (pull?.merged_at || pull?.merged === true || state === 'merged') return 'merged';
  if (state === 'closed') return 'closed';
  if (state !== 'open') return null;
  return pull.draft ? 'draft' : checks?.some(check => check.state === 'failed') ? 'failed' : 'open';
}

const CONCLUDED = { success: 'passed', failure: 'failed', timed_out: 'failed', startup_failure: 'failed', cancelled: 'cancelled', skipped: 'skipped', neutral: 'neutral',
  action_required: 'waits for someone', stale: 'out of date' };
/** One run of checks: { name, state, url }. State: passed, failed, running, waiting, or GitHub's own word for anything else. */
function checkOf(run) {
  const status = text(run?.status), concluded = text(run?.conclusion);
  return { name: text(run?.workflow) || text(run?.name) || 'Checks', url: text(run?.url).startsWith('https://') ? run.url : null,
    state: status === 'completed' || concluded ? CONCLUDED[concluded] ?? (concluded.replaceAll('_', ' ') || 'done') : status === 'in_progress' ? 'running' : 'waiting' };
}

const REVIEWED = { APPROVED: 'approved', CHANGES_REQUESTED: 'asked for changes', COMMENTED: 'commented', DISMISSED: 'dismissed' };
const said = (item, more) => ({ by: text(item.author) || 'someone', says: text(item.body), at: text(item.created_at) || null, url: text(item.url).startsWith('https://') ? item.url : null,
  ours: item.posted_by_headcount === true, ...more });

/** Whether an answer is a server saying it has no such thing to ask, as one from before it had. */
export const lacks = error => /^No such tool\b/i.test(error?.message ?? '');

/**
 * A read of GitHub, followed to its end. The server does not keep a page waiting: it answers { status: 'pending',
 * operation }, the number of a read it has begun, and `how(operation)` asks how that went. It is asked about once a
 * second, for a minute and a half at most: the server gives a read half a minute, and it may first wait behind
 * others. After that, or once `signal` says nobody waits any more, the last answer stands, still pending.
 */
export async function followed(first, how, { every = 1000, within = 90_000, signal = null, wait = ms => new Promise(done => setTimeout(done, ms)), now = Date.now } = {}) {
  let value = await first, asked = 0;
  const operation = value?.operation, until = now() + within;
  while (value?.status === 'pending' && Number.isInteger(operation) && now() < until && !signal?.aborted) {
    await wait(asked++ ? every : every / 2);
    if (!signal?.aborted) value = await how(operation);
  }
  return value;
}

/**
 * One of the server's answers as pullShape takes it: { value }, or { refused: "why" }. A read of GitHub that failed, or
 * that never finished, comes as an answer too, with a `status` saying so: neither tells anything.
 */
export const answered = value => value?.status === 'failed' ? { refused: text(value.error) || 'GitHub did not answer.' }
  : value?.status === 'pending' ? { refused: 'GitHub took too long to answer. Read again in a moment.' } : { value };

/**
 * What a pull request's tab shows, from the server's three answers. Each of `about`, `checks` and `talk` is
 * { value } as the server gave it, { refused: "why" }, or null where the server has no such thing to ask.
 *
 * Gives { state, about, checks, talk, refused: { about, checks, talk } }: a part is null where nothing was told, and
 * `refused` then says why, or null where the server cannot tell such a thing at all.
 *   about:  { title, by, body, branch, base, conflicts: true | false | null, commits, files, added, removed, labels, reviewers, opened, merged: { at, by } | null }
 *   checks: [{ name, state, url }]
 *   talk:   { reviews: [{ by, says, at, url, ours, verdict }], comments: [{ by, says, at, url, ours, where, settled }], read }
 */
export function pullShape({ about = null, checks = null, talk = null }) {
  const pull = about?.value?.pull_request ?? null, runs = checks?.value?.runs, heard = talk?.value ?? null;
  const ran = Array.isArray(runs) ? runs.map(checkOf) : null;
  const threads = new Map();
  for (const thread of Array.isArray(heard?.threads) ? heard.threads : []) for (const id of thread.comment_ids ?? []) threads.set(id, thread);
  const list = kind => Array.isArray(heard?.[kind]) ? heard[kind] : [];
  return {
    state: stateOf(pull, ran) ?? stateOf(checks?.value?.pull_request, ran),
    about: pull && {
      title: text(pull.title), by: text(pull.author), body: text(pull.body), branch: text(pull.head_branch), base: text(pull.base),
      conflicts: pull.mergeable === true ? false : pull.mergeable === false ? true : null,
      commits: count(pull.commits), files: count(pull.changed_files), added: count(pull.additions), removed: count(pull.deletions),
      labels: names(pull.labels), reviewers: names(pull.requested_reviewers), opened: text(pull.created_at) || null,
      merged: pull.merged_at ? { at: text(pull.merged_at), by: text(pull.merged_by) } : null },
    checks: ran,
    talk: heard && {
      // An empty "commented" review only wraps comments on lines, which are listed themselves; a pending one is its writer's draft.
      reviews: list('reviews').filter(review => REVIEWED[review.state] && (review.state !== 'COMMENTED' || text(review.body).trim())).map(review => said(review, { verdict: REVIEWED[review.state] })),
      comments: [...list('conversation').map(comment => said(comment, { where: null, settled: null })),
        ...list('inline').map(comment => said(comment, { where: text(comment.path) ? comment.path + (comment.line ? ':' + comment.line : '') : null, settled: threads.get(comment.comment_id)?.is_resolved ?? null }))]
        .sort((a, b) => String(a.at).localeCompare(String(b.at))),
      read: text(heard.observed_at) || null },
    refused: { about: about?.refused ?? null, checks: checks?.refused ?? null, talk: talk?.refused ?? null },
  };
}
