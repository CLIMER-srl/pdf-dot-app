const {test,before,after} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const {spawn} = require('node:child_process');
const {pathToFileURL} = require('node:url');
const {PDFDocument,PDFName,PDFArray,PDFDict,degrees} = require('pdf-lib');
process.env.PLAYWRIGHT_BROWSERS_PATH ||= path.resolve('.browsers');
const {chromium,firefox,webkit,_electron} = require('playwright-core');
const port = process.env.PDF_AREA_TEST_PORT || '9425';
const url = 'http://127.0.0.1:' + port;
// Colore dell'evidenziatore già ricordato (compito 04): lo strumento area lo riusa.
const GREEN = '#53FFBC';
const STYLE = {highlight:{color:GREEN}};
// Aree scelte, in punti PDF [x1, y1, x2, y2]; la seconda si traccia nel verso opposto.
const AREAS = [[100,600,300,700], [350,400,500,500]];
const ROTATED = [100,600,250,700];
let server, scanned, other;

// PNG in scala di grigi: fondo bianco e righe nere che simulano il testo di una scansione.
function scanPng(width, height) {
  const raw = Buffer.alloc((width + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width + 1)] = 0;
    for (let x = 0; x < width; x++) {
      const ink = y % 40 >= 12 && y % 40 < 22 && x % 30 < 22 && x > 20 && x < width - 20;
      raw[y * (width + 1) + 1 + x] = ink ? 0 : 255;
    }
  }
  const crcTable = Array.from({length:256}, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
  const crc = bytes => { let c = 0xffffffff; for (const b of bytes) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, 'latin1');
    data.copy(out, 8);
    out.writeUInt32BE(crc(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 0;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

async function scan(rotatedSecondPage) {
  const doc = await PDFDocument.create();
  const image = await doc.embedPng(scanPng(600, 800));
  for (let i = 0; i < 2; i++) {
    const page = doc.addPage([600,800]);
    page.drawImage(image, {x:0, y:0, width:600, height:800});
    if (i === 1 && rotatedSecondPage) page.setRotation(degrees(90));
  }
  return Buffer.from(await doc.save());
}

before(async () => {
  scanned = await scan(true);
  other = await scan(false);
  server = spawn(process.execPath,['serve.cjs'],{env:{...process.env,PORT:port},windowsHide:true});
  await new Promise((resolve,reject) => {server.stdout.once('data',resolve);server.once('exit',reject);server.once('error',reject);});
});
after(() => server?.kill());

test('Area: riquadro normalizzato della pagina', async () => {
  const {pageBox} = await import(pathToFileURL(path.resolve('web/area-highlight.js')).href);
  const near = (a, b) => Object.keys(b).forEach(k => assert.ok(Math.abs(a[k] - b[k]) < 1e-9, `${k}: ${a[k]} ≠ ${b[k]}`));
  near(pageBox([100,700],[300,600],[0,0,600,800]), {x:100/600, y:100/800, width:200/600, height:100/800});
  near(pageBox([300,600],[100,700],[0,0,600,800]), {x:100/600, y:100/800, width:200/600, height:100/800});
  near(pageBox([-50,900],[100,700],[0,0,600,800]), {x:0, y:0, width:100/600, height:100/800});
  near(pageBox([110,710],[310,610],[10,10,610,810]), {x:100/600, y:100/800, width:200/600, height:100/800});
});

// Annotazioni di ogni pagina del PDF, lette con pdf-lib.
async function annotations(bytes) {
  const doc = await PDFDocument.load(bytes);
  return doc.getPages().map(page => (page.node.lookupMaybe(PDFName.of('Annots'), PDFArray)?.asArray() || [])
    .map(ref => doc.context.lookup(ref, PDFDict))
    .map(dict => ({
      type: dict.lookup(PDFName.of('Subtype')).asString().slice(1),
      rect: dict.lookup(PDFName.of('Rect'), PDFArray).asArray().map(n => n.asNumber()),
      quads: dict.lookupMaybe(PDFName.of('QuadPoints'), PDFArray)?.asArray().map(n => n.asNumber()),
      color: dict.lookupMaybe(PDFName.of('C'), PDFArray)?.asArray().map(n => n.asNumber()),
    })));
}
const quadBounds = q => {
  const xs = q.filter((_, i) => i % 2 === 0), ys = q.filter((_, i) => i % 2 === 1);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
};
const same = (a, b, label, tolerance = 1.5) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) <= tolerance, `${label}: ${a.map(n => n.toFixed(1))} invece di ${b}`));

const engines = (process.env.PDF_TEST_ENGINES || 'msedge').split(',');
if (process.env.PDF_TEST_DESKTOP) engines.push('windows');
for (const engine of engines) {
  test('Evidenziatore ad area: ' + engine, {timeout:300000}, async t => {
    const desktop = engine === 'windows';
    const type = {firefox,webkit}[engine] || chromium;
    const profile = await fs.mkdtemp(path.join(os.tmpdir(),'pdf-area-' + engine + '-'));
    t.after(() => fs.rm(profile,{recursive:true,force:true}).catch(() => {}));
    const launch = () => desktop
      ? _electron.launch({executablePath:path.resolve('release/PDF Reader-win-'+process.arch+'/PDF Reader.exe'),args:['--user-data-dir='+profile]})
      : type.launchPersistentContext(profile,{headless:true,serviceWorkers:'block',viewport:{width:1100,height:800},...(type === chromium ? {channel:engine} : {})});
    const close = async session => {
      if (!desktop) return session.close();
      const child = session.process();
      const closed = session.waitForEvent('close');
      await session.evaluate(({app}) => { setImmediate(() => app.exit(0)); }).catch(() => {});
      await Promise.race([closed, new Promise(resolve => setTimeout(resolve, 10000))]);
      if (child.exitCode === null && !child.killed) child.kill();
    };
    let session = await launch();
    t.after(() => close(session));
    const errors = [];
    const start = async () => {
      const page = desktop ? await session.firstWindow() : session.pages()[0] || await session.newPage();
      if (desktop) await page.setViewportSize({width:1100,height:800});
      page.setDefaultTimeout(Number(process.env.PDF_AREA_TIMEOUT || 15000));
      page.on('pageerror', err => errors.push(err.message));
      if (!desktop) await page.goto(url);
      await page.waitForFunction(() => typeof document.querySelector('#files')?.onchange === 'function');
      return page;
    };
    let page = await start();
    await page.evaluate(style => localStorage.setItem('pdf-reader-annotation-style', JSON.stringify(style)), STYLE);
    await page.reload();
    await page.waitForFunction(() => typeof document.querySelector('#files')?.onchange === 'function');

    const frameOf = async name => {
      const frame = await (await page.locator(`iframe[title="${name}.pdf"]`).elementHandle()).contentFrame();
      await frame.locator('.page[data-loaded="true"] canvas').first().waitFor({timeout:30000});
      await frame.locator('.annotationEditorLayer').first().waitFor({state:'attached',timeout:30000});
      await frame.evaluate(() => { PDFViewerApplication.pdfViewer.currentScaleValue = '1'; });
      await frame.waitForFunction(() => PDFViewerApplication.pdfViewer.currentScale === 1);
      await frame.locator('#editorAreaHighlightButton:not([disabled])').waitFor();
      return frame;
    };
    const open = async (name, buffer) => {
      await page.locator('#files').setInputFiles({name:name + '.pdf',mimeType:'application/pdf',buffer});
      return frameOf(name);
    };
    // Punto PDF della pagina n → coordinate dello schermo (tiene conto della rotazione).
    const at = async (frame, name, n, x, y) => {
      const box = await page.locator(`iframe[title="${name}.pdf"]`).boundingBox();
      const [px,py] = await frame.evaluate(([n,x,y]) => {
        const view = PDFViewerApplication.pdfViewer.getPageView(n - 1), div = view.div;
        const r = div.getBoundingClientRect(), k = view.viewport.width / div.clientWidth;
        const [vx,vy] = view.viewport.convertToViewportPoint(x,y);
        return [r.left + div.clientLeft + vx / k, r.top + div.clientTop + vy / k];
      }, [n,x,y]);
      return [box.x + px, box.y + py];
    };
    const drag = async (frame, name, n, from, to, {escape = false} = {}) => {
      const a = await at(frame, name, n, ...from), b = await at(frame, name, n, ...to);
      await page.mouse.move(...a);
      await page.mouse.down();
      await page.mouse.move((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, {steps:4});
      await page.mouse.move(...b, {steps:4});
      if (escape) {
        assert.equal(await frame.locator('.areaHighlightDraft').count(), 1, 'rettangolo visibile durante il gesto');
        await page.keyboard.press('Escape');
      }
      await page.mouse.up();
    };
    const count = frame => frame.evaluate(() => document.querySelectorAll('.highlightEditor').length);
    const expectCount = async (frame, n, label) => {
      const ok = await frame.waitForFunction(n => document.querySelectorAll('.highlightEditor').length === n, n, {timeout:5000}).then(() => true, () => false);
      if (!ok) assert.fail(`${label}: attese ${n} aree, trovate ${await count(frame)}`);
    };
    const toolOn = frame => frame.evaluate(() => document.getElementById('editorAreaHighlightButton').getAttribute('aria-pressed') === 'true');
    const save = async frame => Buffer.from(await frame.evaluate(async () => {
      const bytes = await PDFViewerApplication.pdfDocument.saveDocument();
      let text = '';
      for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return btoa(text);
    }),'base64');

    let frame, saved;
    await t.test('PDF scansionato: trascinamento nei due versi e gesto annullato', async () => {
      frame = await open('scansione', scanned);
      assert.equal(await frame.locator('.textLayer span').count(), 0, 'nessun testo selezionabile');
      await frame.locator('#editorAreaHighlightButton').click();
      assert.ok(await toolOn(frame), 'strumento attivo');
      // Dall'alto a sinistra in basso a destra.
      await drag(frame, 'scansione', 1, [AREAS[0][0], AREAS[0][3]], [AREAS[0][2], AREAS[0][1]]);
      await expectCount(frame, 1, 'primo trascinamento');
      // Dal basso a destra in alto a sinistra.
      await drag(frame, 'scansione', 1, [AREAS[1][2], AREAS[1][1]], [AREAS[1][0], AREAS[1][3]]);
      await expectCount(frame, 2, 'trascinamento nel verso opposto');
      assert.ok(await toolOn(frame), 'lo strumento resta attivo');
      await frame.waitForFunction(() => !document.getElementById('editorHighlightButton').classList.contains('toggled'));
      // Esc prima del rilascio: nessuna area, strumento ancora attivo.
      await drag(frame, 'scansione', 1, [80,560], [300,520], {escape:true});
      await page.waitForTimeout(300);
      await expectCount(frame, 2, 'gesto annullato con Esc');
      assert.equal(await frame.locator('.areaHighlightDraft').count(), 0);
      assert.ok(await toolOn(frame), 'Esc durante il gesto non spegne lo strumento');
      // Un clic senza trascinamento non crea niente.
      await page.mouse.click(...await at(frame, 'scansione', 1, 450, 560));
      await page.waitForTimeout(300);
      await expectCount(frame, 2, 'clic senza trascinamento');
      // Esc senza gesto e un altro strumento spengono lo strumento area.
      await page.keyboard.press('Escape');
      assert.equal(await toolOn(frame), false, 'Esc spegne lo strumento');
      await frame.locator('#editorAreaHighlightButton').click();
      await frame.locator('#editorInkButton').click();
      assert.equal(await toolOn(frame), false, 'la penna spegne lo strumento area');
      await frame.locator('#editorInkButton').click();
      await frame.locator('#editorAreaHighlightButton').click();
      assert.ok(await toolOn(frame));
    });

    await t.test('pagina ruotata', async () => {
      await frame.evaluate(() => { PDFViewerApplication.pdfViewer.currentPageNumber = 2; });
      await frame.locator('.page[data-page-number="2"][data-loaded="true"] canvas').waitFor();
      assert.equal(await frame.evaluate(() => PDFViewerApplication.pdfViewer.getPageView(1).viewport.rotation), 90);
      await drag(frame, 'scansione', 2, [ROTATED[0], ROTATED[3]], [ROTATED[2], ROTATED[1]]);
      await expectCount(frame, 3, 'area sulla pagina ruotata');
    });

    await t.test('annulla e ripristina', async () => {
      await page.keyboard.press('Control+z');
      await expectCount(frame, 2, 'Ctrl+Z');
      await frame.locator('#editorUndoButton').click();
      await expectCount(frame, 1, 'pulsante Annulla');
      await page.keyboard.press('Control+y');
      await frame.locator('#editorRedoButton').click();
      await expectCount(frame, 3, 'Ctrl+Y e pulsante Ripristina');
      await frame.waitForFunction(() => PDFViewerApplication.pdfViewer.annotationEditorMode === 0);
    });

    await t.test('due schede indipendenti', async () => {
      const altro = await open('altro', other);
      assert.equal(await toolOn(altro), false, 'nella nuova scheda lo strumento è spento');
      assert.equal(await count(altro), 0);
      await altro.locator('#editorAreaHighlightButton').click();
      await drag(altro, 'altro', 1, [100,700], [200,650]);
      await expectCount(altro, 1, 'area nella seconda scheda');
      await page.keyboard.press('Control+z');
      await expectCount(altro, 0, 'Ctrl+Z nella seconda scheda');
      await page.locator('#tabs [role="tab"]', {hasText:'scansione.pdf'}).click();
      await expectCount(frame, 3, 'la prima scheda non cambia');
      assert.ok(await toolOn(frame), 'lo strumento della prima scheda è rimasto attivo');
    });

    await t.test('PDF salvato: area, colore e contenuto leggibile', async () => {
      saved = await save(frame);
      const [one, two] = await annotations(saved);
      assert.deepEqual([one.map(a => a.type), two.map(a => a.type)], [['Highlight','Highlight'], ['Highlight']]);
      const want = GREEN.match(/[0-9a-f]{2}/gi).map(h => parseInt(h,16) / 255);
      for (const a of [...one, ...two]) a.color.forEach((v, i) => assert.ok(Math.abs(v - want[i]) < 0.01, 'colore dell\'evidenziatore: ' + a.color));
      const sorted = [...one].sort((a, b) => b.rect[3] - a.rect[3]);
      AREAS.forEach((area, i) => {
        same(sorted[i].rect, area, 'Rect area ' + (i + 1), 2.5);
        same(quadBounds(sorted[i].quads), area, 'QuadPoints area ' + (i + 1));
      });
      same(two[0].rect, ROTATED, 'Rect sulla pagina ruotata', 2.5);
      same(quadBounds(two[0].quads), ROTATED, 'QuadPoints sulla pagina ruotata');

      // PDF riaperto e disegnato da PDF.js a scala 2: dentro l'area salvata fondo colorato e
      // inchiostro ancora nero; da 2 a 5 punti fuori dall'area, fondo bianco.
      const reopened = await open('salvato', saved);
      const result = await reopened.evaluate(async ({checks}) => {
        const out = [];
        for (const {n, area} of checks) {
          const page = await PDFViewerApplication.pdfDocument.getPage(n);
          const viewport = page.getViewport({scale:2});
          const canvas = document.createElement('canvas');
          canvas.width = viewport.width; canvas.height = viewport.height;
          const ctx = canvas.getContext('2d');
          await page.render({canvasContext:ctx, canvas, viewport}).promise;
          const {data} = ctx.getImageData(0,0,canvas.width,canvas.height);
          const [ax, ay] = viewport.convertToViewportPoint(area[0], area[1]), [bx, by] = viewport.convertToViewportPoint(area[2], area[3]);
          const [x1, x2, y1, y2] = [Math.min(ax,bx), Math.max(ax,bx), Math.min(ay,by), Math.max(ay,by)];
          let tinted = 0, white = 0, ink = 0, outsideTinted = 0, outsideWhite = 0;
          for (let y = 0; y < canvas.height; y++) for (let x = 0; x < canvas.width; x++) {
            const i = (y * canvas.width + x) * 4, [r, g, b] = [data[i], data[i+1], data[i+2]];
            const inside = x > x1 + 2 && x < x2 - 2 && y > y1 + 2 && y < y2 - 2;
            const near = x > x1 - 10 && x < x2 + 10 && y > y1 - 10 && y < y2 + 10;
            const isInk = r + g + b < 120, isWhite = r > 245 && g > 245 && b > 245;
            const isTint = !isInk && Math.abs(r - 0x53) < 25 && g > 230 && Math.abs(b - 0xbc) < 25;
            if (inside) { if (isInk) ink++; else if (isTint) tinted++; else if (isWhite) white++; }
            else if (near && !(x > x1 - 4 && x < x2 + 4 && y > y1 - 4 && y < y2 + 4)) { if (isTint) outsideTinted++; else if (isWhite) outsideWhite++; }
          }
          out.push({n, tinted, white, ink, outsideTinted, outsideWhite});
        }
        return out;
      }, {checks:[{n:1, area:quadBounds(sorted[0].quads)}, {n:1, area:quadBounds(sorted[1].quads)}, {n:2, area:quadBounds(two[0].quads)}]});
      for (const r of result) {
        assert.ok(r.tinted > 1000 && r.white === 0, `area evidenziata (pagina ${r.n}): ${JSON.stringify(r)}`);
        assert.ok(r.ink > 500, `inchiostro leggibile sotto l'area (pagina ${r.n}): ${JSON.stringify(r)}`);
        assert.ok(r.outsideTinted === 0 && r.outsideWhite > 100, `bordo dell'area al punto scelto (pagina ${r.n}): ${JSON.stringify(r)}`);
      }
    });

    await t.test('scorrimento e zoom durante il trascinamento', async () => {
      const lungo = await open('scorrimento', other);
      const scrollTop = () => lungo.evaluate(() => document.getElementById('viewerContainer').scrollTop);
      // Rettangolo disegnato, in punti PDF, dopo il ridisegno dovuto allo scorrimento o allo zoom.
      const drafted = (n, expected) => lungo.waitForFunction(([n, expected]) => {
        const draft = document.querySelector('.areaHighlightDraft')?.getBoundingClientRect();
        if (!draft) return false;
        const {div, viewport} = PDFViewerApplication.pdfViewer.getPageView(n - 1), r = div.getBoundingClientRect(), k = viewport.width / div.clientWidth;
        const point = (x, y) => viewport.convertToPdfPoint((x - r.left - div.clientLeft) * k, (y - r.top - div.clientTop) * k);
        const now = [...point(draft.left, draft.bottom), ...point(draft.right, draft.top)];
        return now.every((v, i) => Math.abs(v - expected[i]) <= 1.5);
      }, [n, expected], {timeout:5000}).then(() => true, () => false);
      const under = async (n, [x, y]) => {
        const box = await page.locator('iframe[title="scorrimento.pdf"]').boundingBox();
        return lungo.evaluate(([n, x, y]) => {
          const {div, viewport} = PDFViewerApplication.pdfViewer.getPageView(n - 1), r = div.getBoundingClientRect(), k = viewport.width / div.clientWidth;
          return viewport.convertToPdfPoint((x - r.left - div.clientLeft) * k, (y - r.top - div.clientTop) * k);
        }, [n, x - box.x, y - box.y]);
      };
      await lungo.locator('#editorAreaHighlightButton').click();
      const start = [100, 700], a = await at(lungo, 'scorrimento', 1, ...start), b = [a[0] + 200, a[1] + 100];
      await page.mouse.move(...a);
      await page.mouse.down();
      await page.mouse.move(...b, {steps:4});
      const before = await scrollTop();
      await page.mouse.wheel(0, 200);
      await lungo.waitForFunction(before => document.getElementById('viewerContainer').scrollTop > before + 199, before); // Firefox: frazioni di pixel
      const scrolled = await under(1, b);
      assert.ok(scrolled[1] < 550, 'la pagina è scorsa sotto il puntatore: ' + scrolled);
      assert.ok(await drafted(1, [start[0], scrolled[1], scrolled[0], start[1]]), 'il rettangolo segue la pagina, senza muovere il puntatore');
      // Anche lo zoom ridisegna la pagina: l'angolo di partenza resta sullo stesso punto.
      await lungo.evaluate(() => { PDFViewerApplication.pdfViewer.currentScaleValue = '1.5'; });
      await lungo.waitForFunction(() => PDFViewerApplication.pdfViewer.currentScale === 1.5);
      const end = await under(1, b);
      const box = [Math.min(start[0], end[0]), Math.min(start[1], end[1]), Math.max(start[0], end[0]), Math.max(start[1], end[1])];
      assert.ok(await drafted(1, box), 'rettangolo dopo lo zoom');
      await page.mouse.up();
      await expectCount(lungo, 1, 'area con scorrimento e zoom');
      const [[saved]] = await annotations(await save(lungo));
      same(quadBounds(saved.quads), box, 'QuadPoints dopo scorrimento e zoom');
      await page.keyboard.press('Control+z');
      await expectCount(lungo, 0, 'Ctrl+Z');
    });

    await t.test('bozza confermata e recuperata', async () => {
      await page.locator('#tabs [role="tab"]', {hasText:'scansione.pdf'}).click();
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
        const draft = entries.find(entry => entry.name === 'scansione.pdf')?.draft;
        return !!draft && new TextDecoder('latin1').decode(draft).split('/Subtype /Highlight').length - 1 === 3;
      }, null, {timeout:15000, polling:300});
      if (desktop) {
        await close(session);
        session = await launch();
        page = await start();
      } else {
        await page.reload();
        await page.waitForFunction(() => typeof document.querySelector('#files')?.onchange === 'function');
      }
      await page.locator('#tabs [role="tab"]', {hasText:'scansione.pdf'}).click();
      const restored = await frameOf('scansione');
      assert.match(await page.locator('#message').textContent(), /Bozza recuperata · scansione\.pdf/);
      const types = await restored.evaluate(async () => {
        const list = [];
        for (const n of [1, 2]) list.push((await (await PDFViewerApplication.pdfDocument.getPage(n)).getAnnotations()).map(a => a.subtype));
        return list;
      });
      assert.deepEqual(types, [['Highlight','Highlight'], ['Highlight']], 'la bozza recuperata contiene le tre aree');
      assert.deepEqual(errors, []);
    });
  });
}
