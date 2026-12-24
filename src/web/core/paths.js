// Filesystem paths in text. A page cannot open a local file, so callers offer a path for copying instead.
// Prose only takes shapes that are unmistakably paths: a drive path, a POSIX path of two or more segments, or a
// relative path whose last segment has an extension. Alone in a code span the looser forms below also count.
const SEG = String.raw`[\w.@+-]+`;
const WIN_PATH = String.raw`(?<![\w/\\.:-])[A-Za-z]:[\\/][^\s<>"'|*?\x60]*`;
const PATH_BEFORE = String.raw`(?<![\w/\\.:~@#$%&=+-])`;
const PROSE_PATH = new RegExp([WIN_PATH,
  String.raw`${PATH_BEFORE}(?:~(?:\/${SEG})+|(?:\/${SEG}){2,})\/?`,
  String.raw`${PATH_BEFORE}(?:\.{1,2}|\.?[\w@+-]+)(?:[\\/]${SEG})*[\\/][\w.@+-]*\.[A-Za-z][A-Za-z0-9]*(?::\d+(?::\d+)?)?(?![\w]|#\d)`].join('|'), 'g');
const PATH_TAIL = /[.,;:!?)\]}]+$/;
const CODE_WIN_PATH = /^[A-Za-z]:[\\/][^<>"|*?]*$/;
const CODE_PATH = new RegExp(String.raw`^(?:~|\.{1,2})?(?:[\\/]${SEG})+[\\/]?$|^${SEG}(?:[\\/]${SEG})+[\\/]?$`);
export const isCodePath = s => {
  if (CODE_WIN_PATH.test(s)) return true;
  const bare = s.replace(/:\d+(?::\d+)?$/, '');
  if (/\s/.test(bare) || !CODE_PATH.test(bare)) return false;
  return /^(?:~|\.{1,2}|[\\/])/.test(bare) || /[\\/]$/.test(bare) || /\.[A-Za-z][A-Za-z0-9]*$/.test(bare) || (bare.match(/[\\/]/g) || []).length > 1;
};

/** Whether the whole path `path` is `folder` or lies inside it, by how both are written. */
export function isInside(folder, path) {
  const tidy = one => (/^[A-Za-z]:[\\/]/.test(one) ? one.replaceAll('\\', '/').toLowerCase() : one).replace(/\/+$/, '');
  return !/(?:^|[\\/])\.\.(?:[\\/]|$)/.test(path) && (tidy(path) + '/').startsWith(tidy(folder) + '/');
}

/** The paths in prose, as [start, end) spans, trailing punctuation left out. */
export function pathSpans(text) {
  const spans = [];
  for (const m of String(text).matchAll(PROSE_PATH)) {
    const path = m[0].replace(PATH_TAIL, '');
    if (path.length >= 3) spans.push([m.index, m.index + path.length]);
  }
  return spans;
}
