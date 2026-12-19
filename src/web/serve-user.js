import { browser } from './core/browser.js';
import { loadServeUser, SignInRequired } from './core/identity.js';

export const signInAgain = () => location.replace('/login?next=' + encodeURIComponent(location.pathname) + location.hash);

// Importers cannot mount the shell or read account-scoped storage before this resolves.
export const serveUser = await loadServeUser(browser.fetch).catch(error => {
  if (error instanceof SignInRequired) signInAgain();
  else document.body.textContent = 'Could not load the signed-in account. Reload to try again.';
  throw error;
});
