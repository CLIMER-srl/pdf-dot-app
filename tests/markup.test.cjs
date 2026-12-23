const {test,before,after} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {spawn} = require('node:child_process');
const {pathToFileURL} = require('node:url');
const {PDFDocument,PDFName,PDFArray,PDFDict,StandardFonts,rgb,degrees} = require('pdf-lib');
process.env.PLAYWRIGHT_BROWSERS_PATH ||= path.resolve('.browsers');
const {chromium,firefox,webkit,_electron} = require('playwright-core');
const port = process.env.PDF_MARKUP_TEST_PORT || '9424';
const url = 'http://127.0.0.1:' + port;
const SIZE = 20;
const LINES = [['Prima riga del paragrafo', 700], ['seconda riga del paragrafo', 670]];
const ROTATED = ['Testo su pagina ruotata', 700];
let server, source, helvetica;

before(async () => {
  const doc = await PDFDocument.create();
  helvetica = await doc.embedFont(StandardFonts.Helvetica);
  const one = doc.addPage([600,800]);
  for (const [text, y] of LINES) one.drawText(text,{x:60,y,size:SIZE,font:helvetica,color:rgb(0,0,0)});
  const two = doc.addPage([600,800]);
  two.setRotation(degrees(90));
  two.drawText(ROTATED[0],{x:60,y:ROTATED[1],size:SIZE,font:helvetica,color:rgb(0,0,0)});
  source = Buffer.from(await doc.save());
  server = spawn(process.execPath,['serve.cjs'],{env:{...process.env,PORT:port},windowsHide:true});
  await new Promise((resolve,reject) => {server.stdout.once('data',resolve);server.once('exit',reject);server.once('error',reject);});
});
after(() => server?.kill());

test('Sottolineatura: segmenti, QuadPoints e sottotipo', async () => {
  const {bar, quadPoints, retype, tag} = await import(pathToFileURL(path.resolve('web/markup.js')).href);
  const box = {x:0.1, y:0.2, width:0.4, height:0.1};
  const near = (a, b) => Object.keys(b).forEach(k => assert.ok(Math.abs(a[k] - b[k]) < 1e-9, `${k}: ${a[k]} ≠ ${b[k]}`));
  // Testo orizzontale: sotto la riga e a metà altezza.
  const under = bar(box, 0, 'underline'), strike = bar(box, 0, 'strikeout');
  near(under, {x:0.1, width:0.4});
  assert.ok(under.y > 0.2 + 0.07 && under.y + under.height < 0.3, 'sottolineatura nella parte bassa');
  assert.ok(Math.abs(strike.y + strike.height / 2 - 0.25) < 1e-9, 'barra a metà');
  // Testo ruotato: il segmento segue il verso dei glifi.
  const r90 = bar(box, 90, 'underline'), r270 = bar(box, 270, 'underline'), r180 = bar(box, 180, 'underline');
  near(r90, {y:0.2, height:0.1}); near(r270, {y:0.2, height:0.1});
  assert.ok(r90.x + r90.width < 0.1 + 0.4 * 0.3, 'a 90° i glifi guardano a destra: segmento a sinistra');
  assert.ok(r270.x > 0.1 + 0.4 * 0.7, 'a 270° segmento a destra');
  assert.ok(r180.y + r180.height < 0.2 + 0.1 * 0.3, 'a 180° segmento in alto');
  assert.deepEqual([...quadPoints([box], [0, 0], [600, 800])].map(Math.round), [60,640,300,640,60,560,300,560]);

  const quads = kind => '/QuadPoints [1 2 3 4 5 6 7 8 ' + tag(kind).join(' ') + ']';
  const before = '1 0 obj\n<< /Type /Annot /Subtype /Highlight /Rect [0 0 1 1] /QuadPoints [1 2 3 4 5 6 7 8] /T (Mario) >>\nendobj\n'
    + '2 0 obj\n<< /Type /Annot /Subtype /Highlight ' + quads('underline') + ' /CA 1 /AP << /N 3 0 R>>>>\nendobj\n'
    + '4 0 obj\n<< /Type /Annot /Subtype /Highlight ' + quads('strikeout') + '>>\nendobj\nxref';
  const after = Buffer.from(retype(Uint8Array.from(Buffer.from(before,'latin1')))).toString('latin1');
  assert.equal(after.length, before.length, 'stessa lunghezza: la tabella xref resta valida');
  assert.match(after, /1 0 obj\n<< \/Type \/Annot \/Subtype \/Highlight .*\(Mario\)/, 'le evidenziazioni restano');
  assert.match(after, /2 0 obj\n<< \/Type \/Annot \/Subtype \/Underline \/QuadPoints \[1 2 3 4 5 6 7 8 +\] \/CA 1 \/AP/);
  assert.match(after, /4 0 obj\n<< \/Type \/Annot \/Subtype \/StrikeOut \/QuadPoints \[1 2 3 4 5 6 7 8 +\]>>/);
  assert.ok(!after.includes(String(tag('underline')[0])), 'contrassegno tolto');
});

// Annotazioni di una pagina del PDF, lette con pdf-lib.
async function annotations(bytes) {
  const doc = await PDFDocument.load(bytes);
  return doc.getPages().map(page => (page.node.lookupMaybe(PDFName.of('Annots'), PDFArray)?.asArray() || [])
    .map(ref => doc.context.lookup(ref, PDFDict))
    .map(dict => ({
      type: dict.lookup(PDFName.of('Subtype')).asString().slice(1),
      quads: dict.lookupMaybe(PDFName.of('QuadPoints'), PDFArray)?.asArray().map(n => n.asNumber()),
      rect: dict.lookup(PDFName.of('Rect'), PDFArray).asArray().map(n => n.asNumber()),
      author: dict.has(PDFName.of('T')),
      appearance: dict.has(PDFName.of('AP')),
    })));
}
// Riquadro di un quadrilatero [x1,y1,x2,y2] in coordinate PDF.
const bounds = (quads, i) => {
  const q = quads.slice(i * 8, i * 8 + 8), xs = q.filter((_, k) => k % 2 === 0), ys = q.filter((_, k) => k % 2 === 1);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
};
// Il quadrilatero copre la riga: dall'inizio alla fine del testo, sopra e sotto la linea di base.
function covers(quad, [text, baseline], label) {
  const [x1,y1,x2,y2] = quad, width = helvetica.widthOfTextAtSize(text, SIZE);
  assert.ok(Math.abs(x1 - 60) < 3 && Math.abs(x2 - (60 + width)) < 3, `${label}: da 60 a ${(60 + width).toFixed(1)}, trovato ${x1.toFixed(1)}–${x2.toFixed(1)}`);
  assert.ok(y1 < baseline - 2 && y2 > baseline + SIZE * 0.6 && y2 - y1 < SIZE * 1.6, `${label}: altezza della riga ${y1.toFixed(1)}–${y2.toFixed(1)}`);
}

const PASSWORD = 'prova-offline-43'; // tests/privacy-password.pdf, come in privacy.test.cjs

const engines = (process.env.PDF_TEST_ENGINES || 'msedge').split(',');
if (process.env.PDF_TEST_DESKTOP) engines.push('windows');
for (const engine of engines) {
  test('Sottolineatura e testo barrato: ' + engine, {timeout:300000}, async t => {
    const desktop = engine === 'windows';
    const type = {firefox,webkit}[engine] || chromium;
    const profile = await fs.mkdtemp(path.join(os.tmpdir(),'pdf-markup-' + engine + '-'));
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
    t.after(() => close(session));
    const errors = [];
    const start = async () => {
      const page = desktop ? await session.firstWindow() : session.pages()[0] || await session.newPage();
      if (desktop) await page.setViewportSize({width:1100,height:800});
      page.setDefaultTimeout(Number(process.env.PDF_MARKUP_TIMEOUT || 15000));
      page.on('pageerror', err => errors.push(err.message));
      if (!desktop) await page.goto(url);
      await page.waitForFunction(() => typeof document.querySelector('#files')?.onchange === 'function');
      return page;
    };
    let page = await start();
    const frameOf = async name => {
      const frame = await (await page.locator(`iframe[title="${name}.pdf"]`).elementHandle()).contentFrame();
      await frame.locator('.page[data-loaded="true"] canvas').first().waitFor({timeout:30000});
      await frame.locator('.annotationEditorLayer').first().waitFor({state:'attached',timeout:30000});
      await frame.evaluate(() => { PDFViewerApplication.pdfViewer.currentScaleValue = '1'; });
      await frame.waitForFunction(() => PDFViewerApplication.pdfViewer.currentScale === 1);
      return frame;
    };
    const open = async (name, buffer) => {
      await page.locator('#files').setInputFiles({name:name + '.pdf',mimeType:'application/pdf',buffer});
      return frameOf(name);
    };
    const frames2 = frame => frame.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    const marks = frame => frame.evaluate(() => ({
      underline: document.querySelectorAll('.highlightEditor.markupEditor.underline').length,
      strikeout: document.querySelectorAll('.highlightEditor.markupEditor.strikeout').length,
      highlight: document.querySelectorAll('.highlightEditor:not(.markupEditor)').length,
    }));
    const expect = async (frame, want, label) => {
      const ok = await frame.waitForFunction(want => {
        const now = {
          underline: document.querySelectorAll('.highlightEditor.markupEditor.underline').length,
          strikeout: document.querySelectorAll('.highlightEditor.markupEditor.strikeout').length,
          highlight: document.querySelectorAll('.highlightEditor:not(.markupEditor)').length,
        };
        return Object.entries(want).every(([k,v]) => now[k] === v);
      }, want, {timeout:5000}).then(() => true, () => false);
      if (!ok) assert.fail(`${label}: atteso ${JSON.stringify(want)}, trovato ${JSON.stringify(await marks(frame))}`);
    };
    const save = async frame => Buffer.from(await frame.evaluate(async () => {
      const bytes = await PDFViewerApplication.pdfDocument.saveDocument();
      let text = '';
      for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return btoa(text);
    }),'base64');
    const span = (frame, text) => frame.locator('.textLayer span', {hasText:text}).first();

    let frame, saved;
    await t.test('selezione su più righe: Sottolinea dalla barra della selezione', async () => {
      frame = await open('testo', source);
      const [a, b] = [await span(frame, LINES[0][0]).boundingBox(), await span(frame, LINES[1][0]).boundingBox()];
      await page.mouse.move(a.x + 2, a.y + a.height / 2);
      await page.mouse.down();
      await page.mouse.move(b.x + b.width - 2, b.y + b.height / 2, {steps:8});
      await page.mouse.up();
      await frame.locator('.editToolbar .underlineButton').click();
      await expect(frame, {underline:1, strikeout:0, highlight:0}, 'sottolineatura creata');
      // I segmenti stanno nella parte bassa delle due righe.
      const shape = await frame.locator('.markupEditor.underline').boundingBox();
      shape.top = shape.y; shape.bottom = shape.y + shape.height;
      assert.ok(shape.top > a.y + a.height * 0.6 && shape.bottom < b.y + b.height + 2, `sotto le righe: ${JSON.stringify(shape)}`);
      // L'evidenziatore non resta acceso: una nuova selezione non crea niente.
      await frame.waitForFunction(() => !document.getElementById('editorHighlightButton').classList.contains('toggled'));
      await span(frame, LINES[0][0]).dblclick();
      await page.waitForTimeout(400);
      await expect(frame, {underline:1, highlight:0}, 'nessuna evidenziazione automatica');
      await frame.evaluate(() => getSelection().removeAllRanges());
    });

    await t.test('pagina ruotata: Barra dalla barra del visualizzatore', async () => {
      await frame.evaluate(() => { PDFViewerApplication.pdfViewer.currentPageNumber = 2; });
      const target = frame.locator('.page[data-page-number="2"] .textLayer span', {hasText:ROTATED[0]}).first();
      await target.waitFor();
      // Senza selezione il pulsante è spento (selectionchange arriva dopo removeAllRanges).
      await frame.locator('#editorStrikeOutButton[disabled]').waitFor();
      await target.evaluate(el => {
        const range = document.createRange();
        range.selectNodeContents(el);
        getSelection().removeAllRanges();
        getSelection().addRange(range);
      });
      await frame.locator('#editorStrikeOutButton:not([disabled])').click();
      await expect(frame, {underline:1, strikeout:1, highlight:0}, 'testo barrato creato');
      // Sullo schermo la riga è verticale: il segmento è verticale e passa a metà.
      const [line, shape] = [await target.boundingBox(), await frame.locator('.markupEditor.strikeout').boundingBox()];
      assert.ok(line.height > line.width * 3, 'testo verticale sullo schermo');
      assert.ok(shape.width < line.width * 0.3 && shape.height > line.height * 0.9, `segmento verticale: ${JSON.stringify(shape)}`);
      const middle = shape.x + shape.width / 2 - line.x;
      assert.ok(middle > line.width * 0.3 && middle < line.width * 0.7, `a metà della riga: ${middle.toFixed(1)} su ${line.width.toFixed(1)}`);
    });

    await t.test('annulla e ripristina', async () => {
      await frame.evaluate(() => getSelection().removeAllRanges());
      await page.keyboard.press('Control+z');
      await expect(frame, {underline:1, strikeout:0}, 'Ctrl+Z toglie il testo barrato');
      assert.deepEqual((await annotations(await save(frame))).map(list => list.map(a => a.type)), [['Underline'],[]]);
      await frame.locator('#editorUndoButton').click();
      await expect(frame, {underline:0, strikeout:0}, 'Annulla toglie la sottolineatura');
      await page.keyboard.press('Control+y');
      await expect(frame, {underline:1, strikeout:0}, 'Ctrl+Y riporta solo la sottolineatura');
      // Il ripristino non lascia acceso l'evidenziatore.
      await frame.waitForFunction(() => PDFViewerApplication.pdfViewer.annotationEditorMode === 0);
      await frame.locator('#editorRedoButton').click();
      await expect(frame, {underline:1, strikeout:1, highlight:0}, 'Ripristina riporta il testo barrato');
    });

    await t.test('PDF salvato: sottotipi, QuadPoints e segni sul testo', async () => {
      saved = await save(frame);
      const [one, two] = await annotations(saved);
      assert.deepEqual([one.map(a => a.type), two.map(a => a.type)], [['Underline'], ['StrikeOut']]);
      for (const a of [...one, ...two]) {
        assert.ok(a.appearance, 'aspetto /AP');
        assert.ok(!a.author, 'nessun autore provvisorio /T');
      }
      assert.equal(one[0].quads.length, 16, 'un quadrilatero per riga');
      LINES.forEach((line, i) => covers(bounds(one[0].quads, i), line, 'riga ' + (i + 1)));
      assert.equal(two[0].quads.length, 8);
      covers(bounds(two[0].quads, 0), ROTATED, 'pagina ruotata');
      for (const a of [...one, ...two]) {
        const [x1,y1,x2,y2] = a.rect;
        for (let i = 0; i < a.quads.length / 8; i++) {
          const [qx1,qy1,qx2,qy2] = bounds(a.quads, i);
          assert.ok(qx1 >= x1 - 0.5 && qy1 >= y1 - 0.5 && qx2 <= x2 + 0.5 && qy2 <= y2 + 0.5, '/Rect contiene i QuadPoints');
        }
      }
    });

    await t.test('PDF riaperto: i segni cadono sotto e a metà del testo', async () => {
      const reopened = await open('salvato', saved);
      const [one, two] = await annotations(saved);
      const result = await reopened.evaluate(async ({checks}) => {
        const out = [];
        for (const {pageNumber, quads, color, band} of checks) {
          const page = await PDFViewerApplication.pdfDocument.getPage(pageNumber);
          const viewport = page.getViewport({scale:2});
          const canvas = document.createElement('canvas');
          canvas.width = viewport.width; canvas.height = viewport.height;
          const ctx = canvas.getContext('2d');
          await page.render({canvasContext:ctx, canvas, viewport}).promise;
          const {data} = ctx.getImageData(0,0,canvas.width,canvas.height);
          let inside = 0, outside = 0;
          for (let y = 0; y < canvas.height; y++) for (let x = 0; x < canvas.width; x++) {
            const i = (y * canvas.width + x) * 4;
            if (Math.abs(data[i] - color[0]) + Math.abs(data[i+1] - color[1]) + Math.abs(data[i+2] - color[2]) > 90) continue;
            const [px, py] = viewport.convertToPdfPoint(x + 0.5, y + 0.5);
            // Posizione del pixel lungo l'altezza della riga: 0 in basso, 1 in alto.
            const hit = quads.find(([x1,y1,x2,y2]) => px >= x1 - 1 && px <= x2 + 1 && py >= y1 - 1 && py <= y2 + 1);
            const level = hit && (py - hit[1]) / (hit[3] - hit[1]);
            if (hit && level >= band[0] && level <= band[1]) inside++; else outside++;
          }
          out.push({pageNumber, inside, outside});
        }
        const shown = {
          underline: document.querySelectorAll('.annotationLayer .underlineAnnotation').length,
          strikeout: document.querySelectorAll('.annotationLayer .strikeoutAnnotation').length,
        };
        return {out, shown};
      }, {checks:[
        {pageNumber:1, quads:[bounds(one[0].quads,0), bounds(one[0].quads,1)], color:[31,95,214], band:[0,0.3]},
        {pageNumber:2, quads:[bounds(two[0].quads,0)], color:[212,42,42], band:[0.3,0.7]},
      ]});
      for (const {pageNumber, inside, outside} of result.out) {
        assert.ok(inside > 300, `pagina ${pageNumber}: segno disegnato (${inside} pixel)`);
        assert.equal(outside, 0, `pagina ${pageNumber}: nessun pixel fuori posto`);
      }
      assert.equal(result.shown.underline, 1, 'sottolineatura mostrata dal visualizzatore');
    });

    await t.test('selezione su due pagine: il pulsante spento spiega perché', async () => {
      const wide = await open('due-pagine', source);
      const button = wide.locator('#editorUnderlineButton');
      const usual = await button.getAttribute('title');
      const last = wide.locator('.page[data-page-number="1"] .textLayer span', {hasText:LINES[1][0]}).first();
      const next = wide.locator('.page[data-page-number="2"] .textLayer span', {hasText:ROTATED[0]}).first();
      await next.waitFor({state:'attached'});
      await last.evaluate((from, to) => getSelection().setBaseAndExtent(from.firstChild, 0, to.firstChild, 5), await next.elementHandle());
      await wide.waitForFunction(usual => document.getElementById('editorUnderlineButton').title !== usual, usual, {timeout:5000});
      assert.match(await button.getAttribute('title'), /una pagina alla volta/);
      assert.match(await wide.locator('#editorStrikeOutButton').getAttribute('title'), /una pagina alla volta/);
      assert.equal(await button.isDisabled(), true);
      // Con la selezione in una pagina il pulsante torna acceso, con il titolo di sempre.
      await last.evaluate(el => getSelection().selectAllChildren(el));
      await wide.locator('#editorUnderlineButton:not([disabled])').waitFor();
      assert.equal(await button.getAttribute('title'), usual);
    });

    await t.test('PDF protetto da password: sottotipi standard e nessun contrassegno', async () => {
      const unlock = async (name, buffer) => {
        await page.locator('#files').setInputFiles({name:name + '.pdf',mimeType:'application/pdf',buffer});
        const prompt = page.frameLocator(`iframe[title="${name}.pdf"]`).locator('#passwordDialog[open] input[type=password]');
        await prompt.fill(PASSWORD);
        await prompt.press('Enter');
        return frameOf(name);
      };
      const locked = await unlock('protetto', await fs.readFile(path.resolve('tests/privacy-password.pdf')));
      for (const [id, want] of [['editorUnderlineButton', {underline:1, strikeout:0}], ['editorStrikeOutButton', {underline:1, strikeout:1}]]) {
        await span(locked, 'Documento protetto offline').evaluate(el => getSelection().selectAllChildren(el));
        await locked.locator(`#${id}:not([disabled])`).click();
        await expect(locked, {...want, highlight:0}, id);
        await locked.waitForFunction(() => PDFViewerApplication.pdfViewer.annotationEditorMode === 0);
      }
      const bytes = await save(locked), text = bytes.toString('latin1');
      const {tag} = await import(pathToFileURL(path.resolve('web/markup.js')).href);
      assert.ok(text.includes('/Encrypt '), 'il PDF salvato resta cifrato');
      assert.ok(!text.includes('/Subtype /Highlight') && !text.includes(String(tag('underline')[0])), 'nessuna evidenziazione, nessun contrassegno');
      const reopened = await unlock('protetto-salvato', bytes);
      const read = await reopened.evaluate(async () => (await (await PDFViewerApplication.pdfDocument.getPage(1)).getAnnotations())
        .map(a => ({type:a.subtype, author:a.titleObj?.str || '', quads:a.quadPoints?.length, date:a.creationDate || ''})));
      assert.deepEqual(read.map(({date, ...a}) => a), [{type:'Underline', author:'', quads:8}, {type:'StrikeOut', author:'', quads:8}]);
      for (const {date} of read) assert.match(date, /^D:\d{14}/, 'la data cifrata resta leggibile');
      // Senza modifiche in sospeso: al ricaricamento WebKit segnala come errore una seconda scheda
      // che chiede conferma.
      await page.locator('#tabs [role="tab"]', {hasText:/^protetto\.pdf/}).click();
      for (const want of [{underline:1, strikeout:0}, {underline:0, strikeout:0}]) {
        await locked.locator('#editorUndoButton').click();
        await expect(locked, want, 'annotazione annullata');
      }
    });

    await t.test('bozza confermata e recuperata', async () => {
      // La bozza del primo documento contiene i due segni (recovery.js usa saveDocument).
      await page.locator('#tabs [role="tab"]', {hasText:'testo.pdf'}).click();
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
        const draft = entries.find(entry => entry.name === 'testo.pdf')?.draft;
        if (!draft) return false;
        const text = new TextDecoder('latin1').decode(draft);
        return text.includes('/Subtype /Underline') && text.includes('/Subtype /StrikeOut');
      }, null, {timeout:15000, polling:300});
      if (desktop) {
        await close(session);
        session = await launch();
      } else await page.reload();
      page = desktop ? await start() : page;
      if (!desktop) await page.waitForFunction(() => typeof document.querySelector('#files')?.onchange === 'function');
      await page.locator('#tabs [role="tab"]', {hasText:'testo.pdf'}).click();
      const restored = await frameOf('testo');
      // Annotazioni del documento recuperato; nel browser anche la sottolineatura disegnata. La
      // finestra della build Windows riavviata dalla prova non è in primo piano e può non
      // disegnare le pagine in tempo.
      if (!desktop) await restored.waitForFunction(() => document.querySelectorAll('.annotationLayer .underlineAnnotation').length === 1, null, {timeout:10000});
      assert.match(await page.locator('#message').textContent(), /Bozza recuperata · testo\.pdf/);
      const types = await restored.evaluate(async () => {
        const list = [];
        for (const n of [1, 2]) list.push((await (await PDFViewerApplication.pdfDocument.getPage(n)).getAnnotations()).map(a => a.subtype));
        return list;
      });
      assert.deepEqual(types, [['Underline'], ['StrikeOut']], 'la bozza recuperata mostra i segni');
      const [one, two] = await annotations(await save(restored));
      assert.deepEqual([one.map(a => a.type), two.map(a => a.type)], [['Underline'], ['StrikeOut']], 'il PDF della bozza conserva i segni');
      assert.deepEqual(errors, []);
    });
  });
}
