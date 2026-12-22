const {test,before,after} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {spawn} = require('node:child_process');
const {PDFDocument} = require('pdf-lib');
process.env.PLAYWRIGHT_BROWSERS_PATH ||= path.resolve('.browsers');
const {chromium,firefox,webkit,_electron} = require('playwright-core');
const port = process.env.PDF_TEST_PORT || '9417';
const url = 'http://127.0.0.1:' + port;
let server, bytes;
before(async () => {
  const doc = await PDFDocument.create();
  for (const width of [400,500]) doc.addPage([width,600]).drawText('Pagina ' + width);
  doc.getForm().createTextField('Nota').addToPage(doc.getPage(0),{x:50,y:400,width:180,height:25});
  bytes = Buffer.from(await doc.save());
  server = spawn(process.execPath,['serve.cjs'],{env:{...process.env,PORT:port},windowsHide:true});
  await new Promise((resolve,reject) => {server.stdout.once('data',resolve);server.once('exit',reject);server.once('error',reject);});
});
after(() => server?.kill());
async function openPdf(page,name) {
  await page.locator('#files').setInputFiles({name,mimeType:'application/pdf',buffer:bytes});
  const frame = page.frameLocator('iframe[title="' + name + '"]:visible');
  await frame.locator('.page[data-loaded="true"] canvas').first().waitFor({timeout:30000});
  return frame;
}
async function openWhileSessionIsBusy(page, name) {
  await page.waitForFunction(() => typeof document.querySelector('#files')?.onchange === 'function');
  // Hold a real write transaction until the selected PDF's first page is visible.
  const lock = await page.evaluateHandle(async () => {
    const db = await new Promise((resolve,reject) => {
      const request = indexedDB.open('pdf-reader-session');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const tx = db.transaction('documents','readwrite');
    let held = true;
    await new Promise(resolve => {
      function keepBusy() {
        tx.objectStore('documents').count().onsuccess = () => {
          resolve();
          if (held) keepBusy();
        };
      }
      keepBusy();
    });
    tx.oncomplete = () => db.close();
    return () => { held = false; };
  });
  try {
    const files = ['in-coda.pdf','centrale.pdf',name].map(filename => ({name:filename,mimeType:'application/pdf',buffer:bytes}));
    await page.locator('#files').setInputFiles(files);
    await page.frameLocator('iframe[title="'+name+'"]').locator('.page[data-loaded="true"] canvas').first().waitFor({timeout:15000});
    assert.equal(await page.getByRole('tab').count(),3);
    assert.equal(await page.locator('iframe').count(),1);
  } finally {
    await lock.evaluate(release => release());
    await lock.dispose();
  }
  await page.evaluate(async () => {
    const {documents} = await import('./session.js');
    await documents('readonly', store => store.count());
  });
  await page.reload();
  const frame = page.frameLocator('iframe[title="'+name+'"]');
  await frame.locator('.page[data-loaded="true"] canvas').first().waitFor();
  const tab = filename => page.getByRole('tab',{name:filename,exact:true});
  const selected = page.getByRole('tab',{selected:true});
  await tab(name).press('ArrowRight');
  assert.equal(await selected.textContent(),'in-coda.pdf');
  const queued = page.frameLocator('iframe[title="in-coda.pdf"]');
  await queued.locator('.page[data-loaded="true"] canvas').first().waitFor();
  await queued.locator('#next').click();
  await tab('in-coda.pdf').press('End');
  assert.equal(await frame.locator('#pageNumber').inputValue(),'1');
  await tab(name).press('Home');
  assert.equal(await queued.locator('#pageNumber').inputValue(),'2');
  await tab('in-coda.pdf').press('ArrowRight');
  await tab('centrale.pdf').press('Delete');
  await tab('centrale.pdf').waitFor({state:'detached'});
  assert.equal(await selected.textContent(),name);
  assert.equal(await selected.evaluate(el => el === document.activeElement),true);
  await page.getByRole('button',{name:'Chiudi in-coda.pdf'}).click();
  await page.getByRole('button',{name:'Chiudi in-coda.pdf'}).waitFor({state:'detached'});
  assert.equal(await selected.textContent(),name);
  return frame;
}
for (const engine of (process.env.PDF_TEST_ENGINES || 'msedge').split(',')) {
  test('Lettura e sessione: ' + engine, {timeout:110000}, async t => {
    const type = {firefox,webkit}[engine] || chromium;
    const browser = await type.launch({headless:true,...(type === chromium ? {channel:engine} : {})});
    t.after(() => browser.close());
    const ctx = await browser.newContext({acceptDownloads:true,colorScheme:'light'});
    let page = await ctx.newPage();
    page.on('pageerror',err => console.error(engine,err.message));
    await page.goto(url);
    const first = await openWhileSessionIsBusy(page,'primo.pdf');
    await page.getByRole('button',{name:'Tema scuro'}).click();
    await page.waitForFunction(() => {
      const sheet = document.querySelector('iframe').contentDocument.querySelector('.pdfViewer .page');
      return sheet && getComputedStyle(sheet).filter.includes('invert');
    },null,{timeout:5000});
    await first.locator('.textWidgetAnnotation input').fill('Prima bozza');
    await page.getByText('Bozza salvata sul dispositivo · primo.pdf',{exact:true}).waitFor();
    const second = await openPdf(page,'secondo.pdf');
    await second.locator('.textWidgetAnnotation input').fill('Seconda bozza');
    await page.getByText('Bozza salvata sul dispositivo · secondo.pdf',{exact:true}).waitFor();
    assert.equal(await page.locator('#tabs>div').count(),2);
    await page.locator('#manage').click();
    await page.locator('#range').fill('2,1,2');
    await page.locator('#angle').selectOption('90');
    const output = page.waitForEvent('download',{timeout:15000});
    await page.getByText('Esporta copia',{exact:true}).click();
    const exported = await PDFDocument.load(await fs.readFile(await (await output).path()));
    assert.deepEqual(exported.getPages().map(p => [p.getWidth(),p.getRotation().angle]),[[500,90],[400,90],[500,90]]);
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    await ctx.setOffline(true);
    if (engine === 'msedge') {
      const crashed = page.waitForEvent('crash');
      const cdp = await ctx.newCDPSession(page);
      cdp.send('Page.crash').catch(() => {});
      await crashed;
      await page.close();
      page = await ctx.newPage();
      await page.goto(url);
    } else await page.reload();
    await page.frameLocator('iframe').locator('.page[data-loaded="true"] canvas').first().waitFor();
    assert.equal(await page.locator('iframe').count(),1);
    assert.equal(await page.locator('#tabs button[aria-current=true]').textContent(),'secondo.pdf');
    assert.equal(await page.getByRole('button',{name:'Tema scuro'}).getAttribute('aria-pressed'),'true');
    assert.equal(await page.frameLocator('iframe:visible').locator('.textWidgetAnnotation input').inputValue(),'Seconda bozza');
    await page.getByRole('tab',{name:'primo.pdf',exact:true}).click();
    assert.equal(await page.frameLocator('iframe:visible').locator('.textWidgetAnnotation input').inputValue(),'Prima bozza');
    const restoredSheet = page.frameLocator('iframe:visible').locator('.pdfViewer .page').first();
    await page.emulateMedia({media:'print'});
    assert.equal(await restoredSheet.evaluate(el => getComputedStyle(el).filter),'none');
    await page.emulateMedia({media:'screen'});
    await page.getByRole('button',{name:'Tema scuro'}).click();
    assert.equal(await restoredSheet.evaluate(el => getComputedStyle(el).filter),'none');
  });
}
if (process.env.PDF_TEST_DESKTOP) test('Windows portable', {timeout:45000}, async t => {
  const profile = await fs.mkdtemp(path.join(require('node:os').tmpdir(),'pdf-reader-test-'));
  const options = {executablePath:path.resolve('release/PDF Reader-win-'+process.arch+'/PDF Reader.exe'),args:['--user-data-dir='+profile]};
  let app = await _electron.launch(options);
  t.after(async () => {await app.close();await fs.rm(profile,{recursive:true,force:true,maxRetries:3});});
  let page = await app.firstWindow();
  await page.waitForFunction(() => typeof document.querySelector('#files')?.onchange === 'function');
  await openWhileSessionIsBusy(page,'locale.pdf');
  await page.frameLocator('iframe').locator('.textWidgetAnnotation input').fill('Bozza Windows');
  await page.getByText('Bozza salvata sul dispositivo · locale.pdf',{exact:true}).waitFor();
  const exited = app.waitForEvent('close');
  await app.evaluate(({app}) => setImmediate(() => app.exit(0)));
  await exited;
  app = await _electron.launch(options);
  page = await app.firstWindow();
  assert.equal(await page.frameLocator('iframe').locator('.textWidgetAnnotation input').inputValue(),'Bozza Windows');
  assert.equal(await page.title(),'PDF Reader');
  // Capture Electron's native download in the temporary test profile.
  const exportedPath = path.join(profile,'riordinato.pdf');
  const nativeDownload = await app.evaluateHandle(({session},destination) => {
    const finished = new Promise(resolve => {
      session.defaultSession.once('will-download',(_event,item) => {
        item.setSavePath(destination);
        item.once('done',(_event,state) => resolve(state));
      });
    });
    return {finished};
  },exportedPath);
  await page.locator('#manage').click();
  const cards = page.locator('#pageList li');
  await cards.nth(1).dragTo(cards.nth(0),{targetPosition:{x:4,y:40}});
  assert.equal(await page.locator('#range').inputValue(),'2, 1');
  await page.getByText('Esporta copia',{exact:true}).click();
  assert.equal(await nativeDownload.evaluate(result => result.finished),'completed');
  const copy = await PDFDocument.load(await fs.readFile(exportedPath));
  assert.deepEqual(copy.getPages().map(sheet => sheet.getWidth()),[500,400]);
});
