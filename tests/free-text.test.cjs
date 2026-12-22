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
const port = process.env.PDF_FREETEXT_TEST_PORT || '9422';
const url = 'http://127.0.0.1:' + port;
// Preferenze del testo libero già ricordate (compito 04): la prova le riusa.
const STYLE = {freetext:{color:'#1f6fd1', size:14}};
const PARA = 'Questo paragrafo incollato è abbastanza lungo da superare la larghezza della pagina se il riquadro non va a capo, e serve a verificare che tutto il testo resti leggibile.';
const BIG = 30;
let server, files = {}, helvetica;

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
  helvetica = await (await PDFDocument.create()).embedFont(StandardFonts.Helvetica);
  server = spawn(process.execPath,['serve.cjs'],{env:{...process.env,PORT:port},windowsHide:true});
  await new Promise((resolve,reject) => {server.stdout.once('data',resolve);server.once('exit',reject);server.once('error',reject);});
});
after(() => server?.kill());

test('Testo libero: divisione delle righe', async () => {
  const {breakLines} = await import(pathToFileURL(path.resolve('web/free-text.js')).href);
  assert.deepEqual(breakLines('uno due tre',[]),['uno due tre']);
  assert.deepEqual(breakLines('uno due tre',[4,8]),['uno','due','tre'],'spazi tolti agli a capo automatici');
  assert.deepEqual(breakLines('  rientro e  fine  ',[13]),['  rientro e','fine  '],'gli altri spazi restano');
  assert.deepEqual(breakLines('parolalunghissima',[6,12]),['parola','lunghi','ssima']);
  assert.deepEqual(breakLines('a b',[2]),['a','b']);
});

// Annotazioni FreeText del PDF salvato, lette con pdf-lib (indipendente da PDF.js).
async function freeTexts(bytes) {
  const doc = await PDFDocument.load(bytes);
  const page = doc.getPage(0);
  const annots = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray)?.asArray() || [];
  return {
    media: page.getMediaBox(),
    list: annots.map(ref => doc.context.lookup(ref, PDFDict))
      .filter(dict => dict.lookup(PDFName.of('Subtype')).asString() === '/FreeText')
      .map(dict => ({
        rect: dict.lookup(PDFName.of('Rect'), PDFArray).asArray().map(n => n.asNumber()),
        text: dict.lookupMaybe(PDFName.of('Contents'), PDFString, PDFHexString)?.decodeText(),
        da: dict.lookupMaybe(PDFName.of('DA'), PDFString, PDFHexString)?.decodeText(),
      })),
  };
}
const daSize = da => Number(da.match(/([\d.]+) Tf/)[1]);
const daColor = da => da.match(/([\d.]+) ([\d.]+) ([\d.]+) rg/).slice(1).map(Number);
const words = text => text.replace(/\s+/g,' ').trim();

const engines = (process.env.PDF_TEST_ENGINES || 'msedge').split(',');
if (process.env.PDF_TEST_DESKTOP) engines.push('windows');
for (const engine of engines) {
  test('Testo libero: ' + engine, {timeout:240000}, async t => {
    const desktop = engine === 'windows';
    const type = {firefox,webkit}[engine] || chromium;
    const profile = await fs.mkdtemp(path.join(os.tmpdir(),'pdf-freetext-' + engine + '-'));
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
    page.setDefaultTimeout(Number(process.env.PDF_FREETEXT_TIMEOUT || 15000));
    const errors = [];
    page.on('pageerror', err => errors.push(err.message));
    if (!desktop) await page.goto(url);
    await page.waitForFunction(() => typeof document.querySelector('#files')?.onchange === 'function');
    await page.evaluate(style => localStorage.setItem('pdf-reader-annotation-style', JSON.stringify(style)), STYLE);
    await page.reload();
    await page.waitForFunction(() => typeof document.querySelector('#files')?.onchange === 'function');

    const open = async (name, buffer = files[name]) => {
      await page.locator('#files').setInputFiles({name:name + '.pdf',mimeType:'application/pdf',buffer});
      const frame = await (await page.locator(`iframe[title="${name}.pdf"]`).elementHandle()).contentFrame();
      await frame.locator('.page[data-loaded="true"] canvas').first().waitFor({timeout:30000});
      await frame.locator('.annotationEditorLayer').first().waitFor({state:'attached',timeout:30000});
      await frame.evaluate(() => { PDFViewerApplication.pdfViewer.currentScaleValue = '1'; });
      await frame.waitForFunction(() => PDFViewerApplication.pdfViewer.currentScale === 1);
      return frame;
    };
    const tool = async (frame, id, on) => {
      const button = frame.locator('#' + id);
      if (await button.evaluate(el => el.classList.contains('toggled')) !== on) await button.click();
      await frame.waitForFunction(([id,on]) => document.getElementById(id).classList.contains('toggled') === on, [id,on]);
    };
    // Punto PDF → coordinate dello schermo nella pagina 1.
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
    // Tutto il testo dell'ultimo riquadro è dentro la pagina; restituisce le righe visibili.
    const inside = (frame, label) => frame.evaluate(label => {
      const box = [...document.querySelectorAll('.freeTextEditor .internal')].at(-1);
      const page = box.closest('.annotationEditorLayer').getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(box);
      const text = range.getBoundingClientRect(), outer = box.parentElement.getBoundingClientRect();
      for (const [name, r] of [['testo', text], ['riquadro', outer]]) {
        if (r.left < page.left - 0.5 || r.right > page.right + 0.5 || r.top < page.top - 0.5 || r.bottom > page.bottom + 0.5)
          throw Error(`${label}: ${name} fuori dalla pagina (${[r.left,r.right,r.top,r.bottom].map(Math.round)} su ${[page.left,page.right,page.top,page.bottom].map(Math.round)})`);
      }
      // Righe visibili: posizioni verticali distinte dei caratteri.
      const tops = new Set();
      const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const node = walker.currentNode;
        for (let i = 0; i < node.length; i++) {
          range.setStart(node, i); range.setEnd(node, i + 1);
          const r = range.getClientRects()[0];
          if (r && r.width) tops.add(Math.round(r.top / 4));
        }
      }
      // Righe vere, contate come PDF.js (#extractText): un nodo figlio per riga, ma un <br>
      // dopo un testo chiude quella riga.
      let lines = 0, prev = null;
      for (const child of box.childNodes) {
        if (!(prev?.nodeType === Node.TEXT_NODE && child.nodeName === 'BR')) lines++;
        prev = child;
      }
      return {visual: tops.size, lines};
    }, label);
    const editors = frame => frame.locator('.freeTextEditor .internal');

    // 1. Sequenza originale del difetto WebKit: penna, evidenziatore, testo libero.
    //    L'editor deve aprirsi al primo clic. Il difetto era intermittente (dipendeva dal GC):
    //    la sequenza si ripete su tre documenti.
    const firstClick = async name => {
      const frame = await open(name);
      await tool(frame,'editorInkButton',true);
      await frame.locator('.annotationEditorLayer.inkEditing').first().waitFor();
      const a = await at(frame,name,80,520), b = await at(frame,name,260,480);
      await page.mouse.move(...a);
      await page.mouse.down();
      await page.mouse.move((a[0]+b[0])/2, a[1] + 30, {steps:6});
      await page.mouse.move(...b,{steps:6});
      await page.mouse.up();
      await tool(frame,'editorInkButton',false);
      await tool(frame,'editorHighlightButton',true);
      await frame.locator('.textLayer span').filter({hasText:/^Evidenziazione$/}).first().dblclick();
      await frame.waitForFunction(() => document.querySelectorAll('.highlightEditor').length > 0);
      await tool(frame,'editorHighlightButton',false);
      await tool(frame,'editorFreeTextButton',true);
      await frame.locator('.annotationEditorLayer.freetextEditing').first().waitFor();
      await page.mouse.click(...await at(frame,name,320,600));
      await editors(frame).first().waitFor({timeout:3000}).catch(() => {
        throw Error(name + ': l\'editor del testo libero non si è aperto al primo clic');
      });
      return frame;
    };

    let saved;
    await t.test('penna, evidenziatore e testo: editor al primo clic', async () => {
      for (const name of ['due','tre']) {
        const frame = await firstClick(name);
        await page.keyboard.type('Ok');
        await page.keyboard.press('Escape');
        await tool(frame,'editorFreeTextButton',false);
      }
    });

    await t.test('più righe, incolla e corpo: tutto leggibile', async () => {
      const frame = await firstClick('uno');
      await page.keyboard.type('Riga uno');
      await page.keyboard.press('Enter');
      await page.keyboard.type('Riga due');
      await page.keyboard.press('Enter');
      let now = await inside(frame,'due righe');
      assert.equal(now.visual, 2, 'due righe digitate');
      // Incolla di testo semplice: il browser lo inserisce come insertText. Gli appunti di
      // sistema non si usano: la prova non deve leggerli né sovrascriverli.
      await frame.evaluate(text => document.execCommand('insertText', false, text), PARA);
      now = await inside(frame,'paragrafo incollato');
      assert.ok(now.visual > 3, 'il paragrafo va a capo durante la modifica: ' + now.visual + ' righe');
      await page.keyboard.press('Escape');
      await frame.waitForFunction(() => !document.querySelector('.freeTextEditor .internal[contenteditable="true"]'));
      now = await inside(frame,'confermato');
      assert.equal(now.lines, now.visual, 'gli a capo visibili diventano righe vere');
      const before = now.visual;
      // Corpo più grande sul riquadro selezionato.
      await frame.waitForFunction(() => document.querySelectorAll('.selectedEditor').length === 1);
      await frame.evaluate(size => {
        const input = document.getElementById('editorFreeTextFontSize');
        input.value = size;
        input.dispatchEvent(new Event('input',{bubbles:true}));
      }, String(BIG));
      await frame.waitForFunction(size => parseFloat(getComputedStyle([...document.querySelectorAll('.freeTextEditor .internal')].at(-1)).fontSize) > size, BIG);
      now = await inside(frame,'corpo ' + BIG);
      assert.ok(now.visual > before, `più righe con il corpo ${BIG}: ${now.visual}`);
      assert.equal(now.lines, now.visual, 'righe vere anche dopo il cambio di corpo');
      // Un nuovo testo usa ancora il corpo e il colore ricordati.
      await page.keyboard.press('Escape');
      // Il riquadro ingrandito può aver fatto scorrere la vista: si riporta in vista il punto.
      await frame.evaluate(() => PDFViewerApplication.pdfViewer.scrollPageIntoView({pageNumber:1,destArray:[null,{name:'XYZ'},0,460,null]}));
      await frame.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
      await page.mouse.click(...await at(frame,'uno',60,400));
      await editors(frame).nth(1).waitFor();
      await page.keyboard.type('Nota breve');
      await page.keyboard.press('Escape');
      await tool(frame,'editorFreeTextButton',false);
      assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('pdf-reader-annotation-style'))), STYLE,
        'il corpo cambiato su un riquadro selezionato non diventa la preferenza');

      const data = await frame.evaluate(async () => {
        const bytes = await PDFViewerApplication.pdfDocument.saveDocument();
        let text = '';
        for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        return btoa(text);
      });
      saved = Buffer.from(data,'base64');
      const {media, list} = await freeTexts(saved);
      assert.equal(list.length, 2, 'due testi liberi');
      const [para, note] = [list.find(a => a.text.includes('paragrafo')), list.find(a => a.text === 'Nota breve')];
      assert.ok(para && note, JSON.stringify(list));
      assert.equal(words(para.text), words('Riga uno Riga due ' + PARA), 'tutto il testo, nell\'ordine');
      assert.ok(para.text.split('\n').length >= now.lines, 'righe salvate');
      assert.equal(daSize(para.da), BIG);
      assert.equal(daSize(note.da), STYLE.freetext.size, 'corpo ricordato');
      const want = STYLE.freetext.color.match(/[0-9a-f]{2}/gi).map(h => parseInt(h,16) / 255);
      for (const a of [para, note]) daColor(a.da).forEach((v,i) => assert.ok(Math.abs(v - want[i]) <= 0.006, 'colore ricordato: ' + a.da));
      // Il riquadro sta nella pagina e ogni riga ci sta (metriche Helvetica, il font del PDF).
      for (const a of [para, note]) {
        const [x1,y1,x2,y2] = a.rect;
        assert.ok(x1 >= media.x - 0.5 && y1 >= media.y - 0.5 && x2 <= media.x + media.width + 0.5 && y2 <= media.y + media.height + 0.5,
          'riquadro nella pagina: ' + a.rect.map(Math.round));
        for (const line of a.text.split('\n')) {
          const width = helvetica.widthOfTextAtSize(line, daSize(a.da));
          assert.ok(width <= x2 - x1 + 1, `«${line}» (${width.toFixed(1)} pt) sta nel riquadro (${(x2 - x1).toFixed(1)} pt)`);
        }
      }
    });

    await t.test('PDF salvato e riaperto', async () => {
      assert.ok(saved, 'PDF salvato dalla prova precedente');
      const frame = await open('salvato', saved);
      // Il riquadro disegnato dal PDF riaperto: pixel blu solo dentro i riquadri salvati.
      const {list} = await freeTexts(saved);
      const result = await frame.evaluate(async ({rects, color}) => {
        const page = await PDFViewerApplication.pdfDocument.getPage(1);
        const viewport = page.getViewport({scale:2});
        const canvas = document.createElement('canvas');
        canvas.width = viewport.width; canvas.height = viewport.height;
        const ctx = canvas.getContext('2d');
        await page.render({canvasContext:ctx, canvas, viewport}).promise;
        const boxes = rects.map(r => {
          const [ax,ay] = viewport.convertToViewportPoint(r[0],r[1]), [bx,by] = viewport.convertToViewportPoint(r[2],r[3]);
          return [Math.min(ax,bx) - 2, Math.min(ay,by) - 2, Math.max(ax,bx) + 2, Math.max(ay,by) + 2];
        });
        const {data} = ctx.getImageData(0,0,canvas.width,canvas.height);
        let inBox = 0, outside = 0;
        for (let y = 0; y < canvas.height; y++) for (let x = 0; x < canvas.width; x++) {
          const i = (y * canvas.width + x) * 4;
          if (Math.abs(data[i] - color[0]) + Math.abs(data[i+1] - color[1]) + Math.abs(data[i+2] - color[2]) > 60) continue;
          if (boxes.some(([x1,y1,x2,y2]) => x >= x1 && x <= x2 && y >= y1 && y <= y2)) inBox++; else outside++;
        }
        return {inBox, outside, shown: document.querySelectorAll('.annotationLayer .freeTextAnnotation').length};
      }, {rects: list.map(a => a.rect), color: STYLE.freetext.color.match(/[0-9a-f]{2}/gi).map(h => parseInt(h,16))});
      assert.ok(result.inBox > 2000, 'testo disegnato: ' + JSON.stringify(result));
      assert.equal(result.outside, 0, 'nessun testo fuori dai riquadri');
      assert.equal(result.shown, 2, 'il visualizzatore mostra i due testi');
      assert.deepEqual(errors, []);
    });
  });
}
