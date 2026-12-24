import { writeDraft } from './session.js';
import { t } from './language.js';

// PDF.js editors can mutate an existing storage entry in place. Compare the
// serialized edits after user activity, including undo back to empty storage.
export function watchDraft(tab, view, revision, notify) {
  const pdf = tab.app.pdfDocument;
  let savedHash = '', running = null, disposed = false, pending = false;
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
      notify(t('Salvataggio del disegno · ', 'Saving drawing · ') + tab.name);
      clearTimeout(timer);
      timer = undefined;
      schedule();
    }
  }
  const events = ['input', 'change', 'pointerup', 'keyup', 'focusout', 'drop'];
  const schedule = () => {
    pending = true;
    if (!running && !disposed && !timer) timer = setTimeout(flush, 400);
  };
  // The dialog for image signatures and profile suggestions can finish
  // asynchronously, without another click inside the PDF frame.
  const edits = ['annotationeditorstateschanged','annotationeditorparamschanged','switchannotationeditormode'];
  function flushSoon() {
    if (disposed) return;
    clearTimeout(timer);
    timer = undefined;
    if (running) pending = true;
    else if (!drawingPointers.size) timer = setTimeout(flush,0);
  }
  const visibility = () => { if (document.hidden || tab.frame.hidden) flushSoon(); };
  const observer = new MutationObserver(visibility);
  observer.observe(tab.frame,{attributes:true,attributeFilter:['hidden']});
  document.addEventListener('visibilitychange',visibility);
  function flush() {
    timer = undefined;
    if (disposed || running || drawingPointers.size) return;
    pending = false;
    running = persist().finally(() => {
      running = null;
      if (pending) schedule();
    });
    return running;
  }
  // A move must include edits made during the debounce or an earlier write.
  tab.flushDraft = async () => {
    if (running) await running;
    clearTimeout(timer);
    await flush();
    return !disposed && !drawingPointers.size && savedHash === pdf.annotationStorage.serializable.hash;
  };
  async function persist() {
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
        notify(t('La sessione di ' + tab.name + ' è cambiata. Scarica una copia per conservare le modifiche.', 'Session changed for ' + tab.name + '. Download a copy to keep your edits.'));
        return;
      }
      revision++;
      tab.hasDraft = true;
      savedHash = hash;
      notify(t('Bozza salvata sul dispositivo · ', 'Draft saved on device · ') + tab.name);
    } catch {
      if (!disposed) notify(t('Bozza non salvata per ' + tab.name + '. Scarica il PDF per conservare le modifiche.', 'Draft not saved for ' + tab.name + '. Download the PDF to keep your edits.'));
    }
  }
  function stop() {
    disposed = true;
    clearTimeout(timer);
    view.removeEventListener('pointerdown', startStroke, true);
    view.removeEventListener('pointerup', releaseStroke, true);
    view.removeEventListener('pointercancel', releaseStroke, true);
    for (const event of events) view.removeEventListener(event, schedule, true);
    observer.disconnect();
    document.removeEventListener('visibilitychange',visibility);
    for (const event of edits) tab.app.eventBus.off(event,schedule);
    view.removeEventListener('readeredit',flushSoon);
  }
  view.addEventListener('pointerdown', startStroke, true);
  view.addEventListener('pointerup', releaseStroke, true);
  view.addEventListener('pointercancel', releaseStroke, true);
  for (const event of events) view.addEventListener(event, schedule, true);
  for (const event of edits) tab.app.eventBus.on(event,schedule);
  view.addEventListener('readeredit',flushSoon);
  return stop;
}
