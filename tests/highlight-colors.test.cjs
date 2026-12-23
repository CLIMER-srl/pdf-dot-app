const {test,before,after} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {spawn} = require('node:child_process');
const {PDFDocument,PDFName,PDFArray,PDFDict,StandardFonts} = require('pdf-lib');
process.env.PLAYWRIGHT_BROWSERS_PATH ||= path.resolve('.browsers');
const {chromium,firefox,webkit,_electron} = require('playwright-core');
const port = process.env.PDF_HIGHLIGHT_TEST_PORT || '9428';
const url = 'http://127.0.0.1:' + port;
const KEY = 'pdf-reader-annotation-style';
// Tavolozza dell'evidenziatore di PDF.js 6.5.
const YELLOW = '#FFFF98', GREEN = '#53FFBC', PINK = '#FFCBE6', BLUE = '#80EBFF';
// Righe del documento (Helvetica 20 pt da x = 60); il terzo brano occupa due righe.
const SIZE = 20;
const LINES = {
  primo: {text:'Primo brano da evidenziare', y:700},
  secondo: {text:'Secondo brano da evidenziare', y:640},
  terzo: {text:'Terzo brano che continua', y:580},
  terzoB: {text:'sulla riga successiva', y:555},
  quinta: {text:'Quinta frase libera', y:480},
};
let server, sample, other, widths = {};

async function fixture() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([600,800]);
  for (const [key, {text, y}] of Object.entries(LINES)) {
    page.drawText(text, {x:60, y, size:SIZE, font});
    widths[key] = font.widthOfTextAtSize(text, SIZE);
  }
  return Buffer.from(await doc.save());
}

before(async () => {
  sample = await fixture();
  other = await fixture();
  server = spawn(process.execPath,['serve.cjs'],{env:{...process.env,PORT:port},windowsHide:true});
  await new Promise((resolve,reject) => {server.stdout.once('data',resolve);server.once('exit',reject);server.once('error',reject);});
});
after(() => server?.kill());

const rgb = hex => hex.match(/[0-9a-f]{2}/gi).map(h => parseInt(h, 16));
const sameColor = (actual, hex, label) => {
  const want = rgb(hex);
  assert.ok(actual && actual.length === 3 && actual.every((v, i) => Math.abs(v - want[i]) <= 1), `${label}: ${actual} invece di ${hex}`);
};
// Riquadro di un elenco di QuadPoints (8 numeri per riquadro).
const quadBoxes = quads => {
  const out = [];
  for (let i = 0; i < quads.length; i += 8) {
    const xs = [quads[i], quads[i + 2], quads[i + 4], quads[i + 6]], ys = [quads[i + 1], quads[i + 3], quads[i + 5], quads[i + 7]];
    out.push([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]);
  }
  return out.sort((a, b) => b[1] - a[1]);
};
// Il riquadro copre la riga di testo: da x = 60 alla fine della riga, dalla linea di base
// all'altezza delle maiuscole, senza sconfinare nelle righe vicine.
// Una riga che continua nella successiva comprende anche lo spazio finale (5,6 punti).
const onLine = (box, key, label, continues) => {
  const {y} = LINES[key], [x1, y1, x2, y2] = box, end = 60 + widths[key];
  assert.ok(Math.abs(x1 - 60) <= 3 && x2 >= end - 3 && x2 <= end + (continues ? 6 : 3), `${label}: x ${x1.toFixed(1)}–${x2.toFixed(1)} invece di 60–${(60 + widths[key]).toFixed(1)}`);
  assert.ok(y1 <= y + 1 && y2 >= y + 0.7 * SIZE && y1 >= y - 8 && y2 <= y + SIZE + 6, `${label}: y ${y1.toFixed(1)}–${y2.toFixed(1)} per la riga a ${y}`);
};
// Le evidenziazioni attese, dall'alto in basso: colore e righe coperte.
const EXPECTED = [
  {color:BLUE, lines:['primo']},
  {color:GREEN, lines:['secondo']},
  {color:PINK, lines:['terzo', 'terzoB']},
  {color:PINK, lines:['quinta']},
];
const checkMarks = (marks, label, expected = EXPECTED) => {
  assert.equal(marks.length, expected.length, label + ': evidenziazioni');
  const sorted = [...marks].sort((a, b) => quadBoxes(b.quads)[0][1] - quadBoxes(a.quads)[0][1]);
  sorted.forEach((mark, i) => {
    const want = expected[i];
    sameColor(mark.color, want.color, `${label}, evidenziazione ${i + 1}`);
    const boxes = quadBoxes(mark.quads);
    assert.equal(boxes.length, want.lines.length, `${label}, evidenziazione ${i + 1}: righe`);
    boxes.forEach((box, k) => onLine(box, want.lines[k], `${label}, evidenziazione ${i + 1}, riga ${k + 1}`, k < boxes.length - 1));
  });
};

// Annotazioni Highlight del PDF salvato, lette con pdf-lib (annotazioni PDF standard).
async function standard(bytes) {
  const doc = await PDFDocument.load(bytes);
  const page = doc.getPage(0);
  return (page.node.lookupMaybe(PDFName.of('Annots'), PDFArray)?.asArray() || [])
    .map(ref => doc.context.lookup(ref, PDFDict))
    .filter(dict => dict.lookup(PDFName.of('Subtype')).asString() === '/Highlight')
    .map(dict => ({
      color: dict.lookup(PDFName.of('C'), PDFArray).asArray().map(n => Math.round(n.asNumber() * 255)),
      quads: dict.lookup(PDFName.of('QuadPoints'), PDFArray).asArray().map(n => n.asNumber()),
      ap: !!dict.lookupMaybe(PDFName.of('AP'), PDFDict),
    }));
}

const engines = (process.env.PDF_TEST_ENGINES || 'msedge').split(',');
if (process.env.PDF_TEST_DESKTOP) engines.push('windows');
for (const engine of engines) {
  test('Evidenziatore multicolore: ' + engine, {timeout:300000}, async t => {
    const desktop = engine === 'windows';
    const type = {firefox,webkit}[engine] || chromium;
    const profiles = [];
    const profile = async () => {
      const dir = await fs.mkdtemp(path.join(os.tmpdir(),'pdf-highlight-' + engine + '-'));
      profiles.push(dir);
      return dir;
    };
    const launch = dir => desktop
      ? _electron.launch({executablePath:path.resolve('release/PDF Reader-win-'+process.arch+'/PDF Reader.exe'),args:['--user-data-dir='+dir]})
      : type.launchPersistentContext(dir,{headless:true,acceptDownloads:true,viewport:{width:1100,height:800},...(type === chromium ? {channel:engine} : {})});
    // Chiude l'app con tutti i processi figli (in Electron tengono bloccato il profilo).
    const stop = async session => {
      if (!desktop) return session.close().catch(() => {});
      const pid = session.process().pid;
      await session.evaluate(({app}) => { setImmediate(() => app.exit(0)); }).catch(() => {});
      await new Promise(resolve => setTimeout(resolve, 1000));
      await new Promise(resolve => spawn('taskkill', ['/F', '/T', '/PID', String(pid)], {windowsHide:true}).once('exit', resolve));
    };
    // Attende che nessun processo usi più il profilo (Windows).
    const gone = async dir => {
      const name = path.basename(dir);
      for (let i = 0; i < 50; i++) {
        const out = await new Promise(resolve => {
          let text = '';
          const ps = spawn('powershell', ['-NoProfile', '-Command', `(Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*${name}*' -and $_.Name -ne 'powershell.exe' }).Count`], {windowsHide:true});
          ps.stdout.on('data', chunk => { text += chunk; });
          ps.once('exit', () => resolve(text.trim()));
        });
        if (out === '' || out === '0') return;
        await new Promise(resolve => setTimeout(resolve, 200));
      }
      throw new Error('processi dell\'app ancora attivi dopo l\'arresto');
    };
    const errors = [];
    const ready = page => page.waitForFunction(() => typeof document.querySelector('#files')?.onchange === 'function');
    const start = async (session, blank) => {
      const page = desktop ? await session.firstWindow() : blank || session.pages()[0] || await session.newPage();
      if (desktop) await page.setViewportSize({width:1100,height:800});
      page.setDefaultTimeout(15000);
      page.on('pageerror', err => errors.push(err.message));
      if (!desktop && !page.url().startsWith(url)) await page.goto(url);
      await ready(page);
      return page;
    };
    const first = await profile();
    let session = await launch(first);
    let page = await start(session);
    t.after(async () => {
      await stop(session);
      for (const dir of profiles) await fs.rm(dir,{recursive:true,force:true,maxRetries:10,retryDelay:200}).catch(() => {});
    });

    const frameOf = async name => {
      const frame = await (await page.locator(`iframe[title="${name}.pdf"]`).elementHandle()).contentFrame();
      await frame.locator('.page[data-loaded="true"] canvas').first().waitFor({timeout:30000});
      await frame.locator('.textLayer span').first().waitFor({timeout:30000});
      await frame.locator('.annotationEditorLayer').first().waitFor({state:'attached',timeout:30000});
      await frame.evaluate(() => { PDFViewerApplication.pdfViewer.currentScaleValue = '1'; });
      await frame.waitForFunction(() => PDFViewerApplication.pdfViewer.currentScale === 1);
      return frame;
    };
    const open = async (name, buffer) => {
      await page.locator('#files').setInputFiles({name:name + '.pdf',mimeType:'application/pdf',buffer});
      return frameOf(name);
    };
    const select = name => page.locator('#tabs [role="tab"]', {hasText:name + '.pdf'}).click();
    const tool = async (frame, on) => {
      const button = frame.locator('#editorHighlightButton');
      if (await button.evaluate(el => el.classList.contains('toggled')) !== on) await button.click();
      await frame.waitForFunction(on => document.getElementById('editorHighlightButton').classList.contains('toggled') === on, on);
    };
    // Colore scelto nella tavolozza principale (vale per il tratto successivo).
    const pick = (frame, color) => frame.locator(`#editorHighlightColorPicker [data-color="${color}"]`).click();
    const mainColor = frame => frame.evaluate(() => document.querySelector('#editorHighlightColorPicker [aria-selected="true"]')?.dataset.color);
    // Trascina dal primo carattere della riga `from` all'ultimo della riga `to`.
    const span = (frame, key) => frame.locator('.textLayer span', {hasText:LINES[key].text}).first();
    const mark = async (frame, from, to = from) => {
      const before = await count(frame);
      const a = await span(frame, from).boundingBox(), b = await span(frame, to).boundingBox();
      await page.mouse.move(a.x + 1, a.y + a.height / 2);
      await page.mouse.down();
      await page.mouse.move((a.x + b.x + b.width) / 2, (a.y + b.y + b.height) / 2, {steps:4});
      await page.mouse.move(b.x + b.width - 1, b.y + b.height / 2, {steps:4});
      await page.mouse.up();
      await frame.waitForFunction(n => PDFViewerApplication.pdfDocument.annotationStorage.serializable.map?.size === n, before + 1, {timeout:5000});
    };
    const count = frame => frame.evaluate(() => PDFViewerApplication.pdfDocument.annotationStorage.serializable.map?.size ?? 0);
    // Colori delle evidenziazioni dall'alto in basso (l'ordine dell'archivio di PDF.js cambia
    // quando un'evidenziazione viene modificata), come esadecimali di PDF.js.
    const colors = frame => frame.evaluate(() => [...PDFViewerApplication.pdfDocument.annotationStorage.serializable.map.values()]
      .filter(v => v.annotationType === 9).sort((a, b) => b.rect[3] - a.rect[3])
      .map(v => '#' + Array.from(v.color, c => c.toString(16).padStart(2, '0')).join('').toUpperCase()));
    const stored = () => page.evaluate(key => JSON.parse(localStorage.getItem(key)), KEY);
    const selectedCount = frame => frame.evaluate(() => document.querySelectorAll('.selectedEditor').length);
    // Seleziona con un clic l'evidenziazione che copre la riga `key`.
    const choose = async (frame, key) => {
      const index = await frame.evaluate(text => {
        const line = [...document.querySelectorAll('.textLayer span')].find(s => s.textContent.includes(text)).getBoundingClientRect();
        const y = line.top + line.height / 2;
        return [...document.querySelectorAll('.highlightEditor')].findIndex(div => { const r = div.getBoundingClientRect(); return r.top <= y && r.bottom >= y; });
      }, LINES[key].text);
      assert.ok(index >= 0, 'evidenziazione della riga ' + key);
      await frame.locator('.highlightEditor').nth(index).click({force:true});
      await frame.waitForFunction(() => document.querySelectorAll('.selectedEditor').length === 1);
    };
    const deselect = async frame => {
      await frame.locator('.selectedEditor').first().focus();
      await page.keyboard.press('Escape');
      await frame.waitForFunction(() => document.querySelectorAll('.selectedEditor').length === 0);
    };
    const undo = async (frame, key) => {
      await frame.locator('#viewerContainer').focus();
      await page.keyboard.press(key);
    };
    const save = async frame => Buffer.from(await frame.evaluate(async () => {
      const bytes = await PDFViewerApplication.pdfDocument.saveDocument();
      let text = '';
      for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return btoa(text);
    }), 'base64');
    // Evidenziazioni del documento aperto, lette da PDF.js (annotazioni del file).
    const fromViewer = frame => frame.evaluate(async () => (await (await PDFViewerApplication.pdfDocument.getPage(1)).getAnnotations())
      .filter(a => a.subtype === 'Highlight').map(a => ({color:Array.from(a.color), quads:Array.from(a.quadPoints)})));

    let frame;
    await t.test('tre brani, tre colori (uno su due righe)', async () => {
      frame = await open('colori', sample);
      await tool(frame, true);
      await pick(frame, YELLOW);
      await mark(frame, 'primo');
      // PDF.js lascia selezionata l'evidenziazione appena creata: scegliere il colore del brano
      // successivo non deve ricolorarla.
      assert.equal(await selectedCount(frame), 1);
      await pick(frame, GREEN);
      assert.deepEqual(await colors(frame), [YELLOW]);
      await mark(frame, 'secondo');
      await pick(frame, PINK);
      await mark(frame, 'terzo', 'terzoB');
      assert.deepEqual(await colors(frame), [YELLOW, GREEN, PINK]);
      assert.deepEqual(await stored(), {highlight:{color:PINK}}, 'preferenza: l\'ultimo colore scelto senza selezione');
      assert.equal(await mainColor(frame), PINK);
    });

    await t.test('cambio di colore di una sola evidenziazione', async () => {
      await choose(frame, 'primo');
      assert.equal(await mainColor(frame), PINK, 'anche con una selezione la tavolozza principale mostra il colore del tratto successivo');
      assert.equal(await frame.locator('.selectedEditor .editToolbar .colorPicker .swatch').evaluate(s => s.style.backgroundColor), 'rgb(255, 255, 152)', 'la barra dell\'evidenziazione mostra il suo colore');
      await frame.locator('.selectedEditor .editToolbar .colorPicker').click();
      await frame.locator(`.selectedEditor .editToolbar .dropdown [data-color="${BLUE}"]`).click();
      assert.deepEqual(await colors(frame), [BLUE, GREEN, PINK], 'cambia solo l\'evidenziazione selezionata');
      assert.equal(await mainColor(frame), PINK);
      assert.deepEqual(await stored(), {highlight:{color:PINK}}, 'la preferenza non cambia');
      await deselect(frame);
      await frame.waitForFunction(pink => document.querySelector('#editorHighlightColorPicker [aria-selected="true"]')?.dataset.color === pink, PINK);
      const fills = await frame.evaluate(() => [...document.querySelectorAll('svg.highlight')].map(s => s.getAttribute('fill')?.toUpperCase()));
      assert.deepEqual(fills.sort(), [BLUE, GREEN, PINK].sort(), 'il disegno nel lettore usa i tre colori');
    });

    await t.test('Annulla e Ripristina sul cambio di colore', async () => {
      await undo(frame, 'ControlOrMeta+z');
      await frame.waitForFunction(() => [...document.querySelectorAll('svg.highlight')].some(s => s.getAttribute('fill')?.toUpperCase() === '#FFFF98'));
      assert.deepEqual(await colors(frame), [YELLOW, GREEN, PINK]);
      assert.equal(await mainColor(frame), PINK, 'senza selezione la tavolozza mostra il colore del tratto successivo');
      await undo(frame, 'ControlOrMeta+y');
      await frame.waitForFunction(() => [...document.querySelectorAll('svg.highlight')].some(s => s.getAttribute('fill')?.toUpperCase() === '#80EBFF'));
      assert.deepEqual(await colors(frame), [BLUE, GREEN, PINK]);
      assert.equal(await mainColor(frame), PINK);
      assert.equal(await count(frame), 3, 'Annulla/Ripristina non crea né toglie evidenziazioni');
    });

    await t.test('il tratto successivo usa la preferenza attiva', async () => {
      await tool(frame, true);
      await mark(frame, 'quinta');
      assert.deepEqual(await colors(frame), [BLUE, GREEN, PINK, PINK]);
    });

    await t.test('altra scheda e ritorno: i colori restano', async () => {
      // Un'evidenziazione resta selezionata nella prima scheda mentre nella seconda si sceglie
      // un altro colore: la selezione non cambia, il tratto successivo userà il nuovo colore.
      await choose(frame, 'secondo');
      const second = await open('altra', other);
      await tool(second, true);
      await pick(second, YELLOW);
      await mark(second, 'primo');
      assert.deepEqual(await colors(second), [YELLOW]);
      assert.deepEqual(await stored(), {highlight:{color:YELLOW}});
      await select('colori');
      assert.deepEqual(await colors(frame), [BLUE, GREEN, PINK, PINK], 'nessun colore cambiato passando da una scheda all\'altra');
      assert.equal(await selectedCount(frame), 1);
      assert.equal(await mainColor(frame), YELLOW, 'la tavolozza mostra già il colore scelto nell\'altra scheda');
      await deselect(frame);
      await frame.waitForFunction(yellow => document.querySelector('#editorHighlightColorPicker [aria-selected="true"]')?.dataset.color === yellow, YELLOW);
      // Il nuovo colore vale per il tratto successivo: provato e poi annullato.
      await tool(frame, true);
      await undo(frame, 'ControlOrMeta+z'); // toglie l'evidenziazione rosa della riga «Quinta»
      await frame.waitForFunction(() => PDFViewerApplication.pdfDocument.annotationStorage.serializable.map.size === 3);
      await mark(frame, 'quinta');
      assert.deepEqual(await colors(frame), [BLUE, GREEN, PINK, YELLOW]);
      await undo(frame, 'ControlOrMeta+z');
      await frame.waitForFunction(() => PDFViewerApplication.pdfDocument.annotationStorage.serializable.map.size === 3);
      // Torna il colore della preferenza di prima per la riga «Quinta».
      await pick(frame, PINK);
      await mark(frame, 'quinta');
      assert.deepEqual(await colors(frame), [BLUE, GREEN, PINK, PINK]);
      await tool(frame, false);
      await select('altra');
      assert.deepEqual(await colors(second), [YELLOW], 'la seconda scheda conserva la sua evidenziazione');
      await select('colori');
      checkMarks(await standard(await save(frame)), 'PDF salvato');
    });

    let copy;
    await t.test('tre colori recuperati dopo un arresto improvviso', async () => {
      // Bozza confermata: in IndexedDB c'è l'ultimo stato, con i quattro colori attesi.
      // Contare le evidenziazioni non basta: anche la bozza scritta prima di
      // Annulla ne aveva quattro, con la riga «Quinta» gialla.
      const draft = () => page.evaluate(async () => {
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
        const bytes = entries.find(entry => entry.name === 'colori.pdf')?.draft;
        return bytes ? Array.from(new Uint8Array(bytes)) : null;
      });
      for (const deadline = Date.now() + 15000; ;) {
        try {
          const bytes = await draft();
          assert.ok(bytes, 'nessuna bozza salvata');
          checkMarks(await standard(Uint8Array.from(bytes)), 'bozza salvata');
          break;
        } catch (error) {
          if (Date.now() > deadline) throw error;
          await new Promise(resolve => setTimeout(resolve, 300));
        }
      }
      if (desktop) {
        await new Promise(resolve => spawn('taskkill', ['/F', '/T', '/PID', String(session.process().pid)], {windowsHide:true}).once('exit', resolve));
        await gone(first);
        session = await launch(first);
        page = await start(session);
      } else {
        const blank = await session.newPage();
        await page.close({runBeforeUnload:false});
        page = await start(session, blank);
      }
      await select('colori');
      const restored = await frameOf('colori');
      assert.match(await page.locator('#message').textContent(), /Bozza recuperata · colori\.pdf/);
      checkMarks(await fromViewer(restored), 'bozza recuperata');
      copy = await save(restored);
    });

    await t.test('copia salvata e riaperta in una nuova sessione', async () => {
      const marks = await standard(copy);
      assert.ok(marks.every(m => m.ap), 'ogni evidenziazione ha il suo aspetto (AP)');
      checkMarks(marks, 'annotazioni PDF standard');
      await stop(session);
      const fresh = await profile();
      session = await launch(fresh);
      page = await start(session);
      const reopened = await open('copia', copy);
      const read = await fromViewer(reopened);
      checkMarks(read, 'copia riaperta');
      // Disegno di PDF.js: dentro ogni riquadro, fuori dalle lettere, c'è il colore giusto.
      const probe = await reopened.evaluate(async marks => {
        const page = await PDFViewerApplication.pdfDocument.getPage(1);
        const viewport = page.getViewport({scale:2});
        const canvas = document.createElement('canvas');
        canvas.width = viewport.width; canvas.height = viewport.height;
        const ctx = canvas.getContext('2d');
        await page.render({canvasContext:ctx, canvas, viewport}).promise;
        const {data} = ctx.getImageData(0, 0, canvas.width, canvas.height);
        return marks.map(({color, quads}) => {
          let hits = 0, total = 0;
          for (let i = 0; i < quads.length; i += 8) {
            const xs = [quads[i], quads[i + 2], quads[i + 4], quads[i + 6]], ys = [quads[i + 1], quads[i + 3], quads[i + 5], quads[i + 7]];
            const [ax, ay] = viewport.convertToViewportPoint(Math.min(...xs), Math.max(...ys));
            const [bx, by] = viewport.convertToViewportPoint(Math.max(...xs), Math.min(...ys));
            for (let y = Math.ceil(ay) + 2; y < by - 2; y += 3) for (let x = Math.ceil(ax) + 2; x < bx - 2; x += 3) {
              const k = (y * canvas.width + x) * 4;
              total++;
              if ([0, 1, 2].every(c => Math.abs(data[k + c] - color[c]) <= 12)) hits++;
            }
          }
          return {color, share:hits / total};
        });
      }, read);
      // Le lettere nere coprono parte del riquadro: basta che il colore sia il più presente.
      for (const p of probe) assert.ok(p.share > 0.4, `colore ${p.color} presente solo nel ${(p.share * 100).toFixed(0)} % del riquadro`);
    });

    await t.test('ricolora una sola evidenziazione del PDF riaperto', async () => {
      const reopened = await frameOf('copia');
      await tool(reopened, true);
      await reopened.waitForFunction(() => document.querySelectorAll('.highlightEditor').length === 4);
      await choose(reopened, 'secondo');
      await reopened.locator('.selectedEditor .editToolbar .colorPicker').click();
      await reopened.locator(`.selectedEditor .editToolbar .dropdown [data-color="${BLUE}"]`).click();
      await deselect(reopened);
      const marks = await standard(await save(reopened));
      checkMarks(marks, 'copia ricolorata', EXPECTED.map((mark, i) => i === 1 ? {...mark, color:BLUE} : mark));
      assert.ok(marks.every(m => m.ap), 'ogni evidenziazione conserva il suo aspetto (AP)');
      await tool(reopened, false);
    });

    if (!desktop) await t.test('funziona offline dopo la build', async () => {
      await page.evaluate(() => navigator.serviceWorker.ready);
      await page.waitForFunction(() => !!navigator.serviceWorker.controller);
      await session.setOffline(true);
      await page.reload();
      await ready(page);
      const offline = await open('offline', sample);
      await tool(offline, true);
      await pick(offline, GREEN);
      await mark(offline, 'primo');
      await pick(offline, PINK);
      await mark(offline, 'terzo', 'terzoB');
      await choose(offline, 'primo');
      await offline.locator('.selectedEditor .editToolbar .colorPicker').click();
      await offline.locator(`.selectedEditor .editToolbar .dropdown [data-color="${BLUE}"]`).click();
      await deselect(offline);
      assert.deepEqual(await colors(offline), [BLUE, PINK]);
      assert.equal(await mainColor(offline), PINK);
      await session.setOffline(false);
    });
    assert.deepEqual(errors, []);
  });
}
