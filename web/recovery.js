import { writeDraft } from './session.js';

// PDF.js editors can mutate an existing storage entry in place. Compare the
// serialized edits after user activity, including undo back to empty storage.
export function watchDraft(tab, view, revision, notify) {
  const pdf = tab.app.pdfDocument;
  let savedHash = '', running = false, disposed = false, pending = false;
  let timer;
  const drawingPointers = new Set();
  let inkLayer;
  function startStroke(event) {
    const layer = event.target.closest?.('.annotationEditorLayer.inkEditing');
    if (!layer) return;
    drawingPointers.add(event.pointerId);
    inkLayer = layer;
  }
  function releaseStroke(event) {
    if (!drawingPointers.delete(event.pointerId)) return;
    if (!drawingPointers.size) {
      notify('Salvataggio del disegno · ' + tab.name);
      clearTimeout(timer);
      timer = undefined;
      schedule();
    }
  }
  const events = ['input', 'change', 'pointerup', 'keyup', 'focusout'];
  const schedule = () => {
    pending = true;
    if (!running && !disposed && !timer) timer = setTimeout(flush, 800);
  };
  async function flush() {
    timer = undefined;
    if (disposed || running || drawingPointers.size) return;
    running = true;
    pending = false;
    try {
      if (inkLayer) {
        // PDF.js keeps successive strokes outside annotationStorage until its
        // drawing session ends. Commit just that page, leaving the pen active.
        const pageNumber = Number(inkLayer.closest('.page')?.dataset.pageNumber);
        if (pageNumber) {
          const builder = tab.app.pdfViewer.getPageView(pageNumber - 1)?.annotationEditorLayer;
          if (builder?.div === inkLayer) builder.annotationEditorLayer?.endDrawingSession();
        }
        inkLayer = null;
      }
      const hash = pdf.annotationStorage.serializable.hash;
      if (hash === savedHash) return;
      const data = hash ? await pdf.saveDocument() : await pdf.getData();
      if (disposed) return;
      const updated = await writeDraft(tab.id, revision, new Uint8Array(data).buffer);
      if (disposed) return;
      if (!updated) {
        stop();
        notify('La sessione di ' + tab.name + ' è cambiata. Scarica una copia per conservare le modifiche.');
        return;
      }
      revision++;
      tab.hasDraft = true;
      savedHash = hash;
      notify('Bozza salvata sul dispositivo · ' + tab.name);
    } catch {
      if (!disposed) notify('Bozza non salvata per ' + tab.name + '. Scarica il PDF per conservare le modifiche.');
    } finally {
      running = false;
      if (pending) schedule();
    }
  }
  function stop() {
    disposed = true;
    clearTimeout(timer);
    view.removeEventListener('pointerdown', startStroke, true);
    view.removeEventListener('pointerup', releaseStroke, true);
    view.removeEventListener('pointercancel', releaseStroke, true);
    for (const event of events) view.removeEventListener(event, schedule, true);
    tab.app.eventBus.off('annotationeditorstateschanged', schedule);
  }
  view.addEventListener('pointerdown', startStroke, true);
  view.addEventListener('pointerup', releaseStroke, true);
  view.addEventListener('pointercancel', releaseStroke, true);
  for (const event of events) view.addEventListener(event, schedule, true);
  tab.app.eventBus.on('annotationeditorstateschanged', schedule);
  return stop;
}
