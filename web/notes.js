import { pageBox } from './area-highlight.js';

// Use PDF.js's comment editor and a small Highlight anchor. Both the text
// and the popup travel with the annotation, including on scanned pages.
export function placeNote(tab, tell, t) {
  const { app, frame } = tab;
  const view = frame.contentWindow;
  const viewer = app.pdfViewer;
  const manager = viewer._layerProperties.annotationEditorUIManager;
  if (!manager?.hasCommentManager()) {
    tell(t('Commenti non disponibili per questo PDF.', 'Comments unavailable for this PDF.'));
    return;
  }
  const { NONE, HIGHLIGHT } = view.pdfjsLib.AnnotationEditorType;
  const container = viewer.container;
  const cancel = new AbortController();
  const { signal } = cancel;
  const reset = () => {
    cancel.abort();
    container.style.cursor = '';
    tell('');
    tab.cancelNote = null;
  };
  tab.cancelNote?.();
  tab.cancelNote = reset;
  app.eventBus.dispatch('switchannotationeditormode', {source:view, mode:NONE});
  container.style.cursor = 'crosshair';
  container.focus({preventScroll:true});
  tell(t('Scegli un punto sulla pagina. Invio per il centro, Esc per annullare.', 'Choose a point on the page. Enter for the centre, Esc to cancel.'));

  function open(page, x, y) {
    if (!page?.annotationEditorLayer?.annotationEditorLayer) return;
    const rect = page.div.getBoundingClientRect();
    const { viewport } = page;
    const point = viewport.convertToPdfPoint(
      (x - rect.left - page.div.clientLeft) * viewport.width / page.div.clientWidth,
      (y - rect.top - page.div.clientTop) * viewport.height / page.div.clientHeight);
    const [left,bottom,right,top] = viewport.viewBox;
    const px = Math.max(left, Math.min(point[0] - 4, right - 8));
    const py = Math.max(bottom, Math.min(point[1] - 4, top - 8));
    const box = pageBox([px,py], [px+8,py+8], viewport.viewBox);
    reset();
    manager.editComment({
      getData: () => ({contentsObj:{str:''}}),
      hasDefaultPopupPosition: () => true,
      focusCommentButton: () => container.focus({preventScroll:true}),
      set comment(value) {
        if (!value.trim()) return;
        const create = () => {
          const layer = page.annotationEditorLayer?.annotationEditorLayer;
          const editor = layer?.createAndAddNewEditor({offsetX:0,offsetY:0}, false, {
            boxes:[box], methodOfCreation:'note'
          });
          if (editor) editor.comment = value;
          else tell(t('Pagina non disponibile. Riprova.', 'Page unavailable. Try again.'));
          view.setTimeout(() => app.eventBus.dispatch('switchannotationeditormode', {source:view, mode:NONE}));
        };
        if (manager.getMode() === HIGHLIGHT) return create();
        // A pending switch to NONE can finish first. switchToMode's one-shot
        // callback would consume that event and lose the user's comment.
        const ready = ({mode}) => {
          if (mode !== HIGHLIGHT) return;
          view.clearTimeout(timer);
          app.eventBus.off('annotationeditormodechanged',ready);
          create();
        };
        const timer = view.setTimeout(() => {
          app.eventBus.off('annotationeditormodechanged',ready);
          tell(t('Nota non inserita. Riprova.', 'Note not added. Try again.'));
        },10000);
        app.eventBus.on('annotationeditormodechanged',ready);
        app.eventBus.dispatch('showannotationeditorui',{source:manager,mode:HIGHLIGHT});
      }
    }, Math.min(x, Math.max(0, view.innerWidth - 350)), y);
  }
  container.addEventListener('click', event => {
    const page = event.target.closest('.page');
    if (!page) return;
    event.preventDefault();
    event.stopPropagation();
    open(viewer.getPageView(Number(page.dataset.pageNumber)-1), event.clientX, event.clientY);
  }, {capture:true, signal});
  view.addEventListener('keydown', event => {
    if (event.key !== 'Escape' && event.key !== 'Enter') return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Escape') return reset();
    const page = viewer.getPageView(app.page - 1);
    const rect = page.div.getBoundingClientRect();
    open(page, (Math.max(0,rect.left)+Math.min(view.innerWidth,rect.right))/2,
      (Math.max(0,rect.top)+Math.min(view.innerHeight,rect.bottom))/2);
  }, {capture:true, signal});
  view.document.querySelector('#toolbarContainer').addEventListener('pointerdown', reset, {signal});
}
