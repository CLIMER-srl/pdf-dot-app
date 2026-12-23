const {test,before,after} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const {unzipSync} = require('fflate');
const {PDFDocument} = require('pdf-lib');
process.env.PLAYWRIGHT_BROWSERS_PATH ||= path.resolve('.browsers');
const {chromium,firefox,webkit,_electron} = require('playwright-core');
const server = require('../serve.cjs');
let url, source, appendix;
async function fixture(widths) {
  const pdf = await PDFDocument.create();
  for (const width of widths) pdf.addPage([width,600]).drawText('Pagina '+width,{x:40,y:420});
  return Buffer.from(await pdf.save());
}
before(async () => {
  source = await fixture([300,400,500]);
  appendix = await fixture([600]);
  await new Promise((ok,fail) => {server.once('error',fail);server.listen(0,'127.0.0.1',ok);});
  url = 'http://127.0.0.1:'+server.address().port;
});
after(() => server.close());

async function verify(page,nativeDownload) {
  page.setDefaultTimeout(10000);
  await page.waitForFunction(() => typeof document.querySelector('#files')?.onchange === 'function');
  await page.locator('#files').setInputFiles({name:'originale.pdf',mimeType:'application/pdf',buffer:source});
  await page.frameLocator('iframe').locator('.page[data-loaded=true] canvas').first().waitFor();
  await page.locator('#manage').click();
  await page.locator('#exportFormat').selectOption('zip');
  await page.locator('#partSize').fill('0');
  await page.getByRole('button',{name:'Esporta ZIP'}).click();
  assert.equal(await page.locator('#partSize').evaluate(el => el.validity.rangeUnderflow),true);
  await page.locator('#partSize').fill('2');
  await page.locator('#range').fill('3,1,1,2');
  await page.locator('#angle').selectOption('90');
  await page.locator('#merge').setInputFiles({name:'appendice.pdf',mimeType:'application/pdf',buffer:appendix});
  const downloaded = nativeDownload ? null : page.waitForEvent('download').then(async d => {
    assert.equal(d.suggestedFilename(),'originale-parti.zip');
    return fs.readFile(await d.path());
  });
  await page.getByRole('button',{name:'Esporta ZIP'}).click();
  const archive = unzipSync(nativeDownload ? await nativeDownload() : await downloaded);
  assert.deepEqual(Object.keys(archive),['parte-01.pdf','parte-02.pdf','parte-03.pdf']);
  const expected = [[[500,90],[300,90]],[[300,90],[400,90]],[[600,0]]];
  for (const [i,part] of Object.values(archive).entries()) {
    const pdf = await PDFDocument.load(part);
    assert.deepEqual(pdf.getPages().map(p => [p.getWidth(),p.getRotation().angle]),expected[i]);
  }
  await page.locator('#manage').click();
  await page.locator('#organizer[open]').waitFor();
  assert.equal(await page.locator('#exportFormat').inputValue(),'pdf');
  assert.equal(await page.locator('#range').inputValue(),'1-3');
  assert.equal(await page.locator('#partSize').isEnabled(),false);
  if (nativeDownload) return;
  // In inglese anche i file dentro l'archivio hanno un nome inglese.
  await page.keyboard.press('Escape');
  await page.locator('#toolsButton').click();
  await page.locator('#readerLanguage').selectOption('en');
  await page.keyboard.press('Escape');
  await page.locator('#manage').click();
  await page.locator('#exportFormat').selectOption('zip');
  await page.locator('#partSize').fill('2');
  const english = page.waitForEvent('download');
  await page.getByRole('button',{name:'Export ZIP'}).click();
  const parts = unzipSync(await fs.readFile(await (await english).path()));
  assert.deepEqual(Object.keys(parts),['part-01.pdf','part-02.pdf']);
}
for (const engine of (process.env.PDF_TEST_ENGINES || 'msedge').split(',')) {
  test('Unione e divisione offline · '+engine,{timeout:45000},async t => {
    const type = {firefox,webkit}[engine] || chromium;
    const browser = await type.launch(type===chromium ? {channel:engine} : {});
    t.after(() => browser.close());
    const page = await browser.newPage();
    await page.goto(url);
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    await page.context().setOffline(true);
    await page.reload();
    await verify(page);
  });
}
if (process.env.PDF_TEST_DESKTOP) test('Unione e divisione · Windows portable',{timeout:45000},async t => {
  const profile = await fs.mkdtemp(path.join(os.tmpdir(),'pdf-split-'));
  const app = await _electron.launch({executablePath:path.resolve('release/PDF Reader-win-'+process.arch+'/PDF Reader.exe'),args:['--user-data-dir='+profile]});
  t.after(async () => {await app.close();await fs.rm(profile,{recursive:true,force:true,maxRetries:3});});
  const output = path.join(profile,'parti.zip');
  const download = await app.evaluateHandle(({session},destination) => ({
    finished:new Promise(resolve => session.defaultSession.once('will-download',(_event,item) => {
      item.setSavePath(destination);
      item.once('done',(_event,state) => resolve(state));
    }))
  }),output);
  await verify(await app.firstWindow(),async () => {
    assert.equal(await download.evaluate(d => d.finished),'completed');
    return fs.readFile(output);
  });
});
