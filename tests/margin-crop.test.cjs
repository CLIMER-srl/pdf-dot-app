const {test} = require('node:test');
const assert = require('node:assert/strict');
const {PDFDocument,rgb,degrees} = require('pdf-lib');
const {pathToFileURL} = require('node:url');
const path = require('node:path');
const suite = require('./isolated-reader.cjs');

test('Margini bianchi · pagine vuote, colore chiaro e note ai bordi', async () => {
  const {whiteMargins} = await import(pathToFileURL(path.resolve('web/margin-crop.js')).href);
  const pixels = new Uint8ClampedArray(100*100*4).fill(255);
  assert.equal(whiteMargins(pixels,100,100),null);
  pixels[4*(50*100+10)] = 235;
  assert.deepEqual(whiteMargins(pixels,100,100).map(v => Math.round(v*100)),[7,38,69,38]);
  assert.deepEqual(whiteMargins(pixels,100,100,[[95,5,100,0]]),[.07,0,0,.46]);
  pixels.fill(255);
  pixels[4*(10*100+61)] = 0;
  pixels[4*(90*100+96)] = 0;
  assert.deepEqual(whiteMargins(pixels,100,100),[.58,.07,0,.06]);
  pixels.fill(120);
  assert.equal(whiteMargins(pixels,100,100),null);
});

async function fixture() {
  const pdf = await PDFDocument.create();
  const first = pdf.addPage([600,800]);
  first.drawRectangle({x:120,y:160,width:300,height:480,color:rgb(.1,.3,.5)});
  first.drawText('Margini',{x:145,y:400,size:22});
  const second = pdf.addPage([400,600]);
  second.setRotation(degrees(90));
  second.drawRectangle({x:40,y:90,width:320,height:420,color:rgb(.2,.6,.4)});
  pdf.addPage([600,800]);
  pdf.addPage([600,800]).drawRectangle({x:0,y:0,width:600,height:800,color:rgb(.9,.95,1)});
  return Buffer.from(await pdf.save());
}

suite('Ritaglio margini bianchi',async page => {
  const bytes = await fixture();
  const errors = [];
  page.on('pageerror',e => errors.push(e.message));
  const open = async name => {
    await page.locator('#files').setInputFiles({name,buffer:bytes,mimeType:'application/pdf'});
    const frame = await (await page.locator('iframe[title="'+name+'"]').elementHandle()).contentFrame();
    await frame.locator('.page[data-loaded=true] canvas').first().waitFor();
    await frame.waitForFunction(() => !!document.getElementById('readerTrimMargins'));
    return frame;
  };
  const frame = await open('margini.pdf');
  const tools = frame.locator('#secondaryToolbarToggleButton');
  const trim = frame.getByRole('checkbox',{name:'Ritaglia margini bianchi'});
  const mode = frame.getByLabel('Vista pagine');
  const zoom = frame.locator('#scaleSelect');
  async function menu(action) {
    if (!await trim.isVisible()) await tools.click();
    await action();
    if (await trim.isVisible()) await tools.click();
  }
  await menu(() => mode.selectOption('single'));
  await zoom.selectOption('page-width');
  await menu(() => trim.check());
  const cropped = frame.locator('.readerCropBox').first();
  await cropped.waitFor();
  const geometry = () => frame.evaluate(() => {
    const v = PDFViewerApplication.pdfViewer;
    const p = v.getPageView(0).div;
    const rect = p.getBoundingClientRect(), b = p.parentElement.getBoundingClientRect();
    return {width:b.width/rect.width,height:b.height/rect.height,
      x:(b.left-rect.left)/rect.width,y:(b.top-rect.top)/rect.height,
      available:v.container.clientWidth-b.width,scale:v.currentScaleValue};
  });
  const size = await geometry();
  const check = (val,min,max) => assert.ok(val>=min && val<=max,JSON.stringify(size));
  check(size.width,.52,.56);
  check(size.height,.61,.65);
  check(size.x,.17,.20);
  check(size.y,.17,.20);
  check(size.available,0,50);
  assert.equal(size.scale,'page-width');
  // The text layer stays registered with the colored block. Toggling the
  // crop mid-page should leave the same PDF point at the top after reflow.
  await frame.waitForFunction(() => document.querySelector('.readerCropBox .textLayer span')?.textContent==='Margini');
  await zoom.selectOption('2');
  const topPoint = () => frame.evaluate(() => {
    const viewer = PDFViewerApplication.pdfViewer;
    const p = viewer.getPageView(0), el = p.div;
    return p.getPagePoint(0,viewer.container.scrollTop-el.offsetTop-el.clientTop)[1];
  });
  await frame.locator('#viewerContainer').evaluate(el => {el.scrollTop=230;});
  const before = await topPoint();
  await menu(() => trim.uncheck());
  assert.ok(Math.abs(before-await topPoint())<2);
  await menu(() => trim.check());
  await cropped.waitFor();
  assert.ok(Math.abs(before-await topPoint())<2);
  await zoom.selectOption('page-width');
  await frame.locator('#readerRotateCw').click();
  await frame.waitForFunction(() => PDFViewerApplication.pdfViewer.pagesRotation === 90);
  const rotated = await geometry();
  assert.ok(Math.abs(rotated.width-size.height)<.01,JSON.stringify(rotated));
  assert.ok(Math.abs(rotated.y-size.x)<.01);
  await frame.locator('#readerRotateCcw').click();
  await menu(() => mode.selectOption('double'));
  await frame.waitForFunction(() => document.querySelectorAll('.spread .readerCropBox').length===2);
  await zoom.selectOption('page-fit');
  await frame.waitForFunction(() => {
    const v = PDFViewerApplication.pdfViewer, outer = v.container.getBoundingClientRect();
    return [...document.querySelectorAll('.readerCropBox')].every(box => {
      const b = box.getBoundingClientRect();
      return b.left >= outer.left-1 && b.right <= outer.right+1 && b.height <= outer.height+1;
    });
  });
  await menu(() => mode.selectOption('continuous'));
  for (const n of [3,4]) {
    await frame.evaluate(n => {PDFViewerApplication.page = n;},n);
    await frame.waitForFunction(n => PDFViewerApplication.page===n &&
      document.getElementById('readerTrimStatus').textContent.startsWith('Nessun'),n);
    assert.equal(await frame.locator('.readerCropBox .page[data-page-number="'+n+'"]').count(),0);
  }
  await frame.evaluate(() => { PDFViewerApplication.page=1; });
  await frame.locator('.readerCropBox .page[data-page-number="1"] canvas').first().waitFor();
  const other = await open('altra.pdf');
  assert.equal(await other.locator('#readerTrimMargins').isChecked(),false);
  await page.getByRole('tab',{name:'margini.pdf',exact:true}).click();
  await menu(() => trim.uncheck());
  assert.equal(await frame.locator('.readerCropBox').count(),0);
  assert.equal(await frame.evaluate(() => PDFViewerApplication.page),1);
  const result = await frame.evaluate(async () => Array.from(await PDFViewerApplication.pdfDocument.getData()));
  assert.deepEqual(Buffer.from(result),bytes);
  assert.deepEqual(errors,[]);
});
