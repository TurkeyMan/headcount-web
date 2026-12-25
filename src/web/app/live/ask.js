/**
 * Asks Serve itself, and not one company in it: ask(path, body, signal) gives its answer. With a body it is a POST; one that
 * is an ArrayBuffer is sent as it is. What Serve refuses is thrown in its own words, with the `status` it answered.
 */
export const asks = fetch => async (path, body, signal) => {
  const plain = body instanceof ArrayBuffer;   // a file goes as it is
  const response = await fetch(path, body === undefined ? { signal } : { signal, method: 'POST', headers: { 'content-type': plain ? 'application/octet-stream' : 'application/json' }, body: plain ? body : JSON.stringify(body) });
  const given = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(given.error ?? given.message ?? `Serve answered ${response.status}`), { status: response.status });
  return given;
};
