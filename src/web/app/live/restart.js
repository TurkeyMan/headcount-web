// Restarting the server from its settings. It is away for a while then, and what became of it is read from it afterwards.
import { within } from '../../core/session.js';

const RESTART_MS = 10_000;
/** A server that still answers as before this long after it was asked to restart is not doing it, whatever it said. */
export const UNDONE_MS = 60_000;
/** Whether a request failed because nobody was there to answer, as while the server restarts. */
export const gone = error => !error.status || [502, 503, 504].includes(error.status);

/** What a restart would stop, as a question. */
export async function mayRestart(ask) {
  const working = (await within(RESTART_MS, signal => ask('/api/serve/restart', { dry_run: true }, signal))).interrupted.length;
  return working ? `Restart now? ${working === 1 ? '1 agent is' : working + ' agents are'} working, and will be stopped and started again.` : 'Restart now? No agent is working.';
}

/** Restarts, and throws where that was refused. An answer may be lost with the server that gives it, which is no refusal. */
export async function restart(ask) {
  try { await within(RESTART_MS, signal => ask('/api/serve/restart', { dry_run: false }, signal)); }
  catch (error) { if (!gone(error)) throw error; }
}
