import { t } from './language.js';
import { setupUpdates } from './updates.js';

async function save(name, bytes, mobile) {
  if (window.readerDesktop) return window.readerDesktop.save(name, bytes);
  if (!mobile && window.showSaveFilePicker) {
    const handle = await window.showSaveFilePicker({
      suggestedName:name, types:[{description:'PDF',accept:{'application/pdf':['.pdf']}}]
    });
    const stream = await handle.createWritable();
    try { await stream.write(bytes); await stream.close(); }
    catch (error) { await stream.abort().catch(() => {}); throw error; }
    return true;
  }
  download(name, bytes);
  return false;
}
function download(name, bytes) {
  const link = document.createElement('a');
  link.download = name;
  link.href = URL.createObjectURL(new Blob([bytes], {type:'application/pdf'}));
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}
async function flatten(tab, tell, signal) {
  await import('./vendor/pdf-lib.min.js');
  const result = await globalThis.PDFLib.PDFDocument.create();
  const pdf = tab.app.pdfDocument;
  const lib = tab.frame.contentWindow.pdfjsLib;
  for (let i=1; i<=pdf.numPages; i++) {
    signal.throwIfAborted();
    tell(t('Preparazione pagina ', 'Rendering page ') + i + ' / ' + pdf.numPages);
    const page = await pdf.getPage(i);
    const { width, height } = page.getViewport({scale:1});
    const scale = Math.min(2.5, 8192 / Math.max(width,height), Math.sqrt(16000000/(width*height)));
    const viewport = page.getViewport({scale});
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    await page.render({
      canvas, canvasContext:canvas.getContext('2d'), viewport,
      annotationMode:lib.AnnotationMode.ENABLE_STORAGE, intent:'print',
      optionalContentConfigPromise:pdf.getOptionalContentConfig({intent:'print'})
    }).promise;
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', .96));
    canvas.width = canvas.height = 0;
    const image = await result.embedJpg(await blob.arrayBuffer());
    result.addPage([width,height]).drawImage(image, {x:0,y:0,width,height});
  }
  return result.save();
}

export function attachDocumentActions(activeTab, tell, addFiles, mobile) {
  const desktop = window.readerDesktop;
  setupUpdates(desktop);
  desktop?.receive(({name,bytes}) => {
    if (bytes) addFiles([new File([bytes],name,{type:'application/pdf'})]);
    else tell(t('Impossibile leggere ', 'Cannot read ') + name);
  });
  window.launchQueue?.setConsumer(async ({files}) => {
    for (const handle of files || []) {
      try { addFiles([await handle.getFile()]); }
      catch { tell(t('Impossibile aprire il file selezionato.', 'Cannot open the selected file.')); }
    }
  });
  const share = document.getElementById('shareDocument');
  share.disabled = !mobile && !desktop && !navigator.canShare;
  if (desktop) {
    const label = () => { share.textContent = t('Salva e mostra nella cartella', 'Save and show in folder'); };
    document.getElementById('readerLanguage').addEventListener('change',label);
    label();
  }
  if (share.disabled) share.remove();
  for (const id of ['saveCopy','flatten','shareDocument']) {
    const button = document.getElementById(id);
    if (!button) continue;
    button.onclick = async () => {
      const tab = activeTab();
      const app = tab?.app;
      if (!app?.pdfDocument) return;
      const name = tab.name.replace(/\.pdf$/i,'');
      if (id === 'flatten' && !confirm(t(
        'Creare un PDF con le pagine come immagini? I campi e le annotazioni stampabili saranno incorporati. Il testo perderà la selezione.',
        'Create an image-based PDF? Form values and printable annotations will be included. Text will no longer be selectable.'))) return;
      button.disabled = true;
      try {
        app.pdfViewer._layerProperties.annotationEditorUIManager?.commitOrRemove();
        if (id === 'flatten') {
          const bytes = await flatten(tab, tell, tab.life.signal);
          tab.life.signal.throwIfAborted();
          download(name + '-flat.pdf', bytes);
          tell('');
          return;
        }
        const pdf = app.pdfDocument;
        const bytes = pdf.annotationStorage.size ? await pdf.saveDocument() : await pdf.getData();
        tab.life.signal.throwIfAborted();
        if (id === 'shareDocument') {
          if (mobile) { await mobile.share(tab.name,bytes); return; }
          if (desktop) {
            if (await desktop.save(name + '-copy.pdf',bytes,true)) {
              tell(t('Usa Condividi sul file selezionato nella cartella.', 'Use Share on the selected file in its folder.'));
            }
            return;
          }
          const files = [new File([bytes],tab.name,{type:'application/pdf'})];
          if (!navigator.canShare({files})) throw Error();
          await navigator.share({files});
        } else if (await save(name + '-copy.pdf', bytes, mobile)) {
          tell(t('Copia salvata.', 'Copy saved.'));
        }
      } catch (error) {
        if (error.name !== 'AbortError') tell(t('Operazione non riuscita. Riprova con il pulsante Scarica.', 'Operation failed. Try the Download button.'));
      } finally { button.disabled = false; }
    };
  }
}
