const suite = require('./isolated-reader.cjs');
const assert = require('node:assert/strict');
const { PDFDocument } = require('pdf-lib');

async function file(name) {
  const pdf = await PDFDocument.create();
  for (let i=1;i<=4;i++) pdf.addPage([600,800]).drawText(name+' pagina '+i,{x:40,y:700});
  pdf.getForm().createTextField('Nome').addToPage(pdf.getPage(2),{x:60,y:585,width:210,height:25});
  return {name,mimeType:'application/pdf',buffer:Buffer.from(await pdf.save())};
}

const tab = (page,name) => page.getByRole('tab',{name,exact:true});
const frame = page => page.locator('iframe[data-current]').contentFrame();
const form = page => frame(page).locator('input[name=Nome]');
const ready = page => frame(page).locator('.page[data-loaded=true] canvas').first().waitFor();
async function newWindow(page,app,action) {
  await page.locator('#toolsButton').click();
  const opened = app ? app.waitForEvent('window',{timeout:15000}) : page.context().waitForEvent('page',{timeout:15000});
  await page.locator('#'+action).click();
  const target = await opened;
  target.setDefaultTimeout(15000);
  await target.locator('#newWindow:not([hidden])').waitFor({state:'attached'});
  if (app) assert.equal(await app.evaluate(({BrowserWindow}) =>
    BrowserWindow.getAllWindows().some(win => win.isVisible() || win.isFocused())),false);
  return target;
}

// Playwright can't dragTo across top-level windows. Relay only the browser's
// serialized drag payload, using the reader's actual handlers at both ends.
async function dragPayload(source) {
  const page = source.page();
  if (new URL(page.url()).protocol !== 'reader:') {
    await page.evaluate(() => {
      window.dragPayload = null;
      window.addEventListener('dragstart',event => {
        const dt = event.dataTransfer;
        window.dragPayload = dt.types.map(type=>[type,dt.getData(type)]);
      },{once:true});
    });
    await source.dragTo(page.locator('#toolsButton'));
    return page.evaluate(()=>window.dragPayload);
  }
  // The isolated Electron window is deliberately offscreen.
  return source.evaluate(el => {
    const dataTransfer = new DataTransfer();
    el.dispatchEvent(new DragEvent('dragstart',{dataTransfer,bubbles:true,cancelable:true}));
    return dataTransfer.types.map(type=>[type,dataTransfer.getData(type)]);
  });
}
async function drag(source,target) {
  const payload = await dragPayload(source);
  assert.equal(payload.length,1);
  assert.match(payload[0][1],/^[a-f0-9-]{36}$/);
  assert.ok(await target.evaluate((el,payload) => {
    const dataTransfer = new DataTransfer();
    for (const [type,value] of payload) dataTransfer.setData(type,value);
    return ['dragover','drop'].every(type =>
      !el.dispatchEvent(new DragEvent(type,{dataTransfer,bubbles:true,cancelable:true})));
  },payload));
}

suite('Schede tra finestre offline · modulo, posizione, ricarica e ritorno',async (page,{app}) => {
  await page.locator('#files').setInputFiles([await file('Archivio.pdf'),await file('Ordine.pdf')]);
  await ready(page);
  const other = await newWindow(page,app,'newWindow');
  await other.locator('#choose').waitFor();
  assert.equal(await other.getByRole('tab').count(),0);
  await frame(page).locator('#viewerContainer').evaluate(el => {
    const viewer = el.ownerDocument.defaultView.PDFViewerApplication.pdfViewer;
    viewer.currentScaleValue = '1.25';
    viewer.currentPageNumber = 3;
  });
  await form(page).fill('Giulia');
  await drag(tab(page,'Ordine.pdf'),other.locator('#welcome'));
  await tab(page,'Ordine.pdf').waitFor({state:'detached'});
  await ready(page);
  await ready(other);
  assert.equal(await form(other).inputValue(),'Giulia');
  assert.equal(await frame(other).locator('#pageNumber').inputValue(),'3');
  assert.equal(await frame(other).locator('#viewerContainer').evaluate(el =>
    el.ownerDocument.defaultView.PDFViewerApplication.pdfViewer.currentScale),1.25);
  await page.reload();
  await ready(page);
  assert.deepEqual(await page.getByRole('tab').allTextContents(),['Archivio.pdf']);
  await form(other).fill('Marta');
  await drag(tab(other,'Ordine.pdf'),frame(page).locator('#viewerContainer'));
  await other.locator('#choose').waitFor();
  await tab(page,'Ordine.pdf').waitFor();
  assert.equal(await form(page).inputValue(),'Marta');
  await other.reload();
  await other.locator('#newWindow:not([hidden])').waitFor({state:'attached'});
  assert.equal(await other.getByRole('tab').count(),0);
  await tab(page,'Archivio.pdf').click();
  const third = await newWindow(page,app,'moveWindow');
  await tab(page,'Archivio.pdf').waitFor({state:'detached'});
  await ready(third);
  assert.deepEqual(await third.getByRole('tab').allTextContents(),['Archivio.pdf']);
  assert.equal(await form(page).inputValue(),'Marta');
});

suite('Trasferimento interrotto · origine intatta, secondo tentativo e scheda differita',async (page,{app}) => {
  await page.locator('#files').setInputFiles([await file('Differito.pdf'),await file('Bozza.pdf')]);
  await ready(page);
  const other = await newWindow(page,app,'newWindow');
  await other.locator('#choose').waitFor();
  await other.evaluate(() => {
    const get = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function(...args) {
      if (this.name !== 'documents') return get.apply(this,args);
      IDBObjectStore.prototype.get = get;
      throw new DOMException('Read interrupted','AbortError');
    };
  });
  const source = tab(page,'Bozza.pdf');
  await drag(source,other.locator('#welcome'));
  await page.locator('#message').filter({hasText:'Spostamento non riuscito'}).waitFor();
  assert.equal(await source.getAttribute('aria-busy'),null);
  assert.ok(await frame(page).locator('#pageNumber').isEnabled());
  assert.equal(await other.getByRole('tab').count(),0);
  await drag(source,other.locator('#welcome'));
  await source.waitFor({state:'detached'});
  await ready(other);
  await ready(page);
  await page.locator('#files').setInputFiles(await file('Terzo.pdf'));
  await ready(page);
  await page.reload();
  await ready(page);
  assert.equal(await page.locator('iframe').count(),1);
  await drag(tab(page,'Differito.pdf'),other.locator('#tabs'));
  await tab(page,'Differito.pdf').waitFor({state:'detached'});
  await other.locator('iframe[title="Differito.pdf"][data-current]').waitFor();
  assert.equal(await page.locator('iframe').count(),1);
  assert.equal(await other.getByRole('tab').count(),2);
});
