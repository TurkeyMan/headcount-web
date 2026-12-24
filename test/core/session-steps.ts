import assert from 'node:assert/strict';
import { isInside } from '../../src/web/core/paths.js';
import { shellTokens, stepOf } from '../../src/web/app/views/steps.js';

const step = (name: string, input: unknown) => stepOf({ name, input: typeof input === 'string' ? input : JSON.stringify(input) });

// A command says what it was for where the agent said so, and which shell it was written for.
assert.deepEqual(step('Bash', { command: 'npm test\n', description: 'Run the tests' }), { kind: 'shell', group: 'shell', label: 'Run the tests', command: 'npm test', language: 'bash' });
assert.equal(step('PowerShell', { command: 'Get-ChildItem' }).language, 'powershell');
assert.deepEqual([step('shell', { command: ['bash', '-lc', 'git status'] }).command, step('shell', { command: ['pwsh', '-Command', 'ls'] }).language, step('exec_command', { cmd: 'ls -la' }).command, step('Bash', 'npm test').command],
  ['git status', 'powershell', 'ls -la', 'npm test']);
console.log('PASS a command is read from each program that runs one');

// An action in Headcount reads as words, with what it is about set apart and the rest as fields.
const update = step('mcp__harness__ticket_update', { ticket: 'T-449', now: 'PR is up\nmore' });
assert.deepEqual([update.kind, update.icon, update.label, update.subject, update.gist, update.fields], ['headcount', 'tickets', 'Update ticket', 'T-449', 'PR is up', [{ name: 'now', value: 'PR is up\nmore' }]]);
assert.deepEqual([step('harness.pr_create', { name: 'ui' }).label, step('harness.pr_create', { name: 'ui' }).icon], ['Create pull request', 'pull']);
assert.equal(step('mcp__harness__pr_update', { pr: 'https://github.com/a/b/pull/9', body: 'x' }).subject, '#9');
assert.deepEqual([step('mcp__harness__kb_read', { slug: 'deploy-process' }).subject, step('mcp__harness__staff_retire', { handle: 'ada' }).subject, step('mcp__harness__whoami', {}).label, step('ticket_get', '{ "ticket": "T-431" }').subject],
  ['kb:deploy-process', '@ada', 'Read own seat', 'T-431']);
assert.deepEqual([step('mcp__harness__worktree_push', { name: 'ui', force_with_lease: true }).fields, step('mcp__harness__item_set', { item: 4 }).label], [[{ name: 'force_with_lease', value: 'true' }], 'Set ticket item']);
console.log('PASS an action in Headcount reads as words');

// Words sent to someone are not a step: they are shown as said, with whom they were for.
assert.deepEqual(step('mcp__harness__conv_post', { conversation: 'C-1000', message: 'Done.' }), { kind: 'said', group: 'message', to: 'C-1000', text: 'Done.' });
assert.deepEqual([step('mcp__harness__conv_open', { members: ['riley', 'morgan'], message: 'Hello' }).to, step('mcp__harness__broadcast_notice', { message: 'Runner is down' }).to], ['riley, morgan', 'everyone']);
assert.equal(step('mcp__harness__conv_read', { conversation: 'C-5' }).kind, 'headcount');
// A script one program writes to run its actions is code, not a tool with arguments.
assert.deepEqual(step('exec', 'await tools.harness.whoami({})'), { kind: 'script', group: 'script', code: 'await tools.harness.whoami({})' });
assert.equal(step('exec', '{"command":"ls"}').kind, 'tool');
// One program names the tool after a dot, whatever the name of its group ends in.
for (const name of ['mcp__harness__.conv_post', 'mcp__harness.conv_post', 'harness.conv_post']) assert.deepEqual(step(name, '{"conversation":"C-7","message":"On it."}'), { kind: 'said', group: 'message', to: 'C-7', text: 'On it.' });
assert.deepEqual(step('mcp__harness__status_update', { text: 'Running the suite', ticket: 'T-431' }), { kind: 'status', group: 'status', why: 'T-431', text: 'Running the suite' });
assert.deepEqual(step('mcp__harness__rest_note', { category: 'waiting', on: '@manu', reason: 'Pushed; waiting.' }), { kind: 'rest', group: 'rest', why: 'waiting on @manu', text: 'Pushed; waiting.' });
console.log('PASS a message sent is told apart from a step');

// A file read or written gives its path; a patch gives each file it touches.
assert.deepEqual([step('Read', { file_path: 'D:\\a\\b.js' }).paths, step('Edit', 'src/a.js').paths, step('Write', { file_path: '/x/y' }).label], [['D:\\a\\b.js'], ['src/a.js'], 'Write']);
assert.deepEqual(step('apply_patch', '*** Begin Patch\n*** Update File: src/a.js\n@@\n-x\n+y\n*** Add File: b.md\n+hi\n*** End Patch').paths, ['src/a.js', 'b.md']);
assert.deepEqual([step('mcp__docs__search_pages', { query: 'hooks' }).label, step('Grep', { pattern: 'x' }).kind, step('Grep', { pattern: 'x' }).gist], ['search pages · docs', 'tool', 'x']);
console.log('PASS a file step gives its paths; another tool keeps its name');

// A command is cut up for colouring without losing a character.
const kinds = (text: string, language?: string) => shellTokens(text, language).filter(token => token.text.trim()).map(token => `${token.kind || 'plain'}:${token.text}`);
assert.deepEqual(kinds('cd ui && git log --oneline -3 "a b" | head $N # last'), ['command:cd', 'plain:ui', 'operator:&&', 'command:git', 'plain:log', 'flag:--oneline', 'plain:-3', 'string:"a b"', 'operator:|', 'command:head', 'variable:$N', 'comment:# last']);
assert.deepEqual(kinds('FOO=1 npm test > out.log 2>&1'), ['plain:FOO=1', 'command:npm', 'plain:test', 'operator:>', 'plain:out.log', 'operator:2>&1']);
assert.deepEqual(kinds('Get-ChildItem -Recurse $env:TEMP', 'powershell'), ['command:Get-ChildItem', 'flag:-Recurse', 'variable:$env', 'plain::TEMP']);
for (const text of ['echo "unclosed', "a 'b\nc' d\n  e", 'x=$(ls | wc -l); echo ${x}#y', '']) assert.equal(shellTokens(text).map(token => token.text).join(''), text);
console.log('PASS a command is cut up for colouring and nothing is lost');

// A file is offered in its folder only where that is one the agent works in.
const insides: [string, string, boolean][] = [['D:\\work', 'd:/Work/src/a.js', true], ['D:\\work\\', 'D:\\work', true], ['/work', '/work/a.js', true], ['/', '/a.js', true], ['D:\\work', 'D:\\worker\\a.js', false], ['D:\\work', 'D:\\work\\..\\a.js', false],
  ['/work', '/work/../a.js', false], ['/work', '/Work/a.js', false], ['/work', 'a.js', false], ['D:\\work', '/work/a.js', false]];
for (const [folder, path, inside] of insides) assert.equal(isInside(folder, path), inside, `${path} in ${folder}`);
console.log('PASS a path is told to be inside a folder or not');
