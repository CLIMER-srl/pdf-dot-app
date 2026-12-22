const {test,before,after} = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { PDFDocument } = require('pdf-lib');
process.env.PLAYWRIGHT_BROWSERS_PATH ||= path.resolve('.browsers');
const {chromium,firefox,webkit} = require('playwright-core');
const server = require('../serve.cjs');
before(()=>new Promise(resolve=>server.listen(0,'127.0.0.1',resolve)));
after(()=>server.close());

for (const engine of (process.env.PDF_TEST_ENGINES || 'msedge').split(',')) {
  test('Apertura PWA e consegna PDF al pannello Condividi · '+engine, async t => {
    const type = {firefox,webkit}[engine] || chromium;
    const browser = await type.launch(type === chromium ? {channel:engine} : {});
    t.after(()=>browser.close());
    const page = await browser.newPage();
    page.setDefaultTimeout(15000);
    // Stand in for OS launch and share dialogs. No data leaves this context.
    await page.addInitScript(()=>{
      Object.defineProperty(window,'launchQueue',{value:{setConsumer(fn){window.consume=fn;}}});
      Object.defineProperty(navigator,'canShare',{value:({files})=>files[0].type==='application/pdf'});
      Object.defineProperty(navigator,'share',{value:async ({files})=>{window.sent=files[0];}});
    });
    await page.goto('http://127.0.0.1:'+server.address().port);
    await page.evaluate(()=>navigator.serviceWorker.ready);
    await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
    await page.context().setOffline(true);
    await page.reload();
    const manifest = await page.evaluate(async ()=>
      (await fetch(document.querySelector('link[rel=manifest]').href)).json());
    assert.deepEqual(manifest.file_handlers[0].accept,{'application/pdf':['.pdf']});
    const doc = await PDFDocument.create();
    doc.getForm().createTextField('Nome').addToPage(doc.addPage([600,800]),{x:30,y:700,width:120,height:32});
    await page.waitForFunction(()=>!!window.consume);
    await page.evaluate(bytes=>window.consume({files:[
      {getFile:async()=>{throw Error('expired handle');}},
      {getFile:async()=>new File([new Uint8Array(bytes)],'esterno.pdf',{type:'application/pdf'})}
    ]}),Array.from(await doc.save()));
    const frame = page.frameLocator('iframe[title="esterno.pdf"]');
    await frame.locator('[name=Nome]').fill('Bianca');
    await page.locator('#toolsButton').click();
    await page.locator('#shareDocument').click();
    await page.waitForFunction(()=>!!window.sent);
    const copy = await page.evaluate(async()=>({name:sent.name,bytes:Array.from(new Uint8Array(await sent.arrayBuffer()))}));
    assert.equal(copy.name,'esterno.pdf');
    assert.equal((await PDFDocument.load(new Uint8Array(copy.bytes))).getForm().getTextField('Nome').getText(),'Bianca');
  });
}
