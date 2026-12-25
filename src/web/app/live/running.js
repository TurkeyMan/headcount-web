// The settings page of what the server is run with. The server keeps it in a file, says of each setting what it does, where
// its value comes from and when a change of it counts, and takes most changes up while it runs. What it lets nobody change
// from afar, as it names programs and folders of its computer, is shown apart.
import { within } from '../../core/session.js';
import { UNDONE_MS, gone, mayRestart, restart } from './restart.js';

const PATH = '/api/serve/settings', READ_MS = 8_000, SAVE_MS = 15_000;
/**
 * What the settings are called here and what they do, in the order they are shown. The server's own words are for whoever
 * writes the file; they stand where this page has none. One it has not heard of is called by its key.
 */
const GROUPS = [
  ['Agents', {
    max_agents: ['Agents working at once', 'In all companies together. Those beyond it wait for a free place.'],
    paused: ['Start with all agents paused', 'Nobody works after a start until someone resumes them.'],
    account: ['Usual account', 'What an agent runs on where nothing names an account.'],
    model: ['Usual Claude model', 'What Claude agents run on where nothing names a model.'],
    codex_model: ['Usual Codex model', 'What Codex agents run on where nothing names a model.'],
    codex_network: ['Network for Codex agents', 'Whether they may reach the network.'],
    codex_windows_sandbox: ['Codex sandbox on Windows', 'How Codex confines its agents there.'] }],
  ['Reaching the server', {
    port: ['Port', 'Where the server answers on its computer.'],
    web_port: ['Port of the web client', 'With one, these pages have a port of their own, and the other port shows none.'],
    public_origin: ['Public address', 'The https address people reach the server by from elsewhere. With one, the server shows no pages itself and answers only those who sign in.'],
    allowed_origins: ['Other pages that may connect', 'The exact addresses of pages kept elsewhere, with commas between them.'],
    remember_days: ['A sign-in is remembered for', 'Holds for those who sign in from then on.'] }],
  ['Finding out what is slow', {
    log_requests: ['Report every request', 'The server\'s log then says what each one cost.'],
    slow_sql_ms: ['Report slow database statements', 'The log then names those that take this long or longer.'] }]];
const FILE_ONLY = { serve_home: ['Home of the server'], web_dir: ['Folder of the web client'], auth_db: ['Sign-in database'], forge_token_store: ['Store of GitHub tokens'], mirror_root: ['Repository mirrors'],
  worker_workdirs: ['Folders every agent may write in'], codex_bin: ['Codex program'], agy_bin: ['Antigravity program'], codex_sandbox: ['Codex sandbox'], agent_isolation: ['Agents kept to their own folders'], agent_readable: ['Folders every agent may read'] };
const KNOWN = new Map(Object.entries(Object.assign({}, ...GROUPS.map(([, known]) => known), FILE_ONLY)));
const UNITS = { slow_sql_ms: 'ms', remember_days: 'days' };
const FROM = { file: 'From the settings file', environment: 'From the environment', 'command line': 'From the command line', default: 'Default' };
const TAKES = { now: 'A change counts at once.', turn: 'A change counts from each agent\'s next turn.', restart: 'A change counts after a restart.' };
/** Once one of these was changed, the server is found elsewhere. */
const PLACES = ['port', 'web_port', 'public_origin'];

const labelOf = key => KNOWN.get(key)?.[0] ?? key.replaceAll('_', ' ').replace(/^./, first => first.toUpperCase());
const ended = text => text.replace(/[^.!?]$/, '$&.');
const isOn = text => /^(?:true|yes|on|1)$/i.test(text ?? '');
const listed = names => names.length < 2 ? names.join('') : names.slice(0, -1).join(', ') + ' and ' + names.at(-1);

/** ask(path, body, signal): asks the server with a POST and gives its answer, as for updatesPage. here: the origin of this page. */
export function runningPage(ask, { clock = () => Date.now(), here = globalThis.location?.origin } = {}) {
  // now: what the server last said. next: the restart that is under way, { since, silent, moves }. failed: why the last one did not come about.
  let now = null, next = null, failed = null, offered = null;
  const read = () => within(READ_MS, signal => ask(PATH, {}, signal));
  /** What the server told, where it did. One that cannot be read says as little as none, and is taken as if none came. */
  const told = said => { if (!Array.isArray(said?.settings)) throw new Error('The server\'s answer could not be read.'); return said; };
  /** Whether the file says something the server has not started with yet. It may have been changed there by hand. */
  const waits = one => one.restart_needed === true;
  const waiting = () => now.fault ? [] : now.settings.filter(waits);
  /** What a control shows: what is set, or nothing where the server goes by something else. A switch has no such place, and shows what holds. */
  const shown = one => one.kind === 'toggle' ? isOn(one.saved ?? one.value ?? one.default) : one.saved ?? '';
  const values = () => Object.fromEntries((now?.fault ? [] : now?.settings ?? []).filter(one => one.editable).map(one => [one.key, shown(one)]));

  async function load() {
    let said;
    try { said = told(await read()); }
    catch (error) {
      if (!next || !gone(error)) throw error;
      next.silent = true;
      return;
    }
    now = said;
    if (!next) return;
    next.silent = false;
    if (!now.restart_needed) next = null;
    else if (clock() - next.since > UNDONE_MS) { next = null; failed = 'The server has not restarted.'; }
  }
  /** Whether a switch goes back to the default the server still runs with. It is taken out of the file then, so nothing waits for a restart. */
  const undone = (key, value) => { const one = now.settings.find(one => one.key === key); return one.kind === 'toggle' && one.from === 'default' && value === isOn(one.default); };
  /** Saves what was changed. An emptied field takes the setting out of the file, so that the server goes by its default again. */
  async function save(given) {
    const before = values(), changes = {};
    for (const [key, value] of Object.entries(given)) if (value !== before[key]) changes[key] = value === '' || undone(key, value) ? null : String(value).trim();
    const allowed = text => String(text ?? '').split(',').map(one => one.trim());
    if ('allowed_origins' in changes && allowed(now.settings.find(one => one.key === 'allowed_origins').value).includes(here) && !allowed(changes.allowed_origins).includes(here))
      throw new Error(`this page is at ${here}, and could not connect any more.`);
    try { now = told(await within(SAVE_MS, signal => ask(PATH, { changes }, signal))); failed = null; }
    catch (error) {
      if (gone(error)) throw Object.assign(new Error('No clear answer came, so this may have been saved. Saving again does no harm.'), { unsaved: Object.keys(given) });
      // The server names a setting by its key, in quotes or as it is.
      throw Object.assign(new Error(error.message.replace(/"(\w+)"|\b(\w+_\w+)\b/g, (all, quoted, plain) => KNOWN.has(quoted ?? plain) ? `"${labelOf(quoted ?? plain)}"` : all)), { status: error.status });
    }
  }
  async function restartNow() {
    const mine = next = { since: clock(), silent: false, moves: waiting().some(one => PLACES.includes(one.key)) };
    failed = null;
    try { await restart(ask); } catch (error) { if (next === mine) { next = null; failed = error.message; } }
  }

  function field(one) {
    const { key, value } = one, does = KNOWN.get(key)?.[1] ?? ended((one.about ?? '').replace(/^./, first => first.toUpperCase()));
    const base = { key, label: labelOf(key), help: does }, rest = value ?? one.default, from = rest === null && one.saved === null ? null : FROM[one.from] ?? one.from;
    // What the command line says may not be told; then the default is not what holds.
    const inWords = one.from === 'command line' && value === null ? '' : rest === null ? 'Not set' : one.kind === 'toggle' ? isOn(rest) ? 'On' : 'Off' : rest;
    if (!one.editable || now.fault) return { ...base, kind: 'info', value: inWords, source: waits(one) ? `After a restart: ${one.saved ?? one.default ?? 'not set'}` : from, help: one.from === 'command line' && one.why_not ? `${does} ${one.why_not}` : does };
    const inUse = `In use now: ${rest === null ? 'none' : inWords}`;
    return { ...base, help: `${does} ${TAKES[one.takes] ?? ''}`.trim(),
      source: waits(one) ? `Waits for a restart. ${inUse}` : one.saved !== null && one.saved !== value ? `Not taken up. ${inUse}` : from,
      ...(one.kind === 'toggle' ? { kind: 'toggle' }
        : one.kind === 'choice' ? { kind: 'choice', options: [{ value: '', label: `${(one.from === 'environment' ? value : one.default) ?? 'none'} (${one.from === 'environment' ? 'from the environment' : 'default'})` }, ...(one.choices ?? [])] }
          : { kind: one.kind === 'number' ? 'number' : 'text', min: one.least, max: one.most, unit: UNITS[key], placeholder: (one.from === 'environment' ? value : one.default) ?? (one.kind === 'number' ? '' : 'Not set') }) };
  }
  function sections() {
    const settings = new Map(now.settings.map(one => [one.key, one])), top = [], groups = [];
    if (next) return [{ fields: [{ key: 'doing', label: 'The server restarts', kind: 'info', value: 'Restarting…',
      help: next.moves ? 'It answers at another address once it is back. Open it there.'
        : next.silent && clock() - next.since > 2 * 60_000 ? `No answer for ${Math.floor((clock() - next.since) / 60_000)} minutes. It may still be starting.` : 'Nothing else works until it is back. You can close this and come back.' }] }];
    if (failed) top.push({ key: 'failed', label: failed, kind: 'info', alert: true });
    if (now.fault) top.push({ key: 'fault', label: 'The settings file has an error', kind: 'info', alert: true, help: `${ended(now.fault)} Nothing can be changed here until that is put right in the file.` });
    const held = waiting();
    if (held.length) top.push({ key: 'restart', label: `${listed(held.map(one => `“${labelOf(one.key)}”`))} ${held.length === 1 ? 'waits' : 'wait'} for a restart`, kind: 'action', button: 'Restart', primary: true, confirm: () => mayRestart(ask), keep: 'Not now', run: restartNow,
      help: held.some(one => PLACES.includes(one.key)) ? 'The server answers at another address then, so you will have to open it there.' : 'Everyone is without the server for a moment.' });
    const take = keys => keys.flatMap(key => { const one = settings.get(key); settings.delete(key); return one ? [field(one)] : []; });
    for (const [title, known] of GROUPS) { const fields = take(Object.keys(known)); if (fields.length) groups.push({ title, fields }); }
    const fileOnly = take([...settings.values()].filter(one => !one.editable).map(one => one.key)), others = take([...settings.keys()]);
    return [...(top.length ? [{ fields: top }] : []), ...groups, ...(others.length ? [{ title: 'More', fields: others }] : []),
      ...(fileOnly.length ? [{ title: 'Changed on the server\'s computer only', about: 'These name programs and folders there, or keep agents from them. They are changed in the settings file.', fields: fileOnly }] : [])];
  }

  return { id: 'running', scope: 'Server', title: 'How it runs',
    get about() { return 'What the server is run with, for every company on it.' + (now?.file ? ` It is kept in ${now.file}, where it can be changed too.` : ''); },
    load, values, save,
    /** Only a server that can change its settings while it runs tells of them this way. */
    offered: () => offered ??= read().then(said => { const has = Array.isArray(said.settings); if (has) now ??= said; return has; }).catch(() => { offered = null; return false; }),
    /** Whether the limit of agents working at once can be changed here, as the server says now. */
    mayRaise: () => read().then(said => !said.fault && told(said).settings.some(one => one.key === 'max_agents' && one.editable)).catch(() => false),
    again: () => next ? 2000 : null,
    sections: () => now ? sections() : [] };
}
