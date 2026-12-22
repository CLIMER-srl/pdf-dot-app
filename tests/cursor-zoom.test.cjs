const {test,before,after} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const {PDFDocument,degrees} = require('pdf-lib');
process.env.PLAYWRIGHT_BROWSERS_PATH ||= path.resolve('.browsers');
const {chromium,firefox,webkit,_electron} = require('playwright-core');
const server = require('../serve.cjs');
let url, bytes;
before(async () => {
  const doc = await PDFDocument.create();
  doc.addPage([495,1045]).drawText('Sinistra');
  const right = doc.addPage([1025,945]);
  right.setRotation(degrees(90));
  right.drawText('Destra');
  bytes = Buffer.from(await doc.save());
  await new Promise((ok,fail) => {server.once('error',fail);server.listen(0,'127.0.0.1',ok);});
  url = 'http://127.0.0.1:'+server.address().port;
});
after(() => server.close());

async function checkAnchor(page,frame,pageNumber,showPreviousPage=false) {
  // Place the pointer away from the center, with scroll range on both axes.
  const point = await frame.evaluate(({n,showPreviousPage}) => {
    const viewer = PDFViewerApplication.pdfViewer;
    const sheet = viewer.getPageView(n-1).div;
    const box = viewer.container, b = box.getBoundingClientRect();
    const x = Math.round(b.left + box.clientWidth*.64), y = Math.round(b.top + box.clientHeight*.37);
    const r = sheet.getBoundingClientRect();
    const offsetY = showPreviousPage ? box.clientHeight*.10 : sheet.clientHeight*.45;
    box.scrollBy(r.left+sheet.clientWidth*.60-x, r.top+offsetY-y);
    return {x,y};
  },{n:pageNumber,showPreviousPage});
  const outer = await page.locator('iframe:visible').boundingBox();
  await page.mouse.move(outer.x+point.x,outer.y+point.y);
  async function location() {
    return frame.evaluate(({x,y}) => {
      const sheet = document.elementFromPoint(x,y)?.closest('.page');
      if (!sheet) return null;
      const n = Number(sheet.dataset.pageNumber);
      const viewport = PDFViewerApplication.pdfViewer.getPageView(n-1).viewport;
      const r = sheet.getBoundingClientRect();
      const [px,py] = viewport.convertToPdfPoint(
        (x-r.left-sheet.clientLeft)*viewport.width/sheet.clientWidth,
        (y-r.top-sheet.clientTop)*viewport.height/sheet.clientHeight
      );
      return {n,px,py,scale:PDFViewerApplication.pdfViewer.currentScale};
    },point);
  }
  const start = await location();
  assert.equal(start?.n,pageNumber);
  await page.keyboard.down('Control');
  try {
    let previous = start.scale;
    for (const delta of [-80,80]) {
      await frame.waitForFunction(() => !PDFViewerApplication._isScrolling);
      await page.mouse.wheel(0,delta);
      await frame.waitForFunction(({previous,delta}) => delta<0
        ? PDFViewerApplication.pdfViewer.currentScale>previous
        : PDFViewerApplication.pdfViewer.currentScale<previous,{previous,delta},{timeout:4000});
      await frame.evaluate(() => new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok))));
      const now = await location();
      assert.equal(now?.n,pageNumber);
      assert.ok(Math.hypot(now.px-start.px,now.py-start.py)<2,
        'Punto sotto il cursore prima '+JSON.stringify(start)+' e dopo '+JSON.stringify(now));
      previous = now.scale;
    }
  } finally { await page.keyboard.up('Control'); }
  const old = await frame.evaluate(() => {
    const v = PDFViewerApplication.pdfViewer;
    return {y:v.container.scrollTop,scale:v.currentScale};
  });
  await page.mouse.wheel(0,90);
  await frame.waitForFunction(y => PDFViewerApplication.pdfViewer.container.scrollTop>y,old.y);
  assert.equal(await frame.evaluate(() => PDFViewerApplication.pdfViewer.currentScale),old.scale);
}
async function checkPinch(page,frame,engine) {
  const center = await frame.evaluate(() => {
    const viewer = PDFViewerApplication.pdfViewer;
    const box = viewer.container, b = box.getBoundingClientRect();
    const sheet = viewer.getPageView(1).div, r = sheet.getBoundingClientRect();
    const x = Math.round(b.left + box.clientWidth*.55), y = Math.round(b.top + box.clientHeight*.49);
    box.scrollBy(r.left+sheet.clientWidth*.55-x,r.top+sheet.clientHeight*.42-y);
    return {x,y};
  });
  const position = point => frame.evaluate(({x,y}) => {
    const viewer = PDFViewerApplication.pdfViewer;
    const sheet = document.elementFromPoint(x,y)?.closest('.page');
    const r = sheet.getBoundingClientRect();
    return {page:sheet.dataset.pageNumber,scale:viewer.currentScale,
      x:(x-r.left-sheet.clientLeft)/sheet.clientWidth, y:(y-r.top-sheet.clientTop)/sheet.clientHeight};
  },point);
  const outer = await page.locator('iframe:visible').boundingBox();
  const cdp = ['windows','chrome','msedge'].includes(engine) && await page.context().newCDPSession(page);
  if (cdp) await cdp.send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:2});
  async function send(type,points) {
    if (cdp) {
      await cdp.send('Input.dispatchTouchEvent',{type,touchPoints:points.map(({x,y},id) => ({x:outer.x+x,y:outer.y+y,id}))});
    } else {
      await frame.evaluate(({type,points}) => {
        const target = PDFViewerApplication.pdfViewer.container;
        const touches = points.map(({x,y},identifier) => ({clientX:x,clientY:y,screenX:x,screenY:y,identifier,target}));
        const evt = new Event(type.toLowerCase(),{bubbles:true,cancelable:true});
        Object.assign(evt,{touches,changedTouches:touches,targetTouches:touches});
        target.dispatchEvent(evt);
      },{type,points});
    }
    await frame.evaluate(() => new Promise(ok => requestAnimationFrame(ok)));
  }
  const pair = (p,r) => [{x:p.x-r,y:p.y},{x:p.x+r,y:p.y}];
  const start = await position(center);
  assert.equal(start.page,'2');
  const moved = {x:center.x+7,y:center.y+5};
  await send('touchStart',pair(center,40));
  await send('touchMove',pair(center,72));
  await send('touchMove',pair(moved,104));
  await send('touchEnd',[]);
  const enlarged = await position(moved);
  assert.ok(enlarged.scale>start.scale);
  assert.equal(enlarged.page,start.page);
  assert.ok(Math.abs(enlarged.x-start.x)<.003 && Math.abs(enlarged.y-start.y)<.003);
  await send('touchStart',pair(moved,104));
  await send('touchMove',pair(moved,74));
  await send('touchMove',pair(moved,44));
  await send('touchCancel',[]);
  assert.ok((await position(moved)).scale<enlarged.scale);
  if (cdp) {
    const state = () => frame.evaluate(() => ({top:PDFViewerApplication.pdfViewer.container.scrollTop,scale:PDFViewerApplication.pdfViewer.currentScale}));
    const before = await state();
    await send('touchStart',[center]);
    for (const dy of [15,40,75,105]) await send('touchMove',[{x:center.x,y:center.y-dy}]);
    await send('touchEnd',[]);
    await frame.waitForFunction(top => PDFViewerApplication.pdfViewer.container.scrollTop>top+20,before.top);
    assert.equal((await state()).scale,before.scale);
    await cdp.detach();
  }
  // Precision trackpads report a pinch as small pixel wheel deltas with Ctrl,
  // including while scroll events from the preceding movement are in flight.
  const resumed = await frame.evaluate(({x,y}) => {
    const viewer = PDFViewerApplication.pdfViewer;
    return new Promise(resolve => {
      viewer.container.addEventListener('scroll',() => {
        const before = viewer.currentScale;
        const evt = new WheelEvent('wheel',{clientX:x,clientY:y,deltaY:-3,ctrlKey:true,bubbles:true,cancelable:true});
        document.elementFromPoint(x,y).dispatchEvent(evt);
        resolve(evt.defaultPrevented && viewer.currentScale>before);
      },{once:true});
      viewer.container.scrollBy(0,12);
    });
  },moved);
  assert.ok(resumed,'Il pinch del trackpad funziona anche durante lo scorrimento');
}
async function verify(page,engine) {
  await page.waitForFunction(() => typeof document.querySelector('#files')?.onchange === 'function');
  await page.locator('#files').setInputFiles({name:'zoom.pdf',mimeType:'application/pdf',buffer:bytes});
  const frame = await (await page.locator('iframe:visible').elementHandle()).contentFrame();
  await frame.locator('.page[data-loaded=true] canvas').first().waitFor();
  await frame.locator('#scaleSelect').selectOption('1.5');
  await checkAnchor(page,frame,2,true);
  await frame.locator('#secondaryToolbarToggleButton').click();
  const layout = frame.getByLabel('Vista pagine');
  await layout.selectOption('double');
  if (await layout.isVisible()) await frame.locator('#secondaryToolbarToggleButton').click();
  await checkAnchor(page,frame,2);
  await checkPinch(page,frame,engine);
}
for (const engine of (process.env.PDF_TEST_ENGINES || 'msedge').split(',')) {
  test('Zoom sul cursore, scorrimento e pinch · '+engine,{timeout:45000},async t => {
    const type = {firefox,webkit}[engine] || chromium;
    const browser = await type.launch(type===chromium ? {channel:engine} : {});
    t.after(() => browser.close());
    const page = await browser.newPage();
    await page.goto(url);
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    await page.context().setOffline(true);
    await page.reload();
    await verify(page,engine);
  });
}
if (process.env.PDF_TEST_DESKTOP) test('Zoom sul cursore, scorrimento e pinch · Windows',{timeout:45000},async t => {
  const profile = await fs.mkdtemp(path.join(os.tmpdir(),'pdf-zoom-'));
  const app = await _electron.launch({executablePath:path.resolve('release/PDF Reader-win-'+process.arch+'/PDF Reader.exe'),args:['--user-data-dir='+profile]});
  t.after(async () => {await app.close();await fs.rm(profile,{recursive:true,force:true,maxRetries:3});});
  await verify(await app.firstWindow(),'windows');
});
