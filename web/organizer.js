import { t } from './language.js';
import './vendor/pdf-lib.min.js';
import { copyPages } from './copy-pages.js';
import { parseOrder as pageOrder, pageList, normalizeAngle } from './page-order.js';
const { PDFDocument, degrees } = globalThis.PDFLib;
const el = id => document.getElementById(id);
export function organize(tab) {
  const dialog = el('organizer'), form = el('export');
  form.reset();
  const list = pageList(tab.app.pdfDocument);
  const operation = new AbortController();
  dialog.addEventListener('close', () => { operation.abort(); list.stop(); }, { once: true });
  el('organizerStatus').textContent = t('La copia contiene le pagine selezionate. Firme digitali, indice e moduli interattivi richiedono il documento originale.', 'The copy contains the selected pages. Digital signatures, bookmarks and interactive forms require the original document.');
  el('cancel').onclick = () => dialog.close();
  const submit = form.querySelector('button.primary');
  const status = el('organizerStatus');
  const format = el('exportFormat'), partSize = el('partSize');
  function showFormat() {
    const split = format.value === 'zip';
    el('partSizeLabel').hidden = !split;
    partSize.disabled = !split;
    submit.textContent = split ? t('Esporta ZIP', 'Export ZIP') : t('Esporta copia', 'Export copy');
  }
  format.onchange = showFormat;
  const key = 'reader-order-' + tab.id;
  try {
    const saved = JSON.parse(localStorage.getItem(key));
    if (saved && list.restore(saved)) {
      el('angle').value = saved.angle;
      format.value = saved.format;
      partSize.value = saved.partSize;
      status.textContent = t('Organizzazione recuperata.', 'Page arrangement recovered.') +
        (saved.merge ? t(' Seleziona di nuovo i PDF da aggiungere.', ' Re-select the PDFs to append.') : '');
    }
  } catch {}
  const remember = event => {
    if (!dialog.open || event.target.id === 'cancel' || el('range').hasAttribute('aria-invalid')) return;
    try {
      localStorage.setItem(key,JSON.stringify({...list.snapshot(),angle:el('angle').value,
        format:format.value,partSize:partSize.value,merge:!!el('merge').files.length}));
    } catch { status.textContent = t('Impossibile salvare l’ordine delle pagine.', 'Could not save page order.'); }
  };
  for (const type of ['input','change','click','drop']) form.addEventListener(type,remember,{signal:operation.signal});
  dialog.addEventListener('close', () => { try { localStorage.removeItem(key); } catch {} }, {once:true});
  showFormat();
  submit.disabled = false;
  form.onsubmit = event => {
    event.preventDefault();
    exportPages(false);
  };
  el('extractPages').onclick = () => exportPages(true);
  async function exportPages(extract) {
    if (submit.disabled) return;
    submit.disabled = true;
    try {
      const current = tab.app.pdfDocument;
      const all = pageOrder(el('range').value, current.numPages);
      const selected = list.selection();
      const include = (_, i) => !extract || selected[i];
      const order = all.filter(include);
      if (!order.length) throw Error(t('Seleziona almeno una pagina da estrarre.', 'Select at least one page to extract.'));
      const rotation = Number(el('angle').value);
      // Rotazioni scelte sulle miniature, voce per voce; si sommano a /Rotate del file.
      const chosen = list.rotations().filter(include);
      const turns = chosen.length === order.length ? chosen : order.map(() => 0);
      const extra = extract ? [] : [...el('merge').files];
      const split = !extract && format.value === 'zip';
      const size = partSize.valueAsNumber;
      const data = current.annotationStorage.size ? await current.saveDocument() : await current.getData();
      const source = await PDFDocument.load(new Uint8Array(data));
      const result = await PDFDocument.create();
      const copies = await copyPages(result, source, order);
      for (const [position, page] of copies.entries()) {
        page.setRotation(degrees(normalizeAngle(page.getRotation().angle + turns[position] + rotation)));
        result.addPage(page);
      }
      for (const file of extra) {
        operation.signal.throwIfAborted();
        const next = await PDFDocument.load(await file.arrayBuffer());
        for (const page of await copyPages(result, next, next.getPageIndices())) result.addPage(page);
      }
      let blob;
      if (split) {
        const {splitPdf} = await import('./split-pdf.js');
        blob = await splitPdf(result,size,operation.signal,(n,total) => {
          status.textContent = t('Preparazione del PDF ', 'Preparing PDF ') + n + t(' di ', ' of ') + total + '…';
        });
      } else {
        blob = new Blob([await result.save()], {type:'application/pdf'});
      }
      operation.signal.throwIfAborted();
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      const suffix = extract ? t('-estratto.pdf', '-extract.pdf') : split ? t('-parti.zip', '-parts.zip') : t('-pagine.pdf', '-pages.pdf');
      link.download = tab.name.replace(/\.pdf$/i,'') + suffix;
      link.click(); setTimeout(() => URL.revokeObjectURL(link.href), 60000);
      dialog.close();
    } catch (error) {
      if (!operation.signal.aborted) status.textContent = /encrypt/i.test(error.message) ? t('Esportazione non disponibile per PDF cifrati.', 'Encrypted PDFs cannot be exported.') : error.message;
    } finally { if (!operation.signal.aborted) submit.disabled = false; }
  }
  dialog.showModal();
}
