// Filesystem paths as they are written.

/** Whether the whole path `path` is `folder` or lies inside it, by how both are written. */
export function isInside(folder, path) {
  const tidy = one => (/^[A-Za-z]:[\\/]/.test(one) ? one.replaceAll('\\', '/').toLowerCase() : one).replace(/\/+$/, '');
  return !/(?:^|[\\/])\.\.(?:[\\/]|$)/.test(path) && (tidy(path) + '/').startsWith(tidy(folder) + '/');
}
