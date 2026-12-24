import { t } from './language.js';

// Personal bookmarks: named points kept on this device, never inside the PDF.
// They are filed under the digest of the original document, like the reading
// position, so a renamed copy keeps them and a different file starts empty.
export function attachBookmarks(view, app, digest) {
  const doc = view.document;
  const make = (tag, className, text) => {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    if (tag === 'button') node.type = 'button';
    return node;
  };
  const panel = make('div');
  panel.id = 'bookmarksView';
  panel.hidden = true;
  panel.setAttribute('role', 'group');
  panel.setAttribute('aria-label', t('Segnalibri', 'Bookmarks'));
  const add = make('button', 'readerBookmarkAdd', t('Aggiungi segnalibro', 'Add bookmark'));
  add.disabled = true;
  const status = make('p', 'readerBookmarkStatus');
  status.setAttribute('role', 'status');
  const empty = make('p', 'readerBookmarkEmpty', t(
    'Nessun segnalibro. Vai al punto che ti interessa e scegli «Aggiungi segnalibro».',
    'No bookmarks yet. Go to the place you want to mark and choose “Add bookmark”.'));
  empty.hidden = true;
  const list = make('ul');
  panel.append(add, status, empty, list);
  const css = make('link');
  css.rel = 'stylesheet';
  css.href = new URL('./bookmarks.css', import.meta.url).href;
  doc.head.append(css);

  const SAVE_FAILED = t('Segnalibro non salvato: lo spazio del lettore è pieno o non disponibile.', 'Bookmark not saved: the reader’s storage is full or unavailable.');
  const pageName = page => t('Pagina ', 'Page ') + page;
  const valid = mark => mark && typeof mark.id === 'string' && typeof mark.name === 'string' &&
    Number.isInteger(mark.page) && mark.page >= 1 && mark.page <= app.pagesCount &&
    Number.isFinite(mark.left) && Number.isFinite(mark.top);
  let key = null;
  let editing = null;
  let stopped = false;
  let pressed = false;
  let removed = -Infinity;
  let unreadable = null;
  let timer;
  // The text goes in after the region is empty again, so that a repeated
  // message is announced too.
  function say(text) {
    clearTimeout(timer);
    status.textContent = '';
    if (text) timer = setTimeout(() => { status.textContent = text; }, 50);
  }

  // Reading order: from the top of each page as printed, also when its content
  // is stored sideways.
  function height({ page, left, top }) {
    const { viewport, rotation } = app.pdfViewer.getPageView(page - 1);
    return viewport.clone({ scale: 1, rotation: viewport.rotation - rotation }).convertToViewportPoint(left, top)[1];
  }
  // Always start from what is stored: the same PDF can be open in another tab.
  function read() {
    const saved = view.localStorage.getItem(key);
    if (saved === null) return [];
    try {
      const marks = JSON.parse(saved);
      const ids = new Set();
      return marks.filter(mark => valid(mark) && !ids.has(mark.id) && ids.add(mark.id))
        .sort((a, b) => a.page - b.page || height(a) - height(b));
    } catch {
      if (unreadable !== saved) say(t('I segnalibri salvati per questo PDF non sono leggibili.', 'The bookmarks saved for this PDF cannot be read.'));
      unreadable = saved;
      return [];
    }
  }
  function change(edit) {
    say('');
    try { view.localStorage.setItem(key, JSON.stringify(edit(read()))); }
    catch { say(SAVE_FAILED); return false; }
    return true;
  }

  // Margin trimming hides the edges of a page: how much, in pixels.
  function hidden(pageView) {
    const box = pageView.readerCrop?.box.getBoundingClientRect();
    if (!box) return [0, 0];
    const rect = pageView.div.getBoundingClientRect();
    return [box.left - rect.left - pageView.div.clientLeft, box.top - rect.top - pageView.div.clientTop];
  }
  // The current page is the one shown in the toolbar. When the page before it
  // is still partly in view, the point is the start of the current page.
  function currentPoint() {
    const { container } = app.pdfViewer;
    const page = app.page;
    const pageView = app.pdfViewer.getPageView(page - 1);
    const box = container.getBoundingClientRect();
    const rect = pageView.div.getBoundingClientRect();
    const edge = hidden(pageView);
    const x = box.left + container.clientLeft - rect.left - pageView.div.clientLeft;
    const y = box.top + container.clientTop - rect.top - pageView.div.clientTop;
    const [left, top] = pageView.getPagePoint(x > edge[0] ? x : 0, y > edge[1] ? y : 0);
    const round = value => Math.round(value * 100) / 100;
    return { page, left: round(left), top: round(top), rotation: pageView.rotation };
  }
  // Until every page is known, PDF.js may go back to the saved position of a
  // PDF with pages of different sizes: repeat the last choice after that.
  let loaded = false;
  let chosen = null;
  function go(mark) {
    if (!loaded) chosen = mark;
    const { page, left, top, rotation } = mark;
    const pageView = app.pdfViewer.getPageView(page - 1);
    const { container } = app.pdfViewer;
    // The point was the top left corner of the view. If the pages have been
    // turned since, it is another corner of the same area.
    const turn = (pageView.rotation - (rotation ?? pageView.rotation) + 360) % 360;
    let [x, y] = pageView.viewport.convertToViewportPoint(left, top);
    if (turn === 90 || turn === 180) x -= container.clientWidth;
    if (turn === 180 || turn === 270) y -= container.clientHeight;
    const edge = hidden(pageView);
    // At the start of a page, PDF.js also lines up trimmed and facing pages.
    const start = x <= edge[0] + 1 && y <= edge[1] + 1;
    app.pdfViewer.scrollPageIntoView({
      pageNumber: page, ignoreDestinationZoom: true,
      destArray: start ? null : [null, { name: 'XYZ' }, ...pageView.getPagePoint(Math.max(edge[0], x), Math.max(edge[1], y)), null],
    });
  }

  // False when the name could not be kept: the message must stay in view.
  const keepName = () => editing?.finish(true, false) ?? true;
  // Closing the name field can move the rows below it. While the mouse button
  // is down that would send the click to another row: wait for its release.
  const onPress = () => { pressed = true; };
  const onRelease = () => {
    pressed = false;
    setTimeout(() => { if (doc.activeElement !== editing?.input) keepName(); });
  };
  const row = id => [...list.children].find(item => item.dataset.id === id);
  const focusRow = id => (row(id)?.querySelector('.readerBookmarkOpen') || add).focus();
  function fill(item, mark) {
    const open = make('button', 'readerBookmarkOpen');
    open.title = mark.name;
    open.append(make('span', 'readerBookmarkName', mark.name), make('small', '', t('pag. ', 'p. ') + mark.page));
    open.onclick = () => go(mark);
    const rename = make('button', 'readerBookmarkRename', '✎');
    rename.title = t('Rinomina', 'Rename');
    rename.setAttribute('aria-label', t('Rinomina ', 'Rename ') + mark.name);
    rename.onclick = () => edit(mark);
    const remove = make('button', 'readerBookmarkRemove', '×');
    remove.title = t('Elimina', 'Delete');
    remove.setAttribute('aria-label', t('Elimina ', 'Delete ') + mark.name);
    remove.onclick = event => {
      // The rows move up after a deletion: a double click must not take two.
      if (event.detail && event.timeStamp - removed < 400 || !keepName()) return;
      const next = (item.nextElementSibling || item.previousElementSibling)?.dataset.id;
      if (!change(marks => marks.filter(other => other.id !== mark.id))) return;
      removed = event.timeStamp;
      say(t('Segnalibro eliminato.', 'Bookmark deleted.'));
      render();
      focusRow(next);
    };
    item.replaceChildren(open, rename, remove);
  }
  // Touch only the rows that changed. Rebuilding the others would lose the
  // click or the focus that is moving to them as a name field closes.
  const shown = new WeakMap();
  function render() {
    if (!key) return;
    const marks = read();
    empty.hidden = !!marks.length;
    const ids = new Set(marks.map(mark => mark.id));
    for (const item of [...list.children]) {
      if (!ids.has(item.dataset.id) && item !== editing?.item) item.remove();
    }
    let next = list.firstElementChild;
    for (const mark of marks) {
      const item = row(mark.id) || make('li');
      item.dataset.id = mark.id;
      const text = JSON.stringify(mark);
      if (item !== editing?.item && shown.get(item) !== text) {
        fill(item, mark);
        shown.set(item, text);
      }
      // A name still open for a bookmark deleted elsewhere stays in its place.
      if (next && !ids.has(next.dataset.id)) next = next.nextElementSibling;
      if (item === next) next = item.nextElementSibling;
      else list.insertBefore(item, next);
    }
  }

  function edit(mark) {
    keepName();
    const item = row(mark.id);
    if (!item) return;
    const input = make('input');
    input.type = 'text';
    input.maxLength = 300;
    input.value = mark.name;
    input.setAttribute('aria-label', t('Nome del segnalibro, pagina ', 'Bookmark name, page ') + mark.page);
    function finish(save, refocus) {
      if (editing?.input !== input) return true;
      let kept = true;
      if (save) {
        const name = input.value.trim() || pageName(mark.page);
        let found = true;
        const saved = name === mark.name || change(marks => {
          const target = marks.find(other => other.id === mark.id);
          if (target) target.name = name;
          else found = false;
          return marks;
        });
        kept = saved && found;
        if (!saved && refocus) return false; // Keep the typed name so it can be retried.
        if (!found) say(t('Il segnalibro è stato eliminato in un’altra scheda.', 'The bookmark was deleted in another tab.'));
      }
      editing = null;
      shown.delete(item);
      render();
      if (refocus) focusRow(mark.id);
      return kept;
    }
    editing = { item, input, finish };
    item.replaceChildren(input);
    input.focus();
    input.select();
    // Switching window leaves the field active: carry on when coming back.
    input.onblur = () => { if (doc.activeElement !== input && !pressed) finish(true, false); };
    // With an annotation tool on, PDF.js would take these for the annotations.
    for (const type of ['copy', 'cut', 'paste']) input.addEventListener(type, event => event.stopPropagation());
  }
  // Keys typed in the panel must not reach the document, where a tool that is
  // on could use them first. This runs on the window for that reason.
  function onKey(event) {
    const { key: name, target } = event;
    pressed = false;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (editing && target === editing.input) {
      if (name === 'Tab' || name === 'F6') return;
      event.stopImmediatePropagation();
      if (event.isComposing || name !== 'Enter' && name !== 'Escape') return;
      event.preventDefault();
      editing.finish(name === 'Enter', true);
    } else if ((name === 'Delete' || name === 'Backspace') && panel.contains(target)) {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (name === 'Delete' && !event.repeat) target.closest('li')?.querySelector('.readerBookmarkRemove').click();
    }
  }

  add.onclick = () => {
    if (!keepName()) return;
    const point = currentPoint();
    let mark;
    const saved = change(marks => {
      mark = marks.find(other => other.page === point.page &&
        Math.abs(other.left - point.left) < 1 && Math.abs(other.top - point.top) < 1);
      if (mark) return marks;
      mark = { id: view.crypto.randomUUID(), name: pageName(point.page), ...point };
      return [...marks, mark];
    });
    if (!saved) return;
    render();
    edit(mark);
  };

  // The second click of a double click may land on a row that has just moved.
  list.addEventListener('click', event => { if (event.detail > 1) event.stopPropagation(); }, true);
  // Pages can turn out to be sideways only now, which changes their order here.
  const onLoaded = () => setTimeout(() => {
    if (stopped) return;
    loaded = true;
    render();
    if (chosen && !app.pdfViewer.hasEqualPageSizes) go(chosen);
    chosen = null;
  });
  const onStorage = event => { if (event.key === key || event.key === null) render(); };
  async function start() {
    const id = await digest;
    if (stopped || !app.pdfDocument) return;
    key = 'pdf-reader-bookmarks-' + (id || app.pdfDocument.fingerprints[0]);
    add.disabled = false;
    render();
  }
  view.addEventListener('storage', onStorage);
  view.addEventListener('keydown', onKey, true);
  view.addEventListener('mousedown', onPress, true);
  view.addEventListener('mouseup', onRelease, true);
  view.addEventListener('dragend', onRelease, true);
  // A name being typed is kept when the document is closed or reloaded.
  view.addEventListener('pagehide', keepName);
  app.eventBus.on('documentinit', start, { once: true });
  app.eventBus.on('pagesloaded', onLoaded, { once: true });
  return {
    panel,
    stop() {
      keepName();
      stopped = true;
      clearTimeout(timer);
      view.removeEventListener('storage', onStorage);
      view.removeEventListener('keydown', onKey, true);
      view.removeEventListener('mousedown', onPress, true);
      view.removeEventListener('mouseup', onRelease, true);
      view.removeEventListener('dragend', onRelease, true);
      view.removeEventListener('pagehide', keepName);
      app.eventBus.off('documentinit', start);
      app.eventBus.off('pagesloaded', onLoaded);
      panel.remove();
      css.remove();
    },
  };
}
