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
  pdf.addPage([400,600]).drawText('Parola',{x:40,y:400,size:30});
  buffer = Buffer.from(await pdf.save());
  await new Promise((ok,fail) => {server.once('error',fail);server.listen(0,'127.0.0.1',ok);});
  url = 'http://127.0.0.1:'+server.address().port;
});
after(() => server.close());

// Eventi sintetici: questa prova non legge e non scrive gli appunti di sistema.
for (const engine of (process.env.PDF_TEST_ENGINES || 'msedge').split(',')) {
  test('Copia dal PDF come solo testo · '+engine,{timeout:60000},async t => {
    const type = {firefox,webkit}[engine] || chromium;
    const browser = await type.launch(type === chromium ? {channel:engine} : {});
    t.after(() => browser.close());
    const page = await (await browser.newContext({serviceWorkers:'block'})).newPage();
    page.setDefaultTimeout(15000);
    await page.goto(url);
    await page.waitForFunction(() => typeof document.querySelector('#files')?.onchange === 'function');
    await page.locator('#files').setInputFiles({name:'testo.pdf',mimeType:'application/pdf',buffer});
    const word = page.frameLocator('iframe').locator('.textLayer span',{hasText:'Parola'}).first();
    await word.waitFor();
    const copy = text => word.evaluate((span,text) => {
      span.textContent = text;
      span.ownerDocument.getSelection().selectAllChildren(span);
      const data = new DataTransfer();
      const event = new ClipboardEvent('copy',{bubbles:true,cancelable:true,clipboardData:data});
      span.dispatchEvent(event);
      const written = event.clipboardData ?? data;
      return {handled:event.defaultPrevented,types:[...written.types],text:written.getData('text/plain')};
    },text);
    // WebKit per Windows perde il testo scritto dal gestore: lì resta la copia nativa.
    const native = engine === 'webkit' && process.platform === 'win32';
    for (const [text,expected] of [['Parola','Parola'],['uﬃcio','ufficio']]) {
      assert.deepEqual(await copy(text),native ? {handled:false,types:[],text:''} : {handled:true,types:['text/plain'],text:expected});
    }
  });
}
