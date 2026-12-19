// The colour scheme. "system" follows the device, light or dark, and changes with it.
const dark = matchMedia('(prefers-color-scheme: dark)');
let chosen = 'system';
const apply = () => { document.documentElement.dataset.theme = chosen === 'system' ? (dark.matches ? 'midnight' : 'slate') : chosen; };
dark.addEventListener('change', apply);

/** The schemes to choose from; each is defined in styles/tokens.css. */
export const THEMES = [
  { id: 'system', title: 'Same as this device' },
  { id: 'slate', title: 'Slate (light, cool)' },
  { id: 'ice', title: 'Ice (light, cold accent)' },
  { id: 'paper', title: 'Paper (light, warm)' },
  { id: 'midnight', title: 'Midnight (dark, cool)' },
  { id: 'phosphor', title: 'Phosphor (dark, green)' },
  { id: 'amber', title: 'Amber (dark, warm)' },
];
export function setTheme(theme) { chosen = THEMES.some(one => one.id === theme) ? theme : 'system'; apply(); }
