const language = globalThis.document?.getElementById('readerLanguage');
export const t = (it, en) => language?.value === 'en' ? en : it;

const translations = new Map([
  ['Vista divisa','Split view'],
  ['Nuova finestra','New window'], ['Sposta scheda in nuova finestra','Move tab to new window'],
  ['Strumenti','Tools'], ['Tema scuro','Dark theme'], ['Organizza pagine','Organize pages'],
  ['＋ Apri PDF','＋ Open PDF'], ['Apri un documento','Open a document'],
  ['Trascina qui i tuoi PDF oppure selezionali dal dispositivo.','Drop PDF files here or choose them from your device.'],
  ['Seleziona PDF','Choose PDF'], ['Aggiungi nota','Add note'], ['Profili e firme','Profiles and signatures'],
  ['Crea copia appiattita','Create flattened copy'], ['Condividi PDF','Share PDF'], ['Aggiornamenti','Updates'], ['Salva una copia','Save a copy'],
  ['Pagine, nell’ordine desiderato','Pages in the desired order'], ['Estrai in PDF','Extract to PDF'],
  ['Ometti una pagina per eliminarla o ripeti il numero per duplicarla. Con ↺ e ↻ sulle miniature (o i tasti R e Maiusc+R) ruoti solo le pagine che scegli.',
    'Omit a page to remove it or repeat its number to duplicate it. Rotate individual pages using ↺ and ↻ or R and Shift+R.'],
  ['Rotazione di tutte le pagine della copia','Rotate all pages in the copy'], ['Originale','Original'],
  ['Aggiungi altri PDF in coda','Append more PDF files'], ['Formato di esportazione','Export format'],
  ['PDF unico','Single PDF'], ['Dividi in più PDF (ZIP)','Split into PDF files (ZIP)'], ['Pagine per file','Pages per file'],
  ['Chiudi','Close'], ['Esporta copia','Export copy'], ['⬚ Area PNG','⬚ PNG area'],
  ['Lettura testo','Read text'], ['Vai al documento','Skip to document'], ['Apri cartella','Open folder'],
  ['Documenti aperti','Open documents'], ['Strumenti PDF','PDF tools'], ['Es. 3, 1-2, 3','e.g. 3, 1-2, 3'],
  ['⛶ Schermo intero','⛶ Full screen'], ['Leggi a schermo intero (Esc per uscire)','Read full screen (Esc to exit)'],
  ['Lettura a schermo intero','Full-screen reading'], ['✕ Esci','✕ Exit'],
  ['Esci dalla lettura a schermo intero (Esc)','Exit full screen (Esc)'],
  ['Pagina precedente','Previous page'], ['Pagina successiva','Next page'],
  ["Esporta un'area della pagina come immagine PNG",'Export part of the page as a PNG image'],
  ["selezione di un'area",'area selection'], ["Screenshot di un'area",'Area screenshot'],
  ["Trascina sulla pagina per selezionare un'area. Invio seleziona la parte visibile della pagina, le frecce spostano la selezione, Maiuscole e frecce la ridimensionano. Esc annulla.",
    'Drag on the page to select an area. Press Enter to select the visible part of the page, arrows to move, Shift and arrows to resize, Esc to cancel.'],
  ['Trascina sulla pagina · Esc annulla','Drag on the page · Esc to cancel'],
  ['Risoluzione del PNG','PNG resolution'], ['Esporta PNG','Export PNG'], ['Annulla','Cancel']
]);
const originals = new WeakMap();
const attributeLabels = new WeakMap();
function translate() {
  document.documentElement.lang = language.value;
  for (const root of document.querySelectorAll('header,#welcome,#readerTools,#organizer,#shotBar,#shotLayer,#readingBar,#tabs,.skip-link')) {
    // Never translate filenames or user-supplied values.
    const nodes = root.id === 'tabs' ? [root] : [root,...root.querySelectorAll('[aria-label],[aria-roledescription],[title],[placeholder]')];
    for (const node of nodes) {
      // WebKit can recreate the Attr wrapper. Keep originals on the element.
      const labels = attributeLabels.get(node) || new Map();
      for (const name of ['aria-label','aria-roledescription','title','placeholder']) {
        const it = labels.get(name) || node.getAttribute(name);
        if (!translations.has(it)) continue;
        labels.set(name,it);
        node.setAttribute(name,t(it, translations.get(it)));
      }
      if (labels.size) attributeLabels.set(node,labels);
    }
    if (root.id === 'tabs') continue;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const it = originals.get(node) || node.nodeValue.trim();
      if (!translations.has(it)) continue;
      originals.set(node, it);
      node.nodeValue = t(it, translations.get(it));
    }
  }
}
if (language) {
  try { language.value = localStorage.getItem('readerLanguage') === 'en' ? 'en' : 'it'; } catch {}
  document.documentElement.lang = language.value;
  window.addEventListener('DOMContentLoaded', translate);
  language.onchange = () => {
    translate();
    try { localStorage.setItem('readerLanguage', language.value); } catch {}
    document.getElementById('message').textContent = t('I nuovi PDF useranno l’italiano.', 'Newly opened PDFs will use English.');
  };
}
