// The page's tracking of mounted draft views. Draft state and sending are covered by test/core/drafts.mjs.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const html = readFileSync(new URL('../src/web/index.html', import.meta.url), 'utf8');
const start = html.indexOf('function drawDrafts()'), end = html.indexOf('const postDraft =');
assert.ok(start > 0 && end > start);
const context = vm.createContext({ draftViews: new Set(), queueMicrotask });
vm.runInContext(html.slice(start, end) + '\nglobalThis.test = { watchDraft, drawDrafts, draftViews };', context);
const { watchDraft, drawDrafts, draftViews } = context.test;
// Views created in the same synchronous render must both survive mounting.
const box = { isConnected: false }; let renders = 0;
watchDraft(box, () => renders++); watchDraft(box, () => renders++);
box.isConnected = true; await Promise.resolve();
assert.equal(draftViews.size, 2); drawDrafts(); assert.ok(renders >= 4);
box.isConnected = false; drawDrafts(); assert.equal(draftViews.size, 0);
console.log('PASS mounted draft views are drawn while connected and dropped once removed');
