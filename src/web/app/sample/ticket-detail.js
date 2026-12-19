// The detail of the sample company's tickets: a heavily loaded one, an epic, a blocked one, a nearly empty one, and a plain
// detail made the same way for every other.
//
// A detail is:
//   priority, owner, label, tags, parent, created, updated
//   brief       paragraphs; one that starts "## " is a heading
//   items       { kind: scope | risk | consideration | check, text, state: open | done | struck, outcome }
//   criteria    what every review round checks: { id, text }
//   rounds      review rounds, oldest first: { round, reviewer, verdict: approved | changes | pending, when, note, findings: [{ text, fixed }] }
//   prs         pull request ids      dependsOn, blocks, subs   ticket ids
//   waiting     what holds it up, if anything: { address, text }
//   result      the outcome in words, once there is one
//   log         newest first: { when, who, text }

const CRITERIA = [
  { id: 'minimal-pr', text: 'The fewest patches that capture the distinct movements; revisions folded into their patch.' },
  { id: 'clear-text', text: 'Each message states the movement, then explains it in plain, terse English.' },
];

const DETAILS = {
  'T-431': {
    priority: 'high', owner: 'morgan', label: 'hosted sign-in', tags: ['server', 'security', 'web'], parent: 'T-428', created: '6 days ago', updated: '40 min ago',
    brief: [
      '## Problem',
      'The client can only sign in when Serve itself serves it. A client hosted elsewhere, or packaged as a desktop app, is refused: the session cookie is bound to the Serve origin and nothing else is offered.',
      '## Desired outcome',
      'A client on another origin signs in with an access token it keeps for the session, or for longer when the person asks to be remembered. Sign-in served by Serve keeps working exactly as it does.',
      '## Constraints',
      'Cookies are never loosened. Allowed origins are exact and empty by default. A token never appears in a URL. Tokens stay barred from the administration routes.',
      '## Done',
      'A browser test signs in from another origin, reloads, and signs out; the security review of the token routes is recorded.',
    ],
    items: [
      { kind: 'scope', text: 'Token sign-in route with exact allowed origins', state: 'done', outcome: 'Origins are exact matches, empty by default; a wildcard is refused at start.' },
      { kind: 'scope', text: 'Refresh that is safe with several tabs open', state: 'done', outcome: 'Refreshes take a per-device lock; a second tab waits and reuses the result.' },
      { kind: 'scope', text: 'Remembered sign-in, cleared on sign-out or refusal', state: 'done', outcome: 'Kept only when asked for, under the Serve origin; cleared on sign-out and on any refusal.' },
      { kind: 'scope', text: 'Connect page for a client hosted elsewhere', state: 'done', outcome: 'One page: where is Serve, then who are you.' },
      { kind: 'scope', text: 'Desktop app keeps the credential out of the page', state: 'open' },
      { kind: 'scope', text: 'Sign-in by a link sent to the person', state: 'struck', outcome: 'Dropped: a link carries a token in a URL, which the constraints forbid.' },
      { kind: 'risk', text: 'An older refresh overwrites a newer sign-in', state: 'done', outcome: 'A renewal checks the entry is still its own before it writes; covered by a test that holds the response.' },
      { kind: 'risk', text: 'Sign-in throttle trips during the browser tests', state: 'open' },
      { kind: 'consideration', text: 'Tokens stay barred from administration, credential and forge routes', state: 'done', outcome: 'Checked route by route; the list is in the security note.' },
      { kind: 'check', text: 'Browser test: sign in from another origin, reload, sign out', state: 'done', outcome: 'Passes in Chromium against a real Serve.' },
      { kind: 'check', text: 'Security review of the token routes recorded', state: 'done', outcome: 'Recorded by Riley; two findings, both fixed.' },
      { kind: 'check', text: 'Full suite passes on the final head', state: 'open' },
      { kind: 'check', text: 'CI passes on the pull request', state: 'open' },
    ],
    criteria: CRITERIA,
    rounds: [
      { round: 1, reviewer: 'quinn', verdict: 'changes', when: '2 days ago', note: 'One correctness finding, one on text.',
        findings: [{ text: 'An older refresh can overwrite a replacement sign-in when it finishes late.', fixed: true }, { text: 'clear-text: the second message names a ticket.', fixed: true }] },
      { round: 2, reviewer: 'quinn', verdict: 'changes', when: '1 h ago', note: 'The fix is right. The revised head has no CI run.',
        findings: [{ text: 'Supply CI evidence for the revised head.', fixed: false }] },
    ],
    prs: ['186'], dependsOn: ['T-425'], blocks: ['T-433', 'T-437'], subs: [],
    waiting: { address: 'chat/@ada', text: 'Ada asked for a test account on the staging Serve 40 min ago.' },
    log: [
      { when: '40 min ago', who: 'ada', text: 'Asked for help: a test account on the staging Serve.' },
      { when: '1 h ago', who: 'quinn', text: 'Review round 2: changes requested.' },
      { when: '3 h ago', who: 'ada', text: 'Pushed the fix for the late refresh; folded into its patch.' },
      { when: '2 days ago', who: 'quinn', text: 'Review round 1: changes requested.' },
      { when: '2 days ago', who: 'ada', text: 'Requested review.' },
      { when: '3 days ago', who: 'riley', text: 'Security review recorded: two findings.' },
      { when: '6 days ago', who: 'morgan', text: 'Created and assigned to Ada.' },
    ],
  },
  'T-428': {
    priority: 'high', owner: 'manu', label: 'web redesign', tags: ['web', 'design'], created: '3 weeks ago', updated: 'today',
    brief: [
      '## Problem',
      'The client grew one page at a time and shows it: the same thing looks different in each place, and nothing can be put side by side.',
      '## Desired outcome',
      'One workspace: a rail of modes, a navigator, and views that open beside each other and can be arranged. Built on a core with no drawing in it, so the look can be replaced without touching what it knows.',
    ],
    items: [
      { kind: 'risk', text: 'The current page must keep working until the new one covers it', state: 'open' },
      { kind: 'consideration', text: 'Desktop app first: no native dialogs, no popups, no page navigation', state: 'done', outcome: 'Held in the frame; overlays and menus are drawn in the page.' },
      { kind: 'check', text: 'The current page can be removed', state: 'open' },
    ],
    criteria: CRITERIA, rounds: [], prs: ['7', '9'], dependsOn: [], blocks: [], subs: ['T-431', 'T-433', 'T-437', 'T-442', 'T-444', 'T-446'],
    log: [
      { when: 'today', who: 'steve', text: 'The frame is agreed; ticket view and settings follow.' },
      { when: '2 days ago', who: 'morgan', text: 'The client core is merged.' },
      { when: '3 weeks ago', who: 'manu', text: 'Created.' },
    ],
  },
  'T-425': {
    priority: 'urgent', owner: 'morgan', label: 'event stream', tags: ['server'], created: '9 days ago', updated: '2 h ago',
    brief: ['Live state reaches the client by polling. Replace it with one event stream, so a change shows at once and an idle client costs nothing.'],
    items: [
      { kind: 'scope', text: 'Stream of state changes per company', state: 'done', outcome: 'One stream per company; a client names the last event it saw.' },
      { kind: 'scope', text: 'Replay after a reconnect', state: 'open' },
      { kind: 'risk', text: 'A slow client holds memory on the server', state: 'open' },
      { kind: 'check', text: 'A client that reconnects misses nothing', state: 'open' },
    ],
    criteria: CRITERIA, rounds: [], prs: [], dependsOn: [], blocks: ['T-431'], subs: [],
    waiting: { address: 'decision/D-14', text: 'Riley needs a decision: how far back the stream replays after a reconnect. Blocked for 2 h.' },
    log: [
      { when: '2 h ago', who: 'riley', text: 'Asked for a decision on replay depth.' },
      { when: 'yesterday', who: 'riley', text: 'First pass of the stream is ready.' },
      { when: '9 days ago', who: 'morgan', text: 'Created and assigned to Riley.' },
    ],
  },
  'T-412': {
    priority: 'normal', owner: 'manu', label: 'merge train', tags: ['process'], created: 'Monday', updated: '10 min ago',
    brief: ['Land this week\'s signed-off work in order, each on a passing head.'],
    items: [
      { kind: 'scope', text: 'Client core', state: 'done', outcome: 'Merged.' },
      { kind: 'scope', text: 'Sign in from a separately hosted client', state: 'open' },
      { kind: 'check', text: 'Every merge is on a passing head', state: 'open' },
    ],
    criteria: [], rounds: [], prs: ['186', '7'], dependsOn: [], blocks: [], subs: [],
    log: [{ when: '10 min ago', who: 'morgan', text: 'Three pull requests queued, one waiting on CI.' }, { when: 'Monday', who: 'manu', text: 'Created.' }],
  },
  'T-437': {
    priority: 'low', owner: 'steve', tags: ['web'], parent: 'T-428', created: 'yesterday', updated: 'yesterday',
    brief: ['Show what each project has cost, by week.'],
    items: [], criteria: CRITERIA, rounds: [], prs: [], dependsOn: ['T-431'], blocks: [], subs: [],
    log: [{ when: 'yesterday', who: 'steve', text: 'Created.' }],
  },
};

/** The detail of a ticket. Tickets the sample says nothing more about get a plain detail that follows from their status. */
export function ticketDetail(ticket) {
  if (DETAILS[ticket.id]) return DETAILS[ticket.id];
  const done = ticket.status === 'done', started = ticket.status !== 'open';
  return {
    priority: 'normal', owner: 'morgan', tags: [ticket.project.toLowerCase()], created: 'last week', updated: 'today',
    brief: [`${ticket.title}. A sample ticket with a plain detail.`],
    items: [
      { kind: 'scope', text: 'The change itself', state: started ? 'done' : 'open', outcome: started ? 'Made in one patch.' : undefined },
      { kind: 'scope', text: 'Its tests', state: done ? 'done' : 'open', outcome: done ? 'Added beside the change.' : undefined },
      { kind: 'check', text: 'Full suite passes', state: done ? 'done' : 'open', outcome: done ? 'Passed on the final head.' : undefined },
    ],
    criteria: CRITERIA,
    rounds: ticket.status === 'review' ? [{ round: 1, reviewer: 'quinn', verdict: 'pending', when: 'today', note: 'With the reviewer.', findings: [] }]
      : done ? [{ round: 1, reviewer: 'quinn', verdict: 'approved', when: 'yesterday', note: 'Nothing to change.', findings: [] }] : [],
    prs: [], dependsOn: [], blocks: [], subs: [],
    waiting: ticket.status === 'blocked' ? { address: 'chat/@morgan', text: 'Waiting on access to the repository.' } : undefined,
    result: done ? 'Landed. One patch with its tests.' : undefined,
    log: [{ when: 'today', who: ticket.assignee ?? 'morgan', text: 'Sample ticket.' }],
  };
}
