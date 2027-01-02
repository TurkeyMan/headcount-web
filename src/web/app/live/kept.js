// The settings page that keeps a workspace through the update that gives a server its ID; see core/kept-workspace.js.
// On a server with no ID it keeps a copy and shows its code once. On one with an ID it brings a copy back, for whoever
// has its code: the page is there for everyone alike and says nothing of any copy until a code has opened one.
import { bring, bringChoices, discard, fits, gather, keep, namedIn, newCode, openNow, opened, tabsIn, textsIn } from '../../core/kept-workspace.js';
import { when } from '../../core/format.js';
import { asks } from './ask.js';
import { serverCompanies } from './companies.js';
import { thereIn } from './there.js';

const count = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

/**
 * client: the company client in use, whose memory is that of the account it was made for. fetch: that of the session. storage: the page's lasting storage. sealing: what the browser gives to seal with, or
 * nothing on a page it did not get safely. address: the server's, as this page reaches it.
 * origin: the page's own. open: the ID of the company shown. companies: those this sign-in may open, [{ id, name }].
 * reload(say): starts the page again, to show what was brought; `say`, where given, is one line the person is told once it has.
 */
export function keptPage({ client, fetch, storage, sealing, address, origin, open, companies, reload }) {
  const ask = asks(fetch);
  // Who is signed in now. The memory at hand is that of the account the page was started for: a sign-in that changed
  // since, as in another tab, is not to keep that account's things as its own, nor to be given them.
  const me = async () => {
    const said = await ask('/api/auth/me');
    if (String(said.id) !== client.user) throw new Error('The sign-in has changed. Load the page again.');
    return { user: String(said.id), name: said.username, server: said.server?.id ?? null };
  };
  let code = null, shown = null;   // the code just made, until the person has it; the copy a code has opened
  const unsafe = { fields: [{ key: 'unsafe', label: 'Not on this page', kind: 'info', value: 'A copy can be sealed only on a page reached over https, or on this computer.' }] };

  const keeping = () => [
    ...(code ? [{ title: 'Your code', about: 'Write it down or copy it now. It is not shown again, and nothing opens the copy without it.', fields: [
      { key: 'code', label: 'Code', kind: 'info', value: code, copy: true, source: 'Keep it apart from this browser' },
      { key: 'have', label: 'I have it', kind: 'action', run: () => { code = null; } }] }] : []),
    { title: 'Before the server is updated', about: 'The update that gives this server its lasting identity signs everyone out, and this browser then starts with nothing open. Keep what is open here first: tabs, what you have read, how it looks, and what you typed and did not send. Do it on every browser and page you use. The copy stays in this browser, sealed with a code that only you hold.',
      fields: [{ key: 'keep', label: 'Companies to keep', kind: 'form', add: { label: 'Keep my workspace',
        fields: companies.map(one => ({ key: 'company:' + one.id, label: one.name, kind: 'toggle', value: true })),
        async run(made) {
          if (!companies.some(one => made['company:' + one.id])) throw new Error('Choose a company to keep.');
          // Who is signed in and what they may open is asked now, not taken from when the page was started.
          const who = await me(), may = await serverCompanies(fetch).list();
          const chosen = companies.filter(one => made['company:' + one.id] && may.some(now => now.id === one.id));
          if (!chosen.length) throw new Error('You can no longer open what you chose.');
          if (who.server) throw new Error('This server has its identity already. There is nothing to keep for.');
          const fresh = newCode(sealing);
          await keep(sealing, storage, fresh, { origin, address, user: { number: who.user, name: who.name }, made: new Date().toISOString(),
            ...gather({ memory: client.memory, windowMemory: client.windowMemory, companies: chosen.map(({ id, name }) => ({ id, name })), open }) });
          code = fresh;
        } } }] }];

  const bringing = () => [
    { title: 'Bring back a kept workspace', about: 'For a server that was updated where it stood and signed everyone out. You need the code you were given when you kept your workspace in this browser.',
      fields: [{ key: 'open', label: 'A kept workspace', kind: 'form', add: { label: 'Open it', fields: [
        { key: 'same', label: 'This is the same server, updated, with the same accounts and companies', kind: 'toggle', value: false },
        { key: 'code', label: 'Code', kind: 'text', placeholder: 'AAAA-BBBB-CCCC' }],
        async run(made) {
          shown = null;
          if (!made.same) throw new Error('Say first that this is the same server. If you are not sure, ask whoever updated it.');
          const who = await me(), copies = (await opened(sealing, storage, made.code)).filter(what => fits(what, { origin, address, ...who }));
          if (!who.server || !copies.length) throw new Error('That code opens nothing kept here for this server and account.');
          shown = { what: copies[0], may: openNow(copies[0], await serverCompanies(fetch).list()) };
        } } }] },
    ...(!shown ? [] : [{ title: 'Kept ' + when(shown.what.made), about: shown.may.length ? 'What this sign-in can open of it. Each company is asked what it still has for you, and only that comes; what it cannot say of now can be brought later. Tabs that are open already stay, and what you have read or chosen since wins.' : 'Nothing in it is for a company this sign-in can open.',
      fields: [
        ...(shown.may.length ? [{ key: 'bring', label: 'What to bring', kind: 'form', add: { label: 'Bring them here', fields: [
          ...shown.may.map(one => ({ key: 'company:' + one.to, label: `${one.from.name}${one.renamed ? ` (now ${one.name})` : ''}: ${count(tabsIn(one.from.layout), 'tab')}`, kind: 'toggle', value: !one.renamed })),
          ...(shown.may.some(one => textsIn(one.from.unsent)) ? [{ key: 'text', label: 'Also what you typed and did not send. It goes back into its boxes; nothing is sent.', kind: 'toggle', value: false }] : [])],
          async run(made) {
            // Who is signed in, to which server, and what they may open is asked again: it may have changed since the copy was opened.
            const what = shown?.what, CHANGED = 'The sign-in has changed. Open the copy again.';
            const current = async () => {
              const who = await me();
              if (!what || !who.server || who.server !== client.server?.id || !fits(what, { origin, address, ...who })) throw new Error(CHANGED);
              return { who, may: openNow(what, await serverCompanies(fetch).list()).filter(one => made['company:' + one.to]) };
            };
            const { who, may } = await current();
            if (!may.length) throw new Error('Choose a company to bring.');
            // Each company is asked what it still has of its own tabs and texts for this sign-in, before anything is written.
            const said = [];
            for (const one of may) said.push(await thereIn({ fetch, user: who.user, company: one.from.id, addresses: namedIn(one.from, Boolean(made.text)) }));
            // That takes a while. What was asked before it is asked once more, and has to be as it was: the same account, and every chosen company still theirs to open.
            const after = await current();
            if (after.who.user !== who.user || after.who.name !== who.name || may.some(one => !after.may.some(now => now.to === one.to && String(now.from.id) === String(one.from.id)))) throw new Error(CHANGED);
            let unsure = 0;
            may.forEach((one, at) => { unsure += bring({ memory: client.memory, windowMemory: client.windowMemory, from: one.from, to: one.to, copy: what.id, text: Boolean(made.text), here: one.from.id === open,
              valid: address => said[at].there.has(address) ? true : said[at].unsure.has(address) ? null : false }).unsure; });
            bringChoices(client.memory, what.choices);
            reload(unsure ? `The server could not say whether ${count(unsure, 'thing')} of your kept workspace ${unsure === 1 ? 'is' : 'are'} still there, so ${unsure === 1 ? 'it was' : 'they were'} not brought. Open the kept workspace again in a moment to bring ${unsure === 1 ? 'it' : 'them'}.` : null);
          } } }] : []),
        { key: 'discard', label: 'Throw the copy away', help: 'What was brought stays.', kind: 'action', button: 'Throw away', danger: true, confirm: 'Throw this copy away? It cannot be opened again.',
          run: () => { if (shown) discard(storage, shown.what.id); shown = null; } }] }])];

  return { id: 'kept', scope: 'Personal', title: 'Kept workspace', about: 'What is open in this browser, carried through a server update that signs everyone out.',
    sections: () => !sealing ? [unsafe] : client.server ? bringing() : keeping() };
}
