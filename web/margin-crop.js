import { t } from './language.js';

// Normalized margins in unrotated page coordinates, clockwise from the left.
// Keep faint marks and isolated details, including page numbers and hairlines.
export function whiteMargins(data, width, height, annotations = []) {
  let l = width, r = 0, top = height, bottom = 0;
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i += 4) {
      if (!data[i+3] || (data[i] >= 249 && data[i+1] >= 249 && data[i+2] >= 249)) continue;
      l = Math.min(l,x);
      r = Math.max(r,x+1);
      top = Math.min(top,y);
      bottom = Math.max(bottom,y+1);
    }
  }
  // Some widgets and notes are painted in separate HTML layers.
  for (const [x1,y1,x2,y2] of annotations) {
    if (Math.max(x1,x2) <= 0 || Math.min(x1,x2) >= width ||
        Math.max(y1,y2) <= 0 || Math.min(y1,y2) >= height) continue;
    l = Math.min(l,x1,x2);
    r = Math.max(r,x1,x2);
    top = Math.min(top,y1,y2);
    bottom = Math.max(bottom,y1,y2);
  }
  if (l >= r || top >= bottom) return null;
  const pad = Math.max(3, Math.min(width,height) * .018);
  // Limit the total crop, not each side. A narrow column can sit entirely
  // on the right, while a lone page number must not fill the whole screen.
  const axis = (start,end,size) => {
    let a = Math.max(0,(start-pad)/size), b = Math.max(0,(end-pad)/size);
    if (a+b > .76) {
      a = Math.min(a, Math.max(.38,.76-b));
      b = .76-a;
    }
    return [a,b];
  };
  const [left,right] = axis(l,width-r,width);
  const [above,below] = axis(top,height-bottom,height);
  const margins = [left,above,right,below];
  return margins.some(v => v > .01) ? margins : null;
}

async function measure(page, doc, signal) {
  // Independent of the reader zoom, theme, rotation and partially rendered tiles.
  const base = page.getViewport({scale:1, rotation:0});
  const viewport = page.getViewport({scale:1024 / Math.max(base.width,base.height), rotation:0});
  const canvas = doc.createElement('canvas');
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  const ctx = canvas.getContext('2d',{willReadFrequently:true});
  const task = page.render({canvas,canvasContext:ctx,viewport,background:'white',
    annotationMode:3 /* PDF.js AnnotationMode.ENABLE_STORAGE, include edits */});
  const cancel = () => task.cancel();
  signal.addEventListener('abort',cancel,{once:true});
  try {
    await task.promise;
    const notes = await page.getAnnotations({intent:'display'});
    const rects = notes.filter(a => a.rect && a.subtype !== 'Popup')
      .map(a => viewport.convertToViewportRectangle(a.rect));
    const {width,height} = canvas;
    return whiteMargins(ctx.getImageData(0,0,width,height).data,width,height,rects);
  } finally {
    signal.removeEventListener('abort',cancel);
    canvas.width = canvas.height = 0;
  }
}

function resize(sheet, margins) {
  const {viewport,div} = sheet;
  const turns = (viewport.rotation / 90 + 4) % 4;
  const [left,top,right,bottom] = margins.map((_,i) => margins[(i + 4 - turns) % 4]);
  const width = viewport.width / viewport.scale;
  const height = viewport.height / viewport.scale;
  let box = sheet.readerCrop?.box;
  if (!box) {
    box = div.ownerDocument.createElement('div');
    box.className = 'readerCropBox';
    div.replaceWith(box);
    box.append(div);
  }
  const scaled = n => 'calc(var(--scale-factor) * ' + n + 'px)';
  box.style.width = scaled(width * (1-left-right));
  box.style.height = scaled(height * (1-top-bottom));
  box.style.setProperty('--crop-x',scaled(-width * left));
  box.style.setProperty('--crop-y',scaled(-height * top));
  sheet.readerCrop = {
    box, margins,
    width: viewport.width / sheet.scale * (1-left-right),
    height: viewport.height / sheet.scale * (1-top-bottom),
  };
}

export function attachMarginCrop(view, app, layout) {
  const {pdfViewer:viewer,eventBus:bus} = app;
  const doc = view.document, scroller = viewer.container;
  const label = doc.createElement('label');
  label.className = 'readerTrim';
  const toggle = doc.createElement('input');
  toggle.type = 'checkbox';
  toggle.id = 'readerTrimMargins';
  const status = doc.createElement('output');
  status.id = 'readerTrimStatus';
  status.className = 'readerTrimStatus';
  toggle.setAttribute('aria-describedby',status.id);
  label.append(toggle,t('Ritaglia margini bianchi','Trim white margins'));
  label.title = t('Solo in lettura. Il PDF rimane invariato.', 'Reading only. The PDF stays unchanged.');
  layout.after(label,status);

  const measured = new Map();
  let controller, frame = 0, busy = false;
  function report() {
    const page = viewer.getPageView(viewer.currentPageNumber - 1);
    const result = measured.get(page);
    const text = !toggle.checked ? '' :
      result === undefined ? t('Analisi della pagina…','Analyzing page…') :
      result === false ? t('Analisi non riuscita. Pagina intera.', 'Analysis failed. Showing full page.') :
      result === null ? t('Nessun margine da ritagliare.', 'No margins to trim.') :
      t('Solo in lettura', 'Reading only');
    if (status.textContent !== text) status.textContent = text;
  }

  // Preserve the point being read when a preceding page shrinks. If the
  // reader was at the top, keep the top of the new box in view.
  function reflow(change) {
    const page = viewer.getPageView(viewer.currentPageNumber-1);
    if (!page?.div.isConnected) { change(); return; }
    const sheet = page.div;
    const oldBox = page.readerCrop?.box || sheet;
    const oldY = oldBox.offsetTop + oldBox.clientTop;
    const topGap = oldY - scroller.scrollTop;
    const before = (scroller.scrollTop - sheet.offsetTop - sheet.clientTop) / page.scale;
    const center = (scroller.scrollLeft + scroller.clientWidth/2 - sheet.offsetLeft - sheet.clientLeft) / page.scale;
    const preset = viewer.currentScaleValue;
    change();
    if (['auto','page-fit','page-width','page-height'].includes(preset)) viewer.currentScaleValue = preset;
    const box = page.readerCrop?.box || sheet;
    const y = box.offsetTop + box.clientTop;
    scroller.scrollTop = topGap >= -2 ? y - Math.max(0,topGap) : Math.max(y, Math.min(y + box.clientHeight - 1,
      sheet.offsetTop + sheet.clientTop + before * page.scale));
    scroller.scrollLeft = ['page-width','page-fit'].includes(preset) ? 0 :
      sheet.offsetLeft + sheet.clientLeft + center * page.scale - scroller.clientWidth/2;
    viewer.update();
  }

  function schedule() {
    if (!controller || frame || busy) return;
    frame = view.requestAnimationFrame(next);
  }
  async function next() {
    frame = 0;
    if (!controller || !scroller.clientWidth) return;
    report();
    const sheet = viewer._getVisiblePages().views.map(item => item.view)
      .find(item => item.pdfPage && !measured.has(item));
    if (!sheet) return;
    const {signal} = controller;
    busy = true;
    try {
      const margins = await measure(sheet.pdfPage,doc,signal);
      if (signal.aborted) return;
      measured.set(sheet,margins);
      if (margins && sheet.div.isConnected) reflow(() => resize(sheet,margins));
      else if (margins) resize(sheet,margins);
    } catch {
      if (!signal.aborted) measured.set(sheet,false);
    } finally {
      busy = false;
      schedule();
    }
  }
  function rotate() {
    if (!controller) return;
    reflow(() => {
      for (const [sheet,margins] of measured) if (margins) resize(sheet,margins);
    });
    schedule();
  }
  function clear() {
    controller?.abort();
    controller = null;
    view.cancelAnimationFrame(frame);
    frame = 0;
    for (const sheet of measured.keys()) {
      if (!sheet.readerCrop) continue;
      sheet.readerCrop.box.replaceWith(sheet.div);
      delete sheet.readerCrop;
    }
    measured.clear();
  }
  toggle.onchange = () => {
    if (toggle.checked) {
      controller = new AbortController();
      schedule();
    } else reflow(clear);
    report();
  };
  const events = ['pagerendered','updateviewarea','pagechanging','pagesloaded'];
  for (const event of events) bus.on(event,schedule);
  bus.on('rotationchanging',rotate);
  return () => {
    for (const event of events) bus.off(event,schedule);
    bus.off('rotationchanging',rotate);
    clear();
    label.remove();
    status.remove();
  };
}
