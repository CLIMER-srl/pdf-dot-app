const {test,before,after} = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const os = require('node:os');
const {PDFDocument} = require('pdf-lib');
process.env.PLAYWRIGHT_BROWSERS_PATH ||= path.resolve('.browsers');
const {chromium,firefox,webkit,_electron} = require('playwright-core');
const server = require('../serve.cjs');

let pdf;
before(async () => {
  const document = await PDFDocument.create();
  document.addPage();
  document.addPage();
  pdf = Buffer.from(await document.save());
  await new Promise((ok,fail) => {server.once('error',fail);server.listen(0,'127.0.0.1',ok);});
});
after(() => server.close());

async function open(page,name) {
  await page.locator('#files').setInputFiles({buffer:pdf,name,mimeType:'application/pdf'});
  const frame = page.frameLocator('iframe[title="'+name+'"]');
  await frame.locator('.page[data-loaded=true] canvas').first().waitFor();
  return frame;
}
async function language(page,lang) {
  await page.locator('#toolsButton').click();
  await page.locator('#readerLanguage').selectOption(lang);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('html').getAttribute('lang'),lang);
}
const engines = (process.env.PDF_TEST_ENGINES || 'msedge').split(',');
if (process.env.PDF_TEST_DESKTOP) engines.push('windows');
for (const engine of engines) test('Italiano e inglese offline · '+engine,{timeout:85000},async t => {
  let page;
  if (engine === 'windows') {
    const profile = await fs.mkdtemp(path.join(os.tmpdir(),'reader-languages-'));
    const app = await _electron.launch({
      executablePath:path.resolve('release/PDF Reader-win-'+process.arch+'/PDF Reader.exe'),
      args:['--user-data-dir='+profile],
      env:{...process.env,PDF_TEST_BACKGROUND:'1'}
    });
    t.after(async () => {await app.close();await fs.rm(profile,{recursive:true,force:true,maxRetries:5});});
    page = await app.firstWindow();
    assert.equal(await app.evaluate(({BrowserWindow}) =>
      BrowserWindow.getAllWindows().some(win => win.isVisible() || win.isFocused())), false);
  } else {
    const type = {firefox,webkit}[engine] || chromium;
    const browser = await type.launch(type === chromium ? {channel:engine} : {});
    t.after(() => browser.close());
    page = await browser.newPage();
    await page.goto('http://127.0.0.1:'+server.address().port);
    await page.waitForFunction(() => typeof document.querySelector('#files')?.onchange === 'function');
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    await page.context().setOffline(true);
    await page.reload();
  }
  page.setDefaultTimeout(10000);
  await page.getByRole('button',{name:'Strumenti',exact:true}).waitFor();
  await language(page,'en');
  assert.equal(await page.locator('#choose').textContent(),'Choose PDF');
  assert.equal(await page.locator('#tabs').getAttribute('aria-label'),'Open documents');
  await page.reload();
  await page.getByRole('button',{name:'Tools',exact:true}).waitFor();
  assert.equal(await page.locator('#readerLanguage').inputValue(),'en');
  const frame = await open(page,'Prova.pdf');
  await frame.locator('#next[title="Next Page"]').waitFor({state:'attached'});
  assert.equal(await frame.locator('#readerOutline').textContent(),'Outline');
  assert.match(await frame.locator('#editorUndoButton').getAttribute('title'),/^Undo/);
  assert.equal(await frame.locator('#editorAreaHighlightButton').textContent(),'Highlight area');
  await page.locator('#manage').click();
  const pick = page.getByRole('checkbox',{name:'Extract page 1, position 1 of 2'});
  await pick.check();
  assert.equal(await page.locator('#extractCount').textContent(),'1 page selected');
  await page.locator('#cancel').click();
  await language(page,'it');
  assert.equal(await page.locator('#manage').textContent(),'Organizza pagine');
  assert.equal(await page.locator('#tabs').getAttribute('aria-label'),'Documenti aperti');
  await page.getByRole('button',{name:'Chiudi Prova.pdf'}).waitFor();
  const italian = await open(page,'Altro.pdf');
  await italian.locator('#next[title*="successiva"]').waitFor({state:'attached'});
  assert.equal(await italian.locator('#readerOutline').textContent(),'Indice');
  assert.equal(await page.locator('#frames iframe').count(),2);
});
