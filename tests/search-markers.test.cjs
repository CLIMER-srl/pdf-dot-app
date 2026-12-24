const assert = require('node:assert/strict');
const { PDFDocument } = require('pdf-lib');
const suite = require('./isolated-reader.cjs');

async function makePdf(pages) {
  const pdf = await PDFDocument.create();
  for (const { size = [600, 800], lines = [] } of pages) {
    const sheet = pdf.addPage(size);
    sheet.drawText('Foglio', { x: 40, y: size[1] - 40, size: 14 });
    lines.forEach((line, i) => sheet.drawText(line, { x: 40, y: size[1] - 80 - i * 22, size: 14 }));
  }
  return Buffer.from(await pdf.save());
}
// Pages of different heights. «ago» is on pages 1, 4 (five times), 8 and 12.
const mixed = [
  { lines: ['ago uno'] }, { size: [600, 300] }, { size: [600, 1500] }, { size: [600, 400], lines: Array(5).fill('ago fitto') },
  {}, { size: [600, 1200] }, {}, { size: [700, 500], lines: ['ago e filo', 'filo'] }, {}, {}, { size: [600, 1500] }, { lines: ['ago lontano'] },
];
async function open(page, name, buffer) {
  await page.locator('#files').setInputFiles({ name, mimeType: 'application/pdf', buffer });
  const handle = await page.locator('#frames iframe:not([hidden])').elementHandle();
  const frame = await handle.contentFrame();
  await frame.locator('.page canvas').first().waitFor();
  await frame.waitForFunction(() => PDFViewerApplication.pdfViewer.pageViewsReady, null, { polling: 100 });
  return frame;
}
const strip = frame => frame.locator('#readerSearchMarks');
const marks = frame => frame.locator('#readerSearchMarks i');
const until = (frame, check, arg) => frame.waitForFunction(check, arg, { polling: 50 });
const count = (frame, n) => until(frame, n => document.querySelectorAll('#readerSearchMarks i').length === n, n);
async function search(frame, text) {
  if (!await frame.locator('#findbar').isVisible()) await frame.locator('#viewFindButton').click();
  await frame.locator('#findInput').fill(text);
}
const selected = frame => frame.evaluate(() => {
  const { pageIdx, matchIdx } = PDFViewerApplication.findController.selected;
  return [PDFViewerApplication.page, pageIdx, matchIdx];
});
// Positions as a share of the track, whose ends are the scrollbar arrows.
const shares = frame => frame.evaluate(() => {
  const box = document.getElementById('viewerContainer'), arrow = box.offsetWidth - box.clientWidth;
  return [...document.querySelectorAll('#readerSearchMarks i')].map(mark => (parseFloat(mark.style.top) - arrow) / (box.clientHeight - 2 * arrow));
});
async function placed(frame, heights, pages) {
  const total = heights.reduce((a, b) => a + b), expected = pages.map(n => (heights.slice(0, n - 1).reduce((a, b) => a + b, 0) + heights[n - 1] / 2) / total);
  let found;
  for (let i = 0; i < 60; i++) {
    found = await shares(frame);
    if (found.length === expected.length && found.every((v, k) => Math.abs(v - expected[k]) < .015)) return;
    await frame.waitForTimeout(100);
  }
  assert.fail('Segni ' + JSON.stringify(found) + ', attesi ' + JSON.stringify(expected));
}
// A redraw replaces the marks, so one can disappear while it is being measured.
async function markBox(frame, n) {
  for (let i = 0; i < 40; i++) {
    const box = await marks(frame).nth(n).boundingBox({ timeout: 1000 }).catch(() => null);
    if (box) return box;
    await frame.waitForTimeout(50);
  }
  assert.fail('Segno ' + n + ' assente');
}
async function pressMark(page, frame, n) {
  const box = await markBox(frame, n);
  await page.mouse.click(box.x + 4, box.y + box.height / 2);
}
const layout = (frame, scroll, spread = 0) => frame.evaluate(([scroll, spread]) => {
  PDFViewerApplication.pdfViewer.scrollMode = scroll; PDFViewerApplication.pdfViewer.spreadMode = spread;
}, [scroll, spread]);

suite('Indicatori di ricerca: posizione, clic e impaginazione', async page => {
  const frame = await open(page, 'formati.pdf', await makePdf(mixed));
  const heights = mixed.map(p => p.size?.[1] || 800), widths = mixed.map(p => p.size?.[0] || 600);
  const width = () => frame.evaluate(() => document.getElementById('viewerContainer').offsetWidth);
  const free = await width();
  assert.equal(await strip(frame).isVisible(), false);
  await search(frame, 'ago');
  await placed(frame, heights, [1, 4, 8, 12]);
  // Beside the scrollbar, outside the area where pages are drawn.
  const [bar, view] = [await strip(frame).boundingBox(), await frame.locator('#viewerContainer').boundingBox()];
  assert.ok(view.x + view.width <= bar.x + .5); assert.equal(view.y, bar.y);
  // Not reachable with Tab, nor announced twice: the list has the same matches.
  assert.equal(await strip(frame).getAttribute('aria-hidden'), 'true');
  assert.equal(await strip(frame).evaluate(e => [...e.querySelectorAll('*')].filter(x => x.tabIndex >= 0).length), 0);

  // The selected one is thicker, not only of another colour.
  const heightOf = async n => (await markBox(frame, n)).height;
  await until(frame, () => document.querySelector('#readerSearchMarks i')?.classList.contains('current'));
  assert.ok(await heightOf(0) > 2 * await heightOf(1));

  // Hover, then a far match with the same cursor as the list and the arrows.
  const far = await markBox(frame, 1);
  await page.mouse.move(far.x + 4, far.y + 1);
  await strip(frame).getByText('Pagina 4 · 5 risultati', { exact: true }).waitFor();
  await pressMark(page, frame, 3);
  await until(frame, () => PDFViewerApplication.page === 12 && document.querySelector('.page[data-page-number="12"] .highlight.selected'));
  assert.deepEqual(await selected(frame), [12, 11, 0]);
  await strip(frame).getByText('Pagina 12 · 1 risultato', { exact: true }).waitFor();
  await until(frame, () => document.getElementById('findResultsCount').textContent.replace(/[\u2068\u2069]/g, '').startsWith('8 '));
  assert.equal(await frame.locator('#findInput').evaluate(e => e === document.activeElement), true);
  await frame.locator('#findPreviousButton').click();
  await until(frame, () => PDFViewerApplication.findController.selected.pageIdx === 7);
  await until(frame, () => document.querySelectorAll('#readerSearchMarks i')[2]?.classList.contains('current'));
  await page.mouse.move(300, 400);
  await until(frame, () => !document.querySelector('#readerSearchMarks span').offsetWidth);

  // Zoom, rotation, layouts and size of the window.
  await frame.evaluate(() => { PDFViewerApplication.pdfViewer.currentScale = 2; });
  await placed(frame, heights, [1, 4, 8, 12]);
  await frame.evaluate(() => { PDFViewerApplication.pdfViewer.pagesRotation = 90; });
  await placed(frame, widths, [1, 4, 8, 12]);
  await frame.evaluate(() => { PDFViewerApplication.pdfViewer.pagesRotation = 0; });
  for (const [scroll, spread] of [[3, 0], [3, 1]]) { // One page, then two at a time: order of the pages.
    await layout(frame, scroll, spread);
    await placed(frame, Array(12).fill(1), [1, 4, 8, 12]);
  }
  await pressMark(page, frame, 1);
  await until(frame, () => PDFViewerApplication.page === 4 && document.querySelector('.page[data-page-number="4"] .highlight.selected'));
  await layout(frame, 0);
  await placed(frame, heights, [1, 4, 8, 12]);
  await page.evaluate(() => { document.querySelector('#frames').style.height = '320px'; document.querySelector('#frames iframe').style.height = '320px'; });
  await until(frame, () => innerHeight === 320);
  await placed(frame, heights, [1, 4, 8, 12]);

  // The wheel works over the strip too.
  const top = await frame.evaluate(() => { const c = document.getElementById('viewerContainer'); c.scrollTop = 0; return c.scrollTop; });
  const area = await strip(frame).boundingBox();
  await page.mouse.move(area.x + 5, area.y + area.height / 2); await page.mouse.wheel(0, 200);
  await until(frame, top => document.getElementById('viewerContainer').scrollTop > top + 50, top);

  // No results, no text and closing: no strip and the room goes back to the pages.
  await search(frame, 'inesistente');
  await strip(frame).waitFor({ state: 'hidden' });
  assert.equal(await width(), free);
  await search(frame, 'filo'); await count(frame, 1);
  await search(frame, ''); await strip(frame).waitFor({ state: 'hidden' });
  await search(frame, 'filo'); await count(frame, 1);
  await frame.locator('#findInput').press('Escape');
  assert.equal(await strip(frame).isVisible(), false);
  assert.equal(await width(), free);
});

suite('Indicatori di ricerca: molti risultati, schede, tema e inglese', async page => {
  // 900 pages with 8 matches each, except in the middle.
  const long = await makePdf(Array.from({ length: 900 }, (_, i) => ({ size: [300, 400], lines: i > 300 && i < 600 ? i === 450 ? ['raro'] : [] : [Array(8).fill('ape').join(' ')] })));
  const frame = await open(page, 'lungo.pdf', long);
  // Change the query while the first search is still reading pages.
  await search(frame, 'ape');
  await until(frame, () => document.querySelector('#readerSearchMarks i'));
  assert.ok(await frame.evaluate(() => PDFViewerApplication.findController._pageContents.filter(x => x !== undefined).length) < 900, 'Ricerca già finita');
  await frame.evaluate(() => {
    window.stale = 0; // Marks of the old query drawn after the query changed.
    new MutationObserver(() => { if (PDFViewerApplication.findController._dirtyMatch) stale += document.querySelectorAll('#readerSearchMarks i').length; })
      .observe(document.getElementById('readerSearchMarks'), { childList: true, subtree: true });
  });
  await frame.locator('#findInput').fill('raro');
  assert.equal(await marks(frame).count(), 0);
  await until(frame, () => document.querySelector('#readerSearchMarks i'));
  await count(frame, 1);
  assert.equal(await frame.evaluate(() => stale), 0);
  assert.ok(Math.abs((await shares(frame))[0] - .5) < .02);
  await search(frame, 'ape');
  await until(frame, () => PDFViewerApplication.findController._matchesCountTotal === 4808);
  await until(frame, () => { const tops = [...document.querySelectorAll('#readerSearchMarks i')].map(m => parseFloat(m.style.top)); return tops.length > 20 && tops.at(-1) > innerHeight * .8; });
  await frame.waitForTimeout(400); // The last marks are drawn a little after the last page is read.
  const tops = await marks(frame).evaluateAll(list => list.map(m => parseFloat(m.style.top)));
  assert.ok(tops.length <= 200, tops.length + ' segni');
  assert.ok(tops.every((y, i) => !i || y - tops[i - 1] >= 4), 'Segni sovrapposti');
  const middle = await frame.evaluate(() => innerHeight / 2);
  assert.equal(tops.filter(y => Math.abs(y - middle) < middle * .25).length, 0);
  const last = await markBox(frame, tops.length - 1);
  await page.mouse.move(last.x + 4, last.y + 1);
  await strip(frame).getByText(/^Pagine \d+–900 · \d+ risultati$/).waitFor();
  await pressMark(page, frame, tops.length - 1);
  await until(frame, () => PDFViewerApplication.page > 890 && PDFViewerApplication.findController.selected.matchIdx === 0);

  // As many upright pages as sideways ones: turning them leaves the total height
  // unchanged, but not the position of each page.
  const turned = await open(page, 'girato.pdf', await makePdf(Array.from({ length: 10 }, (_, i) => ({ size: i < 5 ? [500, 900] : [900, 500], lines: i === 4 ? ['ago'] : [] }))));
  await turned.evaluate(() => { PDFViewerApplication.pdfViewer.currentScale = 1; });
  await search(turned, 'ago');
  await placed(turned, [...Array(5).fill(900), ...Array(5).fill(500)], [5]);
  await turned.waitForTimeout(400); // Let the redraws of the search itself end.
  await turned.evaluate(() => { PDFViewerApplication.pdfViewer.pagesRotation = 90; });
  await placed(turned, [...Array(5).fill(500), ...Array(5).fill(900)], [5]);
  // Narrow window: the label stays above the list of previews.
  await search(turned, 'foglio'); await until(turned, () => document.querySelectorAll('#readerSearchMarks i').length === 10);
  await page.evaluate(() => { document.querySelector('#frames iframe:not([hidden])').style.cssText = 'flex:none;width:400px'; });
  await until(turned, () => innerWidth === 400);
  await until(turned, () => document.querySelectorAll('#readerSearchMarks i').length === 10);
  const tall = await (await until(turned, () => {
    const list = document.querySelector('.searchPreviews').getBoundingClientRect(), all = [...document.querySelectorAll('#readerSearchMarks i')];
    return 1 + all.findIndex(m => { const y = m.getBoundingClientRect().top; return y > list.top + 15 && y < list.bottom - 15; });
  })).jsonValue() - 1;
  const spot = await markBox(turned, tall);
  await page.mouse.move(spot.x + 4, spot.y + 1);
  await strip(turned).getByText(/^Pagin/).waitFor();
  assert.deepEqual(await strip(turned).locator('span').evaluate(tip => {
    const r = tip.getBoundingClientRect(), y = r.top + r.height / 2; tip.style.pointerEvents = 'auto';
    const top = document.elementFromPoint(r.left + 3, y); tip.style.pointerEvents = '';
    const under = document.querySelector('.searchPreviews').getBoundingClientRect();
    return { overlaps: r.left < under.right && y > under.top && y < under.bottom, onTop: top === tip };
  }), { overlaps: true, onTop: true });
  await page.getByRole('button', { name: 'Chiudi girato.pdf' }).click();

  // Each tab keeps its own search.
  const other = await open(page, 'corto.pdf', await makePdf(mixed));
  assert.equal(await strip(other).isVisible(), false);
  await search(other, 'ago'); await count(other, 4);
  await page.getByRole('tab', { name: 'lungo.pdf' }).click();
  await count(frame, tops.length);
  await page.getByRole('tab', { name: 'corto.pdf' }).click();
  await count(other, 4);

  // Dark theme, restored session and English.
  const colours = () => strip(other).evaluate(e => [getComputedStyle(e).backgroundColor, getComputedStyle(e.querySelector('i:not(.current)')).backgroundColor]);
  const before = await colours();
  await page.getByRole('button', { name: 'Tema scuro' }).click();
  await until(other, old => getComputedStyle(document.getElementById('readerSearchMarks')).backgroundColor !== old, before[0]);
  assert.notEqual((await colours())[1], before[1]);
  await page.evaluate(() => localStorage.setItem('readerLanguage', 'en'));
  await page.reload();
  const again = await (await page.locator('#frames iframe:not([hidden])').elementHandle()).contentFrame();
  await again.locator('.page canvas').first().waitFor();
  await search(again, 'ago'); await count(again, 4);
  const second = await markBox(again, 1);
  await page.mouse.move(second.x + 4, second.y + 1);
  await strip(again).getByText('Page 4 · 5 results', { exact: true }).waitFor();
});

suite('Indicatori di ricerca: pagine affiancate, ritaglio e punto di lettura', async page => {
  const frame = await open(page, 'righe.pdf', await makePdf(Array.from({ length: 60 }, (_, i) => ({ lines: i === 40 ? ['ago'] : i === 5 ? ['ago', 'ago'] : [] }))));
  const box = '#viewerContainer';
  // Marks at the height of the pages they stand for, as drawn on screen.
  const aligned = pages => until(frame, pages => {
    const c = document.getElementById('viewerContainer'), arrow = c.offsetWidth - c.clientWidth, start = c.getBoundingClientRect().top - c.scrollTop;
    const marks = [...document.querySelectorAll('#readerSearchMarks i')];
    return marks.length === pages.length && pages.every((n, i) => {
      const sheet = PDFViewerApplication.pdfViewer.getPageView(n - 1).div.getBoundingClientRect(), clip = document.querySelector(`.page[data-page-number="${n}"]`).closest('.readerCropBox')?.getBoundingClientRect() || sheet;
      return Math.abs(arrow + (clip.top + clip.height / 2 - start) / c.scrollHeight * (c.clientHeight - 2 * arrow) - parseFloat(marks[i].style.top)) <= 1;
    });
  }, pages);

  // Side by side in rows, at the width where the strip leaves room for one page less.
  await layout(frame, 2);
  await frame.evaluate(() => { PDFViewerApplication.pdfViewer.currentScale = .3; });
  const inRow = () => frame.evaluate(() => { const tops = [...document.querySelectorAll('.page')].map(p => p.getBoundingClientRect().top); return tops.filter(y => Math.abs(y - tops[0]) < 2).length; });
  const resize = width => page.evaluate(async width => { document.querySelector('#frames iframe').style.cssText = 'flex:none;width:' + width + 'px'; await new Promise(ok => setTimeout(ok, 30)); }, width);
  let width = 900; await resize(width);
  const row = await inRow();
  while (await inRow() === row && width > 700) await resize(--width);
  await resize(width += 4);
  assert.equal(await inRow(), row);
  const visible = n => until(frame, n => {
    const sheet = PDFViewerApplication.pdfViewer.getPageView(n - 1), view = document.getElementById('viewerContainer').getBoundingClientRect(), r = sheet.div.getBoundingClientRect();
    return r.top < view.bottom && r.bottom > view.top && sheet.div.querySelector('canvas');
  }, n);
  await search(frame, 'ago'); await count(frame, 2);
  assert.equal(await inRow(), row - 1, 'La prova richiede che la striscia sposti le pagine');
  await aligned([6, 41]); await visible(6);
  await pressMark(page, frame, 1); await until(frame, () => PDFViewerApplication.page === 41);
  await visible(41); await frame.locator('.page[data-page-number="41"] .highlight.selected').waitFor();
  const place = () => frame.evaluate(() => document.querySelector('.page[data-page-number="41"]').getBoundingClientRect().top);
  const before = await place();
  await frame.locator('#findInput').press('Escape');
  await strip(frame).waitFor({ state: 'hidden' });
  assert.equal(await inRow(), row);
  assert.ok(Math.abs(await place() - before) < 3, 'Punto di lettura perso');
  // All the pages now in view are drawn, without waiting for a scroll. Of some
  // only the empty 9px border shows.
  const drawn = () => until(frame, () => { const view = document.getElementById('viewerContainer').getBoundingClientRect();
    return [...document.querySelectorAll('.page')].filter(p => { const r = p.getBoundingClientRect(); return r.top < view.bottom - 12 && r.bottom > view.top + 12; }).every(p => p.querySelector('canvas')); });
  await drawn();
  // The same at the top of the document, where the first page does not move.
  await frame.evaluate(() => { PDFViewerApplication.page = 1; });
  await search(frame, 'foglio'); await until(frame, () => PDFViewerApplication.findController._matchesCountTotal === 60 && document.querySelector('#readerSearchMarks i'));
  // Go elsewhere and back, so that the pages about to appear are not in memory.
  for (const n of [30, 45, 60]) { await frame.evaluate(n => { PDFViewerApplication.page = n; }, n); await visible(n); await drawn(); }
  await frame.evaluate(() => { document.getElementById('viewerContainer').scrollTop = 0; });
  await visible(1);
  // PDF.js also prepares the next page: once done, it draws nothing more by itself.
  await drawn(); await frame.waitForTimeout(600);
  await frame.locator('#findInput').press('Escape');
  assert.equal(await inRow(), row); await drawn();
  // A match that is not on the first page of its row stays where it was, although
  // for PDF.js the current page is the first one.
  const start = n => Math.floor(n / (row - 1)) * (row - 1);
  const k = Array.from({ length: 40 }, (_, n) => n + 10).find(n => start(n) !== n && Math.floor(start(n) / row) !== Math.floor(n / row));
  await search(frame, 'foglio'); await until(frame, () => PDFViewerApplication.findController._matchesCountTotal === 60 && document.querySelector('#readerSearchMarks i'));
  await frame.evaluate(k => PDFViewerApplication.findController.selectMatch(k, 0), k);
  await frame.locator(`.page[data-page-number="${k + 1}"] .highlight.selected`).waitFor(); await frame.waitForTimeout(400);
  const sheet = frame.locator(`.page[data-page-number="${k + 1}"]`), there = (await sheet.boundingBox()).y;
  await frame.locator('#findInput').press('Escape');
  assert.ok(Math.abs((await sheet.boundingBox()).y - there) < 3, 'Risultato scelto fuori posto');

  // Facing pages: no horizontal scrollbar because of the strip.
  await layout(frame, 0, 1);
  for (const w of [700, 701, 702, 703, 704, 705]) {
    await resize(w);
    await frame.evaluate(() => { PDFViewerApplication.pdfViewer.currentScaleValue = 'page-width'; });
    assert.equal(await frame.locator(box).evaluate(c => c.scrollWidth - c.clientWidth), 0);
    await search(frame, 'ago'); await count(frame, 2); await aligned([6, 41]);
    assert.equal(await frame.locator(box).evaluate(c => c.scrollWidth - c.clientWidth), 0, 'Barra orizzontale a ' + w);
    await frame.locator('#findInput').press('Escape');
  }
  // Trimmed margins change the height of the pages seen so far.
  await layout(frame, 0); await search(frame, 'ago'); await count(frame, 2);
  await frame.evaluate(() => { const c = document.getElementById('readerTrimMargins'); c.checked = true; c.dispatchEvent(new Event('change')); });
  await frame.locator('.readerCropBox').first().waitFor();
  await aligned([6, 41]);
});
