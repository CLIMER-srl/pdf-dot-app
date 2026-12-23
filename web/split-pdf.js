import { t } from './language.js';
import {Zip, ZipPassThrough} from './vendor/fflate.js';
import { copyPages } from './copy-pages.js';

// Each output document owns its copied pages and resources. Stream completed
// parts into the archive without recompressing PDF streams already compressed.
export async function splitPdf(source, partSize, signal, progress) {
  if (!Number.isSafeInteger(partSize) || partSize < 1) throw Error(t('Inserisci un numero intero positivo di pagine per file.', 'Enter a positive whole number of pages per file.'));
  const count = source.getPageCount();
  const total = Math.ceil(count / partSize);
  const digits = Math.max(2, String(total).length);
  const chunks = [];
  const zip = new Zip((error, chunk) => {
    if (error) throw error;
    chunks.push(chunk);
  });
  for (let first = 0; first < count; first += partSize) {
    signal.throwIfAborted();
    const number = Math.floor(first / partSize) + 1;
    progress(number, total);
    const doc = await globalThis.PDFLib.PDFDocument.create();
    const length = Math.min(partSize, count-first);
    const indices = Array.from({length}, (_,i) => first+i);
    for (const page of await copyPages(doc, source, indices)) doc.addPage(page);
    const entry = new ZipPassThrough(t('parte-', 'part-') + String(number).padStart(digits,'0') + '.pdf');
    zip.add(entry);
    entry.push(await doc.save(), true);
    // Let progress paint and cancellation run even for many one-page files.
    await new Promise(resolve => setTimeout(resolve,0));
  }
  signal.throwIfAborted();
  zip.end();
  return new Blob(chunks, {type:'application/zip'});
}
