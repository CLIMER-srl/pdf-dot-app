const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const os = require('node:os');
const { PDFDocument, pushGraphicsState, popGraphicsState, concatTransformationMatrix, drawObject } = require('pdf-lib');
process.env.PLAYWRIGHT_BROWSERS_PATH ||= path.resolve('.browsers');
const { chromium, firefox, webkit, _electron } = require('playwright-core');
const server = require('../serve.cjs');
const { lockSystemClipboard, describeSystemClipboard } = require('./system-clipboard.cjs');
const LINES = ['Perché è così', 'già più righe'];
let url, buffer;
before(async () => {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([400, 500]);
  page.drawText('Caffè', { x: 50, y: 430 });
  page.drawText(LINES[0], { x: 50, y: 400 });
  page.drawText(LINES[1], { x: 50, y: 380 });
  const image = pdf.context.flateStream(Uint8Array.from([255,0,0, 0,0,255]), {
    Type:'XObject', Subtype:'Image', Width:2, Height:1, ColorSpace:'DeviceRGB', BitsPerComponent:8
  });
  const key = page.node.newXObject('Colori', pdf.context.register(image));
  page.pushOperators(pushGraphicsState(), concatTransformationMatrix(160,0,0,80,40,120), drawObject(key), popGraphicsState());
  pdf.addPage([400, 500]).drawText('Solo testo');
  buffer = Buffer.from(await pdf.save());
  await new Promise((ok,fail) => { server.once('error',fail); server.listen(0,'127.0.0.1',ok); });
  url = 'http://127.0.0.1:' + server.address().port;
});
after(() => server.close());

// The lines the editable target shows, as the user sees them after a paste.
const shown = target => target.evaluate(el => el.innerText.split('\n').map(line => line.trim()).filter(Boolean));

// Paste with the keyboard into the real target and wait for the expected lines.
// On a timeout report what the paste event received and the system clipboard state.
async function pasteText(page, target, lines) {
  await target.evaluate(el => { el.replaceChildren(); delete el.dataset.plain; delete el.dataset.pixels; el.focus(); });
  await page.keyboard.press('Control+v');
  await page.waitForFunction(([el, lines]) => JSON.stringify(el.innerText.split('\n').map(line => line.trim()).filter(Boolean)) === JSON.stringify(lines),
    [await target.elementHandle(), lines]).catch(async error => {
    const received = await target.evaluate(el => ({ shown: el.innerText, plain: el.dataset.plain, formats: el.dataset.formats }));
    throw Error('Incollato ' + JSON.stringify(received) + ' invece di ' + JSON.stringify(lines) + '. ' + await describeSystemClipboard() + '\n' + error.message);
  });
  // Pasted rich text can cover the viewer toolbar under the fixed target.
  await target.evaluate(el => el.replaceChildren());
}

async function verify(page, { systemClipboard = false } = {}) {
  page.setDefaultTimeout(7000);
  await page.waitForFunction(() => typeof document.querySelector('#files')?.onchange === 'function');
  await page.locator('#files').setInputFiles({ name:'colori.pdf', mimeType:'application/pdf', buffer });
  const frame = page.frameLocator('iframe');
  const word = frame.locator('.textLayer span').filter({hasText:/^Caffè$/}).first();
  await word.waitFor();
  // From the first copy to the last paste no other test may use a shared clipboard.
  const release = systemClipboard ? await lockSystemClipboard() : null;
  try { await copyAndPaste(page, frame, word); } finally { await release?.(); }
}

async function copyAndPaste(page, frame, word) {
  await word.dblclick();
  assert.equal((await word.evaluate(() => getSelection().toString())).trim(), 'Caffè');
  await page.keyboard.press('Control+c');
  await page.evaluate(() => {
    const target = document.createElement('div');
    target.id = 'pasteTarget';
    target.contentEditable = 'true';
    target.style.cssText = 'position:fixed;top:0;left:0;min-width:2em;min-height:1em;z-index:10000;background:white';
    document.body.append(target);
    target.onpaste = async e => {
      const file = [...e.clipboardData.files][0];
      const html = e.clipboardData.getData('text/html');
      target.dataset.plain = e.clipboardData.getData('text/plain');
      target.dataset.formats = Array.from(e.clipboardData.types).join(',') + ' HTML bytes: ' + html.length;
      // Some engines restrict script access to HTML but still paste the
      // selected image into the editable surface via the native paste action.
      await new Promise(resolve => setTimeout(resolve, 0));
      const src = file ? URL.createObjectURL(file) : target.querySelector('img')?.src || new DOMParser().parseFromString(html, 'text/html').querySelector('img')?.getAttribute('src');
      if (!src) return;
      const img = new Image();
      img.src = src;
      try {
        await img.decode();
        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0);
        target.dataset.pixels = JSON.stringify([img.width,img.height,...ctx.getImageData(0,0,2,1).data]);
      } finally { if (file) URL.revokeObjectURL(img.src); }
    };
  });
  const target = page.locator('#pasteTarget');
  await pasteText(page, target, ['Caffè']);
  const open = async () => {
    await frame.locator('#secondaryToolbarToggleButton').click();
    await frame.locator('#readerCopyImages').click();
  };
  await open();
  await frame.locator('#readerImagesList button').click();
  const result = frame.locator('#readerImagesDialog [role=status]');
  await result.filter({hasText:/copiata|comando del browser/}).waitFor();
  const nativeCopy = frame.getByRole('button', {name:'Copia con il browser'});
  if (await nativeCopy.isVisible()) await nativeCopy.click();
  assert.equal(await result.textContent(), 'Immagine 1 copiata negli appunti.');
  await frame.getByRole('button', {name:'Chiudi', exact:true}).click();
  await target.evaluate(el => { el.replaceChildren(); delete el.dataset.pixels; el.focus(); });
  await page.keyboard.press('Control+v');
  await page.locator('#pasteTarget[data-pixels]').waitFor().catch(async error => {
    throw Error(error.message + ' ' + await target.getAttribute('data-formats') + ' ' + await describeSystemClipboard());
  });
  assert.deepEqual(JSON.parse(await target.getAttribute('data-pixels')), [2,1,255,0,0,255,0,0,255,255]);
  assert.equal((await shown(target)).join(''), '', 'dopo l’immagine non resta il testo copiato prima');

  // Back to text: accented words on two lines, selected as one range in the text layer.
  const [first, second] = LINES.map(line => frame.locator('.textLayer span').filter({hasText:new RegExp('^' + line + '$')}).first());
  await first.evaluate((start, end) => {
    const selection = getSelection();
    selection.setBaseAndExtent(start.firstChild, 0, end.firstChild, end.firstChild.length);
    start.ownerDocument.defaultView.focus();
  }, await second.elementHandle());
  assert.deepEqual((await first.evaluate(() => getSelection().toString())).split('\n').map(line => line.trim()).filter(Boolean), LINES);
  await page.keyboard.press('Control+c');
  await pasteText(page, target, LINES);

  // Keyboard copy within an editable field of the viewer keeps the field text.
  await frame.locator('#viewFindButton').click();
  const find = frame.locator('#findInput');
  await find.fill('Città già');
  await find.press('Control+a');
  assert.equal(await find.evaluate(el => el.value.slice(el.selectionStart, el.selectionEnd)), 'Città già');
  await find.press('Control+c');
  await pasteText(page, target, ['Città già']);
  await frame.locator('#viewFindButton').click();

  const pageNumber = frame.locator('#pageNumber');
  await pageNumber.fill('2');
  await pageNumber.press('Enter');
  await open();
  await frame.getByText('La pagina non contiene immagini raster.').waitFor();
}

async function verifyPaper(page) {
  const name = 'compressed.tracemonkey-pldi-09.pdf';
  await page.locator('#files').setInputFiles(path.resolve('web/vendor/pdfjs/web', name));
  const frame = page.frameLocator('iframe[title="' + name + '"]');
  await frame.locator('.page[data-loaded="true"] canvas').first().waitFor();
  await frame.locator('#pageNumber').fill('2');
  await frame.locator('#pageNumber').press('Enter');
  await frame.locator('#secondaryToolbarToggleButton').click();
  await frame.locator('#readerCopyImages').click();
  await frame.locator('#readerImagesList button').filter({hasText:'139 × 57 px'}).first().click();
  await frame.getByText(/copiata negli appunti/).waitFor();
  await frame.getByRole('button', {name:'Chiudi', exact:true}).click();
  const target = page.locator('#pasteTarget');
  await target.evaluate(el => { delete el.dataset.pixels; el.replaceChildren(); el.focus(); });
  await page.keyboard.press('Control+v');
  await page.waitForFunction(() => !!document.querySelector('#pasteTarget').dataset.pixels);
  assert.deepEqual(JSON.parse(await target.getAttribute('data-pixels')).slice(0,2), [139,57]);
}

// Lingua scelta come l'utente, dal menu Strumenti del lettore: vale per i PDF aperti dopo.
async function chooseLanguage(page, value) {
  await page.locator('#toolsButton').click();
  await page.locator('#readerLanguage').selectOption(value);
  await page.locator('#readerTools').evaluate(menu => menu.hidePopover?.());
}
// Finestra «Copia immagine» solo da tastiera (compito 13): apertura dal menu, focus sulla
// prima immagine, Tab, Esc e ritorno del focus, pagina senza immagini, nomi accessibili.
// In inglese anche la copia, con il percorso alternativo del browser se serve.
async function verifyImageDialog(page, systemClipboard, name) {
  page.setDefaultTimeout(10000);
  const english = await page.evaluate(() => document.getElementById('readerLanguage').value === 'en');
  const say = (it, en) => english ? en : it;
  await page.waitForFunction(() => typeof document.querySelector('#files')?.onchange === 'function');
  // Un nome per apertura: dopo il ricaricamento il lettore può ripristinare le schede precedenti.
  await page.locator('#files').setInputFiles({ name, mimeType:'application/pdf', buffer });
  const frame = page.frameLocator(`iframe[title="${name}"]`);
  await frame.locator('.page[data-loaded="true"] canvas').first().waitFor();
  const toggle = frame.locator('#secondaryToolbarToggleButton');
  const active = () => frame.locator(':focus').evaluate(el => el.id || el.textContent.trim()).catch(() => '');
  const openFromKeyboard = async () => {
    await toggle.focus();
    await page.keyboard.press('Enter');
    const item = frame.locator('#readerCopyImages');
    assert.equal((await item.textContent()).trim(), say('Copia immagine…', 'Copy image…'));
    await item.focus();
    await page.keyboard.press('Enter');
    await frame.locator('#readerImagesDialog[open]').waitFor();
  };
  const dialog = frame.locator('#readerImagesDialog');
  const status = dialog.getByRole('status');
  const closeWithEscape = async () => {
    await page.keyboard.press('Escape');
    await frame.locator('#readerImagesDialog:not([open])').waitFor({ state:'attached' });
    await expectFocus('secondaryToolbarToggleButton', 'focus restituito al menu dopo Esc');
  };
  const expectFocus = async (wanted, label) => {
    for (const deadline = Date.now() + 5000; ;) {
      const now = await active();
      if (now === wanted) return;
      if (Date.now() > deadline) assert.fail(label + ': focus su ' + JSON.stringify(now));
      await page.waitForTimeout(50);
    }
  };

  // Stesso documento già letto: il lettore riapre l'ultima pagina letta. Si parte dalla prima.
  const pageNumber = frame.locator('#pageNumber');
  await pageNumber.fill('1');
  await pageNumber.press('Enter');
  await openFromKeyboard();
  const image = say('Immagine 1', 'Image 1') + ' · 2 × 1 px';
  await expectFocus(image, 'focus sulla prima immagine');
  await status.filter({ hasText: say('Seleziona un’immagine da copiare negli appunti.', 'Choose an image to copy to the clipboard.') }).waitFor();
  const tree = await dialog.ariaSnapshot();
  assert.match(tree, new RegExp('dialog "' + say('Immagini · Pagina 1', 'Images · Page 1') + '"'));
  assert.match(tree, new RegExp('group "' + say('Immagini della pagina', 'Page images') + '"'));
  assert.match(tree, new RegExp('button "' + image.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '"'));
  assert.match(tree, new RegExp('button "' + say('Chiudi', 'Close') + '"'));
  await page.keyboard.press('Tab');
  await expectFocus(say('Chiudi', 'Close'), 'Tab porta a Chiudi');
  await page.keyboard.press('Shift+Tab');
  await expectFocus(image, 'Maiusc+Tab torna all\'immagine');
  if (english) {
    // Copia da tastiera: appunti reali solo su WebKit per Windows e build Windows, con il blocco della 12.
    const release = systemClipboard ? await lockSystemClipboard() : null;
    try {
      await page.keyboard.press('Enter');
      await status.filter({ hasText: /copied to the clipboard|browser command/ }).waitFor();
      const nativeCopy = dialog.getByRole('button', { name:'Copy with the browser' });
      if (await nativeCopy.isVisible()) {
        await expectFocus('Copy with the browser', 'focus sul percorso alternativo del browser');
        await page.keyboard.press('Enter');
      }
      assert.equal(await status.textContent(), 'Image 1 copied to the clipboard.');
    } finally { await release?.(); }
  }
  await closeWithEscape();

  // Pagina senza immagini: il focus resta su Chiudi e lo stato lo dice.
  await pageNumber.fill('2');
  await pageNumber.press('Enter');
  await openFromKeyboard();
  await status.filter({ hasText: say('La pagina non contiene immagini raster.', 'This page contains no raster images.') }).waitFor();
  assert.equal(await dialog.locator('#readerImagesList button').count(), 0);
  assert.equal(await dialog.locator('h2').textContent(), say('Immagini · Pagina 2', 'Images · Page 2'));
  await expectFocus(say('Chiudi', 'Close'), 'pagina senza immagini: focus su Chiudi');
  await closeWithEscape();
}

for (const engine of (process.env.PDF_TEST_ENGINES || 'msedge').split(',')) {
  test('Copia immagine da tastiera, italiano e inglese · ' + engine, {timeout:90000}, async t => {
    const type = {firefox, webkit}[engine] || chromium;
    const browser = await type.launch(type === chromium ? {channel:engine} : {});
    t.after(() => browser.close());
    const page = await browser.newPage();
    await page.goto(url);
    await verifyImageDialog(page, false, 'immagini.pdf');
    await chooseLanguage(page, 'en');
    await verifyImageDialog(page, engine === 'webkit' && process.platform === 'win32', 'images.pdf');
  });
  test('Copia e incolla · ' + engine, {timeout:60000}, async t => {
    const type = {firefox, webkit}[engine] || chromium;
    const browser = await type.launch(type === chromium ? {channel:engine} : {});
    t.after(() => browser.close());
    const page = await browser.newPage();
    await page.goto(url);
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    await page.context().setOffline(true);
    await page.reload();
    await verify(page, { systemClipboard: engine === 'webkit' && process.platform === 'win32' });
    if (engine === 'msedge') await verifyPaper(page);
  });
}
if (process.env.PDF_TEST_DESKTOP) test('Copia immagine da tastiera, italiano e inglese · Windows', {timeout:90000}, async t => {
  const profile = await fs.mkdtemp(path.join(os.tmpdir(),'pdf-copy-keyboard-windows-'));
  const app = await _electron.launch({executablePath:path.resolve('release/PDF Reader-win-'+process.arch+'/PDF Reader.exe'),args:['--user-data-dir='+profile]});
  t.after(async () => {await app.close(); await fs.rm(profile,{recursive:true,force:true,maxRetries:3});});
  const page = await app.firstWindow();
  await verifyImageDialog(page, true, 'immagini.pdf');
  await chooseLanguage(page, 'en');
  await verifyImageDialog(page, true, 'images.pdf');
});
if (process.env.PDF_TEST_DESKTOP) test('Copia e incolla · Windows', {timeout:60000}, async t => {
  const profile = await fs.mkdtemp(path.join(os.tmpdir(),'pdf-copy-windows-'));
  const app = await _electron.launch({executablePath:path.resolve('release/PDF Reader-win-'+process.arch+'/PDF Reader.exe'),args:['--user-data-dir='+profile]});
  t.after(async () => {await app.close(); await fs.rm(profile,{recursive:true,force:true,maxRetries:3});});
  await verify(await app.firstWindow(), { systemClipboard: true });
});
