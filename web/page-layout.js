// A reading layout combines PDF.js scrolling and page pairing. The native
// controls remain available for other combinations such as horizontal scroll.
export function attachPageLayout(view, app) {
  const { ScrollMode, SpreadMode } = view.PDFViewerApplicationConstants;
  const viewer = app.pdfViewer;
  const doc = view.document;
  const layouts = [
    {id:'single', name:'Pagina singola', scroll:ScrollMode.PAGE, spread:SpreadMode.NONE},
    {id:'continuous', name:'Scorrimento continuo', scroll:ScrollMode.VERTICAL, spread:SpreadMode.NONE},
    {id:'double', name:'Doppia pagina', scroll:ScrollMode.PAGE, spread:SpreadMode.ODD}
  ];
  const label = doc.createElement('label');
  label.className = 'readerPageLayout';
  label.append('Vista pagine');
  const select = doc.createElement('select');
  const custom = new view.Option('Personalizzata','custom');
  custom.disabled = true;
  select.add(custom);
  for (const layout of layouts) select.add(new view.Option(layout.name,layout.id));
  label.append(select);
  doc.getElementById('secondaryToolbarButtonContainer').prepend(label);
  const css = doc.createElement('link');
  css.rel = 'stylesheet';
  css.href = new URL('./page-layout.css',import.meta.url).href;
  doc.head.append(css);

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
    for (const event of events) app.eventBus.off(event,sync);
    label.remove();
    css.remove();
  };
}
