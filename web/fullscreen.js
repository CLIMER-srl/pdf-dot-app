import { t } from './language.js';
// Lettura a schermo intero con le barre del lettore nascoste.
// Usa il fullscreen di sistema se disponibile, altrimenti una modalità lettura nella finestra.
const root = document.documentElement;
const activeFrame = () => [...document.querySelectorAll('#frames iframe')].find(frame => !frame.hidden);
// Il visualizzatore ha una CSP che vieta gli stili in linea: serve un file dalla stessa origine.
const frameStyle = new URL('fullscreen-frame.css', import.meta.url).href;

const toggle = document.createElement('button');
toggle.type = 'button';
toggle.id = 'readMode';
toggle.hidden = true;
toggle.textContent = '⛶ Schermo intero';
toggle.title = 'Leggi a schermo intero (Esc per uscire)';
document.querySelector('header nav').prepend(toggle);

const bar = document.createElement('div');
bar.id = 'readingBar';
bar.setAttribute('role', 'toolbar');
bar.setAttribute('aria-label', 'Lettura a schermo intero');
bar.hidden = true;
const control = (text, label, onclick) => {
  const b = document.createElement('button');
  b.type = 'button'; b.textContent = text; b.onclick = onclick;
  if (label) { b.setAttribute('aria-label', label); b.title = label; }
  return b;
};
const position = document.createElement('output');
position.setAttribute('aria-live', 'polite');
const exitButton = control('✕ Esci', 'Esci dalla lettura a schermo intero (Esc)', () => exit());
exitButton.setAttribute('aria-keyshortcuts', 'Escape');
bar.append(
  control('‹', 'Pagina precedente', () => state?.app.pdfViewer.previousPage()),
  position,
  control('›', 'Pagina successiva', () => state?.app.pdfViewer.nextPage()),
  exitButton,
);
document.body.append(bar);

let state = null;
// «readingmode» segnala a fine transizione, con layout assestato, l'ingresso o l'uscita.
const announce = active => document.dispatchEvent(new CustomEvent('readingmode', { detail: { active } }));
const inputs = ['keydown', 'pointerdown', 'wheel', 'touchstart'];

const fullscreenElement = () => document.fullscreenElement ?? document.webkitFullscreenElement ?? null;
function systemFullscreen() {
  const request = root.requestFullscreen || root.webkitRequestFullscreen;
  const enabled = document.fullscreenEnabled ?? document.webkitFullscreenEnabled ?? false;
  return request && enabled ? request : null;
}
async function leaveFullscreen() {
  try { await (document.exitFullscreen || document.webkitExitFullscreen).call(document); } catch {}
}
const frames = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
// Dopo un cambio di dimensioni PDF.js ricalcola il layout: attende che si assesti.
async function settle(app) {
  await frames();
  await new Promise(resolve => setTimeout(resolve, 60));
  await frames();
  app.pdfViewer.update?.();
}
// Posizione precisa (pagina, zoom, scorrimento) se PDF.js l'ha già aggiornata dopo l'ultimo
// cambio pagina; altrimenti solo la pagina corrente, che non modifica lo zoom.
function where(app) {
  const location = app.pdfViewer._location;
  return location?.pageNumber === app.page && location.pdfOpenParams ? location.pdfOpenParams.replace(/^#/, '') : 'page=' + app.page;
}
const showPosition = () => {
  if (state) position.textContent = `${state.app.page} / ${state.app.pagesCount}`;
};

export async function enter() {
  if (state) return;
  const frame = activeFrame();
  const view = frame?.contentWindow, app = view?.PDFViewerApplication;
  if (!app?.pdfDocument) {
    document.getElementById('message').textContent = t('Attendi il caricamento del documento.', 'Wait for the document to load.');
    return;
  }
  const doc = frame.contentDocument;
  const current = state = {
    frame, view, app,
    hash: where(app),
    sidebar: !!app.viewsManager?.isOpen,
    system: false,
    touched: false,
  };
  app.findBar?.close?.();
  app.secondaryToolbar?.close?.();
  app.viewsManager?.close?.();
  const style = doc.createElement('link');
  style.rel = 'stylesheet';
  style.id = 'readingStyle';
  style.href = frameStyle;
  const loaded = new Promise(resolve => { style.onload = style.onerror = resolve; });
  doc.head.append(style);
  root.classList.add('reading');
  bar.hidden = toggle.hidden = true;
  // Il comando appena premuto sparisce: il focus passa al documento per leggere da tastiera.
  view.focus();
  doc.getElementById('viewerContainer')?.focus({ preventScroll: true });
  current.onKey = event => {
    if (event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); event.stopImmediatePropagation(); exit(); }
  };
  view.addEventListener('keydown', current.onKey, true);
  window.addEventListener('keydown', current.onKey, true);
  // Se il lettore si muove prima che il layout si assesti, non riportarlo alla posizione iniziale.
  current.onTouch = () => { current.touched = true; };
  for (const type of inputs) { view.addEventListener(type, current.onTouch, true); bar.addEventListener(type, current.onTouch, true); }
  current.onPage = showPosition;
  app.eventBus.on('pagechanging', current.onPage);
  const request = systemFullscreen();
  if (request) {
    // Alcuni ambienti (Electron senza permesso) non rispondono mai: dopo un secondo si legge
    // nella finestra. Una risposta tardiva è gestita da «fullscreenchange».
    try { await Promise.race([request.call(root), new Promise(resolve => setTimeout(resolve, 1000))]); } catch {}
    current.system = !!fullscreenElement();
  }
  if (state !== current) return;
  root.classList.toggle('reading-window', !current.system);
  bar.hidden = false;
  showPosition();
  await loaded;
  await settle(app);
  if (state !== current) return;
  if (!current.touched) app.pdfLinkService.setHash(current.hash);
  announce(true);
}

export async function exit() {
  const current = state;
  if (!current) return;
  state = null;
  const { app, view, frame } = current;
  const hash = frame.isConnected && app.pdfDocument ? where(app) : null;
  view.removeEventListener('keydown', current.onKey, true);
  window.removeEventListener('keydown', current.onKey, true);
  for (const type of inputs) { view.removeEventListener(type, current.onTouch, true); bar.removeEventListener(type, current.onTouch, true); }
  app.eventBus.off('pagechanging', current.onPage);
  frame.contentDocument?.getElementById('readingStyle')?.remove();
  root.classList.remove('reading', 'reading-window');
  bar.hidden = true;
  sync();
  (toggle.hidden ? document.getElementById('open') : toggle).focus();
  if (fullscreenElement()) await leaveFullscreen();
  if (current.sidebar) app.viewsManager?.open?.();
  if (hash) {
    await settle(app);
    // Il documento nascosto (cambio scheda) non scorre: lì la posizione resta quella di PDF.js.
    if (!state && !frame.hidden) app.pdfLinkService.setHash(hash);
  }
  announce(false);
}

function sync() {
  const frame = activeFrame();
  if (state && state.frame !== frame) { exit(); return; }
  toggle.hidden = !!state || !frame;
}

toggle.onclick = () => enter();
for (const type of ['fullscreenchange', 'webkitfullscreenchange']) {
  document.addEventListener(type, () => {
    if (!fullscreenElement()) { if (state?.system) exit(); }
    // Un altro elemento, per esempio la presentazione di PDF.js, non riguarda la lettura.
    else if (fullscreenElement() !== root) return;
    // Concesso in ritardo: durante la lettura prende il posto della modalità nella finestra,
    // dopo l'uscita va chiuso.
    else if (state) { state.system = true; root.classList.remove('reading-window'); }
    else leaveFullscreen();
  });
}
new MutationObserver(sync).observe(document.getElementById('frames'), { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'] });
sync();
