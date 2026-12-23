// How the app is packed and made into an installer.
import { cp, rm } from 'node:fs/promises';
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
    ignore: [/^\/test($|\/)/, /^\/out($|\/)/, /^\/forge\.config\.js$/, /^\/icon\.svg$/],
  },
  hooks: {
    // The client goes into the app as it stands: the new interface and the core under it.
    async generateAssets() {
      await rm(join(here, 'web'), { recursive: true, force: true });
      for (const part of ['app', 'core']) await cp(join(here, '..', 'src', 'web', part), join(here, 'web', part), { recursive: true });
    },
  },
  makers: [{ name: '@electron-forge/maker-squirrel', platforms: ['win32'], config: { name: 'Headcount', setupExe: 'Headcount-Setup.exe', setupIcon: join(here, 'icon.ico'), noMsi: true } }],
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
