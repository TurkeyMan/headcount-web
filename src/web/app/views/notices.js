// What an agent was told, read for what it holds. Most of it is notices from the company: a numbered list under a
// heading, with a standing paragraph after it. Each notice is told apart: a message someone posted in a chat, a
// mention in a chat the agent is not in, or anything else (a ticket assigned, a review asked for). The company also
// adds notes of its own in square brackets, such as which group chats hold posts not yet read. Nothing here draws.

const HEAD = /^\[Harness notices(?: arriving while you work)?: \d+ new\]\s*\n/;
const TYPED = /^\[(@[a-z0-9][a-z0-9_-]*), typing in this session\]\s*\n/;
const STANDING = /\n\s*(?:These are automated notices from the harness|This is how Claude Code surfaces messages)/;
// Who posted may be of another company, written with the company first: "@design:alex".
const POSTED = /^(@[a-z0-9][a-z0-9_-]*(?::[a-z0-9][a-z0-9_-]*)?) in (C-\d+):(\d+) "([^"\n]*)":\s*/;
const MENTIONED = /^(@[a-z0-9][a-z0-9_-]*) mentioned you in (C-\d+):(\d+) "([^"\n]*)"[^\n]*\n/;

/** The chat a title names when it is between two people, as the other one sees it: "@manu ↔ @steve" from @manu is "@manu". */
const titleOf = (title, from) => / ↔ /.test(title) ? (title.split(' ↔ ').includes(from) ? '' : title) : title;

// A handover is an act of the company, not words someone said: asked for, called off, taken up by the session that
// follows, or given to another agent. What the company adds each time on how to write a brief is left out.
const ASKED = /^\[Handover requested by (@[a-z0-9][a-z0-9_-]*)\] Hand (?:all )?your work over to ([\s\S]*?)\. (?:Note: ([\s\S]*?)\n)?Write a brief for /;
const CALLED_OFF = /^\[Handover cancelled by (@[a-z0-9][a-z0-9_-]*)\]/;
const TAKEN = /^\[Handover\] You are taking over from your own previous session \((S-\d+)\)[\s\S]*?Carry on from where it stands\.\s*/;
const GIVEN = /^\[Handover to you from (@[a-z0-9][a-z0-9_-]*), requested by (@[a-z0-9][a-z0-9_-]*)\]\s*/;
function handoverOf(text) {
  const asked = ASKED.exec(text);
  if (asked) return { kind: 'handover', what: 'asked', by: asked[1], to: asked[2].replace(/^a fresh session of yourself on /, '').replace(/ \([^)]*\)$/, ''), other: /^@/.test(asked[2]), text: (asked[3] ?? '').trim() };
  const off = CALLED_OFF.exec(text);
  if (off) return { kind: 'handover', what: 'cancelled', by: off[1], text: '' };
  const taken = TAKEN.exec(text);
  if (taken) {
    const [brief, waiting = ''] = text.slice(taken[0].length).split(/\n\n\[Waiting for you when the handover happened\]\n/);
    return { kind: 'handover', what: 'taken', from: taken[1], text: brief.trim(), waiting: waiting.trim() };
  }
  const given = GIVEN.exec(text);
  if (given) return { kind: 'handover', what: 'given', from: given[1], by: given[2], text: text.slice(given[0].length).trim() };
  return null;
}

/** One notice as the company words it for the agent, with no heading around it. */
export function noticeOf(text) {
  // The company marks a notice sent as urgent before its words. The mark has had two wordings, and both are read.
  const urgent = /^\((?:URGENT|sent at once)\) /.exec(text);
  return urgent ? { ...worded(text.slice(urgent[0].length)), urgent: true } : worded(text);
}
function worded(text) {
  const handover = handoverOf(text);
  if (handover) return handover;
  const posted = POSTED.exec(text);
  if (posted) return { kind: 'heard', from: posted[1], chat: posted[2], post: posted[3], title: titleOf(posted[4], posted[1]), text: text.slice(posted[0].length).trim() };
  const mentioned = MENTIONED.exec(text);
  if (mentioned) {
    // The post that mentions the agent is marked with an arrow; those before it are given for what it answers.
    const rest = text.slice(mentioned[0].length), at = rest.search(/^→ /m), after = at < 0 ? '' : rest.slice(at + 2);
    const said = /^(@[a-z0-9][a-z0-9_-]*): ([\s\S]*?)(?=\nYou may answer once|$)/.exec(after);
    if (said) return { kind: 'heard', from: said[1], chat: mentioned[2], post: mentioned[3], title: mentioned[4], text: said[2].trim(), mention: true,
      before: rest.slice(0, at).replace(/^The \d+ messages? before it:\s*\n/, '').split(/\n(?=\s*@[a-z0-9][a-z0-9_-]*: )/).map(line => line.trim()).filter(Boolean) };
  }
  return notice(text);
}
/** A notice that is not a post: its first line to list it by, the rest behind it, and what it is about for its mark. */
function notice(text) {
  const [first, ...rest] = text.trim().split('\n');
  return { kind: 'notice', about: /\bPR\b|\/pull\/\d+|pull request/i.test(first) ? 'pull' : /\bT-\d+\b|ticket/i.test(first) ? 'tickets' : /\bD-\d+\b|decision/i.test(first) ? 'decision' : /\bC-\d+\b/.test(first) ? 'chats' : 'attention',
    text: first.trim(), more: rest.join('\n').trim() };
}

const UNREAD = /(?:^|\n)\s*\[Unread in group chats, not addressed to you: ([\s\S]*?)\. Read them only if they bear on your work[^\]]*\]/;
const ASIDE = /(?:^|\n)\s*\[((?:Project, worker and session write folders|There are unread announcements|Your session (?:now runs|was moved)|Account \S+ now signs in|Host\])[^\]]*)\]/;
/** Takes the company's own bracketed notes out of what was told: gives what is left, and the notes as items. */
function asides(raw) {
  let text = raw;
  const items = [];
  const unread = UNREAD.exec(text);
  if (unread) {
    text = text.replace(unread[0], '');
    items.push({ kind: 'unread', chats: [...unread[1].matchAll(/C-(\d+) "([\s\S]*?)" \((\d+)\)(?=, C-\d+ "|$)/g)].map(match => ({ chat: 'C-' + match[1], title: match[2], unread: Number(match[3]) })) });
  }
  for (let aside; (aside = ASIDE.exec(text));) { text = text.replace(aside[0], ''); items.push(notice(aside[1])); }
  return { text, items };
}

/**
 * Reads what an agent was told. Gives null where it is not something known, to be shown as it was written; else
 *   { items: [...], raw }   raw being the whole of it, for whoever wants it as it was sent
 * An item is
 * Any of them has urgent: true where it was sent as urgent.
 *   { kind: 'heard', from, chat, post, title, text, mention?, before? }   a post in a chat: from whom, in which chat
 *       (title is empty for a chat between the two of them), and for a mention the posts before it
 *   { kind: 'typed', from, text }                                         words a person typed into the session itself
 *   { kind: 'notice', about, text, more }                                 any other notice: its first line, the rest,
 *       and what it is about ('tickets', 'pull', 'decision', 'chats' or 'attention')
 *   { kind: 'unread', chats: [{ chat, title, unread }] }                  group chats holding posts not yet read
 *   { kind: 'handover', what, by?, from?, to?, other?, text, waiting? }  a handover: 'asked' of the agent by someone, to
 *       a model or (other) another agent, text being their note; 'cancelled'; 'taken' up from the session `from`, text
 *       being its brief and waiting what was waiting for it; or 'given' by the agent `from`, text being the brief
 * Words with no author, where the company's notes stood beside them, are { kind: 'typed', from: null, text }.
 */
export function toldOf(text) {
  const raw = String(text ?? ''), aside = asides(raw), typed = TYPED.exec(aside.text.trimStart()), handover = handoverOf(aside.text.trimStart());
  if (handover) return { items: [handover, ...aside.items], raw };
  if (typed) return { items: [{ kind: 'typed', from: typed[1], text: aside.text.trimStart().slice(typed[0].length).trim() }, ...aside.items], raw };
  const items = [];
  // What was told can hold several lists, where more arrived while the first was being read.
  let rest = aside.text, found = false;
  while (true) {
    const head = HEAD.exec(rest.trimStart());
    if (!head) break;
    found = true;
    rest = rest.trimStart().slice(head[0].length);
    const end = STANDING.exec(rest), list = end ? rest.slice(0, end.index) : rest;
    rest = end ? rest.slice(end.index) : '';
    for (const one of list.split(/\n(?=\d+\. )/)) { const body = one.replace(/^\d+\. /, ''); if (body.trim()) items.push(noticeOf(body)); }
    // After the standing paragraph there may be another list, or a person's words.
    const next = rest.search(/\n\[(?:Harness notices|@[a-z0-9][a-z0-9_-]*, typing in this session)/);
    if (next < 0) break;
    rest = rest.slice(next + 1);
    const then = TYPED.exec(rest);
    if (then) { items.push({ kind: 'typed', from: then[1], text: rest.slice(then[0].length).trim() }); break; }
  }
  if (found) return { items: [...items, ...aside.items], raw };
  return aside.items.length ? { items: [...(aside.text.trim() ? [{ kind: 'typed', from: null, text: aside.text.trim() }] : []), ...aside.items], raw } : null;
}
