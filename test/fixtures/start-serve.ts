import { startWeb as startServerWeb } from '#headcount/web.ts';
import { WebFiles } from '#headcount/web-files.ts';
import { webDir } from '../../tools/server-checkout.ts';

export * from '#headcount/web.ts';

export function startWeb(harness: Parameters<typeof startServerWeb>[0], options: Parameters<typeof startServerWeb>[1]) {
  // In-process fixtures use the same file lookup that the CLI configures with --web-dir.
  return startServerWeb(harness, { ...options, webFiles: options.webFiles ?? new WebFiles(webDir) });
}
