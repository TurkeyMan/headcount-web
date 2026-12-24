// The colour scheme. "system" follows the device, light or dark, and changes with it.
const dark = matchMedia('(prefers-color-scheme: dark)');
let chosen = 'system';
const apply = () => { document.documentElement.dataset.theme = chosen === 'system' ? (dark.matches ? 'midnight' : 'slate') : chosen; };
dark.addEventListener('change', apply);

/** The schemes to choose from; each is defined in styles/tokens.css, and `tone` is what the frame of a window goes with. */
export const THEMES = [
  { id: 'system', title: 'Same as this device' },
  { id: 'slate', title: 'Slate (light, cool)', tone: 'light' },
  { id: 'ice', title: 'Ice (light, cold accent)', tone: 'light' },
  { id: 'paper', title: 'Paper (light, warm)', tone: 'light' },
  { id: 'midnight', title: 'Midnight (dark, cool)', tone: 'dark' },
  { id: 'phosphor', title: 'Phosphor (dark, green)', tone: 'dark' },
  { id: 'amber', title: 'Amber (dark, warm)', tone: 'dark' },
];
/** Applies a scheme and gives its tone: 'light', 'dark' or 'system'. */
export function setTheme(theme) { const one = THEMES.find(one => one.id === theme); chosen = one?.id ?? 'system'; apply(); return one?.tone ?? 'system'; }
