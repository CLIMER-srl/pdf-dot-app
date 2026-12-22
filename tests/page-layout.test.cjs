const {test,before,after} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const {PDFDocument,rgb} = require('pdf-lib');
process.env.PLAYWRIGHT_BROWSERS_PATH ||= path.resolve('.browsers');
const {chromium,firefox,webkit,_electron} = require('playwright-core');
const server = require('../serve.cjs');
let url,bytes;
before(async () => {
  const pdf = await PDFDocument.create();
  for (let i=1;i<=5;i++) {
    const sheet = pdf.addPage([230,360]);
    sheet.drawRectangle({x:0,y:0,width:230,height:360,color:i===2 ? rgb(1,0,0) : rgb(1,1,1)});
    sheet.drawText('Pagina '+i,{x:20,y:325});
  }
  bytes = Buffer.from(await pdf.save());
  await new Promise((ok,fail) => {server.once('error',fail);server.listen(0,'127.0.0.1',ok);});
  url = 'http://127.0.0.1:'+server.address().port;
});
after(() => server.close());

async function verify(page,nativeDownload) {
  page.setDefaultTimeout(10000);
  await page.waitForFunction(() => typeof document.querySelector('#files')?.onchange === 'function');
  await page.locator('#files').setInputFiles({name:'layout.pdf',mimeType:'application/pdf',buffer:bytes});
  const frame = page.frameLocator('iframe:visible');
  await frame.locator('.page[data-loaded=true] canvas').first().waitFor();
  const tools = frame.locator('#secondaryToolbarToggleButton');
  const select = frame.getByLabel('Vista pagine');
  async function change(mode) {
    await tools.click();
    await select.selectOption(mode);
    if (await select.isVisible()) await tools.click();
  }
  const numbers = () => frame.locator('#viewer .page').evaluateAll(nodes => nodes.map(n => Number(n.dataset.pageNumber)));
  await frame.locator('#scaleSelect').selectOption('1');
  await change('single');
  assert.deepEqual(await numbers(),[1]);
  await frame.locator('#next').click();
  assert.deepEqual(await numbers(),[2]);
  await change('double');
  assert.deepEqual(await numbers(),[1,2]);
  const [left,right] = await frame.locator('#viewer .page').evaluateAll(nodes => nodes.map(n => {
    const r = n.getBoundingClientRect();
    return {left:r.left+n.clientLeft,right:r.left+n.clientLeft+n.clientWidth,top:r.top+n.clientTop};
  }));
  assert.ok(right.left >= left.right && Math.abs(left.top-right.top)<2);

  await page.locator('#shotMode').click();
  const side = await frame.locator('.page[data-page-number="2"]').boundingBox();
  const x = side.x+side.width/2, y = side.y+side.height/2;
  await page.mouse.move(x,y);
  await page.mouse.down();
  await page.mouse.move(x+42,y+32,{steps:5});
  await page.mouse.up();
  assert.equal(await page.locator('#shotLayer').getAttribute('data-page'),'2');
  const downloaded = nativeDownload ? null : page.waitForEvent('download').then(async d => fs.readFile(await d.path()));
  await page.getByRole('button',{name:'Esporta PNG'}).click();
  await page.waitForFunction(() => /PNG esportato|Esportazione PNG non riuscita/.test(document.querySelector('#message').textContent));
  assert.match(await page.locator('#message').textContent(),/PNG esportato/);
  const png = nativeDownload ? await nativeDownload() : await downloaded;
  assert.ok(png.readUInt32BE(16)>42);
  const color = await page.evaluate(async data => {
    const img = new Image();
    img.src='data:image/png;base64,'+data;
    await img.decode();
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img,0,0,1,1);
    return [...ctx.getImageData(0,0,1,1).data];
  },png.toString('base64'));
  assert.deepEqual(color,[255,0,0,255]);
  const input = frame.locator('#pageNumber');
  await input.fill('5');
  await input.press('Enter');
  assert.deepEqual(await numbers(),[5]);
  await change('continuous');
  assert.deepEqual(await numbers(),[1,2,3,4,5]);
  assert.equal(await frame.locator('#scaleSelect').inputValue(),'1');
  await tools.click();
  await frame.locator('#scrollHorizontal').click();
  await tools.click();
  assert.equal(await select.inputValue(),'custom');
}
for (const engine of (process.env.PDF_TEST_ENGINES || 'msedge').split(',')) {
  test('Viste e ritaglio · '+engine,{timeout:60000},async t => {
    const type = {firefox,webkit}[engine] || chromium;
    const browser = await type.launch(type===chromium ? {channel:engine} : {});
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
if (process.env.PDF_TEST_DESKTOP) test('Viste e ritaglio · Windows portable',{timeout:60000},async t => {
  const profile = await fs.mkdtemp(path.join(os.tmpdir(),'pdf-layout-'));
  const app = await _electron.launch({executablePath:path.resolve('release/PDF Reader-win-'+process.arch+'/PDF Reader.exe'),args:['--user-data-dir='+profile]});
  t.after(async () => {await app.close();await fs.rm(profile,{recursive:true,force:true,maxRetries:3});});
  const destination = path.join(profile,'area.png');
  const download = await app.evaluateHandle(({session},destination) => ({
    finished:new Promise(resolve => session.defaultSession.once('will-download',(_event,item) => {
      item.setSavePath(destination);
      item.once('done',(_event,state) => resolve(state));
    }))
  }),destination);
  await verify(await app.firstWindow(),async () => {
    assert.equal(await download.evaluate(d => d.finished),'completed');
    return fs.readFile(destination);
  });
});
