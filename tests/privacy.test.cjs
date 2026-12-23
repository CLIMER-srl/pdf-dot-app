const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs/promises');
const { PDFDocument, PDFName, PDFString } = require('pdf-lib');
process.env.PLAYWRIGHT_BROWSERS_PATH ||= path.resolve('.browsers');
const { chromium, firefox, webkit, _electron } = require('playwright-core');
const server = require('../serve.cjs');

// privacy-password.pdf is a one-page ReportLab document encrypted with
// pypdf PdfWriter.encrypt('prova-offline-43', algorithm='AES-256').
const password = 'prova-offline-43';
const external = 'https://reader-test.invalid/example';
let origin;
before(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  origin = 'http://127.0.0.1:' + server.address().port;
});
after(() => server.close());

async function actionPdf(namedPrint) {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([450,450]);
  const field = pdf.getForm().createTextField('marker');
  field.setText('Originale');
  field.addToPage(page,{x:40, y:250, width:200, height:26});
  const {context} = pdf;
  const action = namedPrint ? {S:'Named', N:'Print'} : {S:'URI', URI:PDFString.of(external)};
  pdf.catalog.set(PDFName.of('OpenAction'), context.obj(action));
  if (!namedPrint) {
    pdf.addJavaScript('OpenMarker', 'this.getField("marker").value = "Changed"; app.alert("OpenMarker"); this.print();');
    page.node.set(PDFName.of('AA'), context.obj({
      O:{S:'JavaScript', JS:PDFString.of('this.getField("marker").value = "PageOpen";')},
    }));
  }
  return Buffer.from(await pdf.save());
}

const engines = (process.env.PDF_TEST_ENGINES || 'msedge').split(',');
if (process.env.PDF_TEST_DESKTOP) engines.push('windows');
for (const engine of engines) {
  test('Privacy, apertura offline e password · ' + engine, {timeout:120000}, async t => {
    const type = {firefox, webkit}[engine] || chromium;
    const desktop = engine === 'windows';
    const profile = desktop && await fs.mkdtemp(path.join(os.tmpdir(), 'reader-private-'));
    const browser = desktop
      ? await _electron.launch({args:['.', '--user-data-dir=' + profile]})
      : await type.launch(type === chromium ? {channel:engine} : {});
    t.after(async () => {
      await browser.close();
      if (profile) await fs.rm(profile,{recursive:true,force:true,maxRetries:10,retryDelay:200});
    });
    const ctx = desktop ? browser.context() : await browser.newContext();
    const unexpected = [];
    // Record attempts as well as successes, including blocked requests and WebSockets.
    ctx.on('request', req => {
      const url = new URL(req.url());
      const internal = desktop ? url.protocol === 'reader:' && url.host === 'local' : url.origin === origin;
      if (['blob:', 'data:', 'about:'].includes(url.protocol)) return;
      if (!internal || req.method() !== 'GET' || req.resourceType() === 'ping') {
        unexpected.push(req.method() + ' ' + req.url());
      }
    });
    const page = desktop ? await browser.firstWindow() : await ctx.newPage();
    page.setDefaultTimeout(15000);
    page.on('websocket', socket => unexpected.push(socket.url()));
    page.on('popup', popup => unexpected.push('popup ' + popup.url()));
    page.on('dialog', async dialog => { unexpected.push(dialog.message()); await dialog.dismiss(); });
    page.on('pageerror', error => unexpected.push(error.message));
    if (!desktop) {
      await page.goto(origin);
      await page.evaluate(() => navigator.serviceWorker.ready);
      await page.waitForFunction(() => !!navigator.serviceWorker.controller);
      await ctx.setOffline(true);
    }
    const reload = async () => {
      await page.reload();
      await page.waitForFunction(() => !!document.getElementById('files')?.onchange);
    };
    await reload();
    for (const namedPrint of [false, true]) {
      const name = namedPrint ? 'print.pdf' : 'script.pdf';
      await page.setInputFiles('#files', {name, mimeType:'application/pdf', buffer:await actionPdf(namedPrint)});
      const target = page.locator('iframe[title="' + name + '"]');
      const frame = target.contentFrame();
      const field = frame.locator('.textWidgetAnnotation input');
      await field.waitFor();
      const state = await target.evaluate(async element => {
        const app = element.contentWindow.PDFViewerApplication;
        const pdf = app.pdfDocument;
        await app.pdfViewer.pagesPromise;
        const docScripts = await pdf.getJSActions();
        const pageScripts = await (await pdf.getPage(1)).getJSActions();
        const action = await pdf.getOpenAction();
        return {
          docScripts: Array.from(docScripts?.values() || []).flat(),
          pageScripts: Array.from(pageScripts?.values() || []).flat(),
          action: action?.get('action'),
          enabled: app.pdfViewer.enableScripting,
          telemetry: String(app.externalServices.reportTelemetry),
        };
      });
      if (namedPrint) assert.equal(state.action, 'Print');
      else {
        // Verify the fixture's scripts actually reached the parser.
        assert.match(state.docScripts.join(' '), /OpenMarker/);
        assert.match(state.pageScripts.join(' '), /PageOpen/);
      }
      assert.equal(state.enabled, false);
      assert.match(state.telemetry, /^reportTelemetry\([^)]*\)\s*\{\s*\}$/);
      assert.equal(await field.inputValue(), 'Originale');
      assert.equal(await page.locator('#printPreview, #printServiceDialog[open]').count(), 0);
      assert.equal(await frame.locator('#printServiceDialog[open]').count(), 0);
      assert.deepEqual(unexpected, []);
    }

    // Contenuto invece del percorso: WebKit di Playwright per Windows a volte non legge un file dato come percorso (NotFoundError).
    await page.setInputFiles('#files', {name:'privacy-password.pdf', mimeType:'application/pdf', buffer:await fs.readFile(path.join(__dirname, 'privacy-password.pdf'))});
    const locked = page.frameLocator('iframe[title="privacy-password.pdf"]');
    const prompt = locked.locator('#passwordDialog[open] input[type=password]');
    await prompt.fill('errata');
    await prompt.press('Enter');
    await locked.locator('#passwordText[data-l10n-id="pdfjs-password-invalid"]').waitFor();
    assert.equal(await prompt.inputValue(), '');
    assert.equal(await locked.locator('.page[data-loaded=true]').count(), 0);
    await prompt.fill(password);
    await locked.locator('#passwordSubmit').click();
    await locked.getByText('Documento protetto offline', {exact:true}).waitFor();
    // The local session must retain only the original encrypted bytes, no password.
    const persisted = await page.evaluate(async () => {
      const {documents} = await import('./session.js');
      const record = (await documents('readonly', store => store.getAll())).find(d => d.name === 'privacy-password.pdf');
      return {
        bytes: Array.from(new Uint8Array(record.bytes)),
        storage: JSON.stringify([record, localStorage, sessionStorage]),
      };
    });
    assert.deepEqual(Buffer.from(persisted.bytes), await fs.readFile(path.join(__dirname,'privacy-password.pdf')));
    assert.ok(!persisted.storage.includes(password));
    await reload();
    await prompt.waitFor();
    assert.equal(await prompt.inputValue(), '');
    await prompt.fill(password);
    await prompt.press('Enter');
    await locked.getByText('Documento protetto offline', {exact:true}).waitFor();
    assert.deepEqual(unexpected, []);
  });
}
