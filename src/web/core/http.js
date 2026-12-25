// Reads from the Serve API. Writes that change something go through the write journal instead.

/** The parsed body of a successful response; otherwise throws the server's error text, with the `status` it answered. */
export function expectOk({ response, json }) {
  if (!response.ok) throw Object.assign(new Error(json.error || response.statusText), { status: response.status });
  return json;
}

/**
 * base: the API prefix for this page's company. onUnauthorized runs when the session has ended.
 */
export function createReader({ fetch, base, headers, onUnauthorized = () => {} }) {
  /** One request, parsed but not yet checked, for callers that must look at the status first. */
  async function request(path, { signal, body } = {}) {
    const response = await fetch(base + path, body === undefined
      ? { headers, signal }
      : { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(body), signal });
    const json = await response.json();
    if (response.status === 401) onUnauthorized();
    return { response, json };
  }
  return {
    request,
    get: async (path, signal) => expectOk(await request(path, { signal })),
    /** A read the server only accepts as a POST. Nothing changes, so it is not journalled. */
    post: async (path, body, signal) => expectOk(await request(path, { signal, body })),
  };
}
