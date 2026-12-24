const {test,before,after} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const {PDFDocument,degrees} = require('pdf-lib');
process.env.PLAYWRIGHT_BROWSERS_PATH ||= path.resolve('.browsers');
const {chromium,firefox,webkit,_electron} = require('playwright-core');
const server = require('../serve.cjs');
let url,bytes;
before(async () => {
  const pdf = await PDFDocument.create();
  pdf.addPage([420,950]).drawText('Verticale');
  pdf.addPage([460,1000]).setRotation(degrees(90));
  pdf.addPage([510,700]).drawText('Ultima');
  bytes = Buffer.from(await pdf.save());
  await new Promise((ok,fail) => {server.once('error',fail);server.listen(0,'127.0.0.1',ok);});
  url = 'http://127.0.0.1:'+server.address().port;
});
after(() => server.close());

async function verify(page) {
  await page.setViewportSize({width:1150,height:840});
  await page.waitForFunction(() => typeof document.querySelector('#files')?.onchange === 'function');
  await page.locator('#files').setInputFiles({name:'formati.pdf',mimeType:'application/pdf',buffer:bytes});
  const frame = await (await page.locator('iframe:visible').elementHandle()).contentFrame();
  await frame.locator('.page[data-loaded=true] canvas').first().waitFor();
  await frame.evaluate(() => PDFViewerApplication.pdfViewer.pagesPromise);
  const zoom = frame.locator('#scaleSelect');
  const tools = frame.locator('#secondaryToolbarToggleButton');
  async function check(mode, pages, totalPoints) {
    const snapshot = () => frame.evaluate(({mode,pages,totalPoints}) => {
      const v = PDFViewerApplication.pdfViewer;
      const box = v.container, b = box.getBoundingClientRect();
      const rects = pages.map(n => v.getPageView(n-1).div).map(el => {
        const r = el.getBoundingClientRect();
        return {x:r.left+el.clientLeft-b.left,y:r.top+el.clientTop-b.top,w:el.clientWidth,h:el.clientHeight};
      });
      const w = rects.reduce((sum,r) => sum+r.w,0);
      const h = Math.max(...rects.map(r => r.h));
      const fitsWidth = rects.every(r => r.x>=-2 && r.x+r.w<=box.clientWidth+2);
      const fitsHeight = rects.every(r => r.y>=-2 && r.y+r.h<=box.clientHeight+2);
      const widthFilled = box.clientWidth-w<50;
      const heightFilled = box.clientHeight-h<30;
      const matched = mode === 'page-actual' ? Math.abs(w-totalPoints*96/72)<3 :
        mode === 'page-fit' ? fitsWidth && fitsHeight && (widthFilled || heightFilled) : fitsWidth && widthFilled;
      return {ok:v.currentScaleValue===mode && matched,rects,box:[box.clientWidth,box.clientHeight],scale:v.currentScaleValue};
    },{mode,pages,totalPoints});
    for (let i=0;i<30;i++) {
      const result = await snapshot();
      if (result.ok) return;
      await frame.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
    }
    assert.fail(mode+' '+JSON.stringify(await snapshot()));
  }
  await zoom.selectOption('2');
  await frame.locator('#viewerContainer').evaluate(el => el.scrollTo(0,375));
  await zoom.selectOption('page-fit');
  await check('page-fit',[1],420);
  // WebKit used to let the page field overlap Next in the two-row toolbar.
  // Check both breakpoints, then actually use the button at the reported width.
  for (const width of [1051,1050,691,980]) {
    await page.setViewportSize({width,height:650});
    const bounds = await frame.evaluate(() => {
      const rect = id => document.getElementById(id).getBoundingClientRect();
      const next = rect('next'), field = rect('pageNumber'), row = rect('toolbarViewerLeft');
      return {right:next.right,left:field.left,height:field.height,row:row.height};
    });
    assert.ok(bounds.right <= bounds.left && bounds.height <= bounds.row+1,
      'Sovrapposizione nella barra a '+width+' px '+JSON.stringify(bounds));
  }
  await check('page-fit',[1],420);
  await zoom.selectOption('page-width');
  await check('page-width',[1],420);
  await frame.locator('#next').click();
  await check('page-width',[2],1000);
  await zoom.selectOption('page-actual');
  await check('page-actual',[2],1000);
  await page.setViewportSize({width:470,height:660});
  await check('page-actual',[2],1000);
  await tools.click();
  await frame.locator('#secondaryToolbar #scaleSelect').selectOption('page-width');
  if (await zoom.isVisible()) await tools.click();
  await check('page-width',[2],1000);
  await page.setViewportSize({width:1150,height:840});
  await check('page-width',[2],1000);
  await tools.click();
  await frame.getByLabel('Vista pagine').selectOption('double');
  if (await frame.getByLabel('Vista pagine').isVisible()) await tools.click();
  await check('page-width',[1,2],1420);
  await zoom.selectOption('page-fit');
  await check('page-fit',[1,2],1420);
  await frame.locator('#next').click();
  await zoom.selectOption('page-width');
  await check('page-width',[3],510);
}
for (const engine of (process.env.PDF_TEST_ENGINES || 'msedge').split(',')) {
  test('Modalità zoom · '+engine,{timeout:60000},async t => {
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
if (process.env.PDF_TEST_DESKTOP) test('Modalità zoom · Windows',{timeout:60000},async t => {
  const profile = await fs.mkdtemp(path.join(os.tmpdir(),'pdf-presets-'));
  const app = await _electron.launch({executablePath:path.resolve('release/PDF Reader-win-'+process.arch+'/PDF Reader.exe'),args:['--user-data-dir='+profile]});
  t.after(async () => {await app.close();await fs.rm(profile,{recursive:true,force:true,maxRetries:3});});
  await verify(await app.firstWindow());
});
