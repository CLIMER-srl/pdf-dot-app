const {test,before,after} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {PDFDocument} = require('pdf-lib');
process.env.PLAYWRIGHT_BROWSERS_PATH ||= path.resolve('.browsers');
const {chromium,firefox,webkit,_electron} = require('playwright-core');
const server = require('../serve.cjs');
let url, original, draft;

// Connections the browsers leave open would keep this process alive after
// server.close(). Track them so the end of the file can name and close them.
const sockets = new Map();
server.on('connection', socket => {
  sockets.set(socket, '(nessuna richiesta)');
  socket.once('close', () => sockets.delete(socket));
});
server.on('request', (req, res) => {
  sockets.set(req.socket, req.url);
  res.once('finish', () => sockets.has(req.socket) && sockets.set(req.socket, req.url + ' (completata)'));
});

async function sample(pages) {
  const pdf = await PDFDocument.create();
  for (let i=0; i<pages; i++) pdf.addPage([320,480]);
  return [...await pdf.save()];
}
before(async () => {
  original = await sample(1);
  draft = await sample(2);
  await new Promise((ok,fail) => {server.once('error',fail);server.listen(0,'127.0.0.1',ok);});
  url = 'http://127.0.0.1:' + server.address().port + '/';
});
after(async () => {
  const open = [...sockets.values()];
  const closed = new Promise(resolve => server.close(resolve));
  // Idle keep-alive connections end with close(); any still busy are logged
  // and then cut, so a stuck browser cannot keep Node running for hours.
  if (open.length) console.log('Connessioni ancora aperte alla chiusura del server: ' + open.join(', '));
  server.closeAllConnections();
  await closed;
});

function trackReads() {
  window.documentReads = [];
  for (const method of ['get','getAll','openCursor']) {
    const native = IDBObjectStore.prototype[method];
    IDBObjectStore.prototype[method] = function(...args) {
      if (this.name === 'documents') window.documentReads.push([method,args[0]]);
      return native.apply(this,args);
    };
  }
}

// Records what the service worker does in this page: registration, each
// state of each worker, controller changes and page errors. A frame
// heartbeat notes pauses in rendering. Times are Date.now() values, so the
// report can place them on the same scale as the test steps.
function trackWorker() {
  const log = window.workerLog = [];
  const note = (...entry) => log.push([Date.now(), ...entry]);
  let last = window.lastFrame = Date.now();
  const tick = () => {
    const now = Date.now();
    if (now - last > 300) note('fotogrammi fermi per ' + (now - last) + ' ms');
    window.lastFrame = last = now;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  document.addEventListener('visibilitychange', () => note('visibilità', document.visibilityState));
  addEventListener('error', event => note('errore', String(event.message)));
  addEventListener('unhandledrejection', event => note('promessa rifiutata', String(event.reason)));
  if (!('serviceWorker' in navigator)) return;
  const watch = (worker, role) => {
    if (!worker || worker.watched) return;
    worker.watched = true;
    note(role, worker.state);
    worker.addEventListener('statechange', () => note('worker', worker.state));
  };
  note('controller all\'avvio', navigator.serviceWorker.controller ? navigator.serviceWorker.controller.state : 'nessuno');
  navigator.serviceWorker.addEventListener('controllerchange', () => note('controllerchange'));
  const register = ServiceWorkerContainer.prototype.register;
  ServiceWorkerContainer.prototype.register = function(...args) {
    note('register');
    const result = register.apply(this, args);
    result.then(registration => {
      note('register risolto');
      watch(registration.installing, 'installing');
      watch(registration.waiting, 'waiting');
      watch(registration.active, 'active');
      registration.addEventListener('updatefound', () => watch(registration.installing, 'installing'));
    }, error => note('register fallito', String(error)));
    return result;
  };
}

// Waits for an active, controlling worker. Fails at once if the worker
// becomes redundant (install failed), and returns the log in either case.
async function workerReady(limit) {
  const container = navigator.serviceWorker;
  const state = async () => {
    const registration = await container.getRegistration();
    return {
      controller: container.controller?.state || null,
      installing: registration?.installing?.state || null,
      waiting: registration?.waiting?.state || null,
      active: registration?.active?.state || null,
      online: navigator.onLine,
      log: window.workerLog || [],
    };
  };
  let failed, expired;
  const redundant = new Promise(resolve => {
    const check = worker => worker?.addEventListener('statechange', () => worker.state === 'redundant' && resolve('worker ridondante: installazione non riuscita'));
    container.getRegistration().then(registration => {
      check(registration?.installing);
      check(registration?.waiting);
      registration?.addEventListener('updatefound', () => check(registration.installing));
    });
  }).then(reason => failed = reason);
  const deadline = new Promise(resolve => expired = setTimeout(resolve, limit)).then(() => failed ||= 'nessun worker attivo dopo ' + limit + ' ms');
  const controlled = container.ready.then(() => container.controller || new Promise(resolve =>
    container.addEventListener('controllerchange', resolve, {once:true})));
  await Promise.race([controlled, redundant, deadline]);
  clearTimeout(expired);
  return {failed: failed || null, ...await state()};
}

async function verify(page, home, engine, step) {
  page.setDefaultTimeout(15000);
  // Start with a v1 database in this temporary profile. The stylesheet is
  // same-origin and does not run the application or open its database.
  await step('pagina neutra', () => page.goto(home + 'style.css'));
  await step('IndexedDB v1 e schede salvate', () => page.evaluate(async ({original,draft,legacyFile}) => {
    await new Promise((ok,fail) => {
      const request = indexedDB.deleteDatabase('pdf-reader-session');
      request.onsuccess = ok;
      request.onerror = () => fail(request.error);
      request.onblocked = () => fail(Error('eliminazione del database bloccata'));
    });
    const db = await new Promise((ok,fail) => {
      const open = indexedDB.open('pdf-reader-session',1);
      open.onupgradeneeded = () => open.result.createObjectStore('documents',{keyPath:'id'});
      open.onsuccess = () => ok(open.result);
      open.onerror = () => fail(open.error);
      open.onblocked = () => fail(Error('apertura del database bloccata'));
    });
    const bytes = Uint8Array.from(original).buffer;
    await new Promise((ok,fail) => {
      const tx = db.transaction('documents','readwrite');
      const store = tx.objectStore('documents');
      store.put({id:'a', name:'attivo.pdf', bytes, draft:Uint8Array.from(draft).buffer, revision:1});
      store.put({id:'b', name:'chiuso.pdf', bytes});
      store.put(legacyFile ? {id:'c', file:new File([bytes],'archivio.pdf')} : {id:'c', name:'archivio.pdf', bytes});
      tx.oncomplete = ok;
      tx.onabort = () => fail(tx.error);
    });
    db.close();
    // Missing name for C and a stale entry for a removed document.
    localStorage.setItem('pdf-reader-tabs', JSON.stringify([['b','chiuso.pdf'],['x','rimosso.pdf'],['a','attivo.pdf']]));
    localStorage.setItem('pdf-reader-active','a');
  },{original,draft,legacyFile:engine !== 'webkit'}));
  const init = '(' + trackReads + ')();(' + trackWorker + ')();';
  if (engine === 'windows') {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Page.enable');
    await cdp.send('Page.addScriptToEvaluateOnNewDocument',{source:init});
  } else await page.addInitScript(init);
  const rendered = () => page.frameLocator('iframe:visible').locator('.page[data-loaded=true] canvas').first().waitFor();
  const reads = () => page.evaluate(() => window.documentReads);
  const tabs = page.getByRole('tab');
  await step('apertura del lettore (aggiornamento a v2)', () => page.goto(home));
  await step('prima pagina di attivo.pdf', rendered);
  assert.deepEqual(await tabs.allTextContents(),['chiuso.pdf','attivo.pdf','archivio.pdf']);
  assert.deepEqual(await reads(),[['get','a']]);
  assert.equal(await page.locator('iframe').count(),1);
  assert.equal(await page.locator('iframe').evaluate(el => el.contentWindow.PDFViewerApplication.pagesCount),2);
  await step('attivazione di archivio.pdf', async () => {
    await page.getByRole('tab',{name:'archivio.pdf'}).click();
    await rendered();
  });
  assert.deepEqual(await reads(),[['get','a'],['get','c']]);
  await step('ritorno ad attivo.pdf', () => page.getByRole('tab',{name:'attivo.pdf'}).click());
  assert.deepEqual(await reads(),[['get','a'],['get','c']]);
  // A tab already loaded is not read again.
  await step('di nuovo archivio.pdf e attivo.pdf', async () => {
    await page.getByRole('tab',{name:'archivio.pdf'}).click();
    await page.getByRole('tab',{name:'attivo.pdf'}).click();
  });
  assert.deepEqual(await reads(),[['get','a'],['get','c']]);
  // A closed tab must not come back. It has no draft, so no confirmation.
  await step('chiusura di chiuso.pdf', async () => {
    await page.getByRole('button',{name:'Chiudi chiuso.pdf'}).click();
    await page.getByRole('tab',{name:'chiuso.pdf'}).waitFor({state:'detached'});
  });
  assert.deepEqual(await tabs.allTextContents(),['attivo.pdf','archivio.pdf']);
  if (engine !== 'windows') {
    const worker = await step('service worker attivo e controller', () => page.evaluate(workerReady, 15000));
    step.worker = worker;
    assert.equal(worker.failed, null, 'Service worker non pronto: ' + JSON.stringify(worker));
    await step('passaggio offline', () => page.context().setOffline(true));
  }
  await page.evaluate(() => localStorage.setItem('pdf-reader-tabs','{'));
  await step('riapertura' + (engine === 'windows' ? '' : ' offline'), () => page.reload());
  await step('prima pagina dopo la riapertura', rendered);
  assert.deepEqual(await tabs.allTextContents(),['attivo.pdf','archivio.pdf']);
  assert.equal(await page.getByRole('tab',{selected:true}).textContent(),'attivo.pdf');
  assert.deepEqual(await reads(),[['get','a']]);
}

// Each step's duration goes to the report. When a step fails or the test
// ends early, the steps done so far and the service worker log are shown.
function timeline(t) {
  const done = [];
  const step = async (label, run) => {
    const begin = Date.now();
    step.current = [label, begin];
    try { return await run(); }
    finally {
      done.push(label + ': da +' + (begin - step.origin) + ' ms, durata ' + (Date.now() - begin) + ' ms');
      step.current = null;
    }
  };
  step.origin = Date.now();
  step.lines = () => [
    ...done,
    ...step.current ? ['in corso: ' + step.current[0] + ' da +' + (step.current[1] - step.origin) + ' ms, ora +' + (Date.now() - step.origin) + ' ms'] : [],
    ...step.worker ? ['service worker: ' + JSON.stringify({...step.worker, log: step.worker.log.map(([time, ...entry]) => [time - step.origin, ...entry])})] : [],
  ];
  step.report = (write = line => t.diagnostic(line)) => step.lines().forEach(write);
  return step;
}

// On failure, checks whether the page still answers and draws frames, and
// collects its service worker log. Each probe has its own short limit.
async function snapshot(page, origin) {
  const probe = (label, run, limit = 3000) => {
    let timer;
    return Promise.race([
      run().then(value => [label, value], error => [label, 'errore: ' + error.message]),
      new Promise(resolve => timer = setTimeout(resolve, limit, [label, 'nessuna risposta entro ' + limit + ' ms'])),
    ]).finally(() => clearTimeout(timer));
  };
  const results = [];
  for (const frame of page.frames()) {
    const name = frame === page.mainFrame() ? 'pagina' : 'scheda ' + frame.url().split('/').pop();
    results.push(await probe(name + ': script', () => frame.evaluate(() => ({
      visibility: document.visibilityState, focus: document.hasFocus(),
      online: navigator.onLine, now: Date.now(), lastFrame: window.lastFrame, log: window.workerLog,
    }))));
    results.push(await probe(name + ': fotogramma', () => frame.evaluate(() => new Promise(resolve =>
      requestAnimationFrame(start => requestAnimationFrame(end => resolve(Math.round(end - start) + ' ms tra due fotogrammi')))))));
  }
  // Show page times as milliseconds from the start of the test.
  const relative = value => {
    if (!value || typeof value !== 'object') return value;
    for (const key of ['now','lastFrame']) if (value[key]) value[key] -= origin;
    value.log = value.log?.map(([time, ...entry]) => [time - origin, ...entry]);
    return value;
  };
  return results.map(([label, value]) => label + ' → ' + JSON.stringify(relative(value)));
}

// Waits for a promise for at most `limit` ms: {done, value} or {done:false}.
async function bounded(promise, limit) {
  let timer;
  const result = await Promise.race([
    promise.then(value => ({done:true, value}), error => ({done:true, error})),
    new Promise(resolve => timer = setTimeout(resolve, limit, {done:false})),
  ]);
  clearTimeout(timer);
  return result;
}

// What is left of the processes started by the browser: name, start time,
// whether Windows reports it as exited, its threads and TCP sockets. Used
// only after a failed close. Windows only.
function processTree(root) {
  if (process.platform !== 'win32') return [];
  const script = `$all = Get-CimInstance Win32_Process; $ids = @(${root});
do { $new = @($all | Where-Object { $ids -contains $_.ParentProcessId -and $ids -notcontains $_.ProcessId } | ForEach-Object ProcessId); $ids += $new } while ($new.Count);
$items = @($all | Where-Object { $ids -contains $_.ProcessId } | ForEach-Object {
  $p = Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue
  [pscustomobject]@{Pid=$_.ProcessId; Name=$_.Name; Start=$_.CreationDate.ToString('HH:mm:ss.fff'); Exited=[bool]$p.HasExited;
    Threads=$p.Threads.Count; Sockets=@(Get-NetTCPConnection -OwningProcess $_.ProcessId -ErrorAction SilentlyContinue).Count} })
ConvertTo-Json -InputObject $items -Compress`;
  try {
    return JSON.parse(require('node:child_process').execFileSync('powershell.exe', ['-NoProfile','-Command',script],
      {encoding:'utf8', windowsHide:true}) || '[]');
  } catch (error) { return [{Name:'elenco dei processi non disponibile: ' + error.message}]; }
}
const describeProcess = item => item.Pid ? item.Name + ' ' + item.Pid + ' (avviato ' + item.Start + ', ' +
  (item.Exited ? 'uscito ma non rilasciato da Windows, ' + item.Threads + ' thread, ' + item.Sockets + ' socket TCP' : 'attivo') + ')' : item.Name;

// Playwright's close() waits until every copy of the browser's pipes is
// closed. On Windows a WebKit child that cannot finish exiting keeps one, so
// close() and kill() never return and Node stays alive. When that happens
// this ends what can be ended by PID, releases our side of the pipes and
// fails with what it observed, instead of hanging.
async function closeBrowser(browserServer, limit = 15000) {
  const child = browserServer.process();
  const begin = Date.now();
  const exited = child.exitCode !== null || child.signalCode !== null ? Promise.resolve() :
    new Promise(resolve => child.once('exit', resolve));
  const closing = browserServer.close();
  const close = await bounded(closing, limit);
  if (close.done && !close.error) return Date.now() - begin;
  const notes = ['close() ' + (close.error ? 'non riuscito: ' + close.error.message : 'senza risposta dopo ' + limit + ' ms')];
  if (child.exitCode === null && child.signalCode === null) {
    notes.push('processo principale ' + child.pid + ' ancora attivo: lo termino con i suoi figli');
    browserServer.kill().catch(() => {});
    notes.push((await bounded(exited, 10000)).done ? 'processo principale terminato' : 'processo principale ancora attivo dopo 10000 ms');
  } else notes.push('processo principale ' + child.pid + ' uscito (codice ' + (child.exitCode ?? child.signalCode) + '), ma le sue pipe restano aperte');
  const left = processTree(child.pid);
  notes.push('processi rimasti: ' + (left.map(describeProcess).join(', ') || 'nessuno'));
  for (const item of left) if (item.Pid && !item.Exited) try { process.kill(item.Pid); } catch {}
  for (const stream of child.stdio) stream?.destroy();
  notes.push((await bounded(closing, 5000)).done ? 'pipe rilasciate, Playwright ha concluso la chiusura' : 'Playwright non ha concluso la chiusura');
  throw Error('Chiusura del browser non riuscita: ' + notes.join(' · '));
}

// Same condition as a WebKit child stuck on exit: the main process ends but
// a child keeps a copy of its stdout, so 'close' never comes. A close that
// waits for 'close', like Playwright's, would hang here.
test('Chiusura con pipe trattenute da un processo rimasto',{timeout:30000,skip:process.platform !== 'win32' && 'solo Windows'},async t => {
  const {spawn} = require('node:child_process');
  const holder = 'process.stdout.write(String(process.pid)); setInterval(() => {}, 1000)';
  const main = spawn(process.execPath, ['-e', 'require("node:child_process").spawn(process.execPath, ["-e", ' + JSON.stringify(holder) + '], {stdio:"inherit", detached:true, windowsHide:true}).unref()'],
    {stdio:['ignore','pipe','pipe','pipe','pipe'], windowsHide:true});
  // Detached, the child leaves Node's job object and outlives the main process.
  const exited = new Promise(resolve => main.once('exit', resolve));
  const held = Number(await new Promise(resolve => main.stdout.once('data', resolve)));
  t.after(() => { try { process.kill(held); } catch {} });
  await exited;
  const closed = new Promise(resolve => main.once('close', resolve));
  // The cause: the main process has exited, yet 'close' does not arrive.
  assert.equal((await bounded(closed, 1000)).done, false, "'close' arrivato senza rilasciare le pipe");
  const fake = {process: () => main, close: () => closed, kill: async () => closed};
  const begin = Date.now();
  await assert.rejects(closeBrowser(fake, 1000), error => {
    assert.match(error.message, /uscito \(codice 0\), ma le sue pipe restano aperte/);
    assert.match(error.message, new RegExp('node.exe ' + held + ' .*attivo'));
    assert.match(error.message, /pipe rilasciate/);
    return true;
  });
  assert.ok(Date.now() - begin < 15000, 'chiusura conclusa in ' + (Date.now() - begin) + ' ms');
  assert.throws(() => process.kill(held, 0), {code:'ESRCH'}, 'il processo rimasto è terminato per PID');
});

for (const engine of (process.env.PDF_TEST_ENGINES || 'msedge').split(',')) {
  test('Ripristino differito · '+engine,{timeout:60000},async t => {
    const type = {firefox,webkit}[engine] || chromium;
    const step = timeline(t);
    const browserServer = await step('avvio del browser', () => type.launchServer(type === chromium ? {channel:engine} : {}));
    let browser, page;
    // node:test aborts t.signal when the test times out, but leaves a pending
    // step running. Print where it stopped, then kill only this browser so
    // the file can finish instead of keeping Node alive.
    let finished = false;
    t.signal.addEventListener('abort', async () => {
      if (finished) return;
      const write = line => console.error('[' + engine + ' scaduto] ' + line);
      step.report(write);
      if (page) (await snapshot(page, step.origin)).forEach(write);
      await closeBrowser(browserServer, 5000).then(() => write('browser chiuso'), error => write(error.message));
    }, {once:true});
    try {
      browser = await type.connect(browserServer.wsEndpoint());
      page = await browser.newPage();
      await verify(page,url,engine,step);
    } catch (error) {
      finished = true;
      step.report();
      if (page) for (const line of await snapshot(page, step.origin)) t.diagnostic(line);
      await closeBrowser(browserServer).catch(close => t.diagnostic(close.message));
      throw error;
    }
    let closing;
    try { closing = await step('chiusura del browser', () => closeBrowser(browserServer)); }
    catch (error) {
      step.report();
      throw Error('Tutti i passaggi del lettore sono riusciti. ' + error.message);
    }
    finally { finished = true; }
    t.diagnostic('chiusura del browser ' + closing + ' ms');
    step.report();
  });
}
if (process.env.PDF_TEST_DESKTOP) test('Ripristino differito · Windows x64',{timeout:60000},async t => {
  const profile = await fs.mkdtemp(path.join(os.tmpdir(),'pdf-session-windows-'));
  const options = {executablePath:path.resolve('release/PDF Reader-win-'+process.arch+'/PDF Reader.exe'),args:['--user-data-dir='+profile]};
  const step = timeline(t);
  let app = await step('avvio di Windows', () => _electron.launch(options));
  t.after(async () => {await app.close();await fs.rm(profile,{recursive:true,force:true,maxRetries:3});});
  try {
    await verify(await app.firstWindow(),'reader://local/','windows',step);
    await step('chiusura di Windows', () => app.close());
    app = await step('riavvio di Windows', () => _electron.launch(options));
    const page = await app.firstWindow();
    await step('prima pagina dopo il riavvio', () => page.frameLocator('iframe:visible').locator('.page[data-loaded=true] canvas').first().waitFor());
    assert.deepEqual(await page.getByRole('tab').allTextContents(),['attivo.pdf','archivio.pdf']);
    assert.equal(await page.getByRole('tab',{selected:true}).textContent(),'attivo.pdf');
    assert.equal(await page.locator('iframe').count(),1);
  } finally { step.report(); }
});

// Dopo un arresto improvviso i processi rimasti tengono bloccato l'archivio
// per qualche istante: le prime aperture di IndexedDB falliscono.
async function savedPdf(page, home) {
  await page.goto(home);
  await page.waitForFunction(() => typeof document.querySelector('#files')?.onchange === 'function');
  await addPdf(page,'salvato.pdf');
}
async function addPdf(page, name) {
  await page.locator('#files').setInputFiles({name,mimeType:'application/pdf',buffer:Buffer.from(original)});
  await page.locator('iframe[title="'+name+'"]').contentFrame().locator('.page[data-loaded=true] canvas').first().waitFor();
  await page.waitForFunction(async name => (await import('./session.js')).documentNames().then(names => [...names.values()].includes(name)),name);
}
for (const engine of (process.env.PDF_TEST_ENGINES || 'msedge').split(',')) {
  test('Archivio bloccato all\'avvio · '+engine,{timeout:60000},async t => {
    const type = {firefox,webkit}[engine] || chromium;
    const browser = await type.launch(type === chromium ? {channel:engine} : {});
    t.after(() => browser.close());
    const context = await browser.newContext({serviceWorkers:'block'});
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    await savedPdf(page,url);
    await page.addInitScript(() => {
      if (window !== top) return;
      const open = IDBFactory.prototype.open;
      window.failures = 0;
      IDBFactory.prototype.open = function(...args) {
        const {name,times} = JSON.parse(sessionStorage.getItem('guasto')) || {times:0};
        if (failures >= times) return open.apply(this,args);
        failures++;
        const request = {error:new DOMException('Internal error opening backing store',name)};
        setTimeout(() => request.onerror());
        return request;
      };
    });
    const reopen = async guasto => {
      await page.evaluate(guasto => sessionStorage.setItem('guasto',JSON.stringify(guasto)),guasto);
      await page.reload();
    };
    await reopen({name:'UnknownError',times:3});
    await page.getByRole('tab',{name:'salvato.pdf'}).waitFor();
    assert.equal(await page.evaluate(() => failures),3);
    assert.equal(await page.locator('#message').textContent(),'');
    await addPdf(page,'nuovo.pdf');
    await reopen({times:0});
    await page.getByRole('tab',{name:'nuovo.pdf'}).waitFor();
    assert.deepEqual(await page.getByRole('tab').allTextContents(),['salvato.pdf','nuovo.pdf']);
    // Un errore definitivo viene segnalato al primo tentativo.
    await reopen({name:'InvalidStateError',times:1});
    await page.waitForFunction(() => document.getElementById('message').textContent.startsWith('La sessione locale non è disponibile'));
    // L'archivio torna leggibile: i nuovi documenti vengono salvati comunque.
    await addPdf(page,'dopo.pdf');
    // Se l'archivio resta illeggibile, dopo l'attesa iniziale ogni operazione
    // prova una volta sola: chiudere una scheda non attende altri 10 secondi.
    await reopen({name:'UnknownError',times:1e9});
    await page.waitForFunction(() => document.getElementById('message').textContent.startsWith('La sessione locale non è disponibile'));
    assert.equal(await page.evaluate(async () => {
      const before = failures;
      await (await import('./session.js')).documentNames().catch(() => {});
      return failures - before;
    }),1);
  });
}
if (process.env.PDF_TEST_DESKTOP) test('Archivio bloccato all\'avvio · Windows x64',{timeout:60000},async t => {
  const profile = await fs.mkdtemp(path.join(os.tmpdir(),'pdf-session-lock-'));
  const options = {executablePath:path.resolve('release/PDF Reader-win-'+process.arch+'/PDF Reader.exe'),args:['--user-data-dir='+profile],
    env:{...process.env,PDF_TEST_BACKGROUND:'1'}};
  let app = await _electron.launch(options), lock;
  t.after(async () => {lock?.kill();await app.close();await fs.rm(profile,{recursive:true,force:true,maxRetries:5});});
  await savedPdf(await app.firstWindow(),'reader://local/');
  await app.close();
  // Lo stesso file che i processi figli tengono bloccato dopo l'arresto del
  // principale. Node non apre file in uso esclusivo: lo fa PowerShell.
  const file = path.join(profile,'IndexedDB','reader_local_0.indexeddb.leveldb','LOCK');
  lock = require('node:child_process').spawn('powershell.exe',['-NoProfile','-NonInteractive','-Command',
    "$f = [IO.File]::Open('"+file.replaceAll("'","''")+"','Open','ReadWrite','None'); 'bloccato'; [Console]::In.ReadLine() | Out-Null; $f.Close()"],
  {cwd:os.tmpdir(),windowsHide:true,stdio:['pipe','pipe','inherit']});
  assert.match(String(await new Promise((ok,fail) => {lock.stdout.once('data',ok);lock.once('exit',fail);})),/bloccato/);
  app = await _electron.launch(options);
  const page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  await page.waitForFunction(() => typeof document.querySelector('#files')?.onchange === 'function');
  // Le aperture sono servite in ordine: quando fallisce questa, è fallita
  // anche quella dell'app.
  const failure = await page.evaluate(() => new Promise(resolve => {
    const request = indexedDB.open('pdf-reader-session');
    request.onsuccess = () => {request.result.close();resolve('aperto');};
    request.onerror = () => resolve(request.error.name);
  }));
  assert.equal(failure,'UnknownError','il blocco del file impedisce davvero l\'apertura');
  assert.equal(await page.getByRole('tab').count(),0);
  lock.stdin.end('\n');
  await page.getByRole('tab',{name:'salvato.pdf'}).waitFor();
  await addPdf(page,'nuovo.pdf');
});
