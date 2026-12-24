// The forms that write a memory, change one and delete it. The company does the work, through company.memoryWork (see
// live/company.js).
import { showForm } from '../ui/form.js';
import { sayRefused } from '../ui/overlay.js';

const LONGEST = 32768, LINE = 160, NAME = 60;   // what Serve takes

/**
 * Writes a memory in one of `places`, each { from, scope }, or changes one: { from, scope, key }. then() is called once it
 * is written. from: the window it was asked for in, which it then stands over.
 */
export async function showMemory(company, memory, { places, then, from } = {}) {
  let before = null;
  if (memory) try { before = await company.memory(memory); } catch (error) { return sayRefused('It could not be read', error.message, { from }); }
  let known = before?.at;
  const work = company.memoryWork, held = async (scope, key) => (await work.list(scope)).some(one => one.key === key);
  return showForm({ title: memory ? `Change “${memory.key}”` : 'Add a memory', from,
    about: memory ? memory.scope : 'Something to know in every session: how a thing is done here, or what was learned the hard way.', go: memory ? 'Save' : 'Add it',
    fields: [
      memory || places.length < 2 ? null : { key: 'place', label: 'For', kind: 'choice', options: places.map(one => ({ value: one.from, label: one.scope })) },
      memory ? null : { key: 'key', label: 'Name', required: true, max: NAME, help: 'A few words. No two in one place share a name.' },
      { key: 'summary', label: 'In a line', max: LINE, value: before?.summary, help: 'All that is seen until the memory is opened, so it says when that is worth doing. Left empty, its first line stands there.' },
      { key: 'value', label: 'Text', kind: 'long', rows: 12, required: true, max: LONGEST, value: before?.text }].filter(Boolean),
    async run({ place = places?.[0].from, key, summary, value }) {
      if (!memory) {
        const name = key.trim();
        if (await held(place, name)) throw new Error(`There is a memory called “${name}” there already. Change that one, or choose another name.`);
        await work.save({ from: place, key: name, summary: summary.trim(), value, was: null });
        return void then?.();
      }
      // Somebody else may have changed it meanwhile, or deleted it. That is said once; saving again then is meant.
      const look = async () => {
        const now = await held(memory.from, memory.key) ? await company.memory(memory) : null;
        if (now?.at === known) return;
        known = now?.at;
        throw new Error(now ? `@${now.by} changed this memory while you were writing. Save again to put yours in its place.` : 'This memory was deleted while you were writing. Save again to put it back.');
      };
      await look();
      // Serve looks once more as it saves, so nothing slips in between.
      try { await work.save({ from: memory.from, key: memory.key, summary: summary.trim(), value, was: known ?? null }); }
      catch (error) { if (error.code === 'VERSION_CHANGED') await look(); throw error; }
      then?.();
    } });
}

/** Deletes a memory. */
export const showForget = (company, memory, { then, from } = {}) => showForm({ title: `Delete “${memory.key}”?`, about: `${memory.scope}. It cannot be brought back.`, go: 'Delete', fields: [], from,
  async run() { await company.memoryWork.delete(memory.from, memory.key); then?.(); } });
