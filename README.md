# Headcount Web Client

Headcount Web Client is the browser interface for [Headcount Serve](https://github.com/TurkeyMan/headcount). It is a folder of static files with no build step, and it talks to Serve only through Serve's API.

## Hosting

**Serve hosts the client.** Point Serve's `--web-dir` flag or `HARNESS_WEB_DIR` at the absolute path to this checkout's `src/web` directory, then open the Serve URL with `/app/` after it in your browser. The Serve URL alone still opens the older interface.

**Any file server hosts the client.** Serve `src/web` with any static file server and open `/app/`, for example:

```sh
python -m http.server 8080 --bind 127.0.0.1 --directory src/web
```

Then open `http://127.0.0.1:8080/app/` and enter the Serve's address. The Serve must list the page's exact origin in `HARNESS_ALLOWED_ORIGINS` (here `http://127.0.0.1:8080`).

## Layout

The client has two halves under `src/web`.

- `core/` is everything non-visual: the server connection, sign-in identity, company addressing, the write journal, drafts, local memory, formatting, routes, the words for member states, and the models behind views such as ticket filters, knowledge search, references and cost figures. Its modules import only each other and never touch the page. Browser services such as storage and `fetch` are passed in; `core/browser.js` is the one file that names browser globals. `test/core/boundary.ts` enforces this, and the core's own tests under `test/core` run in Node without a browser.
- `app/` is the user interface, the same whether Serve or another file server hosts it. It loads the core by relative path; the core never imports it.
- Everything else under `src/web` is the older interface, which only works when Serve hosts it. It is kept until the new one has taken its place.

## Using the core from a user interface

A user interface needs three things from the core and nothing else from the server.

```js
import { browser } from '../core/browser.js';
import { createSession } from '../core/session.js';
import { createCompanyClient } from '../core/client.js';

// 1. A session with one Serve. origin is '' when Serve hosts the page.
const session = createSession({ fetch: browser.fetch, origin: 'https://serve.example', lock: browser.lock, newId: browser.newId,
  stores: { session: browser.windowStorage, remembered: browser.storage } });
await session.status();                                  // { bootstrapped, remember_allowed }, and silent: true for one that answers only a sign-in
await session.signIn({ login, password, remember });     // throws SignInFailed

// 2. A client for one company.
const client = await createCompanyClient({ session, company: 'acme', storage: browser.storage, newId: browser.newId });

// 3. Ask by name, change by name, and subscribe to what is shown.
const ticket = await client.api.tickets.get('T-12');
await client.api.conversations.post({ conversation: 'C-5', message: 'On it' }, { recovery: '#/conversations/C-5' });
const stop = client.watch.state().subscribe(state => draw(state.value, state.error));
```

- `core/session.js` signs in by cookie when Serve hosts the page and by token otherwise, renews a remembered sign-in, and never puts a credential in a URL. A session object belongs to one sign-in: when another person signs in on the same device it is signed out, and never continues as them. Where the browser cannot coordinate windows (`session.canRemember` is false) nothing is remembered.
- `core/api.js` names every request. Reads return the server's JSON. Changes go through the write journal (`client.journal`), which records each change before it is sent and never sends one twice; `client.journal.unresolved()` lists the changes whose outcome was never learned, for the person to check.
- `core/live.js` keeps shown values current. Views of the same thing share one value and one read; nothing is read while nobody watches or after `client.live.pause()`; a change made through the client refreshes what is watched at once.
- Binary content such as attachments is fetched with `client.fetchFile(client.api.files.attachment(id))` and shown from the response, because a credential must not appear in a URL.

## The new interface

The interface under `src/web/app` has two entries, and any file server can host the folder, for example `python -m http.server` in `src/web`:

- `app/` connects to a Serve, signs in and opens the workspace on a company read from it. A Serve only answers pages from origins it allows; see its `HARNESS_ALLOWED_ORIGINS`. To spare each person the address, put a `server.json` beside the page: `{ "address": "https://serve.example" }`.
- `app/sample.html` opens the same workspace on a made-up company, with no server, to judge how it looks and feels.

The address of `app/` says where it is: `#/<company>`, and after it the thing in use there, as `#/<company>/ticket/T-12`. A thing is `ticket/T-12`, `chat/C-5`, `chat/C-5/812` for one post of a chat, `chat/@handle`, `kb/<slug>`, `pr/<owner>/<name>/<number>` or `decision/D-7`. Loaded at such an address the page opens the thing, a post that it named stays in it while its chat is in use, and "Copy link" in the menu of a thing gives its address. `app/address.js` reads and writes them. It also reads the addresses of the client before this one, where a server leads here from one with `?was=/c/<id>/` or `?was=/` and leaves the old fragment as it was.

Both draw from a company of one shape: `app/sample/company.js` describes it, and `app/live/company.js` makes it from what Serve gives. A view follows what it shows through that company's `watch`, so it stays current.

- `core/workspace-layout.js` is the workspace without drawing: columns, each one stack of tabs or two, and every way a view can be opened, moved and closed. The interface only draws a layout and asks for the next one.
- `app/shell` is the frame: the rail of modes, the navigator, search and settings.
- `app/workspace` draws the layout and handles dragging, resizing and the shared behaviour of anything that names an address (a click goes there, a middle-click or Ctrl+click opens it beside).
- `app/views` holds one file per kind of thing shown.
- `app/ui` holds the small parts everything else is made of, and `app/styles/tokens.css` names every colour and size once.
- `app/sample` is the made-up company and the entry that starts the frame on it; `app/live` is the company read from Serve, and `app/main.js` the entry that signs in and starts the frame on it.

## The desktop app

`desktop/` packs the new interface into an app for Windows and Linux. It opens on a page that asks which server to use; signing out and changing server are in the company menu.

- The page runs from the app's own files and asks `/api/...` where it stands. The main process answers by asking the chosen server (`desktop/src/relay.js`) and holds the sign-in, so the page never has a credential. A server needs no entry in `HARNESS_ALLOWED_ORIGINS` for it.
- Each server has page addresses of its own, so what is kept for one is never read for another.
- A sign-in to be remembered is encrypted with a key the system holds for the person. On Linux that takes a keyring, such as GNOME's; without one nothing is remembered. Any other ends when the app closes.
- A server on another machine must be reached over HTTPS.
- The app can run a server itself (`desktop/src/own-server.js`): it is started with the app on a folder the person chose, and stopped with it. `npm run get-server` puts the release named in `desktop/server.json` in `desktop/server`, and packing takes it from there; without it the first page does not offer this. From a checkout, `HEADCOUNT_OWN_SERVER` gives the path of the program instead, also to `npm run test:own`, which tries it all with the real program.
- What comes to wait on the person while they look elsewhere is told by a notification of the system, and its count is on the taskbar (`desktop/src/notices.js`). So the main window goes on reading while it is minimised.

```sh
cd desktop
npm ci && npx install-electron
npm start             # run it from the checkout
npm test              # the relay on its own
npm run test:app      # the app against throwaway servers; needs the server checkout below
npm run make          # on Windows, the installer, in out/make
npm run package       # the app without an installer, in out; linux/package.sh makes a Linux package of it
```

CI builds these for every pull request, installs each on its own system, opens the app there and attaches them to the run:

- `Headcount-Setup` for Windows. It is not signed, so Windows warns before running it.
- `headcount-desktop-deb` for Debian, Ubuntu and their kin: `sudo apt install ./headcount-desktop_*.deb`
- `headcount-desktop-rpm` for Fedora: `sudo dnf install ./headcount-desktop-*.rpm`
- `headcount-desktop-arch` for Arch: `sudo pacman -U headcount-desktop-*.pkg.tar.zst`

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
