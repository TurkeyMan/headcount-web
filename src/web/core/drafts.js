// Message drafts. The text is kept in local memory under the draft's key (dm:<handle>, conv:C-n), so it
// survives reloads and is shared by every composer for that destination. Attached files and the sending
// state live only for this page.

/**
 * memory: local memory with get/read/set. onChange runs when a draft may show differently.
 * isBlocked(key): an earlier send to this destination is unresolved. releaseItem(item): an attached
 * file has been sent and its preview can be freed.
 */
export function createDrafts({ memory, onChange = () => {}, isBlocked = () => false, releaseItem = () => {} }) {
  const drafts = new Map();

  function draft(key) {
    if (!drafts.has(key)) drafts.set(key, { text: memory.get('draft:' + key) || '', revision: 0, items: [], error: '', sending: false });
    return drafts.get(key);
  }

  /**
   * Sends the draft as it is now. take(items) reads the attached files; send(text, files) posts them.
   * A pending send owns only that snapshot, so text typed or files added meanwhile are kept.
   * Resolves with {result} when sent, or nothing when there was nothing to send or it failed
   * (the reason is left in draft.error).
   */
  async function post(key, take, send) {
    const current = draft(key), raw = current.text, text = raw.trim(), revision = current.revision, items = current.items.slice();
    if (current.sending || (!text && !items.length)) return;
    if (isBlocked(key)) {
      current.error = 'An earlier send to this chat has an unknown outcome. It was not resent; check it, then dismiss it before sending again.';
      onChange(); return;
    }
    current.sending = true; current.error = ''; onChange();
    try {
      const result = await send(text, await take(items));
      if (current.revision === revision) {
        // Another composer may share this stored key; keep text it wrote during the send.
        const stored = memory.read('draft:' + key);
        if (stored === undefined || (stored ?? '') === raw) { current.text = ''; memory.set('draft:' + key, ''); }
        else { current.text = stored ?? ''; current.revision++; }
      }
      for (const item of items) {
        const index = current.items.indexOf(item);
        if (index >= 0) { current.items.splice(index, 1); releaseItem(item); }
      }
      return { result };
    } catch (error) { current.error = error.message; }
    finally { current.sending = false; onChange(); }
  }

  return { draft, post };
}
