const {test,before,after} = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const {spawn} = require('node:child_process');
const {PDFDocument} = require('pdf-lib');
process.env.PLAYWRIGHT_BROWSERS_PATH ||= path.resolve('.browsers');
const {chromium,firefox,webkit,_electron} = require('playwright-core');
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

if (process.env.PDF_TEST_DESKTOP) test('Schermo intero · finestra nativa Windows', {timeout:65000}, async t => {
  const fs = require('node:fs/promises');
  const profile = await fs.mkdtemp(path.join(require('node:os').tmpdir(), 'reader-fullscreen-'));
  let desktop;
  t.after(async () => {
    await desktop?.close();
    await fs.rm(profile, {recursive:true,force:true,maxRetries:5});
  });
  desktop = await _electron.launch({
    executablePath:path.resolve('release/PDF Reader-win-' + process.arch + '/PDF Reader.exe'),
    args:['--user-data-dir=' + profile],
    env:{...process.env,PDF_TEST_BACKGROUND:'1'},
  });
  const page = await desktop.firstWindow();
  page.setDefaultTimeout(10000);
  await page.waitForFunction(() => typeof document.querySelector('#files')?.onchange === 'function');
  const native = () => desktop.evaluate(({BrowserWindow,screen}) => {
    const win = BrowserWindow.getAllWindows()[0];
    const bounds = win.getBounds();
    return {fullscreen:win.isFullScreen(),bounds,monitor:screen.getDisplayMatching(bounds).bounds};
  });
  await desktop.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0].setSize(1000,700));
  const initial = await native();
  assert.equal(initial.fullscreen,false);
  assert.notDeepEqual(initial.bounds,initial.monitor);
  const frame = await openPdf(page, 'lettura.pdf');
  await setView(frame, 2, '1.5');
  for (const action of ['button','Escape']) {
    await page.locator('#readMode').click();
    await page.locator('#readingBar').waitFor();
    const full = await native();
    t.diagnostic(JSON.stringify(full));
    assert.equal(full.fullscreen,true,'la finestra Windows deve occupare lo schermo');
    assert.deepEqual(full.bounds,initial.monitor);
    assert.equal(await page.evaluate(() => document.fullscreenElement === document.documentElement),true);
    if (action === 'button') await page.getByRole('button',{name:/Esci dalla lettura/}).click();
    else {
      await frame.locator('#viewerContainer').focus();
      await page.keyboard.press('Escape');
    }
    await page.locator('#readMode').waitFor();
    await until(async () => !(await native()).fullscreen, 'uscita dalla modalità nativa');
    assert.deepEqual((await native()).bounds,initial.bounds);
    await page.waitForFunction(() => !document.fullscreenElement);
  }
});

for (const engine of (process.env.PDF_TEST_ENGINES || 'msedge').split(',')) {
  for (const mode of ['sistema','finestra']) test(`Schermo intero (${mode}): ${engine}`, {timeout:120000}, async t => {
    const type = {firefox,webkit}[engine] || chromium;
    const browser = await type.launch({headless:true,...(type === chromium ? {channel:engine} : {})});
    t.after(() => browser.close());
    const ctx = await browser.newContext({serviceWorkers:'block',viewport:{width:1100,height:800}});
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
    await page.getByRole('tab', {name:'altro.pdf', exact:true}).click();
    assert.deepEqual(await view(other), {page:3, scale:'0.75', sidebar:false});
    await page.getByRole('tab', {name:'lettura.pdf', exact:true}).click();
    assert.equal((await view(reading)).page, 3);

    // Il comando di uscita della barra funziona anche senza Esc
    await page.locator('#readMode').click();
    await page.getByRole('button', {name:/Esci dalla lettura/}).click();
    await until(() => page.evaluate(() => !document.documentElement.classList.contains('reading')), 'uscita dal pulsante');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'readMode');
    assert.deepEqual(errors, []);
  });

  // La richiesta può restare senza risposta (Electron senza permesso) o riceverla tardi:
  // la lettura nella finestra parte lo stesso e una risposta tardiva non lascia stati a metà.
  test(`Schermo intero (senza risposta): ${engine}`, {timeout:60000}, async t => {
    const type = {firefox,webkit}[engine] || chromium;
    const browser = await type.launch({headless:true,...(type === chromium ? {channel:engine} : {})});
    t.after(() => browser.close());
    const ctx = await browser.newContext({serviceWorkers:'block',viewport:{width:1100,height:800}});
    await ctx.addInitScript(() => {
      let element = null;
      const change = value => { element = value; document.dispatchEvent(new Event('fullscreenchange')); };
      Object.defineProperty(Document.prototype,'fullscreenEnabled',{get:() => true});
      Object.defineProperty(Document.prototype,'fullscreenElement',{get:() => element});
      Element.prototype.requestFullscreen = () => new Promise(() => {});
      Document.prototype.exitFullscreen = async () => change(null);
      window.grant = (target = document.documentElement) => change(target);
    });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', err => errors.push(err.message));
    await page.goto(url);
    const frame = await openPdf(page, 'lettura.pdf');
    const state = () => page.evaluate(() => ({mode:document.documentElement.className, system:!!document.fullscreenElement, bar:!document.getElementById('readingBar').hidden}));

    const entered = settled(page, true);
    await page.locator('#readMode').click();
    await page.locator('#readingBar').waitFor({timeout:3000});
    await entered;
    assert.deepEqual(await state(), {mode:'reading reading-window', system:false, bar:true});
    assert.equal(await page.locator('#readingBar output').textContent(), '1 / 4');
    // Permesso arrivato dopo il ripiego: diventa schermo intero di sistema, e chiuderlo chiude la lettura.
    await page.evaluate(() => window.grant());
    assert.deepEqual(await state(), {mode:'reading', system:true, bar:true});
    const left = settled(page, false);
    await page.evaluate(() => document.exitFullscreen());
    await left;
    assert.deepEqual(await state(), {mode:'', system:false, bar:false});

    // Permesso arrivato dopo l'uscita: lo schermo intero non resta attivo senza comandi.
    await page.locator('#readMode').click();
    await page.waitForFunction(() => document.documentElement.classList.contains('reading'));
    const again = settled(page, false);
    await page.keyboard.press('Escape');
    await again;
    await page.evaluate(() => window.grant());
    assert.deepEqual(await state(), {mode:'', system:false, bar:false});
    assert.equal(await page.locator('#readMode').isVisible(), true);
    // Lo schermo intero di un altro elemento (presentazione di PDF.js) non viene toccato.
    await page.evaluate(() => window.grant(document.querySelector('#frames iframe')));
    assert.deepEqual(await state(), {mode:'', system:true, bar:false});
    assert.equal((await view(frame)).page, 1);
    assert.deepEqual(errors, []);
  });
}

// Se l'app non concede lo schermo intero la richiesta resta senza risposta: servono comunque
// barra, contatore e uscita.
if (process.env.PDF_TEST_DESKTOP) test('Schermo intero · Windows senza permesso', {timeout:120000}, async t => {
  const fs = require('node:fs/promises');
  const profile = await fs.mkdtemp(path.join(require('node:os').tmpdir(),'pdf-fullscreen-windows-'));
  const app = await _electron.launch({executablePath:path.resolve('release/PDF Reader-win-'+process.arch+'/PDF Reader.exe'),args:['--user-data-dir='+profile]});
  t.after(async () => {
    const closed = app.waitForEvent('close');
    await app.evaluate(({app}) => { setImmediate(() => app.exit(0)); });
    await closed;
    await fs.rm(profile,{recursive:true,force:true,maxRetries:10,retryDelay:200});
  });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  await page.waitForFunction(() => typeof document.querySelector('#files')?.onchange === 'function');
  const frame = await openPdf(page, 'lettura.pdf');
  await app.evaluate(({session}) => {
    session.defaultSession.setPermissionRequestHandler((_contents,_permission,callback) => callback(false));
  });
  await setView(frame, 2, '1.5');
  await frame.evaluate(() => PDFViewerApplication.viewsManager.open());
  await until(async () => (await view(frame)).page === 2, 'pagina 2');
  const before = await view(frame);
  const entered = settled(page, true);
  await page.locator('#readMode').click();
  await page.locator('#readingBar').waitFor({timeout:5000});
  await entered;
  assert.equal(await page.evaluate(() => !!document.fullscreenElement), false);
  if (process.env.PDF_TEST_BACKGROUND === '1') assert.equal(await app.evaluate(({BrowserWindow}) =>
    BrowserWindow.getAllWindows().some(win => win.isVisible())), false, 'la finestra di prova resta nascosta');
  assert.equal(await page.evaluate(() => document.documentElement.className), 'reading reading-window');
  assert.equal(await page.locator('header').isVisible(), false);
  assert.equal(await frame.locator('#toolbarContainer').isVisible(), false);
  assert.equal(await page.locator('#readingBar output').textContent(), '2 / 4');
  await page.getByRole('button', {name:'Pagina successiva'}).click();
  await until(async () => await page.locator('#readingBar output').textContent() === '3 / 4', 'contatore 3 / 4');
  const left = settled(page, false);
  await page.getByRole('button', {name:/Esci dalla lettura/}).click();
  await left;
  assert.equal(await page.evaluate(() => !!document.fullscreenElement), false);
  assert.equal(await page.evaluate(() => document.documentElement.className), '');
  assert.equal(await page.locator('header').isVisible(), true);
  assert.equal(await page.locator('#readingBar').isVisible(), false);
  assert.equal(await frame.locator('#toolbarContainer').isVisible(), true);
  await until(async () => {
    const now = await view(frame);
    return now.page === 3 && now.scale === before.scale && now.sidebar === before.sidebar;
  }, 'pagina letta, zoom e barra laterale al ritorno');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'readMode');
  assert.deepEqual(errors, []);
});
