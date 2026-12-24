// What work has cost, in words. Some programs report money for each turn, others only tokens; what is missing is said.

export const count = n => n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? Math.round(n / 1e3) + 'k' : String(n ?? 0);
export const money = n => '$' + n.toFixed(n > 0 && n < 0.1 ? 4 : 2);

/** A sum of turns as Serve gives it, as { says, more }: a few words, and the whole of it. Null where nothing was spent yet. */
export function spendOf(sum) {
  if (!sum?.turns) return null;
  const { turns, unpriced = 0, uncounted = 0, api_estimate: guess } = sum, about = sum.estimate ? '≈ ' : '';
  const tokens = turns > uncounted ? `${count(sum.tokens_in)} tokens in, ${count(sum.tokens_out)} out` : null;
  return {
    says: about + (turns > unpriced ? money(sum.cost_usd) : tokens ?? `${turns} ${turns === 1 ? 'turn' : 'turns'}`),
    more: [`${turns} ${turns === 1 ? 'turn' : 'turns'}`, tokens && `${tokens}, ${count((sum.cache_read ?? 0) + (sum.cache_write ?? 0))} from or to the cache`,
      sum.estimate && 'A turn that several chats woke is shared evenly between them',
      unpriced && `${unpriced} of them told no price` + (guess?.usd != null ? `; at API prices, ${guess.covered_turns} of those would come to about ${money(guess.usd)}` : ''),
      uncounted && `${uncounted} of them told no tokens`].filter(Boolean).join('.\n') + '.',
  };
}
