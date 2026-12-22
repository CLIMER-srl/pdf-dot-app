const {test,before,after} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {spawn} = require('node:child_process');
const {pathToFileURL} = require('node:url');
const {PDFDocument} = require('pdf-lib');
process.env.PLAYWRIGHT_BROWSERS_PATH ||= path.resolve('.browsers');
const {chromium,firefox,webkit} = require('playwright-core');
const port = process.env.PDF_ORDER_TEST_PORT || '9418';
const url = 'http://127.0.0.1:' + port;
const widths = [300,400,500];
let server, bytes, extra;

async function pdf(sizes) {
  const doc = await PDFDocument.create();
  for (const width of sizes) doc.addPage([width,600]).drawText('Pagina larga ' + width,{x:20,y:300,size:28});
  return Buffer.from(await doc.save());
}
before(async () => {
  bytes = await pdf(widths);
  extra = await pdf([600]);
  server = spawn(process.execPath,['serve.cjs'],{env:{...process.env,PORT:port},windowsHide:true});
  await new Promise((resolve,reject) => {server.stdout.once('data',resolve);server.once('exit',reject);server.once('error',reject);});
});
after(() => server?.kill());

test('Ordine: lettura, scrittura e spostamenti', async () => {
  const {parseOrder,formatOrder,move,duplicate,remove} = await import(pathToFileURL(path.resolve('web/page-order.js')).href);
  assert.deepEqual(parseOrder('3, 1-2, 3',3),[2,0,1,2]);
  assert.throws(() => parseOrder('4',3),/fuori/);
  assert.throws(() => parseOrder('1;2',3),/virgole/);
  assert.equal(formatOrder([0,1,2]),'1-3');
  assert.equal(formatOrder([2,0,1]),'3, 1-2');
  assert.equal(formatOrder([2,2,0,1]),'3, 3, 1-2');
  assert.equal(formatOrder([]),'');
  for (const text of ['3, 1-2, 3','2, 2, 1','1-3, 1-3']) assert.deepEqual(parseOrder(formatOrder(parseOrder(text,3)),3),parseOrder(text,3));
  assert.equal(formatOrder(parseOrder('3, 1-2, 3',3)),'3, 1-3');
  assert.deepEqual(move([0,1,2],2,0),[2,0,1]);
  assert.deepEqual(move([0,1,2],0,9),[1,2,0]);
  assert.deepEqual(duplicate([2,0,1],0),[2,2,0,1]);
  assert.deepEqual(remove([2,2,0,1],1),[2,0,1]);
});

async function exported(page) {
  const download = page.waitForEvent('download',{timeout:15000});
  await page.getByText('Esporta copia',{exact:true}).click();
  const doc = await PDFDocument.load(await fs.readFile(await (await download).path()));
  return doc.getPages().map(p => p.getWidth());
}
const items = page => page.locator('#pageList li');
const manage = async page => { await page.locator('#manage').click(); await page.locator('#pageList li').first().waitFor(); };
const order = async page => (await items(page).locator(':scope > span:first-of-type').allTextContents()).join(',');

for (const engine of (process.env.PDF_TEST_ENGINES || 'msedge').split(',')) {
  test('Riordino pagine: ' + engine, {timeout:120000}, async t => {
    const type = {firefox,webkit}[engine] || chromium;
    const browser = await type.launch({headless:true,...(type === chromium ? {channel:engine} : {})});
    t.after(() => browser.close());
    const ctx = await browser.newContext({acceptDownloads:true});
    let page = await ctx.newPage();
    const errors = [];
    page.on('pageerror',err => errors.push(err.message));
    await page.goto(url);
    await page.locator('#files').setInputFiles({name:'tre.pdf',mimeType:'application/pdf',buffer:bytes});
    await page.frameLocator('iframe:visible').locator('.page[data-loaded="true"] canvas').first().waitFor({timeout:30000});

    await t.test('trascinamento: la terza pagina va in testa', async () => {
      await manage(page);
      assert.equal(await order(page),'1,2,3');
      await items(page).locator('img[src^="data:"]').first().waitFor();
      await items(page).nth(2).dragTo(items(page).nth(0),{targetPosition:{x:4,y:40}});
      assert.equal(await page.locator('#range').inputValue(),'3, 1-2');
      assert.equal(await order(page),'3,1,2');
      assert.deepEqual(await exported(page),[500,300,400]);
    });

    await t.test('tastiera e duplicato', async () => {
      await manage(page);
      assert.equal(await page.locator('#range').inputValue(),'1-3');
      await items(page).nth(2).locator('[data-action=up]').focus();
      await page.keyboard.press('Enter');
      await page.keyboard.press('Enter');
      assert.equal(await order(page),'3,1,2');
      assert.match(await page.evaluate(() => document.activeElement.getAttribute('aria-label')),/pagina 3, posizione 1/);
      // In testa «↑» è disattivato: il focus resta su «↓» della stessa voce.
      await page.keyboard.press('Tab'); // ⧉ duplica
      await page.keyboard.press('Enter');
      assert.equal(await page.locator('#range').inputValue(),'3, 3, 1-2');
      // Alt+freccia sposta la voce che contiene il focus
      await items(page).nth(3).locator('[data-action=copy]').focus();
      await page.keyboard.press('Alt+ArrowUp');
      assert.equal(await order(page),'3,3,2,1');
      assert.deepEqual(await exported(page),[500,500,400,300]);
    });

    await t.test('campo intervalli, rotazione e PDF in coda restano validi', async () => {
      await manage(page);
      await page.locator('#range').fill('2, 2, 1');
      assert.equal(await order(page),'2,2,1');
      await page.locator('#range').fill('2, 9');
      assert.equal(await page.locator('#range').getAttribute('aria-invalid'),'true');
      assert.equal(await order(page),'2,2,1');
      await page.locator('#range').fill('3, 1');
      await items(page).nth(1).locator('[data-action=drop]').click();
      assert.equal(await page.locator('#range').inputValue(),'3');
      await page.locator('#angle').selectOption('90');
      await page.locator('#merge').setInputFiles({name:'coda.pdf',mimeType:'application/pdf',buffer:extra});
      const download = page.waitForEvent('download',{timeout:15000});
      await page.getByText('Esporta copia',{exact:true}).click();
      const doc = await PDFDocument.load(await fs.readFile(await (await download).path()));
      assert.deepEqual(doc.getPages().map(p => [p.getWidth(),p.getRotation().angle]),[[500,90],[600,0]]);
    });

    await t.test('chiudendo il documento resta intatto', async () => {
      await manage(page);
      await items(page).nth(2).dragTo(items(page).nth(0),{targetPosition:{x:4,y:40}});
      await items(page).nth(0).locator('[data-action=drop]').click();
      await page.getByText('Chiudi',{exact:true}).click();
      assert.equal(await page.locator('#organizer').evaluate(d => d.open),false);
      assert.equal(await page.frameLocator('iframe:visible').locator('.page').count(),3);
      await manage(page);
      assert.equal(await page.locator('#range').inputValue(),'1-3');
      assert.equal(await order(page),'1,2,3');
      await page.keyboard.press('Escape');
    });

    await t.test('funziona offline dopo la build', async () => {
      await page.evaluate(() => navigator.serviceWorker.ready);
      await page.waitForFunction(() => !!navigator.serviceWorker.controller);
      await ctx.setOffline(true);
      await page.reload();
      await page.frameLocator('iframe:visible').locator('.page[data-loaded="true"] canvas').first().waitFor({timeout:30000});
      await manage(page);
      await items(page).nth(2).locator('[data-action=up]').click();
      await items(page).nth(1).locator('[data-action=up]').click();
      assert.equal(await order(page),'3,1,2');
      assert.deepEqual(await exported(page),[500,300,400]);
    });
    assert.deepEqual(errors,[]);
  });
}
