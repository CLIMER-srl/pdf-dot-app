import { t } from './language.js';
// Rotazione della vista di lettura: due pulsanti nella barra del visualizzatore, accanto allo zoom,
// ruotano tutte le pagine di 90° a sinistra o a destra. Non modifica web/vendor.
//
// È la rotazione temporanea di PDF.js (pdfViewer.pagesRotation, eventi «rotatecw» e
// «rotateccw», gli stessi del menu » e dei tasti R e Maiusc+R): cambia solo la vista della
// scheda in cui si trova, mai il file. Download, stampa del file originale, bozze ed
// esportazione da «Organizza pagine» usano i dati del documento, che non contengono questa
// rotazione. Ogni scheda ha il suo visualizzatore, quindi ruotarne una non tocca le altre.
//
// Agganci a PDF.js 6.5: eventi «rotatecw», «rotateccw», «rotationchanging»; pdfViewer.pagesRotation.

const FRAME_STYLE = typeof document === 'undefined' ? '' : new URL('page-rotation-frame.css', import.meta.url).href;

// Testo per lettori di schermo e descrizione: angolo della vista rispetto al file.
export function rotationLabel(angle) {
  const value = ((angle % 360) + 360) % 360;
  return value ? t(`Vista ruotata di ${value}°`, `View rotated ${value}°`) : t('Vista con l\'orientamento del file', 'View in original orientation');
}

function attachStyle(doc) {
  if (doc.getElementById('pageRotationStyle')) return;
  const link = doc.createElement('link');
  link.rel = 'stylesheet';
  link.id = 'pageRotationStyle';
  link.href = FRAME_STYLE;
  doc.head.append(link);
}

async function attach(view) {
  const app = view.PDFViewerApplication;
  if (!app) return;
  const doc = view.document;
  attachStyle(doc);
  await app.initializedPromise;
  const zoom = doc.getElementById('scaleSelectContainer');
  if (!zoom || doc.getElementById('readerRotation')) return;

  const group = doc.createElement('div');
  group.id = 'readerRotation';
  group.className = 'toolbarHorizontalGroup';
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', t('Rotazione della vista', 'View rotation'));
  const status = doc.createElement('span');
  status.id = 'readerRotationStatus';
  status.className = 'readerRotationStatus';
  status.setAttribute('role', 'status');

  function button(id, label, event) {
    const b = doc.createElement('button');
    b.id = id;
    b.type = 'button';
    b.className = 'toolbarButton';
    b.title = label;
    const text = doc.createElement('span');
    text.textContent = label;
    b.append(text);
    b.addEventListener('click', () => app.eventBus.dispatch(event, { source: b }));
    return b;
  }
  const left = button('readerRotateCcw', t('Ruota la vista a sinistra (Maiusc+R)', 'Rotate view left (Shift+R)'), 'rotateccw');
  const right = button('readerRotateCw', t('Ruota la vista a destra (R)', 'Rotate view right (R)'), 'rotatecw');
  const separator = doc.createElement('div');
  separator.className = 'splitToolbarButtonSeparator';
  group.append(left, separator, right, status);
  zoom.after(group);

  function sync(angle) {
    const text = rotationLabel(angle);
    group.dataset.rotation = String(((angle % 360) + 360) % 360);
    group.title = text;
    // Annuncia solo i cambi, non l'apertura del documento.
    status.textContent = sync.ready ? text : '';
  }
  sync(0);
  app.eventBus.on('rotationchanging', ({ pagesRotation }) => { sync.ready = true; sync(pagesRotation); });
  app.eventBus.on('documentloaded', () => { sync.ready = false; sync(app.pdfViewer.pagesRotation || 0); });
}

if (typeof document !== 'undefined') {
  document.addEventListener('webviewerloaded', event => attach(event.detail.source));
}
