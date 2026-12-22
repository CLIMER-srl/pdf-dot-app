import { t } from './language.js';
// Ricorda localmente l'ultimo stile scelto per penna, evidenziatore e testo libero e lo
// applica alla prossima annotazione di ogni documento, anche dopo un riavvio.
//
// Eventi di PDF.js 6.5 (versione inclusa):
// - «switchannotationeditorparams»: emesso dai controlli della barra (colore, spessore,
//   opacità, dimensione, tavolozza dell'evidenziatore). È una scelta esplicita. Senza
//   annotazioni selezionate PDF.js aggiorna i valori predefiniti dello strumento; con una
//   selezione modifica solo le annotazioni selezionate.
// - «annotationeditorparamschanged»: aggiorna i controlli quando si seleziona
//   un'annotazione esistente o si cambia strumento. Non è una scelta: non viene salvato.
// Si salvano quindi solo le scelte fatte senza selezione, cioè esattamente i valori che
// PDF.js userà per l'annotazione successiva. Le annotazioni esistenti non vengono toccate.
//
// Evidenziatore multicolore (compito 11). PDF.js 6.5 lascia selezionata l'evidenziazione appena
// creata e, con una selezione, la tavolozza principale ricolora la selezione e mostra il suo
// colore; non torna ai predefiniti quando la selezione si svuota né dopo Annulla/Ripristina.
// Scegliendo il colore del brano successivo si ricolorava quindi il brano precedente, e la
// barra indicava un colore diverso da quello del tratto successivo. Qui:
// - la tavolozza principale vale sempre per il tratto successivo: un clic toglie prima la
//   selezione (il colore di un'evidenziazione esistente si cambia dalla sua barra);
// - la barra mostra i valori del tratto successivo: tutti senza selezione, il colore
//   dell'evidenziatore sempre (defaultPropertiesToUpdate delle classi registrate);
// - una scelta fatta in un'altra scheda mentre qui c'è una selezione va direttamente ai
//   predefiniti (updateDefaultParams), senza toccare le annotazioni selezionate.
// Penna e testo libero mantengono il comportamento di PDF.js: i loro controlli, con una
// selezione, modificano le annotazioni selezionate. Agganci: eventi «editingstateschanged»,
// «annotationeditorparamschanged», uiManager.registerEditorTypes, hasSelection, unselectAll,
// updateDefaultParams e defaultPropertiesToUpdate delle classi degli strumenti.

export const KEY = 'pdf-reader-annotation-style';
// Valori di AnnotationEditorParamsType in PDF.js 6.5, usati se pdfjsLib non li espone.
const FALLBACK_TYPES = {
  FREETEXT_SIZE: 11, FREETEXT_COLOR: 12,
  INK_COLOR: 21, INK_THICKNESS: 22, INK_OPACITY: 23, INK_COLOR_AND_OPACITY: 24,
  HIGHLIGHT_COLOR: 31,
};
// Il colore resta com'è: la tavolozza dell'evidenziatore confronta le stringhe esatte (#FFFF98).
const color = value => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value : undefined;
const range = (min, max, step) => value => {
  const n = typeof value === 'string' && value.trim() ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isFinite(n) || n < min || n > max) return undefined;
  return step ? Math.round(n / step) * step : n;
};
// Strumento, proprietà, parametro PDF.js e validazione (limiti dei controlli di viewer.html).
export const FIELDS = [
  ['ink', 'color', 'INK_COLOR', color],
  ['ink', 'thickness', 'INK_THICKNESS', range(1, 20, 1)],
  ['ink', 'opacity', 'INK_OPACITY', range(0.05, 1)],
  ['highlight', 'color', 'HIGHLIGHT_COLOR', color],
  ['freetext', 'color', 'FREETEXT_COLOR', color],
  ['freetext', 'size', 'FREETEXT_SIZE', range(5, 100, 1)],
];

// Tiene solo i valori validi: un archivio mancante, corrotto o di un'altra versione dà {}.
export function sanitize(raw) {
  const clean = {};
  if (!raw || typeof raw !== 'object') return clean;
  for (const [tool, prop, , check] of FIELDS) {
    const value = check(raw[tool]?.[prop]);
    if (value !== undefined) (clean[tool] ||= {})[prop] = value;
  }
  return clean;
}
export function parse(text) {
  try { return sanitize(JSON.parse(text)); } catch { return {}; }
}

// Aggiorna le preferenze con una scelta (nome del parametro PDF.js e valore).
// Restituisce null se il parametro non riguarda gli stili ricordati o il valore non è valido.
export function record(prefs, name, value) {
  const next = structuredClone(prefs);
  if (name === 'INK_COLOR_AND_OPACITY') {
    const c = color(value?.color), o = range(0.05, 1)(value?.opacity);
    if (c === undefined || o === undefined) return null;
    next.ink = { ...next.ink, color: c, opacity: o };
    return next;
  }
  const field = FIELDS.find(f => f[2] === name);
  const clean = field && field[3](value);
  if (clean === undefined) return null;
  (next[field[0]] ||= {})[field[1]] = clean;
  return next;
}

// Coppie [nome del parametro, valore] da applicare a PDF.js.
export function entries(prefs) {
  return FIELDS.filter(([tool, prop]) => prefs[tool]?.[prop] !== undefined).map(([tool, prop, name]) => [name, prefs[tool][prop]]);
}

// Archivio: localStorage dello stesso profilo del lettore (web ed Electron).
// Se non è disponibile, le scelte restano valide fino alla chiusura dell'app.
let prefs = {};
let warned = false;
function load() {
  try { prefs = parse(localStorage.getItem(KEY)); }
  catch { prefs = {}; }
}
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(prefs)); warned = false; }
  catch {
    // Avvisa una volta per ogni periodo senza archivio.
    if (warned) return;
    warned = true;
    const out = document.getElementById('message');
    if (out) out.textContent = t('Stile delle annotazioni ricordato solo fino alla chiusura: archivio locale non disponibile.', 'Local storage unavailable. Annotation style will be remembered until you close the reader.');
  }
}

const viewers = new Set();
let applying = false;

function typesOf(view) {
  return view.pdfjsLib?.AnnotationEditorParamsType || FALLBACK_TYPES;
}
const selected = viewer => viewer.uiManager ? viewer.uiManager.hasSelection : !!viewer.view.document.querySelector('.selectedEditor');

// Applica preferenze come se fossero scelte dai controlli, senza registrarle di nuovo.
// Con annotazioni selezionate PDF.js modificherebbe quelle: i valori vanno allora direttamente
// ai predefiniti delle classi degli strumenti (come fa PDF.js senza selezione).
function apply(viewer, list) {
  const { app, view } = viewer;
  if (!list.length || !app.eventBus) return;
  if (selected(viewer)) {
    const types = typesOf(view);
    for (const [name, value] of list) {
      if (types[name] === undefined) continue;
      for (const type of viewer.types) type.updateDefaultParams?.(types[name], value);
    }
    viewer.resync?.();
    return;
  }
  const types = typesOf(view);
  const details = [];
  applying = true;
  try {
    for (const [name, value] of list) {
      if (types[name] === undefined) continue;
      app.eventBus.dispatch('switchannotationeditorparams', { source: viewer, type: types[name], value });
      details.push([types[name], value]);
    }
  } finally { applying = false; }
  // Allinea i controlli della barra ai nuovi valori predefiniti.
  app.eventBus.dispatch('annotationeditorparamschanged', { source: viewer, details });
}

function choose(viewer, event) {
  if (applying || event.source === viewer || selected(viewer)) return;
  const types = typesOf(viewer.view);
  const name = Object.keys(types).find(key => types[key] === event.type);
  const next = name && record(prefs, name, event.value);
  if (!next) return;
  prefs = next;
  save();
  // Le altre schede aperte usano subito la stessa scelta per l'annotazione successiva.
  const names = name === 'INK_COLOR_AND_OPACITY' ? ['INK_COLOR', 'INK_OPACITY'] : [name];
  const list = entries(prefs).filter(([n]) => names.includes(n));
  for (const other of viewers) if (other !== viewer && other.ready) apply(other, list);
}

async function attach(view) {
  const app = view.PDFViewerApplication;
  if (!app) return;
  await app.initializedPromise;
  const viewer = { view, app, uiManager: null, ready: false, types: [] };
  viewers.add(viewer);
  view.addEventListener('pagehide', () => viewers.delete(viewer));
  const bus = app.eventBus;
  bus.on('annotationeditoruimanager', ({ uiManager }) => {
    viewer.uiManager = uiManager;
    viewer.ready = false;
    viewer.types = [];
    const register = uiManager.registerEditorTypes;
    uiManager.registerEditorTypes = function (types) {
      viewer.types = [...types];
      return register.call(this, types);
    };
  });
  // La barra mostra i valori dell'annotazione successiva: tutti senza selezione, il colore
  // dell'evidenziatore sempre (la tavolozza principale non si riferisce alla selezione).
  let pending = false;
  const resync = viewer.resync = () => {
    if (pending) return;
    pending = true;
    queueMicrotask(() => {
      pending = false;
      if (!viewer.ready) return;
      const highlight = typesOf(view).HIGHLIGHT_COLOR;
      let details = viewer.types.flatMap(type => type.defaultPropertiesToUpdate || []);
      if (selected(viewer)) details = details.filter(([type]) => type === highlight);
      if (details.length) bus.dispatch('annotationeditorparamschanged', { source: viewer, details });
    });
  };
  bus.on('editingstateschanged', ({ details }) => { if (details?.hasSelectedEditor === false) resync(); });
  bus.on('annotationeditorparamschanged', event => { if (event.source !== viewer) resync(); });
  // Tavolozza principale dell'evidenziatore: sceglie il colore del tratto successivo. Un
  // colore scelto lì con un'evidenziazione selezionata (per esempio quella appena creata, che
  // PDF.js lascia selezionata) la ricolorerebbe: la selezione si toglie prima. Il colore di
  // un'evidenziazione esistente si cambia dalla sua barra («Cambia colore»).
  const keepSelection = event => {
    if (event.type === 'keydown' && event.key !== 'Enter' && event.key !== ' ') return;
    if (!event.target.closest?.('#editorHighlightColorPicker [data-color]')) return;
    if (viewer.uiManager?.hasSelection) viewer.uiManager.unselectAll();
  };
  view.document.addEventListener('click', keepSelection, true);
  view.document.addEventListener('keydown', keepSelection, true);
  // PDF.js registra gli strumenti quando crea il primo livello di annotazione e, solo da quel
  // momento, accetta nuovi valori predefiniti. La registrazione emette questo evento.
  bus.on('annotationeditorparamschanged', event => {
    if (viewer.ready || event.source === viewer || !viewer.uiManager) return;
    viewer.ready = true;
    apply(viewer, entries(prefs));
  });
  bus.on('switchannotationeditorparams', event => choose(viewer, event));
}

if (typeof document !== 'undefined') {
  load();
  document.addEventListener('webviewerloaded', event => attach(event.detail.source));
  // Un'altra finestra dello stesso profilo ha salvato una scelta.
  window.addEventListener('storage', event => {
    if (event.key !== KEY) return;
    prefs = parse(event.newValue);
    for (const viewer of viewers) if (viewer.ready) apply(viewer, entries(prefs));
  });
}
