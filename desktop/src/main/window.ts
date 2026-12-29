import { fileURLToPath } from 'node:url';

import { app, BrowserWindow, type Session } from 'electron';

/** The window needs no permission and no download */
export function hardenSession(session: Session): void {
  session.setPermissionRequestHandler((_contents, _permission, callback) =>
    callback(false),
  );
  session.setPermissionCheckHandler(() => false);
  session.on('will-download', (event) => event.preventDefault());
}

export function createWindow(): BrowserWindow {
  const window = new BrowserWindow({
    width: 1180,
    height: 780,
    minWidth: 860,
    minHeight: 520,
    show: false,
    title: 'Work Chronicler',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 16, y: 19 },
    webPreferences: {
      preload: fileURLToPath(new URL('../preload/index.cjs', import.meta.url)),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  // Titles come from other people's work: nothing in them may lead the
  // window anywhere
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.once('ready-to-show', () => window.show());

  const dev = app.isPackaged ? undefined : process.env.ELECTRON_RENDERER_URL;
  if (dev) void window.loadURL(dev);
  else
    void window.loadFile(
      fileURLToPath(new URL('../renderer/index.html', import.meta.url)),
    );
  return window;
}
