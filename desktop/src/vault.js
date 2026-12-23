// Sign-ins the person asked to be remembered, kept on this computer encrypted with a key the system holds for them.
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/** A file written whole or not at all, so a crash never leaves half of one. */
export function writeWhole(file, text) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file + '.new', text, { mode: 0o600 });
  renameSync(file + '.new', file);
}
export const readJson = file => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; } };

/**
 * file: where to keep them. safeStorage: Electron's. Where the system offers no real encryption the vault is not
 * available and keeps nothing. It has the shape of a browser's storage, which is what the session expects.
 */
export function createVault({ file, safeStorage }) {
  const backend = safeStorage.getSelectedStorageBackend?.();
  const available = safeStorage.isEncryptionAvailable() && backend !== 'basic_text' && backend !== 'unknown';
  const kept = available ? readJson(file) ?? {} : {};
  const save = () => Object.keys(kept).length ? writeWhole(file, JSON.stringify(kept)) : rmSync(file, { force: true });
  return {
    available,
    getItem(key) { try { return kept[key] === undefined ? null : safeStorage.decryptString(Buffer.from(kept[key], 'base64')); } catch { return null; } },
    setItem(key, value) { if (!available) throw new Error('Nothing can be kept safely here'); kept[key] = safeStorage.encryptString(value).toString('base64'); save(); },
    removeItem(key) { if (key in kept) { delete kept[key]; save(); } },
  };
}
