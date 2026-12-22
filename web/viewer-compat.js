// Compatibilità del visualizzatore PDF.js incluso, senza modificare web/vendor.
// Deve essere caricato prima di app.js: agisce su «webviewerloaded», che PDF.js emette
// nel documento padre subito prima di PDFViewerApplication.run().

// 1. WebKit può eseguire viewer.mjs prima di applicare viewer.css. PDFViewer verifica
//    allora che #viewerContainer sia «position: absolute» e interrompe l'avvio con
//    «The `container` must be absolutely positioned». initialize() attende
//    externalServices.createL10n() prima di costruire il visualizzatore: lì si aspetta il CSS.
export function stylesReady(doc, timeout = 10000) {
  const view = doc.defaultView;
  const probe = doc.getElementById('viewerContainer');
  const ready = () => !probe || view.getComputedStyle(probe).position === 'absolute';
  if (ready()) return Promise.resolve(true);
  return new Promise(resolve => {
    const started = Date.now();
    const check = () => {
      if (ready()) resolve(true);
      else if (Date.now() - started > timeout) resolve(false); // PDF.js mostrerà il proprio errore
      else view.requestAnimationFrame(check);
    };
    for (const link of doc.querySelectorAll('link[rel="stylesheet"]')) link.addEventListener('load', check, { once: true });
    view.requestAnimationFrame(check);
  });
}

// 2. Alcuni WebKit (Safari prima della 16.4, WebKit di Playwright per Windows) non hanno
//    OffscreenCanvas. Le miniature e alcuni percorsi di disegno di PDF.js lo usano senza
//    controllo: un canvas del documento offre gli stessi metodi usati (getContext,
//    drawImage, transferToImageBitmap, convertToBlob).
export function offscreenCanvasShim(view) {
  const doc = view.document;
  return function OffscreenCanvas(width, height) {
    const canvas = doc.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    canvas.transferToImageBitmap = () => {
      const copy = doc.createElement('canvas');
      copy.width = canvas.width;
      copy.height = canvas.height;
      copy.getContext('2d').drawImage(canvas, 0, 0);
      copy.close = () => { copy.width = copy.height = 0; };
      return copy;
    };
    canvas.convertToBlob = ({ type, quality } = {}) => new Promise((resolve, reject) => {
      canvas.toBlob(blob => blob ? resolve(blob) : reject(Error('convertToBlob non riuscito')), type, quality);
    });
    return canvas;
  };
}

// 3. WebKit può non propagare l'interruzione di un segnale creato con AbortSignal.any: se
//    il segnale combinato viene raccolto dal GC prima dell'abort, gli ascoltatori registrati
//    con quel segnale restano attivi. PDF.js registra i clic del livello annotazioni con
//    AbortSignal.any([uiManager, clickAC]): dopo penna → evidenziatore → testo libero il
//    livello riceveva ogni pointerdown due volte, il secondo annullava il primo
//    (#hadPointerDown) e il riquadro di testo non veniva mai creato.
//    Questa versione tiene il segnale combinato legato alle sorgenti con un ascoltatore
//    «abort» ordinario, che lo mantiene vivo finché una sorgente può interromperlo.
export function abortSignalAny(view) {
  return function any(signals) {
    const controller = new view.AbortController();
    const list = [...signals];
    const done = list.find(signal => signal.aborted);
    if (done) {
      controller.abort(done.reason);
      return controller.signal;
    }
    const abort = event => {
      for (const signal of list) signal.removeEventListener('abort', abort);
      controller.abort(event.target.reason);
    };
    for (const signal of list) signal.addEventListener('abort', abort);
    return controller.signal;
  };
}

export function prepareViewer(view) {
  if (view.AbortSignal && !view.AbortSignal.any?.stable) {
    view.AbortSignal.any = Object.assign(abortSignalAny(view), { stable: true });
  }
  if (typeof view.OffscreenCanvas === 'undefined') {
    view.OffscreenCanvas = offscreenCanvasShim(view);
    // Il worker non vede il sostituto: segnala l'assenza del supporto nativo.
    view.PDFViewerApplicationOptions?.set('isOffscreenCanvasSupported', false);
  }
  const services = view.PDFViewerApplication?.externalServices;
  if (services && !services.stylesGuarded) {
    const createL10n = services.createL10n.bind(services);
    services.createL10n = async (...args) => {
      await stylesReady(view.document);
      return createL10n(...args);
    };
    services.stylesGuarded = true;
  }
}

document.addEventListener('webviewerloaded', event => prepareViewer(event.detail.source));
