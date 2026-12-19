# Headcount Web Client

Headcount Web Client is the browser interface for [Headcount Serve](https://github.com/TurkeyMan/headcount). Serve hosts the static client and provides the API on the same origin.

With a Serve build that supports an external web directory, pass `--web-dir <path>` when starting Serve, or set `HARNESS_WEB_DIR` to that path. Use the directory containing the client's `index.html`, then open the Serve URL in a browser.

## Local development

Use Node.js 24 or later. From this checkout, run:

```sh
npm ci
npm test
```

This starter runs Node's test runner with an empty test suite. The `npm run typecheck` and `npm run lint` scripts reserve command names for when the client source and tooling are added.
