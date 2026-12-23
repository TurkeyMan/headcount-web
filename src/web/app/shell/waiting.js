// What waits on the person, in the words of a notification.

/** Each of { address, title, body }. An address waits once, however much there is of it. */
export function waitingOn(company) {
  const nameOf = handle => company.people.find(one => one.handle === handle)?.name ?? '@' + handle;
  const items = company.attention.map(one => one.kind === 'decision' ? { address: one.address, title: `${nameOf(one.who)} needs a decision`, body: one.title }
    : one.kind === 'help' ? { address: one.address, title: `${nameOf(one.who)} needs your help`, body: one.title }
    : { address: one.address, title: one.title, body: one.detail });
  // A message in the chat of two waits until it is read, though it is not in the list of what waits.
  const written = company.people.filter(one => one.unread > 0 && one.handle !== company.company.me.handle).map(one => ({ address: 'chat/@' + one.handle, title: `${one.name} wrote to you`, body: 'There is a new message in your chat.' }));
  return [...items, ...written.filter(one => !items.some(other => other.address === one.address))];
}

/** A count as a small round picture, for the icon on the taskbar. Null where there is nothing to count. */
export function badgeOf(count) {
  if (!count) return null;
  const canvas = Object.assign(document.createElement('canvas'), { width: 32, height: 32 }), pen = canvas.getContext('2d'), words = count > 99 ? '99+' : String(count);
  pen.fillStyle = '#d93a00'; pen.beginPath(); pen.arc(16, 16, 16, 0, 2 * Math.PI); pen.fill();
  pen.fillStyle = '#fff'; pen.textAlign = 'center'; pen.textBaseline = 'middle'; pen.font = `700 ${[0, 24, 20, 14][words.length]}px "Segoe UI", sans-serif`;
  pen.fillText(words, 16, 17);
  return canvas.toDataURL('image/png');
}
