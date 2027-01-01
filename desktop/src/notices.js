// Tells the person, through the system's own notifications, what has come to wait on them while they look elsewhere.
const text = (value, most) => typeof value === 'string' ? value.slice(0, most) : '';

/**
 * inFront(): whether the person has the app before them, and so sees it there. open(address): goes to what a notification
 * is about.
 */
export function createNotices({ Notification, inFront, open }) {
  let known = null;   // address -> its notification, or null; null itself until what waits has been read
  return {
    /**
     * items: all that waits now, each { address, title, body }, or null while that is not known, as when a company opens.
     * The first list after that was there before, and is not news. One that no longer waits takes its notification with it.
     * company: where they are from, where that needs saying: the company they are in, and its server where the app has several.
     */
    report(items, company = null) {
      if (!Array.isArray(items)) { for (const shown of known?.values() ?? []) shown?.close(); known = null; return; }
      const first = known === null;
      known ??= new Map();
      const now = new Map(items.slice(0, 500).filter(one => text(one?.address, 500)).map(one => [text(one.address, 500), one]));
      for (const [address, shown] of known) if (!now.has(address)) { shown?.close(); known.delete(address); }
      for (const [address, one] of now) {
        if (known.has(address)) continue;
        known.set(address, null);
        if (first || inFront() || !Notification.isSupported()) continue;
        const shown = new Notification({ title: text(one.title, 200) + (text(company, 200) && ` (${text(company, 200)})`), body: text(one.body, 500) });
        shown.on('click', () => open(address));
        shown.on('close', () => { if (known?.get(address) === shown) known.set(address, null); });
        known.set(address, shown);
        shown.show();
      }
    },
    /** The person has the app before them again. */
    seen() { for (const [address, shown] of known ?? []) if (shown) { known.set(address, null); shown.close(); } },
  };
}
