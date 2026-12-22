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
const port = process.env.PDF_SHAPES_TEST_PORT || '9426';
const url = 'http://127.0.0.1:' + port;
// Stile della penna già ricordato (compito 04): le forme lo riusano.
const PEN = '#d02090', WIDTH = 3;
const STYLE = {ink:{color:PEN, thickness:WIDTH, opacity:1}};
// Forme attese, in punti PDF. «from»/«to» sono i punti del gesto (anche nel verso opposto).
const P1 = {
  arrow: {from:[90,700], to:[300,620]},
  rectangle: {from:[520,760], to:[360,660], box:[360,660,520,760]},
  ellipse: {from:[90,600], to:[280,500], box:[90,500,280,600]},
  polygonA: [[330,600],[480,620],[520,520],[380,480]],
  polygonC: [[100,450],[250,470],[180,380]],
  touchArrow: {from:[300,400], to:[520,360]},
  penTriangle: [[60,430],[170,370],[60,360]],
};
// Pagina 2 (/Rotate 90) a zoom 200 %: 1 punto = 2,67 pixel, la parte visibile è x < 240, y < 400.
const P2 = {
  arrow: {from:[40,60], to:[200,300]},
  rectangle: {from:[60,310], to:[150,370], box:[60,310,150,370]},
};
let server, sample, other;

async function fixture(pages) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < pages; i++) {
    const page = doc.addPage([600,800]);
    page.drawText('Pagina ' + (i + 1), {x:60, y:770, size:14, font});
    if (i === 1) page.setRotation(degrees(90));
  }
  return Buffer.from(await doc.save());
}

// Attende che nessun processo usi più il profilo (i processi figli di Electron tengono
// bloccato l'archivio IndexedDB finché non terminano).
async function waitGone(profile) {
  const name = path.basename(profile);
  for (let i = 0; i < 50; i++) {
    const out = await new Promise(resolve => {
      let text = '';
      const ps = spawn('powershell', ['-NoProfile', '-Command', `(Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*${name}*' }).Count`], {windowsHide:true});
      ps.stdout.on('data', chunk => { text += chunk; });
      ps.once('exit', () => resolve(text.trim()));
    });
    if (out === '' || out === '0') return;
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  throw new Error('processi dell\'app ancora attivi dopo l\'arresto');
}

before(async () => {
  sample = await fixture(2);
  other = await fixture(1);
  server = spawn(process.execPath,['serve.cjs'],{env:{...process.env,PORT:port},windowsHide:true});
  await new Promise((resolve,reject) => {server.stdout.once('data',resolve);server.once('exit',reject);server.once('error',reject);});
});
after(() => server?.kill());

test('Forme: tracciati, punta della freccia e riscrittura del PDF', async () => {
  const {shapePaths, arrowHead, constrain, reshape, marker} = await import(pathToFileURL(path.resolve('web/shapes.js')).href);
  const near = (a, b, label, tolerance = 1e-3) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) <= tolerance, `${label}: ${a} invece di ${b}`));
  // Punta: due segmenti uguali che partono dalla punta, simmetrici rispetto all'asta.
  const [l, tip, r] = arrowHead([0,0], [100,0], 2);
  near(tip, [100,0], 'punta');
  near([l[0], r[0]], [l[0], l[0]], 'punta simmetrica');
  near([l[1], r[1]], [l[1], -l[1]], 'punta simmetrica');
  assert.ok(l[0] < 100 && l[0] > 85);
  // Rettangolo nel verso opposto: stessi angoli; riquadro con metà spessore di margine.
  const rect = shapePaths('rectangle', [[50,80],[10,20]], 4);
  near(Array.from(rect.points[0]), [50,80, 10,80, 10,20, 50,20, 50,80], 'rettangolo');
  near(rect.rect, [8,18,52,82], 'riquadro');
  // Ellisse: quattro curve, estremi sui lati del riquadro.
  const e = shapePaths('ellipse', [[0,0],[100,50]], 2);
  assert.equal(e.lines[0].length, 6 + 4 * 6);
  near(Array.from(e.points[0]), [100,25, 50,50, 0,25, 50,0, 100,25], 'ellisse');
  // Poligono chiuso: il primo vertice ripetuto in fondo.
  const p = shapePaths('polygon', [[0,0],[10,0],[5,8]], 1);
  near(Array.from(p.points[0]), [0,0, 10,0, 5,8, 0,0], 'poligono');
  assert.ok(Number.isNaN(p.lines[0][0]));
  // Freccia: asta e punta, due tracciati.
  const a = shapePaths('arrow', [[0,0],[100,0]], 2);
  assert.equal(a.points.length, 2);
  near(Array.from(a.points[0]), [0,0,100,0], 'asta');
  // Maiusc: angoli di 15° e lati uguali.
  near(constrain('arrow', [0,0], [100,8]), [Math.hypot(100,8), 0], 'angolo', 1e-6);
  near(constrain('rectangle', [0,0], [-30,10]), [-30,30], 'quadrato');

  // Riscrittura: stesso numero di byte, sottotipo e voci standard, niente /InkList né /T.
  const dict = kind => `<< /Type /Annot /Subtype /Ink /CreationDate (D:20261210) /Rect [1 2 3 4] /InkList [[10 20 30 40] [5 6 30 40 7 8]] /F 4 /Rotate 0 /T (${marker(kind)}) /BS << /W 2>> /C [1 0 0] /CA 1 /AP << /N 12 0 R>>>>`;
  const polygon = `<< /Type /Annot /Subtype /Ink /Rect [1 2 3 4] /InkList [[1 1 9 1 5 7 1 1]] /F 4 /T (${marker('polygon')}) /AP << /N 13 0 R>>>>`;
  const source = `%PDF-1.7\n5 0 obj\n${dict('arrow')}\nendobj\n6 0 obj\n${dict('rectangle')}\nendobj\n7 0 obj\n${polygon}\nendobj\n8 0 obj\n${dict('ellipse')}\nendobj\n9 0 obj\n<< /Type /Annot /Subtype /Ink /InkList [[1 2 3 4]] /T (Mario) >>\nendobj\n`;
  const bytes = new TextEncoder().encode(source);
  const text = new TextDecoder('latin1').decode(reshape(bytes));
  assert.equal(text.length, source.length);
  for (const n of [5,6,7,8,9]) assert.equal(text.indexOf(`${n} 0 obj`), source.indexOf(`${n} 0 obj`), 'posizioni degli oggetti invariate');
  const objects = text.split('endobj');
  assert.match(objects[0], /\/Subtype \/Line \/L \[10 20 30 40\] \/LE \[\/None \/OpenArrow\]/);
  assert.match(objects[1], /\/Subtype \/Square /);
  assert.match(objects[2], /\/Subtype \/Polygon \/Vertices \[1 1 9 1 5 7\]/);
  assert.match(objects[3], /\/Subtype \/Circle /);
  for (const object of objects.slice(0, 4)) {
    assert.doesNotMatch(object, /InkList|PDFReader|\/T /);
    assert.match(object, /\/BS << \/W 2>> \/C \[1 0 0\] \/CA 1 \/AP << \/N 12 0 R>> *>>|\/AP << \/N 13 0 R>> *>>/);
  }
  assert.match(objects[4], /\/Subtype \/Ink \/InkList \[\[1 2 3 4\]\] \/T \(Mario\)/, 'le annotazioni Ink dell\'utente restano Ink');
});

// Annotazioni di ogni pagina del PDF, lette con pdf-lib.
async function annotations(bytes) {
  const doc = await PDFDocument.load(bytes);
  const numbers = (dict, key) => dict.lookupMaybe(PDFName.of(key), PDFArray)?.asArray().map(n => n.asNumber());
  return doc.getPages().map(page => (page.node.lookupMaybe(PDFName.of('Annots'), PDFArray)?.asArray() || [])
    .map(ref => doc.context.lookup(ref, PDFDict))
    .map(dict => ({
      type: dict.lookup(PDFName.of('Subtype')).asString().slice(1),
      rect: numbers(dict, 'Rect'),
      line: numbers(dict, 'L'),
      ends: dict.lookupMaybe(PDFName.of('LE'), PDFArray)?.asArray().map(n => n.asString()),
      vertices: numbers(dict, 'Vertices'),
      color: numbers(dict, 'C'),
      width: dict.lookupMaybe(PDFName.of('BS'), PDFDict)?.lookup(PDFName.of('W'))?.asNumber(),
      ap: !!dict.lookupMaybe(PDFName.of('AP'), PDFDict),
      inkList: !!dict.lookupMaybe(PDFName.of('InkList'), PDFArray),
    })));
}
const same = (a, b, label, tolerance) => {
  assert.equal(a?.length, b.length, `${label}: ${a} invece di ${b}`);
  a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) <= tolerance, `${label}: ${a.map(n => +n.toFixed(2))} invece di ${b}`));
};
const kinds = list => list.map(a => a.type).sort();
// PDF.js normalizza /L come un rettangolo (getAnnotations().lineCoordinates): il verso della
// freccia si controlla su /L letto con pdf-lib e sul disegno della punta.
const box = ([a, b, c, d]) => [Math.min(a, c), Math.min(b, d), Math.max(a, c), Math.max(b, d)];

const engines = (process.env.PDF_TEST_ENGINES || 'msedge').split(',');
if (process.env.PDF_TEST_DESKTOP) engines.push('windows');
for (const engine of engines) {
  test('Forme geometriche: ' + engine, {timeout:300000}, async t => {
    const desktop = engine === 'windows';
    const type = {firefox,webkit}[engine] || chromium;
    const profile = await fs.mkdtemp(path.join(os.tmpdir(),'pdf-shapes-' + engine + '-'));
    t.after(() => fs.rm(profile,{recursive:true,force:true}).catch(() => {}));
    const launch = () => desktop
      ? _electron.launch({executablePath:path.resolve('release/PDF Reader-win-'+process.arch+'/PDF Reader.exe'),args:['--user-data-dir='+profile]})
      : type.launchPersistentContext(profile,{headless:true,viewport:{width:1100,height:800},...(type === chromium ? {channel:engine} : {})});
    const close = async session => {
      if (!desktop) return session.close();
      const child = session.process();
      const closed = session.waitForEvent('close');
      await session.evaluate(({app}) => { setImmediate(() => app.exit(0)); }).catch(() => {});
      await Promise.race([closed, new Promise(resolve => setTimeout(resolve, 10000))]);
      if (child.exitCode === null && !child.killed) child.kill();
    };
    let session = await launch();
    t.after(() => close(session).catch(() => {}));
    const errors = [];
    const ready = page => page.waitForFunction(() => typeof document.querySelector('#files')?.onchange === 'function');
    const start = async (blank) => {
      const page = desktop ? await session.firstWindow() : blank || await session.newPage();
      if (desktop) await page.setViewportSize({width:1100,height:800});
      page.setDefaultTimeout(Number(process.env.PDF_SHAPES_TIMEOUT || 15000));
      page.on('pageerror', err => errors.push(err.message));
      if (!desktop) await page.goto(url);
      await ready(page);
      return page;
    };
    let page = await start();
    for (const extra of desktop ? [] : session.pages().filter(p => p !== page)) await extra.close();
    await page.evaluate(style => localStorage.setItem('pdf-reader-annotation-style', JSON.stringify(style)), STYLE);
    await page.reload();
    await ready(page);

    const frameOf = async (name, scale = '1') => {
      const frame = await (await page.locator(`iframe[title="${name}.pdf"]`).elementHandle()).contentFrame();
      await frame.locator('.page[data-loaded="true"] canvas').first().waitFor({timeout:30000});
      await frame.locator('.annotationEditorLayer').first().waitFor({state:'attached',timeout:30000});
      await frame.evaluate(scale => { PDFViewerApplication.pdfViewer.currentScaleValue = scale; }, scale);
      await frame.waitForFunction(scale => PDFViewerApplication.pdfViewer.currentScale === Number(scale), scale);
      await frame.locator('#editorShapesButton:not([disabled])').waitFor();
      return frame;
    };
    const open = async (name, buffer) => {
      await page.locator('#files').setInputFiles({name:name + '.pdf',mimeType:'application/pdf',buffer});
      return frameOf(name);
    };
    const select = name => page.locator('#tabs [role="tab"]', {hasText:name + '.pdf'}).click();
    // Punto PDF della pagina n → coordinate dello schermo (tiene conto di zoom e rotazione).
    const at = async (frame, name, n, [x, y]) => {
      const box = await page.locator(`iframe[title="${name}.pdf"]`).boundingBox();
      const [px,py] = await frame.evaluate(([n,x,y]) => {
        const view = PDFViewerApplication.pdfViewer.getPageView(n - 1), div = view.div;
        const r = div.getBoundingClientRect(), k = view.viewport.width / div.clientWidth;
        const [vx,vy] = view.viewport.convertToViewportPoint(x,y);
        return [r.left + div.clientLeft + vx / k, r.top + div.clientTop + vy / k];
      }, [n,x,y]);
      assert.ok(px > 0 && py > 0 && px < box.width && py < box.height, `punto ${x},${y} della pagina ${n} fuori dalla vista`);
      return [box.x + px, box.y + py];
    };
    const drag = async (frame, name, n, from, to, {escape = false} = {}) => {
      const a = await at(frame, name, n, from), b = await at(frame, name, n, to);
      await page.mouse.move(...a);
      await page.mouse.down();
      await page.mouse.move((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, {steps:4});
      await page.mouse.move(...b, {steps:4});
      if (escape) {
        assert.equal(await frame.locator('.shapePreview').count(), 1, 'forma visibile durante il gesto');
        await page.keyboard.press('Escape');
      }
      await page.mouse.up();
    };
    const clickAt = async (frame, name, n, point) => page.mouse.click(...await at(frame, name, n, point));
    // Gesto simulato con tocco o penna: Pointer Events con pointerType, come quelli del dispositivo.
    const pointer = (frame, name, n, pointerType, steps) => Promise.all(steps.map(([kind, point]) => at(frame, name, n, point).then(p => [kind, p])))
      .then(async list => {
        const box = await page.locator(`iframe[title="${name}.pdf"]`).boundingBox();
        await frame.evaluate(({list, pointerType}) => {
          for (const [type, [x, y]] of list) {
            const target = document.elementFromPoint(x, y);
            target.dispatchEvent(new PointerEvent(type, {bubbles:true, cancelable:true, composed:true, pointerId:7, pointerType, isPrimary:true, clientX:x, clientY:y, button:type === 'pointermove' ? -1 : 0, buttons:type === 'pointerup' ? 0 : 1, pressure:type === 'pointerup' ? 0 : 0.5}));
          }
        }, {list:list.map(([type, [x, y]]) => [type, [x - box.x, y - box.y]]), pointerType});
      });
    const pick = async (frame, kind) => {
      await frame.locator('#editorShapesButton').click();
      await frame.locator('#editorShape-' + kind).click();
      assert.equal(await frame.locator('#editorShapesButton').getAttribute('aria-pressed'), 'true');
    };
    const count = frame => frame.evaluate(() => PDFViewerApplication.pdfDocument.annotationStorage.serializable.map?.size ?? 0);
    const expectCount = async (frame, n, label) => {
      const ok = await frame.waitForFunction(n => (PDFViewerApplication.pdfDocument.annotationStorage.serializable.map?.size ?? 0) === n, n, {timeout:5000}).then(() => true, () => false);
      if (!ok) assert.fail(`${label}: attese ${n} forme, trovate ${await count(frame)}`);
    };
    const toolOn = frame => frame.evaluate(() => document.getElementById('editorShapesButton').getAttribute('aria-pressed') === 'true');
    const save = async frame => Buffer.from(await frame.evaluate(async () => {
      const bytes = await PDFViewerApplication.pdfDocument.saveDocument();
      let text = '';
      for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return btoa(text);
    }),'base64');

    let frame;
    await t.test('freccia, rettangolo e cerchio nei due versi; gesti annullati', async () => {
      frame = await open('forme', sample);
      await pick(frame, 'arrow');
      await drag(frame, 'forme', 1, P1.arrow.from, P1.arrow.to);
      await expectCount(frame, 1, 'freccia');
      await pick(frame, 'rectangle');
      await drag(frame, 'forme', 1, P1.rectangle.from, P1.rectangle.to);
      await expectCount(frame, 2, 'rettangolo dal basso a destra in alto a sinistra');
      await pick(frame, 'ellipse');
      await drag(frame, 'forme', 1, P1.ellipse.from, P1.ellipse.to);
      await expectCount(frame, 3, 'cerchio');
      // Esc durante il trascinamento e clic senza trascinamento: nessuna forma, strumento attivo.
      await drag(frame, 'forme', 1, [400,450], [500,380], {escape:true});
      await clickAt(frame, 'forme', 1, [450,420]);
      await page.waitForTimeout(300);
      await expectCount(frame, 3, 'gesti annullati');
      assert.equal(await frame.locator('.shapePreview').count(), 0);
      assert.ok(await toolOn(frame), 'lo strumento resta attivo');
      assert.equal(await frame.evaluate(() => PDFViewerApplication.pdfViewer.annotationEditorMode), 0, 'nessuno strumento di PDF.js acceso');
    });

    await t.test('poligono: chiusura sul primo vertice, Esc, Backspace e Invio', async () => {
      await pick(frame, 'polygon');
      assert.match(await frame.locator('#shapeHint').textContent(), /clic sul primo vertice, doppio clic o Invio/);
      for (const v of P1.polygonA) await clickAt(frame, 'forme', 1, v);
      await page.mouse.move(...await at(frame, 'forme', 1, [P1.polygonA[0][0] + 1, P1.polygonA[0][1] - 1]));
      assert.equal(await frame.locator('.shapePreview circle').getAttribute('r'), '7', 'il primo vertice segnala la chiusura');
      await clickAt(frame, 'forme', 1, [P1.polygonA[0][0] + 1, P1.polygonA[0][1] - 1]);
      await expectCount(frame, 4, 'poligono chiuso sul primo vertice');
      // Tre vertici ed Esc: annullato.
      for (const v of [[100,450],[200,460],[150,400]]) await clickAt(frame, 'forme', 1, v);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(200);
      await expectCount(frame, 4, 'poligono annullato con Esc');
      assert.ok(await toolOn(frame));
      // Con meno di tre vertici Invio non chiude; Backspace toglie l'ultimo vertice.
      for (const v of P1.polygonC.slice(0, 2)) await clickAt(frame, 'forme', 1, v);
      await page.keyboard.press('Enter');
      await page.waitForTimeout(200);
      await expectCount(frame, 4, 'due vertici non bastano');
      for (const v of [P1.polygonC[2], [260,360]]) await clickAt(frame, 'forme', 1, v);
      await page.keyboard.press('Backspace');
      await page.keyboard.press('Enter');
      await expectCount(frame, 5, 'poligono chiuso con Invio');
    });

    await t.test('tocco e penna simulati', async () => {
      await pick(frame, 'arrow');
      const {from, to} = P1.touchArrow;
      const mid = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2];
      await pointer(frame, 'forme', 1, 'touch', [['pointerdown', from], ['pointermove', mid], ['pointermove', to], ['pointerup', to]]);
      await expectCount(frame, 6, 'freccia con il dito');
      await pick(frame, 'polygon');
      const [a, b, c] = P1.penTriangle;
      await pointer(frame, 'forme', 1, 'pen', [['pointerdown', a], ['pointerup', a], ['pointerdown', b], ['pointerup', b], ['pointerdown', c], ['pointerup', c], ['pointerdown', [a[0] + 1, a[1]]], ['pointerup', [a[0] + 1, a[1]]]]);
      await expectCount(frame, 7, 'triangolo con la penna');
    });

    await t.test('zoom 200 % su una pagina ruotata', async () => {
      await frame.evaluate(() => { PDFViewerApplication.pdfViewer.currentScaleValue = '2'; PDFViewerApplication.pdfViewer.currentPageNumber = 2; });
      await frame.locator('.page[data-page-number="2"][data-loaded="true"] canvas').waitFor();
      await frame.waitForFunction(() => PDFViewerApplication.pdfViewer.currentScale === 2);
      assert.equal(await frame.evaluate(() => PDFViewerApplication.pdfViewer.getPageView(1).viewport.rotation), 90);
      await pick(frame, 'arrow');
      await drag(frame, 'forme', 2, P2.arrow.from, P2.arrow.to);
      await expectCount(frame, 8, 'freccia sulla pagina ruotata');
      await pick(frame, 'rectangle');
      await drag(frame, 'forme', 2, P2.rectangle.from, P2.rectangle.to);
      await expectCount(frame, 9, 'rettangolo sulla pagina ruotata');
    });

    await t.test('ogni forma è una sola operazione di Annulla/Ripristina', async () => {
      await page.keyboard.press('Control+z');
      await expectCount(frame, 8, 'Ctrl+Z');
      await frame.locator('#editorUndoButton').click();
      await expectCount(frame, 7, 'pulsante Annulla');
      await page.keyboard.press('Control+y');
      await expectCount(frame, 8, 'Ctrl+Y');
      await frame.locator('#editorRedoButton').click();
      await expectCount(frame, 9, 'pulsante Ripristina');
      await frame.waitForFunction(() => PDFViewerApplication.pdfViewer.annotationEditorMode === 0);
    });

    await t.test('due schede indipendenti', async () => {
      const altro = await open('altro', other);
      assert.equal(await toolOn(altro), false, 'nella nuova scheda lo strumento è spento');
      await pick(altro, 'rectangle');
      await drag(altro, 'altro', 1, [100,700], [250,600]);
      await expectCount(altro, 1, 'forma nella seconda scheda');
      await page.keyboard.press('Control+z');
      await expectCount(altro, 0, 'Ctrl+Z nella seconda scheda');
      await select('forme');
      await expectCount(frame, 9, 'la prima scheda non cambia');
      assert.ok(await toolOn(frame), 'lo strumento della prima scheda è rimasto attivo');
    });

    // Attese: annotazioni standard nelle coordinate della pagina, colore e spessore della penna.
    const color = PEN.match(/[0-9a-f]{2}/gi).map(h => parseInt(h,16) / 255);
    const checkSaved = ([one, two]) => {
      assert.deepEqual(kinds(one), ['Circle','Line','Line','Polygon','Polygon','Polygon','Square']);
      assert.deepEqual(kinds(two), ['Line','Square']);
      for (const a of [...one, ...two]) {
        assert.ok(a.ap && !a.inkList, `${a.type}: aspetto presente, nessuna InkList`);
        a.color.forEach((v, i) => assert.ok(Math.abs(v - color[i]) < 0.01, 'colore della penna: ' + a.color));
        assert.equal(a.width, WIDTH, 'spessore della penna');
      }
      const lines = one.filter(a => a.type === 'Line').sort((a, b) => b.line[1] - a.line[1]);
      same(lines[0].line, [...P1.arrow.from, ...P1.arrow.to], 'freccia: partenza e punta', 1.5);
      same(lines[1].line, [...P1.touchArrow.from, ...P1.touchArrow.to], 'freccia con il dito', 1.5);
      for (const a of [...lines, two.find(a => a.type === 'Line')]) assert.deepEqual(a.ends, ['/None','/OpenArrow']);
      same(two.find(a => a.type === 'Line').line, [...P2.arrow.from, ...P2.arrow.to], 'freccia sulla pagina ruotata (zoom 200 %)', 1);
      const polygons = one.filter(a => a.type === 'Polygon').map(a => a.vertices);
      for (const [label, want] of [['poligono', P1.polygonA], ['poligono con Invio', P1.polygonC], ['triangolo con la penna', P1.penTriangle]]) {
        const got = polygons.find(v => v.length === want.length * 2 && Math.abs(v[0] - want[0][0]) < 2 && Math.abs(v[1] - want[0][1]) < 2);
        assert.ok(got, `${label}: vertici ${JSON.stringify(polygons)}`);
        same(got, want.flat(), label + ': vertici', 1.5);
      }
      // Riquadro della forma: lati dentro /Rect, a non più di metà spessore + 3 punti.
      const inside = (rect, box, label) => box.forEach((v, i) => {
        const gap = i < 2 ? v - rect[i] : rect[i] - v;
        assert.ok(gap >= -1 && gap <= WIDTH / 2 + 4, `${label}: Rect ${rect.map(n => +n.toFixed(1))} per ${box}`);
      });
      inside(one.find(a => a.type === 'Square').rect, P1.rectangle.box, 'rettangolo');
      inside(one.find(a => a.type === 'Circle').rect, P1.ellipse.box, 'cerchio');
      inside(two.find(a => a.type === 'Square').rect, P2.rectangle.box, 'rettangolo sulla pagina ruotata');
    };

    await t.test('PDF esportato e riaperto: punta e vertici nello stesso punto', async () => {
      const saved = await save(frame);
      checkSaved(await annotations(saved));
      const reopened = await open('esportato', saved);
      const read = await reopened.evaluate(async () => {
        const out = [];
        for (const n of [1, 2]) {
          const list = await (await PDFViewerApplication.pdfDocument.getPage(n)).getAnnotations();
          out.push(list.map(a => ({type:a.subtype, vertices:a.vertices ? (a.vertices[0]?.x === undefined ? Array.from(a.vertices) : a.vertices.flatMap(v => [v.x, v.y])) : null, line:a.lineCoordinates && Array.from(a.lineCoordinates)})));
        }
        return out;
      });
      assert.deepEqual(kinds(read[0]), ['Circle','Line','Line','Polygon','Polygon','Polygon','Square']);
      same(read[0].filter(a => a.type === 'Line').sort((a, b) => b.line[3] - a.line[3])[0].line, box([...P1.arrow.from, ...P1.arrow.to]), 'freccia riaperta', 1.5);
      same(read[1].find(a => a.type === 'Line').line, box([...P2.arrow.from, ...P2.arrow.to]), 'freccia riaperta sulla pagina ruotata', 1);
      assert.ok(read[0].some(a => a.type === 'Polygon' && a.vertices.length === 8 && Math.abs(a.vertices[0] - P1.polygonA[0][0]) < 1.5));
      // Disegno di PDF.js: colore della penna sulla punta, sulle alette della punta e sui vertici,
      // pagina bianca al centro delle forme.
      const {arrowHead} = await import(pathToFileURL(path.resolve('web/shapes.js')).href);
      const wings = ({from, to}) => { const [l, , r] = arrowHead(from, to, WIDTH); return [[...l, true], [...r, true]]; };
      const probe = await reopened.evaluate(async ({checks, pen}) => {
        const out = [];
        for (const {n, points} of checks) {
          const page = await PDFViewerApplication.pdfDocument.getPage(n);
          const viewport = page.getViewport({scale:2});
          const canvas = document.createElement('canvas');
          canvas.width = viewport.width; canvas.height = viewport.height;
          const ctx = canvas.getContext('2d');
          await page.render({canvasContext:ctx, canvas, viewport}).promise;
          const {data} = ctx.getImageData(0,0,canvas.width,canvas.height);
          for (const [x, y, want] of points) {
            const [cx, cy] = viewport.convertToViewportPoint(x, y).map(Math.round);
            let hit = false;
            for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
              const i = ((cy + dy) * canvas.width + cx + dx) * 4;
              if (Math.abs(data[i] - pen[0]) < 40 && Math.abs(data[i+1] - pen[1]) < 40 && Math.abs(data[i+2] - pen[2]) < 40) hit = true;
            }
            out.push({n, x, y, want, hit});
          }
        }
        return out;
      }, {pen:color.map(v => v * 255), checks:[
        {n:1, points:[[...P1.arrow.to, true], [...P1.arrow.from, true], ...wings(P1.arrow), ...P1.polygonA.map(v => [...v, true]), [440, 710, false], [185, 550, false]]},
        {n:2, points:[[...P2.arrow.to, true], [...P2.arrow.from, true], ...wings(P2.arrow), [60, 310, true], [150, 370, true], [105, 340, false]]},
      ]});
      for (const p of probe) assert.equal(p.hit, p.want, `pagina ${p.n}, punto ${p.x},${p.y}: ${p.want ? 'manca il tratto' : 'interno non vuoto'}`);
    });

    await t.test('forme confermate dopo un arresto improvviso', async () => {
      await select('forme');
      await page.waitForFunction(async () => {
        const db = await new Promise((resolve, reject) => {
          const request = indexedDB.open('pdf-reader-session');
          request.onsuccess = () => resolve(request.result);
          request.onerror = reject;
        });
        const entries = await new Promise(resolve => {
          const request = db.transaction('documents').objectStore('documents').getAll();
          request.onsuccess = () => resolve(request.result);
        });
        db.close();
        const draft = entries.find(entry => entry.name === 'forme.pdf')?.draft;
        if (!draft) return false;
        const text = new TextDecoder('latin1').decode(draft);
        const n = type => text.split('/Subtype /' + type + ' ').length - 1;
        return n('Line') === 3 && n('Polygon') === 3 && n('Square') === 2 && n('Circle') === 1;
      }, null, {timeout:15000, polling:300});
      if (desktop) {
        // Arresto improvviso dell'app con tutti i suoi processi (come un crash o la chiusura
        // forzata da Gestione attività): nessun salvataggio in chiusura.
        await new Promise(resolve => spawn('taskkill', ['/F', '/T', '/PID', String(session.process().pid)], {windowsHide:true}).once('exit', resolve));
        await waitGone(profile);
        session = await launch();
        page = await start();
      } else {
        // Scheda del browser chiusa senza beforeunload né salvataggi in chiusura (una scheda
        // vuota tiene aperto il browser: Firefox non apre schede in un contesto senza finestre).
        const blank = await session.newPage();
        await page.close({runBeforeUnload:false});
        page = await start(blank);
      }
      await select('forme');
      const restored = await frameOf('forme');
      assert.match(await page.locator('#message').textContent(), /Bozza recuperata · forme\.pdf/);
      const read = await restored.evaluate(async () => {
        const out = [];
        for (const n of [1, 2]) out.push((await (await PDFViewerApplication.pdfDocument.getPage(n)).getAnnotations()).map(a => ({type:a.subtype, line:a.lineCoordinates})));
        return out;
      });
      assert.deepEqual([kinds(read[0]), kinds(read[1])], [['Circle','Line','Line','Polygon','Polygon','Polygon','Square'], ['Line','Square']], 'la bozza recuperata contiene le nove forme');
      same(Array.from(read[1].find(a => a.type === 'Line').line), box([...P2.arrow.from, ...P2.arrow.to]), 'freccia recuperata', 1);
      checkSaved(await annotations(await save(restored)));
      assert.deepEqual(errors, []);
    });
  });
}
