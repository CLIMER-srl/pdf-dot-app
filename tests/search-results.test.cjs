const {test,before,after} = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const os = require('node:os');
const {PDFDocument} = require('pdf-lib');
process.env.PLAYWRIGHT_BROWSERS_PATH ||= path.resolve('.browsers');
const {chromium,firefox,webkit,_electron} = require('playwright-core');
const server = require('../serve.cjs');
let url, bytes;
before(async () => {
  const pdf = await PDFDocument.create();
  for (let n=1;n<=3;n++) {
    const sheet = pdf.addPage([600,800]);
    for (let i=1;i<=5;i++) sheet.drawText('Voce '+n+'.'+i+' - Caffè locale.',{x:50,y:750-i*55,size:16});
  }
  bytes = Buffer.from(await pdf.save());
  await new Promise((ok,fail) => {server.once('error',fail);server.listen(0,'127.0.0.1',ok);});
  url = 'http://127.0.0.1:'+server.address().port;
});
after(() => server.close());

async function verify(page) {
  page.setDefaultTimeout(10000);
  await page.waitForFunction(() => typeof document.querySelector('#files')?.onchange === 'function');
  await page.locator('#files').setInputFiles({name:'ricerca.pdf',mimeType:'application/pdf',buffer:bytes});
  const frame = page.frameLocator('iframe');
  await frame.locator('.page[data-loaded="true"] canvas').first().waitFor();
  await frame.locator('#viewFindButton').click();
  const field = frame.locator('#findInput');
  const panel = frame.locator('.searchPreviews');
  // Follow the visible text layer as the query changes without pressing Enter.
  const firstPageHits = frame.locator('.page[data-page-number="1"] .textLayer .highlight');
  const highlightAll = frame.locator('#findHighlightAll');
  assert.equal(await highlightAll.isChecked(),true);
  await field.pressSequentially('caf');
  await panel.getByText('1–10 di 15 risultati',{exact:true}).waitFor();
  await firstPageHits.nth(4).waitFor();
  assert.equal(await firstPageHits.first().textContent(),'Caf');
  await field.pressSequentially('fe');
  await panel.getByText('1–10 di 15 risultati',{exact:true}).waitFor();
  await firstPageHits.filter({hasText:'Caffè'}).nth(4).waitFor();
  await frame.locator('label[for="findHighlightAll"]').click();
  await firstPageHits.nth(1).waitFor({state:'detached'});
  assert.equal(await firstPageHits.count(),1);
  await frame.locator('label[for="findHighlightAll"]').click();
  await firstPageHits.nth(4).waitFor();
  await panel.getByRole('button',{name:'Successivi',exact:true}).click();
  await panel.getByText('11–15 di 15 risultati',{exact:true}).waitFor();
  const hit = panel.locator('li button').nth(3);
  await hit.locator('mark').waitFor();
  assert.equal(await hit.locator('mark').textContent(),'Caffè');
  assert.match(await hit.textContent(),/3\.4/);
  assert.match(await hit.textContent(),/locale\. Voce 3\.4/);
  await hit.click();
  const current = () => field.evaluate(() => {
    const {pageIdx,matchIdx} = PDFViewerApplication.findController.selected;
    return [PDFViewerApplication.page,pageIdx,matchIdx];
  });
  assert.deepEqual(await current(),[3,2,3]);
  await frame.locator('.page[data-page-number="3"] .textLayer .highlight').nth(4).waitFor();
  await frame.locator('#findNextButton').click();
  assert.deepEqual(await current(),[3,2,4]);
  await field.fill('inesistente');
  await frame.locator('#findInput[data-status="notFound"]').waitFor();
  assert.equal(await panel.isVisible(),false);
  await field.fill('voce 2.3');
  await panel.getByText('1 risultato',{exact:true}).waitFor();
  assert.equal(await panel.locator('mark').textContent(),'Voce 2.3');
  await field.fill('');
  await frame.locator('.textLayer .highlight').first().waitFor({state:'detached'});
  assert.equal(await panel.isVisible(),false);
  await field.fill('voce 2.3');
  await panel.getByText('1 risultato',{exact:true}).waitFor();
  await field.press('Escape');
  assert.equal(await panel.isVisible(),false);
  await frame.locator('#viewFindButton').click();
  await panel.getByText('1 risultato',{exact:true}).waitFor();
  assert.equal(await panel.locator('mark').textContent(),'Voce 2.3');
}
for (const engine of (process.env.PDF_TEST_ENGINES || 'msedge').split(',')) {
  test('Anteprime ricerca · '+engine,{timeout:45000},async t => {
    const type = {firefox,webkit}[engine] || chromium;
    const browser = await type.launch(type === chromium ? {channel:engine} : {});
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
if (process.env.PDF_TEST_DESKTOP) test('Anteprime ricerca · Windows portable',{timeout:45000},async t => {
  const profile = await fs.mkdtemp(path.join(os.tmpdir(),'pdf-search-'));
  const app = await _electron.launch({executablePath:path.resolve('release/PDF Reader-win-'+process.arch+'/PDF Reader.exe'),args:['--user-data-dir='+profile]});
  t.after(async () => {await app.close();await fs.rm(profile,{recursive:true,force:true,maxRetries:3});});
  await verify(await app.firstWindow());
});
