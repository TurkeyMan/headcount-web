// What one step of a session was, said so it can be read: a command run in a shell, a file read or written, an action
// taken in Headcount, a message sent to someone, a note of where the work stands or of why it stopped, or some other
// tool. Nothing here draws.

const HEADCOUNT = /^(?:mcp__)?(?:harness|headcount)(?:__\.|__|\.)(.+)$/;
// A name with none of that in front is still Headcount's when it starts as its actions do.
const BARE = /^(?:ticket|item|review|land|conv|broadcast|ask|decision|inbox|kb|context|vault|pr|forge|worktree|staff|session|sessions|position|seat|project|status|rest|subscribe|unsubscribe|subscriptions|whoami|who_knows|org_chart|search|escalate|handover|record|events|link|milestone|expertise|tags|template|account)(?:_[a-z_]+)?$/;
const SHELL = /^(?:bash|powershell|pwsh|shell|shell_command|local_shell|exec_command|container\.exec|functions\.(?:shell|exec_command))$/i;
const FILE = { read: 'Read', write: 'Write', edit: 'Edit', multiedit: 'Edit', notebookedit: 'Edit', view: 'Read', read_file: 'Read', write_file: 'Write', replace: 'Edit' };

const NOUN = { ticket: 'ticket', item: 'ticket item', review: 'review', land: 'landing', conv: 'chat', kb: 'article', context: 'memory', vault: 'vault item', pr: 'pull request',
  forge: 'GitHub', worktree: 'worktree', staff: 'worker', session: 'session', sessions: 'sessions', position: 'role', seat: 'seat', project: 'project', decision: 'decision',
  record: 'record', events: 'events', link: 'link', milestone: 'milestone', expertise: 'expertise', tags: 'tags', template: 'template', account: 'account' };
const VERB = { get: 'Read', read: 'Read', list: 'List', view: 'Look at', update: 'Update', set: 'Set', create: 'Create', define: 'Define', post: 'Post in', open: 'Open', write: 'Write', add: 'Add',
  remove: 'Remove', delete: 'Delete', push: 'Push', fetch: 'Fetch', status: 'Check', request: 'Request', submit: 'Submit', merge: 'Merge', comment: 'Comment on', comments: 'Read comments on',
  store: 'Store', search: 'Search', archive: 'Archive', history: 'Read history of', note: 'Note on', sign: 'Sign off', answer: 'Answer', withdraw: 'Withdraw', revise: 'Revise',
  conclude: 'Conclude', invite: 'Invite to', edit: 'Edit', assign: 'Assign', hire: 'Hire', retire: 'Retire', restore: 'Restore', pause: 'Pause', end: 'End', switch: 'Switch',
  summary: 'Summarise', recent: 'Read recent', query: 'Query', rebase: 'Rebase', resolve: 'Resolve', close: 'Close', give: 'Give', clone: 'Clone' };
const SAID = { whoami: 'Read own seat', who_knows: 'Ask who knows', org_chart: 'Read the org chart', search: 'Search', inbox: 'Read inbox', escalate: 'Escalate', subscribe: 'Follow',
  unsubscribe: 'Stop following', subscriptions: 'List what is followed', status_update: 'Set status', rest_note: 'Rest', ask_decision: 'Ask for a decision', ask_assistance: 'Ask for help',
  broadcast_notice: 'Announce', broadcast_wake: 'Set waking by announcements', ticket_sign_off: 'Sign off ticket', forge_op_status: 'Check GitHub operation', pr_thread_resolve: 'Resolve pull request thread',
  project_status: 'Read project status', knowledge_query: 'Query knowledge', forge_issues: 'List GitHub issues',
  // Those whose name, taken word by word, says it badly.
  decision_list: 'List requests', attachment_view: 'Look at image', forge_ci_runs: 'Read CI runs', forge_ci_artifacts: 'List CI artifacts', forge_releases: 'List releases',
  forge_artifact_download: 'Download from GitHub', forge_artifact_status: 'Check GitHub read', forge_account_stage: 'Enroll GitHub account', forge_connection_set: 'Connect GitHub account',
  forge_connection_clear: 'Disconnect GitHub account', forge_project_repository_set: 'Link repository to project', forge_ci_policy_set: 'Set required CI checks',
  review_rebase: 'Carry review over a rebase', land_assert_rebase: 'Vouch for a clean rebase', record_query: 'Search records', stoppages: 'List stoppages', handover_give: 'Hand over',
  session_handover: 'Ask for a handover', staff_handover: 'Hand over an agent\'s work', session_effort: 'Set effort', session_interrupt: 'Interrupt session', session_input: 'Type into session',
  host_pause: 'Pause or resume all agents', host_restart: 'Restart the host', staff_list: 'List the team', worker_spawn: 'Spawn worker', startup_guidance_set: 'Set guidance',
  startup_homes_backfill: 'Write guidance into homes', issue_file: 'File issue', code_ref_add: 'Add code reference', code_ref_update: 'Update code reference', code_ref_remove: 'Remove code reference',
  record_command: 'Record command output', command_result_view: 'Read command result', finalisation_metadata_get: 'Read finalisation records', finalisation_artifact_record: 'Declare finalisation artifact',
  finalisation_plan_record: 'Propose finalisation plan', finalisation_observation_record: 'Record finalisation observation', vault_search: 'Search the vault' };
// Which family an action belongs to, for its mark.
const FAMILY = [[/^(?:ticket|item|review|land|milestone)/, 'tickets'], [/^(?:decision|ask_decision)/, 'decision'], [/^(?:conv|broadcast|ask|inbox|escalate)/, 'chats'],
  [/^(?:pr|forge|worktree)/, 'pull'], [/^(?:kb|context|vault|search|who_knows|knowledge|record|tags)/, 'knowledge'], [/^(?:staff|session|sessions|whoami|org_chart|position|seat|handover|expertise)/, 'team']];
// The argument that names what an action is about, in the order they are looked for.
const ABOUT = ['ticket', 'conversation', 'pr', 'review', 'decision', 'article', 'slug', 'handle', 'to', 'name', 'key', 'operation', 'query', 'q'];
// Actions whose point is words for someone else: these are shown as said, not as steps.
const SPOKEN = { conv_post: ['conversation'], conv_open: ['members', 'title'], broadcast_notice: ['to', 'position'], ask_decision: ['to', 'of'], ask_assistance: ['to', 'of'], escalate: ['to'] };
const WORDS = ['message', 'text', 'body', 'question', 'request', 'summary'];

// A server may offer its actions in groups: `forge` told to take the action `pr_get`. Within its group an action goes by a
// short name, which is mostly its own name without the start they share: { group: [start, those named otherwise] }.
const GROUPS = {
  ticket: ['ticket_', { link: 'link_add', templates: 'template_list', command_result: 'command_result_view', finalisation_get: 'finalisation_metadata_get',
    finalisation_artifact: 'finalisation_artifact_record', finalisation_plan: 'finalisation_plan_record', finalisation_observation: 'finalisation_observation_record' }],
  review: ['review_'], worktree: ['worktree_'], vault: ['vault_'], memory: ['context_'],
  forge: ['forge_', { download: 'forge_artifact_download', read_status: 'forge_artifact_status', account_stage: 'forge_account_stage', project_repository_set: 'forge_project_repository_set' }],
  conversation: ['conv_', { image: 'attachment_view' }], kb: ['kb_', { tags: 'tags_list', query: 'knowledge_query' }], project: ['project_', { milestone: 'milestone_set' }],
  ask: ['decision_', { decision: 'ask_decision', assistance: 'ask_assistance', escalate: 'escalate' }], notices: ['', { events: 'events_recent', broadcast: 'broadcast_notice' }],
  staff: ['staff_', { expertise: 'expertise_set', accounts: 'account_list', seat: 'seat_assign', guidance_set: 'startup_guidance_set', guidance_backfill: 'startup_homes_backfill' }],
  session: ['session_', { list: 'sessions_list', summary: 'sessions_summary', stoppages: 'stoppages' }],
};
// An action may go by its own name in a group too. These are the ones BARE does not know.
const OWN = new Set(['issue_file', 'code_ref_add', 'code_ref_update', 'code_ref_remove', 'worker_spawn', 'host_pause', 'host_restart', ...Object.values(GROUPS).flatMap(([, others = {}]) => Object.values(others))]);

const parsed = input => { try { const value = JSON.parse(input); return value && typeof value === 'object' && !Array.isArray(value) ? value : null; } catch { return null; } };
const firstLine = text => String(text ?? '').trim().split('\n')[0];
const about = value => Array.isArray(value) ? value.map(about).join(', ') : typeof value === 'number' ? String(value) : String(value ?? '');
const pullOf = value => /\/pull\/(\d+)/.exec(String(value))?.[1];

/** What a call to a group gives its action: in `args`, beside the action, or in `args` as text. */
const givenTo = ({ action, args, ...beside }) => ({ ...beside, ...(typeof args === 'string' ? parsed(args) : args) });
/** The own name of an action of a group. */
function ownName(group, action) {
  const [start, others = {}] = GROUPS[group];
  return Object.hasOwn(others, action) ? others[action] : OWN.has(action) || action.includes('_') && BARE.test(action) ? action : start + action;
}

function headcount(action, args) {
  const said = SAID[action];
  const [noun, ...rest] = action.split('_'), verb = VERB[rest.at(-1)] ?? VERB[rest[0]];
  // What is listed is several: tickets, not a ticket.
  const label = said ?? (NOUN[noun] && verb ? `${verb} ${[NOUN[noun], ...rest.slice(0, -1).filter(word => !VERB[word])].join(' ')}`.replace(/^(List .*[^s])$/, '$1s') : action.replace(/_/g, ' ').replace(/^./, c => c.toUpperCase()));
  const key = args ? ABOUT.find(name => args[name] !== undefined && args[name] !== '') : null;
  const subject = !key ? '' : key === 'pr' && pullOf(args.pr) ? '#' + pullOf(args.pr) : key === 'article' || key === 'slug' ? (String(args[key]).startsWith('kb:') ? '' : 'kb:') + args[key]
    : (key === 'handle' || key === 'to') && /^[a-z0-9][a-z0-9_-]*$/.test(String(args[key])) ? '@' + args[key] : about(args[key]);
  const others = args ? Object.entries(args).filter(([name, value]) => name !== key && value !== undefined && value !== null && value !== '') : [];
  const gist = others.find(([, value]) => typeof value === 'string')?.[1] ?? '';
  return { kind: 'headcount', icon: FAMILY.find(([test]) => test.test(action))?.[1] ?? 'settings', label, subject, gist: firstLine(gist), fields: others.map(([name, value]) => ({ name, value: typeof value === 'string' ? value : JSON.stringify(value) })) };
}

/**
 * Describes a step { name, input, output }:
 *   { kind: 'shell', label, command, language }       a command; label is what the agent said it was for, if it did
 *   { kind: 'file', label, paths: [path] }             a file read, written or edited
 *   { kind: 'headcount', icon, label, subject, gist, fields: [{ name, value }] }   an action in Headcount
 *   { kind: 'said', to, text }                         words sent to someone, to be shown as said
 *   { kind: 'rest', why, text }                        the note left on stopping: why in a word, and what it says
 *   { kind: 'status', why, text }                      a line on where the work stands; why is the ticket it is about
 *   { kind: 'script', code }                           a script one program writes to run several actions at once; the
 *       actions it ran follow it as steps of their own
 *   { kind: 'tool', label, gist }                      anything else
 * `group` is the short word a run of such steps is counted under.
 */
export function stepOf({ name, input }) {
  if (typeof name !== 'string' || !name) name = 'tool';   // a record may hold an entry this page does not know, with no name
  // One program runs its actions from a script it writes; the script is code, not arguments.
  if (name === 'exec' && !parsed(input)) return { kind: 'script', group: 'script', code: String(input ?? '') };
  const raw = String(input ?? '');
  let args = parsed(input), known = HEADCOUNT.exec(name)?.[1] ?? (BARE.test(name) || Object.hasOwn(GROUPS, name) && args?.action ? name : null);
  if (known) {
    if (Object.hasOwn(GROUPS, known) && typeof args?.action === 'string') {
      const { action } = args;
      args = givenTo(args);
      if (action === 'help') return { ...headcount(known, null), group: 'Headcount', label: 'Look up how to use', subject: [known, args.action].filter(Boolean).join(' ') };
      known = ownName(known, action);
    }
    if (known === 'status_update' && typeof args?.text === 'string') return { kind: 'status', group: 'status', why: args.ticket ? about(args.ticket) : '', text: args.text };
    if (known === 'rest_note' && args) return { kind: 'rest', group: 'rest', why: [String(args.category ?? '').replace(/-/g, ' '), args.on ? 'on ' + args.on : ''].filter(Boolean).join(' '), text: String(args.reason ?? '') };
    const words = args && SPOKEN[known] ? WORDS.map(key => args[key]).find(value => typeof value === 'string' && value.trim()) : null;
    if (words) return { kind: 'said', group: 'message', to: about(SPOKEN[known].map(key => args[key]).find(value => value !== undefined && value !== '') ?? '') || 'everyone', text: words };
    return { group: 'Headcount', ...headcount(known, args) };
  }
  if (SHELL.test(name)) {
    const given = args ? args.command ?? args.cmd ?? args.script ?? '' : raw, parts = Array.isArray(given) ? given.map(String) : null;
    // A program asked to run one line of a shell gives the shell, a switch, then the line.
    const command = parts ? (parts.length >= 3 && /^-/.test(parts.at(-2)) ? parts.at(-1) : parts.join(' ')) : String(given);
    const language = /powershell|pwsh/i.test(name) || /powershell|pwsh/i.test(parts?.[0] ?? '') ? 'powershell' : 'bash';
    return { kind: 'shell', group: 'shell', label: typeof args?.description === 'string' ? args.description : '', command: command.trim(), language };
  }
  const file = FILE[name.toLowerCase().replace(/^functions\./, '')];
  if (file) {
    const path = args ? args.file_path ?? args.path ?? args.notebook_path ?? args.filename : /^\S+$/.test(raw.trim()) ? raw.trim() : null;
    if (typeof path === 'string' && path) return { kind: 'file', group: file, label: file, paths: [path] };
  }
  if (/apply_patch$/.test(name)) {
    const text = args ? String(args.input ?? args.patch ?? '') : raw, paths = [...text.matchAll(/^\*\*\* (?:Add|Update|Delete) File: (.+)$/gm)].map(match => match[1].trim());
    if (paths.length) return { kind: 'file', group: 'Edit', label: 'Edit', paths, patch: text };
  }
  const tool = /^mcp__(.+?)__(.+)$/.exec(name);
  return { kind: 'tool', group: tool ? tool[2] : name, label: tool ? `${tool[2].replace(/_/g, ' ')} · ${tool[1].replace(/_/g, ' ')}` : name,
    gist: firstLine(args ? Object.values(args).find(value => typeof value === 'string') ?? raw : raw), fields: args ? Object.entries(args).map(([key, value]) => ({ name: key, value: typeof value === 'string' ? value : JSON.stringify(value) })) : null };
}

const SHELL_WORD = /\s*(?:#[^\n]*|"(?:\\.|[^"\\])*"?|'[^']*'?|\$\{[^}]*\}|\$[\w?!@*#]+|\$\(|&&|\|\||[|;]|\d?>>?(?:&\d)?|<<-?\s*['"]?\w+['"]?|(?<=\s|^)--?[A-Za-z][\w-]*|[^\s"'$|;&<>()]+|.)/gy;
/**
 * A command cut into [{ text, kind }] for colouring: kind is 'comment', 'string', 'variable', 'operator', 'flag',
 * 'command' (the program a line or a stage of a pipe starts with) or '' for the rest. `language` is 'bash' or 'powershell'.
 */
export function shellTokens(command, language = 'bash') {
  const out = [];
  let starts = true;
  for (const match of String(command).matchAll(SHELL_WORD)) {
    const whole = match[0], word = whole.trimStart(), space = whole.slice(0, whole.length - word.length);
    if (space) { out.push({ text: space, kind: '' }); if (space.includes('\n') && !/\\\s*$|`\s*$/.test(out.at(-2)?.text ?? '')) starts = true; }
    if (!word) continue;
    const kind = word[0] === '#' && (language === 'powershell' || !out.at(-1) || /\s$/.test(out.at(-1).text) || out.at(-1).kind === 'operator') ? 'comment'
      : word[0] === '"' || word[0] === "'" ? 'string' : word[0] === '$' ? 'variable' : /^(?:&&|\|\||[|;]|\d?>>?(?:&\d)?|<<.*)$/.test(word) ? 'operator'
      : /^--?[A-Za-z]/.test(word) && !starts ? 'flag' : starts && /^[\w./\\~:-]+$/.test(word) && !/^\w+=/.test(word) ? 'command' : '';
    out.push({ text: word, kind });
    if (kind === 'operator' && /^(?:&&|\|\||[|;])$/.test(word)) starts = true; else if (kind !== 'comment' && !(/^\w+=/.test(word) && starts)) starts = false;
  }
  return out;
}
