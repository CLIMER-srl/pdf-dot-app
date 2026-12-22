const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const os = require('node:os');
const { PDFDocument, PDFName, PDFDict, rgb } = require('pdf-lib');
process.env.PLAYWRIGHT_BROWSERS_PATH ||= path.resolve('.browsers');
const { chromium, firefox, webkit, _electron } = require('playwright-core');
const server = require('../serve.cjs');
let url, buffer;

before(async () => {
  const doc = await PDFDocument.create();
  for (const [i, color] of [rgb(0,0,1), rgb(0,1,0), rgb(0,0,0), rgb(1,1,0)].entries()) {
    const side = i === 3 ? 1000 : 300;
    doc.addPage([side, side]).drawRectangle({x:0, y:0, width:side, height:side, color});
  }
  // Printable red annotation over the middle of the first (blue) page.
  const ap = doc.context.stream('1 0 0 rg 0 0 100 100 re f', {
    Type:'XObject', Subtype:'Form', BBox:[0,0,100,100],
  });
  const square = doc.context.obj({Type:'Annot', Subtype:'Square', F:4,
    Rect:[100,100,200,200], AP:{N:doc.context.register(ap)}});
  doc.getPage(0).node.set(PDFName.of('Annots'), doc.context.obj([doc.context.register(square)]));
  buffer = Buffer.from(await doc.save());
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  url = 'http://127.0.0.1:' + server.address().port;
});
after(() => server.close());

const engines = (process.env.PDF_TEST_ENGINES || 'msedge').split(',');
if (process.env.PDF_TEST_DESKTOP) engines.push('windows');
for (const engine of engines) {
  test('Stampa, anteprima e PDF di sistema · ' + engine, {timeout:90000}, async t => {
    const type = {firefox, webkit}[engine] || chromium;
    const desktop = engine === 'windows';
    const profile = desktop && await fs.mkdtemp(path.join(os.tmpdir(), 'reader-print-'));
    const browser = desktop
      ? await _electron.launch({args:['.', '--user-data-dir=' + profile]})
      : await type.launch(type === chromium ? {channel:engine} : {});
    t.after(async () => {
      await browser.close();
      if (profile) await fs.rm(profile,{recursive:true,force:true,maxRetries:10,retryDelay:200});
    });
    const page = desktop ? await browser.firstWindow() : await browser.newPage({serviceWorkers:'block'});
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.setDefaultTimeout(10000);
    if (!desktop) await page.goto(url);
    await page.waitForFunction(() => !!document.getElementById('files').onchange);
    await page.setInputFiles('#files', {name:'Colori.pdf', mimeType:'application/pdf', buffer});
    const frame = page.frameLocator('#frames iframe');
    await frame.locator('.page[data-loaded=true] canvas').first().waitFor();
    // Keep the sheets in the DOM for inspection, without opening a physical printer.
    await page.evaluate(() => { window.print = () => { window.printCalled = true; }; });
    await frame.locator('#printButton').click();
    const dialog = page.locator('#printPreview');
    const control = name => dialog.locator('[name=' + name + ']');
    const submit = dialog.locator('button[type=submit]');
    const pixel = async (x = .5) => dialog.locator('canvas').evaluate((canvas, x) => {
      const ctx = canvas.getContext('2d');
      return [...ctx.getImageData(canvas.width * x, canvas.height / 2, 1, 1).data].slice(0,3);
    }, x);
    assert.deepEqual(await pixel(), [255,0,0]);
    assert.deepEqual(await pixel(.1), [0,0,255]);
    await control('annotations').uncheck();
    assert.deepEqual(await pixel(), [0,0,255]);
    await control('scale').selectOption('actual');
    assert.deepEqual(await pixel(.1), [255,255,255]);
    assert.match(await dialog.locator('[role=status]').innerText(), /100%/);
    await control('pages').fill('4');
    assert.deepEqual(await pixel(), [255,255,0]);
    assert.match(await dialog.locator('[role=status]').innerText(), /ritagliata|cropped/);
    await control('pages').fill('3-1');
    assert.ok(await submit.isDisabled());
    assert.equal(await control('pages').getAttribute('aria-invalid'), 'true');
    await control('pages').fill('1');
    await control('parity').selectOption('even');
    assert.ok(await submit.isDisabled());
    await control('pages').fill('3, 1-2');
    assert.deepEqual(await pixel(), [0,255,0]);
    await control('parity').selectOption('odd');
    assert.deepEqual(await pixel(), [0,0,0]);
    await control('next').click();
    assert.deepEqual(await pixel(), [0,0,255]);
    assert.ok(await control('next').isDisabled());
    await control('paper').selectOption('Letter');
    await control('orientation').selectOption('landscape');
    await submit.click();
    await page.waitForFunction(() => window.printCalled);
    const sheets = await page.locator('#printedSheets img').evaluateAll(images => images.map(img => {
      const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, 100, 100);
      return [img.naturalWidth, img.naturalHeight, ...ctx.getImageData(50,50,1,1).data.slice(0,3)];
    }));
    assert.deepEqual(sheets, [[1650,1275,0,0,0], [1650,1275,0,0,255]]);
    if (type === chromium) {
      const bytes = desktop
        ? await browser.evaluate(async ({BrowserWindow}) =>
          (await BrowserWindow.getAllWindows()[0].webContents.printToPDF({preferCSSPageSize:true})).toString('base64'))
        : await page.pdf({preferCSSPageSize:true});
      const pdf = await PDFDocument.load(bytes);
      assert.equal(pdf.getPageCount(), 2);
      for (const sheet of pdf.getPages()) {
        assert.ok(Math.abs(sheet.getWidth() - 792) < 1 && Math.abs(sheet.getHeight() - 612) < 1);
        const images = sheet.node.Resources().lookup(PDFName.of('XObject'), PDFDict);
        assert.ok(images.keys().length > 0);
      }
    }
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    await dialog.waitFor({state:'detached'});
    assert.equal(await page.locator('#printedSheets').count(), 0);
    await page.locator('#open').focus();
    await page.keyboard.press('Control+p');
    assert.deepEqual(await pixel(), [255,0,0]);
    await page.evaluate(() => {
      window.printCalled = false;
      const form = document.querySelector('#printPreview form');
      form.requestSubmit();
      form.elements.cancel.click();
    });
    await dialog.waitFor({state:'detached'});
    await frame.locator('#viewerContainer').press('Control+p');
    assert.deepEqual(await pixel(), [255,0,0]);
    await page.keyboard.press('Escape');
    await dialog.waitFor({state:'detached'});
    assert.equal(await page.evaluate(() => window.printCalled), false);
    assert.deepEqual(errors, []);
  });
}
