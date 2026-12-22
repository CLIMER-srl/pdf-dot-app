import './vendor/pdf-lib.min.js';
import { parseOrder as pageOrder, pageList } from './page-order.js';
const { PDFDocument, degrees } = globalThis.PDFLib;
const el = id => document.getElementById(id);
export function organize(tab) {
  const dialog = el('organizer'), form = el('export');
  form.reset();
  const list = pageList(tab.app.pdfDocument);
  const operation = new AbortController();
  dialog.addEventListener('close', () => { operation.abort(); list.stop(); }, { once: true });
  el('organizerStatus').textContent = 'La copia contiene le pagine selezionate. Firme digitali, indice e moduli interattivi richiedono il documento originale.';
  el('cancel').onclick = () => dialog.close();
  const submit = form.querySelector('button.primary');
  const status = el('organizerStatus');
  const format = el('exportFormat'), partSize = el('partSize');
  function showFormat() {
    const split = format.value === 'zip';
    el('partSizeLabel').hidden = !split;
    partSize.disabled = !split;
    submit.textContent = split ? 'Esporta ZIP' : 'Esporta copia';
  }
  format.onchange = showFormat;
  showFormat();
  submit.disabled = false;
  form.onsubmit = async event => {
    event.preventDefault();
    submit.disabled = true;
    try {
      const current = tab.app.pdfDocument;
      const order = pageOrder(el('range').value, current.numPages);
      const rotation = Number(el('angle').value);
      const extra = [...el('merge').files];
      const split = format.value === 'zip';
      const size = partSize.valueAsNumber;
      const data = current.annotationStorage.size ? await current.saveDocument() : await current.getData();
      const source = await PDFDocument.load(new Uint8Array(data));
      const result = await PDFDocument.create();
      const copies = await result.copyPages(source, [...new Set(order)]);
      const unique = new Map([...new Set(order)].map((page,i) => [page,copies[i]]));
      for (const index of order) {
        const page = unique.get(index) || (await result.copyPages(source,[index]))[0];
        unique.delete(index);
        page.setRotation(degrees((page.getRotation().angle + rotation) % 360));
        result.addPage(page);
      }
      for (const file of extra) {
        operation.signal.throwIfAborted();
        const next = await PDFDocument.load(await file.arrayBuffer());
        for (const page of await result.copyPages(next, next.getPageIndices())) result.addPage(page);
      }
      let blob;
      if (split) {
        const {splitPdf} = await import('./split-pdf.js');
        blob = await splitPdf(result,size,operation.signal,(n,total) => {
          status.textContent = 'Preparazione del PDF ' + n + ' di ' + total + '…';
        });
      } else {
        blob = new Blob([await result.save()], {type:'application/pdf'});
      }
      operation.signal.throwIfAborted();
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = tab.name.replace(/\.pdf$/i,'') + (split ? '-parti.zip' : '-pagine.pdf');
      link.click(); setTimeout(() => URL.revokeObjectURL(link.href), 60000);
      dialog.close();
    } catch (error) {
      if (!operation.signal.aborted) status.textContent = /encrypt/i.test(error.message) ? 'Esportazione non disponibile per PDF cifrati.' : error.message;
    } finally { if (!operation.signal.aborted) submit.disabled = false; }
  };
  dialog.showModal();
}
