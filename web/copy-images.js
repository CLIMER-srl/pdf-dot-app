import { t } from './language.js';

// Read the decoded PDF image, independently of page rotation, zoom and overlays.
async function* pageImages(page, lib) {
  const { fnArray, argsArray } = await page.getOperatorList({ annotationMode: lib.AnnotationMode.DISABLE });
  const seen = new Set();
  for (let i = 0; i < fnArray.length; i++) {
    const op = fnArray[i];
    const args = argsArray[i];
    if (op === lib.OPS.paintImageXObject || op === lib.OPS.paintImageXObjectRepeat) {
      const id = args[0];
      if (seen.has(id)) continue;
      seen.add(id);
      const objects = id.startsWith('g_') ? page.commonObjs : page.objs;
      const image = await new Promise((resolve, reject) => objects.get(id, resolve, reject));
      if (image) yield { image };
    } else if (op === lib.OPS.paintImageMaskXObject) {
      // 1-bit scans can be stored as masks. getOperatorList never groups them
      // into the Repeat and Group forms, which exist only while rendering.
      const id = args[0].data;
      if (seen.has(id)) continue;
      seen.add(id);
      const image = await new Promise((resolve, reject) => page.objs.get(id, resolve, reject));
      if (image) yield { image, mask: true };
    } else if (op === lib.OPS.paintInlineImageXObject) {
      yield { image: args[0] };
    } else if (op === lib.OPS.paintInlineImageXObjectGroup) {
      for (const crop of args[1]) yield { image: args[0], crop };
    }
  }
}

function rasterSource(doc, lib, image, mask) {
  if (image.bitmap && !mask) return image.bitmap;
  const canvas = doc.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  const ctx = canvas.getContext('2d');
  if (image.bitmap) {
    // A mask has only opacity: show it as black on white paper.
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image.bitmap, 0, 0);
  } else lib.putBinaryImageData(ctx, mask ? { ...image, kind: lib.ImageKind.GRAYSCALE_1BPP } : image);
  return canvas;
}

function draw(doc, source, { x, y, w, h }, limit) {
  const scale = Math.min(1, limit / Math.max(w, h));
  const canvas = doc.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  canvas.getContext('2d').drawImage(source, x, y, w, h, 0, 0, canvas.width, canvas.height);
  return canvas;
}

export function attachImageCopy(view, app) {
  const doc = view.document;
  const lib = view.pdfjsLib;
  const menu = doc.createElement('button');
  menu.type = 'button';
  menu.id = 'readerCopyImages';
  menu.className = 'toolbarButton labeled';
  menu.setAttribute('aria-haspopup', 'dialog');
  const label = doc.createElement('span');
  label.textContent = t('Copia immagine…', 'Copy image…');
  menu.title = t('Copia un’immagine della pagina negli appunti', 'Copy an image from the page to the clipboard');
  menu.append(label);
  doc.getElementById('secondaryToolbarButtonContainer').prepend(menu);
  const dialog = doc.createElement('dialog');
  dialog.id = 'readerImagesDialog';
  dialog.setAttribute('aria-labelledby', 'readerImagesTitle');
  dialog.setAttribute('aria-describedby', 'readerImagesStatus');
  dialog.innerHTML = '<h2 id="readerImagesTitle"></h2><p id="readerImagesStatus" role="status"></p><div id="readerImagesList" role="group"></div><button type="button"></button>';
  const title = dialog.querySelector('h2');
  const status = dialog.querySelector('p');
  const list = dialog.querySelector('div');
  const close = dialog.querySelector('button');
  const nativeCopy = doc.createElement('div');
  // The viewer's general copy handler handles selected annotations. Keep a
  // native copy from the image preview within the dialog.
  dialog.addEventListener('copy', event => event.stopPropagation());
  list.after(nativeCopy);
  const css = doc.createElement('link');
  css.rel = 'stylesheet';
  css.href = new URL('./copy-images.css', import.meta.url).href;
  doc.head.append(css);
  doc.body.append(dialog);
  let generation = 0;
  close.onclick = () => dialog.close();
  dialog.onclose = () => {
    generation++;
    list.replaceChildren();
    nativeCopy.replaceChildren();
    doc.getElementById('secondaryToolbarToggleButton').focus();
  };
  menu.onclick = async () => {
    app.secondaryToolbar.close();
    const pageNumber = app.page;
    const current = ++generation;
    let copyAttempt = 0;
    list.replaceChildren();
    // All dialog text is set here: the language can change while the PDF is open.
    close.textContent = t('Chiudi', 'Close');
    list.setAttribute('aria-label', t('Immagini della pagina', 'Page images'));
    title.textContent = t('Immagini · Pagina ', 'Images · Page ') + pageNumber;
    status.textContent = t('Caricamento immagini…', 'Loading images…');
    dialog.showModal();
    try {
      const page = await app.pdfDocument.getPage(pageNumber);
      // Share a decoded source between entries from the same PDF.js image atlas.
      const sources = new WeakMap();
      for await (const { image, mask, crop = { x: 0, y: 0, w: image.width, h: image.height } } of pageImages(page, lib)) {
        if (generation !== current || !dialog.open) return;
        if (!sources.has(image)) sources.set(image, rasterSource(doc, lib, image, mask));
        const source = sources.get(image);
        const button = doc.createElement('button');
        button.type = 'button';
        const name = t('Immagine ', 'Image ') + (list.childElementCount + 1);
        button.append(draw(doc, source, crop, 112), name + ' · ' + crop.w + ' × ' + crop.h + ' px');
        button.onclick = async () => {
          const attempt = ++copyAttempt;
          nativeCopy.replaceChildren();
          let canvas;
          try {
            canvas = draw(doc, source, crop, Infinity);
            if (!view.navigator.clipboard?.write || !view.ClipboardItem) throw Error();
            const png = new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(Error()), 'image/png'));
            // Start the write within the click gesture, even when encoding is asynchronous.
            await view.navigator.clipboard.write([new view.ClipboardItem({ 'image/png': png })]);
            if (generation === current && copyAttempt === attempt) status.textContent = name + t(' copiata negli appunti.', ' copied to the clipboard.');
          } catch {
            if (generation !== current || copyAttempt !== attempt || !dialog.open) return;
            if (!canvas) {
              status.textContent = t('Impossibile preparare questa immagine.', 'This image could not be prepared.');
              return;
            }
            // Some browsers only allow native copy. An embedded PNG in the
            // selection also survives pasting into another rich-text application.
            const img = doc.createElement('img');
            img.alt = name;
            img.src = canvas.toDataURL('image/png');
            const preview = doc.createElement('div');
            preview.contentEditable = 'true';
            preview.onbeforeinput = event => event.preventDefault();
            preview.setAttribute('aria-label', name);
            preview.append(img);
            const copy = doc.createElement('button');
            copy.type = 'button';
            copy.textContent = t('Copia con il browser', 'Copy with the browser');
            copy.onclick = () => {
              preview.focus();
              const range = doc.createRange();
              range.selectNode(img);
              const selection = view.getSelection();
              selection.removeAllRanges();
              selection.addRange(range);
              status.textContent = doc.execCommand('copy')
                ? name + t(' copiata negli appunti.', ' copied to the clipboard.')
                : t('Usa il menu dell’immagine e scegli Copia immagine.', 'Use the image menu and choose Copy image.');
            };
            nativeCopy.replaceChildren(preview, copy);
            status.textContent = t('Usa il comando del browser per copiare questa immagine.', 'Use the browser command to copy this image.');
            copy.focus();
          }
        };
        list.append(button);
        // Da tastiera si parte dalla prima immagine, se il focus è ancora su Chiudi.
        if (list.childElementCount === 1 && (doc.activeElement === close || doc.activeElement === dialog)) button.focus();
      }
      if (generation === current && !copyAttempt) status.textContent = list.childElementCount
        ? t('Seleziona un’immagine da copiare negli appunti.', 'Choose an image to copy to the clipboard.')
        : t('La pagina non contiene immagini raster.', 'This page contains no raster images.');
    } catch {
      if (generation === current) status.textContent = t('Impossibile leggere le immagini della pagina.', 'The page images could not be read.');
    }
  };
  return () => { generation++; menu.remove(); dialog.remove(); css.remove(); };
}
