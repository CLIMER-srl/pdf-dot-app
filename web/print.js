import { parseOrder } from './page-order.js';
import { activeFrame } from './split-view.js';

const paperSizes = { A4: [210, 297], A3: [297, 420], Letter: [215.9, 279.4] };
const pointsPerMm = 72 / 25.4;

function openPreview(view, app, pdf) {
  const t = (it, en) => document.documentElement.lang === 'en' ? en : it;
  const dialog = document.createElement('dialog');
  dialog.id = 'printPreview';
  dialog.setAttribute('aria-labelledby', 'printTitle');
  dialog.innerHTML = `
    <form>
      <h2 id="printTitle">${t('Stampa', 'Print')}</h2>
      <fieldset>
        <label>${t('Pagine', 'Pages')} (1–${pdf.numPages})
          <input name="pages" placeholder="${t('Tutte · es. 1-3, 5', 'All · e.g. 1-3, 5')}" autocomplete="off">
        </label>
        <label>${t('Filtro', 'Filter')}
          <select name="parity">
            <option value="all">${t('Tutte le pagine', 'All pages')}</option>
            <option value="odd">${t('Solo dispari', 'Odd pages only')}</option>
            <option value="even">${t('Solo pari', 'Even pages only')}</option>
          </select>
        </label>
        <div class="paper">
          <label>${t('Carta', 'Paper')}
            <select name="paper"><option>A4</option><option>A3</option><option>Letter</option></select>
          </label>
          <label>${t('Orientamento', 'Orientation')}
            <select name="orientation">
              <option value="portrait">${t('Verticale', 'Portrait')}</option>
              <option value="landscape">${t('Orizzontale', 'Landscape')}</option>
            </select>
          </label>
        </div>
        <label>${t('Scala', 'Scale')}
          <select name="scale">
            <option value="fit">${t('Adatta alla pagina', 'Fit to page')}</option>
            <option value="actual">${t('Dimensioni reali (100%)', 'Actual size (100%)')}</option>
          </select>
        </label>
        <label class="annotations"><input name="annotations" type="checkbox" checked>
          ${t('Includi annotazioni e campi modulo', 'Include annotations and form fields')}
        </label>
        <p>${t('Nella finestra di sistema scegli lo stesso formato carta, scala 100% e margini nulli.',
                'In the system dialog, select the same paper size, 100% scale and no margins.')}</p>
      </fieldset>
      <section aria-label="${t('Anteprima di stampa', 'Print preview')}">
        <div class="sheetPreview"></div>
        <nav>
          <button type="button" name="prev" aria-label="${t('Foglio precedente', 'Previous sheet')}">‹</button>
          <output name="position"></output>
          <button type="button" name="next" aria-label="${t('Foglio successivo', 'Next sheet')}">›</button>
        </nav>
      </section>
      <div role="status"></div>
      <footer>
        <button type="button" name="cancel">${t('Annulla', 'Cancel')}</button>
        <button class="primary" type="submit" disabled>${t('Stampa…', 'Print…')}</button>
      </footer>
    </form>`;
  document.body.append(dialog);
  const form = dialog.querySelector('form'), controls = form.elements;
  const preview = form.querySelector('.sheetPreview'), status = form.querySelector('[role=status]');
  const submit = form.querySelector('[type=submit]');
  const current = app.pdfViewer.getPageView(app.page - 1)?.viewport;
  if (current?.width > current?.height) controls.orientation.value = 'landscape';
  const rotation = app.pdfViewer.pagesRotation;
  const { AnnotationMode } = view.pdfjsLib;
  const output = document.createElement('div');
  output.id = 'printedSheets';
  const pageStyle = document.createElement('style');
  const urls = [];
  let pages, index = 0, width, height, job, storage, layers;

  function clearOutput() {
    window.removeEventListener('afterprint', close);
    output.remove();
    output.replaceChildren();
    pageStyle.remove();
    for (const url of urls.splice(0)) URL.revokeObjectURL(url);
  }
  dialog.onclose = () => {
    job?.abort();
    clearOutput();
    dialog.remove();
  };
  function close() {
    job?.abort();
    dialog.close();
  }
  dialog.oncancel = close;
  controls.cancel.onclick = close;

  // Both preview and output use a sheet-sized canvas. A PDF point is 1/72 inch.
  async function render(number, dpi, signal) {
    const page = await pdf.getPage(number);
    signal.throwIfAborted();
    const viewport = page.getViewport({ scale: 1, rotation: page.rotate + rotation });
    const fit = Math.min(width / viewport.width, height / viewport.height);
    const scale = controls.scale.value === 'fit' ? fit : 1;
    const canvas = document.createElement('canvas');
    const pixels = dpi / 72;
    canvas.width = Math.round(width * pixels);
    canvas.height = Math.round(height * pixels);
    const size = pixels * scale;
    const x = (canvas.width - viewport.width * size) / 2;
    const y = (canvas.height - viewport.height * size) / 2;
    const include = controls.annotations.checked;
    const task = page.render({
      canvas, viewport, intent: 'print', transform: [size, 0, 0, size, x, y],
      annotationMode: include ? AnnotationMode.ENABLE_STORAGE : AnnotationMode.DISABLE,
      printAnnotationStorage: include ? (storage ??= pdf.annotationStorage.print) : null,
      optionalContentConfigPromise: layers ??= pdf.getOptionalContentConfig({ intent: 'print' }),
    });
    const cancel = () => task.cancel();
    signal.addEventListener('abort', cancel);
    try { await task.promise; }
    finally { signal.removeEventListener('abort', cancel); }
    return { canvas, scale, clipped: scale > fit + 0.001 };
  }

  function showError() {
    status.textContent = t('Impossibile preparare la stampa. Riprova con meno pagine.',
                           'Could not prepare the print job. Try fewer pages.');
  }

  async function update(reset) {
    job?.abort();
    job = new AbortController();
    const { signal } = job;
    const range = controls.pages.value.trim();
    const parity = {odd: 1, even: 0}[controls.parity.value];
    submit.disabled = controls.prev.disabled = controls.next.disabled = true;
    controls.position.value = '';
    preview.replaceChildren();
    try {
      pages = parseOrder(range || '1-' + pdf.numPages, pdf.numPages)
        .map(n => n + 1).filter(n => parity === undefined || n % 2 === parity);
      controls.pages.removeAttribute('aria-invalid');
    } catch {
      controls.pages.setAttribute('aria-invalid', 'true');
      status.textContent = t('Intervallo non valido. Usa numeri o intervalli separati da virgole.',
                             'Invalid range. Enter numbers or ranges separated by commas.');
      return;
    }
    if (!pages.length) {
      status.textContent = t('Nessuna pagina corrisponde al filtro.', 'No pages match the filter.');
      return;
    }
    if (reset) index = 0;
    [width, height] = paperSizes[controls.paper.value].map(n => n * pointsPerMm);
    if (controls.orientation.value === 'landscape') [width, height] = [height, width];
    controls.prev.disabled = index === 0;
    controls.next.disabled = index === pages.length - 1;
    controls.position.value = `${t('Foglio', 'Sheet')} ${index + 1} / ${pages.length} · ${t('Pagina', 'Page')} ${pages[index]}`;
    status.textContent = t('Anteprima…', 'Preview…');
    try {
      const { canvas, scale, clipped } = await render(pages[index], 82, signal);
      if (signal.aborted) return;
      preview.replaceChildren(canvas);
      status.textContent = `${Math.round(scale * 100)}%` + (clipped
        ? t(' · La pagina supera il foglio e sarà ritagliata.', ' · Page exceeds paper size and will be cropped.') : '');
      submit.disabled = false;
    } catch { if (!signal.aborted) showError(); }
  }

  controls.prev.onclick = () => { index--; update(false); };
  controls.next.onclick = () => { index++; update(false); };
  form.oninput = event => update(['pages', 'parity'].includes(event.target.name));
  form.onsubmit = async event => {
    event.preventDefault();
    if (submit.disabled) return;
    const { signal } = job;
    submit.disabled = controls.prev.disabled = controls.next.disabled = form.querySelector('fieldset').disabled = true;
    try {
      for (const [i, number] of pages.entries()) {
        status.textContent = `${t('Preparazione', 'Preparing')} ${i + 1} / ${pages.length}…`;
        const { canvas } = await render(number, 150, signal);
        const blob = await new Promise(resolve => canvas.toBlob(resolve));
        canvas.width = canvas.height = 0;
        signal.throwIfAborted();
        const img = new Image();
        img.src = URL.createObjectURL(blob);
        urls.push(img.src);
        await img.decode();
        signal.throwIfAborted();
        output.append(img);
      }
      pageStyle.textContent = `@page {size: ${width}pt ${height}pt; margin: 0}`;
      document.head.append(pageStyle);
      document.body.append(output);
      window.addEventListener('afterprint', close, { once: true });
      status.textContent = t('Stampa di sistema', 'System print dialog');
      window.print();
    } catch {
      if (signal.aborted) return;
      clearOutput();
      form.querySelector('fieldset').disabled = false;
      submit.disabled = false;
      controls.prev.disabled = index === 0;
      controls.next.disabled = index === pages.length - 1;
      showError();
    }
  };
  dialog.showModal();
  update(true);
}

const css = document.createElement('link');
css.rel = 'stylesheet';
css.href = new URL('./print.css', import.meta.url).href;
document.head.append(css);

// PDF.js routes both toolbar buttons and its keyboard shortcut to the frame's print().
document.addEventListener('webviewerloaded', event => {
  const view = event.detail.source, app = view.PDFViewerApplication;
  const original = view.print;
  view.print = async () => {
    const pdf = app.pdfDocument;
    if (!pdf || !app.supportsPrinting || !await app._printPermissionPromise) return;
    if (view.frameElement?.hidden !== false || app.pdfDocument !== pdf || document.querySelector('dialog[open]')) return;
    // XFA has a separate HTML-based print service in PDF.js.
    if (pdf.isPureXfa) return original.call(view);
    openPreview(view, app, pdf);
  };
});

window.addEventListener('keydown', event => {
  if (!(event.ctrlKey || event.metaKey) || event.altKey || event.key.toLowerCase() !== 'p') return;
  const frame = activeFrame();
  if (!frame) return;
  event.preventDefault();
  frame.contentWindow.PDFViewerApplication?.triggerPrinting();
});
