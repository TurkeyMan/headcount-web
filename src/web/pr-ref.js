// Pull request shorthand drawn as links. Finding the shorthand is in core/pr-refs.js.
import { findPrRefs, prRefLabel, resolvePrRepo, setKnownPrRepos, withPrContext } from './core/pr-refs.js';
export { prRefLabel, resolvePrRepo, setKnownPrRepos, withPrContext };

/** Text with its pull request shorthand turned into links that open in a new tab. */
export function linkPrRefs(text, doc = document, repos) {
  const frag = doc.createDocumentFragment(); let last = 0;
  for (const ref of findPrRefs(text, repos)) {
    const a = doc.createElement('a');
    a.href = ref.href; a.target = '_blank'; a.rel = 'noopener noreferrer';
    a.textContent = ref.label;
    frag.append(text.slice(last, ref.start), a); last = ref.end;
  }
  frag.append(text.slice(last)); return frag;
}
