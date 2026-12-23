const {test,before,after} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {unzipSync} = require('fflate');
const PDFLib = require('pdf-lib');
const {PDFDocument,PDFName,PDFNull,PDFRawStream,PDFString,decodePDFRawStream} = PDFLib;
process.env.PLAYWRIGHT_BROWSERS_PATH ||= path.resolve('.browsers');
const {chromium,firefox,webkit} = require('playwright-core');
const server = require('../serve.cjs');
const name = PDFName.of;
let url, source;

// Tre pagine: la 1 e la 3 restano, la 2 va omessa. Ogni SEGRETO-… appartiene
// solo alla pagina 2 e ha un percorso diverso che parte dalla pagina 1.
async function fixture() {
  const pdf = await PDFDocument.create();
  const {context} = pdf;
  const pages = [300,400,500].map(width => pdf.addPage([width,600]));
  const [one,two,three] = pages;
  const text = PDFString.of, put = value => context.register(context.obj(value));
  const stream = (content,dict) => context.register(context.flateStream(content,dict));
  const image = byte => stream(new Uint8Array(30000).map((_,i) => (i*i*31 + byte) >> 3),
    {Type:'XObject',Subtype:'Image',Width:100,Height:100,BitsPerComponent:8,ColorSpace:'DeviceRGB'});
  const form = (content,resources) => stream(content,{Type:'XObject',Subtype:'Form',BBox:[0,0,200,200],...resources && {Resources:resources}});
  const pattern = content => stream(content,{Type:'Pattern',PatternType:1,PaintType:1,TilingType:1,BBox:[0,0,9,9],XStep:9,YStep:9,Resources:{}});
  const mask = content => put({SMask:{S:'Alpha',G:form(content)}});
  // Una sola /Resources per tutte le pagine, come fanno FPDF e TCPDF.
  const shared = put({
    Font:{F1:{Type:'Font',Subtype:'Type1',BaseFont:'Helvetica'}},
    XObject:{
      Im1:image(1), Im2:image(2), 'Mod\x92 1':form('/Interno Do'), Interno:form('BT /F1 9 Tf (interno-visibile) Tj ET'),
      Fm2:form('BT /F1 9 Tf (SEGRETO-MODULO) Tj ET'),
    },
    Pattern:{P1:pattern('(motivo-visibile) Tj'),P2:pattern('(SEGRETO-MOTIVO) Tj')},
    ExtGState:{G1:mask('(maschera-visibile) Tj'),G2:mask('(SEGRETO-MASCHERA) Tj'),G4:{SMask:{S:'Alpha',G:form('(SEGRETO-DIRETTA) Tj')}}},
    Properties:{M1:put({ActualText:text('testo-visibile')}),M2:put({ActualText:text('SEGRETO-ALTERNATIVO')}),M4:{ActualText:text('SEGRETO-DIRETTO')}},
  });
  const contents = ['BT /F1 20 Tf 20 300 Td (Pagina-uno) Tj ET /Im1 Do /Mod\x92#201 Do /Pattern cs /P1 scn /G1 gs /Span /M1 BDC EMC',
    'BT /F1 20 Tf 20 300 Td (SEGRETO-TESTO) Tj ET /Im2 Do /Fm2 Do /Pattern cs /P2 scn /G2 gs /G4 gs /Span /M2 BDC EMC /Span /M4 BDC EMC','BT /F1 20 Tf 20 300 Td (Pagina-tre) Tj ET'];
  pages.forEach((page,i) => {
    page.node.set(name('Resources'),shared);
    page.node.set(name('Contents'),stream(contents[i]));
  });
  const annots = pages.map(() => []);
  const annot = (page,value) => {
    const ref = put({Type:'Annot',Rect:[20,20,80,60],P:pages[page].ref,...value});
    annots[page].push(ref);
    return ref;
  };
  const link = value => annot(0,{Subtype:'Link',Border:[0,0,1],...value});
  link({Dest:[two.ref,'XYZ',null,null,null]});
  link({A:{S:'GoTo',D:[two.ref,'Fit'],Next:{S:'GoTo',D:[two.ref,'Fit']}}});
  link({Dest:[three.ref,'XYZ',null,null,null],Rect:[100,20,160,60]});
  // Commento della pagina 2 e finestra a comparsa elencata per errore sulla pagina 1.
  const comment = annot(1,{Subtype:'Text',Contents:text('SEGRETO-COMMENTO')});
  annot(0,{Subtype:'Popup',Parent:comment});
  // Modulo: il padre comune porta dal campo della pagina 1 a quelli della 2.
  const [root,first,second,hidden] = Array.from({length:4},() => context.nextRef());
  const widget = (page,parent,value) => annot(page,{Subtype:'Widget',FT:'Tx',Parent:parent,...value});
  const shown = widget(0,first,{});
  context.assign(root,context.obj({T:text('modulo'),Kids:[first,second,hidden]}));
  context.assign(first,context.obj({FT:'Tx',T:text('nome'),V:text('valore-visibile'),Parent:root,Kids:[shown,widget(1,first,{TU:text('SEGRETO-COPIA')})]}));
  context.assign(second,context.obj({FT:'Tx',T:text('iban'),V:text('SEGRETO-CAMPO'),Parent:root,Kids:[widget(1,second,{})]}));
  context.assign(hidden,context.obj({FT:'Tx',T:text('altro'),V:text('SEGRETO-NASCOSTO'),Parent:root}));
  link({A:{S:'ResetForm',Fields:[second,hidden]}});
  pdf.catalog.set(name('AcroForm'),context.obj({Fields:[root]}));
  // Firma: /Data può indicare l'intero documento.
  annot(0,{Subtype:'Widget',FT:'Sig',T:text('firma'),V:{Type:'Sig',Reference:[{TransformMethod:'FieldMDP',Data:context.trailerInfo.Root}]}});
  // Struttura logica raggiunta da una destinazione di struttura.
  const tree = context.nextRef(), title = context.nextRef();
  context.assign(title,context.obj({Type:'StructElem',S:'H1',P:tree,Pg:three.ref}));
  context.assign(tree,context.obj({Type:'StructTreeRoot',K:[title,{S:'P',P:tree,Pg:two.ref,ActualText:text('SEGRETO-STRUTTURA')}]}));
  pdf.catalog.set(name('StructTreeRoot'),tree);
  link({A:{S:'GoTo',D:[three.ref,'Fit'],SD:[title,'Fit']}});
  // Articolo che attraversa le tre pagine, dati privati dell'editor e parti del documento.
  const beads = pages.map(() => context.nextRef());
  const thread = put({Type:'Thread',F:beads[0],I:{Title:text('SEGRETO-ARTICOLO')}});
  beads.forEach((ref,i) => context.assign(ref,context.obj({T:thread,P:pages[i].ref,R:[0,0,9,9],N:beads[(i+1)%3],V:beads[(i+2)%3]})));
  pages.forEach((page,i) => page.node.set(name('B'),context.obj([beads[i]])));
  link({A:{S:'Thread',D:thread,B:beads[1]}});
  // /Type è facoltativo in articoli, parti del documento ed elementi di struttura.
  link({A:{S:'Thread',D:put({I:{Title:text('SEGRETO-FILO')}})}});
  link({A:{S:'GoToDp',Dp:put({DPM:{Destinatario:text('SEGRETO-PARTE')}})}});
  link({A:{S:'GoTo',D:[put({S:'P',P:tree,ActualText:text('SEGRETO-ELEMENTO')}),'Fit']}});
  one.node.set(name('PieceInfo'),context.obj({Editor:{Private:stream('SEGRETO-EDITOR')}}));
  one.node.set(name('DPart'),put({Type:'DPart',Start:one.ref,End:two.ref,DPM:{Destinatario:text('SEGRETO-DESTINATARIO')}}));
  pages.forEach((page,i) => page.node.set(name('Annots'),context.obj(annots[i])));
  return Buffer.from(await pdf.save());
}

// Tutto ciò che un destinatario può leggere: oggetti e flussi decodificati.
async function inspect(bytes) {
  const pdf = await PDFDocument.load(bytes,{updateMetadata:false});
  const objects = pdf.context.enumerateIndirectObjects();
  const text = objects.map(([,object]) => object instanceof PDFRawStream
    ? object.dict + '\n' + Buffer.from(decodePDFRawStream(object).decode()).toString('latin1') : String(object)).join('\n');
  const type = value => objects.filter(([,object]) => object.get?.(name('Type')) === name(value)).length;
  const images = objects.filter(([,object]) => object instanceof PDFRawStream && object.dict.get(name('Subtype')) === name('Image')).length;
  return {pdf, text, images, pages:type('Page'), secrets:[...new Set(text.match(/SEGRETO-\w+/g))]};
}
// Pagina di arrivo di ogni collegamento della pagina: indice, oppure null se annullato.
function targets(pdf,index) {
  const page = pdf.getPage(index), refs = pdf.getPages().map(p => p.ref);
  return page.node.Annots().asArray().map(ref => pdf.context.lookup(ref)).filter(a => a.get(name('Subtype')) === name('Link')).map(a => {
    const action = a.lookup(name('A'));
    const dest = action ? action.get(name('S')) === name('GoTo') && action.lookup(name('D')) : a.lookup(name('Dest'));
    if (!dest) return 'azione';
    return dest.get(0) === PDFNull ? null : refs.indexOf(dest.get(0));
  });
}
const width = doc => doc.pdf.getPages().map(page => page.getWidth());

before(async () => {
  source = await fixture();
  globalThis.PDFLib = PDFLib;
  await new Promise((ok,fail) => {server.once('error',fail);server.listen(0,'127.0.0.1',ok);});
  url = 'http://127.0.0.1:'+server.address().port;
});
after(() => server.close());

test('Pagine omesse: niente della pagina 2 resta nella copia', async () => {
  const {copyPages} = await import(pathToFileURL(path.resolve('web/copy-pages.js')).href);
  const copy = async order => {
    const target = await PDFDocument.create();
    for (const page of await copyPages(target,await PDFDocument.load(source),order)) target.addPage(page);
    return inspect(await target.save());
  };
  const all = await inspect(source);
  assert.equal(all.secrets.length,18,'il documento di partenza contiene ogni segreto');
  const kept = await copy([0,2]);
  assert.deepEqual(kept.secrets,[]);
  assert.deepEqual([kept.pages,kept.images],[2,1]);
  assert.deepEqual(targets(kept.pdf,0),[null,null,1,'azione',1,'azione','azione','azione','azione']);
  for (const shown of ['Pagina-uno','Pagina-tre','interno-visibile','valore-visibile','motivo-visibile','maschera-visibile','testo-visibile']) assert.ok(kept.text.includes(shown),shown);
  // Il duplicato non riporta la pagina 2 né copie nascoste della 3.
  const twice = await copy([0,2,0]);
  assert.deepEqual(twice.secrets,[]);
  assert.equal(twice.pages,3);
  assert.deepEqual(targets(twice.pdf,2),[null,null,1,'azione',1,'azione','azione','azione','azione']);
  const single = await copy([0]);
  assert.deepEqual([single.secrets,single.pages],[[],1]);
  assert.deepEqual(targets(single.pdf,0),[null,null,null,'azione',null,'azione','azione','azione','azione']);
  // Senza omissioni la copia resta completa.
  const full = await copy([2,1,0]);
  assert.deepEqual([full.pages,full.images],[3,2]);
  assert.deepEqual(targets(full.pdf,2),[1,1,0,'azione',0,'azione','azione','azione',-1]);
  assert.ok(full.secrets.includes('SEGRETO-MODULO'));
});

for (const engine of (process.env.PDF_TEST_ENGINES || 'msedge').split(',')) {
  test('Pagine omesse: copia, estrazione, duplicati e ZIP · '+engine,{timeout:60000},async t => {
    const type = {firefox,webkit}[engine] || chromium;
    const browser = await type.launch(type===chromium ? {channel:engine} : {});
    t.after(() => browser.close());
    const page = await (await browser.newContext({serviceWorkers:'block'})).newPage();
    page.setDefaultTimeout(15000);
    const errors = [];
    page.on('pageerror',error => errors.push(error.message));
    await page.goto(url);
    await page.waitForFunction(() => typeof document.querySelector('#files')?.onchange === 'function');
    const open = async (file,buffer) => {
      await page.locator('#files').setInputFiles({name:file,mimeType:'application/pdf',buffer});
      const frame = page.frameLocator('iframe[title="'+file+'"]');
      await frame.locator('.page[data-loaded=true] canvas').first().waitFor();
      return frame;
    };
    const exported = async (button,range,prepare) => {
      await page.locator('#manage').click();
      await page.locator('#pageList li').first().waitFor();
      if (range) await page.locator('#range').fill(range);
      await prepare?.();
      const download = page.waitForEvent('download');
      await page.getByRole('button',{name:button}).click();
      return fs.readFile(await (await download).path());
    };
    await open('riservato.pdf',source);
    const bytes = await exported('Esporta copia','1, 3');
    const copy = await inspect(bytes);
    assert.deepEqual([width(copy),copy.pages,copy.secrets],[[300,500],2,[]]);
    const twice = await inspect(await exported('Esporta copia','1, 3, 1'));
    assert.deepEqual([width(twice),twice.pages,twice.secrets],[[300,500,300],3,[]]);
    const extract = await exported('Estrai in PDF','',() => page.locator('#pageList li').first().locator('input[type=checkbox]').check());
    const single = await inspect(extract);
    assert.deepEqual([width(single),single.pages,single.secrets],[[300],1,[]]);
    assert.ok(extract.length < source.length*.7,'dimensione della pagina estratta: '+extract.length+' su '+source.length);
    const archive = unzipSync(await exported('Esporta ZIP','1-3',async () => {
      await page.locator('#exportFormat').selectOption('zip');
      await page.locator('#partSize').fill('1');
    }));
    const parts = await Promise.all(Object.values(archive).map(inspect));
    assert.deepEqual(parts.map(part => [width(part),part.pages]),[[[300],1],[[400],1],[[500],1]]);
    assert.deepEqual([parts[0].secrets,parts[2].secrets],[[],[]]);
    assert.ok(parts[1].secrets.includes('SEGRETO-TESTO'));

    // Nella copia riaperta il collegamento alla pagina 3 funziona, quello alla 2 non fa nulla.
    const frame = await open('copia.pdf',bytes);
    const viewer = frame.locator('html');
    const visit = index => viewer.evaluate(async (_,index) => {
      const annotations = await (await PDFViewerApplication.pdfDocument.getPage(1)).getAnnotations();
      const {dest} = annotations.filter(a => a.subtype === 'Link')[index];
      if (dest) await PDFViewerApplication.pdfLinkService.goToDestination(dest);
      return PDFViewerApplication.page;
    },index);
    assert.deepEqual([await visit(0),await visit(1),await visit(2)],[1,1,2]);
    assert.deepEqual(errors,[]);
  });
}
