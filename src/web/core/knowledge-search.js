// Searching the knowledge base, conversations and tickets together. The server owns matching and authorization;
// this gathers its batches into one growing result that can be paused and resumed.
export const resultTypes = ['articles', 'conversations', 'tickets'];

export function createKnowledgeSearch(tool, update) {
  let epoch = 0, running = false, args, continuation, complete = false, error = '';
  let rows, counts, tags;
  const reset = () => {
    rows = Object.fromEntries(resultTypes.map(t => [t, []]));
    counts = Object.fromEntries(resultTypes.map(t => [t, 0]));
    tags = new Map((args.tags || []).map(t => [t, 0]));
    continuation = undefined; complete = false; error = '';
  };
  const emit = () => update({ rows, counts, tags: [...tags].map(([tag, uses]) => ({ tag, uses })).sort((a, b) => b.uses - a.uses || a.tag.localeCompare(b.tag)), complete, running, error });
  async function run() {
    if (running || complete) return;
    running = true;
    const current = epoch;
    emit();
    try {
      while (running && current === epoch && !complete) {
        const batch = await tool('knowledge_query', { ...args, continuation });
        if (current !== epoch) return;
        for (const type of resultTypes) {
          counts[type] += batch.counts[type];
          rows[type] = rows[type].concat(batch[type]).slice(0, 200);
        }
        for (const { tag, uses } of batch.tags) tags.set(tag, (tags.get(tag) || 0) + uses);
        complete = batch.complete;
        continuation = batch.continuation;
        emit();
      }
    } catch (e) { if (current === epoch) error = e.message; }
    if (current === epoch) { running = false; emit(); }
  }
  return {
    start(next) { epoch++; running = false; args = structuredClone(next); reset(); return run(); },
    pause() { epoch++; running = false; emit(); },
    resume() { if (!error) return run(); },
    dispose() { epoch++; running = false; },
  };
}
