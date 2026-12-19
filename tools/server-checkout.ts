import { join, resolve } from 'node:path';

export const webRoot = resolve(import.meta.dirname, '..');
export const webDir = join(webRoot, 'src', 'web');
export const serverRoot = resolve(process.env.HEADCOUNT_SERVER_DIR ?? join(webRoot, '..', 'headcount'));

export function serverPath(file: string) {
  return join(serverRoot, file);
}
