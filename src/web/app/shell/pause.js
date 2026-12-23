// Pausing one agent and letting it carry on, from its menu. What it is told, and what waits for it meanwhile, is the
// server's to do.
import { sayRefused } from '../ui/overlay.js';

/**
 * The entries of an agent's menu that pause it. company.pause(handle, paused, { now }) does it; `now` stops a turn that
 * does not end by itself, and is offered only while one is still ending. A refusal is shown.
 */
export function pauseItems(company, person) {
  const act = (label, failed, ...how) => ({ label, async run() { try { await company.pause(person.handle, ...how); } catch (error) { sayRefused(failed, error.message); } } });
  const paused = person.state === 'paused' || person.state === 'pausing';
  return [paused ? act(`Resume ${person.name}`, `${person.name} was not resumed`, false) : act(`Pause ${person.name}`, `${person.name} was not paused`, true),
    person.state === 'pausing' ? act(`Stop ${person.name} now`, `${person.name} was not stopped`, true, { now: true }) : null].filter(Boolean);
}
