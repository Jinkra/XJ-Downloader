const { contextBridge, ipcRenderer } = require('electron');

const call = (channel) => (...args) => ipcRenderer.invoke(channel, ...args);
contextBridge.exposeInMainWorld('xj', {
  info: call('app:info'),
  parse: call('parse'),
  download: call('download'),
  tasks: call('tasks'),
  cancel: call('task:cancel'),
  retry: call('task:retry'),
  remove: call('task:remove'),
  clearFinished: call('task:clear'),
  openFile: call('file:open'),
  reveal: call('file:reveal'),
  readClipboard: call('clipboard:read'),
  getSettings: call('settings:get'),
  setSettings: call('settings:set'),
  chooseDir: call('settings:chooseDir'),
  loginStatus: call('login:status'),
  login: call('login:open'),
  logout: call('login:clear'),
  engineInfo: call('engine:info'),
  updateEngine: call('engine:update'),
  openExternal: call('open:external'),
  onChallenge: (fn) => { const h = (_e, m) => fn(m); ipcRenderer.on('parse:challenge', h); return () => ipcRenderer.off('parse:challenge', h); },
  onTask: (fn) => { const h = (_e, t) => fn(t); ipcRenderer.on('task:update', h); return () => ipcRenderer.off('task:update', h); },
});
