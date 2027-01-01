// A pull request: where it stands, what ran on it, what was said of it and what it says of itself. The server is asked
// when the tab opens and when the reader asks again; what it cannot tell is left out. Every word that comes from GitHub
// is set as text, and names nobody and nothing of this company. An address in it is a link only where it is an https one.
import { ago } from '../../core/format.js';
import { el, fill } from '../ui/dom.js';
import { pullTone, pullWord, ref, skeleton } from '../ui/parts.js';
import { prose } from '../ui/prose.js';

const CHECK_TONE = { passed: 'working', failed: 'failed', running: 'waiting', waiting: 'waiting', 'waits for someone': 'waiting' };
const VERDICT_TONE = { approved: 'working', 'asked for changes': 'failed' };
const plural = (n, one, many = one + 's') => `${n.toLocaleString()} ${n === 1 ? one : many}`;
const outside = (address, ...words) => el('a', { href: address, target: '_blank', rel: 'noopener noreferrer' }, words);

/** Where it stands, in a sentence, from what GitHub says of it now; null where that says nothing worth a line. */
function standing(state, about) {
  if (state === 'merged') return about?.merged ? `Merged ${ago(about.merged.at)}${about.merged.by ? ' by ' + about.merged.by : ''}.` : 'Merged.';
  if (state === 'closed') return 'Closed without being merged.';
  const conflicts = about?.conflicts == null ? null : about.conflicts ? `It conflicts with ${about.base || 'its base'}, and cannot be merged until that is resolved.` : `No conflicts with ${about.base || 'its base'}.`;
  return [state === 'draft' ? 'A draft, not yet offered for review.' : null, conflicts].filter(Boolean).join(' ') || null;
}

export function pullView({ what, sample, life }) {
  const id = what.pull.id, root = el('article', { class: 'view pull' });
  let told = null, failed = null, asking = false, gone = false;
  life.until(() => { gone = true; });
  const ask = again => {
    if (asking) return;
    asking = true; draw();
    sample.readPull(id, { again }).then(read => { told = read; failed = null; }, error => { failed = error.message; }).finally(() => { asking = false; if (!gone) draw(); });
  };
  const part = (name, title, ...content) => el('section', { class: 'pull-part', dataset: { part: name } }, el('h3', {}, title), content);
  const unread = why => el('p', { class: 'quiet' }, 'The server could not read this: ' + why);
  const words = body => body.trim() ? el('div', { class: 'prose' }, prose(body, undefined, undefined, url => url.startsWith('https://'))) : null;
  const saying = (one, ...head) => el('div', { class: 'round' },
    el('div', { class: 'round-head' }, el('b', {}, one.by), head, one.ours ? el('span', { class: 'faint' }, 'posted from here') : null,
      one.at ? one.url ? outside(one.url, el('time', { class: 'faint' }, ago(one.at))) : el('time', { class: 'faint' }, ago(one.at)) : null),
    words(one.says));

  // What the lists tell of it, which a tab kept through a reload is drawn before: its title, state and ticket.
  const listed = () => { const pull = sample.pullOf(id); return pull ? [pull.label, pull.title, pull.state, pull.ticket, pull.read].join('\n') : ''; };
  let drawnWith = '';
  life.follow(sample.revision, () => { if (!asking && listed() !== drawnWith) draw(); });

  function draw() {
    drawnWith = listed();
    const pull = sample.pullOf(id) ?? what.pull, about = told?.about ?? null, state = told?.state ?? pull.state, stands = told ? standing(state, about) : null;
    const read = told?.state ? told.at : pull.read;   // when GitHub was last read of its state, if it ever was
    const size = about && [about.branch && about.base ? [el('code', {}, about.branch), ' into ', el('code', {}, about.base)] : null,
      about.commits != null ? plural(about.commits, 'commit') : null, about.files != null ? plural(about.files, 'file') : null,
      about.added != null && about.removed != null ? `+${about.added.toLocaleString()} −${about.removed.toLocaleString()}` : null].filter(Boolean);
    const scrolled = root.querySelector('.view-body')?.scrollTop ?? 0;
    fill(root,
      el('header', { class: 'view-head' }, el('div', { class: 'main' }, el('h2', {}, about?.title || pull.title || pull.label),
        el('div', { class: 'facts' }, pull.repo ? el('span', { class: 'faint' }, `${pull.repo} #${pull.number}`) : null, el('span', { class: 'pill ' + pullTone(state) }, pullWord(state)),
          pull.ticket ? ref('ticket/' + pull.ticket, pull.ticket) : null, about?.by ? el('span', {}, 'by ' + about.by) : null,
          read ? el('span', { class: 'faint' }, 'Read ' + ago(read)) : null)),
        el('div', { class: 'pull-actions' }, el('button', { class: 'button', disabled: asking, onclick: () => ask(true) }, asking ? 'Reading…' : 'Read again'),
          pull.url?.startsWith('https://') ? el('a', { class: 'button', href: pull.url, target: '_blank', rel: 'noopener noreferrer' }, 'Open on GitHub') : null)),
      el('div', { class: 'view-body scroll' },
        failed ? el('p', { class: 'refused', role: 'alert' }, 'This could not be read: ' + failed) : null,
        !told ? (asking ? skeleton(70, 52, 64) : null) : [
          stands || size?.length ? el('div', { class: 'now-line' }, stands ? el('p', {}, stands) : null, size?.length ? el('p', { class: 'pull-size' }, size.flatMap((one, index) => index ? [' · ', one] : [one])) : null) : null,
          told.checks ? part('checks', 'Checks', told.checks.length ? told.checks.map(check => el('div', { class: 'check-row' },
            el('span', { class: 'pill ' + (CHECK_TONE[check.state] ?? '') }, check.state.replace(/^./, first => first.toUpperCase())), check.url ? outside(check.url, check.name) : el('span', {}, check.name)))
            : el('p', { class: 'quiet' }, 'None have run on it.'))
            : told.refused.checks ? part('checks', 'Checks', unread(told.refused.checks)) : null,
          told.talk ? part('talk', 'Reviews and comments',
            told.talk.reviews.map(review => saying(review, el('span', { class: 'pill ' + (VERDICT_TONE[review.verdict] ?? '') }, review.verdict))),
            told.talk.comments.map(comment => saying(comment, comment.where ? el('code', {}, comment.where) : null, comment.settled ? el('span', { class: 'faint' }, 'settled') : null)),
            told.talk.reviews.length + told.talk.comments.length ? null : el('p', { class: 'quiet' }, 'Nobody has reviewed it or commented on it on GitHub.'))
            : told.refused.talk ? part('talk', 'Reviews and comments', unread(told.refused.talk)) : null,
          about ? part('about', 'Description', words(about.body) ?? el('p', { class: 'quiet' }, 'It has none.'),
            about.labels.length || about.reviewers.length ? el('dl', { class: 'fact-grid' },
              about.labels.length ? [el('dt', {}, 'Labels'), el('dd', {}, about.labels.map(label => el('span', { class: 'pill' }, label)))] : null,
              about.reviewers.length ? [el('dt', {}, 'Asked to review'), el('dd', {}, about.reviewers.join(', '))] : null) : null)
            : told.refused.about ? part('about', 'Description', unread(told.refused.about))
            : el('p', { class: 'quiet', dataset: { part: 'about' } }, told.checks || told.talk || told.refused.checks || told.refused.talk ? 'This server does not read the title and description of a pull request. They are on GitHub.'
              : 'This server tells no more of a pull request than its state. The rest is on GitHub.')]));
    root.querySelector('.view-body').scrollTop = scrolled;
  }
  ask(false);
  return root;
}
