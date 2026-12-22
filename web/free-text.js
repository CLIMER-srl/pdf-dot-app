// Testo libero con a capo automatico entro la pagina, senza modificare web/vendor.
//
// PDF.js 6.5 non manda mai a capo il testo libero (white-space: nowrap): un paragrafo
// incollato o un corpo più grande escono dalla pagina, e nel PDF salvato il riquadro
// sporge oltre il bordo e la riga resta tagliata. Questo modulo:
// - durante la modifica fa andare a capo il testo al bordo della pagina, nel verso del
//   testo anche su pagine ruotate (free-text-frame.css e larghezza massima calcolata);
// - alla conferma trasforma gli a capo visibili in a capo reali, perché PDF.js salva e
//   disegna nel PDF solo le righe del testo: ciò che si vede è ciò che viene salvato;
// - dopo un cambio di corpo su un riquadro già confermato rifà la stessa operazione, nello
//   stesso passo della cronologia del cambio di corpo (undo-redo.js).
// Colore e corpo predefiniti restano quelli ricordati da annotation-style.js.
//
// Agganci a PDF.js 6.5: l'evento «annotationeditoruimanager», il metodo
// uiManager.registerEditorTypes (riceve le classi degli editor) e i metodi pubblici di
// FreeTextEditor enableEditMode, commit, updateParams, isInEditMode, editorDiv.

import { group } from './undo-redo.js';

const FRAME_STYLE = typeof document === 'undefined' ? '' : new URL('free-text-frame.css', import.meta.url).href;
const PATCHED = Symbol('freeTextWrap');
const SIZE = 11; // AnnotationEditorParamsType.FREETEXT_SIZE in PDF.js 6.5

// Divide una riga dove inizia una nuova riga visibile (indici dei caratteri).
// Agli a capo automatici gli spazi di separazione spariscono; gli altri restano.
export function breakLines(text, starts) {
  const lines = [];
  let from = 0;
  for (const at of [...starts, text.length]) {
    let line = text.slice(from, at);
    if (from > 0) line = line.replace(/^[  ]+/, '');
    if (at < text.length) line = line.replace(/[  ]+$/, '');
    lines.push(line);
    from = at;
  }
  return lines;
}

const textNodes = node => {
  if (node.nodeType === Node.TEXT_NODE) return [node];
  const walker = node.ownerDocument.createTreeWalker(node, NodeFilter.SHOW_TEXT);
  const list = [];
  while (walker.nextNode()) list.push(walker.currentNode);
  return list;
};

// Verso del testo sullo schermo: PDF.js ruota il riquadro con data-editor-rotation.
const rotationOf = editor => Number(editor.div.getAttribute('data-editor-rotation')) || 0;

// Testo di una riga e indici in cui il browser l'ha mandata a capo.
function visualBreaks(line, editor) {
  const box = editor.editorDiv;
  const view = box.ownerDocument.defaultView;
  const vertical = rotationOf(editor) % 180 === 0;
  const threshold = parseFloat(view.getComputedStyle(box).fontSize) / 2 || 4;
  const range = box.ownerDocument.createRange();
  let text = '', last = null;
  const starts = [];
  for (const node of textNodes(line)) {
    for (let i = 0; i < node.length; i++) {
      range.setStart(node, i);
      range.setEnd(node, i + 1);
      const rect = range.getClientRects()[0];
      if (rect && rect.width + rect.height > 0) {
        const at = vertical ? rect.top + rect.height / 2 : rect.left + rect.width / 2;
        if (last !== null && Math.abs(at - last) > threshold) starts.push(text.length);
        last = at;
      }
      text += node.data[i];
    }
  }
  return { text, starts };
}

// Sostituisce gli a capo visibili con righe vere, nel formato di PDF.js (un div per riga).
function hardWrap(editor) {
  const box = editor.editorDiv;
  // A contenteditable line can contain several inline runs. PDF.js joins its
  // direct children with newlines, so give it one block per logical line
  // before measuring the soft wraps. Leave native undo and the caret alone
  // throughout typing: this runs only when the edit is committed.
  if (box.querySelector(':not(div, br)')) {
    const lines = box.innerText.split(/\r\n?|\n/);
    box.replaceChildren(...lines.map(text => {
      const line = box.ownerDocument.createElement('div');
      line.append(text || box.ownerDocument.createElement('br'));
      return line;
    }));
  }
  let changed = false;
  for (const line of [...box.childNodes]) {
    if (line.nodeName === 'BR') continue;
    const { text, starts } = visualBreaks(line, editor);
    if (!starts.length) continue;
    const doc = box.ownerDocument;
    const parts = breakLines(text, starts).map(part => {
      const div = doc.createElement('div');
      div.append(part ? doc.createTextNode(part) : doc.createElement('br'));
      return div;
    });
    // PDF.js tratta «testo, <br>» come una sola riga: senza il testo il <br> diventerebbe una riga vuota.
    if (line.nodeType === Node.TEXT_NODE && line.nextSibling?.nodeName === 'BR') line.nextSibling.remove();
    line.replaceWith(...parts);
    changed = true;
  }
  return changed;
}

// Larghezza massima del testo: dal punto d'inizio al bordo della pagina, nel verso del testo.
function fit(editor) {
  const box = editor.editorDiv, layer = editor.div?.parentElement;
  if (!box || !layer || !editor.div.isConnected) return;
  const view = box.ownerDocument.defaultView;
  const page = layer.getBoundingClientRect(), text = box.getBoundingClientRect();
  const outer = view.getComputedStyle(editor.div);
  const room = { 0: page.right - text.left, 90: page.bottom - text.top, 180: text.right - page.left, 270: text.bottom - page.top }[rotationOf(editor)];
  const edge = parseFloat(outer.paddingRight) + parseFloat(outer.borderRightWidth) + 1;
  const scale = parseFloat(view.getComputedStyle(box).getPropertyValue('--total-scale-factor')) || 1;
  const width = Math.max(room - edge, 0) / scale;
  box.style.maxWidth = `calc(${width.toFixed(2)}px * var(--total-scale-factor))`;
}

// Spazi ordinari al posto di quelli non divisibili (inseriti da PDF.js incollando):
// permettono l'a capo tra le parole. Il cursore resta dov'era.
function plainSpaces(box) {
  const selection = box.ownerDocument.getSelection();
  const keep = selection?.rangeCount && box.contains(selection.anchorNode)
    ? [selection.anchorNode, selection.anchorOffset, selection.focusNode, selection.focusOffset] : null;
  let changed = false;
  for (const node of textNodes(box)) {
    if (!node.data.includes(' ')) continue;
    node.data = node.data.replaceAll(' ', ' ');
    changed = true;
  }
  if (changed && keep) selection.setBaseAndExtent(...keep);
}

const watched = new WeakSet();
function prepare(editor) {
  const box = editor.editorDiv;
  if (!box) return;
  if (!watched.has(box)) {
    watched.add(box);
    box.addEventListener('input', () => { plainSpaces(box); fit(editor); });
  }
  plainSpaces(box);
  fit(editor);
}

export function extend(FreeTextEditor) {
  const proto = FreeTextEditor?.prototype;
  if (!proto || proto[PATCHED]) return;
  proto[PATCHED] = true;
  const { enableEditMode, commit, updateParams } = proto;
  proto.enableEditMode = function (...args) {
    const result = enableEditMode.apply(this, args);
    if (result) prepare(this);
    return result;
  };
  proto.commit = function (...args) {
    if (this.isInEditMode()) {
      plainSpaces(this.editorDiv);
      fit(this);
      hardWrap(this);
    }
    return commit.apply(this, args);
  };
  proto.updateParams = function (type, value) {
    if (type !== SIZE || !this.editorDiv) return updateParams.call(this, type, value);
    // Corpo cambiato su un riquadro confermato: se ora il testo va a capo, lo si conferma
    // di nuovo perché le nuove righe arrivino nel PDF. Corpo e nuove righe sono un solo
    // passo della cronologia: un Annulla li riporta insieme allo stato precedente.
    group(this._uiManager, () => {
      updateParams.call(this, type, value);
      if (this.isInEditMode()) return;
      fit(this);
      if ([...this.editorDiv.childNodes].some(line => line.nodeName !== 'BR' && visualBreaks(line, this).starts.length)) {
        enableEditMode.call(this);
        this.commit();
      }
    });
  };
}

function attachStyle(doc) {
  if (doc.getElementById('freeTextStyle')) return;
  const link = doc.createElement('link');
  link.rel = 'stylesheet';
  link.id = 'freeTextStyle';
  link.href = FRAME_STYLE;
  doc.head.append(link);
}

async function attach(view) {
  const app = view.PDFViewerApplication;
  if (!app) return;
  attachStyle(view.document);
  await app.initializedPromise;
  app.eventBus.on('annotationeditoruimanager', ({ uiManager }) => {
    const register = uiManager.registerEditorTypes;
    uiManager.registerEditorTypes = function (types) {
      extend([...types].find(type => type._type === 'freetext'));
      return register.call(this, types);
    };
  });
}

if (typeof document !== 'undefined') {
  document.addEventListener('webviewerloaded', event => attach(event.detail.source));
}
