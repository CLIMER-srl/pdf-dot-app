import { t } from './language.js';
// Forme geometriche: freccia, cerchio (ellisse), rettangolo e poligono. Non modifica web/vendor.
//
// Ogni forma diventa un tratto della penna di PDF.js (InkEditor) costruito con segmenti e
// curve esatti: colore, spessore e opacità sono quelli della penna (anche quelli ricordati da
// annotation-style.js), la creazione è un solo passo di Annulla/Ripristina (undo-redo.js) e
// il recupero delle bozze resta quello dell'app. Al salvataggio l'annotazione Ink viene
// riscritta come annotazione standard: Line con punta aperta (/L, /LE), Circle, Square o
// Polygon (/Vertices), con l'aspetto (AP) disegnato da PDF.js e le stesse coordinate della pagina.
//
// Gesti: freccia, cerchio e rettangolo si disegnano trascinando (Maiusc: angoli di 15°,
// cerchio e quadrato). Il poligono si costruisce con un clic per vertice e si chiude con un
// clic sul primo vertice, un doppio clic o Invio (almeno tre vertici); Backspace toglie
// l'ultimo vertice. Esc annulla il gesto in corso; senza gesto spegne lo strumento.
// Funziona con mouse, penna e tocco (Pointer Events).
//
// Agganci a PDF.js 6.5: eventi «annotationeditoruimanager», «switchannotationeditormode»;
// uiManager.registerEditorTypes; AnnotationEditorLayer.deserialize e addOrRebuild con
// i dati di InkEditor (paths.lines/points, rect, rotation); InkEditor._defaultDrawingOptions,
// InkEditor.prototype.serialize (paths.points → /InkList) e InkEditor.deserialize;
// pdfViewer.getPageView (viewport.convertToPdfPoint e convertToViewportPoint); eventi
// «scalechanging», «rotationchanging», «pagerendered»; PDFDocumentProxy.saveDocument
// (nell'aggiornamento incrementale nomi e numeri sono in chiaro, anche nei PDF cifrati).

const FRAME_STYLE = typeof document === 'undefined' ? '' : new URL('shapes-frame.css', import.meta.url).href;
const INK = 15; // AnnotationEditorType.INK di PDF.js 6.5
const SAVE_PATCHED = Symbol('shapesSave');
const SERIALIZE_PATCHED = Symbol('shapesSerialize');
const SHAPE = Symbol('shapeKind');
export const MIN_DRAG = 4; // pixel
export const CLOSE_DISTANCE = 10; // pixel dal primo vertice per chiudere il poligono
const DOUBLE_CLICK = 500; // millisecondi

export const KINDS = {
  arrow: { subtype: 'Line', get label() { return t('Freccia', 'Arrow'); }, get hint() { return t('Freccia: trascina dal punto di partenza alla punta · Maiusc per angoli di 15° · Esc annulla', 'Arrow · Drag from tail to tip · Shift for 15° steps · Esc to cancel'); } },
  ellipse: { subtype: 'Circle', get label() { return t('Cerchio', 'Circle'); }, get hint() { return t('Cerchio: trascina per disegnare · Maiusc per un cerchio perfetto · Esc annulla', 'Circle · Drag to draw · Shift for a perfect circle · Esc to cancel'); } },
  rectangle: { subtype: 'Square', get label() { return t('Rettangolo', 'Rectangle'); }, get hint() { return t('Rettangolo: trascina per disegnare · Maiusc per un quadrato · Esc annulla', 'Rectangle · Drag to draw · Shift for a square · Esc to cancel'); } },
  polygon: { subtype: 'Polygon', get label() { return t('Poligono', 'Polygon'); }, get hint() { return t('Poligono: un clic per vertice · chiudi con un clic sul primo vertice, doppio clic o Invio · Backspace toglie l\'ultimo · Esc annulla', 'Polygon · Click to add a vertex · Click the first vertex, double-click or press Enter to finish · Backspace to undo · Esc to cancel'); } },
};

// Contrassegno: una lista di numeri in più in fondo a /InkList. In un PDF cifrato le stringhe
// non si riconoscono, i numeri sì. La riscrittura toglie tutta la /InkList, e la lunghezza del
// contrassegno basta per le voci nuove: le posizioni della tabella xref restano valide.
const MARK = -790416253;
export const marker = kind => [MARK, Object.keys(KINDS).indexOf(kind), 0, 0, 0, 0];

// Punta aperta della freccia: due segmenti che partono dalla punta, a ±25° dall'asta.
export function arrowHead([x1, y1], [x2, y2], thickness) {
  const length = Math.hypot(x2 - x1, y2 - y1);
  const size = Math.min(Math.max(8, thickness * 4), length * 0.45);
  const angle = Math.atan2(y2 - y1, x2 - x1), spread = Math.PI * 25 / 180;
  const side = a => [x2 - size * Math.cos(angle + a), y2 - size * Math.sin(angle + a)];
  return [side(spread), [x2, y2], side(-spread)];
}

// Segmenti diritti nel formato di InkDrawOutline: [NaN×4, x0, y0, (c1, c2, punto)…].
function straight(points) {
  const line = [NaN, NaN, NaN, NaN, ...points[0]];
  for (let i = 1; i < points.length; i++) line.push(...points[i - 1], ...points[i], ...points[i]);
  return line;
}

// Ellisse inscritta nel rettangolo, con quattro curve di Bézier.
function ellipse([x1, y1], [x2, y2]) {
  const cx = (x1 + x2) / 2, cy = (y1 + y2) / 2, rx = Math.abs(x2 - x1) / 2, ry = Math.abs(y2 - y1) / 2;
  const k = 0.5522847498, kx = k * rx, ky = k * ry;
  const line = [NaN, NaN, NaN, NaN, cx + rx, cy,
    cx + rx, cy + ky, cx + kx, cy + ry, cx, cy + ry,
    cx - kx, cy + ry, cx - rx, cy + ky, cx - rx, cy,
    cx - rx, cy - ky, cx - kx, cy - ry, cx, cy - ry,
    cx + kx, cy - ry, cx + rx, cy - ky, cx + rx, cy];
  return { line, points: [[cx + rx, cy], [cx, cy + ry], [cx - rx, cy], [cx, cy - ry], [cx + rx, cy]] };
}

// Tracciati di InkEditor (punti PDF della pagina) per una forma: lines (con le curve),
// points (InkList) e rect (riquadro con metà spessore di margine).
export function shapePaths(kind, vertices, thickness) {
  let lines, points;
  if (kind === 'arrow') {
    const head = arrowHead(vertices[0], vertices[1], thickness);
    points = [[vertices[0], vertices[1]], head];
    lines = points.map(straight);
  } else if (kind === 'rectangle') {
    const [[x1, y1], [x2, y2]] = vertices;
    points = [[[x1, y1], [x2, y1], [x2, y2], [x1, y2], [x1, y1]]];
    lines = points.map(straight);
  } else if (kind === 'ellipse') {
    const e = ellipse(vertices[0], vertices[1]);
    points = [e.points];
    lines = [e.line];
  } else if (kind === 'polygon') {
    points = [[...vertices, vertices[0]]];
    lines = points.map(straight);
  } else {
    throw new Error('forma sconosciuta: ' + kind);
  }
  const flat = points.flat();
  const half = thickness / 2;
  const rect = [
    Math.min(...flat.map(p => p[0])) - half, Math.min(...flat.map(p => p[1])) - half,
    Math.max(...flat.map(p => p[0])) + half, Math.max(...flat.map(p => p[1])) + half,
  ];
  return {
    lines: lines.map(line => new Float32Array(line)),
    points: points.map(list => new Float32Array(list.flat())),
    rect,
  };
}

// Vincoli con Maiusc, in pixel dello schermo: angoli di 15° per la freccia, lati uguali
// per cerchio e rettangolo.
export function constrain(kind, [x1, y1], [x2, y2]) {
  const dx = x2 - x1, dy = y2 - y1;
  if (kind === 'arrow') {
    const length = Math.hypot(dx, dy), step = Math.PI / 12;
    const angle = Math.round(Math.atan2(dy, dx) / step) * step;
    return [x1 + length * Math.cos(angle), y1 + length * Math.sin(angle)];
  }
  const side = Math.max(Math.abs(dx), Math.abs(dy));
  return [x1 + Math.sign(dx || 1) * side, y1 + Math.sign(dy || 1) * side];
}

// Accorcia lo spostamento da «from» a «to» finché entra nel riquadro, senza cambiarne la direzione.
export function shorten([x1, y1], [x2, y2], [left, top, right, bottom]) {
  const dx = x2 - x1, dy = y2 - y1;
  // Lungo un bordo lo spostamento trasversale non è zero esatto (sin di 180°): non deve annullare la forma.
  const room = (d, from, min, max) => Math.abs(d) > 1e-6 ? ((d > 0 ? max : min) - from) / d : 1;
  const k = Math.max(0, Math.min(1, room(dx, x1, left, right), room(dy, y1, top, bottom)));
  return [x1 + dx * k, y1 + dy * k];
}

// Fine di un oggetto PDF a partire da «<<»: indice dopo il «>>» corrispondente.
function dictEnd(text, start) {
  let depth = 0;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (c === '(') {
      let level = 1;
      for (i++; i < text.length && level; i++) {
        if (text[i] === '\\') i++;
        else if (text[i] === '(') level++;
        else if (text[i] === ')') level--;
      }
      i--;
    } else if (c === '<' && text[i + 1] === '<') { depth++; i++; }
    else if (c === '>' && text[i + 1] === '>') { depth--; i++; if (!depth) return i + 1; }
    else if (c === '<') i = text.indexOf('>', i);
  }
  return -1;
}

// Liste di numeri di «/InkList [[…] […]]», come testo (le cifre restano quelle di PDF.js).
function inkLists(source) {
  return [...source.matchAll(/\[([^\[\]]*)\]/g)].map(m => m[1].trim().split(/\s+/));
}

const entries = (kind, lists) => {
  if (kind === 'arrow') return ` /L [${lists[0].slice(0, 4).join(' ')}] /LE [/None /OpenArrow]`;
  if (kind === 'polygon') return ` /Vertices [${lists[0].slice(0, -2).join(' ')}]`;
  return '';
};

// Riscrive le annotazioni Ink marcate come forme nel PDF salvato da PDF.js. Ogni dizionario
// mantiene la sua lunghezza (spazi in coda), quindi la tabella xref resta valida.
export function reshape(bytes) {
  const text = new TextDecoder('latin1').decode(bytes);
  if (!text.includes(`[${MARK} `)) return bytes;
  const out = new Uint8Array(bytes);
  for (const match of text.matchAll(new RegExp(`\\[${MARK} (\\d)[ 0]*\\]`, 'g'))) {
    const kind = Object.keys(KINDS)[match[1]];
    if (!kind) continue;
    const objStart = text.lastIndexOf(' obj', match.index);
    const start = text.indexOf('<<', objStart);
    const end = start === -1 ? -1 : dictEnd(text, start);
    if (objStart === -1 || end < match.index) continue;
    // Un carattere per byte: «latin1» di TextDecoder è windows-1252 e rovinerebbe le stringhe
    // binarie (cifrate o UTF-16) riscritte qui sotto.
    const dict = Array.from(bytes.subarray(start, end), byte => String.fromCharCode(byte)).join('');
    const ink = dict.match(/\/InkList \[(?:\s*\[[^\]]*\])*\s*\] ?/);
    if (!ink || !/\/Subtype \/Ink\b/.test(dict)) continue;
    const lists = inkLists(ink[0]);
    if (!lists.length || lists[0].length < (kind === 'polygon' ? 8 : 4)) continue;
    let body = dict.replace(ink[0], '')
      .replace(/\/Subtype \/Ink\b/, `/Subtype /${KINDS[kind].subtype}${entries(kind, lists)}`);
    if (body.length > dict.length) continue; // non dovrebbe accadere: resta un'annotazione Ink valida
    body = body.slice(0, -2) + ' '.repeat(dict.length - body.length) + '>>';
    for (let i = 0; i < body.length; i++) out[start + i] = body.charCodeAt(i);
  }
  return out;
}

function patchSave(pdfDocument) {
  const proto = Object.getPrototypeOf(pdfDocument);
  if (proto[SAVE_PATCHED]) return;
  proto[SAVE_PATCHED] = true;
  const { saveDocument } = proto;
  proto.saveDocument = async function (...args) {
    return reshape(await saveDocument.apply(this, args));
  };
}

function patchEditor(InkEditor) {
  const proto = InkEditor?.prototype;
  if (!proto || proto[SERIALIZE_PATCHED]) return;
  proto[SERIALIZE_PATCHED] = true;
  const { serialize } = proto, { deserialize } = InkEditor;
  proto.serialize = function (isForCopying = false) {
    const data = serialize.call(this, isForCopying);
    if (!this[SHAPE] || !data?.paths) return data;
    // Negli appunti va il tipo della forma, nel PDF il contrassegno.
    if (isForCopying) data.readerShape = this[SHAPE];
    else data.paths.points = [...data.paths.points, marker(this[SHAPE])];
    return data;
  };
  InkEditor.deserialize = async function (data, ...args) {
    const editor = await deserialize.call(this, data, ...args);
    if (editor && Object.hasOwn(KINDS, data.readerShape ?? '')) editor[SHAPE] = data.readerShape;
    return editor;
  };
}

const rgb = hex => /^#[0-9a-f]{6}$/i.test(hex || '') ? hex.slice(1).match(/../g).map(h => parseInt(h, 16)) : [0, 0, 0];

function attachStyle(doc) {
  if (doc.getElementById('shapesStyle')) return;
  const link = doc.createElement('link');
  link.rel = 'stylesheet';
  link.id = 'shapesStyle';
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
  const host = doc.getElementById('editorInk');
  if (!container || !host || doc.getElementById('editorShapes')) return;

  let uiManager = null, InkEditor = null, kind = null, active = false, gesture = null, closed = null;
  const NS = 'http://www.w3.org/2000/svg';

  // Pulsante con menu delle quattro forme, dopo la penna.
  const wrap = doc.createElement('div');
  wrap.id = 'editorShapes';
  wrap.className = 'toolbarButtonWithContainer';
  const button = doc.createElement('button');
  button.id = 'editorShapesButton';
  button.type = 'button';
  button.className = 'toolbarButton';
  button.disabled = true;
  button.title = t('Forme: freccia, cerchio, rettangolo, poligono (la forma attiva, scelta di nuovo, spegne lo strumento)', 'Shapes (arrow, circle, rectangle, polygon). Select the active shape again to exit.');
  button.setAttribute('aria-haspopup', 'true');
  button.setAttribute('aria-expanded', 'false');
  button.setAttribute('aria-controls', 'editorShapesMenu');
  button.setAttribute('aria-pressed', 'false');
  const buttonLabel = doc.createElement('span');
  buttonLabel.textContent = t('Forme', 'Shapes');
  button.append(buttonLabel);
  const menu = doc.createElement('div');
  menu.id = 'editorShapesMenu';
  menu.className = 'editorParamsToolbar hidden doorHangerRight';
  menu.setAttribute('role', 'menu');
  const list = doc.createElement('div');
  list.className = 'editorParamsToolbarContainer';
  const choices = {};
  for (const [name, { label }] of Object.entries(KINDS)) {
    const choice = doc.createElement('button');
    choice.type = 'button';
    choice.className = 'shapeChoice';
    choice.id = 'editorShape-' + name;
    choice.dataset.kind = name;
    choice.setAttribute('role', 'menuitemradio');
    choice.setAttribute('aria-checked', 'false');
    choice.textContent = label;
    // La forma già attiva, scelta di nuovo, spegne lo strumento.
    choice.addEventListener('click', () => {
      if (active && kind === name) setActive(false);
      else choose(name);
      closeMenu();
    });
    choices[name] = choice;
    list.append(choice);
  }
  menu.append(list);
  wrap.append(button, menu);
  host.after(wrap);

  const hint = doc.createElement('div');
  hint.id = 'shapeHint';
  hint.className = 'hidden';
  hint.setAttribute('role', 'status');
  container.parentElement.append(hint);

  // Il suggerimento resta nascosto mentre il menu è aperto (lo coprirebbe).
  const openMenu = () => {
    menu.classList.remove('hidden');
    hint.classList.add('hidden');
    button.setAttribute('aria-expanded', 'true');
    (choices[kind] || choices.arrow).focus();
  };
  const closeMenu = () => {
    menu.classList.add('hidden');
    hint.classList.toggle('hidden', !active);
    button.setAttribute('aria-expanded', 'false');
  };
  const setActive = on => {
    if (!on) cancel();
    active = on;
    button.classList.toggle('toggled', on);
    button.setAttribute('aria-pressed', String(on));
    button.dataset.kind = kind || '';
    container.classList.toggle('shapeDrawing', on);
    for (const [name, choice] of Object.entries(choices)) choice.setAttribute('aria-checked', String(on && name === kind));
    hint.textContent = on ? KINDS[kind].hint : '';
    hint.classList.toggle('hidden', !on);
  };
  const choose = name => {
    // Un solo strumento alla volta: si spegne quello di PDF.js.
    if (uiManager && uiManager.getMode() !== 0) app.eventBus.dispatch('switchannotationeditormode', { source: button, mode: 0 });
    kind = name;
    setActive(true);
  };
  button.addEventListener('click', () => {
    if (!menu.classList.contains('hidden')) closeMenu();
    else openMenu();
  });
  doc.addEventListener('pointerdown', event => {
    if (!menu.classList.contains('hidden') && !wrap.contains(event.target)) closeMenu();
  }, true);
  // Un altro strumento scelto dall'utente spegne le forme (contano solo i clic veri: PDF.js
  // simula clic sui propri pulsanti quando cambia strumento da solo).
  doc.getElementById('editorModeButtons')?.addEventListener('click', event => {
    if (!event.isTrusted) return;
    const tool = event.target.closest?.('button.toolbarButton');
    if (tool && !wrap.contains(tool) && !tool.closest('#historyButtons') && /^editor\w+Button$/.test(tool.id)) {
      closeMenu();
      setActive(false);
    }
  }, true);

  // Stile corrente della penna.
  const style = () => {
    const options = InkEditor?._defaultDrawingOptions;
    return {
      color: rgb(options?.stroke),
      thickness: Number(options?.['stroke-width']) || 1,
      opacity: Number(options?.['stroke-opacity'] ?? 1),
    };
  };

  // Coordinate: pixel della pagina (riquadro interno del div) e punti PDF.
  const local = (page, clientX, clientY) => {
    const r = page.getBoundingClientRect();
    return [clientX - r.left - page.clientLeft, clientY - r.top - page.clientTop];
  };
  const toPdf = (pageView, [x, y]) => {
    const k = pageView.viewport.width / pageView.div.clientWidth;
    return pageView.viewport.convertToPdfPoint(x * k, y * k);
  };
  const toPage = (pageView, [x, y]) => {
    const k = pageView.viewport.width / pageView.div.clientWidth;
    return pageView.viewport.convertToViewportPoint(x, y).map(v => v / k);
  };
  // Parte della pagina in cui un punto lascia visibile tutto lo spessore del tratto.
  const inner = pageView => {
    const { clientWidth, clientHeight } = pageView.div;
    const m = style().thickness * pageView.viewport.scale * clientWidth / pageView.viewport.width / 2 + 1;
    return [m, m, clientWidth - m, clientHeight - m];
  };
  const clamp = (pageView, [x, y]) => {
    const [left, top, right, bottom] = inner(pageView);
    return [Math.min(Math.max(x, left), right), Math.min(Math.max(y, top), bottom)];
  };

  const preview = () => {
    const { svg, path, pageView } = gesture;
    const points = gesture.points.map(p => toPage(pageView, p)), current = toPage(pageView, gesture.current);
    const { thickness, color, opacity } = style();
    const k = pageView.viewport.width / pageView.div.clientWidth;
    path.setAttribute('stroke', `rgb(${color.join(' ')})`);
    path.setAttribute('stroke-opacity', String(opacity));
    path.setAttribute('stroke-width', String(thickness * pageView.viewport.scale / k));
    const all = [...points, current];
    let d = '';
    if (gesture.kind === 'polygon') {
      d = 'M' + all.map(p => p.join(' ')).join(' L');
      // Il lato di chiusura, tratteggiato, e il primo vertice che si ingrandisce quando un clic
      // chiuderebbe il poligono.
      const closable = points.length >= 3, near = Math.hypot(current[0] - points[0][0], current[1] - points[0][1]) <= CLOSE_DISTANCE;
      svg.querySelector('.closing').setAttribute('d', points.length >= 2 ? `M${current.join(' ')} L${points[0].join(' ')}` : '');
      const dot = svg.querySelector('circle');
      dot.setAttribute('cx', points[0][0]);
      dot.setAttribute('cy', points[0][1]);
      dot.setAttribute('r', closable && near ? '7' : '4');
      svg.classList.toggle('closable', closable);
    } else {
      const [[x1, y1], [x2, y2]] = all;
      if (gesture.kind === 'rectangle') d = `M${x1} ${y1} H${x2} V${y2} H${x1} Z`;
      else if (gesture.kind === 'ellipse') {
        const rx = Math.abs(x2 - x1) / 2, ry = Math.abs(y2 - y1) / 2, cx = (x1 + x2) / 2, cy = (y1 + y2) / 2;
        d = `M${cx + rx} ${cy} A${rx} ${ry} 0 1 0 ${cx - rx} ${cy} A${rx} ${ry} 0 1 0 ${cx + rx} ${cy}`;
      } else {
        const [l, tip, r] = arrowHead([x1, y1], [x2, y2], thickness * pageView.viewport.scale / k);
        d = `M${x1} ${y1} L${x2} ${y2} M${l.join(' ')} L${tip.join(' ')} L${r.join(' ')}`;
      }
    }
    path.setAttribute('d', d);
  };

  const begin = (event, page) => {
    const pageIndex = Number(page.dataset.pageNumber) - 1;
    const pageView = app.pdfViewer.getPageView(pageIndex);
    if (!pageView?.viewport || !pageView.annotationEditorLayer?.annotationEditorLayer) return false;
    const svg = doc.createElementNS(NS, 'svg');
    svg.classList.add('shapePreview');
    const path = doc.createElementNS(NS, 'path');
    svg.append(path);
    // Punti PDF: zoom e rotazione possono cambiare a gesto in corso.
    const point = toPdf(pageView, clamp(pageView, local(page, event.clientX, event.clientY)));
    if (kind === 'polygon') {
      const closing = doc.createElementNS(NS, 'path');
      closing.classList.add('closing');
      svg.append(closing);
      svg.append(doc.createElementNS(NS, 'circle'));
    }
    page.append(svg);
    gesture = { kind, page, pageIndex, pageView, svg, path, pointerId: event.pointerId, points: [point], current: point };
    preview();
    return true;
  };
  const cancel = () => {
    gesture?.svg.remove();
    gesture = null;
  };
  // PDF.js svuota la pagina quando la ridisegna: l'anteprima torna al suo posto.
  const redraw = () => {
    if (!gesture) return;
    if (!gesture.svg.isConnected) gesture.page.append(gesture.svg);
    preview();
  };
  for (const name of ['scalechanging', 'rotationchanging', 'pagerendered']) app.eventBus.on(name, redraw);

  // Crea l'editor della penna con la forma.
  const finish = async () => {
    const { kind: shape, pageIndex, pageView, points, current } = gesture;
    const vertices = shape === 'polygon' ? points : [points[0], current];
    cancel();
    const { color, thickness, opacity } = style();
    const layer = pageView.annotationEditorLayer?.annotationEditorLayer;
    if (!layer || !uiManager) return;
    const { lines, points: inkPoints, rect } = shapePaths(shape, vertices, thickness);
    const editor = await layer.deserialize({
      annotationType: INK, color, thickness, opacity,
      paths: { lines, points: inkPoints }, rect,
      rotation: layer.viewport.rotation, pageIndex, readerShape: shape,
    });
    if (!editor) return;
    // Alla prima aggiunta PDF.js registra da solo il passo di Annulla/Ripristina
    // (DrawingEditor.onceAdded → addUndoableEditor): uno solo per forma.
    layer.addOrRebuild(editor);
  };

  const distance = (a, b) => {
    const [[x1, y1], [x2, y2]] = [a, b].map(p => toPage(gesture.pageView, p));
    return [x2 - x1, y2 - y1]; // pixel
  };
  const far = (a, b) => distance(a, b).some(d => Math.abs(d) >= MIN_DRAG);
  const track = event => {
    const { pageView } = gesture;
    let point = local(gesture.page, event.clientX, event.clientY);
    // Il trascinamento può uscire dalla pagina, la forma no. Con Maiusc si accorcia la distanza.
    if (event.shiftKey && gesture.kind !== 'polygon') {
      const from = toPage(pageView, gesture.points[0]);
      point = shorten(from, constrain(gesture.kind, from, point), inner(pageView));
    } else point = clamp(pageView, point);
    gesture.current = toPdf(pageView, point);
    preview();
  };

  container.addEventListener('pointerdown', event => {
    // Il secondo dito (isPrimary falso) non disegna.
    if (!active || !uiManager || event.isPrimary === false || (event.button !== 0 && event.pointerType === 'mouse')) return;
    // Seconda pressione del doppio clic che ha appena chiuso un poligono: non ne comincia un altro.
    // (In pointerdown event.detail non conta i clic su tutti i motori.)
    const again = closed && event.timeStamp - closed.timeStamp < DOUBLE_CLICK
      && Math.hypot(event.clientX - closed.clientX, event.clientY - closed.clientY) <= CLOSE_DISTANCE;
    closed = null;
    if (again) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    const page = event.target.closest?.('.page');
    if (gesture) {
      event.preventDefault();
      event.stopPropagation();
      if (gesture.kind !== 'polygon' || page !== gesture.page) return;
      // Poligono: nuovo vertice, oppure chiusura sul primo vertice.
      gesture.pointerId = event.pointerId;
      track(event);
      const { points, current } = gesture;
      if (points.length >= 3 && Math.hypot(...distance(current, points[0])) <= CLOSE_DISTANCE) {
        closed = event;
        finish();
      } else if (far(current, points.at(-1))) { points.push(current); preview(); }
      return;
    }
    if (!page || event.target.closest('a, button, input, select, textarea')) return;
    if (!begin(event, page)) return;
    event.preventDefault();
    event.stopPropagation();
    if (gesture.kind !== 'polygon') try { page.setPointerCapture(event.pointerId); } catch {}
  }, true);
  container.addEventListener('pointermove', event => {
    if (!gesture || (gesture.kind !== 'polygon' && event.pointerId !== gesture.pointerId)) return;
    event.preventDefault();
    track(event);
  }, true);
  container.addEventListener('pointerup', event => {
    if (!gesture || gesture.kind === 'polygon' || event.pointerId !== gesture.pointerId) return;
    event.preventDefault();
    event.stopPropagation();
    track(event);
    if (far(gesture.points[0], gesture.current)) finish();
    else cancel();
  }, true);
  container.addEventListener('pointercancel', event => {
    if (gesture && gesture.kind !== 'polygon' && event.pointerId === gesture.pointerId) cancel();
  }, true);
  container.addEventListener('dblclick', event => {
    if (!active) return;
    event.preventDefault();
    event.stopPropagation();
    if (gesture?.kind === 'polygon' && gesture.points.length >= 3) finish();
  }, true);
  // Nessun clic residuo dopo il gesto (PDF.js lo leggerebbe come clic sulla pagina).
  container.addEventListener('click', event => { if (active) event.stopPropagation(); }, true);
  view.addEventListener('keydown', event => {
    if (!menu.classList.contains('hidden') && event.key === 'Escape') {
      event.preventDefault();
      closeMenu();
      button.focus();
      return;
    }
    // Nel nome di un segnalibro i tasti sono del campo.
    if (!active || event.target.closest?.('#bookmarksView input')) return;
    const polygon = gesture?.kind === 'polygon';
    if (event.key === 'Escape') {
      if (gesture) cancel();
      else setActive(false);
    } else if (polygon && event.key === 'Enter' && gesture.points.length >= 3) {
      finish();
    } else if (polygon && event.key === 'Backspace') {
      gesture.points.pop();
      if (!gesture.points.length) cancel();
      else preview();
    } else return;
    event.preventDefault();
    event.stopPropagation();
  }, true);

  app.eventBus.on('annotationeditoruimanager', ({ uiManager: manager }) => {
    uiManager = manager;
    const register = manager.registerEditorTypes;
    manager.registerEditorTypes = function (types) {
      InkEditor = [...types].find(type => type._type === 'ink') || null;
      patchEditor(InkEditor);
      return register.call(this, types);
    };
    button.disabled = false;
    if (app.pdfDocument) patchSave(app.pdfDocument);
  });
  app.eventBus.on('documentloaded', () => { if (app.pdfDocument) patchSave(app.pdfDocument); });
}

if (typeof document !== 'undefined') {
  document.addEventListener('webviewerloaded', event => attach(event.detail.source));
}
