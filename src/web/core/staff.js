/** The words for what a member is doing and what they wait on, and the rules for names the server accepts. */
import { ago } from './format.js';

export const STATE_LABEL = { retired: 'finished', held: 'waiting for limit', working: 'working', queued: 'starting', needs_input: 'needs input', stopped: 'stopped', sleeping: 'asleep', failed: 'failed', human: 'human', paused: 'paused', pausing: 'pausing' };

/** One sentence per state. `retired_admin` is a retirement a person chose from the menu. */
export const STATE_HELP = {
  retired: 'Retired worker: a direct message, human or manager mention, or follow-up assignment starts a fresh session',
  retired_admin: 'Retired by a person from the menu: messages, mentions and assignments no longer start a session',
  paused: 'Paused by a person: nothing of theirs runs and notices wait until they are resumed',
  pausing: 'Paused: finishing the turn in progress, then waits until resumed',
  held: 'Paused: its account reached a usage limit. Resumes by itself when the limit resets',
  working: 'Working now',
  queued: 'About to start a turn',
  needs_input: 'Waiting on a decision it asked for',
  stopped: 'Stopped after its last turn; wakes on the next message or notice',
  sleeping: 'Asleep: nothing for a long while, or no session yet',
  failed: 'Last session failed',
  human: 'Human',
};

/** How a wait reads between the person waited on and the record: "@sam to decide D-4". */
export const WAIT_WHY = { decision: 'to decide', assistance: 'to help with', review: 'reviewing', signoff: 'to sign off', worker: 'working on', question: 'to reply in' };

/** True when a member waits on someone, left a rest note, or could not be started. */
export const waits = p => (p.waiting || []).length > 0 || !!p.rest || !!p.start_error;

/** Why the host could not start an agent, until a session starts. */
export const startLine = e => e.reason + (e.at ? ` (${ago(e.at)})` : '');

/** An agent's own rest note. */
export const restLine = r => `${r.category}${r.on ? ' on ' + r.on : ''}${r.reason ? ': ' + r.reason : ''}`;

/** Everything a member waits on, in one line; empty when nothing is recorded. */
export const waitSummary = p => [
  (p.waiting || []).length ? 'Waiting on ' + p.waiting.map(w => `${w.who} ${WAIT_WHY[w.why]} ${w.ref}`).join('; ') : '',
  p.rest ? 'Says: ' + restLine(p.rest) : '',
  p.start_error ? 'Cannot start: ' + startLine(p.start_error) : '',
].filter(Boolean).join(' · ');

/** The handle a display name suggests: lower-case ASCII letters, digits, "-" and "_", at most 40 characters. */
export function handleFromName(name) {
  return name.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-').replace(/^[-_]+/, '').slice(0, 40).replace(/[-_]+$/, '');
}

/** The name of a reasoning effort level as shown to people. */
export const effortLabel = level => level === 'xhigh' ? 'Extra high' : level.charAt(0).toUpperCase() + level.slice(1);
