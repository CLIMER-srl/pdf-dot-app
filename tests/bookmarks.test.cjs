const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { PDFDocument, PDFName, PDFString, degrees } = require('pdf-lib');
process.env.PLAYWRIGHT_BROWSERS_PATH ||= path.resolve('.browsers');
const { chromium, firefox, webkit, _electron } = require('playwright-core');
const server = require('../serve.cjs');

const SPECIAL = '<b>Più "note"</b> & l’indice 日本語 ✓';
const LONG = 'Tabella dei costi da confrontare con il preventivo di marzo ' + 'e-con-una-parola-lunghissima'.repeat(4);
let url, manual, sameName, indexed, drafted, mixed;

async function fixture(label, pages, outline) {
  const pdf = await PDFDocument.create();
  for (let i = 1; i <= pages; i++) pdf.addPage([600, 900]).drawText(label + ' ' + i, { x: 60, y: 820, size: 24 });
  if (outline) {
    const ctx = pdf.context, root = ctx.nextRef(), chapter = ctx.nextRef();
    ctx.assign(root, ctx.obj({ Type: 'Outlines', First: chapter, Last: chapter, Count: 1 }));
    ctx.assign(chapter, ctx.obj({ Title: PDFString.of('Capitolo'), Parent: root, Dest: [pdf.getPage(1).ref, PDFName.of('Fit')] }));
    pdf.catalog.set(PDFName.of('Outlines'), root);
  }
  return Buffer.from(await pdf.save());
}
async function mixedPages() {
  const pdf = await PDFDocument.create();
  for (const size of [[900, 500], [600, 900], [600, 900], [500, 700], [600, 900]]) {
    pdf.addPage(size).drawRectangle({ x: 100, y: 100, width: size[0] - 200, height: size[1] - 200 });
  }
  pdf.getPage(2).setRotation(degrees(180));
  return Buffer.from(await pdf.save());
}
before(async () => {
  [manual, sameName, indexed, drafted, mixed] = await Promise.all([
    fixture('Alfa', 5), fixture('Beta', 5), fixture('Indice', 4, true), fixture('Bozza', 5), mixedPages()]);
  await new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', ok); });
  url = 'http://127.0.0.1:' + server.address().port;
});
after(() => server.close());

async function viewer(page) {
  const frame = await (await page.locator('iframe:visible').elementHandle()).contentFrame();
  // On Firefox waitForFunction can miss a frame that is still loading and
  // never wake up, even once the document is ready: ask again each time.
  const ready = () => !!(window.PDFViewerApplication?.isInitialViewSet && PDFViewerApplication.pdfViewer._location &&
    document.querySelector('.readerBookmarkAdd:enabled'));
  for (const end = Date.now() + 30000; !await frame.evaluate(ready).catch(() => false);) {
    assert.ok(Date.now() < end, 'Il documento non si apre');
    await page.waitForTimeout(50);
  }
  return frame;
}
async function open(page, buffer, count, name = 'manuale.pdf') {
  await page.locator('#files').setInputFiles({ name, mimeType: 'application/pdf', buffer });
  await page.waitForFunction(n => document.querySelectorAll('[role=tab]').length === n, count);
  return viewer(page);
}
async function showPanel(frame) {
  if (!await frame.locator('#viewsManager').isVisible()) await frame.locator('#viewsManagerToggleButton').click();
  if (!await frame.locator('#bookmarksView').isVisible()) await frame.locator('#readerBookmarks').click();
  await frame.locator('#bookmarksView').waitFor();
}
// Scrolls so that the view starts `y` pixels below the top of page `n`.
async function moveTo(frame, n, y) {
  // When the sidebar finishes opening, PDF.js fits the page again and would
  // bring back the position from before this scroll.
  await frame.waitForFunction(() => !document.querySelector('.viewsManagerMoving'));
  await frame.evaluate(({ n, y }) => {
    const box = document.getElementById('viewerContainer');
    const page = document.querySelector('.page[data-page-number="' + n + '"]');
    box.scrollTop += page.getBoundingClientRect().top - box.getBoundingClientRect().top + y;
  }, { n, y });
  await frame.waitForFunction(n => PDFViewerApplication.page === n && PDFViewerApplication.pdfViewer._location.pageNumber === n, n);
  return frame.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(PDFViewerApplication.pdfViewer._location.top)))));
}
const atPoint = (frame, page, top) => frame.waitForFunction(({ page, top }) => {
  const here = PDFViewerApplication.pdfViewer._location;
  return here.pageNumber === page && Math.abs(here.top - top) <= 2;
}, { page, top });
// A name field left with the mouse closes just after the button is released.
const names = async frame => {
  await frame.locator('#bookmarksView input').waitFor({ state: 'detached' });
  return frame.locator('.readerBookmarkName').allTextContents();
};
const zoom = (frame, value) => frame.evaluate(value => { PDFViewerApplication.pdfViewer.currentScaleValue = value; }, value);
const field = frame => frame.locator('#bookmarksView input');
const focusedClass = frame => frame.evaluate(() => document.activeElement.className);
const stored = page => page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('pdf-reader-bookmarks-')).length);

async function verify(page, restart) {
  page.setDefaultTimeout(30000);
  const dialogs = [];
  const watch = page => page.on('dialog', dialog => { dialogs.push(dialog.message()); dialog.accept().catch(() => {}); });
  watch(page);
  await page.waitForFunction(() => typeof document.querySelector('#files')?.onchange === 'function');
  let frame = await open(page, manual, 1);
  await showPanel(frame);

  // Empty state, in a PDF without an outline.
  assert.equal(await frame.locator('#readerOutline').isDisabled(), true);
  assert.equal(await frame.locator('#readerBookmarks').getAttribute('aria-pressed'), 'true');
  assert.equal(await frame.locator('#readerThumbnails').getAttribute('aria-pressed'), 'false');
  assert.match(await frame.locator('.readerBookmarkEmpty').textContent(), /Nessun segnalibro/);
  assert.equal(await frame.locator('#thumbnailsView').isVisible(), false);

  // Two places on the same page, from the keyboard. Esc keeps the proposed name.
  await zoom(frame, '1');
  const low = await moveTo(frame, 3, 420);
  const add = frame.getByRole('button', { name: 'Aggiungi segnalibro' });
  await add.press('Enter');
  assert.equal(await field(frame).inputValue(), 'Pagina 3');
  await page.keyboard.type(SPECIAL);
  await page.keyboard.press('Enter');
  assert.deepEqual(await names(frame), [SPECIAL]);
  assert.equal(await focusedClass(frame), 'readerBookmarkOpen');
  const high = await moveTo(frame, 3, 60);
  await add.click();
  await page.keyboard.type('scartato');
  await page.keyboard.press('Escape');
  assert.deepEqual(await names(frame), ['Pagina 3', SPECIAL]);
  assert.equal(await frame.locator('#bookmarksView b').count(), 0);

  // The same place twice is one bookmark; leaving the field saves the name.
  await add.click();
  assert.equal(await frame.locator('#bookmarksView li').count(), 2);
  await field(frame).fill('Inizio');
  await frame.locator('#readerBookmarks').click();
  assert.deepEqual(await names(frame), ['Inizio', SPECIAL]);

  // The point stays the same at another zoom, which does not change.
  await zoom(frame, '2');
  await moveTo(frame, 1, 10);
  await frame.locator('.readerBookmarkOpen').nth(1).click();
  await atPoint(frame, 3, low);
  await frame.locator('.readerBookmarkOpen').nth(0).press('Enter');
  await atPoint(frame, 3, high);
  assert.equal(await frame.evaluate(() => PDFViewerApplication.pdfViewer.currentScale), 2);
  assert.equal(await frame.locator('.readerBookmarkOpen small').first().textContent(), 'pag. 3');
  // The reading history can go back from a bookmark.
  await frame.getByRole('button', { name: 'Indietro nella cronologia' }).click();
  await atPoint(frame, 3, low);

  // The toolbar's page is the one bookmarked, even with a strip of the
  // previous page still in view.
  await zoom(frame, '0.8');
  await frame.evaluate(() => {
    const box = document.getElementById('viewerContainer');
    box.scrollTop += document.querySelector('.page[data-page-number="4"]').getBoundingClientRect().top - box.getBoundingClientRect().top - 60;
  });
  await frame.waitForFunction(() => PDFViewerApplication.page === 4 && PDFViewerApplication.pdfViewer._location.pageNumber === 3);
  await add.click();
  assert.equal(await field(frame).inputValue(), 'Pagina 4');
  await field(frame).fill(LONG);
  await field(frame).press('Enter');
  await moveTo(frame, 1, 10);
  await zoom(frame, '3');
  await frame.locator('.readerBookmarkOpen').nth(2).click();
  await atPoint(frame, 4, 900);
  assert.equal(await frame.evaluate(() => PDFViewerApplication.page), 4);
  const width = await frame.evaluate(() => { const box = document.getElementById('viewsManagerContent'); return [box.scrollWidth, box.clientWidth]; });
  assert.ok(width[0] <= width[1], 'Il nome lungo allarga il pannello: ' + width);

  // Rename from the keyboard: Esc cancels, an empty name goes back to the page.
  const rename = frame.getByRole('button', { name: 'Rinomina Inizio' });
  await rename.press('Enter');
  await page.keyboard.type('altro');
  await page.keyboard.press('Escape');
  assert.deepEqual(await names(frame), ['Inizio', SPECIAL, LONG]);
  await rename.press('Space');
  await page.keyboard.press('Delete');
  await page.keyboard.press('Enter');
  assert.deepEqual(await names(frame), ['Pagina 3', SPECIAL, LONG]);

  // Nothing of this touches the PDF, and the other views keep working.
  assert.equal(await frame.evaluate(() => PDFViewerApplication.pdfDocument.annotationStorage.size), 0);
  await frame.locator('#readerThumbnails').click();
  assert.equal(await frame.locator('#bookmarksView').isVisible(), false);
  assert.equal(await frame.locator('#readerBookmarks').getAttribute('aria-pressed'), 'false');
  await frame.locator('.thumbnailImageContainer[page-number="5"]').click();
  await frame.waitForFunction(() => PDFViewerApplication.page === 5);
  await frame.waitForFunction(() => [...document.querySelectorAll('#thumbnailsView img')].some(img => img.naturalWidth > 0));
  await frame.locator('#readerBookmarks').click();
  await frame.locator('#viewsManagerToggleButton').click();
  await frame.locator('#viewsManager').waitFor({ state: 'hidden' });
  await frame.locator('#viewsManagerToggleButton').click();
  assert.equal(await frame.locator('#bookmarksView').isVisible(), true);

  // A different file with the same name has its own list.
  const other = await open(page, sameName, 2);
  await showPanel(other);
  assert.deepEqual(await names(other), []);
  await other.getByRole('button', { name: 'Aggiungi segnalibro' }).click();
  await field(other).fill('Solo Beta');
  await field(other).press('Enter');

  // The same content under another name has the same list, in both tabs.
  const twin = await open(page, manual, 3, 'rinominato.pdf');
  await showPanel(twin);
  assert.deepEqual(await names(twin), ['Pagina 3', SPECIAL, LONG]);
  assert.equal(await stored(page), 2);
  const tab = n => page.getByRole('tab').nth(n).click();
  await tab(0);
  await frame.getByRole('button', { name: 'Rinomina Pagina 3' }).click();
  await field(frame).fill('Nome in corso');
  await tab(2);
  await moveTo(twin, 5, 10);
  await twin.getByRole('button', { name: 'Aggiungi segnalibro' }).click();
  await field(twin).fill('Dal gemello');
  await field(twin).press('Enter');
  await twin.getByRole('button', { name: 'Elimina ' + SPECIAL }).click();
  assert.equal(await focusedClass(twin), 'readerBookmarkOpen');
  await tab(0);
  if (await field(frame).count()) await field(frame).press('Enter');
  await frame.waitForFunction(() => document.querySelectorAll('#bookmarksView li').length === 3);
  const merged = ['Nome in corso', LONG, 'Dal gemello'];
  assert.deepEqual(await names(frame), merged);
  await twin.waitForFunction(() => document.querySelector('.readerBookmarkName').textContent === 'Nome in corso');
  assert.deepEqual(await names(twin), merged);

  // Closing the tabs asks nothing: the PDFs have not been changed.
  await page.getByRole('button', { name: 'Chiudi rinominato.pdf' }).click();
  await page.waitForFunction(() => document.querySelectorAll('[role=tab]').length === 2);
  await tab(0);
  const reading = await moveTo(frame, 2, 200);

  page = await restart(page);
  watch(page);
  page.setDefaultTimeout(30000);
  frame = await viewer(page);
  assert.equal(await page.locator('iframe').count(), 1);
  await frame.locator('#bookmarksView').waitFor();
  assert.deepEqual(await names(frame), merged);
  await atPoint(frame, 2, reading);
  await frame.locator('.readerBookmarkOpen').nth(0).click();
  await atPoint(frame, 3, high);

  // Deleting them all brings the empty state back.
  for (const name of merged) await frame.getByRole('button', { name: 'Elimina ' + name, exact: true }).press('Enter');
  assert.equal(await frame.locator('.readerBookmarkEmpty').isVisible(), true);
  assert.equal(await focusedClass(frame), 'readerBookmarkAdd');
  await page.getByRole('button', { name: 'Chiudi manuale.pdf' }).nth(0).click();
  await page.waitForFunction(() => document.querySelectorAll('[role=tab]').length === 1);
  const beta = await viewer(page);
  await showPanel(beta);
  assert.deepEqual(await names(beta), ['Solo Beta']);
  assert.deepEqual(dialogs, []);
}

async function verifyStorage(page) {
  page.setDefaultTimeout(30000);
  await page.waitForFunction(() => typeof document.querySelector('#files')?.onchange === 'function');
  // Outline, attachments and thumbnails still answer to their own buttons.
  let frame = await open(page, indexed, 1, 'indice.pdf');
  await showPanel(frame);
  await frame.locator('#readerOutline:enabled').click();
  assert.equal(await frame.locator('#bookmarksView').isVisible(), false);
  await frame.locator('#outlinesView').getByRole('link', { name: 'Capitolo' }).click();
  await frame.waitForFunction(() => PDFViewerApplication.page === 2);
  await frame.locator('#readerBookmarks').click();
  assert.equal(await frame.locator('#outlinesView').isVisible(), false);
  await frame.getByRole('button', { name: 'Aggiungi segnalibro' }).click();
  await field(frame).press('Enter');
  const key = await page.evaluate(() => Object.keys(localStorage).find(key => key.startsWith('pdf-reader-bookmarks-')));

  // Damaged lists never stop reading; valid entries survive.
  const good = { id: 'a', name: 'Buono', page: 2, left: 0, top: 500 };
  for (const [value, expected] of [
    ['{non è json', []], ['{"a":1}', []], ['null', []],
    [JSON.stringify([null, 7, { id: 'x' }, { ...good, page: 99 }, { ...good, name: 5 }, { ...good, top: null }, good]), ['Buono']],
  ]) {
    await page.evaluate(([key, value]) => localStorage.setItem(key, value), [key, value]);
    await page.reload();
    frame = await viewer(page);
    await frame.locator('#bookmarksView').waitFor();
    assert.deepEqual(await names(frame), expected);
    if (!expected.length) await frame.locator('.readerBookmarkStatus', { hasText: 'non sono leggibili' }).waitFor();
    await frame.locator('.page[data-loaded="true"] canvas').first().waitFor();
  }

  // A full archive: nothing is lost, the reader says so, and reading goes on.
  await page.evaluate(([key, value]) => localStorage.setItem(key, value), [key, JSON.stringify([good])]);
  await page.evaluate(() => {
    let size = 1 << 20, n = 0;
    while (size) {
      try { localStorage.setItem('riempi-' + n, 'x'.repeat(size)); n++; } catch { size >>= 1; }
    }
  });
  await moveTo(frame, 3, 100);
  await frame.getByRole('button', { name: 'Aggiungi segnalibro' }).click();
  const status = frame.locator('.readerBookmarkStatus', { hasText: 'Segnalibro non salvato' });
  await status.waitFor();
  assert.deepEqual(await names(frame), ['Buono']);
  await frame.getByRole('button', { name: 'Rinomina Buono' }).click();
  await field(frame).fill('Un nome molto più lungo di prima '.repeat(6));
  await field(frame).press('Enter');
  await status.waitFor();
  assert.match(await field(frame).inputValue(), /^Un nome molto/);
  await field(frame).press('Escape');
  assert.deepEqual(await names(frame), ['Buono']);
  await frame.locator('.readerBookmarkOpen').click();
  await atPoint(frame, 2, 500);
  // The warning stays when the click that closes the field could
  // succeed by itself, as adding a place that is already marked does.
  await frame.getByRole('button', { name: 'Rinomina Buono' }).click();
  await field(frame).fill('Un nome molto più lungo di prima '.repeat(6));
  await frame.locator('.readerBookmarkAdd').click();
  await status.waitFor();
  assert.deepEqual(await names(frame), ['Buono']);
  await page.evaluate(() => { for (const key of Object.keys(localStorage)) if (key.startsWith('riempi-')) localStorage.removeItem(key); });
  await moveTo(frame, 4, 50);
  await frame.getByRole('button', { name: 'Aggiungi segnalibro' }).click();
  await field(frame).press('Enter');

  // A recovered draft shows other bytes but belongs to the same original.
  const before = await names(frame);
  assert.equal(before.length, 2);
  await page.evaluate(async bytes => {
    const db = await new Promise((ok, fail) => { const r = indexedDB.open('pdf-reader-session'); r.onsuccess = () => ok(r.result); r.onerror = () => fail(r.error); });
    await new Promise((ok, fail) => {
      const tx = db.transaction('documents', 'readwrite'), request = tx.objectStore('documents').openCursor();
      request.onsuccess = () => request.result.update({ ...request.result.value, draft: new Uint8Array(bytes).buffer, revision: 1 });
      tx.oncomplete = ok; tx.onabort = () => fail(tx.error);
    });
    db.close();
  }, [...drafted]);
  await page.reload();
  await page.locator('#message', { hasText: 'Bozza recuperata' }).waitFor();
  frame = await viewer(page);
  assert.equal(await frame.evaluate(() => PDFViewerApplication.pagesCount), 5);
  assert.deepEqual(await names(frame), before);

  // English labels.
  await page.evaluate(() => localStorage.setItem('readerLanguage', 'en'));
  await page.reload();
  frame = await viewer(page);
  await frame.getByRole('button', { name: 'Bookmarks', exact: true }).waitFor();
  await frame.getByRole('heading', { name: 'Bookmarks' }).waitFor();
  await frame.getByRole('button', { name: 'Delete Buono' }).click();
  await frame.locator('.readerBookmarkStatus', { hasText: /^Bookmark deleted\.$/ }).waitFor();
  await moveTo(frame, 4, 30);
  await frame.getByRole('button', { name: 'Add bookmark' }).click();
  assert.equal(await field(frame).inputValue(), 'Page 4');
}

async function verifyEditing(page) {
  page.setDefaultTimeout(30000);
  await page.waitForFunction(() => typeof document.querySelector('#files')?.onchange === 'function');
  let frame = await open(page, manual, 1);
  await showPanel(frame);
  await zoom(frame, '1');
  const add = frame.getByRole('button', { name: 'Aggiungi segnalibro' });
  const mark = async (n, y, name) => {
    const top = await moveTo(frame, n, y);
    await add.click();
    await field(frame).fill(name);
    return top;
  };
  // Screen readers need the status area in place before its first message.
  assert.notEqual(await frame.locator('.readerBookmarkStatus').evaluate(node => getComputedStyle(node).display), 'none');

  // With a name still open, a click on another bookmark works the first time
  // and Tab reaches the next button.
  const second = await mark(2, 100, 'Due');
  await field(frame).press('Enter');
  await mark(4, 100, 'Quattro');
  await frame.locator('.readerBookmarkOpen').first().click();
  await atPoint(frame, 2, second);
  assert.deepEqual(await names(frame), ['Due', 'Quattro']);
  await frame.getByRole('button', { name: 'Rinomina Due' }).click();
  await field(frame).fill('Secondo');
  await field(frame).press('Tab');
  assert.deepEqual(await names(frame), ['Secondo', 'Quattro']);
  assert.equal(await frame.evaluate(() => document.activeElement.closest('li')?.textContent), 'Quattropag. 4✎×');
  // Also when the new name takes more lines and pushes the next row down.
  await frame.getByRole('button', { name: 'Rinomina Secondo' }).click();
  await field(frame).fill(LONG);
  await frame.getByRole('button', { name: 'Elimina Quattro' }).click();
  assert.deepEqual(await names(frame), [LONG]);
  await frame.locator('.readerBookmarkRename').click();
  await field(frame).fill('Secondo');
  await field(frame).press('Enter');

  // A double click deletes one bookmark, not the one that takes its place.
  for (const [n, name] of [[3, 'Tre'], [4, 'Quattro'], [5, 'Cinque']]) {
    await mark(n, 100, name);
    await field(frame).press('Enter');
  }
  await frame.getByRole('button', { name: 'Elimina Tre' }).dblclick();
  assert.deepEqual(await names(frame), ['Secondo', 'Quattro', 'Cinque']);
  // Dragging the selected name does not leave the field open for good.
  await frame.getByRole('button', { name: 'Rinomina Quattro' }).click();
  await field(frame).evaluate(input => {
    input.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    input.dispatchEvent(new DragEvent('dragend', { bubbles: true }));
  });
  await field(frame).press('Tab');
  // A name being typed stays where it is if its bookmark is deleted elsewhere.
  await frame.getByRole('button', { name: 'Rinomina Secondo' }).click();
  await page.evaluate(() => {
    const key = Object.keys(localStorage).find(key => key.startsWith('pdf-reader-bookmarks-'));
    localStorage.setItem(key, JSON.stringify(JSON.parse(localStorage.getItem(key)).filter(mark => mark.name !== 'Quattro')));
  });
  await frame.waitForFunction(() => document.querySelectorAll('#bookmarksView li').length === 2);
  await page.evaluate(() => {
    const key = Object.keys(localStorage).find(key => key.startsWith('pdf-reader-bookmarks-'));
    localStorage.setItem(key, JSON.stringify(JSON.parse(localStorage.getItem(key)).filter(mark => mark.name !== 'Secondo')));
    localStorage.setItem('altro', '1');
  });
  await page.waitForTimeout(100);
  assert.ok(await frame.locator('#bookmarksView li').first().locator('input').count());
  await field(frame).press('Enter');
  assert.deepEqual(await names(frame), ['Cinque']);
  await page.waitForTimeout(400);
  await frame.getByRole('button', { name: 'Elimina Cinque' }).click();
  await mark(2, 100, 'Secondo');
  await field(frame).press('Enter');

  // After turning the pages, the same area comes back into view.
  const rotate = delta => frame.evaluate(delta => { PDFViewerApplication.pdfViewer.pagesRotation += delta; }, delta);
  const visible = () => frame.waitForFunction(() => {
    const box = document.getElementById('viewerContainer').getBoundingClientRect();
    const view = PDFViewerApplication.pdfViewer.getPageView(1);
    const page = view.div.getBoundingClientRect();
    // The marked corner, moved 60 points into the area that was in view.
    const [x, y] = view.viewport.convertToViewportPoint(60, 760);
    return PDFViewerApplication.page === 2 && page.left + x >= box.left && page.left + x <= box.right && page.top + y >= box.top && page.top + y <= box.bottom;
  });
  for (let turn = 1; turn <= 4; turn++) {
    await rotate(90);
    await frame.evaluate(() => { PDFViewerApplication.page = 5; });
    await frame.waitForFunction(() => PDFViewerApplication.pdfViewer._location.pageNumber > 3);
    await frame.locator('.readerBookmarkOpen').first().click();
    await visible();
  }
  await atPoint(frame, 2, second);

  // Drawing tools leave the name field alone: keys, copy, cut and paste.
  const rename = frame.getByRole('button', { name: 'Rinomina Secondo' });
  const mode = id => frame.waitForFunction(id => PDFViewerApplication.pdfViewer.annotationEditorMode === id, id);
  await frame.locator('#editorHighlightButton').click();
  await mode(9);
  await rename.click();
  const prevented = target => frame.evaluate(target => ['copy', 'cut', 'paste'].filter(type => {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'clipboardData', { value: new DataTransfer() });
    document.querySelector(target).dispatchEvent(event);
    return event.defaultPrevented;
  }), target);
  assert.deepEqual(await prevented('#bookmarksView input'), []);
  assert.ok((await prevented('#viewerContainer')).includes('paste'), 'Con lo strumento attivo PDF.js gestisce gli appunti del documento');
  await field(frame).press('Escape');
  await frame.locator('#editorHighlightButton').click();
  await mode(0);
  for (const start of [
    () => frame.locator('#editorAreaHighlightButton').click(),
    async () => { await frame.locator('#editorShapesButton').click(); await frame.locator('#editorShape-polygon').click(); },
  ]) {
    await start();
    const pressed = () => frame.evaluate(() => document.querySelectorAll('#editorAreaHighlightButton[aria-pressed="true"],#editorAreaHighlightButton.toggled,#editorShapesButton.toggled,#editorShapesButton[aria-pressed="true"]').length);
    assert.equal(await pressed(), 1);
    await rename.click();
    await field(frame).fill('scartato');
    await field(frame).press('Backspace');
    assert.equal(await field(frame).inputValue(), 'scartat');
    await field(frame).press('Escape');
    assert.deepEqual(await names(frame), ['Secondo']);
    assert.equal(await pressed(), 1);
    await frame.locator('#viewerContainer').press('Escape');
    assert.equal(await pressed(), 0);
  }

  // Delete on a bookmark removes it, and the document never sees the key.
  await mark(5, 100, 'Da togliere');
  await field(frame).press('Enter');
  await frame.evaluate(() => { window.seen = []; window.addEventListener('keydown', event => window.seen.push(event.key)); });
  await page.keyboard.press('Backspace');
  assert.equal(await frame.locator('#bookmarksView li').count(), 2);
  await page.keyboard.press('Delete');
  assert.deepEqual(await names(frame), ['Secondo']);
  assert.deepEqual(await frame.evaluate(() => window.seen), []);

  // A name being typed survives a reload and the closing of the tab.
  await mark(3, 100, 'Terzo');
  await page.reload();
  frame = await viewer(page);
  assert.deepEqual(await names(frame), ['Secondo', 'Terzo']);
  await frame.getByRole('button', { name: 'Rinomina Terzo' }).click();
  await field(frame).fill('Terzo cambiato');
  await page.getByRole('button', { name: 'Chiudi manuale.pdf' }).click();
  await page.waitForFunction(() => !document.querySelector('[role=tab]'));
  frame = await open(page, manual, 1);
  await showPanel(frame);
  assert.deepEqual(await names(frame), ['Secondo', 'Terzo cambiato']);
}

// Pages of different sizes, one of them stored upside down.
async function verifyPages(page) {
  page.setDefaultTimeout(30000);
  await page.waitForFunction(() => typeof document.querySelector('#files')?.onchange === 'function');
  let frame = await open(page, mixed, 1, 'misto.pdf');
  await showPanel(frame);
  await zoom(frame, '1');
  const add = async name => {
    await frame.locator('.readerBookmarkAdd').click();
    await field(frame).fill(name);
    await field(frame).press('Enter');
  };
  await moveTo(frame, 3, 500);
  await add('Sotto');
  await moveTo(frame, 3, 80);
  await add('Sopra');
  const order = ['Sopra', 'Sotto'];
  assert.deepEqual(await names(frame), order);
  await page.reload();
  frame = await viewer(page);
  await frame.waitForFunction(() => document.querySelector('.readerBookmarkName')?.textContent === 'Sopra');
  assert.deepEqual(await names(frame), order);

  // Once every page is loaded, PDF.js returns to the saved position: let it.
  await frame.evaluate(async () => {
    await PDFViewerApplication.pdfViewer.pagesPromise;
    await new Promise(resolve => setTimeout(resolve, 200));
  });
  // Trimmed margins: the page still opens at its visible top.
  const trim = on => frame.evaluate(on => {
    const box = document.getElementById('readerTrimMargins');
    box.checked = on;
    box.dispatchEvent(new Event('change'));
  }, on);
  await moveTo(frame, 4, 20); // Inside the margin that will be hidden.
  await add('Ritagliata');
  await trim(true);
  await frame.locator('.readerCropBox > .page[data-page-number="4"]').waitFor();
  for (let i = 0; i < 2; i++) {
    await frame.evaluate(() => { PDFViewerApplication.page = 1; });
    await frame.locator('.readerBookmarkOpen', { hasText: 'Ritagliata' }).click();
    await frame.waitForFunction(() => {
      const edge = document.querySelector('.readerCropBox:has(> .page[data-page-number="4"])').getBoundingClientRect().top - document.getElementById('viewerContainer').getBoundingClientRect().top;
      return PDFViewerApplication.page === 4 && Math.abs(edge) <= 12;
    });
  }
  await trim(false);

  // Facing pages of different heights: the taller one is shown from its top.
  await frame.evaluate(() => { PDFViewerApplication.pdfViewer.spreadMode = 1; });
  await zoom(frame, 'page-fit');
  const top = () => frame.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(document.getElementById('viewerContainer').scrollTop)))));
  const turnTo = n => frame.evaluate(n => { PDFViewerApplication.page = n; }, n);
  await turnTo(5);
  await frame.waitForFunction(() => PDFViewerApplication.page > 2);
  await turnTo(1);
  const start = await top();
  await add('Affiancate');
  await turnTo(5);
  await frame.waitForFunction(() => PDFViewerApplication.page > 2);
  await frame.locator('.readerBookmarkOpen', { hasText: 'Affiancate' }).click();
  await frame.waitForFunction(() => PDFViewerApplication.page === 1);
  assert.ok(Math.abs(await top() - start) <= 2);
}

for (const engine of (process.env.PDF_TEST_ENGINES || 'msedge').split(',')) {
  const start = async t => {
    const type = { firefox, webkit }[engine] || chromium;
    const browser = await type.launch(type === chromium ? { channel: engine } : {});
    t.after(() => browser.close());
    const page = await browser.newPage();
    await page.goto(url);
    return page;
  };
  test('Segnalibri personali offline · ' + engine, { timeout: 180000 }, async t => {
    await verify(await start(t), async page => {
      await page.evaluate(() => navigator.serviceWorker.ready);
      await page.waitForFunction(() => !!navigator.serviceWorker.controller);
      await page.context().setOffline(true);
      await page.reload();
      return page;
    });
  });
  test('Segnalibri: indice, archivio danneggiato o pieno, bozza, inglese · ' + engine, { timeout: 180000 }, async t => verifyStorage(await start(t)));
  test('Segnalibri: modifica del nome, rotazione e strumenti attivi · ' + engine, { timeout: 180000 }, async t => verifyEditing(await start(t)));
  test('Segnalibri: pagine di misure e versi diversi · ' + engine, { timeout: 180000 }, async t => verifyPages(await start(t)));
}

if (process.env.PDF_TEST_DESKTOP) {
  const start = async t => {
    const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'pdf-bookmarks-'));
    const options = { executablePath: path.resolve('release/PDF Reader-win-' + process.arch + '/PDF Reader.exe'), args: ['--user-data-dir=' + profile] };
    let app = await _electron.launch(options);
    t.after(async () => { await app.close(); await fs.rm(profile, { recursive: true, force: true, maxRetries: 3 }); });
    return [await app.firstWindow(), async () => {
      await app.close();
      app = await _electron.launch(options);
      return app.firstWindow();
    }];
  };
  test('Segnalibri personali dopo il riavvio · Windows', { timeout: 180000 }, async t => verify(...await start(t)));
  test('Segnalibri: indice, archivio danneggiato o pieno, bozza, inglese · Windows', { timeout: 180000 }, async t => verifyStorage((await start(t))[0]));
  test('Segnalibri: modifica del nome, rotazione e strumenti attivi · Windows', { timeout: 180000 }, async t => verifyEditing((await start(t))[0]));
  test('Segnalibri: pagine di misure e versi diversi · Windows', { timeout: 180000 }, async t => verifyPages((await start(t))[0]));
}
