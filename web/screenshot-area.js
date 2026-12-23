import { t } from './language.js';
// Screenshot di un'area: l'utente delimita un rettangolo su una pagina della scheda attiva
// e lo esporta in PNG. Il rettangolo è conservato in coordinate della pagina PDF (punti) e
// il ritaglio viene disegnato da PDF.js alla risoluzione scelta, indipendente dallo zoom.

export const RESOLUTIONS = [150, 300, 600];
export const DEFAULT_DPI = 300;
// Limiti prudenti per i canvas di tutti i motori (WebKit e Firefox rifiutano canvas enormi).
// Su iPhone e iPad (riconosciuti come in PDF.js) un canvas oltre 4096² può restare bianco senza errori.
const { userAgent = '', platform, maxTouchPoints } = globalThis.navigator || {};
const ios = /\b(?:iPad|iPhone|iPod)(?=;)/.test(userAgent) || platform === 'MacIntel' && maxTouchPoints > 1;
export const LIMIT = { side: 16384, area: ios ? 4096 ** 2 : 40e6 };

// Il rettangolo selezionato è agganciato al punto intero: la stessa area dà lo stesso PNG
// a qualsiasi zoom (1 pt ≈ 0,35 mm).
export const snap = value => Math.round(value);

// Angoli di un rettangolo PDF nel viewport (PDF.js 6 non ha più convertToViewportRectangle).
export function viewportRect(viewport, [x1, y1, x2, y2]) {
  return [...viewport.convertToViewportPoint(x1, y1), ...viewport.convertToViewportPoint(x2, y2)];
}

// Rettangolo in pixel di esportazione di un'area [x1, y1, x2, y2] in punti PDF.
export function cropBox(viewport, rect) {
  const [a, b, c, d] = viewportRect(viewport, rect);
  const x = Math.round(Math.min(a, c)), y = Math.round(Math.min(b, d));
  return { x, y, width: Math.max(1, Math.round(Math.max(a, c)) - x), height: Math.max(1, Math.round(Math.max(b, d)) - y) };
}

// Risoluzione effettiva: quella richiesta, ridotta solo se il PNG supererebbe i limiti.
export function fitResolution(widthPt, heightPt, dpi, limit = LIMIT) {
  const w = Math.abs(widthPt) * dpi / 72, h = Math.abs(heightPt) * dpi / 72;
  const factor = Math.min(1, limit.side / w, limit.side / h, Math.sqrt(limit.area / (w * h)));
  return factor < 1 ? Math.max(1, Math.floor(dpi * factor)) : dpi;
}

const crcTable = Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});
export function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
// Inserisce il blocco pHYs dopo IHDR: le applicazioni che importano il PNG
// (videoscrittura, impaginazione) lo stampano alle dimensioni originali.
export function withDpi(png, dpi) {
  const bytes = new Uint8Array(png);
  const ihdrEnd = 8 + 8 + 13 + 4;
  const chunk = new Uint8Array(21);
  const data = new DataView(chunk.buffer);
  const perMetre = Math.round(dpi / 0.0254);
  data.setUint32(0, 9);
  chunk.set([0x70, 0x48, 0x59, 0x73], 4); // «pHYs»
  data.setUint32(8, perMetre);
  data.setUint32(12, perMetre);
  chunk[16] = 1; // unità: metro
  data.setUint32(17, crc32(chunk.subarray(4, 17)));
  const out = new Uint8Array(bytes.length + chunk.length);
  out.set(bytes.subarray(0, ihdrEnd));
  out.set(chunk, ihdrEnd);
  out.set(bytes.subarray(ihdrEnd), ihdrEnd + chunk.length);
  return out;
}

// Disegna l'area con PDF.js in un canvas grande quanto il ritaglio.
// Annotazioni: AnnotationMode.ENABLE_STORAGE, come la stampa di PDF.js. Sono incluse le
// annotazioni del PDF con aspetto visibile, i valori dei moduli e le annotazioni create
// nella sessione (evidenziazioni, testo, disegni, timbri). I fumetti dei commenti aperti
// e gli elementi dell'interfaccia (selezione, maniglie, cursore) non fanno parte del PNG.
export async function renderArea(app, selection, dpi, signal) {
  const page = await app.pdfDocument.getPage(selection.page);
  signal?.throwIfAborted();
  const used = exportDpi(app, selection, dpi);
  // Stessa rotazione della pagina a schermo (/Rotate del PDF più la rotazione del lettore).
  const viewport = exportViewport(app, selection.page, used);
  const box = cropBox(viewport, selection.rect);
  const canvas = document.createElement('canvas');
  canvas.width = box.width;
  canvas.height = box.height;
  const canvasContext = canvas.getContext('2d', { alpha: false });
  canvasContext.fillStyle = '#fff';
  canvasContext.fillRect(0, 0, box.width, box.height);
  const view = app.pdfViewer.container.ownerDocument.defaultView;
  const task = page.render({
    canvasContext, canvas, viewport,
    transform: [1, 0, 0, 1, -box.x, -box.y],
    annotationMode: view.pdfjsLib?.AnnotationMode?.ENABLE_STORAGE ?? 3,
    optionalContentConfigPromise: app.pdfViewer.optionalContentConfigPromise,
  });
  const cancel = () => task.cancel();
  signal?.addEventListener('abort', cancel);
  let blob;
  try {
    await task.promise.finally(() => signal?.removeEventListener('abort', cancel));
    blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
  } finally {
    canvas.width = canvas.height = 0;
  }
  if (!blob) {
    // Alcuni motori (iOS) hanno limiti del canvas più bassi di LIMIT: riprova a metà risoluzione,
    // finché il ritaglio è abbastanza grande perché la causa possa essere quella.
    if (box.width * box.height > 1e6) return renderArea(app, selection, Math.floor(used / 2), signal);
    throw Error(t('PNG non disponibile', 'PNG unavailable'));
  }
  const png = withDpi(await blob.arrayBuffer(), used);
  return { blob: new Blob([png], { type: 'image/png' }), width: box.width, height: box.height, dpi: used };
}

export const exportViewport = (app, page, dpi) => app.pdfViewer.getPageView(page - 1).viewport.clone({ scale: dpi / 72 });
// Risoluzione effettiva per una selezione: UserUnit ingrandisce la pagina, quindi anche il PNG.
export function exportDpi(app, { page, rect: [x1, y1, x2, y2] }, dpi) {
  const { userUnit = 1 } = app.pdfViewer.getPageView(page - 1).viewport;
  return fitResolution((x2 - x1) * userUnit, (y2 - y1) * userUnit, dpi);
}

let mode = null;
if (typeof document !== 'undefined' && document.querySelector('header nav')) setup();

function setup() {
  const el = id => document.getElementById(id);
  const tell = text => { const out = el('message'); if (out) out.textContent = text; };
  const activeFrame = () => [...document.querySelectorAll('#frames iframe')].find(frame => !frame.hidden);

  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.id = 'shotMode';
  toggle.hidden = true;
  toggle.textContent = '⬚ Area PNG';
  toggle.title = 'Esporta un\'area della pagina come immagine PNG';
  const nav = document.querySelector('header nav');
  nav.insertBefore(toggle, el('manage') || nav.firstChild);

  const layer = document.createElement('div');
  layer.id = 'shotLayer';
  layer.hidden = true;
  layer.tabIndex = 0;
  layer.setAttribute('role', 'application');
  layer.setAttribute('aria-roledescription', 'selezione di un\'area');
  layer.setAttribute('aria-label', 'Trascina sulla pagina per selezionare un\'area. Invio seleziona la parte visibile della pagina, le frecce spostano la selezione, Maiuscole e frecce la ridimensionano. Esc annulla.');
  const box = document.createElement('div');
  box.id = 'shotRect';
  box.hidden = true;
  layer.append(box);

  const bar = document.createElement('div');
  bar.id = 'shotBar';
  bar.hidden = true;
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', 'Screenshot di un\'area');
  const hint = document.createElement('span');
  hint.textContent = 'Trascina sulla pagina · Esc annulla';
  const size = document.createElement('output');
  size.id = 'shotSize';
  size.setAttribute('aria-live', 'polite');
  const quality = document.createElement('select');
  quality.id = 'shotDpi';
  quality.setAttribute('aria-label', 'Risoluzione del PNG');
  for (const dpi of RESOLUTIONS) quality.add(new Option(dpi + ' dpi', dpi, dpi === DEFAULT_DPI, dpi === DEFAULT_DPI));
  const save = document.createElement('button');
  save.type = 'button';
  save.className = 'primary';
  save.textContent = 'Esporta PNG';
  save.disabled = true;
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.textContent = 'Annulla';
  cancel.setAttribute('aria-keyshortcuts', 'Escape');
  bar.append(hint, size, quality, save, cancel);
  document.body.append(layer, bar);

  const sync = () => {
    const frame = activeFrame();
    toggle.hidden = !frame || !!mode;
    if (mode && mode.frame !== frame) stop();
  };
  new MutationObserver(sync).observe(el('frames'), { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'] });
  sync();

  // Geometria della pagina nella finestra principale: angolo del contenuto e fattore
  // tra pixel CSS a schermo e unità del viewport di PDF.js.
  function geometry(index) {
    const { frame, app } = mode;
    const pageView = app.pdfViewer.getPageView(index);
    const div = pageView?.div;
    if (!div?.isConnected || !div.clientWidth) return null;
    const f = frame.getBoundingClientRect(), r = div.getBoundingClientRect();
    return {
      index, viewport: pageView.viewport,
      left: f.left + frame.clientLeft + r.left + div.clientLeft,
      top: f.top + frame.clientTop + r.top + div.clientTop,
      width: div.clientWidth, height: div.clientHeight,
      k: pageView.viewport.width / div.clientWidth,
    };
  }
  function pageAt(x, y) {
    for (let index = 0; index < mode.app.pagesCount; index++) {
      const g = geometry(index);
      if (g && x >= g.left && x <= g.left + g.width && y >= g.top && y <= g.top + g.height) return g;
    }
    return null;
  }
  // Punto dello schermo → punto PDF agganciato, limitato ai bordi della pagina.
  function pdfPoint(g, x, y) {
    const vx = Math.min(Math.max((x - g.left) * g.k, 0), g.viewport.width);
    const vy = Math.min(Math.max((y - g.top) * g.k, 0), g.viewport.height);
    return g.viewport.convertToPdfPoint(vx, vy).map(snap);
  }
  const normalize = ([a, b, c, d]) => [Math.min(a, c), Math.min(b, d), Math.max(a, c), Math.max(b, d)];
  const resolution = () => Number(quality.value) || DEFAULT_DPI;

  function describe() {
    const sel = mode?.selection;
    save.disabled = !sel;
    // Selezione corrente in punti PDF, leggibile da strumenti di prova e automazione.
    layer.dataset.page = sel ? sel.page : '';
    layer.dataset.rect = sel ? sel.rect.join(',') : '';
    if (!sel) { size.textContent = t('Nessuna area', 'No selection'); return; }
    const dpi = exportDpi(mode.app, sel, resolution());
    const { width, height } = cropBox(exportViewport(mode.app, sel.page, dpi), sel.rect);
    size.textContent = t(`${width} × ${height} px · pagina ${sel.page}`, `${width} × ${height} px · page ${sel.page}`) + (dpi !== resolution() ? t(` · ridotto a ${dpi} dpi`, ` · reduced to ${dpi} dpi`) : '');
  }

  // Posiziona lo strato sopra l'area del documento e il rettangolo sopra la pagina,
  // a ogni fotogramma: segue scorrimento, zoom, barra laterale e ridimensionamento.
  function layout() {
    if (!mode) return;
    const { frame, container } = mode;
    const f = frame.getBoundingClientRect(), c = container.getBoundingClientRect();
    const left = f.left + frame.clientLeft + c.left, top = f.top + frame.clientTop + c.top;
    const s = layer.style;
    s.left = left + 'px'; s.top = top + 'px'; s.width = c.width + 'px'; s.height = c.height + 'px';
    const sel = mode.selection, g = sel && geometry(sel.page - 1);
    box.hidden = !g;
    if (g) {
      const [a, b, cc, d] = viewportRect(g.viewport, sel.rect);
      box.style.left = (g.left + Math.min(a, cc) / g.k - left) + 'px';
      box.style.top = (g.top + Math.min(b, d) / g.k - top) + 'px';
      box.style.width = Math.abs(cc - a) / g.k + 'px';
      box.style.height = Math.abs(d - b) / g.k + 'px';
    }
    mode.frameRequest = requestAnimationFrame(layout);
  }

  function onPointerDown(event) {
    if (event.button !== 0 || !mode) return;
    const g = pageAt(event.clientX, event.clientY);
    if (!g) return;
    event.preventDefault();
    layer.focus({ preventScroll: true });
    layer.setPointerCapture(event.pointerId);
    const start = pdfPoint(g, event.clientX, event.clientY);
    mode.drag = { g, start, pointer: event.pointerId };
    mode.selection = null;
    describe();
  }
  function onPointerMove(event) {
    const drag = mode?.drag;
    if (!drag || event.pointerId !== drag.pointer) return;
    // Geometria attuale: la rotellina può scorrere o ingrandire la pagina durante il trascinamento.
    const g = geometry(drag.g.index);
    if (!g) return;
    const end = pdfPoint(g, event.clientX, event.clientY);
    const rect = normalize([...drag.start, ...end]);
    mode.selection = rect[2] > rect[0] && rect[3] > rect[1] ? { page: drag.g.index + 1, rect } : null;
    describe();
  }
  function onPointerUp(event) {
    if (!mode?.drag || event.pointerId !== mode.drag.pointer) return;
    onPointerMove(event);
    mode.drag = null;
  }
  // La rotellina scorre il documento sotto lo strato di selezione; con Ctrl o Cmd lo ingrandisce.
  function onWheel(event) {
    if (!mode) return;
    event.preventDefault();
    if (event.ctrlKey || event.metaKey) {
      // Zoom: lo strato copre il PDF, l'evento passa a PDF.js con le coordinate della sua finestra.
      const { frame, view, container } = mode, f = frame.getBoundingClientRect();
      const { deltaX, deltaY, deltaMode, ctrlKey, metaKey } = event;
      container.dispatchEvent(new view.WheelEvent('wheel', {
        deltaX, deltaY, deltaMode, ctrlKey, metaKey, bubbles: true, cancelable: true,
        clientX: event.clientX - f.left - frame.clientLeft, clientY: event.clientY - f.top - frame.clientTop,
      }));
      return;
    }
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? mode.container.clientHeight : 1;
    mode.container.scrollBy(event.deltaX * unit, event.deltaY * unit);
  }
  function onKey(event) {
    if (!mode) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopImmediatePropagation();
      stop();
      return;
    }
    if (event.target !== layer) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      if (mode.selection) exportArea();
      else selectVisible();
      return;
    }
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (!step || !mode.selection) return;
    event.preventDefault();
    nudge(step, event.shiftKey, event.altKey ? 1 : 10);
  }
  // Sposta o ridimensiona la selezione nella direzione vista a schermo, in punti.
  function nudge([dx, dy], resize, points) {
    const sel = mode.selection, g = geometry(sel.page - 1);
    if (!g) return;
    const scale = g.viewport.scale * g.viewport.userUnit;
    const [a, b, c, d] = viewportRect(g.viewport, sel.rect);
    let r = [Math.min(a, c), Math.min(b, d), Math.max(a, c), Math.max(b, d)];
    const ox = dx * points * scale, oy = dy * points * scale;
    if (resize) r = [r[0], r[1], Math.max(r[0] + scale, r[2] + ox), Math.max(r[1] + scale, r[3] + oy)];
    else {
      const sx = Math.min(Math.max(ox, -r[0]), g.viewport.width - r[2]);
      const sy = Math.min(Math.max(oy, -r[1]), g.viewport.height - r[3]);
      r = [r[0] + sx, r[1] + sy, r[2] + sx, r[3] + sy];
    }
    r[2] = Math.min(r[2], g.viewport.width); r[3] = Math.min(r[3], g.viewport.height);
    const p = g.viewport.convertToPdfPoint(r[0], r[1]), q = g.viewport.convertToPdfPoint(r[2], r[3]);
    mode.selection = { page: sel.page, rect: normalize([...p, ...q].map(snap)) };
    describe();
  }
  function selectVisible() {
    const g = geometry(mode.app.page - 1);
    if (!g) return;
    const c = layer.getBoundingClientRect();
    const x1 = Math.max(c.left, g.left), y1 = Math.max(c.top, g.top);
    const x2 = Math.min(c.right, g.left + g.width), y2 = Math.min(c.bottom, g.top + g.height);
    if (x2 <= x1 || y2 <= y1) return;
    mode.selection = { page: g.index + 1, rect: normalize([...pdfPoint(g, x1, y1), ...pdfPoint(g, x2, y2)]) };
    describe();
  }

  async function exportArea() {
    if (!mode?.selection || mode.busy) return;
    const current = mode, { selection } = current;
    current.abort = new AbortController();
    current.busy = save.disabled = true;
    size.textContent = t('Preparazione del PNG…', 'Preparing PNG…');
    try {
      const shot = await renderArea(current.app, selection, resolution(), current.abort.signal);
      // Annullata nel frattempo (Esc, altra scheda, schermo intero): nessun file.
      if (mode !== current) return;
      const link = document.createElement('a');
      link.href = URL.createObjectURL(shot.blob);
      link.download = `${(current.frame.title || t('documento', 'document')).replace(/\.pdf$/i, '')}${t('-pagina-', '-page-')}${selection.page}-area.png`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 60000);
      stop();
      tell(t(`PNG esportato · ${shot.width} × ${shot.height} px · ${shot.dpi} dpi`, `PNG exported · ${shot.width} × ${shot.height} px · ${shot.dpi} dpi`));
    } catch (error) {
      if (mode !== current) return;
      current.busy = false;
      describe();
      tell(t('Esportazione PNG non riuscita: ', 'PNG export failed: ') + error.message);
    }
  }

  function start() {
    if (mode) return;
    const frame = activeFrame();
    const view = frame?.contentWindow, app = view?.PDFViewerApplication;
    const container = view?.document.getElementById('viewerContainer');
    if (!app?.pdfDocument || !container) { tell(t('Attendi il caricamento del documento.', 'Wait for the document to load.')); return; }
    mode = { frame, view, app, container, selection: null, drag: null };
    window.addEventListener('keydown', onKey, true);
    view.addEventListener('keydown', onKey, true);
    layer.hidden = bar.hidden = false;
    toggle.hidden = true;
    describe();
    layout();
    layer.focus({ preventScroll: true });
  }
  function stop() {
    if (!mode) return;
    const { view, frameRequest, abort } = mode;
    cancelAnimationFrame(frameRequest);
    window.removeEventListener('keydown', onKey, true);
    view.removeEventListener('keydown', onKey, true);
    mode = null;
    abort?.abort();
    layer.hidden = bar.hidden = box.hidden = true;
    sync();
    if (!toggle.hidden) toggle.focus({ preventScroll: true });
  }

  layer.addEventListener('pointerdown', onPointerDown);
  layer.addEventListener('pointermove', onPointerMove);
  layer.addEventListener('pointerup', onPointerUp);
  layer.addEventListener('pointercancel', onPointerUp);
  layer.addEventListener('wheel', onWheel, { passive: false });
  quality.onchange = describe;
  save.onclick = exportArea;
  cancel.onclick = stop;
  toggle.onclick = start;
  // Lo schermo intero nasconde l'intestazione: la selezione si chiude.
  document.addEventListener('readingmode', () => stop());
}
