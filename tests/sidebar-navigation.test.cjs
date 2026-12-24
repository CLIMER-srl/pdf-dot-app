const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { PDFDocument, PDFName, PDFString } = require('pdf-lib');
process.env.PLAYWRIGHT_BROWSERS_PATH ||= path.resolve('.browsers');
const { chromium, firefox, webkit, _electron } = require('playwright-core');
const server = require('../serve.cjs');

async function createPdf(withOutline) {
  const pdf = await PDFDocument.create();
  for (let number = 1; number <= (withOutline ? 4 : 2); number++) {
    pdf.addPage([600, 900]).drawText('Pagina ' + number, { x: 65, y: 800, size: 28 });
  }
  if (withOutline) {
    const ctx = pdf.context;
    const root = ctx.nextRef();
    const chapter = ctx.nextRef();
    const section = ctx.nextRef();
    const namedDestination = PDFString.of('dettagli');
    const destination = number => [pdf.getPage(number - 1).ref, PDFName.of('Fit')];
    ctx.assign(root, ctx.obj({ Type: 'Outlines', First: chapter, Last: chapter, Count: 1 }));
    ctx.assign(chapter, ctx.obj({
      Title: PDFString.of('Capitolo primo'), Parent: root, Dest: destination(2),
      First: section, Last: section, Count: -1,
    }));
    ctx.assign(section, ctx.obj({
      Title: PDFString.of('Dettagli'), Parent: chapter, Dest: namedDestination,
    }));
    pdf.catalog.set(PDFName.of('Outlines'), root);
    pdf.catalog.set(PDFName.of('Names'), ctx.obj({ Dests: { Names: [namedDestination, destination(4)] } }));
  }
  return Buffer.from(await pdf.save());
}

let url, indexedPdf, plainPdf;
before(async () => {
  [indexedPdf, plainPdf] = await Promise.all([createPdf(true), createPdf(false)]);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  url = 'http://127.0.0.1:' + server.address().port;
});
after(() => server.close());

async function openPdf(page, name, buffer) {
  await page.locator('#files').setInputFiles({ name, mimeType: 'application/pdf', buffer });
  const iframe = await page.locator('iframe[title="' + name + '"]').elementHandle();
  const frame = await iframe.contentFrame();
  await frame.locator('.page[data-loaded="true"] canvas').first().waitFor();
  if (!(await frame.locator('#viewsManager').isVisible())) {
    await frame.locator('#viewsManagerToggleButton').click();
  }
  await frame.locator('#readerThumbnails').waitFor();
  return frame;
}

async function atPage(frame, number) {
  await frame.waitForFunction(number => document.querySelector('#pageNumber').value === String(number), number);
}

async function verify(page) {
  page.setDefaultTimeout(15000);
  await page.waitForFunction(() => typeof document.querySelector('#files')?.onchange === 'function');
  const indexed = await openPdf(page, 'manuale.pdf', indexedPdf);
  await indexed.locator('#readerThumbnails').click();
  assert.equal(await indexed.locator('#readerThumbnails').getAttribute('aria-pressed'), 'true');
  await indexed.waitForFunction(() => [...document.querySelectorAll('#thumbnailsView img')].some(img => img.naturalWidth > 0));
  assert.equal(await indexed.locator('#thumbnailsView .thumbnail').count(), 4);
  const thumbnail = (frame, number) => frame.locator('.thumbnailImageContainer[page-number="' + number + '"]');
  await thumbnail(indexed, 3).click();
  await atPage(indexed, 3);
  assert.equal(await thumbnail(indexed, 3).getAttribute('aria-current'), 'page');

  await indexed.locator('#readerOutline:enabled').press('Enter');
  const outline = indexed.locator('#outlinesView');
  await outline.getByRole('link', { name: 'Capitolo primo' }).click();
  assert.equal(await indexed.locator('#readerOutline').getAttribute('aria-pressed'), 'true');
  assert.equal(await indexed.locator('#readerThumbnails').getAttribute('aria-pressed'), 'false');
  await atPage(indexed, 2);
  const details = outline.locator('.treeItems a', { hasText: 'Dettagli' });
  assert.equal(await details.isVisible(), false);
  const toggle = outline.getByRole('button', { name: 'Sottocapitoli di Capitolo primo' });
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
  await toggle.press('Space');
  await details.waitFor();
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
  // Reproduce the WebKit race deterministically. Finish rendering a link's
  // destination after focus has already moved to the disclosure button.
  assert.ok(await toggle.evaluate(async button => {
    const app = window.PDFViewerApplication;
    const page = app.pdfViewer.getPageView(1);
    button.nextElementSibling.focus();
    await app.pdfLinkService.goToDestination([1,{name:'Fit'}]);
    button.focus();
    app.eventBus.dispatch('textlayerrendered',{source:page,pageNumber:2});
    return document.activeElement === button;
  }), 'Il rendering della pagina non deve togliere il focus al sottocapitolo');
  await toggle.click();
  await details.waitFor({ state: 'hidden' });
  await toggle.click();
  await details.click();
  await atPage(indexed, 4);

  const plain = await openPdf(page, 'senza-indice.pdf', plainPdf);
  await plain.locator('#readerOutlineStatus', { hasText: 'Questo PDF non contiene un indice.' }).waitFor();
  assert.equal(await plain.locator('#readerOutline').isDisabled(), true);
  await plain.locator('#readerThumbnails').click();
  assert.equal(await plain.locator('#thumbnailsView .thumbnail').count(), 2);
  await thumbnail(plain, 2).click();
  await atPage(plain, 2);
  await page.getByRole('tab', { name: 'manuale.pdf', exact: true }).click();
  assert.equal(await details.isVisible(), true);
  await atPage(indexed, 4);
  await indexed.locator('#readerThumbnails').click();
  assert.equal(await indexed.locator('#readerOutline').getAttribute('aria-pressed'), 'false');
  assert.equal(await thumbnail(indexed, 4).getAttribute('aria-current'), 'page');
}

for (const engine of (process.env.PDF_TEST_ENGINES || 'msedge').split(',')) {
  test('Miniature e indice offline · ' + engine, { timeout: 90000 }, async t => {
    const type = { firefox, webkit }[engine] || chromium;
    const browser = await type.launch(type === chromium ? { channel: engine } : {});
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

if (process.env.PDF_TEST_DESKTOP) {
  test('Miniature e indice · Windows portable', { timeout: 90000 }, async t => {
    const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'pdf-sidebar-'));
    const app = await _electron.launch({
      executablePath: path.resolve('release/PDF Reader-win-' + process.arch + '/PDF Reader.exe'),
      args: ['--user-data-dir=' + profile],
    });
    t.after(async () => {
      await app.close();
      await fs.rm(profile, { recursive: true, force: true, maxRetries: 3 });
    });
    await verify(await app.firstWindow());
  });
}
