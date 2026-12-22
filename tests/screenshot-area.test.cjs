const {test,before,after} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {spawn} = require('node:child_process');
const {pathToFileURL} = require('node:url');
const {PDFDocument,rgb,degrees} = require('pdf-lib');
process.env.PLAYWRIGHT_BROWSERS_PATH ||= path.resolve('.browsers');
const {chromium,firefox,webkit} = require('playwright-core');
const port = process.env.PDF_SHOT_TEST_PORT || '9420';
const url = 'http://127.0.0.1:' + port;
const DPI = 300, S = DPI / 72;
// Forme in punti PDF (origine in basso a sinistra), uguali su entrambe le pagine 600 × 800.
const RED = [100,500,300,600], BLUE = [320,500,420,600], GREEN = [100,100,200,200];
const AREA = [84,480,444,624];   // rosso intero, blu intero, verde escluso
const BLANK = [100,640,400,760]; // zona bianca in alto per l'annotazione a mano libera
let server, shapes, other;

before(async () => {
  const doc = await PDFDocument.create();
  for (const rotate of [0,90]) {
    const page = doc.addPage([600,800]);
    for (const [[x1,y1,x2,y2],color] of [[RED,rgb(1,0,0)],[BLUE,rgb(0,0,1)],[GREEN,rgb(0,.6,0)]]) {
      page.drawRectangle({x:x1,y:y1,width:x2-x1,height:y2-y1,color});
    }
    if (rotate) page.setRotation(degrees(rotate));
  }
  shapes = Buffer.from(await doc.save());
  const second = await PDFDocument.create();
  second.addPage([500,700]).drawText('Altro documento',{x:40,y:600,size:30});
  other = Buffer.from(await second.save());
  server = spawn(process.execPath,['serve.cjs'],{env:{...process.env,PORT:port},windowsHide:true});
  await new Promise((resolve,reject) => {server.stdout.once('data',resolve);server.once('exit',reject);server.once('error',reject);});
});
after(() => server?.kill());

test('Area: calcoli e PNG', async () => {
  const {cropBox,fitResolution,withDpi,crc32,snap} = await import(pathToFileURL(path.resolve('web/screenshot-area.js')).href);
  // Viewport minimo non ruotato di una pagina alta 800 pt.
  const viewport = {convertToViewportPoint: (x,y) => [x*S,(800-y)*S]};
  assert.deepEqual(cropBox(viewport,AREA),{x:350,y:733,width:1500,height:600});
  assert.equal(fitResolution(360,144,300),300);
  assert.equal(fitResolution(600,800,600),600);
  const reduced = fitResolution(2000,2000,600);
  assert.ok(reduced < 600 && (2000*reduced/72)**2 <= 40e6,'area oltre 40 Mpx ridotta: ' + reduced);
  assert.ok(fitResolution(5000,10,300) * 5000 / 72 <= 16384);
  assert.equal(snap(83.6),84);
  assert.equal(crc32(Buffer.from('IEND')),0xae426082);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==','base64');
  const out = Buffer.from(withDpi(png,300));
  assert.equal(out.length,png.length + 21);
  assert.deepEqual(info(out),{width:1,height:1,dpi:300});
});

// Dimensioni e risoluzione dichiarata del PNG.
function info(png) {
  assert.equal(png.toString('latin1',1,4),'PNG');
  const at = png.indexOf('pHYs');
  const crc = at > 0 && png.readUInt32BE(at + 13);
  return {
    width: png.readUInt32BE(16), height: png.readUInt32BE(20),
    dpi: at > 0 && png[at + 12] === 1 && crc ? Math.round(png.readUInt32BE(at + 4) * 0.0254) : null,
  };
}

for (const engine of (process.env.PDF_TEST_ENGINES || 'msedge').split(',')) {
  test('Screenshot di un\'area: ' + engine, {timeout:180000}, async t => {
    const type = {firefox,webkit}[engine] || chromium;
    const browser = await type.launch({headless:true,...(type === chromium ? {channel:engine} : {})});
    t.after(() => browser.close());
    const ctx = await browser.newContext({viewport:{width:1100,height:800},acceptDownloads:true});
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', err => errors.push(err.message));
    await page.goto(url);
    assert.equal(await page.locator('#shotMode').isVisible(),false,'senza documenti il comando è nascosto');

    const open = async (name, buffer) => {
      await page.locator('#files').setInputFiles({name,mimeType:'application/pdf',buffer});
      const frame = await (await page.locator(`iframe[title="${name}"]`).elementHandle()).contentFrame();
      await frame.locator('.page[data-loaded="true"] canvas').first().waitFor({timeout:30000});
      return frame;
    };
    await open('altro.pdf',other);
    let frame = await open('forme.pdf',shapes);
    const tab = name => page.getByRole('button',{name,exact:true});
    const layer = page.locator('#shotLayer');

    const position = () => frame.evaluate(() => ({
      page: PDFViewerApplication.page, scale: PDFViewerApplication.pdfViewer.currentScaleValue,
      rotation: PDFViewerApplication.pdfViewer.pagesRotation,
      top: Math.round(document.getElementById('viewerContainer').scrollTop),
      left: Math.round(document.getElementById('viewerContainer').scrollLeft),
      edits: PDFViewerApplication.pdfDocument.annotationStorage.size,
    }));
    const setView = (scale, rotation = 0) => frame.evaluate(([scale,rotation]) => {
      PDFViewerApplication.pdfViewer.pagesRotation = rotation;
      PDFViewerApplication.pdfViewer.currentScaleValue = scale;
    }, [scale,rotation]);
    // Punto PDF → coordinate della finestra principale, tramite il viewport della pagina a schermo.
    const screen = async (number, point) => {
      const box = await page.locator('iframe[title="forme.pdf"]').boundingBox();
      const [x,y] = await frame.evaluate(([number,point]) => {
        const view = PDFViewerApplication.pdfViewer.getPageView(number - 1), div = view.div;
        const r = div.getBoundingClientRect(), k = view.viewport.width / div.clientWidth;
        const [vx,vy] = view.viewport.convertToViewportPoint(...point);
        return [r.left + div.clientLeft + vx / k, r.top + div.clientTop + vy / k];
      }, [number,point]);
      return [box.x + x, box.y + y];
    };
    // Porta la pagina in vista e scorre un po' oltre il suo inizio: la pagina è tagliata in alto.
    // Attende che PDF.js abbia aggiornato la pagina corrente dopo lo scorrimento.
    const scrollTo = (number, extra) => frame.evaluate(async ([number,extra]) => {
      const container = document.getElementById('viewerContainer');
      container.scrollTop = PDFViewerApplication.pdfViewer.getPageView(number - 1).div.offsetTop + extra;
      for (let i = 0; i < 4; i++) await new Promise(resolve => requestAnimationFrame(resolve));
      await new Promise(resolve => setTimeout(resolve, 100));
    }, [number,extra]);
    const select = async (number, [x1,y1,x2,y2]) => {
      const a = await screen(number,[x1,y2]), b = await screen(number,[x2,y1]);
      await page.mouse.move(...a);
      await page.mouse.down();
      await page.mouse.move((a[0]+b[0])/2,(a[1]+b[1])/2,{steps:4});
      await page.mouse.move(...b,{steps:4});
      await page.mouse.up();
      const rect = (await layer.getAttribute('data-rect')).split(',').map(Number);
      assert.equal(Number(await layer.getAttribute('data-page')),number);
      const target = [x1,y1,x2,y2];
      rect.forEach((v,i) => assert.ok(Math.abs(v - target[i]) <= 1,`selezione ${rect} vicina a ${target}`));
      return rect;
    };
    const exportPng = async () => {
      const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button',{name:'Esporta PNG'}).click()]);
      const png = await fs.readFile(await download.path());
      return {png, name: download.suggestedFilename()};
    };
    // Colori del PNG, decodificato dal browser stesso.
    const pixels = (png, points) => page.evaluate(async ([data,points]) => {
      const image = await createImageBitmap(await (await fetch('data:image/png;base64,' + data)).blob());
      const canvas = document.createElement('canvas');
      canvas.width = image.width; canvas.height = image.height;
      const g = canvas.getContext('2d');
      g.drawImage(image,0,0);
      return points.map(([x,y]) => [...g.getImageData(Math.round(x),Math.round(y),1,1).data.slice(0,3)]);
    }, [png.toString('base64'),points]);
    // Per ogni punto: c'è almeno un pixel scuro entro r pixel?
    const inkNear = (png, points, r) => page.evaluate(async ([data,points,r]) => {
      const image = await createImageBitmap(await (await fetch('data:image/png;base64,' + data)).blob());
      const canvas = document.createElement('canvas');
      canvas.width = image.width; canvas.height = image.height;
      const g = canvas.getContext('2d');
      g.drawImage(image,0,0);
      return points.map(([x,y]) => {
        const d = g.getImageData(Math.max(0,Math.round(x-r)),Math.max(0,Math.round(y-r)),2*r+1,2*r+1).data;
        for (let i = 0; i < d.length; i += 4) if (d[i] < 160 && d[i+1] < 160 && d[i+2] < 160) return true;
        return false;
      });
    }, [png.toString('base64'),points,r]);
    const near = (got, want, label) => assert.ok(got.every((v,i) => Math.abs(v - want[i]) <= 12),`${label}: ${got} invece di ${want}`);
    // Posizione nel PNG di un punto PDF, calcolata qui senza PDF.js.
    const place = (rotation, [x1,y1,x2,y2]) => ([X,Y]) => rotation === 90 ? [(Y - y1) * S, (X - x1) * S] : [(X - x1) * S, (y2 - Y) * S];
    // Bordi arrotondati al pixel, come il viewport: y cresce verso il basso (pagina alta 800 pt).
    const expected = (rotation, [x1,y1,x2,y2]) => {
      const span = (a,b) => Math.round(b*S) - Math.round(a*S);
      return rotation === 90 ? {width:span(y1,y2),height:span(x1,x2),dpi:DPI}
        : {width:span(x1,x2),height:span(800-y2,800-y1),dpi:DPI};
    };
    const checkShapes = async (png, rotation, rect) => {
      const at = place(rotation,rect);
      const [red,blue,gap,corner] = await pixels(png,[[200,550],[370,550],[310,550],[90,490]].map(at));
      near(red,[255,0,0],'rosso'); near(blue,[0,0,255],'blu'); near(gap,[255,255,255],'spazio'); near(corner,[255,255,255],'angolo');
    };
    const shoot = async (number, rotation) => {
      const before = await position();
      await page.locator('#shotMode').click();
      assert.equal(await layer.evaluate(el => document.activeElement === el),true,'il focus va allo strato di selezione');
      const rect = await select(number,AREA);
      const want = expected(rotation,rect);
      assert.equal(await page.locator('#shotSize').textContent(),`${want.width} × ${want.height} px · pagina ${number}`);
      const {png,name} = await exportPng();
      assert.equal(name,`forme-pagina-${number}-area.png`);
      assert.deepEqual(info(png),want);
      await checkShapes(png,rotation,rect);
      assert.equal(await layer.isVisible(),false,'dopo l\'esportazione la selezione si chiude');
      assert.deepEqual(await position(),before,'posizione di lettura e documento invariati');
      assert.equal(await page.evaluate(() => document.activeElement.id),'shotMode');
      // Con l'area esatta il PNG ha le dimensioni attese. Firefox e WebKit muovono il mouse a
      // pixel interi: a 100 % la selezione può cadere a 1 pt dal bersaglio (±${Math.ceil(S)} px).
      const ideal = expected(rotation,AREA), got = info(png);
      if (rect.join() === AREA.join()) assert.deepEqual(got,ideal);
      else assert.ok(Math.abs(got.width - ideal.width) <= Math.ceil(S) && Math.abs(got.height - ideal.height) <= Math.ceil(S));
      return got;
    };

    await t.test('75 %: pagina 1', async () => {
      await setView('0.75');
      await scrollTo(1,0);
      await shoot(1,0);
    });
    await t.test('150 %: pagina 1 con scorrimento orizzontale e verticale', async () => {
      await setView('1.5');
      await scrollTo(1,200);
      await frame.evaluate(() => { document.getElementById('viewerContainer').scrollLeft = 40; });
      await shoot(1,0);
    });
    await t.test('100 %: pagina 2 con /Rotate 90, documento scorso', async () => {
      // A 150 % l'area ruotata (720 px) non entrerebbe in altezza nella vista di prova.
      await setView('1');
      await scrollTo(2,50);
      await shoot(2,90);
    });
    await t.test('rotazione del lettore a 90°', async () => {
      await setView('1',90);
      await scrollTo(1,0);
      await shoot(1,90);
      await setView('1',0);
    });
    await t.test('la rotellina scorre il documento durante la selezione', async () => {
      await setView('1');
      await scrollTo(1,0);
      await page.locator('#shotMode').click();
      const box = await layer.boundingBox();
      await page.mouse.move(box.x + box.width/2, box.y + box.height/2);
      await page.mouse.wheel(0,400);
      await frame.waitForFunction(() => document.getElementById('viewerContainer').scrollTop > 100);
      await page.keyboard.press('Escape');
    });

    await t.test('Esc e Annulla chiudono senza esportare', async () => {
      let downloads = 0;
      page.on('download', () => downloads++);
      await scrollTo(1,0);
      const before = await position();
      await page.locator('#shotMode').click();
      await select(1,AREA);
      await page.keyboard.press('Escape');
      assert.equal(await layer.isVisible(),false);
      assert.equal(await page.locator('#shotBar').isVisible(),false);
      assert.equal(await page.evaluate(() => document.activeElement.id),'shotMode');
      // Esc con il focus dentro il documento PDF
      await page.locator('#shotMode').click();
      await select(1,AREA);
      await frame.locator('#viewerContainer').focus();
      await page.keyboard.press('Escape');
      assert.equal(await layer.isVisible(),false);
      await page.locator('#shotMode').click();
      await select(1,AREA);
      await page.getByRole('button',{name:'Annulla'}).click();
      assert.equal(await layer.isVisible(),false);
      await page.waitForTimeout(300);
      assert.equal(downloads,0);
      assert.deepEqual(await position(),before);
    });

    await t.test('da tastiera: Invio seleziona la parte visibile, frecce, Invio esporta', async () => {
      await page.locator('#shotMode').click();
      await page.keyboard.press('Enter');
      const visible = (await layer.getAttribute('data-rect')).split(',').map(Number);
      assert.ok(visible[2] > visible[0] && visible[3] > visible[1]);
      await page.keyboard.press('Shift+ArrowLeft');
      await page.keyboard.press('ArrowDown');
      const moved = (await layer.getAttribute('data-rect')).split(',').map(Number);
      assert.ok(Math.abs(moved[2] - moved[0] - (visible[2] - visible[0] - 10)) <= 1,'Maiuscole+freccia restringe di 10 pt');
      assert.ok(moved[1] < visible[1] || visible[1] === 0,'la selezione scende sulla pagina');
      const [download] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Enter')]);
      const png = info(await fs.readFile(await download.path()));
      assert.deepEqual(png,expected(0,moved));
    });

    await t.test('cambiare scheda chiude la selezione', async () => {
      await page.locator('#shotMode').click();
      await select(1,AREA);
      await tab('altro.pdf').click();
      assert.equal(await layer.isVisible(),false);
      assert.equal(await page.locator('#shotBar').isVisible(),false);
      assert.equal(await page.locator('#shotMode').isVisible(),true);
      await tab('forme.pdf').click();
      assert.equal(await layer.isVisible(),false);
    });

    await t.test('le annotazioni disegnate sono nel PNG', async () => {
      await scrollTo(1,0);
      await frame.locator('#editorInkButton').click();
      await frame.locator('.annotationEditorLayer.inkEditing').first().waitFor();
      const a = await screen(1,[150,660]), b = await screen(1,[350,740]);
      await page.mouse.move(...a);
      await page.mouse.down();
      await page.mouse.move(...b,{steps:10});
      await page.mouse.up();
      await frame.locator('#editorInkButton').click();
      await frame.waitForFunction(() => PDFViewerApplication.pdfDocument.annotationStorage.size > 0);
      await page.locator('#shotMode').click();
      const rect = await select(1,BLANK);
      const {png} = await exportPng();
      const at = place(0,rect);
      // Lungo il tratto c'è inchiostro, lontano dal tratto la pagina è bianca.
      const line = await inkNear(png,[0.25,0.5,0.75].map(f => at([150 + 200*f, 660 + 80*f])),12);
      assert.deepEqual(line,[true,true,true],'tratto a mano libera nel PNG');
      assert.deepEqual(await inkNear(png,[at([380,650]),at([120,750])],12),[false,false],'nessun inchiostro lontano dal tratto');
    });

    await t.test('funziona offline dopo la build', async () => {
      await page.evaluate(() => navigator.serviceWorker.ready);
      await page.waitForFunction(() => !!navigator.serviceWorker.controller);
      await ctx.setOffline(true);
      await page.reload();
      frame = await (await page.locator('iframe[title="forme.pdf"]').elementHandle({timeout:30000})).contentFrame();
      await frame.locator('.page[data-loaded="true"] canvas').first().waitFor({timeout:30000});
      await setView('0.75');
      await scrollTo(1,0);
      // La bozza recuperata contiene ancora il tratto: lo si misura fuori da quella zona.
      await page.locator('#shotMode').click();
      const rect = await select(1,AREA);
      const {png} = await exportPng();
      assert.deepEqual(info(png),expected(0,rect));
      await checkShapes(png,0,rect);
      await ctx.setOffline(false);
    });
    assert.deepEqual(errors,[]);
  });
}
