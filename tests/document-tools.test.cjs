const {test,before,after} = require('node:test');
const {createHash} = require('node:crypto');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { PDFDocument } = require('pdf-lib');
process.env.PLAYWRIGHT_BROWSERS_PATH ||= path.resolve('.browsers');
const {chromium,firefox,webkit,_electron} = require('playwright-core');
const server = require('../serve.cjs');
let url, file;
before(async () => {
  const doc = await PDFDocument.create();
  const sheet = doc.addPage([600,800]);
  const form = doc.getForm();
  form.createTextField('Nome').addToPage(sheet,{x:40,y:700,width:230,height:30});
  form.createTextField('Cognome').addToPage(sheet,{x:40,y:650,width:230,height:30});
  form.createCheckBox('Conferma').addToPage(sheet,{x:40,y:570,width:22,height:22});
  const radio = form.createRadioGroup('Consegna');
  radio.addOptionToPage('Mail',sheet,{x:40,y:500,width:20,height:20});
  radio.addOptionToPage('Sede',sheet,{x:80,y:500,width:20,height:20});
  const combo = form.createDropdown('Paese');
  combo.addOptions(['Italia','Francia']);
  combo.addToPage(sheet,{x:40,y:440,width:200,height:28});
  file = Buffer.from(await doc.save());
  await new Promise((ok,fail) => {server.once('error',fail);server.listen(0,'127.0.0.1',ok);});
  url = 'http://127.0.0.1:' + server.address().port;
});
after(() => server.close());

async function tools(page, id) {
  await page.locator('#toolsButton').click();
  await page.locator('#'+id).click();
}
async function open(page, name, buffer) {
  await page.locator('#files').setInputFiles({name,buffer,mimeType:'application/pdf'});
  const frame = page.frameLocator('iframe[title="'+name+'"]');
  await frame.locator('.page[data-loaded=true] canvas').first().waitFor();
  return frame;
}
async function saved(frame) {
  const data = await frame.locator('body').evaluate(async () => {
    const bytes = await window.PDFViewerApplication.pdfDocument.saveDocument();
    return Array.from(bytes);
  });
  return Buffer.from(data);
}
async function run(page, engine, desktop) {
  page.setDefaultTimeout(12000);
  page.on('pageerror',err => console.error(err.message.slice(0,200)));
  await page.waitForFunction(() => typeof document.querySelector('#files')?.onchange === 'function');
  const frame = await open(page,'modulo.pdf',file);
  await frame.locator('input[name=Nome]').fill('Giulia');
  await tools(page,'profiles');
  const passphrase = 'reader test 44!';
  await page.locator('#privatePassword').fill(passphrase);
  await page.locator('#privateConfirm').fill(passphrase);
  await page.locator('#profileDialog .primary').click();
  await page.locator('#profileType').selectOption('business');
  await page.locator('[name=company]').fill('Officina prova');
  await page.locator('#profileDialog .primary').click();
  await page.getByText('Profilo salvato e cifrato.').waitFor();
  await page.locator('#profileType').selectOption('personal');
  await page.locator('[name=firstName]').fill('Martina');
  await page.locator('[name=lastName]').fill('Bianchi');
  await page.locator('#profileDialog .primary').click();
  await page.getByText('Profilo salvato e cifrato.').waitFor();
  await page.locator('#lockProfiles').click();
  assert.doesNotMatch(await page.evaluate(() => JSON.stringify(localStorage)), /Officina prova|Bianchi|reader test/);
  await tools(page,'profiles');
  await page.locator('#privatePassword').fill('wrong 123456');
  await page.locator('#profileDialog .primary').click();
  await page.getByText(/Controlla la password/).waitFor();
  await page.locator('#privatePassword').fill(passphrase);
  await page.locator('#profileDialog .primary').click();
  await page.locator('#suggestFields').click();
  await page.locator('#fillChoices button').click();
  assert.equal(await frame.locator('input[name=Cognome]').inputValue(),'Bianchi');
  assert.equal(await frame.locator('input[name=Nome]').inputValue(),'Giulia');
  await frame.locator('input[name=Conferma]').check();
  await frame.locator('input[name=Consegna]').last().check();
  await frame.locator('select[name=Paese]').selectOption({label:'Francia'});
  await tools(page,'placeNote');
  if (desktop && process.env.PDF_TEST_BACKGROUND === '1') await page.keyboard.press('Enter');
  else await frame.locator('.page').first().click({position:{x:240,y:410}});
  const comment = frame.locator('#commentManagerTextInput');
  await comment.fill('Nota sulla scansione');
  // Complete a pending tool shutdown just as the note requests its anchor.
  await comment.evaluate(() => {
    const bus = PDFViewerApplication.eventBus;
    const dispatch = bus.dispatch;
    bus.dispatch = function(name,detail) {
      if (name === 'showannotationeditorui') {
        bus.dispatch = dispatch;
        dispatch.call(bus,'annotationeditormodechanged',{source:detail.source,mode:pdfjsLib.AnnotationEditorType.NONE});
      }
      return dispatch.call(bus,name,detail);
    };
  });
  await frame.locator('#commentManagerSaveButton').click();
  await frame.locator('.annotationCommentButton').first().waitFor();
  await frame.locator('.annotationCommentButton').first().click();
  await frame.locator('.commentPopupEdit').click();
  const text = 'Verifica l’importo\nPrima di firmare';
  await comment.fill(text);
  await frame.locator('#commentManagerSaveButton').click();
  await frame.locator('#commentManagerDialog').waitFor({state:'hidden'});
  const bytes = await saved(frame);
  assert.ok(bytes.subarray(0,file.length).equals(file), 'scrittura incrementale');
  const result = await PDFDocument.load(bytes);
  const form = result.getForm();
  assert.equal(form.getTextField('Nome').getText(),'Giulia');
  assert.equal(form.getTextField('Cognome').getText(),'Bianchi');
  assert.equal(form.getCheckBox('Conferma').isChecked(),true);
  assert.equal(form.getRadioGroup('Consegna').getSelected(),'Sede');
  assert.deepEqual(form.getDropdown('Paese').getSelected(),['Francia']);
  const copy = await open(page,'copia.pdf',bytes);
  const contents = await copy.locator('body').evaluate(async () => {
    const sheet = await window.PDFViewerApplication.pdfDocument.getPage(1);
    return (await sheet.getAnnotations()).map(a => a.contentsObj?.str);
  });
  assert.ok(contents.includes(text), JSON.stringify(contents));
  let flatFile;
  if (desktop) {
    const savedFile = path.join(desktop.profile,'output.pdf');
    await fs.writeFile(savedFile,file);
    await desktop.app.evaluate(({dialog},filePath) => {
      dialog.showSaveDialog = async () => ({canceled:false,filePath});
    },savedFile);
    await fs.chmod(savedFile,0o400);
    try {
      await tools(page,'saveCopy');
      await page.getByText(/Operazione non riuscita/).waitFor();
      assert.ok((await fs.readFile(savedFile)).equals(file));
      assert.equal((await fs.readdir(desktop.profile)).filter(name => /^\.[\da-f-]+\.tmp$/.test(name)).length,0);
    } finally { await fs.chmod(savedFile,0o600); }
    await tools(page,'saveCopy');
    await page.getByText('Copia salvata.').waitFor();
    const savedCopy = await PDFDocument.load(await fs.readFile(savedFile));
    assert.equal(savedCopy.getForm().getTextField('Cognome').getText(),'Bianchi');
    flatFile = path.join(desktop.profile,'flat.pdf');
    await desktop.app.evaluate(({session},target) => {
      globalThis.flatDownload = new Promise(resolve => {
        session.defaultSession.once('will-download',(_,item) => {
          item.setSavePath(target);
          item.once('done',(_,state) => resolve(state));
        });
      });
    },flatFile);
    await page.evaluate(() => {window.confirm=()=>true;});
    await tools(page,'flatten');
    assert.equal(await desktop.app.evaluate(() => globalThis.flatDownload),'completed');
  } else {
    let copyBytes;
    if (await page.evaluate(() => !!window.showSaveFilePicker)) {
      // Only replace the system picker. Exercise actual writes and aborts
      // against a private, per-test file using the File System Access API.
      await page.evaluate(async () => {
        const dir = await navigator.storage.getDirectory();
        const handle = await dir.getFileHandle('output.pdf',{create:true});
        const initial = await handle.createWritable();
        await initial.write('original');
        await initial.close();
        window.showSaveFilePicker = async () => ({
          async createWritable() {
            const stream = await handle.createWritable();
            return {
              async write(bytes) { await stream.write(bytes.subarray(0,20)); throw Error('interrupted'); },
              abort: () => stream.abort(), close: () => stream.close()
            };
          }
        });
        window.copyHandle = handle;
      });
      await tools(page,'saveCopy');
      await page.getByText(/Operazione non riuscita/).waitFor();
      assert.equal(await page.evaluate(async () => (await window.copyHandle.getFile()).text()),'original');
      await page.evaluate(() => { window.showSaveFilePicker = async () => window.copyHandle; });
      await tools(page,'saveCopy');
      await page.getByText('Copia salvata.').waitFor();
      copyBytes = Buffer.from(await page.evaluate(async () =>
        Array.from(new Uint8Array(await (await window.copyHandle.getFile()).arrayBuffer()))));
    } else {
      const savedDownload = page.waitForEvent('download');
      await tools(page,'saveCopy');
      copyBytes = await fs.readFile(await (await savedDownload).path());
    }
    assert.ok(copyBytes.equals(bytes));
    page.once('dialog',dialog => dialog.accept());
    const download = page.waitForEvent('download');
    await tools(page,'flatten');
    flatFile = await (await download).path();
  }
  const flat = await PDFDocument.load(await fs.readFile(flatFile));
  assert.equal(flat.getPageCount(),1);
  assert.equal(flat.getForm().getFields().length,0);
  assert.equal(flat.getPage(0).node.Annots()?.size() || 0,0);
  await copy.locator('#editorSignatureButton').click();
  await copy.locator('#editorSignatureAddSignature').click();
  await copy.locator('#addSignatureDrawButton').click();
  const draw = copy.locator('#addSignatureDrawPlaceholder');
  await draw.waitFor();
  const rect = await draw.boundingBox();
  const x = rect.x + rect.width * .3, y = rect.y + rect.height * .5;
  if (engine === 'msedge' || desktop) {
    const cdp = await page.context().newCDPSession(page);
    try {
      for (let i=0;i<=30;i++) {
        await cdp.send('Input.dispatchTouchEvent',{
          type:i ? 'touchMove' : 'touchStart',
          touchPoints:[{x:x+i*5,y:y-30*Math.sin(i*Math.PI/12)}]
        });
      }
      await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    } finally { await cdp.detach(); }
  } else {
    await page.mouse.move(x,y);
    await page.mouse.down();
    await page.mouse.move(x+55,y-30,{steps:10});
    await page.mouse.move(x+75,y+30,{steps:10});
    await page.mouse.move(x+150,y-30,{steps:10});
    await page.mouse.up();
  }
  await copy.locator('#addSignatureDescInput').fill('Segno di prova');
  await copy.locator('#addSignatureSaveCheckbox').check();
  await copy.locator('#addSignatureAddButton').click();
  await copy.locator('#addSignatureDialog').waitFor({state:'hidden'});
  await copy.locator('.signatureEditor').first().waitFor();
  assert.doesNotMatch(await page.evaluate(() => JSON.stringify(localStorage)), /Segno di prova|pdfjs\.signature/);
  const signed = await saved(copy);
  const reopened = await open(page,'firmato.pdf',signed);
  await reopened.locator('#editorSignatureButton').click();
  await reopened.locator('.toolbarAddSignatureButton').first().waitFor();
  await reopened.locator('#editorSignatureAddSignature').click();
  await reopened.locator('#addSignatureImageButton').click();
  const png = await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = 'white';
    ctx.fillRect(0,0,300,150);
    ctx.font = 'italic 54px serif';
    ctx.fillStyle = 'black';
    ctx.fillText('Test',30,95);
    return canvas.toDataURL().split(',')[1];
  });
  await reopened.locator('#addSignatureFilePicker').setInputFiles({name:'firma.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
  await reopened.locator('#addSignatureAddButton').click();
  await reopened.locator('#addSignatureDialog').waitFor({state:'hidden'});
  await reopened.locator('.signatureEditor').first().waitFor();
  const twice = await open(page,'due-firme.pdf',await saved(reopened));
  const stamps = await twice.locator('body').evaluate(async () => {
    const sheet = await window.PDFViewerApplication.pdfDocument.getPage(1);
    return (await sheet.getAnnotations()).filter(a=>a.subtype==='Stamp').length;
  });
  assert.equal(stamps,2);
  if (desktop) {
    const {app} = desktop;
    const packageName = 'PDF-Reader-0.1.1-windows-x64-portable.zip';
    const filePath = path.join(desktop.profile,packageName);
    const checksum = createHash('sha256').update('test package').digest('hex');
    await fs.writeFile(filePath,'test package');
    await fs.writeFile(path.join(desktop.profile,'SHA256SUMS'),checksum+'  '+packageName+'\n');
    await app.evaluate(({shell,dialog},filePath) => {
      globalThis.requestedLinks = [];
      shell.openExternal = async url => { globalThis.requestedLinks.push(url); };
      shell.showItemInFolder = file => {globalThis.revealedCopy = file;};
      dialog.showOpenDialog = async () => ({canceled:false,filePaths:[filePath]});
      dialog.showMessageBoxSync = () => { console.log('test:keep-editing'); return 0; };
    },filePath);
    await tools(page,'shareDocument');
    await page.getByText(/Usa Condividi/).waitFor();
    assert.equal(await app.evaluate(()=>globalThis.revealedCopy),path.join(desktop.profile,'output.pdf'));
    await tools(page,'checkUpdates');
    await page.locator('#verifyUpdate').click();
    await page.getByText(/Versione più recente, file integro/).waitFor();
    await fs.appendFile(filePath,'changed');
    await page.locator('#verifyUpdate').click();
    await page.getByText(/Verifica fallita/).waitFor();
    assert.deepEqual(await app.evaluate(() => globalThis.requestedLinks),[]);
    await page.locator('#githubReleases').click();
    await page.locator('#closeUpdate').click();
    assert.deepEqual(await app.evaluate(() => globalThis.requestedLinks),['https://github.com/CLIMER-srl/pdf-dot-app/releases']);
    await twice.locator('input[name=Nome]').fill('Modifica finale');
    await twice.locator('input[name=Nome]').press('Tab');
    const prompt = app.waitForEvent('console',{predicate:msg=>msg.text().includes('test:keep-editing'),timeout:6000});
    await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0].close());
    await prompt;
    assert.equal(await twice.locator('input[name=Nome]').inputValue(),'Modifica finale');
    const closed = app.waitForEvent('close',{timeout:6000});
    await app.evaluate(({dialog,BrowserWindow}) => {
      dialog.showMessageBoxSync = () => 1;
      setImmediate(() => BrowserWindow.getAllWindows()[0].close());
    });
    await closed;
  }
}
const engines = (process.env.PDF_TEST_ENGINES || 'msedge').split(',');
if (process.env.PDF_TEST_DESKTOP) engines.push('windows');
for (const engine of engines) test('Strumenti documento · '+engine,{timeout:100000},async t => {
  if (engine === 'windows') {
    const profile = await fs.mkdtemp(path.join(os.tmpdir(),'reader-tools-'));
    const app = await _electron.launch({executablePath:path.resolve('release/PDF Reader-win-'+process.arch+'/PDF Reader.exe'),args:['--user-data-dir='+profile]});
    let exited = false;
    app.once('close', () => { exited = true; });
    t.after(async () => {
      // Edited PDFs register beforeunload. Discard only this test's temporary session.
      if (!exited) {
        const closed = app.waitForEvent('close',{timeout:15000});
        await app.evaluate(({app}) => { setImmediate(() => app.exit(0)); });
        await closed;
      }
      await fs.rm(profile,{recursive:true,force:true,maxRetries:6});
    });
    const page = await app.firstWindow();
    if (process.env.PDF_TEST_BACKGROUND === '1') {
      assert.equal(await app.evaluate(({BrowserWindow}) =>
        BrowserWindow.getAllWindows().some(win => win.isVisible() || win.isFocused())), false);
    }
    return run(page,engine,{app,profile});
  }
  const type = {firefox,webkit}[engine] || chromium;
  const browser = await type.launch(type === chromium ? {channel:engine} : {});
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.goto(url);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await page.context().setOffline(true);
  await page.reload();
  await run(page,engine);
});
