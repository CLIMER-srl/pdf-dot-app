const {test,before,after} = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const {spawn} = require('node:child_process');
const {PDFDocument} = require('pdf-lib');
process.env.PLAYWRIGHT_BROWSERS_PATH ||= path.resolve('.browsers');
const {chromium,firefox,webkit} = require('playwright-core');
const port = process.env.PDF_FULLSCREEN_TEST_PORT || '9419';
const url = 'http://127.0.0.1:' + port;
let server, bytes;

before(async () => {
  const doc = await PDFDocument.create();
  for (let n = 1; n <= 4; n++) doc.addPage([500,700]).drawText('Pagina ' + n,{x:40,y:600,size:40});
  bytes = Buffer.from(await doc.save());
  server = spawn(process.execPath,['serve.cjs'],{env:{...process.env,PORT:port},windowsHide:true});
  await new Promise((resolve,reject) => {server.stdout.once('data',resolve);server.once('exit',reject);server.once('error',reject);});
});
after(() => server?.kill());

async function until(check, message, timeout = 10000) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    if ((last = await check())) return last;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.fail(message + ' (ultimo valore: ' + JSON.stringify(last) + ')');
}
async function openPdf(page, name) {
  await page.locator('#files').setInputFiles({name,mimeType:'application/pdf',buffer:bytes});
  const frame = await (await page.locator(`iframe[title="${name}"]`).elementHandle()).contentFrame();
  await frame.locator('.page[data-loaded="true"] canvas').first().waitFor({timeout:30000});
  await frame.waitForFunction(() => PDFViewerApplication.pagesCount === 4);
  return frame;
}
const view = frame => frame.evaluate(() => ({
  page: PDFViewerApplication.page,
  scale: PDFViewerApplication.pdfViewer.currentScaleValue,
  sidebar: PDFViewerApplication.viewsManager.isOpen,
}));
const setView = (frame, page, scale) => frame.evaluate(([page, scale]) => {
  PDFViewerApplication.pdfViewer.currentScaleValue = scale;
  PDFViewerApplication.page = page;
}, [page, scale]);

// Attende l'evento del modulo che segnala la fine dell'ingresso o dell'uscita.
const settled = (page, active) => page.evaluate(active => new Promise(resolve => {
  document.addEventListener('readingmode', function done(event) {
    if (event.detail.active === active) { document.removeEventListener('readingmode', done); resolve(); }
  });
}), active);
const noFullscreen = () => {
  for (const proto of [Element.prototype, Document.prototype]) {
    for (const name of ['requestFullscreen','webkitRequestFullscreen']) delete proto[name];
  }
  Object.defineProperty(Document.prototype,'fullscreenEnabled',{get:() => false});
};

for (const engine of (process.env.PDF_TEST_ENGINES || 'msedge').split(',')) {
  for (const mode of ['sistema','finestra']) test(`Schermo intero (${mode}): ${engine}`, {timeout:120000}, async t => {
    const type = {firefox,webkit}[engine] || chromium;
    const browser = await type.launch({headless:true,...(type === chromium ? {channel:engine} : {})});
    t.after(() => browser.close());
    const ctx = await browser.newContext({viewport:{width:1100,height:800}});
    if (mode === 'finestra') await ctx.addInitScript(noFullscreen);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', err => errors.push(err.message));
    await page.goto(url);
    assert.equal(await page.locator('#readMode').isVisible(), false, 'senza documenti il comando è nascosto');

    const other = await openPdf(page, 'altro.pdf');
    await setView(other, 3, '0.75');
    await until(async () => (await view(other)).page === 3, 'altro.pdf alla pagina 3');
    const reading = await openPdf(page, 'lettura.pdf');
    await setView(reading, 2, '1.5');
    if (mode === 'finestra') await reading.evaluate(() => PDFViewerApplication.viewsManager.open());
    await until(async () => (await view(reading)).page === 2, 'lettura.pdf alla pagina 2');
    const before = await view(reading);

    const entered = settled(page, true);
    await page.locator('#readMode').click();
    await page.locator('#readingBar').waitFor();
    await entered;
    assert.equal(await page.evaluate(() => document.documentElement.className), mode === 'sistema' ? 'reading' : 'reading reading-window');
    assert.equal(await page.evaluate(() => !!document.fullscreenElement), mode === 'sistema');
    assert.equal(await page.locator('header').isVisible(), false);
    assert.equal(await page.locator('#tabs').isVisible(), false);
    assert.equal(await reading.locator('#toolbarContainer').isVisible(), false);
    assert.equal(await reading.locator('#viewsManager').isVisible(), false);
    await until(async () => (await view(reading)).page === 2 && (await view(reading)).scale === '1.5', 'pagina e zoom invariati in lettura');
    assert.equal(await page.locator('#readingBar output').textContent(), '2 / 4');

    // Navigazione da tastiera (PDF.js) e dalla barra di lettura
    assert.equal(await reading.evaluate(() => document.activeElement.id), 'viewerContainer');
    await page.keyboard.press('n');
    await until(async () => (await view(reading)).page === 3, 'tasto n → pagina 3');
    await page.getByRole('button', {name:'Pagina successiva'}).click();
    await until(async () => (await view(reading)).page === 4, 'barra › → pagina 4');
    await page.getByRole('button', {name:'Pagina precedente'}).click();
    await until(async () => (await view(reading)).page === 3, 'barra ‹ → pagina 3');
    assert.equal(await page.locator('#readingBar output').textContent(), '3 / 4');
    // Torna il focus al documento, come durante la lettura, poi esce con Esc
    await reading.locator('#viewerContainer').focus();
    const left = settled(page, false);
    await page.keyboard.press('Escape');
    await left;

    await until(() => page.evaluate(() => !document.documentElement.classList.contains('reading')), 'uscita con Esc');
    assert.equal(await page.evaluate(() => !!document.fullscreenElement), false);
    assert.equal(await page.locator('header').isVisible(), true);
    assert.equal(await page.locator('#readingBar').isVisible(), false);
    assert.equal(await reading.locator('#toolbarContainer').isVisible(), true);
    await until(async () => {
      const now = await view(reading);
      return now.page === 3 && now.scale === before.scale && now.sidebar === before.sidebar;
    }, 'pagina letta, zoom e barra laterale al ritorno');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'readMode');
    assert.equal(await page.locator('#readMode').isVisible(), true);

    // La scheda non attiva conserva il proprio stato
    assert.equal(await other.evaluate(() => !!document.getElementById('readingStyle')), false);
    assert.deepEqual(await view(other), {page:3, scale:'0.75', sidebar:false});
    await page.getByRole('button', {name:'altro.pdf', exact:true}).click();
    assert.deepEqual(await view(other), {page:3, scale:'0.75', sidebar:false});
    await page.getByRole('button', {name:'lettura.pdf', exact:true}).click();
    assert.equal((await view(reading)).page, 3);

    // Il comando di uscita della barra funziona anche senza Esc
    await page.locator('#readMode').click();
    await page.getByRole('button', {name:/Esci dalla lettura/}).click();
    await until(() => page.evaluate(() => !document.documentElement.classList.contains('reading')), 'uscita dal pulsante');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'readMode');
    assert.deepEqual(errors, []);
  });
}
