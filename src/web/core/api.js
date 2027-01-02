// Everything the client asks of one company on Serve, by name. A user interface calls these functions and
// never writes a route or a tool name itself.
//
// Reads return the server's JSON. Changes go through the write journal, so an outcome that was never learned is
// recorded for the person to check and is never sent twice. Every change takes a last `options` argument:
// { recovery: the client route where the result can be checked, draft: the draft that stays locked meanwhile }.
// Reads take an AbortSignal where a view may want to give up on them.
import { acceptRoute, acceptTool, writeRefs } from './write-journal.js';

/**
 * The four ways a request reaches a company, built from a reader and a write journal.
 * base: the company's API prefix, as given to the reader.
 */
export function createTransport({ reader, journal, base }) {
  return {
    /** A GET. */
    read: (path, signal) => reader.get(path, signal),
    /** A read the server takes as a POST. Nothing changes, so it is not journalled. */
    ask: (path, body, signal) => reader.post(path, body, signal),
    /** A read offered only as a tool. Not journalled. */
    query: async (name, args = {}, signal) => {
      const { response, json } = await reader.request('tool/' + name, { body: args, signal });
      if (!response.ok || json?.ok !== true) throw new Error(json?.error || response.statusText);
      return json.result;
    },
    /** A change made through a plain route. */
    change: (path, body, { recovery, draft } = {}) => journal.send(base + path, body, path, acceptRoute, recovery, draft),
    /** A change made through a tool; gives the tool's result. */
    run: async (name, args = {}, { recovery, draft } = {}) =>
      (await journal.send(base + 'tool/' + name, args, `${name} ${writeRefs(args)}`.trim(), acceptTool, recovery, draft)).result,
  };
}

const enc = encodeURIComponent;
/** A path with its query; empty, null and undefined values are left out, arrays repeat the name. */
function withQuery(path, params) {
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(params ?? {})) {
    for (const one of Array.isArray(value) ? value : [value]) if (one !== undefined && one !== null && one !== '') query.append(name, String(one));
  }
  const text = query.toString();
  return text ? `${path}?${text}` : path;
}
/** The folder owners the server keeps working folders for. */
const FOLDER_OWNERS = { project: 'project', session: 'session', staff: 'staff', position: 'positions' };
function folderPath(owner, id) {
  if (!Object.hasOwn(FOLDER_OWNERS, owner)) throw new Error('Unknown folder owner: ' + owner);
  return `${FOLDER_OWNERS[owner]}/${enc(id)}/workdirs`;
}

/** The named API over a transport (see createTransport). */
export function createApi({ read, ask, query, change, run }) {
  return {
    /**
     * The shared picture of the company: who is here, what they are doing, what waits on the person. With { retired: false }
     * those who have retired are only counted, in `retired`; an older server sends them all the same.
     */
    state: (signal, { retired = true } = {}) => retired ? read('state', signal) : read('state?retired=0', signal),
    /** Display labels for references such as T-1 or kb:slug; at most 256 at a time. */
    refLabels: (refs, signal) => read(withQuery('ref-labels', { refs: refs.join(',') }), signal),
    settings: signal => read('settings', signal),

    staff: {
      /** Those who have retired, as `state` gives them. An older server has no such list, and sends them with the state. */
      retired: signal => read('retired', signal),
      get: (handle, signal) => read('staff/' + enc(handle), signal),
      progress: (handle, signal) => read(`staff/${enc(handle)}/progress`, signal),
      /** Recent activity, newest first; `before` is the `older` cursor of the page before. */
      activity: (handle, { before } = {}, signal) => read(withQuery(`staff/${enc(handle)}/activity`, { before }), signal),
      /** { handle, name, kind, position, account?, model?, effort?, persona? } */
      hire: (person, options) => run('staff_hire', person, options),
      /** { handle, name?, model?, account?, effort?, persona?, expertise? } */
      update: (changes, options) => run('staff_set', changes, options),
      pause: (handle, paused, { now } = {}, options) => run('staff_pause', { handle, paused, ...(now === undefined ? {} : { now }) }, options),
      handOver: (handle, to, note, options) => run('staff_handover', { handle, to, ...(note ? { note } : {}) }, options),
      retire: (handle, options) => run('staff_retire', { handle }, options),
      /** Brings a retired worker back to their pool. Gives { restored, position, continued_session }. */
      restore: (handle, options) => run('staff_restore', { handle }, options),
      /** Gives { files_failed, native_unresolved, tombstone }. */
      delete: (handle, options) => run('staff_delete', { handle }, options),
      /** { handle, position, until? } */
      assignSeat: (seat, options) => run('seat_assign', seat, options),
      removeSeat: (handle, position, options) => run('seat_assign', { handle, position, remove: true }, options),
      /** { position, ticket?, brief?, model?, account?, effort? }; gives { worker }. */
      spawnWorker: (request, options) => run('worker_spawn', request, options),
    },

    host: {
      pause: (paused, options) => run('host_pause', { paused }, options),
      stoppages: signal => read('stoppages', signal),
    },

    sessions: {
      get: (id, signal) => read('session/' + enc(id), signal),
      /** The session's own log, newest `tail` lines. */
      log: (id, { tail = 400 } = {}, signal) => read(withQuery(`session/${enc(id)}/log`, { tail }), signal),
      /** The provider's record of the session, newest `tail` entries. */
      record: (id, { tail = 400 } = {}, signal) => read(withQuery(`session/${enc(id)}/record`, { tail }), signal),
      /** What the company has for the session's agent, the newest `limit`: each waiting or received, and where in the record it landed. */
      notices: (id, { limit = 50 } = {}, signal) => read(withQuery(`session/${enc(id)}/notices`, { limit }), signal),
      input: (session, text, options) => run('session_input', { session, text }, options),
      /** Stops the turn in progress; refused when the session has moved past `expectedTurns`. */
      interrupt: (session, expectedTurns, options) => run('session_interrupt', { session, expected_turns: expectedTurns }, options),
      /** { session, model?, account?, effort? } */
      switchModel: (request, options) => run('session_switch', request, options),
      cancelSwitch: (session, options) => run('session_switch', { session, cancel: true }, options),
      /** As switchModel, but a fresh session continues from a handover note. */
      handOver: (request, options) => run('session_handover', request, options),
      /** effort null clears the override; `expected` is the { model, account } the choice was made for. */
      setEffort: (session, effort, expected, options) => run('session_effort', { session, effort, expected }, options),
      /** Lets a session its provider stopped, or one that failed, go on from where it was. `to` may name another { model, account, effort } to go on with. Answers { told }. */
      goOn: (session, to = {}, options) => change(`session/${enc(session)}/continue`, to, options),
    },

    conversations: {
      /**
       * One conversation with its messages. `window` picks which: { aroundId, before, after } for the messages
       * around one, { beforeId } for the page older than one, nothing for the latest.
       */
      get: (id, { aroundId, before, after, beforeId } = {}, signal) => read(withQuery('conversation/' + enc(id),
        aroundId === undefined ? { before_id: beforeId } : { around_id: aroundId, before, after }), signal),
      /** The person's conversations, a page at a time: { mode, query, status, cursor, limit }. */
      page: (filter, signal) => read(withQuery('conversation-page', filter), signal),
      /** Every conversation, for a company that has no paged index. */
      all: signal => read('conversations', signal),
      /** { conversation, message, images? } */
      post: (message, options) => run('conv_post', message, options),
      /** { members, message?, images?, title?, agenda?, tags? }; gives "Opened C-n". */
      open: (conversation, options) => run('conv_open', conversation, options),
      invite: (conversation, members, options) => run('conv_invite', { conversation, members }, options),
      /** changes: { title?, agenda?, tags? } */
      edit: (conversation, changes, options) => run('conv_edit', { conversation, ...changes }, options),
      setTags: (conversation, tags, options) => run('conv_edit', { conversation, tags }, options),
      conclude: (conversation, summary, options) => run('conv_conclude', { conversation, summary }, options),
    },

    attention: {
      /** Requests waiting on the person and requests they made: { asked_of_you, asked_by_you }. */
      decisions: signal => query('decision_list', {}, signal),
      decision: (request, signal) => query('decision_get', { request }, signal),
      /** { request, choice, answer?, expected_card }; refused when the card changed since it was shown. */
      answer: (answer, options) => run('decision_answer', answer, options),
      inbox: ({ collaborationsOnly = false } = {}, signal) => read(withQuery('inbox', { collaborations_only: collaborationsOnly ? 1 : undefined }), signal),
      markInboxRead: options => change('inbox/read', {}, options),
      markCollaborationsRead: (fromId, throughId, options) => change('inbox/read', { collaborations_only: true, from_id: fromId, through_id: throughId }, options),
      /** { recipients, message, delivery, ticket? }; gives { recipients }. */
      broadcast: (notice, options) => run('broadcast_notice', notice, options),
    },

    tickets: {
      /** A page of tickets: { state: [...], tag: [...], project, cursor }. */
      list: ({ state, tag, project, cursor } = {}, signal) => read(withQuery('tickets', { filters: 1, state, tag, project, cursor }), signal),
      get: (id, signal) => read('ticket/' + enc(id), signal),
      /** Gives text that starts with the new ticket's id. */
      create: (ticket, options) => run('ticket_create', ticket, options),
      /** { ticket, ...changed fields } */
      update: (changes, options) => run('ticket_update', changes, options),
      /** { on, kind, text, reason? } */
      addItem: (item, options) => run('item_add', item, options),
      /** { item, text?, state?, outcome?, reason? } */
      setItem: (item, options) => run('item_set', item, options),
      addCodeRef: (reference, options) => run('code_ref_add', reference, options),
      updateCodeRef: (reference, options) => run('code_ref_update', reference, options),
      removeCodeRef: (ticket, reference, version, options) => run('code_ref_remove', { ticket, reference, version }, options),
    },

    projects: {
      list: signal => read('projects', signal),
      /** Creates or changes a project: { slug, name?, lead?, status?, health?, now? }. */
      define: (project, options) => run('project_define', project, options),
    },

    /**
     * Pull requests, each named by its address. The words in every answer come from GitHub. `get` and `checks` ask
     * GitHub, which the server does not wait for: it answers { status: 'pending', operation }, and `read` tells how
     * that read went.
     */
    pulls: {
      /** What GitHub says of one now, under `pull_request`: title, author, body, state, branches, whether it conflicts. A server from before it could read one refuses with "No such tool". */
      get: (url, signal) => query('pr_get', { pr: url }, signal),
      /** The runs of checks on its head, as `runs`, each with workflow, status, conclusion and url. */
      checks: (url, signal) => query('forge_ci_runs', { url }, signal),
      /** How a read of GitHub went, by its number: `status` pending, ready with what was asked for beside it, or failed with `error`. Only who began it is told. */
      read: (operation, signal) => query('forge_artifact_status', { operation }, signal),
      /** The reviews and comments the server has kept of one tied to a ticket: reviews, conversation, inline, threads, observed_at. */
      comments: (url, signal) => query('pr_comments', { pr: url }, signal),
    },

    knowledge: {
      /** One batch of a search: { query?, tags, types, continuation? }. Repeat with the continuation it gives until `complete`. */
      search: (request, signal) => query('knowledge_query', request, signal),
      read: (slug, signal) => query('kb_read', { slug }, signal),
      version: (slug, version, signal) => query('kb_read', { slug, version }, signal),
      history: (slug, signal) => query('kb_history', { slug }, signal),
      /**
       * { slug?, title, body, tags, note?, expected_version? }; gives { slug } as "kb:<slug>". Where the article is at another
       * version than the one expected, the server refuses with code 'VERSION_CHANGED'; an older server does not look.
       */
      write: (article, options) => run('kb_write', article, options),
      archive: (slug, options) => run('kb_archive', { slug }, options),
    },

    memory: {
      list: (scope, signal) => read(withQuery('memory', { scope }), signal),
      get: (scope, key, signal) => read(withQuery('memory', { scope, key }), signal),
      /** { scope, key, value, summary, expected_updated_at? }: when it was changed last as it was read, or '' for a new one. An older server does not look. */
      set: (entry, options) => run('context_set', entry, options),
      delete: (scope, key, options) => run('context_delete', { scope, key }, options),
    },

    roles: {
      list: signal => read('positions', signal),
      /** Creates or changes a role; the fields are the server's position fields. */
      /**
       * { slug, ...what changes, expected_model_choices_version? }: the `model_choices_version` its accounts and models were read
       * with, or '' where there is to be no such role yet. Otherwise it is refused with code 'VERSION_CHANGED' and nothing is
       * saved. An older server gives no such version and does not look.
       */
      define: (position, options) => run('position_define', position, options),
      clone: (source, slug, title, options) => run('position_clone', { source, slug, title }, options),
      delete: (slug, expectedPositionId, options) => run('position_delete', { slug, expected_position_id: expectedPositionId }, options),
    },

    /** Working folders of a project, session, staff member or position. */
    folders: {
      get: (owner, id, signal) => read(folderPath(owner, id), signal),
      /** `version` is the one read; the server refuses a stale one. */
      set: (owner, id, folders, version, options) => change(folderPath(owner, id), { folders, version }, options),
    },

    accounts: {
      list: signal => read('accounts', signal),
      history: (name, signal) => read(`accounts/${enc(name)}/history`, signal),
      usageHistory: signal => read('usage-history', signal),
      modelOptions: signal => read('model-options', signal),
      /** Asks the providers again; one account by name, or all of them. */
      refresh: (name, options) => change('accounts/refresh', name === undefined ? {} : { name }, options),
      /** { name, provider?, kind?, value?, default_model, note, plan?, plan_usd_month? } */
      define: (account, options) => run('account_define', account, options),
      delete: (name, options) => run('account_delete', { name }, options),
    },

    cost: {
      /** scope: company, project, staff, ticket or session; window: 1h, 24h, 7d, 30d or all. */
      burn: ({ scope, window, id }, signal) => read(withQuery('burn', { scope, window, id }), signal),
    },

    guidance: {
      company: signal => read('company-guidance', signal),
      setCompany: (name, text, options) => run('startup_guidance_set', { company: { name, text } }, options),
      /** Sets the startup guidance of one project; "" clears it. */
      setProject: (slug, text, options) => run('startup_guidance_set', { projects: [{ slug, text }] }, options),
      reviewCriteria: signal => read('review-criteria', signal),
      setCompanyReviewCriteria: (criteria, options) => run('startup_guidance_set', { review_criteria: { company: criteria } }, options),
      setProjectReviewCriteria: (slug, criteria, options) => run('startup_guidance_set', { review_criteria: { projects: [{ slug, criteria }] } }, options),
      setRoleReviewCriteria: (slug, criteria, options) => run('startup_guidance_set', { review_criteria: { roles: [{ slug, criteria }] } }, options),
    },

    forge: {
      accounts: signal => read('forge/accounts', signal),
      project: (slug, signal) => read(`project/${enc(slug)}/forge`, signal),
      prPolicy: (project, signal) => read(withQuery('pr-policy', { project }), signal),
      /** { project?, behind_limit } */
      setPrPolicy: (policy, options) => run('pr_policy_set', policy, options),
      /** Starts a GitHub App connection; gives { url, attempt } for the person's browser. */
      beginConnect: (request, options) => change('forge/connect/begin', request, options),
      finishConnect: (attempt, options) => change('forge/connect/finish', { attempt }, options),
      /** { token, label, account_id?, expected_generation? } */
      connectToken: (request, options) => change('forge/token/connect', request, options),
      setTokenAccess: (accountId, expectedGeneration, access, options) =>
        change('forge/token/access', { account_id: accountId, expected_generation: expectedGeneration, access }, options),
      refreshToken: (accountId, expectedGeneration, options) =>
        change('forge/token/refresh', { account_id: accountId, expected_generation: expectedGeneration }, options),
      disconnectToken: (accountId, expectedGeneration, options) =>
        change('forge/token/disconnect', { account_id: accountId, expected_generation: expectedGeneration }, options),
      clearConnection: (accountId, expectedGeneration, options) =>
        run('forge_connection_clear', { account_id: accountId, expected_generation: expectedGeneration }, options),
      /** Links a repository to a project, or unlinks it with base null: { project, account_id, repository_id, base, access? }. */
      setProjectRepository: (link, options) => run('forge_project_repository_set', link, options),
      /** { project, gate } or { account_id, repository, checks } */
      setCiPolicy: (policy, options) => run('forge_ci_policy_set', policy, options),
    },

    /** What the person follows beyond their own work: [{ id, target_type, target, project?, unassigned_only? }]. */
    watches: {
      list: signal => query('subscriptions', {}, signal),
      /** { target_type, target, project?, unassigned_only? } */
      add: (watch, options) => run('subscribe', watch, options),
      remove: (id, options) => run('unsubscribe', { id }, options),
    },

    /**
     * The companies this one has agreed to chat with, for whoever manages it, signed in themselves. A pair is
     * { pair, name, state, peer: { server, company, id, title }, local, dials, made_at, trouble, code }.
     */
    pairs: {
      /** { server, company, pairs, chats: [{ name, server, company, paired, chats, waiting, since }] }: the two IDs are this company's own. */
      list: signal => read('pairs', signal),
      /** Who an invitation is from and where it leads, before it is taken up: { invitation: { pair, from: { server, company, id, title }, address, until, local } }. Nobody is contacted. */
      read: (invitation, signal) => ask('pairs/read', { invitation }, signal),
      /** { company, server?, name? }; gives { pair, invitation, until }. The invitation is told once. */
      invite: (wanted, options) => change('pairs/invite', wanted, options),
      /** { invitation, name? }; gives { pair }. Asked again with the same invitation, it finishes the same pair. */
      accept: (taken, options) => change('pairs/accept', taken, options),
      /** { pair, code }: the code the manager who accepted is shown. */
      confirm: (pair, code, options) => change('pairs/confirm', { pair, code }, options),
      end: (pair, options) => change('pairs/end', { pair }, options),
      /** Gives up what waits for a company this one is not paired with: { name, server, company }; gives { dropped }. */
      drop: (whose, options) => change('pairs/drop', whose, options),
    },

    /**
     * Access between this company and others, for whoever manages it, signed in themselves: one asks, the other grants.
     * A request is { request, direction: asked|received, state: asked|pending|granted|active|refused|withdrawn|lapsed|ended,
     * name, local, peer: { server, company, id, title, address }, identity: claimed|checked, permissions: { ours, theirs },
     * missing: [grant|check|their_check|live], terms, code, code_until, crossed, waiting, trouble, deadline, made_at,
     * active_at, ended_at, asked_by, granted_by, ended_by }. A refusal has a fixed `code` beside its words.
     */
    access: {
      /** { server, company, address, operations, access, chats }: the IDs and the public address are this company's and its server's own. */
      list: signal => read('access', signal),
      /** This side's own record of a request, for the other side: { record, self, other }, each side { server, company, address }. Any member may read it. */
      record: (request, signal) => read('access/' + enc(request), signal),
      /** { to: { server, company }, permissions: { ours, theirs }, name? }; gives { access, again }. No server means this one. */
      ask: (wanted, options) => change('access/ask', wanted, options),
      /** Lays another company's request before this one, as any member may; gives { delivered }. It allows nothing. */
      deliver: (record, options) => change('access/deliver', { record }, options),
      /** Says who the other side is, by { record, address } read at its server or by { code } its manager told. `terms`: those of the request as shown. Gives { access }. */
      check: (request, terms, by, options) => change('access/check', { request, terms, ...by }, options),
      /** Grants what was shown: `terms` are those of the request as shown. Gives { access }. */
      grant: (request, terms, name, options) => change('access/grant', { request, terms, ...(name ? { name } : {}) }, options),
      /** Refuses, withdraws or ends, whichever the request has come to. It is final. Gives { access }. */
      end: (request, options) => change('access/end', { request }, options),
      /** The request as a text to hand to the other company's manager: { text }. It holds no secret. */
      text: (request, signal) => ask('access/text', { request }, signal),
      /** Takes such a text; gives { access }. */
      open: (text, options) => change('access/open', { text }, options),
      /** Gives up what waits for a company this one has no access to: { name, server, company }; gives { dropped }. */
      drop: (whose, options) => change('access/drop', whose, options),
    },

    sessionImport: {
      accounts: signal => read('session-import/accounts', signal),
      /**
       * The sessions of an account. `cache` answers at once with { sessions, refreshing, refresh_error? } from what Serve
       * last read, and `refresh` has it read again; without `cache` it gives the rows once they have been read.
       */
      list: (account, { q, groupTitles, cache, refresh } = {}, signal) => read(withQuery('session-import/list',
        { account, q, group_titles: groupTitles ? 1 : undefined, cache: cache ? 1 : undefined, refresh: refresh ? 1 : undefined }), signal),
      /** { account, cwd, position, scope? } */
      memories: (request, signal) => ask('session-import/memories', request, signal),
      /** Imports a provider session as a new worker; gives { worker, memories }. */
      run: (request, options) => change('session-import', { ...request, confirmed: true }, options),
    },

    claudeMemories: {
      folders: (account, project, signal) => ask('claude-memories/folders', { account, project }, signal),
      preview: (account, folder, scope, signal) => ask('claude-memories/preview', { account, folder, scope }, signal),
      import: (account, folder, scope, keys, options) => change('claude-memories/import', { account, folder, scope, keys }, options),
    },

    /** Paths of binary content, relative to the company's API prefix. Fetch them with the session; never put a credential in a URL. */
    files: {
      attachment: id => 'attachment/' + enc(id),
      commandLog: id => `command-result/${enc(id)}/log`,
      commandScreenshot: id => `command-result/${enc(id)}/screenshot`,
    },
  };
}
