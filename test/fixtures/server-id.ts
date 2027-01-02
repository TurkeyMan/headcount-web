import type { BrowserContext, Page, Route } from 'playwright';

/**
 * Makes the server at `url` give an ID to the pages of `target`, as a server does that knows IDs: with a token sign-in,
 * with its renewal, and when it is asked who is signed in. The server these tests run is from before servers had IDs
 * and gives none. `said`: the server as it is to say now, or null for none, asked at each answer.
 */
export async function givesId(target: BrowserContext | Page, url: string, said: () => { id: string; name: string } | null) {
  // A page that has gone while its request was on the way has nobody to answer: that is not a failure of the test.
  const answered = (answer: (route: Route) => Promise<void>) => (route: Route) => answer(route).catch(() => {});
  for (const path of ['/api/auth/login', '/api/auth/refresh', '/api/auth/setup']) await target.route(url + path, answered(async route => {
    const response = await route.fetch(), server = said();
    if (!response.ok() || !server) return route.fulfill({ response });
    const given = await response.json();
    return route.fulfill({ response, json: typeof given?.token === 'string' ? { ...given, server_id: server.id } : given });
  }));
  await target.route(url + '/api/auth/me', answered(async route => {
    const response = await route.fetch(), server = said();
    return response.ok() && server ? route.fulfill({ response, json: { ...await response.json(), server } }) : route.fulfill({ response });
  }));
}
