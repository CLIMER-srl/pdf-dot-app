import { t } from './language.js';
// Evidenziatore rettangolare libero: si trascina sulla pagina e l'area diventa
// un'evidenziazione, anche dove non c'è testo selezionabile (PDF scansionati). Non modifica web/vendor.
//
// L'area diventa un editor di evidenziazione di PDF.js con un solo riquadro: colore
// dell'evidenziatore (anche quello ricordato da annotation-style.js), fusione «Multiply» che
// lascia leggibile il contenuto sotto, Annulla/Ripristina (undo-redo.js), bozze, stampa e
// salvataggio come annotazione Highlight standard (QuadPoints e /Rect dell'area) restano
// quelli di PDF.js.
//
// Il gesto: pulsante «Evidenzia area» nella barra del visualizzatore, poi trascinamento in
// qualsiasi verso su una pagina. Esc o l'annullamento del puntatore prima del rilascio
// annullano il gesto; un trascinamento più corto di 4 pixel non crea niente. Esc senza
// gesto in corso o un altro strumento scelto nella barra spengono lo strumento.
//
// Da tastiera (compito 13): Invio o Spazio sul pulsante, oppure Invio nel documento con lo
// strumento attivo, propone un rettangolo nella parte visibile della pagina corrente. Frecce
// spostano di 10 punti (con Alt di 1), Maiusc più frecce ridimensionano, Invio conferma
// (una sola annotazione), Esc annulla (nessuna). Alla fine lo strumento si spegne e il focus
// torna al pulsante. Il rettangolo è in punti PDF: resta giusto con zoom e rotazione. Uno
// stato accessibile annuncia pagina, posizione e dimensioni in millimetri, solo quando cambiano.
// Gli altri tasti (F6, zoom, rotazione) restano a PDF.js e al lettore; se il focus esce dal
// rettangolo la proposta si annulla.
//
// Agganci a PDF.js 6.5: eventi «annotationeditoruimanager», «switchannotationeditormode»; uiManager.getMode, currentLayer, «annotationeditormodechanged», «showannotationeditorui»;
// AnnotationEditorLayer.createAndAddNewEditor con il parametro boxes; pdfViewer.getPageView
// (viewport.convertToPdfPoint, viewport.viewBox).

const FRAME_STYLE = typeof document === 'undefined' ? '' : new URL('area-highlight-frame.css', import.meta.url).href;
const NONE = 0, HIGHLIGHT = 9; // AnnotationEditorType di PDF.js 6.5
export const MIN_DRAG = 4; // pixel

// Riquadro normalizzato della pagina non ruotata (origine in alto a sinistra, come i riquadri
// di getSelectionBoxes) da due angoli in punti PDF e dal viewBox della pagina.
export function pageBox([ax, ay], [bx, by], [vx1, vy1, vx2, vy2]) {
  const w = vx2 - vx1, h = vy2 - vy1;
  const clamp = v => Math.min(1, Math.max(0, v));
  const x1 = clamp((Math.min(ax, bx) - vx1) / w), x2 = clamp((Math.max(ax, bx) - vx1) / w);
  const y1 = clamp(1 - (Math.max(ay, by) - vy1) / h), y2 = clamp(1 - (Math.min(ay, by) - vy1) / h);
  return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
}

export const STEP = 10, FINE_STEP = 1, MIN_SIZE = 4; // punti PDF

// Rettangolo di viewport [x1, y1, x2, y2] (pixel, come lo mostra la pagina) spostato o
// ridimensionato nella direzione vista a schermo e tenuto dentro la pagina.
export function nudgeRect(rect, [dx, dy], resize, pixels, minimum, [width, height]) {
  let [x1, y1, x2, y2] = rect;
  if (resize) {
    x2 = Math.min(width, Math.max(x1 + minimum, x2 + dx * pixels));
    y2 = Math.min(height, Math.max(y1 + minimum, y2 + dy * pixels));
  } else {
    const sx = Math.min(Math.max(dx * pixels, -x1), width - x2);
    const sy = Math.min(Math.max(dy * pixels, -y1), height - y2);
    x1 += sx; x2 += sx; y1 += sy; y2 += sy;
  }
  return [x1, y1, x2, y2];
}

// Rettangolo iniziale: metà larghezza e un quarto dell'altezza della parte visibile, al centro.
export function startRect([left, top, right, bottom], minimum) {
  const w = Math.max(minimum, (right - left) / 2), h = Math.max(minimum, (bottom - top) / 4);
  const cx = (left + right) / 2, cy = (top + bottom) / 2;
  return [cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2];
}

const millimetres = points => Math.round(points * 25.4 / 72);

// Testo dello stato: posizione da sinistra e dall'alto della pagina come la si vede, in mm.
export function describeArea(page, [x1, y1, x2, y2], scale, translate = (it, en) => it) {
  const [x, y, w, h] = [x1, y1, x2 - x1, y2 - y1].map(v => millimetres(v / scale));
  return translate(`Pagina ${page} · ${x} mm da sinistra, ${y} mm dall'alto · ${w} × ${h} mm`,
    `Page ${page} · ${x} mm from left, ${y} mm from top · ${w} × ${h} mm`);
}

function attachStyle(doc) {
  if (doc.getElementById('areaHighlightStyle')) return;
  const link = doc.createElement('link');
  link.rel = 'stylesheet';
  link.id = 'areaHighlightStyle';
  link.href = FRAME_STYLE;
  doc.head.append(link);
}

async function attach(view) {
  const app = view.PDFViewerApplication;
  if (!app) return;
  const doc = view.document;
  attachStyle(doc);
  await app.initializedPromise;
  const container = doc.getElementById('viewerContainer');
  const host = doc.getElementById('editorStrikeOut') || doc.getElementById('editorUnderline') || doc.getElementById('editorHighlight');
  if (!container || !host || doc.getElementById('editorAreaHighlight')) return;

  let uiManager = null, active = false, gesture = null;

  const button = doc.createElement('button');
  button.id = 'editorAreaHighlightButton';
  button.type = 'button';
  button.className = 'toolbarButton';
  button.disabled = true;
  button.title = t('Evidenzia un\'area (trascina sulla pagina, Esc per annullare; da tastiera Invio, poi frecce)', 'Highlight an area (drag on the page, Esc to cancel; with the keyboard press Enter, then arrows)');
  button.setAttribute('aria-pressed', 'false');
  const label = doc.createElement('span');
  label.textContent = t('Evidenzia area', 'Highlight area');
  button.append(label);
  const wrap = doc.createElement('div');
  wrap.id = 'editorAreaHighlight';
  wrap.className = 'toolbarButtonWithContainer';
  wrap.append(button);
  host.after(wrap);

  // Selezione da tastiera: rettangolo focalizzabile, istruzioni e stato accessibile.
  const area = doc.createElement('div');
  area.id = 'areaHighlightKeyboard';
  area.tabIndex = -1;
  // «application»: i lettori di schermo lasciano le frecce al rettangolo.
  area.setAttribute('role', 'application');
  area.setAttribute('aria-describedby', 'areaHighlightHelp');
  const help = doc.createElement('div');
  help.id = 'areaHighlightHint';
  help.hidden = true;
  const instructions = doc.createElement('p');
  instructions.id = 'areaHighlightHelp';
  const status = doc.createElement('p');
  status.id = 'areaHighlightStatus';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  status.setAttribute('aria-atomic', 'true');
  help.append(instructions, status);
  doc.body.append(help);
  let keyboard = null; // { pageIndex, rect: [x1, y1, x2, y2] in punti PDF }

  // Rettangolo di viewport (pixel della pagina mostrata) ↔ punti PDF.
  const toViewport = (viewport, [x1, y1, x2, y2]) => {
    // PDF.js 6 non ha più convertToViewportRectangle: si convertono i due angoli.
    const [a, b] = viewport.convertToViewportPoint(x1, y1), [c, d] = viewport.convertToViewportPoint(x2, y2);
    return [Math.min(a, c), Math.min(b, d), Math.max(a, c), Math.max(b, d)];
  };
  const toPoints = (viewport, [a, b, c, d]) => {
    const [x1, y1] = viewport.convertToPdfPoint(a, b), [x2, y2] = viewport.convertToPdfPoint(c, d);
    return [Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2)];
  };
  const draw = () => {
    if (!keyboard) return;
    const pageView = app.pdfViewer.getPageView(keyboard.pageIndex), div = pageView?.div;
    if (!div?.isConnected || !div.clientWidth) return;
    const k = pageView.viewport.width / div.clientWidth;
    const [a, b, c, d] = toViewport(pageView.viewport, keyboard.rect).map(v => v / k);
    const r = div.getBoundingClientRect(), box = container.getBoundingClientRect();
    const left = r.left - box.left - container.clientLeft + container.scrollLeft + div.clientLeft;
    const top = r.top - box.top - container.clientTop + container.scrollTop + div.clientTop;
    Object.assign(area.style, { left: `${left + a}px`, top: `${top + b}px`, width: `${c - a}px`, height: `${d - b}px` });
    const text = describeArea(keyboard.pageIndex + 1, toViewport(pageView.viewport, keyboard.rect), pageView.viewport.scale, t);
    // Nessun annuncio ripetuto: lo stato cambia solo se cambiano pagina, posizione o dimensioni.
    if (status.textContent !== text) status.textContent = text;
    area.dataset.page = String(keyboard.pageIndex + 1);
    area.dataset.rect = keyboard.rect.map(v => v.toFixed(2)).join(',');
  };
  let drawRequest = 0;
  const redraw = () => { if ((keyboard || gesture) && !drawRequest) drawRequest = view.requestAnimationFrame(() => { drawRequest = 0; draw(); drawDraft(); }); };
  for (const name of ['scalechanging', 'rotationchanging', 'pagerendered', 'updateviewarea']) app.eventBus.on(name, redraw);
  view.addEventListener('resize', redraw);

  const startKeyboard = () => {
    const pageIndex = app.page - 1, pageView = app.pdfViewer.getPageView(pageIndex), div = pageView?.div;
    if (!uiManager || !div?.clientWidth) return false;
    // Parte visibile della pagina corrente, in pixel della pagina mostrata.
    const r = div.getBoundingClientRect(), box = container.getBoundingClientRect();
    const k = pageView.viewport.width / div.clientWidth;
    const ox = r.left + div.clientLeft, oy = r.top + div.clientTop;
    const visible = [Math.max(box.left, ox) - ox, Math.max(box.top, oy) - oy,
      Math.min(box.right, ox + div.clientWidth) - ox, Math.min(box.bottom, oy + div.clientHeight) - oy].map(v => v * k);
    if (visible[2] <= visible[0] || visible[3] <= visible[1]) return false;
    keyboard = { pageIndex, rect: toPoints(pageView.viewport, startRect(visible, MIN_SIZE * pageView.viewport.scale)) };
    // Testi scelti ora, come lo stato: la lingua può cambiare con il PDF già aperto.
    area.setAttribute('aria-roledescription', t('area da evidenziare', 'area to highlight'));
    area.setAttribute('aria-label', t('Area da evidenziare', 'Area to highlight'));
    instructions.textContent = t('Frecce: sposta · Maiusc+frecce: ridimensiona · Alt: passi di 1 punto · Invio: evidenzia · Esc: annulla',
      'Arrows: move · Shift+arrows: resize · Alt: 1-point steps · Enter: highlight · Esc: cancel');
    status.textContent = '';
    help.hidden = false;
    container.append(area);
    draw();
    area.focus({ preventScroll: true });
    return true;
  };
  // Fine della selezione da tastiera: con confirm crea l'annotazione. Lo strumento si spegne;
  // il focus torna al pulsante, se non è già andato altrove (F6, Tab, clic).
  const finishKeyboard = (confirm, restoreFocus = true) => {
    if (!keyboard) return;
    const { pageIndex, rect } = keyboard;
    keyboard = null;
    help.hidden = true;
    status.textContent = '';
    area.remove();
    setActive(false);
    const pageView = app.pdfViewer.getPageView(pageIndex);
    if (confirm && pageView?.viewport) {
      create(pageIndex, pageBox([rect[0], rect[1]], [rect[2], rect[3]], pageView.viewport.viewBox), restoreFocus ? button : null);
    } else if (restoreFocus) button.focus();
  };
  area.addEventListener('focusout', () => {
    // Con un'altra finestra in primo piano il focus resta qui: la proposta non si perde.
    view.setTimeout(() => { if (keyboard && doc.activeElement !== area) finishKeyboard(false, false); });
  });
  area.addEventListener('pointerdown', event => event.stopPropagation());

  const setActive = on => {
    if (active === on) return;
    active = on;
    if (!on) { cancel(); finishKeyboard(false, false); }
    button.classList.toggle('toggled', on);
    button.setAttribute('aria-pressed', String(on));
    container.classList.toggle('areaHighlighting', on);
  };
  // Un Invio tenuto premuto per confermare non riaccende lo strumento quando torna il focus.
  button.addEventListener('keydown', event => { if (event.key === 'Enter' && event.repeat) event.preventDefault(); });
  button.addEventListener('click', event => {
    if (!active && uiManager && uiManager.getMode() !== NONE) {
      // Un solo strumento alla volta: si spegne quello di PDF.js.
      app.eventBus.dispatch('switchannotationeditormode', { source: button, mode: NONE });
    }
    setActive(!active);
    // Attivato da tastiera (o da un lettore di schermo): si propone subito un rettangolo.
    if (active && event.detail === 0) startKeyboard();
  });

  const cancel = () => {
    if (!gesture) return;
    gesture.draft.remove();
    try { gesture.page.releasePointerCapture?.(gesture.pointerId); } catch {}
    gesture = null;
  };

  // Angolo del gesto in punti PDF, dal punto dello schermo e dalla vista della pagina.
  const toPdf = (pageView, clientX, clientY) => {
    const div = pageView.div, r = div.getBoundingClientRect();
    const k = pageView.viewport.width / div.clientWidth;
    return pageView.viewport.convertToPdfPoint((clientX - r.left - div.clientLeft) * k, (clientY - r.top - div.clientTop) * k);
  };
  // Punto di partenza del gesto sullo schermo: resta sul contenuto anche se la vista scorre o cambia zoom.
  const startPoint = ({ pageView, start }) => {
    const div = pageView.div, r = div.getBoundingClientRect(), k = pageView.viewport.width / div.clientWidth;
    const [x, y] = pageView.viewport.convertToViewportPoint(...start);
    return [r.left + div.clientLeft + x / k, r.top + div.clientTop + y / k];
  };

  const create = (pageIndex, box, focusAfter = null) => {
    const make = () => {
      const layer = app.pdfViewer.getPageView(pageIndex)?.annotationEditorLayer?.annotationEditorLayer;
      layer?.createAndAddNewEditor({ x: 0, y: 0 }, false, { boxes: [box], methodOfCreation: 'area' });
      // Si torna allo strumento area, senza evidenziatore di PDF.js attivo.
      setTimeout(() => {
        if (focusAfter) {
          // Tornando allo strumento nessuno, PDF.js ridà il focus alla nuova annotazione con
          // un setTimeout (AnnotationEditor.focus): il pulsante lo riprende subito dopo.
          const back = ({ mode }) => {
            if (mode !== NONE) return;
            app.eventBus.off('annotationeditormodechanged', back);
            setTimeout(() => setTimeout(() => focusAfter.focus()));
          };
          app.eventBus.on('annotationeditormodechanged', back);
        }
        app.eventBus.dispatch('switchannotationeditormode', { source: button, mode: NONE });
      });
    };
    // Mentre la pagina si ridisegna (per esempio dopo aver spento la penna) PDF.js non ha lo
    // strato delle annotazioni e il cambio di strumento fallisce: si aspetta che torni.
    const manager = uiManager, until = Date.now() + 10000;
    const start = () => {
      if (uiManager !== manager) return;
      const layer = app.pdfViewer.getPageView(pageIndex)?.annotationEditorLayer;
      if (!(manager.currentLayer && layer?.annotationEditorLayer) && Date.now() < until) setTimeout(start, 30);
      else if (manager.getMode() === HIGHLIGHT) make();
      else {
        // Come uiManager.switchToMode, che però accetta anche l'avviso di uno spegnimento precedente.
        const ready = ({ mode }) => {
          if (mode !== HIGHLIGHT && Date.now() < until) return;
          app.eventBus.off('annotationeditormodechanged', ready);
          if (mode === HIGHLIGHT) make();
        };
        app.eventBus.on('annotationeditormodechanged', ready);
        app.eventBus.dispatch('showannotationeditorui', { source: button, mode: HIGHLIGHT });
      }
    };
    start();
  };

  container.addEventListener('pointerdown', event => {
    if (!active || !uiManager || event.button !== 0 || gesture) return;
    const page = event.target.closest?.('.page');
    if (!page || event.target.closest('.annotationEditorLayer .editToolbar, a, button, input, select, textarea')) return;
    const pageIndex = Number(page.dataset.pageNumber) - 1;
    const pageView = app.pdfViewer.getPageView(pageIndex);
    if (!pageView?.viewport) return;
    event.preventDefault();
    event.stopPropagation();
    const draft = doc.createElement('div');
    draft.className = 'areaHighlightDraft';
    page.append(draft);
    gesture = { page, pageIndex, pageView, draft, pointerId: event.pointerId, start: toPdf(pageView, event.clientX, event.clientY), cx: event.clientX, cy: event.clientY };
    try { page.setPointerCapture(event.pointerId); } catch {}
    move(event);
  }, true);

  const move = event => {
    if (!gesture || event.pointerId !== gesture.pointerId) return;
    gesture.cx = event.clientX;
    gesture.cy = event.clientY;
    drawDraft();
  };
  const drawDraft = () => {
    if (!gesture) return;
    const { page, draft, cx, cy } = gesture, [x, y] = startPoint(gesture), r = page.getBoundingClientRect();
    if (!draft.isConnected) page.append(draft); // PDF.js svuota la pagina a ogni zoom
    const left = Math.max(0, Math.min(x, cx) - r.left - page.clientLeft);
    const top = Math.max(0, Math.min(y, cy) - r.top - page.clientTop);
    const right = Math.min(page.clientWidth, Math.max(x, cx) - r.left - page.clientLeft);
    const bottom = Math.min(page.clientHeight, Math.max(y, cy) - r.top - page.clientTop);
    Object.assign(draft.style, {
      left: `${left}px`, top: `${top}px`, // già dentro il bordo della pagina
      width: `${Math.max(0, right - left)}px`, height: `${Math.max(0, bottom - top)}px`,
    });
  };
  container.addEventListener('pointermove', event => { if (gesture) { event.preventDefault(); move(event); } }, true);
  container.addEventListener('pointerup', event => {
    if (!gesture || event.pointerId !== gesture.pointerId) return;
    event.preventDefault();
    event.stopPropagation();
    move(event);
    const { pageIndex, pageView, start, cx, cy } = gesture, [x, y] = startPoint(gesture);
    cancel();
    if (Math.abs(cx - x) < MIN_DRAG || Math.abs(cy - y) < MIN_DRAG) return;
    const box = pageBox(start, toPdf(pageView, cx, cy), pageView.viewport.viewBox);
    if (box.width > 0 && box.height > 0) create(pageIndex, box);
  }, true);
  container.addEventListener('pointercancel', event => { if (gesture?.pointerId === event.pointerId) cancel(); }, true);
  // Nessun clic residuo dopo il gesto (PDF.js lo leggerebbe come clic sulla pagina).
  container.addEventListener('click', event => { if (active) event.stopPropagation(); }, true);
  view.addEventListener('keydown', event => {
    // Nel nome di un segnalibro i tasti sono del campo.
    if (!active || event.target.closest?.('#bookmarksView input')) return;
    if (keyboard && event.target === area) {
      const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
      if (event.key !== 'Escape' && event.key !== 'Enter' && !step) return; // F6, zoom, rotazione…
      if (event.ctrlKey || event.metaKey) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'Escape') finishKeyboard(false);
      else if (event.key === 'Enter') { if (!event.repeat) finishKeyboard(true); }
      else {
        const pageView = app.pdfViewer.getPageView(keyboard.pageIndex), viewport = pageView.viewport;
        const pixels = (event.altKey ? FINE_STEP : STEP) * viewport.scale;
        const rect = nudgeRect(toViewport(viewport, keyboard.rect), step, event.shiftKey, pixels, MIN_SIZE * viewport.scale, [viewport.width, viewport.height]);
        keyboard.rect = toPoints(viewport, rect);
        draw();
        area.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
      return;
    }
    // Strumento attivo e focus nel documento (non in un campo o un pulsante): Invio propone
    // il rettangolo, anche se lo strumento è stato acceso con il mouse.
    if (event.key === 'Enter' && !gesture && !keyboard && (event.target === container || container.contains(event.target)) &&
        !event.target.closest?.('a, button, input, select, textarea, [contenteditable], .annotationEditorLayer')) {
      if (startKeyboard()) { event.preventDefault(); event.stopPropagation(); }
      return;
    }
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    if (gesture) cancel();
    else setActive(false);
  }, true);

  app.eventBus.on('annotationeditoruimanager', ({ uiManager: manager }) => {
    uiManager = manager;
    button.disabled = false;
  });
  // Un altro strumento scelto dall'utente spegne quello dell'area. Non si usa
  // «annotationeditormodechanged»: PDF.js cambia strumento anche da solo, per esempio
  // accendendo l'evidenziatore quando Ripristina riporta un'area.
  // Anche PDF.js simula clic sui pulsanti per cambiare strumento: contano solo quelli veri.
  doc.getElementById('editorModeButtons')?.addEventListener('click', event => {
    if (!event.isTrusted) return;
    const tool = event.target.closest?.('button.toolbarButton');
    if (tool && tool !== button && !tool.closest('#historyButtons') && /^editor\w+Button$/.test(tool.id)) setActive(false);
  }, true);
}

if (typeof document !== 'undefined') {
  document.addEventListener('webviewerloaded', event => attach(event.detail.source));
}
