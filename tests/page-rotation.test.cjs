const {test,before,after} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {spawn} = require('node:child_process');
const {pathToFileURL} = require('node:url');
const {PDFDocument,PDFName,PDFArray,PDFDict,StandardFonts,degrees} = require('pdf-lib');
process.env.PLAYWRIGHT_BROWSERS_PATH ||= path.resolve('.browsers');
const {chromium,firefox,webkit,_electron} = require('playwright-core');
const port = process.env.PDF_ROTATION_TEST_PORT || '9427';
const url = 'http://127.0.0.1:' + port;
const PEN = '#d02090', PEN_RGB = [208,32,144];
const STYLE = {ink:{color:PEN, thickness:3, opacity:1}};
// Pagine di formato diverso; la terza è già ruotata nel file (/Rotate 90).
const SIZES = [[595,842,0],[842,595,0],[612,792,90],[420,595,0]];
// Annotazione già presente nel file (pagina 3, in basso a destra) e rettangolo disegnato
// nell'app sulla pagina 1 con la vista ruotata: coordinate della pagina non ruotata.
const RED_BOX = [480,40,580,120];
const DRAWN = {from:[380,120], to:[540,220]};
let server, sample, other;

// Ogni pagina ha un quadrato nero in alto a sinistra (pagina non ruotata) per riconoscerne
// l'orientamento sul disegno.
async function fixture(title) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const [i, [w, h, r]] of SIZES.entries()) {
    const page = doc.addPage([w,h]);
    page.drawRectangle({x:20, y:h - 60, width:40, height:40});
    page.drawText(`${title} ${i + 1}`, {x:80, y:h - 50, size:20, font});
    if (r) page.setRotation(degrees(r));
  }
  const page = doc.getPage(2), [x1, y1, x2, y2] = RED_BOX;
  const ap = doc.context.stream(`1 0 0 rg 0 0 ${x2 - x1} ${y2 - y1} re f`, {Type:'XObject', Subtype:'Form', BBox:[0, 0, x2 - x1, y2 - y1]});
  const annot = doc.context.obj({Type:'Annot', Subtype:'Square', Rect:RED_BOX, C:[1,0,0], IC:[1,0,0], F:4, AP:{N:doc.context.register(ap)}});
  page.node.set(PDFName.of('Annots'), doc.context.obj([doc.context.register(annot)]));
  return Buffer.from(await doc.save());
}

before(async () => {
  sample = await fixture('Rotazione');
  other = await fixture('Altra');
  server = spawn(process.execPath,['serve.cjs'],{env:{...process.env,PORT:port},windowsHide:true});
  await new Promise((resolve,reject) => {server.stdout.once('data',resolve);server.once('exit',reject);server.once('error',reject);});
});
after(() => server?.kill());

test('Rotazione: angoli e rotazioni delle voci', async () => {
  const {rotationLabel} = await import(pathToFileURL(path.resolve('web/page-rotation.js')).href);
  const {normalizeAngle, turn, carryTurns, move, duplicate} = await import(pathToFileURL(path.resolve('web/page-order.js')).href);
  assert.equal(rotationLabel(0), 'Vista con l\'orientamento del file');
  assert.equal(rotationLabel(-90), 'Vista ruotata di 270°');
  assert.equal(rotationLabel(450), 'Vista ruotata di 90°');
  assert.deepEqual([-90, 0, 360, 450, -450].map(normalizeAngle), [270, 0, 0, 90, 270]);
  assert.deepEqual(turn([0, 90, 0], 1, 90), [0, 180, 0]);
  assert.deepEqual(turn([0, 0], 0, -90), [270, 0]);
  // Le rotazioni seguono le voci negli spostamenti e nei duplicati…
  assert.deepEqual(move([90, 0, 180], 2, 0), [180, 90, 0]);
  assert.deepEqual(duplicate([90, 0], 0), [90, 90, 0]);
  // …e quando l'ordine si scrive nel campo di testo.
  assert.deepEqual(carryTurns([0, 1, 2, 3], [90, 0, 270, 0], [3, 0, 1, 2]), [0, 90, 0, 270]);
  assert.deepEqual(carryTurns([0, 0, 1], [90, 180, 0], [0, 1, 0, 0]), [90, 0, 180, 0]);
});

// Pagine del PDF esportato, lette con pdf-lib: formato, rotazione e annotazioni.
async function pagesOf(bytes) {
  const doc = await PDFDocument.load(bytes);
  return doc.getPages().map(page => ({
    size: [page.getWidth(), page.getHeight()],
    rotation: page.getRotation().angle,
    annots: (page.node.lookupMaybe(PDFName.of('Annots'), PDFArray)?.asArray() || []).map(ref => {
      const dict = doc.context.lookup(ref, PDFDict);
      return {type: dict.lookup(PDFName.of('Subtype')).asString().slice(1), rect: dict.lookup(PDFName.of('Rect'), PDFArray).asArray().map(n => n.asNumber())};
    }),
  }));
}
const near = (a, b, label, tolerance) => {
  assert.equal(a?.length, b.length, `${label}: ${a} invece di ${b}`);
  a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) <= tolerance, `${label}: ${a.map(n => +n.toFixed(2))} invece di ${b}`));
};
// Punto della pagina non ruotata (punti PDF) → posizione relativa (0…1, origine in alto a
// sinistra) sulla pagina mostrata con la rotazione `r` in senso orario. Indipendente da PDF.js.
function shown([x, y], [w, h], r) {
  const u = x / w, v = 1 - y / h;
  return {0:[u, v], 90:[1 - v, u], 180:[1 - u, 1 - v], 270:[v, 1 - u]}[r];
}

const engines = (process.env.PDF_TEST_ENGINES || 'msedge').split(',');
if (process.env.PDF_TEST_DESKTOP) engines.push('windows');
for (const engine of engines) {
  test('Rotazione pagine: ' + engine, {timeout:300000}, async t => {
    const desktop = engine === 'windows';
    const type = {firefox,webkit}[engine] || chromium;
    const profile = await fs.mkdtemp(path.join(os.tmpdir(),'pdf-rotation-' + engine + '-'));
    const session = desktop
      ? await _electron.launch({executablePath:path.resolve('release/PDF Reader-win-'+process.arch+'/PDF Reader.exe'),args:['--user-data-dir='+profile]})
      : await type.launchPersistentContext(profile,{headless:true,acceptDownloads:true,viewport:{width:1100,height:800},...(type === chromium ? {channel:engine} : {})});
    const removeProfile = () => fs.rm(profile,{recursive:true,force:true,maxRetries:10,retryDelay:200}).catch(() => {});
    t.after(async () => {
      if (!desktop) return session.close().catch(() => {}).then(removeProfile);
      // Chiude anche i processi figli di Electron (tengono bloccato il profilo).
      const pid = session.process().pid;
      await session.evaluate(({app}) => { setImmediate(() => app.exit(0)); }).catch(() => {});
      await new Promise(resolve => setTimeout(resolve, 1000));
      await new Promise(resolve => spawn('taskkill', ['/F', '/T', '/PID', String(pid)], {windowsHide:true}).once('exit', resolve));
      await removeProfile();
    });
    const errors = [];
    const page = desktop ? await session.firstWindow() : session.pages()[0] || await session.newPage();
    if (desktop) await page.setViewportSize({width:1100,height:800});
    page.setDefaultTimeout(15000);
    page.on('pageerror', err => errors.push({message:err.message,stack:err.stack?.slice(0,1000)}));
    const ready = () => page.waitForFunction(() => typeof document.querySelector('#files')?.onchange === 'function');
    const seedStyle = style => localStorage.setItem('pdf-reader-annotation-style', JSON.stringify(style));
    if (desktop) {
      await ready();
      await page.evaluate(seedStyle, STYLE);
      await page.reload();
    } else {
      // Seed the first navigation without aborting an in-flight sw.js install.
      await page.addInitScript(seedStyle, STYLE);
      await page.goto(url);
    }
    await ready();

    const frameOf = async name => {
      const frame = await (await page.locator(`iframe[title="${name}.pdf"]`).elementHandle()).contentFrame();
      await frame.locator('.page[data-loaded="true"] canvas').first().waitFor({timeout:30000});
      await frame.locator('#readerRotateCw').waitFor();
      return frame;
    };
    const open = async (name, buffer) => {
      await page.locator('#files').setInputFiles({name:name + '.pdf',mimeType:'application/pdf',buffer});
      return frameOf(name);
    };
    const select = name => page.locator('#tabs [role="tab"]', {hasText:name + '.pdf'}).click();
    const rotation = frame => frame.evaluate(() => PDFViewerApplication.pdfViewer.pagesRotation);
    const expectRotation = (frame, angle) => frame.waitForFunction(a => PDFViewerApplication.pdfViewer.pagesRotation === a, angle, {timeout:5000});
    const bytesOf = (frame, call) => frame.evaluate(async call => {
      const bytes = await PDFViewerApplication.pdfDocument[call]();
      let text = '';
      for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return btoa(text);
    }, call).then(text => Buffer.from(text, 'base64'));
    // Copia da «Organizza pagine». In Electron un download aprirebbe la finestra «Salva con
    // nome»: lì il collegamento creato dall'app viene letto direttamente.
    const exportCopy = async () => {
      if (!desktop) {
        const download = page.waitForEvent('download', {timeout:15000});
        await page.getByText('Esporta copia', {exact:true}).click();
        return fs.readFile(await (await download).path());
      }
      await page.evaluate(() => {
        window.__copy = new Promise(resolve => {
          const click = HTMLAnchorElement.prototype.click;
          HTMLAnchorElement.prototype.click = function () {
            HTMLAnchorElement.prototype.click = click;
            fetch(this.href).then(r => r.arrayBuffer()).then(b => {
              let text = '';
              const bytes = new Uint8Array(b);
              for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
              resolve(btoa(text));
            });
          };
        });
      });
      await page.getByText('Esporta copia', {exact:true}).click();
      return Buffer.from(await page.evaluate(() => window.__copy), 'base64');
    };
    const manage = async () => {
      await page.locator('#manage').click();
      await page.locator('#pageList li').first().waitFor();
    };
    const items = () => page.locator('#pageList li');

    let frame, copied;
    await t.test('vista di lettura: pulsanti e tasti nei due sensi', async () => {
      frame = await open('rotazione', sample);
      assert.equal(await rotation(frame), 0);
      const first = () => frame.locator('.page').first().evaluate(div => div.clientWidth > div.clientHeight ? 'orizzontale' : 'verticale');
      assert.equal(await first(), 'verticale');
      await frame.locator('#readerRotateCw').click();
      await expectRotation(frame, 90);
      assert.equal(await first(), 'orizzontale');
      assert.equal(await frame.locator('#readerRotationStatus').textContent(), 'Vista ruotata di 90°');
      await frame.locator('#readerRotateCcw').click();
      await frame.locator('#readerRotateCcw').click();
      await expectRotation(frame, 270);
      // Tasti di PDF.js: R in senso orario, Maiusc+R antiorario.
      await frame.locator('#viewerContainer').click({position:{x:5, y:5}});
      await page.keyboard.press('r');
      await expectRotation(frame, 0);
      await page.keyboard.press('Shift+R');
      await expectRotation(frame, 270);
      await frame.locator('#readerRotateCw').click();
      await frame.locator('#readerRotateCw').click();
      await expectRotation(frame, 90);
      assert.equal(await frame.locator('#readerRotation').getAttribute('data-rotation'), '90');
    });

    await t.test('la rotazione di lettura lascia intatto il file', async () => {
      assert.equal(await rotation(frame), 90);
      assert.ok(Buffer.compare(await bytesOf(frame, 'getData'), sample) === 0, 'dati del documento cambiati');
      assert.equal(await frame.evaluate(() => PDFViewerApplication.pdfDocument.annotationStorage.size), 0);
      if (!desktop) {
        const download = page.waitForEvent('download', {timeout:15000});
        await frame.locator('#downloadButton').click();
        assert.ok(Buffer.compare(await fs.readFile(await (await download).path()), sample) === 0, 'il download non è il file originale');
      }
      // Copia senza scelte: ogni pagina conserva la rotazione del file.
      await manage();
      const copy = await pagesOf(await exportCopy());
      assert.deepEqual(copy.map(p => p.rotation), SIZES.map(s => s[2]));
      assert.deepEqual(copy.map(p => p.size), SIZES.map(s => s.slice(0, 2)));
    });

    let second;
    await t.test('due schede: ognuna con il suo orientamento', async () => {
      second = await open('altra', other);
      assert.equal(await rotation(second), 0, 'la nuova scheda parte dall\'orientamento del file');
      await second.locator('#readerRotateCcw').click();
      await expectRotation(second, 270);
      await select('rotazione');
      assert.equal(await rotation(frame), 90);
      assert.equal(await frame.locator('#readerRotation').getAttribute('data-rotation'), '90');
      await frame.locator('#readerRotateCw').click();
      await expectRotation(frame, 180);
      await select('altra');
      assert.equal(await rotation(second), 270);
      await select('rotazione');
      await frame.locator('#readerRotateCcw').click();
      await expectRotation(frame, 90);
    });

    await t.test('annotazione disegnata con la vista ruotata', async () => {
      // Punto PDF della pagina 1 → schermo (tiene conto di zoom e rotazione della vista).
      const at = async ([x, y]) => {
        const box = await page.locator('iframe[title="rotazione.pdf"]').boundingBox();
        const [px, py] = await frame.evaluate(([x, y]) => {
          const view = PDFViewerApplication.pdfViewer.getPageView(0), div = view.div;
          div.scrollIntoView({block:'start'});
          const r = div.getBoundingClientRect(), k = view.viewport.width / div.clientWidth;
          const [vx, vy] = view.viewport.convertToViewportPoint(x, y);
          return [r.left + div.clientLeft + vx / k, r.top + div.clientTop + vy / k];
        }, [x, y]);
        return [box.x + px, box.y + py];
      };
      await frame.evaluate(() => { PDFViewerApplication.pdfViewer.currentScaleValue = '0.8'; });
      await frame.waitForFunction(() => PDFViewerApplication.pdfViewer.currentScale === 0.8);
      await frame.locator('#editorShapesButton').click();
      await frame.locator('#editorShape-rectangle').click();
      const a = await at(DRAWN.from), b = await at(DRAWN.to);
      await page.mouse.move(...a);
      await page.mouse.down();
      await page.mouse.move(...b, {steps:6});
      await page.mouse.up();
      await frame.waitForFunction(() => PDFViewerApplication.pdfDocument.annotationStorage.size === 1);
      await page.keyboard.press('Escape');
    });

    await t.test('Organizza: rotazione di pagine non contigue, ordine e copia', async () => {
      await manage();
      assert.equal(await items().count(), 4);
      // Pagina 1 a destra, pagina 3 (già ruotata nel file) a sinistra: torna dritta.
      await items().nth(0).locator('[data-action=cw]').click();
      await items().nth(2).locator('[data-action=ccw]').focus();
      await page.keyboard.press('Shift+R'); // stesso effetto del pulsante ↺
      assert.deepEqual(await items().evaluateAll(list => list.map(li => li.dataset.turn)), ['90', '0', '270', '0']);
      assert.match(await page.locator('#pageListStatus').textContent(), /Pagina 3 ruotata di 270°/);
      // Ordine scritto nel campo: le rotazioni seguono le pagine.
      await page.locator('#range').fill('4, 1-3');
      assert.deepEqual(await items().evaluateAll(list => list.map(li => li.querySelector('span').textContent + ':' + li.dataset.turn)), ['4:0', '1:90', '2:0', '3:270']);
      const bytes = await exportCopy();
      const copy = await pagesOf(bytes);
      assert.equal(copy.length, 4);
      assert.deepEqual(copy.map(p => p.size), [SIZES[3], SIZES[0], SIZES[1], SIZES[2]].map(s => s.slice(0, 2)));
      assert.deepEqual(copy.map(p => p.rotation), [0, 90, 0, 0]);
      assert.deepEqual(copy.map(p => p.annots.map(a => a.type)), [[], ['Square'], [], ['Square']]);
      near(copy[3].annots[0].rect, RED_BOX, 'annotazione del file', 0.01);
      const [x1, y1] = DRAWN.from, [x2, y2] = DRAWN.to;
      // /Rect: il rettangolo disegnato più il margine del tratto (PDF.js ne aggiunge qualche
      // punto); il puntatore si ferma al pixel intero (1 pixel = 1,25 punti a zoom 80 %).
      near(copy[1].annots[0].rect, [x1, y1, x2, y2], 'rettangolo disegnato', 6.5);
      // Il file aperto nella scheda resta quello di prima.
      assert.ok(Buffer.compare(await bytesOf(frame, 'getData'), sample) === 0);
      copied = bytes;
    });

    await t.test('copia riaperta: orientamento, ordine e annotazioni al loro posto', async () => {
        const bytes = copied, [x1, y1] = DRAWN.from, [, y2] = DRAWN.to;
        const reopened = await open('copia', bytes);
        assert.equal(await reopened.evaluate(() => PDFViewerApplication.pdfDocument.numPages), 4);
        assert.equal(await rotation(reopened), 0);
        // Disegno di ogni pagina con la sua rotazione: il quadrato nero e le annotazioni
        // devono cadere dove li porta la rotazione attesa.
        const order = [3, 0, 1, 2], angles = [0, 90, 0, 0];
        const checks = order.map((source, i) => {
          const [w, h] = SIZES[source], r = angles[i];
          const points = [{at:shown([40, h - 40], [w, h], r), color:[0, 0, 0], what:'quadrato nero'}];
          if (source === 2) points.push({at:shown([530, 80], [w, h], r), color:[255, 0, 0], what:'annotazione rossa'});
          if (source === 0) points.push({at:shown([x1, (y1 + y2) / 2], [w, h], r), color:PEN_RGB, what:'rettangolo disegnato'});
          return {n:i + 1, points};
        });
        const probe = await reopened.evaluate(async checks => {
          const out = [];
          for (const {n, points} of checks) {
            const page = await PDFViewerApplication.pdfDocument.getPage(n);
            const viewport = page.getViewport({scale:1});
            const canvas = document.createElement('canvas');
            canvas.width = Math.round(viewport.width); canvas.height = Math.round(viewport.height);
            const ctx = canvas.getContext('2d');
            await page.render({canvasContext:ctx, canvas, viewport}).promise;
            const {data} = ctx.getImageData(0, 0, canvas.width, canvas.height);
            for (const {at:[u, v], color, what} of points) {
              const cx = Math.round(u * canvas.width), cy = Math.round(v * canvas.height);
              let hit = false;
              for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
                const i = ((cy + dy) * canvas.width + cx + dx) * 4;
                if (color.every((c, k) => Math.abs(data[i + k] - c) < 50)) hit = true;
              }
              out.push({n, what, hit, landscape:canvas.width > canvas.height});
            }
          }
          return out;
        }, checks);
        for (const p of probe) assert.ok(p.hit, `pagina ${p.n}: ${p.what} non è dove lo porta la rotazione`);
        // Formato mostrato: 1 verticale, 2 (A4 ruotata a destra) orizzontale, 3 orizzontale, 4 verticale.
        const shape = [...new Map(probe.map(p => [p.n, p.landscape])).values()];
        assert.deepEqual(shape, [false, true, true, false]);
    });

    if (!desktop) await t.test('funziona offline dopo la build', async () => {
      // A failed installation leaves serviceWorker.ready pending forever.
      // Wait for this page to be controlled before disconnecting instead.
      await page.waitForFunction(() => navigator.serviceWorker.controller?.state === 'activated',
        undefined, {timeout:30000}).catch(async cause => {
        const status = await page.evaluate(() => ({
          controller:navigator.serviceWorker.controller?.state ?? 'assente',
          notice:document.querySelector('[role=status]')?.textContent,
        }));
        throw new Error('Preparazione offline incompleta ' + JSON.stringify(status), {cause});
      });
      await page.addInitScript(() => {
        window.workerRegistrations = 0;
        const register = navigator.serviceWorker.register.bind(navigator.serviceWorker);
        navigator.serviceWorker.register = (...args) => {
          window.workerRegistrations++;
          return register(...args);
        };
      });
      await session.setOffline(true);
      await page.reload();
      await ready();
      const offline = await open('offline', await fixture('Offline'));
      await offline.locator('#readerRotateCw').click();
      await expectRotation(offline, 90);
      await manage();
      await items().nth(1).locator('[data-action=cw]').click();
      assert.deepEqual((await pagesOf(await exportCopy())).map(p => p.rotation), [0, 90, 90, 0]);
      assert.equal(await page.evaluate(() => window.workerRegistrations), 0);
      await session.setOffline(false);
    });
    assert.deepEqual(errors, []);
  });
}
