import { contextBridge, ipcRenderer } from 'electron';

import type { Bridge, ReadProgress } from '../shared/types';

const bridge: Bridge = {
  start: (person) => ipcRenderer.invoke('start', person),
  connectGitHub: (token, person) =>
    ipcRenderer.invoke('connect-github', token, person),
  look: (quarter, person) => ipcRenderer.invoke('look', quarter, person),
  read: (source, quarter, add, person) =>
    ipcRenderer.invoke('read', source, quarter, add, person),
  stopReading: () => ipcRenderer.invoke('stop-reading'),
  onProgress: (listen) => {
    const heard = (_event: unknown, now: ReadProgress) => listen(now);
    ipcRenderer.on('progress', heard);
    return () => ipcRenderer.off('progress', heard);
  },
  tokenPage: (kind) => ipcRenderer.invoke('token-page', kind),
  showLogs: () => ipcRenderer.invoke('show-logs'),
  connectJira: (login, person) =>
    ipcRenderer.invoke('connect-jira', login, person),
  lookInJira: (quarter, person) =>
    ipcRenderer.invoke('look-in-jira', quarter, person),
  slack: (person) => ipcRenderer.invoke('slack', person),
  addChannel: (person, channel) =>
    ipcRenderer.invoke('add-channel', person, channel),
  removeChannel: (person, id) =>
    ipcRenderer.invoke('remove-channel', person, id),
  driveAccounts: (person) => ipcRenderer.invoke('drive-accounts', person),
  findChannels: (quarter, person) =>
    ipcRenderer.invoke('find-channels', quarter, person),
  addFoundChannels: (channels, person) =>
    ipcRenderer.invoke('add-found-channels', channels, person),
  open: (person, period) => ipcRenderer.invoke('open', person, period),
  edit: (edit) => ipcRenderer.invoke('edit', edit),
  undo: () => ipcRenderer.invoke('undo'),
  addFiles: () => ipcRenderer.invoke('add-files'),
  preview: (mode) => ipcRenderer.invoke('preview', mode),
  sort: (id, agent) => ipcRenderer.invoke('sort', id, agent),
  cancel: () => ipcRenderer.invoke('cancel'),
  settle: (use) => ipcRenderer.invoke('settle', use),
  agents: (choose) => ipcRenderer.invoke('agents', choose),
  folder: () => ipcRenderer.invoke('folder'),
  find: (words) => ipcRenderer.invoke('find', words),
  saveFolder: (revision) => ipcRenderer.invoke('save-folder', revision),
  copyFolder: (revision) => ipcRenderer.invoke('copy-folder', revision),
  write: (revision, agent) => ipcRenderer.invoke('write', revision, agent),
  draft: (id) => ipcRenderer.invoke('draft', id),
  copyDraft: (id) => ipcRenderer.invoke('copy-draft', id),
  showDraft: (id) => ipcRenderer.invoke('show-draft', id),
  openLink: (key) => ipcRenderer.invoke('open-link', key),
};

contextBridge.exposeInMainWorld('chronicler', bridge);
