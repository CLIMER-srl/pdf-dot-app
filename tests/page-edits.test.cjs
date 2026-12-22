const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { PDFDocument, PDFName, PDFString } = require('pdf-lib');
process.env.PLAYWRIGHT_BROWSERS_PATH ||= path.resolve('.browsers');
const { chromium, firefox, webkit, _electron } = require('playwright-core');
const server = require('../serve.cjs');

const note = 'Commento alla figura di pagina 2';
let input, url;
before(async () => {
  const paper = await PDFDocument.load(await fs.readFile('web/vendor/pdfjs/web/compressed.tracemonkey-pldi-09.pdf'));
  const second = paper.getPage(1);
  second.node.addAnnot(paper.context.register(paper.context.obj({
    Type:'Annot', Subtype:'Text', Rect:[35,40,58,63], Contents:PDFString.of(note), P:second.ref,
  })));
  input = Buffer.from(await paper.save());
  await new Promise((ok,fail) => {server.once('error',fail); server.listen(0,'127.0.0.1',ok);});
  url = 'http://127.0.0.1:' + server.address().port;
});
after(() => server.close());

async function open(page, name, buffer) {
  await page.locator('#files').setInputFiles({ name, mimeType:'application/pdf', buffer });
  const frame = page.frameLocator('iframe[title="' + name + '"]');
  await frame.locator('.page[data-loaded="true"] canvas').first().waitFor();
  return frame;
}
async function readPages(frame, numbers) {
  return frame.locator('#viewer').evaluate(async (_, numbers) => {
    const pdf = window.PDFViewerApplication.pdfDocument;
    return Promise.all(numbers.map(async number => {
      const page = await pdf.getPage(number);
      return (await page.getTextContent()).items.map(item => item.str || '').join(' ');
    }));
  }, numbers);
}
async function verify(page, nativeDownload) {
  page.setDefaultTimeout(15000);
  await page.waitForFunction(() => typeof document.querySelector('#files')?.onchange === 'function');
  const original = await open(page, 'articolo.pdf', input);
  const [chapter, following] = await readPages(original, [2,3]);
  assert.notEqual(chapter, following);
  await page.locator('#manage').click();
  const range = page.locator('#range');
  await range.fill('1-3');
  const rows = page.locator('#pageList li');
  const action = (index, name) => rows.nth(index).locator('[data-action="' + name + '"]');
  await action(1,'copy').click();
  await page.keyboard.press('Enter'); // Duplicate the focused copy.
  await action(1,'copy').press('Delete'); // Remove the original occurrence.
  await action(0,'drop').click();
  assert.equal(await range.inputValue(), '2, 2-3');

  async function save(button, name) {
    if (nativeDownload) return nativeDownload(button, name);
    const pending = page.waitForEvent('download');
    await button.click();
    const file = await pending;
    assert.equal(file.suggestedFilename(), name);
    return fs.readFile(await file.path());
  }
  const output = await save(page.getByRole('button',{name:'Esporta copia', exact:true}), 'articolo-pagine.pdf');
  const pdf = await PDFDocument.load(output);
  assert.equal(pdf.getPageCount(), 3);
  const noteRefs = pdf.getPages().slice(0,2).map(p => {
    const ref = p.node.Annots().asArray().find(ref =>
      pdf.context.lookup(ref).get(PDFName.of('Contents'))?.decodeText?.() === note);
    assert.ok(ref);
    assert.equal(pdf.context.lookup(ref).get(PDFName.of('P')).toString(), p.ref.toString());
    return ref.toString();
  });
  assert.notEqual(noteRefs[0], noteRefs[1]);
  const copy = await open(page, 'copia.pdf', output);
  assert.deepEqual(await readPages(copy,[1,2,3]), [chapter,chapter,following]);

  await page.locator('#manage').click();
  await action(2,'drop').click();
  await action(1,'drop').click();
  assert.equal(await action(0,'drop').isDisabled(), true);
  await action(0,'copy').press('Delete');
  assert.equal(await range.inputValue(),'1');
  await page.keyboard.press('Escape');
  await page.getByRole('tab',{name:'articolo.pdf',exact:true}).click();
  await page.locator('#manage').click();
  await page.locator('#organizer[open]').waitFor();
  assert.equal(await range.inputValue(),'1-14');

  const extract = page.locator('#extractPages');
  assert.equal(await extract.isDisabled(), true);
  await rows.nth(1).getByRole('checkbox').check();
  await rows.nth(3).getByRole('checkbox').press('Space');
  await action(3,'up').click();
  await action(2,'up').click();
  await action(1,'cw').click();
  await action(1,'copy').click();
  assert.equal(await rows.nth(2).getByRole('checkbox').isChecked(), false);
  assert.equal(await page.locator('#extractCount').textContent(), '2 pagine selezionate');
  await range.fill('1, 4, 4, 2, 99');
  assert.equal(await extract.isDisabled(), true);
  await range.fill('1, 4, 4, 2');
  await page.locator('#exportFormat').selectOption('zip');
  await page.locator('#merge').setInputFiles({name:'altro.pdf',mimeType:'application/pdf',buffer:output});
  const extracted = await save(extract, 'articolo-estratto.pdf');
  const subset = await PDFDocument.load(extracted);
  assert.deepEqual(subset.getPages().map(p => p.getRotation().angle), [90,0]);
  const result = await open(page, 'estratto.pdf', extracted);
  assert.deepEqual(await readPages(result,[1,2]), await readPages(original,[4,2]));
}
for (const engine of (process.env.PDF_TEST_ENGINES || 'msedge').split(',')) {
  test('Elimina e duplica pagine annotate offline · ' + engine, {timeout:90000}, async t => {
    const type = { firefox, webkit }[engine] || chromium;
    const browser = await type.launch(type === chromium ? {channel:engine} : {});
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
if (process.env.PDF_TEST_DESKTOP) test('Elimina e duplica pagine annotate · Windows', {timeout:90000}, async t => {
  const profile = await fs.mkdtemp(path.join(os.tmpdir(),'pdf-page-edits-'));
  const app = await _electron.launch({executablePath:path.resolve('release/PDF Reader-win-'+process.arch+'/PDF Reader.exe'),args:['--user-data-dir='+profile]});
  t.after(async () => {await app.close(); await fs.rm(profile,{recursive:true,force:true,maxRetries:3});});
  await verify(await app.firstWindow(), async (button,name) => {
    const destination = path.join(profile,name);
    const download = await app.evaluateHandle(({session},file) => ({
      done:new Promise(resolve => session.defaultSession.once('will-download',(_,item) => {
        item.setSavePath(file);
        item.once('done',(_,state) => resolve(state));
      }))
    }),destination);
    await button.click();
    const state = await download.evaluate(d => d.done);
    assert.equal(state,'completed');
    return fs.readFile(destination);
  });
});
