import { t } from './language.js';
// Annulla e Ripristina per le annotazioni del PDF attivo, senza modificare web/vendor.
//
// PDF.js 6.5 ha una cronologia per documento (CommandManager dentro
// AnnotationEditorUIManager) ma nessun pulsante, e le scorciatoie Ctrl+Z / Ctrl+Y valgono
// solo con uno strumento di annotazione attivo. Questo modulo:
// - aggiunge Annulla e Ripristina alla barra del visualizzatore, attivi solo quando c'è
//   qualcosa da annullare o ripristinare (evento «editingstateschanged» di PDF.js);
// - fa valere Ctrl+Z, Ctrl+Y e Ctrl+Maiuscole+Z anche senza strumento attivo e con il
//   fuoco sulle schede del lettore, sempre sul PDF della scheda attiva (anche quando
//   WebKit lascia il fuoco nell'iframe di una scheda nascosta);
// - lascia al browser le scorciatoie mentre si scrive in una nota o in un campo: lì
//   annullano la digitazione, non le annotazioni;
// - tiene una copia della pila dei comandi (History) per poter raggruppare più comandi in
//   un solo passo: free-text.js la usa per corpo e nuovi a capo (group).
// Ogni scheda ha il proprio visualizzatore e quindi la propria cronologia.
//
// Agganci a PDF.js 6.5: l'evento «annotationeditoruimanager», i metodi pubblici di
// AnnotationEditorUIManager addCommands, undo, redo, cleanUndoStack, commitOrRemove,
// getMode, isEditorHandlingKeyboard, e l'evento «editingstateschanged».

const FRAME_STYLE = typeof document === 'undefined' ? '' : new URL('undo-redo-frame.css', import.meta.url).href;
const PATCHED = Symbol('history');
const NONE = 0; // AnnotationEditorType.NONE

// Copia della pila di CommandManager (PDF.js 6.5): stesse regole di add, undo, redo e
// cleanType. Conserva per ogni passo il tipo e le funzioni che lo rifanno e lo annullano davvero.
export class History {
  constructor(max = 128) {
    this.list = [];
    this.position = -1;
    this.locked = false;
    this.max = max;
  }
  get top() { return this.position === -1 ? null : this.list[this.position]; }
  get canUndo() { return this.position !== -1; }
  get canRedo() { return this.position < this.list.length - 1; }
  add({ cmd, undo, type = NaN, overwriteIfSameType = false, keepUndo = false }) {
    if (this.locked) return;
    const entry = { cmd, undo, type };
    if (this.position === -1) {
      this.list = [entry];
      this.position = 0;
      return;
    }
    if (overwriteIfSameType && this.list[this.position].type === type) {
      if (keepUndo) entry.undo = this.list[this.position].undo;
      this.list[this.position] = entry;
      return;
    }
    const next = this.position + 1;
    if (next === this.max) this.list.splice(0, 1);
    else {
      this.position = next;
      this.list.splice(next);
    }
    this.list.push(entry);
  }
  undo() { if (this.position !== -1) this.position -= 1; }
  redo() { if (this.canRedo) this.position += 1; }
  clean(type) {
    for (let i = this.position; i >= 0; i--) {
      if (this.list[i].type !== type) {
        this.list.splice(i + 1, this.position - i);
        this.position = i;
        return;
      }
    }
    this.list = [];
    this.position = -1;
  }
}

const histories = new WeakMap();

// Esegue run() e registra i comandi che aggiunge come un solo passo della cronologia.
// I comandi si eseguono subito come farebbe PDF.js. Se il primo si fonde con il passo
// precedente (stesso tipo, overwriteIfSameType, come i passi del cursore del corpo), il passo
// fuso rifà anche quello precedente e, con keepUndo, annulla fino all'inizio della serie:
// PDF.js invece terrebbe solo l'ultimo comando e perderebbe le righe cambiate prima.
export function group(uiManager, run) {
  const history = histories.get(uiManager);
  if (!history || history.taken) return run();
  const taken = history.taken = [];
  try { run(); }
  finally { history.taken = null; }
  if (!taken.length) return;
  const [first] = taken;
  const type = first.type ?? NaN;
  const top = first.overwriteIfSameType && history.top?.type === type ? history.top : null;
  if (taken.length === 1 && !top) {
    uiManager.addCommands({ ...first, mustExec: false });
    return;
  }
  const cmds = [...(top ? [top.cmd] : []), ...taken.map(command => command.cmd)];
  const undos = taken.map((command, i) => i === 0 && top && first.keepUndo ? top.undo : command.undo).reverse();
  uiManager.addCommands({
    cmd: () => { for (const cmd of cmds) cmd(); },
    undo: () => { for (const undo of undos) undo(); },
    post: () => { for (const command of taken) command.post?.(); },
    mustExec: false,
    type,
    overwriteIfSameType: first.overwriteIfSameType,
    keepUndo: false,
  });
}

// La copia della pila segue la vera: i metodi si sostituiscono sul prototipo, perché le
// scorciatoie di PDF.js chiamano proto.undo e proto.redo.
function patch(proto) {
  if (proto[PATCHED]) return;
  proto[PATCHED] = true;
  const { addCommands, undo, redo, cleanUndoStack } = proto;
  proto.addCommands = function (params) {
    const history = histories.get(this);
    if (history?.taken) {
      if (params.mustExec) params.cmd();
      history.taken.push(params);
      return;
    }
    addCommands.call(this, params);
    history?.add(params);
  };
  const locked = (method, step) => function (...args) {
    const history = histories.get(this);
    if (history) history.locked = true;
    try { return method.apply(this, args); }
    finally {
      if (history) {
        history.locked = false;
        history[step]();
      }
    }
  };
  proto.undo = locked(undo, 'undo');
  proto.redo = locked(redo, 'redo');
  proto.cleanUndoStack = function (type) {
    cleanUndoStack.call(this, type);
    histories.get(this)?.clean(type);
  };
}

// Il fuoco è in un campo o in una nota: le scorciatoie restano del browser.
const editable = target => !!target?.closest?.('input, textarea, select, [contenteditable=""], [contenteditable="true"]');

export function shortcut(event) {
  if (event.altKey || !(event.ctrlKey || event.metaKey)) return null;
  const key = event.key.toLowerCase();
  if (key === 'z') return event.shiftKey ? 'redo' : 'undo';
  if (key === 'y' && !event.shiftKey) return 'redo';
  return null;
}

const controllers = new WeakMap(); // finestra del visualizzatore → comandi
const visibleRun = () => {
  const frame = [...document.querySelectorAll('#frames iframe')].find(f => !f.hidden);
  return frame && controllers.get(frame.contentWindow);
};

function attachStyle(doc) {
  if (doc.getElementById('undoRedoStyle')) return;
  const link = doc.createElement('link');
  link.rel = 'stylesheet';
  link.id = 'undoRedoStyle';
  link.href = FRAME_STYLE;
  doc.head.append(link);
}

function toolbar(doc, run) {
  let bar = doc.getElementById('historyButtons');
  if (bar) return bar;
  const host = doc.getElementById('editorModeButtons');
  if (!host) return null;
  bar = doc.createElement('div');
  bar.id = 'historyButtons';
  bar.className = 'toolbarHorizontalGroup';
  bar.setAttribute('role', 'group');
  bar.setAttribute('aria-label', t('Modifiche alle annotazioni', 'Annotation changes'));
  const button = (id, label, keys, name) => {
    const b = doc.createElement('button');
    b.id = id;
    b.type = 'button';
    b.className = 'toolbarButton';
    b.disabled = true;
    b.title = `${label} (${keys.replaceAll('Control', 'Ctrl').replaceAll('Shift', t('Maiusc','Shift')).split(' ')[0]})`;
    b.setAttribute('aria-keyshortcuts', keys);
    const text = doc.createElement('span');
    text.textContent = label;
    b.append(text);
    b.addEventListener('click', () => run(name));
    return b;
  };
  const separator = doc.createElement('div');
  separator.className = 'verticalToolbarSeparator';
  bar.append(
    button('editorUndoButton', t('Annulla', 'Undo'), 'Control+Z', 'undo'),
    button('editorRedoButton', t('Ripristina', 'Redo'), 'Control+Y Control+Shift+Z', 'redo'),
    separator,
  );
  host.prepend(bar);
  return bar;
}

async function attach(view) {
  const app = view.PDFViewerApplication;
  if (!app) return;
  const doc = view.document;
  attachStyle(doc);
  await app.initializedPromise;
  let uiManager = null, restoring = null;
  const run = name => {
    if (!uiManager) return;
    // Un ritorno a «nessuno strumento» ancora in attesa (vedi sotto) vale anche per questo comando.
    const before = restoring ? NONE : uiManager.getMode();
    restoring?.abort();
    // Una nota in modifica o un tratto in corso vengono prima confermati, come facendo
    // clic fuori: diventano l'ultimo passo della cronologia.
    uiManager.commitOrRemove();
    uiManager[name]();
    // Ripristinare un'evidenziazione senza strumento attivo fa accendere a PDF.js
    // l'evidenziatore poco dopo («annotationeditormodechanged»). Lo si rispegne, altrimenti la
    // selezione successiva diventerebbe un'evidenziazione. L'attesa finisce al primo gesto
    // dell'utente fuori da Annulla/Ripristina (può scegliere lui uno strumento) o dopo un secondo.
    if (before !== NONE) return;
    const stop = restoring = new AbortController();
    const back = ({ mode }) => {
      stop.abort();
      if (mode !== NONE) setTimeout(() => app.eventBus.dispatch('switchannotationeditormode', { source: view, mode: NONE }));
    };
    app.eventBus.on('annotationeditormodechanged', back, { once: true });
    stop.signal.addEventListener('abort', () => {
      app.eventBus.off('annotationeditormodechanged', back);
      if (restoring === stop) restoring = null;
    });
    const gesture = event => {
      if (!event.target?.closest?.('#historyButtons') && !shortcut(event)) stop.abort();
    };
    for (const type of ['pointerdown', 'keydown']) view.addEventListener(type, gesture, { capture: true, signal: stop.signal });
    setTimeout(() => stop.abort(), 1000);
  };
  controllers.set(view, run);
  toolbar(doc, run);
  const undoButton = doc.getElementById('editorUndoButton');
  const redoButton = doc.getElementById('editorRedoButton');
  const refresh = (canUndo, canRedo) => {
    if (undoButton) undoButton.disabled = !canUndo;
    if (redoButton) redoButton.disabled = !canRedo;
  };

  app.eventBus.on('annotationeditoruimanager', ({ uiManager: manager }) => {
    patch(Object.getPrototypeOf(manager));
    histories.set(manager, new History());
    uiManager = manager;
    refresh(false, false);
  });
  app.eventBus.on('editingstateschanged', ({ source, details }) => {
    if (source !== uiManager || !('hasSomethingToUndo' in details)) return;
    refresh(details.hasSomethingToUndo, details.hasSomethingToRedo);
  });
  // WebKit lascia il fuoco nell'iframe di una scheda nascosta dopo il cambio di scheda: le
  // scorciatoie vanno al PDF visibile, non a quello nascosto (né a PDF.js né al browser).
  view.addEventListener('keydown', event => {
    const name = shortcut(event);
    if (!name || !view.frameElement?.hidden) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    visibleRun()?.(name);
  }, true);
  // Le scorciatoie di PDF.js valgono solo con uno strumento attivo: qui le altre.
  view.addEventListener('keydown', event => {
    const name = shortcut(event);
    if (!name || !uiManager || event.defaultPrevented || editable(event.target)) return;
    if (uiManager.getMode() !== NONE || uiManager.isEditorHandlingKeyboard) return;
    event.preventDefault();
    // run() può accendere uno strumento: la scorciatoia di PDF.js, registrata dopo, non deve
    // ripetere il comando con lo stesso tasto.
    event.stopImmediatePropagation();
    run(name);
  });
}

if (typeof document !== 'undefined') {
  document.addEventListener('webviewerloaded', event => attach(event.detail.source));
  // Fuoco sulle schede o sulla barra del lettore: le scorciatoie valgono per il PDF attivo.
  document.addEventListener('keydown', event => {
    const name = shortcut(event);
    if (!name || event.defaultPrevented || editable(event.target) || document.querySelector('dialog[open]')) return;
    const run = visibleRun();
    if (!run) return;
    event.preventDefault();
    run(name);
  });
}
