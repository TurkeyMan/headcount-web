// A workspace kept through the one update that gives a server its ID.
//
// A server from before servers had IDs is known by its address, and a company by its number there. With its first ID the
// server signs everyone out, and what a device kept for its address stays there for good: an address says who is there
// now, not who was there before (see place.js). So the person carries it across themselves. Before the update, signed in
// to the old server, they keep a copy: what is open, what was read, how it looks, and what was typed and not sent. It
// is sealed with a code that is shown once and kept nowhere. After the update and a new sign-in they say that the server
// is the same one, and give the code. Only then is anything of the copy shown, and only what this sign-in may open.
//
// The copy holds no sign-in, no setting of a server and no change whose outcome is not known. Bringing it back adds and
// never takes away: what was kept for the address stays there, and what the new place has already wins.
import * as L from './workspace-layout.js';

const KEPT = 'headcount:kept:', ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ', ROUNDS = 210_000;
const bytes = text => new TextEncoder().encode(text);
const unbase64 = ({ atob }, text) => Uint8Array.from(atob(text), letter => letter.charCodeAt(0));
// In pieces: a long copy is more than one call takes.
function base64({ btoa }, buffer) {
  const all = new Uint8Array(buffer);
  let text = '';
  for (let at = 0; at < all.length; at += 0x8000) text += String.fromCharCode(...all.subarray(at, at + 0x8000));
  return btoa(text);
}
const parsed = text => { try { return JSON.parse(text); } catch { return null; } };

/** The name of one thing the workspace keeps: for a company by what tells it apart for good, or the person's own with none. */
export const keptName = (key, company = null) => 'workspace:' + key + (key !== 'choices' && company ? ':' + company : '');

/**
 * A new code, as AAAA-BBBB-CCCC: twelve letters and digits that are not mistaken for one another.
 * sealing, here and below: what the browser gives for it, { crypto, btoa, atob, toText }; see browser.js.
 */
export function newCode({ crypto }) {
  let code = '';
  while (code.length < 12) for (const byte of crypto.getRandomValues(new Uint8Array(24))) if (byte < 240 && code.length < 12) code += ALPHABET[byte % 30];
  return code.replace(/(.{4})(?=.)/g, '$1-');
}
const spelled = code => String(code ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '');

async function keyOf({ crypto }, code, salt) {
  const from = await crypto.subtle.importKey('raw', bytes(spelled(code)), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ROUNDS }, from, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

/** Seals `what` with the code and keeps it. Nothing beside it says whose it is or what is in it. Gives the copy's own ID. */
export async function keep(sealing, storage, code, what) {
  const { crypto } = sealing, id = crypto.randomUUID(), salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await keyOf(sealing, code, salt), bytes(JSON.stringify({ ...what, id })));
  storage.setItem(KEPT + id, JSON.stringify({ salt: base64(sealing, salt), iv: base64(sealing, iv), sealed: base64(sealing, sealed) }));
  return id;
}

/** Every copy that the code opens, newest first. A wrong code, and a page with no copy, give none alike. */
export async function opened(sealing, storage, code) {
  const found = [];
  let keys = [];
  try { keys = storage.keys(); } catch { /* nothing can be read here */ }
  for (const key of keys) {
    if (!key.startsWith(KEPT)) continue;
    try {
      const { salt, iv, sealed } = JSON.parse(storage.getItem(key));
      const what = JSON.parse(sealing.toText(await sealing.crypto.subtle.decrypt({ name: 'AES-GCM', iv: unbase64(sealing, iv) }, await keyOf(sealing, code, unbase64(sealing, salt)), unbase64(sealing, sealed))));
      if (what.id === key.slice(KEPT.length)) found.push(what);
    } catch { /* not this one */ }
  }
  return found.sort((a, b) => String(b.made).localeCompare(String(a.made)));
}

/**
 * Whether a copy was made on this page, for this server's address, by the account that is signed in now: the same
 * number under the same name. That fits a server that was updated; it does not prove one, which is the person's to say.
 */
export const fits = (what, { origin, address, user, name }) => what.origin === origin && what.address === address && String(what.user?.number) === String(user) && what.user?.name === name;

/**
 * The companies of a copy that the sign-in may open now: [{ from, to, name, renamed }]. companies: what the server lists
 * for this sign-in, [{ id, uid, name }]. A company keeps its number through the update, so the number finds it; one that
 * is not listed now, or has no lasting ID, is left out, and nothing is said of it.
 */
export const openNow = (what, companies) => (what.companies ?? []).flatMap(from => {
  const now = companies.find(one => String(one.id) === String(from.id));
  return now?.uid ? [{ from, to: now.uid, name: now.name, renamed: now.name !== from.name }] : [];
});

/** Throws a copy away. What it was made from stays. */
export const discard = (storage, id) => { try { storage.removeItem(KEPT + id); } catch { /* it stays */ } };

/**
 * What the signed-in person's workspace keeps for the companies they chose, to be sealed: { choices, companies: [{ id,
 * name, layout, read, unsent }] }. memory and windowMemory: the client's, which read only this person's things of this
 * server. companies: [{ id, name }], by the number each has now. open: the company this window shows, whose tabs are
 * the window's own.
 */
export function gather({ memory, windowMemory = null, companies, open = null }) {
  const read = (from, name) => parsed(from?.get(name) ?? null);
  return { choices: read(memory, keptName('choices')), companies: companies.map(({ id, name }) => ({ id, name,
    layout: (id === open ? read(windowMemory, keptName('layout', id)) : null) ?? read(memory, keptName('layout', id)),
    read: read(memory, keptName('read', id)), unsent: read(memory, keptName('unsent', id)) })) };
}

const tabsOf = layout => layout?.columns.flatMap(column => column.stacks.flatMap(stack => stack.views)) ?? [];
/** How many tabs a kept layout has. */
export const tabsIn = layout => tabsOf(L.restoreLayout(layout)).length;
/** How many places have text that was typed and not sent. */
export const textsIn = unsent => unsent && typeof unsent === 'object' ? Object.keys(unsent).length : 0;

/**
 * Every thing a kept company names: what its tabs show and have shown, and, with `text`, where something was typed and
 * not sent. It is what the server is to be asked of before any of it is brought.
 */
export const namedIn = (from, text = false) => [...new Set([...tabsOf(L.restoreLayout(from.layout)).flatMap(view => view.trail),
  ...(text && from.unsent && typeof from.unsent === 'object' ? Object.keys(from.unsent) : [])])];

/** The browser did not keep what it was given: its storage is full, or closed to the page. Nothing of it is marked as brought. */
export class NotKept extends Error {
  constructor() { super('This browser did not keep it: its storage may be full. Nothing is marked as brought, so it can be tried again.'); }
}
// A store may refuse what it is given without saying so. What is written is read back.
function write(store, name, value) {
  const text = JSON.stringify(value);
  store.set(name, text);
  if (store.get(name) !== text) throw new NotKept();
}

/**
 * Brings a kept company to the place of the server as it is now. memory and windowMemory: the client's there. from: one
 * of the copy's companies. to: what tells the company apart for good now. copy: the copy's ID. valid(address): what the
 * company's server said when asked of those namedIn gives: true where it has such a thing now for who is signed in,
 * false where it does not, and null where it could not say. text: whether what was typed and not sent comes too.
 * here: whether this window shows the company, so that its own tabs are set as well.
 *
 * What the place has already stays: tabs are taken whole only where none are open, and otherwise those not open are
 * added; a chat keeps its own mark of what was read; text comes only to a place that has none. A tab or a text is
 * settled once it is brought, or the server has said that its thing is not there: it is marked so for this copy and
 * this company once that is written, and not before. Doing it again brings nothing twice; what a store refused, and
 * what the server could not say of, is tried again. Throws NotKept where the browser did not keep something. Gives
 * { tabs, texts, unsure }: how many came, and how many are still to be asked of.
 */
export function bring({ memory, windowMemory = null, from, to, copy, valid, text = false, here = false }) {
  const mark = keptName('brought', to), came = { tabs: 0, texts: 0, unsure: 0 };
  const read = (store, name) => parsed(store?.get(name) ?? null), object = value => value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  // What is marked of a part: true once all of it is settled, and until then the addresses that are.
  const done = () => object(object(read(memory, mark))[copy]), settledOf = part => done()[part] === true ? null : new Set(Array.isArray(done()[part]) ? done()[part] : []);
  const finish = (part, settled, open) => write(memory, mark, { ...object(read(memory, mark)), [copy]: { ...done(), [part]: open ? [...settled] : true } });
  const sure = address => valid(address) === true, known = address => typeof valid(address) === 'boolean';
  const before = settledOf('tabs');
  if (before) {
    const whole = L.restoreLayout(from.layout), views = tabsOf(whole), fresh = [...new Set(views.map(L.addressOf))].filter(address => !before.has(address)), wanted = fresh.filter(sure);
    // The layout as it was kept is taken only where all of it can be: every tab, with all it has shown.
    const entire = !before.size && views.every(view => view.trail.every(sure));
    for (const store of wanted.length ? [memory, ...(here && windowMemory ? [windowMemory] : [])] : []) {
      const has = L.restoreLayout(read(store, keptName('layout', to)));
      const open = new Set(tabsOf(has).map(L.addressOf)), missing = wanted.filter(address => !open.has(address));
      if (!missing.length) continue;
      write(store, keptName('layout', to), entire && !open.size ? whole : missing.reduce((layout, address) => L.openInTab(layout, address), has ?? L.emptyLayout()));
      if (store === memory) came.tabs = missing.length;
    }
    if (from.read && typeof from.read === 'object') write(memory, keptName('read', to), { ...from.read, ...object(read(memory, keptName('read', to))) });
    came.unsure += fresh.length - fresh.filter(known).length;
    finish('tabs', [...before, ...fresh.filter(known)], fresh.some(address => !known(address)));
  }
  const told = settledOf('text');
  if (text && told && from.unsent && typeof from.unsent === 'object') {
    // Text is kept for each window that holds it. What comes is put under a name that no window has: the first window
    // to show the place takes it, and one that is open now does not write over it as it goes.
    const lists = windows => Object.values(object(windows)).filter(Array.isArray).flat();
    const has = object(read(memory, keptName('unsent', to))), fresh = Object.entries(from.unsent).filter(([address]) => !told.has(address));
    const added = fresh.filter(([address, windows]) => sure(address) && !(address in has) && lists(windows).length).map(([address, windows]) => [address, { ['kept:' + copy]: lists(windows) }]);
    if (added.length) write(memory, keptName('unsent', to), { ...has, ...Object.fromEntries(added) });
    came.texts = added.length;
    came.unsure += fresh.filter(([address]) => !known(address)).length;
    finish('text', [...told, ...fresh.filter(([address]) => known(address)).map(([address]) => address)], fresh.some(([address]) => !known(address)));
  }
  return came;
}

/** How the app looked comes back only where nothing was chosen since. */
export function bringChoices(memory, choices) {
  if (!choices || typeof choices !== 'object' || memory.get(keptName('choices')) !== null) return false;
  write(memory, keptName('choices'), choices);
  return true;
}
