const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { PDFDocument } = require('pdf-lib');
process.env.PLAYWRIGHT_BROWSERS_PATH ||= path.resolve('.browsers');
const { chromium, firefox, webkit, _electron } = require('playwright-core');

const filename = 'Annotazioni.pdf';
const note = 'Verificare il disegno a pagina uno.';
const server = require('../serve.cjs');
let file, url;
before(async () => {
  const doc = await PDFDocument.create();
  const sheet = doc.addPage([600,800]);
  sheet.drawText('Evidenziazione', {x:70,y:720,size:16});
  sheet.drawText('Commento', {x:70,y:670,size:16});
  file = Buffer.from(await doc.save());
  await new Promise((ok,fail) => {server.once('error',fail);server.listen(0,'127.0.0.1',ok);});
  url = 'http://127.0.0.1:' + server.address().port;
});
after(() => server.close());

async function draftRevision(page,requireInk) {
  return page.evaluate(async checkInk => {
    const {documents} = await import('./session.js');
    const records = await documents('readonly', store => store.getAll());
    const record = records[0];
    if (checkInk && !/\/Subtype\s*\/Ink\b/.test(new TextDecoder('latin1').decode(record?.draft))) return 0;
    return record?.revision || 0;
  },requireInk);
}
async function waitForCommit(page, previous, label,requireInk=false) {
  for (let attempt=0; attempt<60; attempt++) {
    const revision = await draftRevision(page,requireInk);
    if (revision > previous) return revision;
    await new Promise(resolve => setTimeout(resolve,200));
  }
  assert.fail('Bozza non aggiornata dopo ' + label);
}
async function annotate(page) {
  page.setDefaultTimeout(15000);
  await page.waitForFunction(() => typeof document.querySelector('#files')?.onchange === 'function');
  await page.locator('#files').setInputFiles({name:filename,mimeType:'application/pdf',buffer:file});
  const viewer = page.frameLocator('iframe');
  await viewer.locator('.page[data-loaded=true] canvas').first().waitFor();
  await viewer.locator('.textLayer span').filter({hasText:/^Evidenziazione$/}).first().dblclick();
  await viewer.locator('.highlightButton:visible').click();
  let revision = await waitForCommit(page,0,'evidenziazione');
  // Return to text selection before adding a comment on the second line.
  const highlight = viewer.locator('#editorHighlightButton');
  if (await highlight.getAttribute('aria-pressed') === 'true' || await highlight.evaluate(el => el.classList.contains('toggled'))) await highlight.click();
  await viewer.locator('.textLayer span').filter({hasText:/^Commento$/}).first().dblclick();
  await viewer.locator('.commentButton:visible').last().click();
  await viewer.locator('#commentManagerTextInput').fill(note);
  await viewer.locator('#commentManagerSaveButton').click();
  revision = await waitForCommit(page,revision,'commento');
  await viewer.locator('#editorInkButton').click();
  const layer = viewer.locator('.annotationEditorLayer.inkEditing').first();
  await layer.waitFor();
  const rect = await layer.boundingBox();
  const x = rect.x + 100, y = rect.y + 250;
  await page.mouse.move(x,y);
  await page.mouse.down();
  await page.mouse.move(x+55,y+25,{steps:8});
  await page.mouse.move(x+100,y-10,{steps:8});
  await page.mouse.up();
  // Leave the pen selected. No navigation or tool switch should be needed.
  // A later commit of the preceding comment can also increase the revision.
  // Crash only after IndexedDB actually contains the released stroke.
  await waitForCommit(page,revision,'rilascio della penna',true);
}
async function verifyRecovered(page) {
  await page.getByText('Bozza recuperata · ' + filename,{exact:true}).waitFor();
  const items = await page.frameLocator('iframe').locator('body').evaluate(async () => {
    const sheet = await window.PDFViewerApplication.pdfDocument.getPage(1);
    return (await sheet.getAnnotations()).map(a => ({
      type:a.subtype, text:a.contentsObj?.str, quad:Array.from(a.quadPoints || []),
      paths:a.inkLists?.map(points => Array.from(points)), rect:a.rect
    }));
  });
  const marks = items.filter(item => item.type === 'Highlight');
  assert.ok(marks.some(item => item.quad.length >= 8 && item.quad[1] > 715 && item.quad[1] < 745),'Evidenziazione sulla prima riga');
  assert.ok(items.some(item => item.text === note),'Contenuto del commento');
  const ink = items.find(item => item.type === 'Ink');
  assert.ok(ink?.paths?.some(line => line.length >= 6),'Coordinate del disegno a mano libera');
  assert.ok(ink.rect[2] - ink.rect[0] > 25,'Estensione del disegno');
}

for (const engine of (process.env.PDF_TEST_ENGINES || 'msedge').split(',')) {
 const type = {firefox,webkit}[engine] || chromium;
 const scenario = type === chromium ? 'crash del renderer' : 'riapertura';
 test('Annotazioni dopo ' + scenario + ' offline · ' + engine, async t => {
  const browser = await type.launch(type === chromium ? {channel:engine} : {});
  t.after(() => browser.close());
  const ctx = await browser.newContext();
  let page = await ctx.newPage();
  await page.goto(url);
  await annotate(page);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await ctx.setOffline(true);
  if (type === chromium) {
    const crashed = page.waitForEvent('crash');
    (await ctx.newCDPSession(page)).send('Page.crash').catch(() => {});
    await crashed;
  }
  await page.close();
  page = await ctx.newPage();
  await page.goto(url);
  await verifyRecovered(page);
});
}

if (process.env.PDF_TEST_DESKTOP) test('Annotazioni dopo crash del renderer Windows e riavvio', async t => {
  const profile = await fs.mkdtemp(path.join(os.tmpdir(),'pdf-annotations-'));
  const options = {executablePath:path.resolve('release/PDF Reader-win-'+process.arch+'/PDF Reader.exe'),args:['--user-data-dir='+profile]};
  let app = await _electron.launch(options);
  t.after(async () => {await app.close();await fs.rm(profile,{recursive:true,force:true,maxRetries:3});});
  const page = await app.firstWindow();
  await annotate(page);
  const crashed = page.waitForEvent('crash');
  await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0].webContents.forcefullyCrashRenderer());
  await crashed;
  const closed = app.waitForEvent('close');
  await app.evaluate(({app}) => {setImmediate(() => app.exit(0));});
  await closed;
  app = await _electron.launch(options);
  await verifyRecovered(await app.firstWindow());
});
