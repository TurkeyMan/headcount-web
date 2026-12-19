// Starts the app on the sample company, so the frame can be judged without a server.
// The layout and choices are kept in this browser only.
import { startShell } from '../shell/shell.js';
import * as company from './company.js';
import { settings } from './settings.js';

const memory = {
  read(key) { try { return JSON.parse(localStorage.getItem('headcount:sample:' + key)); } catch { return null; } },
  write(key, value) { try { localStorage.setItem('headcount:sample:' + key, JSON.stringify(value)); } catch {} },
};
startShell(document.getElementById('app'), { company, memory, settings });
