const {test,before,after} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {spawn} = require('node:child_process');
const {pathToFileURL} = require('node:url');
const {PDFDocument,PDFName,PDFArray,PDFDict,PDFString,PDFHexString,StandardFonts,rgb} = require('pdf-lib');
process.env.PLAYWRIGHT_BROWSERS_PATH ||= path.resolve('.browsers');
const {chromium,firefox,webkit,_electron} = require('playwright-core');
const port = process.env.PDF_UNDO_TEST_PORT || '9423';
const url = 'http://127.0.0.1:' + port;
const GROWING = 'Questa nota diventa grande e va a capo';
let server, files = {};

async function pdf(title) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([600,800]);
  page.drawText('Evidenziazione',{x:60,y:700,size:28,font,color:rgb(0,0,0)});
  page.drawText(title,{x:60,y:640,size:20,font});
  return Buffer.from(await doc.save());
}

before(async () => {
  for (const name of ['uno','due','tre']) files[name] = await pdf('Documento ' + name);
  server = spawn(process.execPath,['serve.cjs'],{env:{...process.env,PORT:port},windowsHide:true});
  await new Promise((resolve,reject) => {server.stdout.once('data',resolve);server.once('exit',reject);server.once('error',reject);});
});
after(() => server?.kill());

test('Cronologia: copia della pila e scorciatoie', async () => {
  const {History, shortcut} = await import(pathToFileURL(path.resolve('web/undo-redo.js')).href);
  const h = new History(4);
  const step = (type, overwriteIfSameType = false, keepUndo = false) => ({undo: Symbol(String(type)), type, overwriteIfSameType, keepUndo});
  const a = step(1), b = step(2), c = step(3);
  h.add(a); h.add(b);
  assert.equal(h.top.undo, b.undo);
  h.undo();
  assert.ok(h.canRedo && h.canUndo);
  h.add(c);
  assert.deepEqual(h.list.map(e => e.type), [1,3], 'una nuova modifica sostituisce il ramo da ripristinare');
  assert.ok(!h.canRedo);
  const s1 = step(11, true, true), s2 = step(11, true, true);
  h.add(s1); h.add(s2);
  assert.equal(h.list.length, 3, 'stesso tipo: un solo passo');
  assert.equal(h.top.undo, s1.undo, 'keepUndo conserva l\'annullamento del primo');
  h.locked = true; h.add(step(5)); h.locked = false;
  assert.equal(h.list.length, 3, 'nessun comando registrato durante annulla e ripristina');
  for (const t of [6,7,8]) h.add(step(t));
  assert.deepEqual(h.list.map(e => e.type), [11,6,7,8], 'al massimo «max» passi');
  h.clean(8);
  assert.deepEqual(h.list.map(e => e.type), [11,6,7]);
  h.undo(); h.undo(); h.undo(); h.undo();
  assert.ok(!h.canUndo);
  h.add(a);
  assert.deepEqual(h.list.map(e => e.type), [1], 'tutto annullato: la nuova modifica riparte da zero');

  const key = (key, mods = {}) => shortcut({key, ctrlKey:false, metaKey:false, shiftKey:false, altKey:false, ...mods});
  assert.equal(key('z',{ctrlKey:true}), 'undo');
  assert.equal(key('Z',{ctrlKey:true,shiftKey:true}), 'redo');
  assert.equal(key('y',{ctrlKey:true}), 'redo');
  assert.equal(key('z',{metaKey:true}), 'undo');
  assert.equal(key('z'), null);
  assert.equal(key('z',{ctrlKey:true,altKey:true}), null);
});

// Annotazioni della prima pagina del PDF salvato, lette con pdf-lib (indipendente da PDF.js).
async function annotations(bytes) {
  const doc = await PDFDocument.load(bytes);
  const annots = doc.getPage(0).node.lookupMaybe(PDFName.of('Annots'), PDFArray)?.asArray() || [];
  return annots.map(ref => doc.context.lookup(ref, PDFDict))
    .map(dict => ({
      type: dict.lookup(PDFName.of('Subtype')).asString().slice(1),
      text: dict.lookupMaybe(PDFName.of('Contents'), PDFString, PDFHexString)?.decodeText(),
      size: Number(dict.lookupMaybe(PDFName.of('DA'), PDFString, PDFHexString)?.decodeText().match(/([\d.]+) Tf/)?.[1]),
    }))
    .filter(a => ['Ink','Highlight','FreeText'].includes(a.type))
    .sort((x,y) => x.type.localeCompare(y.type));
}
const words = text => text.replace(/\s+/g,' ').trim();

const engines = (process.env.PDF_TEST_ENGINES || 'msedge').split(',');
if (process.env.PDF_TEST_DESKTOP) engines.push('windows');
for (const engine of engines) {
  test('Annulla e ripristina: ' + engine, {timeout:300000}, async t => {
    const desktop = engine === 'windows';
    const type = {firefox,webkit}[engine] || chromium;
    const profile = await fs.mkdtemp(path.join(os.tmpdir(),'pdf-undo-' + engine + '-'));
    t.after(() => fs.rm(profile,{recursive:true,force:true}).catch(() => {}));
    const session = desktop
      ? await _electron.launch({executablePath:path.resolve('release/PDF Reader-win-'+process.arch+'/PDF Reader.exe'),args:['--user-data-dir='+profile]})
      : await type.launchPersistentContext(profile,{headless:true,viewport:{width:1100,height:800},...(type === chromium ? {channel:engine} : {})});
    t.after(async () => {
      if (!desktop) return session.close();
      const child = session.process();
      const closed = session.waitForEvent('close');
      await session.evaluate(({app}) => { setImmediate(() => app.exit(0)); }).catch(() => {});
      await Promise.race([closed, new Promise(resolve => setTimeout(resolve, 10000))]);
      if (child.exitCode === null && !child.killed) child.kill();
    });
    const page = desktop ? await session.firstWindow() : session.pages()[0] || await session.newPage();
    if (desktop) await page.setViewportSize({width:1100,height:800});
    page.setDefaultTimeout(Number(process.env.PDF_UNDO_TIMEOUT || 15000));
    const errors = [];
    page.on('pageerror', err => errors.push(err.message));
    if (!desktop) await page.goto(url);
    await page.waitForFunction(() => typeof document.querySelector('#files')?.onchange === 'function');

    const frames = {};
    const open = async name => {
      await page.locator('#files').setInputFiles({name:name + '.pdf',mimeType:'application/pdf',buffer:files[name]});
      const frame = await (await page.locator(`iframe[title="${name}.pdf"]`).elementHandle()).contentFrame();
      await frame.locator('.page[data-loaded="true"] canvas').first().waitFor({timeout:30000});
      await frame.locator('.annotationEditorLayer').first().waitFor({state:'attached',timeout:30000});
      await frame.evaluate(() => { PDFViewerApplication.pdfViewer.currentScaleValue = '1'; });
      await frame.waitForFunction(() => PDFViewerApplication.pdfViewer.currentScale === 1);
      return frames[name] = frame;
    };
    const tool = async (frame, id, on) => {
      const button = frame.locator('#' + id);
      if (await button.evaluate(el => el.classList.contains('toggled')) !== on) await button.click();
      await frame.waitForFunction(([id,on]) => document.getElementById(id).classList.contains('toggled') === on, [id,on]);
    };
    const at = async (frame, name, x, y) => {
      const box = await page.locator(`iframe[title="${name}.pdf"]`).boundingBox();
      const [px,py] = await frame.evaluate(([x,y]) => {
        const view = PDFViewerApplication.pdfViewer.getPageView(0), div = view.div;
        const r = div.getBoundingClientRect(), k = view.viewport.width / div.clientWidth;
        const [vx,vy] = view.viewport.convertToViewportPoint(x,y);
        return [r.left + div.clientLeft + vx / k, r.top + div.clientTop + vy / k];
      }, [x,y]);
      return [box.x + px, box.y + py];
    };
    // Stato visibile: annotazioni sulla pagina e pulsanti della barra.
    const state = frame => frame.evaluate(() => ({
      ink: document.querySelectorAll('.inkEditor').length,
      highlight: document.querySelectorAll('.highlightEditor').length,
      text: [...document.querySelectorAll('.freeTextEditor .internal')].map(e => e.innerText.trim()),
      undo: !document.getElementById('editorUndoButton').disabled,
      redo: !document.getElementById('editorRedoButton').disabled,
    }));
    const expect = async (frame, want, label) => {
      const ok = await frame.waitForFunction(want => {
        const now = {
          ink: document.querySelectorAll('.inkEditor').length,
          highlight: document.querySelectorAll('.highlightEditor').length,
          text: [...document.querySelectorAll('.freeTextEditor .internal')].map(e => e.innerText.trim()),
          undo: !document.getElementById('editorUndoButton').disabled,
          redo: !document.getElementById('editorRedoButton').disabled,
        };
        return Object.entries(want).every(([k,v]) => JSON.stringify(now[k]) === JSON.stringify(v));
      }, want, {timeout:5000}).then(() => true, () => false);
      if (!ok) assert.fail(`${label}: atteso ${JSON.stringify(want)}, trovato ${JSON.stringify(await state(frame))}`);
    };
    const save = async frame => annotations(Buffer.from(await frame.evaluate(async () => {
      const bytes = await PDFViewerApplication.pdfDocument.saveDocument();
      let text = '';
      for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return btoa(text);
    }),'base64'));
    const types = list => list.map(a => a.type);
    const stroke = async (frame, name, y) => {
      await tool(frame,'editorInkButton',true);
      const a = await at(frame,name,80,y), b = await at(frame,name,260,y - 40);
      await page.mouse.move(...a);
      await page.mouse.down();
      await page.mouse.move((a[0]+b[0])/2, a[1] + 30, {steps:6});
      await page.mouse.move(...b,{steps:6});
      await page.mouse.up();
      await tool(frame,'editorInkButton',false);
    };
    const note = async (frame, name, x, y, text) => {
      await page.mouse.click(...await at(frame,name,x,y));
      await frame.locator('.freeTextEditor .internal[contenteditable="true"]').waitFor({timeout:3000});
      await frame.waitForFunction(() => document.activeElement?.matches('.freeTextEditor .internal[contenteditable="true"]'));
      await page.keyboard.type(text);
    };
    const press = async (frame, keys) => {
      await page.keyboard.press(keys);
      await frame.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    };
    const click = (frame, id) => frame.locator('#' + id).click();

    let uno;
    await t.test('penna, evidenziatore e testo: annulla e ripristina in ordine', async () => {
      uno = await open('uno');
      await expect(uno, {undo:false, redo:false}, 'documento appena aperto');
      const label = await uno.locator('#editorUndoButton').evaluate(b => [b.title, b.getBoundingClientRect().width > 0]);
      assert.deepEqual(label, ['Annulla (Ctrl+Z)', true], 'pulsante Annulla visibile nella barra');
      await stroke(uno,'uno',520);
      await expect(uno, {ink:1, undo:true, redo:false}, 'tratto a penna');
      await tool(uno,'editorHighlightButton',true);
      await uno.locator('.textLayer span').filter({hasText:/^Evidenziazione$/}).first().dblclick();
      await expect(uno, {ink:1, highlight:1}, 'evidenziazione');
      await tool(uno,'editorHighlightButton',false);
      await tool(uno,'editorFreeTextButton',true);
      await note(uno,'uno',320,600,'Nota uno');
      await press(uno,'Escape');
      await tool(uno,'editorFreeTextButton',false);
      await expect(uno, {ink:1, highlight:1, text:['Nota uno'], undo:true, redo:false}, 'tre annotazioni');
      assert.deepEqual(types(await save(uno)), ['FreeText','Highlight','Ink']);

      // Nessuno strumento attivo: Ctrl+Z, pulsante, Ctrl+Z.
      await press(uno,'Control+z');
      await expect(uno, {ink:1, highlight:1, text:[], undo:true, redo:true}, 'annullato il testo');
      await click(uno,'editorUndoButton');
      await expect(uno, {ink:1, highlight:0, text:[]}, 'annullata l\'evidenziazione');
      await press(uno,'Control+z');
      await expect(uno, {ink:0, highlight:0, text:[], undo:false, redo:true}, 'annullato il tratto');
      assert.deepEqual(await save(uno), [], 'PDF salvato senza annotazioni');
      await press(uno,'Control+z');
      await expect(uno, {ink:0, undo:false, redo:true}, 'niente altro da annullare');

      // Ctrl+Y, pulsante, Ctrl+Maiuscole+Z.
      await press(uno,'Control+y');
      await expect(uno, {ink:1, highlight:0, text:[]}, 'ripristinato il tratto');
      assert.deepEqual(types(await save(uno)), ['Ink']);
      await click(uno,'editorRedoButton');
      await expect(uno, {ink:1, highlight:1, text:[]}, 'ripristinata l\'evidenziazione');
      await press(uno,'Control+Shift+Z');
      await expect(uno, {ink:1, highlight:1, text:['Nota uno'], undo:true, redo:false}, 'ripristinato il testo');
      const all = await save(uno);
      assert.deepEqual(types(all), ['FreeText','Highlight','Ink']);
      assert.equal(all[0].text, 'Nota uno');

      // Con uno strumento attivo valgono le scorciatoie di PDF.js: stesso risultato.
      await tool(uno,'editorInkButton',true);
      await press(uno,'Control+z');
      await expect(uno, {text:[], redo:true}, 'Ctrl+Z con la penna attiva');
      await press(uno,'Control+y');
      await expect(uno, {text:['Nota uno'], redo:false}, 'Ctrl+Y con la penna attiva');
      await tool(uno,'editorInkButton',false);
    });

    await t.test('una nuova modifica sostituisce ciò che si poteva ripristinare', async () => {
      await click(uno,'editorUndoButton');
      await click(uno,'editorUndoButton');
      await expect(uno, {ink:1, highlight:0, text:[], redo:true}, 'due annullamenti');
      await stroke(uno,'uno',400);
      await expect(uno, {ink:2, highlight:0, text:[], undo:true, redo:false}, 'nuovo tratto: niente da ripristinare');
      await press(uno,'Control+y');
      await expect(uno, {ink:2, highlight:0, text:[]}, 'Ctrl+Y non riporta il ramo sostituito');
      assert.deepEqual(types(await save(uno)), ['Ink','Ink']);
      await press(uno,'Control+z');
      await expect(uno, {ink:1, highlight:0, text:[]}, 'annullato il nuovo tratto');
      await press(uno,'Control+y');
      await expect(uno, {ink:2, highlight:0, text:[], redo:false}, 'ripristinato il nuovo tratto');
    });

    await t.test('mentre si scrive in una nota', async () => {
      await tool(uno,'editorFreeTextButton',true);
      await note(uno,'uno',320,600,'Prima stesura');
      // Ctrl+Z dentro la nota annulla la digitazione, non le annotazioni.
      await press(uno,'Control+z');
      const typing = await uno.evaluate(() => {
        const box = document.querySelector('.freeTextEditor .internal[contenteditable="true"]');
        return {editing: !!box, text: box?.innerText.trim()};
      });
      assert.ok(typing.editing, 'la nota resta in modifica');
      assert.notEqual(typing.text, 'Prima stesura', 'Ctrl+Z annulla la digitazione');
      await expect(uno, {ink:2}, 'Ctrl+Z nella nota non tocca i tratti');
      await press(uno,'Control+a');
      await page.keyboard.type('Testo finale');
      await press(uno,'Escape');
      await expect(uno, {ink:2, text:['Testo finale'], redo:false}, 'nota confermata');
      // Il pulsante Annulla con una nota in modifica: la nota viene confermata e annullata.
      await note(uno,'uno',320,460,'Bozza');
      await click(uno,'editorUndoButton');
      await expect(uno, {ink:2, text:['Testo finale'], redo:true}, 'Annulla durante la scrittura');
      await click(uno,'editorRedoButton');
      await expect(uno, {ink:2, text:['Testo finale','Bozza'], redo:false}, 'Ripristina riporta la bozza');
      await tool(uno,'editorFreeTextButton',false);
    });

    await t.test('ogni documento ha la propria cronologia', async () => {
      const due = await open('due');
      await expect(due, {ink:0, undo:false, redo:false}, 'secondo documento senza cronologia');
      await press(due,'Control+z');
      await stroke(due,'due',520);
      await expect(due, {ink:1, undo:true}, 'tratto nel secondo documento');
      await click(due,'editorUndoButton');
      await expect(due, {ink:0, undo:false, redo:true}, 'annullato nel secondo documento');
      await page.locator('#tabs [role="tab"]', {hasText:'uno.pdf'}).click();
      await expect(uno, {ink:2, text:['Testo finale','Bozza'], undo:true, redo:false}, 'il primo documento non cambia');
      // Fuoco sulla scheda del lettore: Ctrl+Z vale per il PDF attivo.
      assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('role')), 'tab');
      await page.keyboard.press('Control+z');
      await expect(uno, {ink:2, text:['Testo finale'], redo:true}, 'Ctrl+Z dalla scheda');
      await expect(due, {ink:0, undo:false, redo:true}, 'il secondo documento non cambia');
      await page.keyboard.press('Control+y');
      await expect(uno, {text:['Testo finale','Bozza'], redo:false}, 'Ctrl+Y dalla scheda');
    });

    await t.test('una sola riga visibile resta una sola riga nel PDF dopo Ctrl+Z', async () => {
      await tool(uno,'editorFreeTextButton',true);
      await note(uno,'uno',80,345,'Prima versione');
      await press(uno,'Control+z');
      await uno.evaluate(() => {
        const box = document.querySelector('.freeTextEditor .internal[contenteditable="true"]');
        // Different inline editing runs on the same baseline. PDF.js treats
        // each direct child as a line unless the reader normalizes the runs.
        const inline = document.createElement('span');
        inline.textContent = 'e';
        const rest = document.createElement('span');
        rest.textContent = 'ale';
        box.replaceChildren('T',inline,'sto fin',rest);
        if (box.innerText !== 'Testo finale') throw Error('La nota non occupa una sola riga logica');
      });
      await press(uno,'Escape');
      const saved = await save(uno);
      assert.equal(saved.filter(a => a.text === 'Testo finale').length,2,JSON.stringify(saved));
      await tool(uno,'editorFreeTextButton',false);
    });

    await t.test('corpo e nuovi a capo: un solo Annulla', async () => {
      const tre = await open('tre');
      await tool(tre,'editorFreeTextButton',true);
      await note(tre,'tre',200,600,GROWING);
      await press(tre,'Escape');
      await tre.waitForFunction(() => document.querySelectorAll('.selectedEditor').length === 1);
      const look = () => tre.evaluate(() => {
        const box = document.querySelector('.freeTextEditor .internal');
        return {size: Number(box.style.fontSize.match(/([\d.]+)px/)[1]), lines: box.childNodes.length, text: box.innerText.trim()};
      });
      const start = await look();
      assert.equal(start.lines, 1, 'una riga');
      // Trascinamento del cursore del corpo: un evento per passo, come il controllo di PDF.js.
      for (let size = start.size + 2; size <= 30; size += 2) {
        await tre.evaluate(size => {
          const input = document.getElementById('editorFreeTextFontSize');
          input.value = size;
          input.dispatchEvent(new Event('input',{bubbles:true}));
        }, String(size));
      }
      const big = await look();
      assert.equal(big.size, 30);
      assert.ok(big.lines > 1, 'con il corpo 30 la nota va a capo: ' + big.lines + ' righe');
      assert.equal(words(big.text), GROWING);
      let saved = await save(tre);
      assert.deepEqual([saved[0].size, saved[0].text.split('\n').length], [30, big.lines]);

      await press(tre,'Control+z');
      assert.deepEqual(await look(), start, 'un solo Annulla riporta corpo e testo');
      saved = await save(tre);
      assert.deepEqual([saved[0].size, saved[0].text], [start.size, GROWING], 'PDF salvato dopo l\'annullamento');
      await press(tre,'Control+z');
      await expect(tre, {text:[], undo:false}, 'il passo precedente è la nota stessa');
      await press(tre,'Control+y');
      await press(tre,'Control+y');
      assert.deepEqual(await look(), big, 'Ripristina riporta corpo e righe insieme');
      await expect(tre, {redo:false}, 'niente altro da ripristinare');
      saved = await save(tre);
      assert.deepEqual([saved[0].size, saved[0].text.split('\n').length], [30, big.lines]);
      await tool(tre,'editorFreeTextButton',false);
      assert.deepEqual(errors, []);
    });
  });
}
