const {test,before,after} = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs/promises');
const {PDFDocument,PDFName} = require('pdf-lib');
process.env.PLAYWRIGHT_BROWSERS_PATH ||= path.resolve('.browsers');
const {chromium,firefox,webkit,_electron} = require('playwright-core');
const server = require('../serve.cjs');
let url, bytes;
before(async () => {
  const doc = await PDFDocument.create();
  for (let i=1;i<=5;i++) doc.addPage([600,900]).drawText('Pagina '+i,{x:40,y:825,size:22});
  const link = doc.context.obj({Type:'Annot',Subtype:'Link',Rect:[35,810,160,855],
    Border:[0,0,0], Dest:[doc.getPage(3).ref,PDFName.of('XYZ'),0,600,1.5]});
  doc.getPage(0).node.addAnnot(doc.context.register(link));
  bytes = Buffer.from(await doc.save());
  await new Promise((ok,fail) => {server.once('error',fail);server.listen(0,'127.0.0.1',ok);});
  url = 'http://127.0.0.1:'+server.address().port;
});
after(() => server.close());

async function open(page,name) {
  await page.locator('#files').setInputFiles({name,mimeType:'application/pdf',buffer:bytes});
  const frame = await (await page.locator('iframe[title="'+name+'"]').elementHandle()).contentFrame();
  await frame.locator('.page[data-loaded="true"] canvas').first().waitFor();
  await frame.waitForFunction(() => !!PDFViewerApplication.pdfViewer._location);
  return frame;
}
async function verify(page) {
  page.setDefaultTimeout(9000);
  const a = await open(page,'riferimenti.pdf');
  const back = a.getByRole('button',{name:'Indietro nella cronologia'});
  const forward = a.getByRole('button',{name:'Avanti nella cronologia'});
  await a.locator('.linkAnnotation a').first().click();
  const atPage = n => a.waitForFunction(n => PDFViewerApplication.pdfViewer._location?.pageNumber === n,n);
  await atPage(4);
  const target = await a.evaluate(() => PDFViewerApplication.pdfViewer._location.pdfOpenParams);
  await back.click();
  await atPage(1);
  await a.locator('body').press('Alt+ArrowRight');
  await atPage(4);
  assert.equal(await a.evaluate(() => PDFViewerApplication.pdfViewer._location.pdfOpenParams),target);
  await back.click();
  await atPage(1);
  const number = a.locator('#pageNumber');
  await number.fill('3');
  await number.press('Enter');
  await atPage(3);
  await a.waitForFunction(() => document.querySelector('[aria-label="Avanti nella cronologia"]').disabled);
  const b = await open(page,'altro.pdf');
  assert.equal(await b.getByRole('button',{name:'Indietro nella cronologia'}).isDisabled(),true);
  await page.getByRole('button',{name:'riferimenti.pdf',exact:true}).click();
  await back.click();
  await atPage(1);
  assert.equal(await forward.isEnabled(),true);
}
for (const engine of (process.env.PDF_TEST_ENGINES || 'msedge').split(',')) {
  test('Cronologia · '+engine,{timeout:45000},async t => {
    const type = {firefox,webkit}[engine] || chromium;
    const browser = await type.launch(type === chromium ? {channel:engine} : {});
    t.after(() => browser.close());
    const page = await browser.newPage();
    await page.goto(url);
    await verify(page);
  });
}
if (process.env.PDF_TEST_DESKTOP) test('Cronologia · Windows portable',{timeout:45000},async t => {
  const profile = await fs.mkdtemp(path.join(os.tmpdir(),'pdf-history-'));
  const app = await _electron.launch({executablePath:path.resolve('release/PDF Reader-win-'+process.arch+'/PDF Reader.exe'),args:['--user-data-dir='+profile]});
  t.after(async () => {await app.close();await fs.rm(profile,{recursive:true,force:true,maxRetries:3});});
  await verify(await app.firstWindow());
});
