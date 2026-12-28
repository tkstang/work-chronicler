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
  openLink: (key) => ipcRenderer.invoke('open-link', key),
};

contextBridge.exposeInMainWorld('chronicler', bridge);
