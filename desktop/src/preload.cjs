// All that the client's page can ask of the app beyond a web page. Each is one plain question; none carries a credential.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('headcountDesktop', {
  /** The server this page stands for, or null on the page that asks for one; and the one last used. */
  server: () => ipcRenderer.invoke('server'),
  /** Uses the server at `address`: gives { error } in words, or leaves this page for that server's. */
  useServer: address => ipcRenderer.invoke('use-server', String(address)),
  /** Leaves this server and asks for another. */
  leaveServer: () => ipcRenderer.invoke('leave-server'),
});
