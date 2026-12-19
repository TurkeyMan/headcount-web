import { registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';
import { serverPath } from './server-checkout.ts';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith('#headcount/')) {
      return nextResolve(pathToFileURL(serverPath('src/' + specifier.slice('#headcount/'.length))).href, context);
    }
    return nextResolve(specifier, context);
  },
});
