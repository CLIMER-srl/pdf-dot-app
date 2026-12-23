const {test,before,after} = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const {PDFDocument} = require('pdf-lib');
process.env.PLAYWRIGHT_BROWSERS_PATH ||= path.resolve('.browsers');
const {chromium,firefox,webkit} = require('playwright-core');
const server = require('../serve.cjs');
let url, buffer;

before(async () => {
  const pdf = await PDFDocument.create();
  pdf.addPage([400,600]);
  buffer = Buffer.from(await pdf.save());
  await new Promise((ok,fail) => {server.once('error',fail);server.listen(0,'127.0.0.1',ok);});
  url = 'http://127.0.0.1:'+server.address().port;
});
after(() => server.close());

async function open(page,name) {
  await page.locator('#files').setInputFiles({name,mimeType:'application/pdf',buffer});
  const frame = await (await page.locator('iframe[title="'+name+'"]').elementHandle()).contentFrame();
  await frame.locator('.page[data-loaded=true] canvas').first().waitFor();
  return frame;
}
for (const engine of (process.env.PDF_TEST_ENGINES || 'msedge').split(',')) {
  test('Canc non raggiunge il documento nascosto · '+engine,{timeout:60000},async t => {
    const type = {firefox,webkit}[engine] || chromium;
    const browser = await type.launch(type === chromium ? {channel:engine} : {});
    t.after(() => browser.close());
    const page = await (await browser.newContext({serviceWorkers:'block'})).newPage();
    page.setDefaultTimeout(15000);
    await page.goto(url);
    await page.waitForFunction(() => typeof document.querySelector('#files')?.onchange === 'function');
    const first = await open(page,'prima.pdf');
    await first.locator('#editorFreeTextButton').click();
    await first.locator('.annotationEditorLayer.freetextEditing').waitFor();
    await first.locator('.annotationEditorLayer').click({position:{x:120,y:150}});
    await first.locator('.freeTextEditor .internal[contenteditable=true]').waitFor();
    await page.keyboard.type('Nota');
    await page.keyboard.press('Escape');
    const selected = () => first.locator('.freeTextEditor.selectedEditor').count();
    await first.locator('.freeTextEditor.selectedEditor').waitFor();

    await open(page,'seconda.pdf');
    await page.keyboard.press('Delete');
    assert.equal(await selected(),1,'la nota del documento nascosto resta');
    assert.deepEqual(await page.getByRole('tab').allTextContents(),['prima.pdf','seconda.pdf'],'Canc non chiude nemmeno la scheda nuova');

    // Tornando alla prima scheda la nota risponde di nuovo ai tasti.
    await page.getByRole('tab',{name:'prima.pdf'}).click();
    await first.locator('.freeTextEditor').click();
    await first.locator('.freeTextEditor.selectedEditor').waitFor();
    await page.keyboard.press('Delete');
    await first.locator('.freeTextEditor').waitFor({state:'detached'});
  });
}
