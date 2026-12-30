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

// An entry with no name, as a server newer than this page may record, is still a step.
assert.deepEqual([stepOf({ name: null, input: '' }), stepOf({ input: 'x' }).label, step('model_moved', '').label], [{ kind: 'tool', group: 'tool', label: 'tool', gist: '', fields: null }, 'tool', 'model_moved']);
console.log('PASS a step with no name is still read');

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

// Where the server offers its actions in groups, a call reads as the action it takes, however that is given.
const grouped = (text: string) => text.trim().split('\n').flatMap(line => { const [group, actions] = line.trim().split(': '); return actions.split(' ').map(one => [group, ...one.split('>')]); });
const offered = grouped(`
  ticket: list>ticket_list create>ticket_create issue_file note>ticket_note item_add item_set sign_off>ticket_sign_off link>link_add code_ref_add code_ref_update code_ref_remove record_command command_result>command_result_view templates>template_list template_define finalisation_get>finalisation_metadata_get finalisation_artifact>finalisation_artifact_record finalisation_plan>finalisation_plan_record finalisation_observation>finalisation_observation_record
  review: request>review_request get>review_get submit>review_submit rebase>review_rebase land_review land_assert_rebase land_request land_status
  forge: pr_create pr_get pr_update pr_comments pr_comment pr_thread_resolve pr_close pr_merge ci_runs>forge_ci_runs ci_artifacts>forge_ci_artifacts releases>forge_releases download>forge_artifact_download read_status>forge_artifact_status op_status>forge_op_status issues>forge_issues issue_get>forge_issue_get issue_comment>forge_issue_comment issue_close>forge_issue_close connection_get>forge_connection_get connection_set>forge_connection_set account_stage>forge_account_stage connection_clear>forge_connection_clear project_repository_set>forge_project_repository_set ci_policy_set>forge_ci_policy_set pr_policy_set
  worktree: create>worktree_create push>worktree_push fetch>worktree_fetch status>worktree_status remove>worktree_remove request>worktree_request
  conversation: open>conv_open list>conv_list invite>conv_invite edit>conv_edit conclude>conv_conclude image>attachment_view
  ask: decision>ask_decision assistance>ask_assistance escalate answer>decision_answer list>decision_list get>decision_get revise>decision_revise withdraw>decision_withdraw
  notices: inbox subscribe subscriptions unsubscribe events>events_recent broadcast>broadcast_notice broadcast_wake
  kb: write>kb_write history>kb_history archive>kb_archive tags>tags_list query>knowledge_query
  memory: get>context_get set>context_set delete>context_delete
  vault: store>vault_store search>vault_search fetch>vault_fetch
  project: list>project_list status>project_status define>project_define milestone>milestone_set
  staff: who_knows list>staff_list org_chart expertise>expertise_set accounts>account_list worker_spawn retire>staff_retire restore>staff_restore hire>staff_hire set>staff_set pause>staff_pause delete>staff_delete seat>seat_assign position_define position_clone position_delete account_define account_delete guidance_set>startup_guidance_set guidance_backfill>startup_homes_backfill
  session: record_read record_query list>sessions_list summary>sessions_summary stoppages handover_give handover>session_handover staff_handover effort>session_effort switch>session_switch interrupt>session_interrupt input>session_input host_pause host_restart`);
for (const [group, action, tool = action] of offered) {
  const given = { ticket: 'T-1', message: 'Words', conversation: 'C-7' }, plain = step('mcp__harness__' + tool, given);
  for (const input of [{ action, args: given }, { action, ...given }, { action, args: JSON.stringify(given) }, { action: tool, args: given }]) assert.deepEqual(step('mcp__headcount__' + group, input), plain, `${group} ${JSON.stringify(input)}`);
  assert.deepEqual(step(group, { action, args: given }), plain, group + ' without its server');
}
assert.deepEqual(step('mcp__headcount__conversation', { action: 'open', args: { members: ['riley'], message: 'Hello' } }), { kind: 'said', group: 'message', to: 'riley', text: 'Hello' });
for (const args of [{ action: 'pr_get' }, '{"action":"pr_get"}']) assert.equal(step('mcp__headcount__forge', { action: 'help', args }).subject, 'forge pr_get');
assert.deepEqual([step('mcp__headcount__forge', { action: 'help' }).label, step('mcp__headcount__forge', { action: 'help' }).subject], ['Look up how to use', 'forge']);
// One this page has not heard of, or a call that names none, is still read.
assert.deepEqual([step('mcp__headcount__forge', { action: 'wiki_page', args: { name: 'Home' } }), step('mcp__headcount__forge', { args: {} }), step('mcp__headcount__vault', { action: 'toString' })].map(one => one.kind), ['headcount', 'headcount', 'headcount']);
console.log('PASS an action taken through its group reads as the action itself');
// Each is said as a person would say it, also where its name alone would not: what is listed is several.
const worded = (text: string) => text.trim().split('\n').flatMap(line => { const [group, actions] = line.trim().split(': '); return actions.split(' | ').map(one => [group, ...one.split('=')]); });
const words = worded(`
  ticket: list=List tickets | create=Create ticket | issue_file=File issue | note=Note on ticket | item_add=Add ticket item | item_set=Set ticket item | sign_off=Sign off ticket | link=Add link | code_ref_add=Add code reference | code_ref_update=Update code reference | code_ref_remove=Remove code reference | record_command=Record command output | command_result=Read command result | templates=List templates | template_define=Define template | finalisation_get=Read finalisation records | finalisation_artifact=Declare finalisation artifact | finalisation_plan=Propose finalisation plan | finalisation_observation=Record finalisation observation
  review: request=Request review | get=Read review | submit=Submit review | rebase=Carry review over a rebase | land_review=Land review | land_assert_rebase=Vouch for a clean rebase | land_request=Request landing | land_status=Check landing
  forge: pr_create=Create pull request | pr_get=Read pull request | pr_update=Update pull request | pr_comments=Read comments on pull request | pr_comment=Comment on pull request | pr_thread_resolve=Resolve pull request thread | pr_close=Close pull request | pr_merge=Merge pull request | ci_runs=Read CI runs | ci_artifacts=List CI artifacts | releases=List releases | download=Download from GitHub | read_status=Check GitHub read | op_status=Check GitHub operation | issues=List GitHub issues | issue_get=Read GitHub issue | issue_comment=Comment on GitHub issue | issue_close=Close GitHub issue | connection_get=Read GitHub connection | connection_set=Connect GitHub account | account_stage=Enroll GitHub account | connection_clear=Disconnect GitHub account | project_repository_set=Link repository to project | ci_policy_set=Set required CI checks | pr_policy_set=Set pull request policy
  worktree: create=Create worktree | push=Push worktree | fetch=Fetch worktree | status=Check worktree | remove=Remove worktree | request=Request worktree
  conversation: open=Open chat | list=List chats | invite=Invite to chat | edit=Edit chat | conclude=Conclude chat | image=Look at image
  ask: decision=Ask for a decision | assistance=Ask for help | escalate=Escalate | answer=Answer decision | list=List requests | get=Read decision | revise=Revise decision | withdraw=Withdraw decision
  notices: inbox=Read inbox | subscribe=Follow | subscriptions=List what is followed | unsubscribe=Stop following | events=Read recent events | broadcast=Announce | broadcast_wake=Set waking by announcements
  kb: write=Write article | history=Read history of article | archive=Archive article | tags=List tags | query=Query knowledge
  memory: get=Read memory | set=Set memory | delete=Delete memory
  vault: store=Store vault item | search=Search the vault | fetch=Fetch vault item
  project: list=List projects | status=Read project status | define=Define project | milestone=Set milestone
  staff: who_knows=Ask who knows | list=List the team | org_chart=Read the org chart | expertise=Set expertise | accounts=List accounts | worker_spawn=Spawn worker | retire=Retire worker | restore=Restore worker | hire=Hire worker | set=Set worker | pause=Pause worker | delete=Delete worker | seat=Assign seat | position_define=Define role | position_clone=Clone role | position_delete=Delete role | account_define=Define account | account_delete=Delete account | guidance_set=Set guidance | guidance_backfill=Write guidance into homes
  session: record_read=Read record | record_query=Search records | list=List sessions | summary=Summarise sessions | stoppages=List stoppages | handover_give=Hand over | handover=Ask for a handover | staff_handover=Hand over an agent's work | effort=Set effort | switch=Switch session | interrupt=Interrupt session | input=Type into session | host_pause=Pause or resume all agents | host_restart=Restart the host`);
for (const [group, action, label] of words) assert.equal(step('mcp__headcount__' + group, { action, args: {} }).label, label, `${group} ${action}`);
assert.deepEqual(words.map(([group, action]) => `${group} ${action}`), offered.map(([group, action]) => `${group} ${action}`), 'every action offered has its words here');
// One that stands alone is said the same; a word that already says several takes no s.
assert.deepEqual([step('mcp__harness__ticket_list', {}).label, step('mcp__harness__tags_list', {}).label, step('mcp__harness__sessions_list', {}).label, step('mcp__harness__forge_ci_runs', {}).label],
  ['List tickets', 'List tags', 'List sessions', 'Read CI runs']);
console.log('PASS an action is said in plain words, and what is listed is several');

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
