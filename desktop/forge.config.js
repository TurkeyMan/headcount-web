// How the app is packed and made into an installer.
import { existsSync } from 'node:fs';
import { cp, readdir, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FuseV1Options, FuseVersion } from '@electron/fuses';

const here = dirname(fileURLToPath(import.meta.url));

export default {
  packagerConfig: {
    name: 'Headcount',
    executableName: 'Headcount',
    appBundleId: 'com.headcount.desktop',
    asar: true,
    icon: join(here, 'icon'),
    // The program of the server the app can run itself, with the libraries it needs, where it was put here before packing.
    extraResource: existsSync(join(here, 'server')) ? [join(here, 'server')] : [],
    ignore: [/^\/test($|\/)/, /^\/out($|\/)/, /^\/server($|\/)/, /^\/forge\.config\.js$/, /^\/icon\.svg$/],
  },
  hooks: {
    // The client goes into the app as it stands: the new interface and the core under it.
    async generateAssets() {
      await rm(join(here, 'web'), { recursive: true, force: true });
      for (const part of ['app', 'core']) await cp(join(here, '..', 'src', 'web', part), join(here, 'web', part), { recursive: true });
    },
    // Electron comes with parts the app has no use for: Chromium's own words in some fifty languages, where the app has only
    // English, and the shader compiler of WebGPU.
    async packageAfterExtract(config, folder) {
      const words = join(folder, 'locales');
      for (const name of await readdir(words)) if (!/^en-(GB|US)\.pak$/.test(name)) await rm(join(words, name));
      for (const name of ['dxcompiler.dll', 'dxil.dll']) await rm(join(folder, name), { force: true });
    },
  },
  makers: [
    { name: '@electron-forge/maker-squirrel', platforms: ['win32'], config: { name: 'Headcount', setupExe: 'Headcount-Setup.exe', setupIcon: join(here, 'icon.ico'), noMsi: true } },
    { name: '@electron-forge/maker-deb', platforms: ['linux'], config: { options: { bin: 'Headcount', icon: { scalable: join(here, 'icon.svg') }, categories: ['Office'] } } },
  ],
  plugins: [{
    name: '@electron-forge/plugin-fuses',
    config: {
      version: FuseVersion.V1,
      // The installed program is only the app: it cannot be started as a bare Node, given Node's options or debugged from outside.
      [FuseV1Options.RunAsNode]: false,
      [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
      [FuseV1Options.EnableNodeCliInspectArguments]: false,
      [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
      [FuseV1Options.OnlyLoadAppFromAsar]: true,
      [FuseV1Options.EnableCookieEncryption]: true,
    },
  }],
};
