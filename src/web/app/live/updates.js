// The settings page that brings the server to another version. The server fetches or takes the version and puts it beside
// the one it runs; it changes over when it is restarted. A person does both, or lets the server do both by itself. A
// version is then on trial for a minute, and the one before it comes back by itself if it fails.
import { ago, when } from '../../core/format.js';
import { within } from '../../core/session.js';
import { el } from '../ui/dom.js';
import { createStore } from '../ui/store.js';

const HOUR = 3_600_000, NEWS_MS = 10 * 60_000;
/** How long to wait for an answer: to a reading, to a change, to a file, which has to be sent first, and to a restart. */
const READ_MS = 8_000, CHANGE_MS = 15_000, FILE_MS = 20 * 60_000, RESTART_MS = 10_000;
/** A server that still answers as before this long after it was asked to restart is not doing it, whatever it said. */
const UNDONE_MS = 60_000;
/** Whether a request failed because nobody was there to answer, as while the server restarts. */
const gone = error => !error.status || [502, 503, 504].includes(error.status);

/**
 * ask(path, body, signal): asks the server with a POST and gives its answer. What it refuses is thrown, with the `status` it
 * answered. A body that is an ArrayBuffer is sent as it is. Even reading is a POST: a browser says only then which page asks,
 * and the server wants to know.
 */
export function updatesPage(ask, clock = () => Date.now()) {
  // now: what the server last said. sending: the change it has not answered yet. next: the version it is being restarted into,
  // { to, since, silent }. kept: one that has just passed its trial. failed: what
  // went wrong with the last change. away: since when the server does not answer, though nobody here asked it to restart.
  let now = null, sending = null, next = null, kept = null, failed = null, offered = null, looked = 0, asked = 0, latest = 0, away = null;
  const news = createStore(null);
  const day = iso => new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  /** What the server does when a new version is out. One that does not know of this does not say. */
  const MODES = [{ value: 'install', label: 'Install it and restart' }, { value: 'tell', label: 'Say so here' }, { value: 'off', label: 'Do not look for one' }];
  /**
   * The version the server will restart into by itself. It plans that up to a minute after the version is in place, and when no
   * agent is working it restarts in the same moment, so `restart` may never be seen.
   */
  const planned = () => now?.restart?.version ?? (now?.automatic === 'install' && now.staged || null);
  const idle = () => !now.doing && !now.trying && !next && !away;
  const newsNow = () => !now?.service || now.trying || next || away ? null : planned() ? `The server will restart into version ${planned()}`
    : now.staged ? `Version ${now.staged} of the server is ready` : now.latest?.newer ? `Version ${now.latest.version} of the server is out` : null;
  /** Asks, and takes in the state the server answers with, unless a later question was answered first. */
  async function tell(path, body, ms) {
    const mine = ++asked, said = await within(ms, signal => ask(path, body, signal));
    if (mine > latest) { latest = mine; heard(said); }
  }
  /** Changes something, one thing at a time. */
  const change = (what, ms = CHANGE_MS) => async body => {
    if (sending || next) return;
    sending = what; kept = failed = null;
    try { await tell('/api/serve/update/' + what, await body ?? {}, ms); }
    catch (error) { failed = error.message; }
    finally { sending = null; }
  };

  function heard(said) {
    // A version that was planned may be past its trial by the time the server is heard of again.
    const trial = now?.trying ? now.version : away ? planned() : null;
    now = said; away = null;
    if (trial && !now.trying) kept = now.version === trial ? trial : null;
    // The restart is over once the version runs, or was given up; until then the server may still be the one that is to stop.
    if (next && !now.staged && (now.version === next.to || now.rejected === next.to)) {
      if (!now.trying && now.version === next.to) kept = next.to;
      next = null;
    }
    news.set(newsNow());
  }
  async function load() {
    const waiting = now && (sending || !idle() || planned());
    try { await tell('/api/serve/update', {}, READ_MS); }
    catch (error) {
      if (!gone(error) || !waiting) throw error;
      if (next) next.silent = true; else { away ??= clock(); news.set(newsNow()); }
      return;
    }
    if (next) {
      next.silent = false;
      if (now.staged && clock() - next.since > UNDONE_MS) { next = null; failed = `The server has not restarted. It still runs version ${now.version}.`; }
    }
    // Whoever opens this wants to know what there is. A server that cannot find out says so on the page.
    if (idle() && !sending && !failed && !now.staged && clock() - Math.max(looked, Date.parse(now.checked_at) || 0) > HOUR) { looked = clock(); await change('check')(); }
  }
  /** Changes what the server does by itself. Going back to a person's hand also calls off a restart it had planned. */
  async function setMode(mode) {
    if (sending || next) throw new Error('Something else is under way. Try again in a moment.');
    await change('automatic')({ mode });
    if (failed) { const why = failed; failed = null; throw new Error(why); }
  }
  /** Restarts. The answer may be lost with the server that gives it, so what became of it is read from the server afterwards. */
  async function restart() {
    if (sending || next) return;
    const mine = next = { to: now.staged, since: clock(), silent: false };
    kept = failed = null;
    try { await within(RESTART_MS, signal => ask('/api/serve/restart', { dry_run: false }, signal)); }
    catch (error) { if (!gone(error) && next === mine) { next = null; failed = error.message; } }
  }
  /** What a restart would stop, as a question. */
  async function mayRestart() {
    const working = (await within(RESTART_MS, signal => ask('/api/serve/restart', { dry_run: true }, signal))).interrupted.length;
    return working ? `Restart now? ${working === 1 ? '1 agent is' : working + ' agents are'} working, and will be stopped and started again.` : 'Restart now? No agent is working.';
  }

  function sections() {
    const { version, latest } = now, disabled = Boolean(sending), minutes = Math.floor((clock() - (next?.since ?? away)) / 60_000);
    const spaced = parts => parts.filter(Boolean).flatMap((part, at) => at ? [' · ', part] : [part]);
    const running = { key: 'version', label: `Version ${version} ${away ? 'was' : 'is'} running` }, fields = [running];
    if (now.trying) running.help = `It is on trial, and kept once it has answered for a minute.${now.previous ? ` If it fails, version ${now.previous} comes back.` : ''}`;
    else running.help = spaced([kept === version ? 'It has passed its trial and is kept' : null, latest?.version === version ? 'It is the latest' : null, now.checked_at ? 'Looked for a newer one ' + ago(now.checked_at) : null]);
    Object.assign(running, next || away || now.doing ? { kind: 'info' } : { kind: 'action', button: 'Look again', disabled, run: () => change('check')() });
    if (next) fields.push({ key: 'doing', label: `Restarting into version ${next.to}`, kind: 'info', value: 'Restarting…',
      help: next.silent && minutes >= 2 ? `No answer for ${minutes} minutes. It may still be bringing its databases up to date.` : 'Nothing else works until it is back. You can close this and come back.' });
    else if (away) fields.push({ key: 'away', label: 'The server does not answer', kind: 'info', value: 'Waiting…', alert: true,
      help: spaced([planned() ? `It was to restart into version ${planned()}, and may be doing that` : null, minutes >= 2 ? `No answer for ${minutes} minutes` : null, 'This goes on by itself once it is back']) });
    else if (now.doing) fields.push({ key: 'doing', label: now.doing, kind: 'info', value: 'Working…' });
    else {
      if (!now.staged && now.rejected) fields.push({ key: 'rejected', label: `Version ${now.rejected} was given up`, kind: 'info', help: `It did not work when it was tried, so version ${version} came back.` });
      if (failed ?? now.error) fields.push({ key: 'error', label: failed ?? now.error, kind: 'info', alert: true });
      if (!now.trying && latest?.newer && latest.version !== now.staged) fields.push({ key: 'install', label: `Version ${latest.version} is out`, kind: 'action', button: 'Install', primary: true, disabled, run: () => change('install')({ version: latest.version }),
        help: spaced([latest.published_at ? 'Released ' + day(latest.published_at) : null, latest.page?.startsWith('https://') ? el('a', { class: 'link', href: latest.page, target: '_blank', rel: 'noreferrer' }, 'What is new') : null, 'Nothing stops until you restart the server']) });
    }
    return [{ fields },
      ...(idle() && now.staged ? [{ title: `Version ${now.staged} is ready`, about: (planned() ? `The server restarts into it by itself as soon as no agent is working${now.restart ? `, and ${when(now.restart.at_latest)} at the latest` : ''}.` : 'It runs once the server is restarted.') + ' It is on trial for a minute then, and if it fails the version before it comes back by itself.',
        fields: [{ key: 'restart', label: planned() ? 'Restart the server now' : 'Restart the server', help: 'Everyone is without it for a moment.', kind: 'action', button: 'Restart', primary: true, disabled, confirm: mayRestart, keep: 'Not now', run: restart },
          ...(planned() ? [{ key: 'hold', label: 'Restart it yourself, later', help: 'From then on the server only says when a new version is out.', kind: 'action', button: 'Do not restart by itself', disabled, run: () => setMode('tell') }] : [])] }] : []),
      ...(idle() && now.automatic ? [{ title: 'By itself', fields: [{ key: 'automatic', label: 'When a new version is out', kind: 'choice', options: MODES,
        help: 'The server looks every few hours. To change over it restarts, when no agent is working, or after a while if one always is. A version that fails is taken out again and not tried twice.' }] }] : []),
      ...(idle() ? [{ title: 'Another version', fields: [
        { key: 'file', label: 'Install from a file', help: 'The archive of a version, made for the system the server runs on.', ...(sending === 'upload' ? { kind: 'info', value: 'Sending…' }
          : { kind: 'action', button: 'Choose a file…', disabled, file: '.gz,.tgz,.zip', run: file => change('upload', FILE_MS)(file.arrayBuffer()) }) },
        ...(now.previous ? [{ key: 'back', label: `Go back to version ${now.previous}`, help: 'It runs after the next restart. Your companies stay as they are now.', kind: 'action', button: 'Go back', disabled, run: () => change('back')() }] : [])] }] : [])];
  }

  const page = { id: 'updates', scope: 'Server', title: 'Updates', about: 'Which version of the server runs, and changing to another.', load,
    values: () => now?.automatic ? { automatic: now.automatic } : {},
    save: ({ automatic }) => setMode(automatic),
    /** What someone who runs the server would want to know without opening the page: `says` holds a line, or null. look() reads it again. */
    news: {
      every: NEWS_MS,
      says: news,
      async look() { const first = !offered; if (await page.offered() && !first && !sending && !next) await tell('/api/serve/update', {}, READ_MS).catch(() => {}); },
    },
    /** Only a server run by its service can change its version. An older one does not know the question. */
    offered: () => offered ??= within(READ_MS, signal => ask('/api/serve/update', {}, signal)).then(said => { if (said.service && !now) heard(said); return Boolean(said.service); }).catch(() => { offered = null; return false; }),
    /** While something is under way it is read again after this long. */
    again: () => next || away ? 2000 : sending || now?.doing ? 1000 : now?.trying ? 3000 : planned() ? 5000 : null,
    sections: () => now ? sections() : [] };
  return page;
}
