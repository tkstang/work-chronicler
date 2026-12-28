import { contextBridge, ipcRenderer } from 'electron';

import type { Bridge } from '../shared/types';

const bridge: Bridge = {
  open: (person, period) => ipcRenderer.invoke('open', person, period),
  edit: (edit) => ipcRenderer.invoke('edit', edit),
  undo: () => ipcRenderer.invoke('undo'),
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
