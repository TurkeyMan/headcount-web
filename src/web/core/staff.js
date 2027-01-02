/** The words for what a member is doing and what they wait on, and the rules for names the server accepts. */
import { ago } from './format.js';

export const STATE_LABEL = { retired: 'finished', held: 'waiting for limit', working: 'working', queued: 'starting', needs_input: 'needs input', stopped: 'stopped', sleeping: 'asleep', failed: 'failed', human: 'human', paused: 'paused', pausing: 'pausing' };

/** How a wait reads between the person waited on and the record: "@sam to decide D-4". */
export const WAIT_WHY = { decision: 'to decide', assistance: 'to help with', review: 'reviewing', signoff: 'to sign off', worker: 'working on', question: 'to reply in' };

/** Why the host could not start an agent, until a session starts. */
export const startLine = e => e.reason + (e.at ? ` (${ago(e.at)})` : '');

/** An agent's own rest note. */
export const restLine = r => `${r.category}${r.on ? ' on ' + r.on : ''}${r.reason ? ': ' + r.reason : ''}`;

/** The handle a display name suggests: lower-case ASCII letters, digits, "-" and "_", at most 40 characters. */
export function handleFromName(name) {
  return name.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-').replace(/^[-_]+/, '').slice(0, 40).replace(/[-_]+$/, '');
}
