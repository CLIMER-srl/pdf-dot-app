import { t } from './language.js';
import { attachMarginCrop } from './margin-crop.js';
// A reading layout combines PDF.js scrolling and page pairing. The native
// controls remain available for other combinations such as horizontal scroll.
export function attachPageLayout(view, app) {
  const { ScrollMode, SpreadMode } = view.PDFViewerApplicationConstants;
  const viewer = app.pdfViewer;
  const doc = view.document;
  const layouts = [
    {id:'single', name:t('Pagina singola', 'Single page'), scroll:ScrollMode.PAGE, spread:SpreadMode.NONE},
    {id:'continuous', name:t('Scorrimento continuo', 'Continuous scrolling'), scroll:ScrollMode.VERTICAL, spread:SpreadMode.NONE},
    {id:'double', name:t('Doppia pagina', 'Two pages'), scroll:ScrollMode.PAGE, spread:SpreadMode.ODD}
  ];
  const label = doc.createElement('label');
  label.className = 'readerPageLayout';
  label.append(t('Vista pagine', 'Page layout'));
  const select = doc.createElement('select');
  const custom = new view.Option(t('Personalizzata', 'Custom'),'custom');
  custom.disabled = true;
  select.add(custom);
  for (const layout of layouts) select.add(new view.Option(layout.name,layout.id));
  label.append(select);
  doc.getElementById('secondaryToolbarButtonContainer').prepend(label);
  const zoom = doc.getElementById('scaleSelectContainer');
  const zoomToolbar = zoom.parentElement;
  const narrow = view.matchMedia('(max-width: 560px)');
  function placeZoomControl() {
    if (narrow.matches) label.after(zoom);
    else zoomToolbar.append(zoom);
  }
  narrow.addEventListener('change',placeZoomControl);
  placeZoomControl();
  const css = doc.createElement('link');
  css.rel = 'stylesheet';
  css.href = new URL('./page-layout.css',import.meta.url).href;
  doc.head.append(css);
  const stopCrop = attachMarginCrop(view, app, label);

  function sync() {
    const current = layouts.find(layout => layout.scroll === viewer.scrollMode && layout.spread === viewer.spreadMode);
    select.value = current?.id || 'custom';
    custom.hidden = !!current;
    // Mirror the engine's continuous-scroll restriction on very large PDFs.
    select.querySelector('[value="continuous"]').disabled = doc.getElementById('scrollVertical').disabled;
  }
  select.onchange = () => {
    const layout = layouts.find(item => item.id === select.value);
    if (!layout || !viewer.pagesCount) return;
    const page = viewer.currentPageNumber;
    viewer.scrollMode = layout.scroll;
    viewer.spreadMode = layout.spread;
    if (viewer.currentPageNumber !== page) viewer.currentPageNumber = page;
    sync();
  };
  const events = ['pagesinit','pagesloaded','scrollmodechanged','spreadmodechanged'];
  for (const event of events) app.eventBus.on(event,sync);
  select.onfocus = sync;
  sync();
  return () => {
    stopCrop();
    narrow.removeEventListener('change',placeZoomControl);
    zoomToolbar.append(zoom);
    for (const event of events) app.eventBus.off(event,sync);
    label.remove();
    css.remove();
  };
}
