// Evidenziatore ad area da tastiera (compito 13): attivazione, spostamento, ridimensionamento,
// conferma, annullamento, F6 e frecce nei campi, zoom, rotazione, Annulla/Ripristina,
// salvataggio e riapertura, albero di accessibilità, inglese, contrasto elevato, pixel visibili
// su pagine chiare e scure. Anche le maschere a 1 bit di «Copia immagine», senza usare gli appunti.
const {test,before,after} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {PDFDocument,PDFName,PDFArray,PDFDict,StandardFonts,degrees,rgb} = require('pdf-lib');
process.env.PLAYWRIGHT_BROWSERS_PATH ||= path.resolve('.browsers');
const {chromium,firefox,webkit,_electron} = require('playwright-core');
const server = require('../serve.cjs');
let url, buffer, contrast, masks;

// Pagina 1 bianca con testo nero, pagina 2 nera con testo bianco.
async function contrastPages() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const [paper, ink] of [[1, 0], [0, 1]]) {
    const page = doc.addPage([600, 800]);
    page.drawRectangle({x:0, y:0, width:600, height:800, color:rgb(paper, paper, paper)});
    for (let y = 780; y > 0; y -= 20) page.drawText('Testo da evidenziare '.repeat(4), {x:20, y, size:14, font, color:rgb(ink, ink, ink)});
  }
  return Buffer.from(await doc.save());
}
// Maschere a 1 bit 16 × 2 (0 = punto dipinto, il contrario con Decode [1 0]): due diverse a
// pagina 1, la stessa ripetuta dodici volte a pagina 2.
async function maskPages() {
  const doc = await PDFDocument.create(), {context} = doc;
  const mask = extra => context.register(context.flateStream(Uint8Array.from([0x0f,0xff, 0xff,0xfe]),
    {Type:'XObject', Subtype:'Image', Width:16, Height:2, ImageMask:true, BitsPerComponent:1, ...extra}));
  const add = (content, XObject) => {
    const page = doc.addPage([400, 300]);
    page.node.set(PDFName.of('Resources'), context.obj({XObject}));
    page.node.set(PDFName.of('Contents'), context.register(context.flateStream(content)));
  };
  add('1 0 0 rg q 160 0 0 20 40 200 cm /A Do Q q 160 0 0 20 40 100 cm /B Do Q', {A:mask(), B:mask({Decode:[1, 0]})});
  add(Array.from({length:12}, (_, i) => `q 32 0 0 4 ${20 + i * 20} ${40 + i * 20} cm /A Do Q`).join(' '), {A:mask()});
  return Buffer.from(await doc.save());
}

before(async () => {
  contrast = await contrastPages();
  masks = await maskPages();
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < 2; i++) {
    const page = doc.addPage([600, 800]);
    for (let y = 740; y > 60; y -= 40) page.drawText(`Pagina ${i + 1}, riga ${(740 - y) / 40 + 1}: testo da evidenziare`, {x:50, y, size:16, font});
    if (i === 1) page.setRotation(degrees(90));
  }
  buffer = Buffer.from(await doc.save());
  await new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', ok); });
  url = 'http://127.0.0.1:' + server.address().port;
});
after(() => server.close());

test('Area da tastiera: funzioni pure', async () => {
  const {nudgeRect, startRect, describeArea} = await import(pathToFileURL(path.resolve('web/area-highlight.js')).href);
  assert.deepEqual(nudgeRect([10,10,50,30], [1,0], false, 20, 4, [100,100]), [30,10,70,30]);
  assert.deepEqual(nudgeRect([10,10,50,30], [1,0], false, 80, 4, [100,100]), [60,10,100,30], 'fermo al bordo destro');
  assert.deepEqual(nudgeRect([10,10,50,30], [-1,-1], false, 80, 4, [100,100]), [0,0,40,20], 'fermo in alto a sinistra');
  assert.deepEqual(nudgeRect([10,10,50,30], [1,1], true, 80, 4, [100,100]), [10,10,100,100], 'ridimensionato fino al bordo');
  assert.deepEqual(nudgeRect([10,10,50,30], [-1,-1], true, 80, 4, [100,100]), [10,10,14,14], 'dimensione minima');
  assert.deepEqual(startRect([0,0,200,400], 4), [50,150,150,250]);
  assert.equal(describeArea(2, [72,144,216,180], 1), "Pagina 2 · 25 mm da sinistra, 51 mm dall'alto · 51 × 13 mm");
  assert.equal(describeArea(1, [0,0,144,72], 2, (it, en) => en), 'Page 1 · 0 mm from left, 0 mm from top · 25 × 13 mm');
});

// Lingua scelta come l'utente, dal menu Strumenti del lettore: vale per i PDF aperti dopo.
async function chooseLanguage(page, value) {
  await page.locator('#toolsButton').click();
  await page.locator('#readerLanguage').selectOption(value);
  await page.locator('#readerTools').evaluate(menu => menu.hidePopover?.());
}
// Annotazioni di ogni pagina, lette con pdf-lib.
async function annotations(bytes) {
  const doc = await PDFDocument.load(bytes);
  return doc.getPages().map(page => (page.node.lookupMaybe(PDFName.of('Annots'), PDFArray)?.asArray() || [])
    .map(ref => doc.context.lookup(ref, PDFDict))
    .map(dict => ({
      type: dict.lookup(PDFName.of('Subtype')).asString().slice(1),
      rect: dict.lookup(PDFName.of('Rect'), PDFArray).asArray().map(n => n.asNumber()),
      quads: dict.lookupMaybe(PDFName.of('QuadPoints'), PDFArray)?.asArray().map(n => n.asNumber()),
    })));
}
const quadBounds = q => {
  const xs = q.filter((_, i) => i % 2 === 0), ys = q.filter((_, i) => i % 2 === 1);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
};
const near = (a, b, label, tolerance = 1.5) => a.forEach((v, i) =>
  assert.ok(Math.abs(v - b[i]) <= tolerance, `${label}: ${a.map(n => n.toFixed(1))} invece di ${b.map(n => n.toFixed(1))}`));
const plus = (rect, d) => rect.map((v, i) => v + d[i]);

const engines = (process.env.PDF_TEST_ENGINES || 'msedge').split(',');
if (process.env.PDF_TEST_DESKTOP) engines.push('windows');
for (const engine of engines) {
  test('Evidenziatore ad area da tastiera · ' + engine, {timeout:300000}, async t => {
    const desktop = engine === 'windows';
    const chromiumBased = desktop || !['firefox','webkit'].includes(engine);
    const type = {firefox,webkit}[engine] || chromium;
    // Nome con «windows» per la parte desktop, come chiesto dal compito.
    const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'pdf-area-keyboard-' + (desktop ? 'windows-' : engine + '-')));
    const session = desktop
      ? await _electron.launch({executablePath:path.resolve('release/PDF Reader-win-' + process.arch + '/PDF Reader.exe'), args:['--user-data-dir=' + profile]})
      : await type.launchPersistentContext(profile, {headless:true, serviceWorkers:'block', viewport:{width:1100, height:800}, ...(type === chromium ? {channel:engine} : {})});
    t.after(async () => {
      if (desktop) {
        const child = session.process();
        const closed = session.waitForEvent('close');
        await Promise.race([session.evaluate(({app}) => { setImmediate(() => app.exit(0)); }).catch(() => {}), new Promise(resolve => setTimeout(resolve, 10000))]);
        await Promise.race([closed, new Promise(resolve => setTimeout(resolve, 10000))]);
        if (child.exitCode === null && !child.killed) child.kill();
      } else await session.close();
      await fs.rm(profile, {recursive:true, force:true, maxRetries:5}).catch(() => {});
    });
    const page = desktop ? await session.firstWindow() : session.pages()[0] || await session.newPage();
    if (desktop) await page.setViewportSize({width:1100, height:800});
    page.setDefaultTimeout(15000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    if (!desktop) await page.goto(url);
    await page.waitForFunction(() => typeof document.querySelector('#files')?.onchange === 'function');

    const open = async (name, bytes) => {
      await page.locator('#files').setInputFiles({name, mimeType:'application/pdf', buffer:bytes});
      const frame = await (await page.locator(`iframe[title="${name}"]`).elementHandle()).contentFrame();
      await frame.locator('.page[data-loaded="true"] canvas').first().waitFor({timeout:30000});
      await frame.evaluate(() => { PDFViewerApplication.pdfViewer.currentScaleValue = '1'; });
      await frame.waitForFunction(() => PDFViewerApplication.pdfViewer.currentScale === 1);
      await frame.locator('#editorAreaHighlightButton:not([disabled])').waitFor();
      return frame;
    };
    let frame = await open('tastiera.pdf', buffer);
    const button = () => frame.locator('#editorAreaHighlightButton');
    const area = () => frame.locator('#areaHighlightKeyboard');
    const status = () => frame.locator('#areaHighlightStatus');
    const rect = async () => (await area().getAttribute('data-rect')).split(',').map(Number);
    const focused = () => frame.evaluate(() => document.activeElement?.id || document.activeElement?.tagName);
    const pressed = async () => await button().getAttribute('aria-pressed') === 'true';
    const count = () => frame.evaluate(() => document.querySelectorAll('.highlightEditor').length);
    const expectCount = async (n, label) => {
      const ok = await frame.waitForFunction(n => document.querySelectorAll('.highlightEditor').length === n, n, {timeout:5000}).then(() => true, () => false);
      if (!ok) assert.fail(`${label}: attese ${n} aree, trovate ${await count()}`);
    };
    // Avvio da tastiera: focus sul pulsante e Invio.
    const startFromKeyboard = async () => {
      await button().focus();
      await page.keyboard.press('Enter');
      await frame.waitForFunction(() => document.activeElement?.id === 'areaHighlightKeyboard');
    };
    const backOnButton = () => frame.waitForFunction(() => document.activeElement?.id === 'editorAreaHighlightButton');
    // Il rettangolo a schermo coincide con quello in punti PDF, convertito con la vista corrente.
    const drawnWhereExpected = async label => {
      await page.waitForTimeout(0);
      const [shown, expected] = await frame.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => {
        const el = document.getElementById('areaHighlightKeyboard'), n = Number(el.dataset.page);
        const view = PDFViewerApplication.pdfViewer.getPageView(n - 1), div = view.div;
        const k = view.viewport.width / div.clientWidth, r = div.getBoundingClientRect();
        const [x1, y1, x2, y2] = el.dataset.rect.split(',').map(Number);
        const [a, b] = view.viewport.convertToViewportPoint(x1, y1), [c, d] = view.viewport.convertToViewportPoint(x2, y2);
        const box = el.getBoundingClientRect();
        resolve([[box.left, box.top, box.right, box.bottom],
          [Math.min(a, c), Math.min(b, d), Math.max(a, c), Math.max(b, d)].map((v, i) => v / k + (i % 2 ? r.top + div.clientTop : r.left + div.clientLeft))]);
      }))));
      near(shown, expected, label);
    };
    // Pixel CSS per punto PDF della pagina n alla scala corrente.
    const pixelsPerPoint = n => frame.evaluate(n => {
      const view = PDFViewerApplication.pdfViewer.getPageView(n - 1);
      return view.div.clientWidth / (view.viewport.width / view.viewport.scale);
    }, n);
    // Rettangolo rispetto alla pagina: le frecce possono far scorrere la vista per tenerlo visibile.
    const onPage = async n => {
      const [a, p] = [await area().boundingBox(), await frame.locator(`.page[data-page-number="${n}"]`).boundingBox()];
      return {x:a.x - p.x, y:a.y - p.y, width:a.width, height:a.height};
    };
    const confirmed = [];

    await t.test('attiva, sposta, ridimensiona e conferma', async () => {
      assert.equal(await pressed(), false);
      await startFromKeyboard();
      assert.ok(await pressed(), 'strumento attivo');
      assert.ok(await frame.locator('#areaHighlightHint').isVisible(), 'istruzioni visibili');
      assert.match(await frame.locator('#areaHighlightHelp').textContent(), /Frecce: sposta · Maiusc\+frecce: ridimensiona/);
      assert.match(await status().textContent(), /^Pagina 1 · \d+ mm da sinistra, \d+ mm dall'alto · \d+ × \d+ mm$/);
      // Nella parte visibile della pagina attiva.
      const box = await area().boundingBox(), viewer = await frame.locator('#viewerContainer').boundingBox();
      const sheet = await frame.locator('.page[data-page-number="1"]').boundingBox();
      for (const outer of [viewer, sheet]) assert.ok(box.x >= outer.x && box.y >= outer.y && box.x + box.width <= outer.x + outer.width && box.y + box.height <= outer.y + outer.height, 'rettangolo nella parte visibile della pagina');
      await drawnWhereExpected('rettangolo iniziale');
      const r0 = await rect();
      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('ArrowRight');
      near(await rect(), plus(r0, [20,0,20,0]), 'due frecce a destra', 0.01);
      await page.keyboard.press('ArrowUp');
      near(await rect(), plus(r0, [20,10,20,10]), 'freccia in su', 0.01);
      await page.keyboard.press('Shift+ArrowRight');
      await page.keyboard.press('Shift+ArrowDown');
      near(await rect(), plus(r0, [20,0,30,10]), 'Maiusc+frecce: più largo e più alto verso il basso', 0.01);
      await page.keyboard.press('Alt+ArrowLeft');
      near(await rect(), plus(r0, [19,0,29,10]), 'Alt+freccia: un punto', 0.01);
      assert.equal(page.url().startsWith(desktop ? 'reader:' : url), true, 'Alt+freccia non torna indietro nella cronologia');
      await drawnWhereExpected('dopo gli spostamenti');
      // Al bordo: il rettangolo si ferma e lo stato non si ripete.
      await status().evaluate(el => {
        window.statusChanges = 0;
        new MutationObserver(() => window.statusChanges++).observe(el, {childList:true, characterData:true, subtree:true});
      });
      for (let i = 0; i < 40; i++) await page.keyboard.press('ArrowLeft');
      const atEdge = await rect();
      assert.ok(Math.abs(atEdge[0]) < 0.01, 'bordo sinistro della pagina: ' + atEdge);
      const changes = await frame.evaluate(() => window.statusChanges);
      const text = await status().textContent();
      assert.match(text, /· 0 mm da sinistra,/);
      for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowLeft');
      assert.deepEqual(await rect(), atEdge);
      assert.equal(await frame.evaluate(() => window.statusChanges), changes, 'nessun annuncio ripetuto al bordo');
      await page.keyboard.press('ArrowRight');
      confirmed.push({page:1, rect:await rect()});
      await page.keyboard.press('Enter');
      await expectCount(1, 'una conferma');
      await backOnButton();
      assert.equal(await pressed(), false, 'strumento spento dopo la conferma');
      assert.equal(await area().count(), 0);
      assert.equal(await frame.locator('#areaHighlightHint').isVisible(), false, 'istruzioni nascoste');
      assert.equal(await status().textContent(), '');
      await page.waitForTimeout(300);
      assert.equal(await count(), 1, 'una sola annotazione');
    });

    await t.test('Esc annulla, F6 esce, frecce nei campi di testo', async () => {
      await startFromKeyboard();
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('Escape');
      await backOnButton();
      assert.equal(await pressed(), false);
      assert.equal(await area().count(), 0);
      await page.waitForTimeout(300);
      assert.equal(await count(), 1, 'nessuna annotazione dopo Esc');
      // F6 porta il focus ai comandi del lettore e la proposta si annulla.
      await startFromKeyboard();
      await page.keyboard.press('F6');
      await page.waitForFunction(() => document.activeElement?.id === 'toolsButton');
      await frame.waitForFunction(() => !document.getElementById('areaHighlightKeyboard'));
      assert.equal(await pressed(), false);
      assert.equal(await count(), 1, 'nessuna annotazione dopo F6');
      // Strumento acceso con il mouse: nessun rettangolo proposto; le frecce nel campo di
      // ricerca muovono il cursore del testo.
      await button().click();
      assert.ok(await pressed());
      assert.equal(await area().count(), 0, 'il clic del mouse non propone rettangoli');
      await frame.locator('#viewFindButton').click();
      const find = frame.locator('#findInput');
      await find.fill('abcd');
      await find.press('End');
      await find.press('ArrowLeft');
      await find.press('ArrowLeft');
      assert.equal(await find.evaluate(el => el.selectionStart), 2, 'frecce nel campo di testo');
      await find.press('Enter');
      assert.equal(await area().count(), 0, 'Invio nel campo di ricerca non propone rettangoli');
      // Invio nel documento propone il rettangolo anche con lo strumento acceso dal mouse.
      await frame.locator('#viewerContainer').focus();
      await page.keyboard.press('Enter');
      await frame.waitForFunction(() => document.activeElement?.id === 'areaHighlightKeyboard');
      await page.keyboard.press('Escape');
      await backOnButton();
      assert.equal(await count(), 1);
      await frame.locator('#viewFindButton').click();
    });

    await t.test('zoom e rotazione di 90°', async () => {
      await startFromKeyboard();
      const before = await area().boundingBox(), r = await rect(), text = await status().textContent();
      await frame.evaluate(() => { PDFViewerApplication.pdfViewer.currentScaleValue = '2'; });
      await frame.waitForFunction(() => PDFViewerApplication.pdfViewer.currentScale === 2);
      await drawnWhereExpected('zoom 200%');
      const after = await area().boundingBox();
      // Doppio a meno degli arrotondamenti dei bordi della pagina (1 %).
      assert.ok(Math.abs(after.width - 2 * before.width) <= 0.01 * after.width + 1 && Math.abs(after.height - 2 * before.height) <= 0.01 * after.height + 1, `zoom: ${before.width}×${before.height} → ${after.width}×${after.height}`);
      assert.deepEqual(await rect(), r, 'stessa area in punti PDF');
      assert.equal(await status().textContent(), text, 'stesse misure in millimetri');
      assert.equal(await focused(), 'areaHighlightKeyboard', 'il focus resta sul rettangolo');
      // Spostamento a schermo alla nuova scala: 10 punti.
      const ppp = await pixelsPerPoint(1);
      const b1 = await onPage(1);
      await page.keyboard.press('ArrowRight');
      const b2 = await onPage(1);
      assert.ok(Math.abs(b2.x - b1.x - 10 * ppp) < 1.5, `freccia a 200%: ${b2.x - b1.x} px invece di ${10 * ppp}`);
      // Rotazione della vista durante la scelta: l'area resta sullo stesso contenuto.
      const turned = await rect();
      await frame.evaluate(() => { PDFViewerApplication.pdfViewer.pagesRotation = 90; });
      await frame.waitForFunction(() => PDFViewerApplication.pdfViewer.getPageView(0).viewport.rotation === 90);
      await drawnWhereExpected('vista ruotata di 90°');
      assert.deepEqual(await rect(), turned);
      await frame.evaluate(() => { PDFViewerApplication.pdfViewer.pagesRotation = 0; });
      await frame.waitForFunction(() => PDFViewerApplication.pdfViewer.getPageView(0).viewport.rotation === 0);
      confirmed.push({page:1, rect:await rect()});
      await page.keyboard.press('Enter');
      await expectCount(2, 'conferma dopo zoom e rotazione');
      await backOnButton();
      await frame.evaluate(() => { PDFViewerApplication.pdfViewer.currentScaleValue = '1'; });
      await frame.waitForFunction(() => PDFViewerApplication.pdfViewer.currentScale === 1);

      // Pagina 2 ruotata di 90° nel file: le frecce seguono la direzione vista a schermo.
      await frame.evaluate(() => { PDFViewerApplication.page = 2; });
      await frame.waitForFunction(() => PDFViewerApplication.page === 2 && PDFViewerApplication.pdfViewer.getPageView(1).viewport.rotation === 90);
      await frame.locator('.page[data-page-number="2"][data-loaded="true"] canvas').waitFor();
      await startFromKeyboard();
      assert.match(await status().textContent(), /^Pagina 2 · /);
      await drawnWhereExpected('pagina 2 ruotata');
      const p = await pixelsPerPoint(2);
      const moves = [['ArrowRight', [10,0,0,0]], ['ArrowDown', [0,10,0,0]], ['Shift+ArrowRight', [0,0,10,0]], ['Shift+ArrowDown', [0,0,0,10]]];
      for (const [key, [dx, dy, dw, dh]] of moves) {
        const a = await onPage(2);
        await page.keyboard.press(key);
        const b = await onPage(2);
        near([b.x - a.x, b.y - a.y, b.width - a.width, b.height - a.height], [dx * p, dy * p, dw * p, dh * p], key + ' sulla pagina ruotata');
      }
      await drawnWhereExpected('pagina 2 dopo gli spostamenti');
      confirmed.push({page:2, rect:await rect()});
      await page.keyboard.press('Enter');
      await expectCount(3, 'conferma sulla pagina ruotata');
      await backOnButton();
    });

    let saved;
    await t.test('Annulla/Ripristina, salvataggio e riapertura', async () => {
      await page.keyboard.press('Control+z');
      await expectCount(2, 'Ctrl+Z');
      await page.keyboard.press('Control+y');
      await expectCount(3, 'Ctrl+Y');
      await frame.waitForFunction(() => PDFViewerApplication.pdfViewer.annotationEditorMode === 0);
      saved = Buffer.from(await frame.evaluate(async () => {
        const bytes = await PDFViewerApplication.pdfDocument.saveDocument();
        let text = '';
        for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        return btoa(text);
      }), 'base64');
      const pages = await annotations(saved);
      assert.deepEqual(pages.map(list => list.map(a => a.type)), [['Highlight','Highlight'], ['Highlight']]);
      for (const n of [1, 2]) {
        const wanted = confirmed.filter(c => c.page === n).map(c => c.rect).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
        const found = pages[n - 1].map(a => quadBounds(a.quads)).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
        wanted.forEach((r, i) => near(found[i], r, `QuadPoints pagina ${n}`));
      }
      const reopened = await open('riaperto.pdf', saved);
      const types = await reopened.evaluate(async () => {
        const list = [];
        for (const n of [1, 2]) list.push((await (await PDFViewerApplication.pdfDocument.getPage(n)).getAnnotations()).map(a => a.subtype));
        return list;
      });
      assert.deepEqual(types, [['Highlight','Highlight'], ['Highlight']], 'PDF riaperto');
      await page.locator('#tabs [role="tab"]', {hasText:'tastiera.pdf'}).click();
    });

    await t.test('albero di accessibilità', async () => {
      await frame.evaluate(() => { PDFViewerApplication.page = 1; });
      assert.equal(await frame.getByRole('button', {name:'Evidenzia area', pressed:false}).count(), 1);
      await startFromKeyboard();
      // Albero calcolato da Playwright (ruoli e nomi ARIA), su ogni motore.
      const snapshot = await frame.locator('body').ariaSnapshot();
      assert.match(snapshot, /application "Area da evidenziare"/);
      assert.match(snapshot, /status: Pagina 1 · \d+ mm da sinistra/);
      assert.equal(await frame.getByRole('button', {name:'Evidenzia area', pressed:true}).count(), 1);
      assert.equal(await area().getAttribute('aria-describedby'), 'areaHighlightHelp');
      if (chromiumBased) {
        // Albero di accessibilità del browser (Chromium, protocollo CDP).
        const cdp = await page.context().newCDPSession(page);
        const {frameTree} = await cdp.send('Page.getFrameTree');
        const frameId = frameTree.childFrames.find(f => f.frame.name === frame.name() || f.frame.url === frame.url())?.frame.id;
        const {nodes} = await cdp.send('Accessibility.getFullAXTree', frameId ? {frameId} : {});
        const value = (node, key) => node[key]?.value;
        const app = nodes.find(n => value(n, 'role') === 'application' && value(n, 'name') === 'Area da evidenziare');
        assert.ok(app, 'nodo «application» nell\'albero del browser');
        assert.match(value(app, 'description') || '', /Frecce: sposta/);
        assert.ok(app.properties?.some(p => p.name === 'focused' && p.value.value === true), 'il rettangolo ha il focus');
        const live = nodes.find(n => value(n, 'role') === 'status');
        assert.ok(live?.properties?.some(p => p.name === 'live' && p.value.value === 'polite'), 'stato annunciato con aria-live polite');
        await cdp.detach();
      }
      await page.keyboard.press('Escape');
      await backOnButton();
    });

    await t.test('contrasto elevato', async () => {
      await page.emulateMedia({forcedColors:'active'});
      await startFromKeyboard();
      const style = await area().evaluate(el => {
        const s = getComputedStyle(el);
        return {border:s.borderTopStyle, width:parseFloat(s.borderTopWidth), outline:s.outlineStyle, outlineWidth:parseFloat(s.outlineWidth), forced:matchMedia('(forced-colors: active)').matches};
      });
      assert.ok(style.forced, 'contrasto elevato attivo');
      assert.ok(style.border === 'dashed' && style.width >= 3, 'bordo del rettangolo: ' + JSON.stringify(style));
      assert.ok(style.outline === 'solid' && style.outlineWidth >= 3, 'anello di focus: ' + JSON.stringify(style));
      await page.keyboard.press('Escape');
      await backOnButton();
      await page.emulateMedia({forcedColors:'none'});
    });

    await t.test('Invio tenuto premuto per confermare', async () => {
      const before = await count();
      await startFromKeyboard();
      await page.keyboard.up('Enter');
      await page.keyboard.down('Enter');
      await expectCount(before + 1, 'Invio tenuto premuto');
      await backOnButton();
      // Ripetizioni automatiche (event.repeat) con il focus già tornato al pulsante.
      for (let i = 0; i < 5; i++) await page.keyboard.down('Enter');
      await page.keyboard.up('Enter');
      assert.equal(await pressed(), false, 'lo strumento resta spento');
      assert.equal(await focused(), 'editorAreaHighlightButton', 'il focus resta sul pulsante');
      assert.equal(await count(), before + 1, 'una sola annotazione');
      // Una pressione nuova funziona ancora.
      await startFromKeyboard();
      await page.keyboard.press('Escape');
      await backOnButton();
    });

    await t.test('visibile su pagina bianca, nera e con tema scuro', async () => {
      frame = await open('contrasto.pdf', contrast);
      // Pixel veri dello schermo: una riga da 12 pixel prima del bordo sinistro a 4 dentro, e
      // l'interno del rettangolo. Si decodificano nella pagina, senza altre librerie.
      const pixels = async () => {
        const a = await area().boundingBox();
        const x = Math.round(a.x) - 12, y = Math.round(a.y), width = 112, height = Math.round(a.height);
        // Schermata intera: nella finestra fuori schermo di Electron il ritaglio di Playwright
        // restituiva l'interno del rettangolo senza testo.
        const png = (await page.screenshot()).toString('base64');
        return page.evaluate(async ({png, x, y, width, height}) => {
          const image = await createImageBitmap(new Blob([Uint8Array.from(atob(png), c => c.charCodeAt(0))], {type:'image/png'}));
          const canvas = document.createElement('canvas');
          canvas.width = width; canvas.height = height;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(image, -x, -y);
          const read = (...box) => { const {data} = ctx.getImageData(...box); return Array.from({length:data.length / 4}, (_, i) => [...data.subarray(i * 4, i * 4 + 3)]); };
          return {outside:read(0, 0, 4, height), edge:read(0, 40, 16, 1), inside:read(20, 10, width - 20, height - 20)};
        }, {png, x, y, width, height});
      };
      const light = ([r, g, b]) => [r, g, b].map(v => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
      const ratio = (a, b) => (Math.max(light(a), light(b)) + 0.05) / (Math.min(light(a), light(b)) + 0.05);
      const close = (a, b) => a.every((v, i) => Math.abs(v - b[i]) <= 16);
      const theme = page.getByRole('button', {name:'Tema scuro'});
      const initial = await theme.getAttribute('aria-pressed');
      for (const dark of [false, true]) for (const n of [1, 2]) {
        const label = `pagina ${n === 1 ? 'bianca' : 'nera'}, tema ${dark ? 'scuro' : 'chiaro'}`;
        if (await theme.getAttribute('aria-pressed') !== String(dark)) await theme.click();
        await frame.waitForFunction(theme => document.documentElement.dataset.theme === theme, dark ? 'dark' : 'light');
        await frame.evaluate(n => { PDFViewerApplication.page = n; }, n);
        await frame.locator(`.page[data-page-number="${n}"][data-loaded="true"] canvas`).waitFor();
        await startFromKeyboard();
        await drawnWhereExpected(label);
        const {outside, edge, inside} = await pixels(), seen = `${label}: ${JSON.stringify(edge)}`;
        // Fondo della pagina accanto al rettangolo: la mediana ignora le righe di testo.
        const background = outside.sort((a, b) => light(a) - light(b))[outside.length >> 1];
        assert.equal(light(background) < 0.05, (n === 2) !== dark, `${label}: fondo ${background}`);
        const ring = edge.find(p => close(p, [0, 0x60, 0xdf])), halo = edge.find(p => close(p, [255, 255, 255]));
        assert.ok(ring, 'anello blu · ' + seen);
        assert.ok(halo, 'alone bianco · ' + seen);
        assert.ok(Math.max(ratio(ring, background), ratio(halo, background)) >= 3, 'anello o alone distinti dalla pagina · ' + seen);
        const tones = inside.map(light).sort((a, b) => a - b);
        const text = (tones.at(-1) + 0.05) / (tones[0] + 0.05);
        assert.ok(text >= 4.5, `${label}: testo leggibile sotto il rettangolo, contrasto ${text.toFixed(1)}`);
        await page.keyboard.press('Escape');
        await backOnButton();
      }
      if (await theme.getAttribute('aria-pressed') !== initial) await theme.click();
    });

    const images = () => frame.locator('#readerImagesDialog');
    const openImages = async () => {
      await frame.locator('#secondaryToolbarToggleButton').click();
      await frame.locator('#readerCopyImages').click();
      await frame.locator('#readerImagesDialog[open]').waitFor();
    };
    await t.test('Copia immagine: maschere a 1 bit', async () => {
      frame = await open('maschere.pdf', masks);
      // Solo l'elenco e le anteprime (qui a dimensione reale): nessun uso degli appunti.
      const listed = async n => {
        await frame.evaluate(n => { PDFViewerApplication.page = n; }, n);
        await openImages();
        await images().getByRole('status').filter({hasText:/Seleziona un’immagine|non contiene|Impossibile/}).waitFor();
        const list = await images().locator('#readerImagesList button').evaluateAll(items => items.map(item => {
          const canvas = item.querySelector('canvas'), {data} = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
          return [item.textContent, Array.from({length:data.length / 4}, (_, i) => ({'0,0,0,255':'#', '255,255,255,255':'.'})[data.subarray(i * 4, i * 4 + 4).join()] || '?').join('')];
        }));
        await page.keyboard.press('Escape');
        await frame.locator('#readerImagesDialog:not([open])').waitFor({state:'attached'});
        return list;
      };
      const drawn = '####............' + '...............#', inverse = '....############' + '###############.';
      const wanted = [
        [['Immagine 1 · 16 × 2 px', drawn], ['Immagine 2 · 16 × 2 px', inverse]],
        [['Immagine 1 · 16 × 2 px', drawn]],
      ];
      for (const bitmap of [true, false]) {
        // Senza OffscreenCanvas nel worker, come in WebKit per Windows, PDF.js consegna i bit della
        // maschera invece di un ImageBitmap.
        if (!bitmap) await frame.evaluate(async () => {
          const app = PDFViewerApplication;
          window.originalDocument = app.pdfDocument;
          app.pdfDocument = await pdfjsLib.getDocument({data:await app.pdfDocument.getData(), isOffscreenCanvasSupported:false}).promise;
        });
        // getOperatorList non raggruppa mai le maschere: «Repeat» e «Group» esistono solo nel disegno.
        const forms = await frame.evaluate(async () => {
          const {OPS} = pdfjsLib, page = await PDFViewerApplication.pdfDocument.getPage(2), {fnArray, argsArray} = await page.getOperatorList();
          const names = fnArray.map(fn => Object.keys(OPS).find(key => OPS[key] === fn)).filter(name => /ImageMask/.test(name));
          const mask = await new Promise(resolve => page.objs.get(argsArray[fnArray.indexOf(OPS.paintImageMaskXObject)][0].data, resolve));
          return {names, bitmap:!!mask.bitmap};
        });
        assert.deepEqual(forms, {names:Array(12).fill('paintImageMaskXObject'), bitmap:bitmap && engine !== 'webkit'}, 'operatori provati');
        for (const n of [1, 2]) assert.deepEqual(await listed(n), wanted[n - 1], `pagina ${n}, ${bitmap ? 'ImageBitmap' : 'bit della maschera'}`);
      }
      await frame.evaluate(async () => {
        const copy = PDFViewerApplication.pdfDocument;
        PDFViewerApplication.pdfDocument = window.originalDocument;
        await copy.loadingTask.destroy();
      });
    });

    await t.test('lingua cambiata con il PDF già aperto', async () => {
      // La barra di PDF.js resta nella lingua di apertura; suggerimento e finestra no.
      frame = await open('lingua.pdf', buffer);
      await chooseLanguage(page, 'en');
      await startFromKeyboard();
      assert.match(await frame.locator('body').ariaSnapshot(), /application "Area to highlight"/);
      assert.equal(await area().getAttribute('aria-roledescription'), 'area to highlight');
      assert.match(await frame.locator('#areaHighlightHelp').textContent(), /^Arrows: move/);
      assert.match(await status().textContent(), /^Page 1 · /);
      await page.keyboard.press('Escape');
      await backOnButton();
      await openImages();
      await images().getByText('This page contains no raster images.').waitFor();
      const tree = await images().ariaSnapshot();
      assert.match(tree, /dialog "Images · Page 1"/);
      assert.match(tree, /button "Close"/);
      assert.equal(await images().locator('#readerImagesList').getAttribute('aria-label'), 'Page images');
      await page.keyboard.press('Escape');
      await chooseLanguage(page, 'it');
    });

    await t.test('in inglese', async () => {
      // Come l'utente: lingua scelta nel lettore, valida per i PDF aperti dopo. Senza ricaricare:
      // con annotazioni non salvate l'app desktop chiederebbe conferma con una finestra nativa.
      await chooseLanguage(page, 'en');
      frame = await open('english.pdf', buffer);
      assert.equal(await frame.getByRole('button', {name:'Highlight area'}).count(), 1);
      await startFromKeyboard();
      assert.match(await frame.locator('body').ariaSnapshot(), /application "Area to highlight"/);
      assert.match(await frame.locator('#areaHighlightHelp').textContent(), /^Arrows: move · Shift\+arrows: resize/);
      assert.match(await status().textContent(), /^Page 1 · \d+ mm from left, \d+ mm from top · \d+ × \d+ mm$/);
      await page.keyboard.press('Escape');
      await backOnButton();
      await chooseLanguage(page, 'it');
      assert.deepEqual(errors, []);
    });
  });
}
