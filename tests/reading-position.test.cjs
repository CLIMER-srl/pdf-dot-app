const {test,before,after} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const {PDFDocument,PDFHexString} = require('pdf-lib');
process.env.PLAYWRIGHT_BROWSERS_PATH ||= path.resolve('.browsers');
const {chromium,firefox,webkit,_electron} = require('playwright-core');
const server = require('../serve.cjs');
let url, a, b;
const firstID = '1023456789abcdef0123456789abcdef';
async function fixture(label) {
  const pdf = await PDFDocument.create();
  const pdfID = PDFHexString.of(firstID);
  pdf.context.trailerInfo.ID = pdf.context.obj([pdfID,pdfID]);
  for (let i=1;i<=5;i++) pdf.addPage([1100,1500]).drawText(label+' '+i,{x:40,y:1400});
  return Buffer.from(await pdf.save());
}
before(async () => {
  // Even the embedded document ID can be shared by files made from a template.
  a = await fixture('Alfa');
  b = await fixture('Beta');
  await new Promise((ok,fail) => {server.once('error',fail);server.listen(0,'127.0.0.1',ok);});
  url = 'http://127.0.0.1:'+server.address().port;
});
after(() => server.close());

async function activeViewer(page) {
  const frame = await (await page.locator('iframe:visible').elementHandle()).contentFrame();
  await frame.waitForFunction(() => window.PDFViewerApplication?.isInitialViewSet && PDFViewerApplication.pdfViewer._location);
  return frame;
}
async function open(page,buffer,count,name='manuale.pdf') {
  await page.locator('#files').setInputFiles({name,mimeType:'application/pdf',buffer});
  await page.waitForFunction(n => document.querySelectorAll('[role=tab]').length === n,count);
  return activeViewer(page);
}
async function move(frame, n, zoom, x, y) {
  await frame.locator('#scaleSelect').selectOption(zoom);
  const field = frame.locator('#pageNumber');
  await field.fill(String(n));
  await field.press('Enter');
  await frame.evaluate(({n,x,y}) => {
    const box = document.getElementById('viewerContainer');
    const page = document.querySelector('.page[data-page-number="'+n+'"]');
    box.scrollTo(x, box.scrollTop + page.getBoundingClientRect().top - box.getBoundingClientRect().top + y);
  },{n,x,y});
  await frame.waitForFunction(({n,zoom,x}) => {
    const p = PDFViewerApplication.pdfViewer._location;
    return p?.pageNumber === n && p.top < 1470 && (!x || p.left > 10) &&
      String(p.scale) === (zoom === 'page-width' ? zoom : String(Number(zoom)*100));
  },{n,zoom,x});
  return frame.evaluate(() => {
    const {pageNumber,scale,left,top} = PDFViewerApplication.pdfViewer._location;
    return {pageNumber,scale,left,top};
  });
}
async function expectPosition(frame,expected) {
  await frame.waitForFunction(want => {
    const p = PDFViewerApplication.pdfViewer._location;
    return p?.pageNumber === want.pageNumber && p.scale === want.scale &&
      Math.abs(p.left-want.left)<=2 && Math.abs(p.top-want.top)<=2;
  },expected,{timeout:10000});
}
async function verify(page,restart) {
  await page.waitForFunction(() => typeof document.querySelector('#files')?.onchange === 'function');
  await page.evaluate(fingerprint => {
    localStorage.setItem('pdfjs.history',JSON.stringify({files:[{fingerprint,page:2,zoom:150,scrollLeft:80,scrollTop:1120}]}));
  },firstID);
  const first = await open(page,a,1);
  await expectPosition(first,{pageNumber:2,scale:150,left:80,top:1120});
  const second = await open(page,b,2);
  const posB = await move(second,4,'page-width',0,260);
  await page.getByRole('tab').nth(0).click();
  const posA = await move(first,3,'2',310,380);
  page = await restart(page);
  const restored = await activeViewer(page);
  assert.equal(await page.locator('iframe').count(),1);
  await expectPosition(restored,posA);
  await page.getByRole('tab').nth(1).click();
  await expectPosition(await activeViewer(page),posB);
  await page.getByRole('button',{name:'Chiudi manuale.pdf'}).nth(0).click();
  await page.waitForFunction(() => document.querySelectorAll('[role=tab]').length === 1);
  await expectPosition(await open(page,a,2,'rinominato.pdf'),posA);
}
for (const engine of (process.env.PDF_TEST_ENGINES || 'msedge').split(',')) {
  test('Punto di lettura per PDF · '+engine,{timeout:90000},async t => {
    const type = {firefox,webkit}[engine] || chromium;
    const browser = await type.launch(type===chromium ? {channel:engine} : {});
    t.after(() => browser.close());
    const page = await browser.newPage();
    await page.goto(url);
    await verify(page,async page => {
      await page.evaluate(() => navigator.serviceWorker.ready);
      await page.waitForFunction(() => !!navigator.serviceWorker.controller);
      await page.context().setOffline(true);
      await page.reload();
      return page;
    });
  });
}
if (process.env.PDF_TEST_DESKTOP) test('Punto di lettura per PDF · Windows',{timeout:90000},async t => {
  const profile = await fs.mkdtemp(path.join(os.tmpdir(),'pdf-position-'));
  const options = {executablePath:path.resolve('release/PDF Reader-win-'+process.arch+'/PDF Reader.exe'),args:['--user-data-dir='+profile]};
  let app = await _electron.launch(options);
  t.after(async () => {await app.close();await fs.rm(profile,{recursive:true,force:true,maxRetries:3});});
  await verify(await app.firstWindow(),async () => {
    await app.close();
    app = await _electron.launch(options);
    return app.firstWindow();
  });
});
