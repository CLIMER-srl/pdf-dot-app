const {test,before,after} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {spawn} = require('node:child_process');
const {pathToFileURL} = require('node:url');
const {PDFDocument,PDFName,PDFArray,PDFDict,PDFNumber,PDFString,PDFHexString,StandardFonts,rgb} = require('pdf-lib');
process.env.PLAYWRIGHT_BROWSERS_PATH ||= path.resolve('.browsers');
const {chromium,firefox,webkit,_electron} = require('playwright-core');
const port = process.env.PDF_STYLE_TEST_PORT || '9421';
const url = 'http://127.0.0.1:' + port;
const KEY = 'pdf-reader-annotation-style';
// Stile riconoscibile, diverso dai predefiniti di PDF.js (nero, 1, opacità 1, giallo, 10 pt).
const INK = {color:'#e0218a', thickness:7, opacity:0.6};
const HIGHLIGHT = '#53FFBC';
const TEXT = {color:'#1f6fd1', size:24};
const EXISTING = [0,0,1]; // tratto blu già presente nel primo PDF
let server, files = {};

async function pdf(title, existingInk, circles = 0) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([600,800]);
  page.drawText('Evidenziazione',{x:60,y:700,size:28,font,color:rgb(0,0,0)});
  page.drawText(title,{x:60,y:640,size:20,font});
  // Pagina lenta da disegnare.
  for (let i = 0; i < circles; i++) page.drawCircle({x:20 + i % 80 * 7,y:20 + Math.floor(i / 80) * 6,size:3,color:rgb(0.9,0.9,1)});
  if (existingInk) {
    const annot = doc.context.obj({
      Type:'Annot', Subtype:'Ink', Rect:[300,100,500,200], C:EXISTING, CA:1,
      BS:{W:3}, InkList:[[310,110,400,190,490,110]], F:4,
    });
    page.node.set(PDFName.of('Annots'), doc.context.obj([doc.context.register(annot)]));
  }
  return Buffer.from(await doc.save());
}

before(async () => {
  for (const name of ['uno','due','tre','quattro','cinque','sei','sette','otto','nove']) files[name] = await pdf('Documento ' + name, ['uno','nove'].includes(name));
  files.dieci = await pdf('Documento dieci', true, 4000);
  server = spawn(process.execPath,['serve.cjs'],{env:{...process.env,PORT:port},windowsHide:true});
  await new Promise((resolve,reject) => {server.stdout.once('data',resolve);server.once('exit',reject);server.once('error',reject);});
});
after(() => server?.kill());

test('Stile: validazione e registrazione', async () => {
  const {sanitize,parse,record,entries} = await import(pathToFileURL(path.resolve('web/annotation-style.js')).href);
  assert.deepEqual(parse(null),{});
  assert.deepEqual(parse('non json'),{});
  assert.deepEqual(parse('[1,2]'),{});
  assert.deepEqual(sanitize({ink:{color:'red',thickness:99,opacity:0.5},highlight:{color:'#53FFBC'},freetext:{size:'24',color:'#12345'}}),
    {ink:{opacity:0.5},highlight:{color:'#53FFBC'},freetext:{size:24}});
  let prefs = record({}, 'INK_COLOR', '#E0218A');
  assert.deepEqual(prefs,{ink:{color:'#E0218A'}});
  prefs = record(prefs,'INK_COLOR_AND_OPACITY',{color:'#000000',opacity:0.25});
  assert.deepEqual(prefs.ink,{color:'#000000',opacity:0.25});
  assert.equal(record(prefs,'INK_THICKNESS',0),null);
  assert.equal(record(prefs,'HIGHLIGHT_THICKNESS',8),null,'parametri non ricordati');
  assert.equal(record(prefs,'CREATE',{}),null);
  assert.deepEqual(entries({freetext:{size:12},ink:{thickness:3}}),[['INK_THICKNESS',3],['FREETEXT_SIZE',12]]);
});

// Annotazioni del PDF salvato, lette con pdf-lib (indipendente da PDF.js).
async function annotations(bytes) {
  const doc = await PDFDocument.load(bytes);
  const page = doc.getPage(0);
  const annots = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray);
  if (!annots) return [];
  const num = (dict, key) => dict.lookupMaybe(PDFName.of(key), PDFNumber)?.asNumber();
  return annots.asArray().map(ref => {
    const dict = doc.context.lookup(ref, PDFDict);
    const color = dict.lookupMaybe(PDFName.of('C'), PDFArray)?.asArray().map(n => n.asNumber());
    const bs = dict.lookupMaybe(PDFName.of('BS'), PDFDict);
    const da = dict.lookupMaybe(PDFName.of('DA'), PDFString, PDFHexString)?.decodeText();
    return {type: dict.lookup(PDFName.of('Subtype')).asString().slice(1), color, opacity: num(dict,'CA'), width: bs && num(bs,'W'), da};
  });
}
const hex = c => '#' + c.map(v => Math.round(v * 255).toString(16).padStart(2,'0')).join('');
const near = (a, b, label) => assert.ok(Math.abs(a - b) < 0.02, `${label}: ${a} invece di ${b}`);

const engines = (process.env.PDF_TEST_ENGINES || 'msedge').split(',');
if (process.env.PDF_TEST_DESKTOP) engines.push('windows');
for (const engine of engines) {
  test('Stile delle annotazioni ricordato: ' + engine, {timeout:240000}, async t => {
    const type = {firefox,webkit}[engine] || chromium;
    const profile = await fs.mkdtemp(path.join(os.tmpdir(),'pdf-style-' + engine + '-'));
    t.after(() => fs.rm(profile,{recursive:true,force:true}).catch(() => {}));
    const launch = async init => {
      const desktop = engine === 'windows';
      const session = desktop
        ? await _electron.launch({executablePath:path.resolve('release/PDF Reader-win-'+process.arch+'/PDF Reader.exe'),args:['--user-data-dir='+profile]})
        : await type.launchPersistentContext(profile,{headless:true,serviceWorkers:'block',viewport:{width:1100,height:800},...(type === chromium ? {channel:engine} : {})});
      if (desktop) {
        const child = session.process();
        t.after(() => { if (child.exitCode === null && !child.killed) child.kill(); });
      }
      // Una prova fallita a metà non lascia il browser aperto (bloccherebbe la fine del file).
      else t.after(() => session.close().catch(() => {}));
      const page = desktop ? await session.firstWindow() : session.pages()[0] || await session.newPage();
      if (init && !desktop) await page.context().addInitScript(init);
      page.setDefaultTimeout(Number(process.env.PDF_STYLE_TIMEOUT || 15000));
      const errors = [];
      page.on('pageerror', err => errors.push(err.message));
      if (!desktop) await page.goto(url);
      await page.waitForFunction(() => typeof document.querySelector('#files')?.onchange === 'function');
      if (init && desktop) await page.evaluate(init);
      const close = async () => {
        if (!desktop) return session.close();
        const closed = session.waitForEvent('close');
        await session.evaluate(({app}) => { setImmediate(() => app.exit(0)); });
        await closed;
      };
      return {close, page, errors};
    };
    let {close, page, errors} = await launch();

    const open = async name => {
      await page.locator('#files').setInputFiles({name:name + '.pdf',mimeType:'application/pdf',buffer:files[name]});
      return frameOf(name);
    };
    const frameOf = async name => {
      const frame = await (await page.locator(`iframe[title="${name}.pdf"]`).elementHandle()).contentFrame();
      await frame.locator('.page[data-loaded="true"] canvas').first().waitFor({timeout:30000});
      await frame.locator('.annotationEditorLayer').first().waitFor({state:'attached',timeout:30000});
      // Zoom fisso: tutte le posizioni di prova restano nella vista.
      await frame.evaluate(() => { PDFViewerApplication.pdfViewer.currentScaleValue = '1'; });
      await frame.waitForFunction(() => PDFViewerApplication.pdfViewer.currentScale === 1);
      return frame;
    };
    // Attiva o disattiva uno strumento dalla barra di PDF.js.
    const tool = async (frame, id, on) => {
      const button = frame.locator('#' + id);
      // PDF.js 6.5 segna lo strumento attivo con la classe «toggled» (e aria-expanded).
      if (await button.evaluate(el => el.classList.contains('toggled')) !== on) await button.click();
      await frame.waitForFunction(([id,on]) => document.getElementById(id).classList.contains('toggled') === on, [id,on]);
    };
    // Imposta un controllo di PDF.js come farebbe l'utente (evento «input»).
    const control = (frame, id, value) => frame.evaluate(([id,value]) => {
      const input = document.getElementById(id);
      input.value = value;
      input.dispatchEvent(new Event('input',{bubbles:true}));
    }, [id,String(value)]);
    // Se il selettore colore accetta l'alfa (WebKit), PDF.js toglie il cursore dell'opacità:
    // l'opacità è nel colore (#rrggbbaa) e arriva come INK_COLOR_AND_OPACITY.
    const alpha = frame => frame.evaluate(() => !document.getElementById('editorInkOpacity'));
    const setInk = async (frame, {color, thickness, opacity}) => {
      if (await alpha(frame)) await control(frame,'editorInkColor',color + Math.round(opacity * 255).toString(16).padStart(2,'0'));
      else { await control(frame,'editorInkColor',color); await control(frame,'editorInkOpacity',opacity); }
      await control(frame,'editorInkThickness',thickness);
    };
    const controls = frame => frame.evaluate(() => {
      const value = id => document.getElementById(id)?.value;
      const ink = value('editorInkColor');
      return {
        inkColor: ink.slice(0,7), inkThickness: value('editorInkThickness'),
        inkOpacity: value('editorInkOpacity') ?? String(Math.round(parseInt(ink.slice(7,9) || 'ff',16) / 255 * 100) / 100),
        textColor: value('editorFreeTextColor'), textSize: value('editorFreeTextFontSize'),
        highlight: document.querySelector('#editorHighlightColorPicker [aria-selected="true"]')?.dataset.color,
      };
    });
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
    const draw = async (frame, name, y) => {
      await tool(frame,'editorInkButton',true);
      await frame.locator('.annotationEditorLayer.inkEditing').first().waitFor();
      const a = await at(frame,name,80,y), b = await at(frame,name,260,y - 40);
      await page.mouse.move(...a);
      await page.mouse.down();
      await page.mouse.move((a[0]+b[0])/2, a[1] + 30, {steps:6});
      await page.mouse.move(...b,{steps:6});
      await page.mouse.up();
    };
    const highlight = async frame => {
      await tool(frame,'editorHighlightButton',true);
      await frame.locator('.textLayer span').filter({hasText:/^Evidenziazione$/}).first().dblclick();
      await frame.waitForFunction(() => document.querySelectorAll('.highlightEditor').length > 0);
      await tool(frame,'editorHighlightButton',false);
    };
    const write = async (frame, name, text) => {
      await tool(frame,'editorFreeTextButton',true);
      await frame.locator('.annotationEditorLayer.freetextEditing').first().waitFor();
      const point = await at(frame,name,320,600);
      const editor = frame.locator('.freeTextEditor .internal');
      await page.mouse.click(...point);
      await editor.last().waitFor();
      await page.keyboard.type(text);
      await page.keyboard.press('Escape');
      await tool(frame,'editorFreeTextButton',false);
    };
    const saved = async frame => {
      await frame.waitForFunction(() => PDFViewerApplication.pdfDocument.annotationStorage.size > 0);
      const data = await frame.evaluate(async () => {
        const bytes = await PDFViewerApplication.pdfDocument.saveDocument();
        let text = '';
        for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        return btoa(text);
      });
      return annotations(Buffer.from(data,'base64'));
    };
    // Tutte le annotazioni nuove hanno lo stile ricordato.
    const checkStyle = (list, inks, label) => {
      if (process.env.PDF_STYLE_DEBUG) console.log(label, JSON.stringify(list));
      const ink = list.filter(a => a.type === 'Ink' && hex(a.color) !== hex(EXISTING));
      assert.equal(ink.length, inks, label + ': tratti nuovi');
      for (const a of ink) {
        assert.equal(hex(a.color), INK.color, label + ': colore della penna');
        assert.equal(a.width, INK.thickness, label + ': spessore della penna');
        near(a.opacity, INK.opacity, label + ': opacità della penna');
      }
      const marks = list.filter(a => a.type === 'Highlight');
      assert.equal(marks.length, 1, label + ': evidenziazione');
      assert.equal(hex(marks[0].color), HIGHLIGHT.toLowerCase(), label + ': colore dell\'evidenziatore');
      const texts = list.filter(a => a.type === 'FreeText');
      assert.equal(texts.length, 1, label + ': testo libero');
      const da = texts[0].da;
      const [r,g,b] = da.match(/([\d.]+) ([\d.]+) ([\d.]+) rg/).slice(1).map(Number);
      // DA arrotonda i componenti a due decimali.
      const want = TEXT.color.match(/[0-9a-f]{2}/gi).map(h => parseInt(h,16) / 255);
      [r,g,b].forEach((v,i) => assert.ok(Math.abs(v - want[i]) <= 0.006, label + ': colore del testo (' + da + ')'));
      assert.equal(Number(da.match(/([\d.]+) Tf/)[1]), TEXT.size, label + ': dimensione del testo');
    };
    const stored = () => page.evaluate(key => JSON.parse(localStorage.getItem(key)), KEY);

    // Ordine: penna, evidenziatore, testo libero. È la sequenza che su WebKit bloccava il testo
    // libero (AbortSignal.any, corretto in viewer-compat.js; vedi free-text.test.cjs).
    await t.test('prima scelta nel primo documento', async () => {
      const frame = await open('uno');
      await tool(frame,'editorInkButton',true);
      await setInk(frame,INK);
      await draw(frame,'uno',520);
      await tool(frame,'editorInkButton',false);
      await tool(frame,'editorHighlightButton',true);
      await frame.locator(`#editorHighlightColorPicker [data-color="${HIGHLIGHT}"]`).click();
      await highlight(frame);
      await tool(frame,'editorFreeTextButton',true);
      await control(frame,'editorFreeTextColor',TEXT.color);
      await control(frame,'editorFreeTextFontSize',TEXT.size);
      await write(frame,'uno','Nota uno');
      assert.deepEqual(await stored(),{ink:INK,highlight:{color:HIGHLIGHT},freetext:TEXT});
      const list = await saved(frame);
      checkStyle(list,1,'uno.pdf');
      const old = list.filter(a => a.type === 'Ink' && hex(a.color) === hex(EXISTING));
      assert.equal(old.length,1,'il tratto esistente resta');
      assert.equal(old[0].width,3,'il tratto esistente conserva lo spessore');
    });

    await t.test('secondo documento: nessuna reimpostazione', async () => {
      const frame = await open('due');
      await tool(frame,'editorInkButton',true);
      assert.deepEqual(await controls(frame),{inkColor:INK.color,inkThickness:String(INK.thickness),inkOpacity:String(INK.opacity),
        textColor:TEXT.color,textSize:String(TEXT.size),highlight:HIGHLIGHT},'i controlli mostrano lo stile ricordato');
      await draw(frame,'due',520);
      await tool(frame,'editorInkButton',false);
      await highlight(frame);
      await write(frame,'due','Nota due');
      checkStyle(await saved(frame),1,'due.pdf');
    });

    await t.test('dopo il riavvio nello stesso profilo', async () => {
      assert.deepEqual(errors,[]);
      await close();
      ({close, page, errors} = await launch());
      const frame = await open('tre');
      await draw(frame,'tre',520);
      await tool(frame,'editorInkButton',false);
      await highlight(frame);
      await write(frame,'tre','Nota tre');
      checkStyle(await saved(frame),1,'tre.pdf');
    });

    await t.test('modificare un\'annotazione selezionata non cambia lo stile ricordato', async () => {
      const frame = await frameOf('tre');
      await tool(frame,'editorInkButton',true);
      // Seleziona tutte le annotazioni modificabili, poi cambia colore e spessore.
      await frame.locator('#viewerContainer').focus();
      await page.keyboard.press('ControlOrMeta+a');
      await frame.waitForFunction(() => document.querySelectorAll('.selectedEditor').length > 0);
      await setInk(frame,{color:'#00aa00',thickness:2,opacity:1});
      assert.deepEqual(await stored(),{ink:INK,highlight:{color:HIGHLIGHT},freetext:TEXT});
      await page.keyboard.press('Escape');
      await frame.waitForFunction(() => document.querySelectorAll('.selectedEditor').length === 0);
      await draw(frame,'tre',420);
      await tool(frame,'editorInkButton',false);
      const ink = (await saved(frame)).filter(a => a.type === 'Ink');
      assert.deepEqual(ink.map(a => [hex(a.color),a.width]).sort(),[['#00aa00',2],[INK.color,INK.thickness]].sort(),
        'il tratto selezionato cambia, il nuovo usa lo stile ricordato');
      assert.deepEqual(await stored(),{ink:INK,highlight:{color:HIGHLIGHT},freetext:TEXT});
      assert.deepEqual(errors,[]);
      await close();
    });

    await t.test('penna: lo stile scelto dopo un tratto vale per il tratto successivo', async () => {
      ({close, page, errors} = await launch());
      const RED = {color:'#d01010',thickness:3,opacity:1}, GREEN = {color:'#00aa00',thickness:9,opacity:0.6}, BLUE = {color:'#1040d0',thickness:5,opacity:0.8};
      const inks = async frame => (await saved(frame)).filter(a => a.type === 'Ink').map(a => [hex(a.color),a.width,Math.round(a.opacity * 100) / 100]);
      const want = (...styles) => styles.map(s => [s.color,s.thickness,s.opacity]);
      const frame = await open('sette');
      await tool(frame,'editorInkButton',true);
      await setInk(frame,RED);
      await draw(frame,'sette',590);
      // Dopo una pausa recovery.js chiude la sessione di disegno e PDF.js lascia selezionato il tratto.
      await frame.waitForFunction(() => document.querySelectorAll('.selectedEditor').length === 1);
      await setInk(frame,GREEN);
      assert.deepEqual((await stored()).ink,GREEN,'la scelta è ricordata');
      await draw(frame,'sette',510);
      // Senza pausa: la sessione di disegno può essere ancora aperta.
      await setInk(frame,BLUE);
      await draw(frame,'sette',430);
      await frame.waitForFunction(() => document.querySelectorAll('.inkEditor').length === 3 && document.querySelectorAll('.selectedEditor').length === 1);
      assert.deepEqual(await inks(frame),want(RED,GREEN,BLUE),'ogni tratto conserva il proprio stile');
      // Un clic sul tratto appena disegnato è una selezione voluta: la scelta modifica quel tratto.
      await frame.locator('.inkEditor.selectedEditor').click({force:true});
      await setInk(frame,INK);
      assert.deepEqual((await inks(frame)).sort(),want(RED,GREEN,INK).sort(),'cambia solo il tratto selezionato con un clic');
      assert.deepEqual((await stored()).ink,BLUE,'la preferenza non cambia');
      const next = await open('otto');
      await tool(next,'editorInkButton',true);
      await draw(next,'otto',520);
      await next.waitForFunction(() => document.querySelectorAll('.selectedEditor').length === 1);
      assert.deepEqual(await inks(next),want(BLUE),'il documento successivo parte dall\'ultima scelta');
      // Ctrl+A è una selezione voluta anche con il focus su un controllo della barra.
      await next.locator('#editorInkThickness').focus();
      await page.keyboard.press('ControlOrMeta+a');
      await control(next,'editorInkThickness',2);
      assert.deepEqual(await inks(next),want({...BLUE,thickness:2}),'cambia il tratto selezionato con Ctrl+A');
      assert.deepEqual((await stored()).ink,BLUE,'la preferenza resta');
      await tool(next,'editorInkButton',false);
      assert.deepEqual(errors,[]);
      await close();
    });

    // Il documento ha già un tratto: allo spegnimento PDF.js ridisegna la pagina e rimette il
    // fuoco sul tratto nuovo, che riaccendeva lo strumento.
    await t.test('penna spenta subito dopo un tratto: resta spenta', async () => {
      ({close, page, errors} = await launch());
      const frame = await open('nove');
      await tool(frame,'editorInkButton',true);
      await draw(frame,'nove',520);
      await frame.evaluate(() => { PDFViewerApplication.eventBus.on('pagerendered',() => { window.redrawn = true; },{once:true}); });
      await tool(frame,'editorInkButton',false);
      await frame.waitForFunction(() => window.redrawn);
      await page.waitForTimeout(300);
      assert.equal(await frame.evaluate(() => PDFViewerApplication.pdfViewer.annotationEditorMode),0,'la penna resta spenta');
      assert.equal(await frame.locator('.inkEditor').count(),1,'il tratto resta');
      assert.deepEqual(errors,[]);
      await close();
    });

    // Come sopra, ma l'utente continua a lavorare mentre la pagina si ridisegna.
    await t.test('penna spenta e subito un clic, Trova o un\'area', async () => {
      ({close, page, errors} = await launch());
      const frame = await open('dieci');
      const mode = () => frame.evaluate(() => PDFViewerApplication.pdfViewer.annotationEditorMode);
      const penOff = async y => {
        await tool(frame,'editorInkButton',true);
        await draw(frame,'dieci',y);
        await frame.evaluate(() => { window.redrawn = false; PDFViewerApplication.eventBus.on('annotationeditorlayerrendered',() => { window.redrawn = true; },{once:true}); });
        await frame.locator('#editorInkButton').click();
      };
      const settled = async label => {
        await frame.waitForFunction(() => window.redrawn);
        await page.waitForTimeout(300);
        assert.equal(await mode(),0,label);
      };
      await penOff(560);
      const point = await at(frame,'dieci',480,480);
      await page.mouse.click(...point);
      await settled('clic sulla pagina: la penna resta spenta');
      await penOff(480);
      await page.keyboard.press('ControlOrMeta+f');
      await page.keyboard.type('Documento');
      await settled('Trova: la penna resta spenta');
      assert.deepEqual(await frame.evaluate(() => [document.activeElement.id,document.getElementById('findInput').value]),['findInput','Documento'],'il campo Trova conserva fuoco e testo');
      await page.keyboard.press('Escape');
      await penOff(400);
      await frame.locator('#editorAreaHighlightButton').click();
      const a = await at(frame,'dieci',320,600), b = await at(frame,'dieci',480,540);
      await page.mouse.move(...a);
      await page.mouse.down();
      await page.mouse.move(...b,{steps:4});
      await page.mouse.up();
      await frame.waitForFunction(() => document.querySelectorAll('.highlightEditor').length === 1);
      await settled('area: nessuno strumento di PDF.js resta acceso');
      assert.equal(await frame.locator('.inkEditor').count(),3,'i tratti restano');
      assert.deepEqual(errors,[]);
      await close();
    });

    await t.test('preferenze non valide: predefiniti di PDF.js', async () => {
      ({close, page, errors} = await launch());
      await page.evaluate(key => localStorage.setItem(key,'{"ink":{"color":"rosso","thickness":99},"freetext":'), KEY);
      await close();
      ({close, page, errors} = await launch());
      const frame = await open('quattro');
      await tool(frame,'editorInkButton',true);
      const now = await controls(frame);
      assert.equal(now.inkThickness,'1');
      assert.equal(now.inkColor,'#000000');
      assert.deepEqual(errors,[]);
      await close();
    });

    await t.test('archivio non disponibile: lo stile vale fino alla chiusura', async () => {
      ({close, page, errors} = await launch(() => {
        const fail = () => { throw new DOMException('Bloccato','SecurityError'); };
        Object.defineProperty(window,'localStorage',{get: fail});
      }));
      const first = await open('cinque');
      await tool(first,'editorInkButton',true);
      await control(first,'editorInkThickness',5);
      await page.locator('#message').filter({hasText:'archivio locale non disponibile'}).waitFor();
      const second = await open('sei');
      await tool(second,'editorInkButton',true);
      assert.equal((await controls(second)).inkThickness,'5');
      assert.deepEqual(errors,[]);
      await close();
    });
  });
}
