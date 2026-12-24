const {test,before,after} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
process.env.PLAYWRIGHT_BROWSERS_PATH ||= path.resolve('.browsers');
const { chromium, firefox, webkit, _electron } = require('playwright-core');
const server = require('../serve.cjs');

module.exports = function suite(name, run, {phone = false} = {}) {
  before(() => new Promise((ok,fail) => {
    server.once('error',fail);
    server.listen(0,'127.0.0.1',ok);
  }));
  after(() => server.close());
  const engines = (process.env.PDF_TEST_ENGINES || 'msedge').split(',');
  if (process.env.PDF_TEST_DESKTOP) engines.push('windows');
  for (const engine of engines) test(name+' · '+engine,{timeout:85000},async t => {
    const url = 'http://127.0.0.1:'+server.address().port;
    const type = {firefox,webkit}[engine] || chromium;
    let app,ctx,browser,profile,page;
    async function stop() {
      if (!app) return;
      const closed = app.waitForEvent('close',{timeout:12000});
      await app.evaluate(({app}) => { setImmediate(() => app.exit(0)); });
      await closed;
      app = null;
    }
    t.after(async () => {
      await stop();
      await browser?.close();
      if (profile) await fs.rm(profile,{recursive:true,force:true,maxRetries:6});
    });
    if (engine === 'windows') profile = await fs.mkdtemp(path.join(os.tmpdir(),'reader-isolated-'));
    else {
      browser = await type.launch(type === chromium ? {channel:engine} : {});
      ctx = await browser.newContext(phone ? {
        viewport:{width:320,height:640}, hasTouch:true, isMobile:type !== firefox
      } : {});
    }
    async function launch() {
      if (profile) {
        app = await _electron.launch({
          env:{...process.env,PDF_TEST_BACKGROUND:'1'},
          executablePath:path.resolve('release/PDF Reader-win-'+process.arch+'/PDF Reader.exe'),
          args:['--user-data-dir='+profile]
        });
        page = await app.firstWindow();
        assert.equal(await app.evaluate(({BrowserWindow}) =>
          BrowserWindow.getAllWindows().some(win => win.isVisible() || win.isFocused())),false);
      } else {
        page = await ctx.newPage();
        await page.goto(url);
        await page.evaluate(() => navigator.serviceWorker.ready);
        await page.waitForFunction(() => !!navigator.serviceWorker.controller);
        await ctx.setOffline(true);
      }
      page.setDefaultTimeout(13000);
      await page.waitForFunction(() => typeof document.querySelector('#files')?.onchange === 'function');
      return page;
    }
    async function restart() {
      if (type === chromium) {
        const crashed = page.waitForEvent('crash');
        if (app) await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0].webContents.forcefullyCrashRenderer());
        else (await ctx.newCDPSession(page)).send('Page.crash').catch(()=>{});
        await crashed;
      }
      if (app) await stop();
      else await page.close();
      return launch();
    }
    await run(await launch(),{engine,restart,app});
  });
};
