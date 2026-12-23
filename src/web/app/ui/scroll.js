// Scrolling that stays where the reader is. Someone at the end stays at the end as more arrives, or as what is there
// grows (a picture loads, a fold opens). Someone further up keeps the same thing under their eyes, whatever is added,
// removed or redrawn around it.

/**
 * Keeps the place in `scroller`. Parts of its content that should hold still carry a `data-key`.
 *   change(act)   runs act(), which may redraw anything in the scroller, and puts the reader back where they were
 *   watch(node)   follows the size of a part of the content, so growth after a change is answered too
 *   toEnd()       goes to the end and stays with it
 *   toPart(node)  brings one part to the middle and stays with it, leaving the end
 */
export function keepPlace(scroller) {
  let atEnd = true, height = 0;
  // The wheel and a script can disagree by a pixel on where the end is, as sizes are seldom whole. Someone already there
  // is left alone, or each redraw would nudge what the wheel had moved.
  const end = () => {
    height = scroller.scrollHeight;
    if (height - scroller.scrollTop - scroller.clientHeight >= 2) scroller.scrollTop = height;
  };
  // Only the reader's own scrolling says where they want to be: a scroll that comes with a change of height is the
  // content moving under them, not them moving.
  scroller.addEventListener('scroll', () => {
    if (scroller.scrollHeight === height) atEnd = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 40;
    else if (atEnd) end(); else height = scroller.scrollHeight;
  });
  const sizes = new ResizeObserver(() => { if (atEnd) end(); else height = scroller.scrollHeight; });
  const keyed = () => [...scroller.querySelectorAll('[data-key]')];
  return {
    watch(node) { sizes.observe(node); },
    toEnd() { atEnd = true; end(); },
    toPart(node) { atEnd = false; node.scrollIntoView({ block: 'center' }); height = scroller.scrollHeight; },
    change(act) {
      const top = scroller.getBoundingClientRect().top, held = atEnd ? null : keyed().find(one => one.getBoundingClientRect().bottom > top);
      const key = held?.dataset.key, was = held?.getBoundingClientRect().top;
      act();
      if (atEnd) return end();
      const now = key === undefined ? null : keyed().find(one => one.dataset.key === key);
      if (now) scroller.scrollTop += now.getBoundingClientRect().top - was;
      height = scroller.scrollHeight;
    },
    stop() { sizes.disconnect(); },
  };
}
