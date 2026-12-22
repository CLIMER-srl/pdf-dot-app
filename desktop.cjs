const {app, BrowserWindow, protocol, session} = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');
const {resource} = require('./static.cjs');
protocol.registerSchemesAsPrivileged([{scheme:'reader',privileges:{standard:true,secure:true,supportFetchAPI:true,corsEnabled:true,stream:true}}]);
app.whenReady().then(async () => {
  protocol.handle('reader', async req => {
    const item = new URL(req.url).host === 'local' && resource(path.join(__dirname,'dist'),req.url);
    if (!item) return new Response(null,{status:404});
    return new Response(await fs.readFile(item.file), {headers:{'Content-Type':item.type}});
  });
  session.defaultSession.setPermissionRequestHandler((_contents,_permission,callback) => callback(false));
  session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_details,done) => done({cancel:true}));
  const win = new BrowserWindow({width:1250,height:850,autoHideMenuBar:true,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}});
  win.webContents.setWindowOpenHandler(() => ({action:'deny'}));
  win.webContents.on('will-navigate',(event,url) => {if (!url.startsWith('reader://local/')) event.preventDefault();});
  await win.loadURL('reader://local/');
});
app.on('window-all-closed',() => app.quit());
