const {test,before,after} = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const {PDFDocument} = require('pdf-lib');
process.env.PLAYWRIGHT_BROWSERS_PATH ||= path.resolve('.browsers');
const {chromium,firefox,webkit} = require('playwright-core');
const server = require('../serve.cjs');
let url, bytes;

before(async () => {
  const doc = await PDFDocument.create();
  for (let n = 1; n <= 3; n++) doc.addPage([500,700]).drawText('Pagina ' + n,{x:40,y:600,size:40});
  bytes = Buffer.from(await doc.save());
  await new Promise((ok,fail) => {server.once('error',fail);server.listen(0,'127.0.0.1',ok);});
  url = 'http://127.0.0.1:' + server.address().port;
});
after(() => server.close());

async function open(page, name) {
  await page.locator('#files').setInputFiles({name,mimeType:'application/pdf',buffer:bytes});
  const frame = await (await page.locator(`iframe[title="${name}"]`).elementHandle()).contentFrame();
  await frame.locator('.page[data-loaded="true"] canvas').first().waitFor({timeout:20000});
  return frame;
}

for (const engine of (process.env.PDF_TEST_ENGINES || 'msedge').split(',')) {
  test('Avvio del visualizzatore e miniature: ' + engine, {timeout:120000}, async t => {
    const type = {firefox,webkit}[engine] || chromium;
    const browser = await type.launch({headless:true,...(type === chromium ? {channel:engine} : {})});
    t.after(() => browser.close());

    await t.test('viewer.css in ritardo non interrompe l\'avvio di PDF.js', async () => {
      const ctx = await browser.newContext({serviceWorkers:'block'});
      // Riproduce in modo deterministico la corsa vista su WebKit: il modulo del visualizzatore
      // parte prima che il foglio di stile sia applicato.
      await ctx.route('**/vendor/pdfjs/web/viewer.css', async route => {
        await new Promise(resolve => setTimeout(resolve, 1500));
        await route.continue();
      });
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', err => errors.push(err.message));
      await page.goto(url);
      for (const name of ['uno.pdf','due.pdf']) await open(page, name);
      assert.deepEqual(errors, []);
      await ctx.close();
    });

    await t.test('cambiare scheda durante il disegno non perde posizione né genera errori', async () => {
      const ctx = await browser.newContext({serviceWorkers:'block'});
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', err => errors.push(err.message));
      await page.goto(url);
      const first = await open(page, 'prima.pdf');
      const second = await open(page, 'seconda.pdf');
      const tab = name => page.getByRole('button', {name, exact:true});
      for (let round = 0; round < 4; round++) {
        // Nessuna attesa: la scheda viene nascosta mentre PDF.js sta ancora disegnando.
        await tab('prima.pdf').click();
        await first.evaluate(() => { PDFViewerApplication.pdfViewer.currentScaleValue = '2'; PDFViewerApplication.page = 3; });
        await tab('seconda.pdf').click();
        await second.evaluate(() => { PDFViewerApplication.pdfViewer.currentScaleValue = '1.25'; PDFViewerApplication.page = 2; });
      }
      await tab('prima.pdf').click();
      await page.waitForTimeout(300);
      assert.deepEqual(await first.evaluate(() => [PDFViewerApplication.page, PDFViewerApplication.pdfViewer.currentScaleValue]), [3,'2']);
      await tab('seconda.pdf').click();
      await page.waitForTimeout(300);
      assert.deepEqual(await second.evaluate(() => [PDFViewerApplication.page, PDFViewerApplication.pdfViewer.currentScaleValue]), [2,'1.25']);
      assert.equal(await page.locator('iframe[hidden]').evaluate(frame => getComputedStyle(frame).visibility), 'hidden');
      assert.deepEqual(errors, []);
      await ctx.close();
    });

    await t.test('le miniature della barra laterale si disegnano senza errori', async () => {
      const ctx = await browser.newContext();
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', err => errors.push(err.message));
      await page.goto(url);
      const frame = await open(page, 'miniature.pdf');
      await frame.evaluate(() => PDFViewerApplication.viewsManager.open());
      await frame.locator('#thumbnailsView img').nth(2).waitFor({timeout:15000});
      assert.equal(await frame.locator('#thumbnailsView img').count(), 3);
      await frame.evaluate(() => { PDFViewerApplication.page = 3; });
      assert.equal(await frame.evaluate(() => PDFViewerApplication.page), 3);
      assert.deepEqual(errors, []);
      await ctx.close();
    });
  });
}
