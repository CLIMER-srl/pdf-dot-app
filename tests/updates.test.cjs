const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const {tmpdir} = require('node:os');
const {createHash} = require('node:crypto');
const path = require('node:path');
const {PDFDocument} = require('pdf-lib');
const {_electron} = require('playwright-core');
const {inspectPackage} = require('../updates.cjs');

test('Verifica locale della versione, della piattaforma e dei file di una release',async t=>{
  const dir = await fs.mkdtemp(path.join(tmpdir(),'reader-sums-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const manifest = path.join(dir,'SHA256SUMS');
  const bytes = Buffer.from('sample package');
  const sum = createHash('sha256').update(bytes).digest('hex');
  for (const [platform,arch,target] of [
    ['win32','ia32','windows-x86-setup.exe'], ['win32','x64','windows-x64-portable.zip'],
    ['win32','arm64','windows-arm64-setup.exe'], ['linux','x64','linux-x64.deb'],
    ['linux','arm64','linux-arm64.AppImage'], ['linux','x64','linux-x64.rpm'],
    ['darwin','arm64','macos-universal.dmg'], ['darwin','x64','macos-universal.dmg']
  ]) {
    const name = 'PDF-Reader-0.10.0-'+target;
    const file = path.join(dir,name);
    const check = (v='0.9.9')=>inspectPackage(file,v,platform,arch);
    await fs.writeFile(file,bytes);
    await fs.writeFile(manifest,'');
    assert.equal((await check()).state,'missing');
    const line = sum+'  '+name+'\r\n';
    await fs.writeFile(manifest,line+line);
    assert.equal((await check()).state,'missing');
    await fs.writeFile(manifest,line);
    assert.deepEqual(await check(),{state:'verified',name,version:'0.10.0'});
    assert.equal((await check('0.10.0')).state,'older');
    assert.equal((await check('1.0.0')).state,'older');
    assert.equal((await inspectPackage(file,'0.9.9',platform==='win32'?'linux':'win32',arch)).state,'incompatible');
    await fs.appendFile(file,'tampered');
    assert.equal((await check()).state,'damaged');
  }
  assert.equal((await inspectPackage(path.join(dir,'other.exe'),'0.0.0')).state,'invalid');
});

if (process.env.PDF_TEST_DESKTOP) test('Windows portable · dati conservati sostituendo la versione di prova',{timeout:110000},async t=>{
  const dir = await fs.mkdtemp(path.join(tmpdir(),'reader-upgrade-'));
  const current = path.resolve('release/PDF Reader-win-'+process.arch);
  const portable = path.join(dir,'PDF Reader');
  let session;
  async function stop() {
    if (!session) return;
    const closed = session.waitForEvent('close',{timeout:15000});
    await session.evaluate(({app})=>{setImmediate(()=>app.exit(0));});
    await closed;
    session = undefined;
  }
  t.after(async()=>{ await stop(); await fs.rm(dir,{recursive:true,force:true,maxRetries:8}); });
  await fs.cp(current,portable,{recursive:true,filter:f=>path.relative(current,f)!=='Data'});
  const resources = path.join(portable,'resources');
  await fs.writeFile(path.join(resources,'portable.txt'),'PDF Reader portable');
  const metadata = path.join(resources,'app','package.json');
  const pkg = JSON.parse(await fs.readFile(metadata,'utf8'));
  // An old version is simulated only in the throwaway copy of the app.
  await fs.writeFile(metadata,JSON.stringify({...pkg,version:'0.0.0'}));
  async function launch(expected,args=[]) {
    session = await _electron.launch({
      executablePath:path.join(portable,'PDF Reader.exe'),args,
      env:{...process.env,PDF_TEST_BACKGROUND:'1'}
    });
    const page = await session.firstWindow();
    page.setDefaultTimeout(20000);
    assert.deepEqual(await session.evaluate(({app,BrowserWindow})=>[
      app.getVersion(),app.getPath('userData'),BrowserWindow.getAllWindows().some(win=>win.isVisible() || win.isFocused())
    ]),[expected,path.join(portable,'Data'),false]);
    return page;
  }
  const doc = await PDFDocument.create();
  const sheet = doc.addPage([600,800]);
  doc.getForm().createTextField('Nota').addToPage(sheet,{x:40,y:700,width:230,height:30});
  const filename = path.join(dir,'Prova di continuità.pdf');
  const original = Buffer.from(await doc.save());
  await fs.writeFile(filename,original);
  let page = await launch('0.0.0',[filename]);
  await page.frameLocator('iframe').locator('[name=Nota]').fill('Bozza da conservare');
  await page.getByText(/Bozza salvata sul dispositivo/).waitFor();
  await stop();
  await fs.cp(path.join(current,'resources','app'),path.join(resources,'app'),{recursive:true});
  page = await launch(pkg.version);
  await page.getByText(/Bozza recuperata/).waitFor();
  assert.equal(await page.frameLocator('iframe').locator('[name=Nota]').inputValue(),'Bozza da conservare');
  assert.ok(original.equals(await fs.readFile(filename)));
});
