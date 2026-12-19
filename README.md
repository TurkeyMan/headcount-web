# Headcount Web Client

Headcount Web Client is the browser interface for [Headcount Serve](https://github.com/TurkeyMan/headcount). Serve hosts the static client and provides the API on the same origin.

Point Serve's `--web-dir` flag or `HARNESS_WEB_DIR` at the absolute path to this checkout's `src/web` directory, then open the Serve URL in your browser. The client needs no build step.

## Layout

The client has two halves under `src/web`.

- `core/` is everything non-visual: the server connection, sign-in identity, company addressing, the write journal, drafts, local memory, formatting, routes, the words for member states, and the models behind views such as ticket filters, knowledge search, references and cost figures. Its modules import only each other and never touch the page. Browser services such as storage and `fetch` are passed in; `core/browser.js` is the one file that names browser globals. `test/core/boundary.ts` enforces this, and the core's own tests under `test/core` run in Node without a browser.
- Everything else under `src/web` is the user interface. It imports the core; the core never imports it.

## Local tests

Use Node.js 24. Install dependencies in both the web checkout and a separate Headcount server checkout. CI pins the server revision in `.github/workflows/ci.yml`.

```sh
npm ci --ignore-scripts
PLAYWRIGHT_BROWSERS_PATH=0 npm exec -- playwright install --only-shell chromium
npm test
```

The runner looks for a sibling `headcount` checkout by default. Set `HEADCOUNT_SERVER_DIR` to use another checkout. The tests start local Serve fixtures with disposable data and load the web assets from this checkout. Tests run in parallel, with up to four workers by default. Set `HARNESS_TEST_JOBS` to override that limit.

In PowerShell, set the browser install location with `$env:PLAYWRIGHT_BROWSERS_PATH = "0"` before running the install command. The test runner uses this location by default.

To run specific tests, pass their paths after `npm test --`. The Chromium regression suite runs the TypeScript browser tests and companion UI checks. Historical evidence scripts run separately and may require Microsoft Edge, a specific upstream checkout, or explicit arguments. For direct invocation, set `HEADCOUNT_SERVER_DIR` and run `node --import ./tools/resolve-server.ts <script> [arguments]`. When a script launches another Node process, set `NODE_OPTIONS=--import=./tools/resolve-server.ts` so the child can also resolve Serve imports.
