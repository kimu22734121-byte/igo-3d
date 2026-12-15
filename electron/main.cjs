// Windows版（Electron）のメインプロセス。
// Web版と同じ dist/ を読み込む（ネット接続なしで動作）。
const { app, BrowserWindow, ipcMain, dialog, shell, Menu } = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');

if (!app.requestSingleInstanceLock()) app.quit();

let win = null;

function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 800,
    minHeight: 480,
    backgroundColor: '#0e0c0a',
    title: 'igo-3d',
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  Menu.setApplicationMenu(null);
  win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  win.once('ready-to-show', () => win.show());
  // 外部リンクは既定のブラウザで開く
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('file:')) {
      e.preventDefault();
      if (/^https?:/.test(url)) shell.openExternal(url);
    }
  });
  // F11 で全画面、F12 で開発者ツール
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F11') win.setFullScreen(!win.isFullScreen());
    if (input.key === 'F12') win.webContents.toggleDevTools();
  });
}

// 棋譜ファイル（SGF）の書き出し
ipcMain.handle('igo:save-file', async (_e, { name, text }) => {
  const r = await dialog.showSaveDialog(win, {
    title: '棋譜ファイルに書き出す',
    defaultPath: path.join(app.getPath('documents'), name),
    filters: [{ name: '棋譜ファイル (SGF)', extensions: ['sgf'] }],
  });
  if (r.canceled || !r.filePath) return false;
  await fs.writeFile(r.filePath, text, 'utf8');
  return true;
});

// 棋譜ファイルの読み込み
ipcMain.handle('igo:open-file', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: '棋譜ファイルを読み込む',
    defaultPath: app.getPath('documents'),
    properties: ['openFile'],
    filters: [
      { name: '棋譜ファイル (SGF)', extensions: ['sgf'] },
      { name: 'すべてのファイル', extensions: ['*'] },
    ],
  });
  if (r.canceled || !r.filePaths.length) return null;
  return fs.readFile(r.filePaths[0], 'utf8');
});

ipcMain.on('igo:quit', () => app.quit());

app.on('second-instance', () => {
  if (win) {
    if (win.isMinimized()) win.restore();
    win.focus();
  }
});
app.whenReady().then(createWindow);
app.on('window-all-closed', () => app.quit());
