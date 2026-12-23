const {app, BrowserWindow, protocol, session, ipcMain, dialog, shell} = require('electron');
const {randomUUID} = require('node:crypto');
const path = require('node:path');
const fs = require('node:fs/promises');
const {resource} = require('./static.cjs');
if (process.platform === 'win32' && app.isPackaged && require('node:fs').existsSync(path.join(process.resourcesPath,'portable.txt'))) {
  const data = path.join(path.dirname(process.execPath), 'Data');
  require('node:fs').mkdirSync(data, {recursive:true});
  app.setPath('userData', data);
}
const queue = [];
let receiver, sending = false;
async function deliver() {
  if (sending || !receiver) return;
  sending = true;
  try {
    while (queue.length && receiver && !receiver.isDestroyed()) {
      const file = queue[0];
      const bytes = await fs.readFile(file).catch(() => null);
      if (!receiver || receiver.isDestroyed()) return;
      receiver.send('reader:pdf', { name:path.basename(file), bytes });
      queue.shift();
    }
  } finally { sending = false; }
}
function accept(files, cwd) {
  for (let file of files) {
    if (file.startsWith('file:')) {
      try {
        const url = new URL(file);
        if (url.hostname) continue;
        file = require('node:url').fileURLToPath(url);
      } catch { continue; }
    }
    if (!file.startsWith('-') && /\.pdf$/i.test(file)) queue.push(path.resolve(cwd, file));
  }
  deliver();
}
app.on('open-file', (event, file) => { event.preventDefault(); accept([file], process.cwd()); });
if (!app.requestSingleInstanceLock()) app.quit();
else accept(process.argv.slice(1), process.cwd());
app.on('second-instance', (_, argv, cwd) => {
  accept(argv.slice(1), cwd);
  const win = BrowserWindow.getAllWindows()[0];
  if (win?.isMinimized()) win.restore();
  if (win?.isVisible()) win.focus();
});
async function saveCopy(win, name, bytes, reveal) {
  if (!(bytes instanceof Uint8Array) || !bytes.length) throw Error('Invalid PDF');
  const {canceled, filePath} = await dialog.showSaveDialog(win, {
    defaultPath:path.basename(name), filters:[{name:'PDF',extensions:['pdf']}]
  });
  if (canceled) return false;
  const temp = path.join(path.dirname(filePath), '.' + randomUUID() + '.tmp');
  const handle = await fs.open(temp, 'wx', 0o600);
  try {
    try { await handle.writeFile(bytes); await handle.sync(); }
    finally { await handle.close(); }
    await fs.rename(temp, filePath);
    if (reveal === true) shell.showItemInFolder(filePath);
    return true;
  } catch (error) {
    await fs.unlink(temp).catch(() => {});
    throw error;
  }
}
protocol.registerSchemesAsPrivileged([{scheme:'reader',privileges:{standard:true,secure:true,supportFetchAPI:true,corsEnabled:true,stream:true}}]);
app.whenReady().then(async () => {
  protocol.handle('reader', async req => {
    const item = new URL(req.url).host === 'local' && resource(path.join(__dirname,'dist'),req.url);
    if (!item) return new Response(null,{status:404});
    return new Response(await fs.readFile(item.file), {headers:{'Content-Type':item.type}});
  });
  session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_details,done) => done({cancel:true}));
  const backgroundTest = process.env.PDF_TEST_BACKGROUND === '1' && app.commandLine.hasSwitch('remote-debugging-port');
  const win = new BrowserWindow({
    width:1250,height:850,show:!backgroundTest,autoHideMenuBar:true,
    webPreferences:{
      preload:path.join(__dirname,'preload.cjs'),sandbox:true,contextIsolation:true,nodeIntegration:false,
      backgroundThrottling:!backgroundTest,offscreen:backgroundTest
    }
  });
  session.defaultSession.setPermissionRequestHandler((contents,permission,callback,details) => {
    // Only the reader shell may expand the native window, never a PDF frame.
    if (permission === 'fullscreen') {
      return callback(contents === win.webContents && details.isMainFrame &&
        details.requestingUrl === 'reader://local/');
    }
    callback(permission === 'clipboard-sanitized-write' && details.requestingUrl.startsWith('reader://local/'));
  });
  // PDF.js cancels beforeunload for unsaved edits. Electron needs a native
  // confirmation to let the user leave a modified document.
  win.webContents.on('will-prevent-unload', event => {
    const english = app.getLocale().startsWith('en');
    const choice = dialog.showMessageBoxSync(win, {
      type:'warning', title:'PDF Reader', defaultId:0, cancelId:0,
      buttons:english ? ['Keep editing','Close anyway'] : ['Continua a modificare','Chiudi comunque'],
      message:english ? 'Close with unsaved changes?' : 'Chiudere con modifiche non salvate?',
      detail:english ? 'Save a copy to keep your changes in a PDF.' : 'Salva una copia per conservare le modifiche in un PDF.'
    });
    if (choice === 1) event.preventDefault();
  });
  const trusted = event => event.sender === win.webContents && event.senderFrame === win.webContents.mainFrame && event.senderFrame.url === 'reader://local/';
  ipcMain.on('reader:ready', event => {
    if (!trusted(event)) return;
    receiver = win.webContents;
    deliver();
  });
  win.webContents.on('did-start-navigation', (_event, _url, _inPlace, mainFrame) => { if (mainFrame) receiver = null; });
  ipcMain.handle('reader:save', (event,name,bytes,reveal) => trusted(event) && saveCopy(win,name,bytes,reveal));
  ipcMain.handle('reader:version', event => trusted(event) && app.getVersion());
  ipcMain.handle('reader:verify', async event => {
    if (!trusted(event)) return;
    const result = await dialog.showOpenDialog(win,{properties:['openFile'],
      filters:[{name:'PDF Reader',extensions:['exe','zip','dmg','deb','rpm','AppImage']}]});
    if (result.canceled) return null;
    return require('./updates.cjs').inspectPackage(result.filePaths[0],app.getVersion());
  });
  ipcMain.handle('reader:updates', event => trusted(event) && shell.openExternal('https://github.com/CLIMER-srl/pdf-dot/releases'));
  win.webContents.setWindowOpenHandler(() => ({action:'deny'}));
  win.webContents.on('will-navigate',(event,url) => {if (!url.startsWith('reader://local/')) event.preventDefault();});
  await win.loadURL('reader://local/');
});
app.on('window-all-closed',() => app.quit());
