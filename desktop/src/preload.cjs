// All that the client's page can ask of the app beyond a web page. Each is one plain question; none carries a credential.
const { contextBridge, ipcRenderer } = require('electron');

/** Calls `act` with what the app says under `name`; gives a function that stops it. */
const whenTold = name => act => { const told = (event, given) => act(given); ipcRenderer.on(name, told); return () => ipcRenderer.off(name, told); };

contextBridge.exposeInMainWorld('headcountDesktop', {
  /**
   * The server this page stands for, or null on the page that asks for one; which window this is; `here`, whether it runs
   * on this computer; `several`, whether other servers are in use beside it; and `own`, where the app can run a server
   * itself: { folder, used, before, trouble }. The page that sets the app up is told the server used last, and no other is.
   */
  server: () => ipcRenderer.invoke('server'),
  /**
   * Uses the server at `address`, or the one that address names: gives { error } in words, or leaves this page for that server's.
   * `exact`: the person gave the address in full, so a server there that says nothing is the one meant.
   */
  useServer: (address, exact) => ipcRenderer.invoke('use-server', String(address), exact === true),
  /** Runs the app's own server and uses it, as useServer does. On its own page, starts it again. */
  useOwnServer: () => ipcRenderer.invoke('use-own-server'),
  /** Asks the person for the folder to keep that server in. Gives { folder, before }, or { error } in words. */
  chooseFolder: () => ipcRenderer.invoke('choose-folder'),
  /** Leaves this server and asks for another. */
  leaveServer: () => ipcRenderer.invoke('leave-server'),
  /**
   * Shows the list of companies of every server in use, at { x, y } in this window; `adds`: whether this page offers to add
   * a company. Gives false where the app shows none, and the page is to show its own. Else what was chosen of this page's
   * own server, for it to see to: { company }, or { act }: 'new', 'sign-out' or 'leave'; and null for anything else.
   */
  companyMenu: ({ x, y, adds }) => ipcRenderer.invoke('company-menu', { x: Number(x), y: Number(y), adds: adds === true }),
  /**
   * Asks a company of another server for access, for the company this window shows. The app shows the companies to choose
   * from and what to confirm, and does the rest. The page names nothing and is told only whether something was done, which
   * it then reads from its own server.
   */
  accessAsk: () => ipcRenderer.invoke('access-ask').then(done => done === true),
  /** Checks who is on the other side of a request of this company's own, over the person's sign-in to that server in this app. Told as above. */
  accessCheck: request => ipcRenderer.invoke('access-check', String(request)).then(done => done === true),
  /** Opens the page that asks for one more server, beside this one. */
  anotherServer: () => ipcRenderer.invoke('another-server').then(() => {}),
  /** The folders of this computer that an agent's session works in; `of` is { company, person, session }. None where the server runs on another. */
  workFolders: of => ipcRenderer.invoke('work-folders', of),
  /** Shows a file inside one of those in its folder. False where there is none. */
  reveal: (of, path) => ipcRenderer.invoke('reveal', of, path),
  /**
   * Whether the page is 'light' or 'dark', or follows the 'system', so that the bars and menus of the app's windows go with it.
   * For the window of a company to say, and heard only while the person has it before them: so it is said again when told
   * that they do.
   */
  tone: tone => ipcRenderer.invoke('tone', tone),
  onInFront: whenTold('in-front'),
  // Windows. What is carried between them is a view: { address, title, ... }, made and read by the pages alone.
  /** The window shows this company; the windows that were open before come back. */
  signedIn: company => ipcRenderer.invoke('signed-in', company),
  /** Brings the window of a company to the front. Without one, opens it if `make` says so; else this window is to go there, and is the company's from now on. True when another window is. */
  companyWindow: (company, make) => ipcRenderer.invoke('company-window', { company, make: make === true }),
  /** What a torn-off window holds, to be kept. */
  keepLayout: layout => ipcRenderer.invoke('keep-layout', layout),
  /** The pointer left the window with a view, or came back with it. */
  carry: view => ipcRenderer.invoke('carry', view),
  carryBack: () => ipcRenderer.invoke('carry-back'),
  /** Puts the view down where the pointer is, in a new window, or in the main one. True once the page there holds it. */
  drop: view => ipcRenderer.invoke('drop', view),
  openWindow: view => ipcRenderer.invoke('open-window', view),
  toMain: view => ipcRenderer.invoke('to-main', view),
  /** This page is about to take in the view it was given as `landing`. False when it is too late to, and the view stays where it was. */
  taking: landing => ipcRenderer.invoke('taking', landing),
  /** This page holds the view it took, or could not take it in. */
  received: (landing, got) => ipcRenderer.invoke('received', { landing, got }),
  /** What waits on the person: { items: [{ address, title, body }], count, badge, company }, badge being the count as a picture and company its name. items is null until that has been read. */
  waiting: given => ipcRenderer.invoke('waiting', given),
  closeWindow: () => ipcRenderer.invoke('close-window'),
  /** A view from another window is over this one at { x, y, address, title }, or no longer (null); or has been put down here. */
  onCarriedOver: whenTold('carried-over'),
  onLanded: whenTold('landed'),
  /** The view at an address is to be opened here, as when its notification was clicked. */
  onOpenView: whenTold('open-view'),
  /** Whether other servers are in use beside this one, when that changes: true or false, as `server()` gives it as `several`. */
  onServers: whenTold('servers'),
});
