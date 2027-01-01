// Small parts drawn the same way everywhere: a person's mark, a reference to a thing, a state.
import { el } from './dom.js';
import { icon } from './icons.js';

const STATE_WORDS = { working: 'Working', queued: 'Starting', crowded: 'Waiting for a free place', needs_input: 'Waiting on you', stopped: 'Stopped', sleeping: 'Asleep', failed: 'Could not start', flagged: 'Stopped by its provider',
  paused: 'Paused', pausing: 'Pausing', held: 'Waiting for a limit', human: 'Person' };
const STATE_TONE = { working: 'working', queued: 'working', crowded: 'waiting', needs_input: 'waiting', paused: 'waiting', pausing: 'waiting', held: 'waiting', flagged: 'waiting', failed: 'failed' };

const WARMTH_WORDS = { warm: 'Cache warm: the next turn is cheap', cold: 'Cache cold: the next turn pays in full', unsure: 'Cache may have run out', unknown: 'Cache state not known' };

/** How warm an agent's cache is, as a dot: green warm, red cold, amber unsure, hollow when not known. Nothing for a person, or where there is no cache. */
export const warmthDot = warmth => WARMTH_WORDS[warmth] ? el('span', { class: 'warmth-dot ' + warmth, role: 'img', 'aria-label': WARMTH_WORDS[warmth], title: WARMTH_WORDS[warmth] }) : null;

/** A person's initial on a disc. An agent's carries its cache warmth as a dot. */
export const avatar = (person, { large = false, warmth = null } = {}) => el('span', { class: 'avatar' + (large ? ' large' : '') }, person.initial ?? person.name[0], warmthDot(warmth));

/** A state in words. One whose provider stopped it names the provider, where `stop` tells of it. */
export const statePill = (state, stop = null) => el('span', { class: 'pill ' + (STATE_TONE[state] ?? '') }, (state === 'flagged' ? stop?.says : null) ?? STATE_WORDS[state] ?? state);

/** A reference that opens `address`. It behaves as every other thing that names an address does. */
export const ref = (address, text, post) => el('span', { class: 'ref', role: 'link', tabindex: '0', dataset: post ? { address, post } : { address } }, text);

/** What to write to name the thing at `address`, or one post of a chat: "T-425", "@riley", "C-88", "C-88:412", "kb:deploy-process", "D-14", "acme/app#23". Null for a view of the whole company, such as "notices/all". */
export const idOf = (address, post) => {
  const [kind, ...rest] = address.split('/'), id = rest.join('/');
  return kind === 'kb' ? 'kb:' + id : id === 'all' ? null : kind === 'pr' ? (id.includes('#') ? id : '#' + id) : post ? `${id}:${post}` : id;
};

/**
 * Text with the references in it made into links: tickets, chats, one post of a chat ("C-88:412"), decisions, people and articles.
 * addressOf(reference) gives the address one opens; labelOf(reference), when given, the words to show for it.
 * Someone of another company is written with the company first, "@design:alex": that is one name, and it is not a link,
 * since no one here answers to it. With no addressOf the text is left as written: words from another company name its
 * people and tickets, not ours.
 */
export function linked(text, addressOf, labelOf = reference => reference) {
  if (!addressOf) return [String(text)];
  return String(text).split(/((?<![\w@])@[a-z0-9][a-z0-9_-]*:[a-z0-9][a-z0-9_-]*|\bC-\d+:\d+\b|\b[TCD]-\d+\b|\bkb:[a-z0-9-]+|(?<![\w@])@[a-z0-9][a-z0-9_-]*)/).map((part, index) => index % 2 === 0 ? part
    : AFAR.test(part) ? afar(part) : ref(addressOf(part), labelOf(part), /^C-\d+:(\d+)$/.exec(part)?.[1]));
}
const AFAR = /^@([a-z0-9][a-z0-9_-]*):([a-z0-9][a-z0-9_-]*)$/;
/** The name of someone in another company, whole. */
export const afar = name => { const [, company, handle] = AFAR.exec(name) ?? []; return el('span', { class: 'ref afar', title: company ? `@${handle} of the company ${company}` : null }, name); };

/** What a thing is, in one line, from what describe() gives of it: said when a reference to it is pointed at. Null where only its id is known. */
export const standsFor = ({ kind, title, subtitle, ticket, decision, pull, article }) => ticket ? ticket.title === ticket.id ? null : [ticket.title, ticket.status, ticket.assignee && '@' + ticket.assignee].filter(Boolean).join(' · ')
  : decision ? decision.question === decision.id ? null : decision.question : pull ? pull.title || null : article ? article.title === article.slug ? null : article.title
  : kind === 'chat' ? /^C-\d+$/.test(title) ? null : [title, subtitle].filter(Boolean).join(' · ') : null;

const PULL = { draft: ['Draft', ''], open: ['Open', 'waiting'], failed: ['Checks failed', 'failed'], merged: ['Merged', 'working'], closed: ['Closed', ''], unknown: ['Not read', ''] };
/** The state of a pull request in a word, and the tone of that word. "Not read": GitHub has not been read of late. */
export const pullWord = state => PULL[state]?.[0] ?? state;
export const pullTone = state => PULL[state]?.[1] ?? '';

/** The tickets and pull requests a person has in hand, as references. pullOf(id) gives what a pull request is known by. */
export const inHand = (person, pullOf) => [(person.tickets ?? []).map(id => ref('ticket/' + id, id)), (person.prs ?? []).map(id => ref('pr/' + id, pullOf(id)?.label ?? id))];

/** The tone of a state: working, waiting or failed, or nothing for a state that needs no colour. */
export const stateTone = state => STATE_TONE[state] ?? '';

/** What is said of the part of a limit that one model used: it is worked out and not told, so it is said as about. */
const partText = w => w.part ? `about ${w.part.used}% by ${w.part.name}, ${w.used - w.part.used}% by other models` : null;

/**
 * One limit as a bar: how much is used, and a marker for how far through its period it is.
 * Use ahead of the marker is burning faster than the period allows, and is coloured as a warning; near the end it is coloured as failed.
 * Where it is known how much of it one model used, that part stands first in the bar, in a second tone of its colour.
 */
export const meter = w => el('span', { class: 'meter ' + (w.used >= 90 ? 'failed' : w.elapsed != null && w.used > w.elapsed ? 'waiting' : ''),
  title: [w.label, w.resets, w.elapsed != null ? `${w.elapsed}% of the period gone` : null, partText(w)].filter(Boolean).join(', ') },
  el('span', { class: 'label truncate' }, w.short), el('span', { class: 'track' }, el('span', { class: 'fill', style: `width: ${Math.min(100, w.used)}%` }),
    w.part ? el('span', { class: 'part', style: `width: ${Math.min(100, w.used, w.part.width)}%` }) : null,
    w.elapsed != null ? el('span', { class: 'cursor', style: `left: ${Math.min(100, w.elapsed)}%` }) : null),
  el('span', { class: 'value' }, w.used + '%'));

/**
 * What an agent runs on, as a badge read at a glance (see modelOf for what it is given):
 * the colour is the maker and the sign is the model, the badge fills from the bottom with the effort, an older model is dashed,
 * and a mark at the corner warns that the account in use is near or at its limit. Its title says all of it in words, the account included.
 * It pulses while the agent is in the middle of a turn.
 */
/**
 * What is said where the model shown is the one an agent will wake on, a change that waits for its next turn: that it
 * comes then, and what it runs on until then. `until` is { model, effort, account } of what it has now.
 */
export const wakingText = until => `From its next turn. Until then: ${[until.model ?? 'its default model', until.effort].filter(Boolean).join(' · ')}${until.account ? ' on ' + until.account : ''}`;

/** What is said of a change of model that waits while the agent is in a turn. `changing` is { model, account } of what it will run on. */
export const changingText = changing => `Changes to ${changing.model ?? 'its default model'}${changing.account ? ' on ' + changing.account : ''} at its next turn`;

export const modelBadge = (model, { working = false } = {}) => el('span', { class: `model-badge effort-${model.effort}` + (model.old ? ' old' : '') + (working ? ' working' : '') + (model.moved ? ' moved' : '') + (model.until ? ' waking' : '') + (model.used >= 100 ? ' at-limit' : model.used >= 90 ? ' near-limit' : ''), role: 'img',
  style: `--model: var(--maker-${model.maker})`, 'aria-label': model.name + (model.effortName ? `, ${model.effortName} effort` : '') + (working ? ', working' : '') + (model.until ? ', from its next turn' : ''),
  // Effort, account and its limits are said where they are known.
  title: [model.name + (model.effortName ? `, ${model.effortName} effort` : '') + (working ? ' · working now' : ''), model.account ? 'Account: ' + model.account + (model.planned ? ' (for its next session; may change at launch)' : '') : null,
    model.until ? wakingText(model.until) : null,
    model.used == null ? null : model.used >= 100 ? 'This account has reached a limit' : `Fullest limit of this account: ${model.used}% used`,
    model.moved ? movedText(model.moved) : null].filter(Boolean).join('\n') }, icon(model.key));

/** An agent's model and effort as text. */
export const modelText = person => person.effort ? `${person.model} · ${person.effort}` : person.model;

// Why a provider took an agent off the model that was chosen, by the server's word for it.
const MOVED_WHY = {
  safeguards: ({ who }) => `${who}'s safeguards flagged a request`,
  overload: ({ from }) => `${from} was overloaded`,
  error: ({ who }) => `${who} had an error on its side`,
  not_found: ({ from }) => `${from} is not offered any more`,
  no_access: ({ from }) => `the account may not use ${from}`,
  credits: ({ from }) => `${from} needs usage credits`,
};
const MOVED_BY = { claude: 'Claude', codex: 'Codex' };
/**
 * That a provider moved an agent to another model by itself, in one line. moved: { from, to, by, reason, text, detail, lasts },
 * where lasts is 'session', or 'turn' for an answer by another model that changes nothing after it. A reason not known
 * here is said in the server's own words, `text`, if it gave any. `detail` is what the provider said of it, for whoever asks.
 * Where the model it was moved from is not known, only the one it is on now is named.
 */
export function movedText(moved) {
  const why = MOVED_WHY[moved.reason]?.({ from: moved.from ?? 'the model chosen', who: MOVED_BY[moved.by] ?? 'The provider' });
  if (!why && moved.text) return moved.text;
  const from = moved.from ? { turn: ` in place of ${moved.from}`, session: ` from ${moved.from}` } : { turn: '', session: '' };
  return (moved.lasts === 'turn' ? `Answered by ${moved.to}${from.turn} for one turn` : `Moved${from.session} to ${moved.to}`) + (why ? ': ' + why : '');
}

/** Grey bars standing in for detail that is not built yet. */
export const skeleton = (...widths) => el('div', {}, widths.map(width => el('span', { class: 'skeleton', style: `width: ${width}%` })));

/** Buttons that switch between the faces of one thing, in place. onChange gets the chosen name. */
export function segments(names, onChange) {
  const press = name => { for (const button of buttons) button.setAttribute('aria-pressed', String(button.textContent === name)); };
  const buttons = names.map((name, index) => el('button', { 'aria-pressed': String(index === 0), onclick: () => {
    press(name);
    onChange(name);
  } }, name));
  // The one pressed can also be set from outside, as when a view comes back as it was left.
  return Object.assign(el('div', { class: 'segments', role: 'group' }, buttons), { press });
}
