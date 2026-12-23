import { t } from './language.js';
// Sottolineatura e testo barrato del testo selezionato, senza modificare web/vendor.
//
// PDF.js 6.5 crea dalle selezioni solo evidenziazioni, e il suo worker sa scrivere nel PDF
// solo i tipi FreeText, Highlight, Ink e Stamp. Questo modulo riusa l'evidenziatore:
// - i riquadri della selezione, uno per riga, diventano segmenti sottili sotto il testo o
//   a metà altezza, nel verso del testo: anche su pagine ruotate e con testo ruotato;
// - l'annotazione è un editor di evidenziazione di PDF.js con quei segmenti: selezione,
//   cancellazione, colore, Annulla/Ripristina (undo-redo.js), bozze e stampa restano di PDF.js;
// - al salvataggio i QuadPoints tornano quelli delle righe di testo e il sottotipo diventa
//   Underline o StrikeOut. L'aspetto (/AP) disegna i segmenti, per tutti i lettori.
// Comandi: due pulsanti nella barra mobile che compare sulla selezione, accanto a
// «Evidenzia», e due nella barra del visualizzatore, attivi quando c'è testo selezionato.
//
// Agganci a PDF.js 6.5: l'evento «annotationeditoruimanager», uiManager.registerEditorTypes,
// uiManager.highlightSelection e getSelectionBoxes, AnnotationEditorLayer
// .createAndAddNewEditor (parametro drawingOptions), HighlightEditor.serialize,
// getDefaultDrawingOptions, pageTranslation, pageDimensions, PDFDocumentProxy.saveDocument.

const FRAME_STYLE = typeof document === 'undefined' ? '' : new URL('markup-frame.css', import.meta.url).href;
const PATCHED = Symbol('markup');
const MARK = Symbol('markupKind');

export const KINDS = {
  underline: { subtype: 'Underline', get label() { return t('Sottolinea', 'Underline'); }, color: '#1f5fd6', at: 0.84 },
  strikeout: { subtype: 'StrikeOut', get label() { return t('Barra', 'Strike through'); }, color: '#d42a2a', at: 0.5 },
};
const THICKNESS = 0.075; // spessore del segmento, frazione dell'altezza della riga
// Contrassegno per il salvataggio: otto numeri in più in fondo a /QuadPoints, poi tolti. In un
// PDF cifrato le stringhe (come l'autore /T) non si riconoscono, i numeri sì.
const NUMBER = -790416257;
export const tag = kind => [NUMBER, Object.keys(KINDS).indexOf(kind), 0, 0, 0, 0, 0, 0];

// Segmento di una riga di testo. box: riquadro normalizzato della pagina non ruotata
// (y verso il basso), angle: verso del testo nella pagina (gradi in senso orario).
// I glifi hanno la parte alta verso: 0 → alto, 90 → destra, 180 → basso, 270 → sinistra.
export function bar({ x, y, width, height }, angle, kind) {
  const at = KINDS[kind].at;
  switch (((Math.round(angle / 90) * 90) % 360 + 360) % 360) {
    case 90: return { x: x + width * (1 - at - THICKNESS / 2), y, width: width * THICKNESS, height };
    case 180: return { x, y: y + height * (1 - at - THICKNESS / 2), width, height: height * THICKNESS };
    case 270: return { x: x + width * (at - THICKNESS / 2), y, width: width * THICKNESS, height };
    default: return { x, y: y + height * (at - THICKNESS / 2), width, height: height * THICKNESS };
  }
}

// QuadPoints di riquadri normalizzati, come HighlightOutline.serializeQuadPoints di PDF.js.
export function quadPoints(boxes, [pageX, pageY], [pageWidth, pageHeight]) {
  const quads = new Float32Array(boxes.length * 8);
  boxes.forEach(({ x, y, width, height }, n) => {
    const i = n * 8, sx = x * pageWidth + pageX, sy = (1 - y) * pageHeight + pageY;
    quads[i] = quads[i + 4] = sx;
    quads[i + 1] = quads[i + 3] = sy;
    quads[i + 2] = quads[i + 6] = sx + width * pageWidth;
    quads[i + 5] = quads[i + 7] = sy - height * pageHeight;
  });
  return quads;
}

// Nel PDF salvato da PDF.js (aggiornamento incrementale, nomi e numeri in chiaro) il sottotipo
// delle annotazioni contrassegnate diventa Underline o StrikeOut e il contrassegno sparisce.
// «Highlight», «Underline» e «StrikeOut» hanno la stessa lunghezza: le posizioni nella
// tabella xref restano valide.
export function retype(bytes) {
  const text = new TextDecoder('latin1').decode(bytes);
  if (!text.includes(` ${NUMBER} `)) return bytes;
  const out = new Uint8Array(bytes);
  const write = (at, value) => { for (let i = 0; i < value.length; i++) out[at + i] = value.charCodeAt(i); };
  for (const kind of Object.keys(KINDS)) {
    const marker = ` ${tag(kind).join(' ')}]`;
    for (let at = text.indexOf(marker); at !== -1; at = text.indexOf(marker, at + 1)) {
      const start = text.lastIndexOf(' obj', at);
      const subtype = text.lastIndexOf('/Subtype /Highlight', at);
      if (subtype === -1 || subtype < start || text.slice(subtype, at).includes('endobj')) continue;
      write(subtype + '/Subtype /'.length, KINDS[kind].subtype);
      write(at, ' '.repeat(marker.length - 1));
    }
  }
  return out;
}

const within = (node, selector) => (node?.nodeType === 1 ? node : node?.parentElement)?.closest(selector);
const textLayerOf = node => within(node, '.textLayer');

// Riquadri della selezione, uno per pezzo di riga, con il verso del testo di ciascuno.
// Stesso sistema di coordinate di uiManager.getSelectionBoxes (pagina non ruotata).
export function selectionLines(doc) {
  const selection = doc.getSelection();
  if (!selection || selection.isCollapsed || !selection.rangeCount) return null;
  const layer = textLayerOf(selection.anchorNode);
  if (!layer) return null;
  for (let i = 0; i < selection.rangeCount; i++) {
    if (!layer.contains(selection.getRangeAt(i).commonAncestorContainer)) return null;
  }
  const { x: lx, y: ly, width: pw, height: ph } = layer.getBoundingClientRect();
  const rotation = Number(layer.getAttribute('data-main-rotation')) || 0;
  const rotate = (x, y, w, h) => {
    switch (rotation) {
      case 90: return { x: (y - ly) / ph, y: 1 - (x + w - lx) / pw, width: h / ph, height: w / pw };
      case 180: return { x: 1 - (x + w - lx) / pw, y: 1 - (y + h - ly) / ph, width: w / pw, height: h / ph };
      case 270: return { x: 1 - (y + h - ly) / ph, y: (x - lx) / pw, width: h / ph, height: w / pw };
      default: return { x: (x - lx) / pw, y: (y - ly) / ph, width: w / pw, height: h / ph };
    }
  };
  const lines = [];
  const piece = doc.createRange();
  for (let i = 0; i < selection.rangeCount; i++) {
    const range = selection.getRangeAt(i);
    if (range.collapsed) continue;
    const root = range.commonAncestorContainer, nodes = [];
    if (root.nodeType === Node.TEXT_NODE) nodes.push(root);
    else for (const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT); walker.nextNode();) nodes.push(walker.currentNode);
    for (const node of nodes) {
      if (!range.intersectsNode(node)) continue;
      piece.selectNodeContents(node);
      if (node === range.startContainer) piece.setStart(node, range.startOffset);
      if (node === range.endContainer) piece.setEnd(node, range.endOffset);
      if (piece.collapsed || !piece.toString().trim()) continue;
      const span = node.parentElement;
      const angle = parseFloat(span?.style.getPropertyValue('--rotate')) || 0;
      for (const r of piece.getClientRects()) {
        if (r.width && r.height) lines.push({ box: rotate(r.x, r.y, r.width, r.height), angle });
      }
    }
  }
  return lines.length ? { layer, lines } : null;
}

function patchEditor(HighlightEditor) {
  const proto = HighlightEditor?.prototype;
  if (!proto || proto[PATCHED]) return;
  proto[PATCHED] = true;
  const { serialize } = proto;
  proto.serialize = function (...args) {
    const data = serialize.apply(this, args);
    const mark = this[MARK];
    if (!mark || !data?.quadPoints || data.deleted) return data;
    const quads = quadPoints(mark.boxes, this.pageTranslation, this.pageDimensions);
    const [x1, y1, x2, y2] = data.rect;
    const xs = quads.filter((_, i) => i % 2 === 0), ys = quads.filter((_, i) => i % 2 === 1);
    data.rect = [Math.min(x1, ...xs), Math.min(y1, ...ys), Math.max(x2, ...xs), Math.max(y2, ...ys)];
    data.quadPoints = [...quads, ...tag(mark.kind)];
    return data;
  };
}

function patchLayer(proto, state) {
  if (proto[PATCHED]) return;
  proto[PATCHED] = true;
  const { createAndAddNewEditor } = proto;
  proto.createAndAddNewEditor = function (event, isCentered, data = {}) {
    const pending = state.pending;
    if (!pending || data.boxes !== pending.bars || !state.HighlightEditor) return createAndAddNewEditor.call(this, event, isCentered, data);
    state.pending = null;
    const drawingOptions = state.HighlightEditor.getDefaultDrawingOptions({ fill: KINDS[pending.kind].color });
    const editor = createAndAddNewEditor.call(this, event, isCentered, { ...data, drawingOptions });
    if (editor) {
      editor[MARK] = { kind: pending.kind, boxes: pending.boxes };
      editor.div?.classList.add('markupEditor', pending.kind);
      editor.div?.setAttribute('aria-roledescription', KINDS[pending.kind].subtype === 'Underline' ? t('Sottolineatura', 'Underline') : t('Testo barrato', 'Strikethrough'));
    }
    if (pending.restore) state.restore();
    return editor;
  };
}

function patchSave(pdfDocument) {
  const proto = Object.getPrototypeOf(pdfDocument);
  if (proto[PATCHED]) return;
  proto[PATCHED] = true;
  const { saveDocument } = proto;
  proto.saveDocument = async function (...args) {
    return retype(await saveDocument.apply(this, args));
  };
}

function attachStyle(doc) {
  if (doc.getElementById('markupStyle')) return;
  const link = doc.createElement('link');
  link.rel = 'stylesheet';
  link.id = 'markupStyle';
  link.href = FRAME_STYLE;
  doc.head.append(link);
}

async function attach(view) {
  const app = view.PDFViewerApplication;
  if (!app) return;
  const doc = view.document;
  attachStyle(doc);
  await app.initializedPromise;
  const state = { uiManager: null, HighlightEditor: null, pending: null };
  state.restore = () => setTimeout(() => app.eventBus.dispatch('switchannotationeditormode', { source: state, mode: 0 }));

  const mark = kind => {
    const { uiManager } = state;
    const found = uiManager && selectionLines(doc);
    if (!found) return false;
    const boxes = found.lines.map(line => line.box);
    const bars = found.lines.map(line => bar(line.box, line.angle, kind));
    // Senza strumento attivo PDF.js accende l'evidenziatore per creare l'editor: dopo lo si
    // spegne, altrimenti la selezione successiva verrebbe evidenziata.
    state.pending = { kind, boxes, bars, restore: uiManager.getMode() === 0 };
    const layer = uiManager.currentLayer || app.pdfViewer.getPageView(0)?.annotationEditorLayer?.annotationEditorLayer;
    if (layer) patchLayer(Object.getPrototypeOf(layer), state);
    // highlightSelection crea l'editor (e se serve attiva l'evidenziatore, come «Evidenzia»):
    // per questa chiamata i riquadri sono i segmenti.
    uiManager.getSelectionBoxes = () => bars;
    try { uiManager.highlightSelection('floating_button'); }
    finally { delete uiManager.getSelectionBoxes; }
    return true;
  };

  // Barra del visualizzatore: due pulsanti dopo l'evidenziatore.
  const tools = {};
  const title = kind => KINDS[kind].label + t(' il testo selezionato', ' selected text');
  const host = doc.getElementById('editorHighlight');
  if (host && !doc.getElementById('editorUnderline')) {
    for (const [kind, id] of [['underline', 'editorUnderline'], ['strikeout', 'editorStrikeOut']]) {
      const b = doc.createElement('button');
      b.id = id + 'Button';
      b.type = 'button';
      b.className = 'toolbarButton';
      b.disabled = true;
      b.title = title(kind);
      const text = doc.createElement('span');
      text.textContent = KINDS[kind].label;
      b.append(text);
      // Il clic non deve togliere la selezione.
      b.addEventListener('pointerdown', event => event.preventDefault());
      b.addEventListener('click', () => mark(kind));
      const wrap = doc.createElement('div');
      wrap.id = id;
      wrap.className = 'toolbarButtonWithContainer';
      wrap.append(b);
      tools[kind] = b;
      host.parentElement.insertBefore(wrap, (tools.underline?.parentElement ?? host).nextSibling);
    }
  }
  const refresh = () => {
    const ready = !!state.uiManager && !!selectionLines(doc);
    // PDF.js lega ogni annotazione a una pagina: con una selezione su più pagine il pulsante
    // resta spento e lo spiega.
    const { anchorNode, focusNode } = doc.getSelection() || {};
    const [from, to] = [anchorNode, focusNode].map(node => within(node, '.page'));
    const across = !ready && from && to && from !== to;
    for (const [kind, b] of Object.entries(tools)) {
      b.disabled = !ready;
      b.title = across ? t('Seleziona il testo di una pagina alla volta: la selezione ne comprende più di una', 'Select text on one page at a time. The selection covers more than one.') : title(kind);
    }
  };
  doc.addEventListener('selectionchange', refresh);

  // Barra mobile della selezione: due pulsanti dopo «Evidenzia».
  const addFloating = toolbar => {
    const buttons = toolbar.querySelector('.buttons');
    if (!buttons || buttons.querySelector('.underlineButton')) return;
    for (const kind of Object.keys(KINDS)) {
      const b = doc.createElement('button');
      b.type = 'button';
      b.className = `basic ${kind}Button`;
      b.title = KINDS[kind].label;
      b.setAttribute('aria-label', KINDS[kind].label);
      b.addEventListener('pointerdown', event => event.preventDefault());
      b.addEventListener('click', event => { event.stopPropagation(); mark(kind); toolbar.remove(); });
      buttons.append(b);
    }
  };
  new view.MutationObserver(records => {
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (node.nodeType === 1 && node.classList.contains('editToolbar') && node.querySelector('.highlightButton')) addFloating(node);
      }
    }
  }).observe(doc.getElementById('viewerContainer') || doc.body, { childList: true, subtree: true });

  app.eventBus.on('annotationeditoruimanager', ({ uiManager }) => {
    state.uiManager = uiManager;
    const register = uiManager.registerEditorTypes;
    uiManager.registerEditorTypes = function (types) {
      state.HighlightEditor = [...types].find(type => type._type === 'highlight') || null;
      patchEditor(state.HighlightEditor);
      return register.call(this, types);
    };
    if (app.pdfDocument) patchSave(app.pdfDocument);
    refresh();
  });
  app.eventBus.on('documentloaded', () => { if (app.pdfDocument) patchSave(app.pdfDocument); });
}

if (typeof document !== 'undefined') {
  document.addEventListener('webviewerloaded', event => attach(event.detail.source));
}
