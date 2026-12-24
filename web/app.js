import { documents } from './session.js';
import { restoreAvailable, tabWindows } from './tab-windows.js';
import { watchDraft } from './recovery.js';
import { enableReading } from './accessible-reading.js';
import { attachNavigation } from './navigation.js';
import { attachSearchResults } from './search-results.js';
import { attachPageLayout } from './page-layout.js';
import { attachSidebarNavigation } from './sidebar-navigation.js';
import { attachImageCopy } from './copy-images.js';
import { documentDigest, readingPosition } from './reading-position.js';
import './theme.js';
import './print.js';
import { attachMobile } from './mobile.js';
import { placeNote } from './notes.js';
import { t } from './language.js';
import { attachDocumentActions } from './document-actions.js';
import { signatureStorage } from './private-data.js';
import { attachProfiles } from './profiles.js';
import { enableSplitView } from './split-view.js';
const el = id => document.getElementById(id);
const tabs = new Map();
let active;
let sessionRestored = false;
const tell = message => el('message').textContent = message;
const fileInput = el('files');
el('choose').onclick = el('open').onclick = () => fileInput.click();
fileInput.onchange = () => { addFiles([...fileInput.files]); fileInput.value = ''; };
const mobile = attachMobile(addFiles, tell);
const activeTab = () => tabs.get(active);
const windows = tabWindows({tabs,activeTab,activate,detach,tell,mobile});
const split = enableSplitView({tabs,activeTab,activate,ensureFrame,addFiles});
enableReading(activeTab,tell);
attachDocumentActions(activeTab, tell, addFiles, mobile);
attachProfiles(activeTab, tell);
el('readerTools').addEventListener('click', event => {
  if (event.target.closest('button')) el('readerTools').hidePopover();
}, true);
el('placeNote').onclick = () => {
  const tab = activeTab();
  if (tab?.app?.pdfDocument) placeNote(tab, tell, t);
};

function acceptDrop(event) {
  if (!event.dataTransfer.types.includes('Files')) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  if (event.type === 'drop') addFiles([...event.dataTransfer.files]);
}
for (const type of ['dragover','drop']) window.addEventListener(type, acceptDrop, true);

function addFiles(files, activateNow = true) {
  let selected;
  for (const file of files) {
    if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') { tell(t('Seleziona un file PDF.', 'Select a PDF file.')); continue; }
    const id = crypto.randomUUID();
    const tab = { id, name: file.name, data: file.arrayBuffer() };
    tabs.set(id, tab);
    selected = id;
    tab.saving = Promise.all([tab.data,windows.hold(tab)]).then(([bytes]) =>
      documents('readwrite', store => store.put({ id, name:tab.name, bytes }))).then(() => {
      if (!tab.frame) tab.data = null;
    }).catch(() => {
      if (tabs.has(id)) tell(t('Salvataggio locale non riuscito per ', 'Local save failed for ') + file.name + t('. La scheda è disponibile fino alla chiusura.', '. The tab is available until closed.'));
    });
  }
  if (selected && activateNow) activate(selected);
  return selected;
}
function redraw() {
  windows.sync();
  for (const button of document.querySelectorAll('[data-needs-pdf]')) button.hidden = !active;
  el('welcome').hidden = !!tabs.size;
  el('manage').hidden = !active;
  el('tabs').replaceChildren();
  for (const tab of tabs.values()) {
    const group = document.createElement('div');
    const name = document.createElement('button');
    name.textContent = tab.name || t('Documento PDF', 'PDF document');
    name.title = name.textContent;
    name.id = 'tab-' + tab.id;
    name.setAttribute('role','tab');
    name.setAttribute('aria-controls','frames');
    name.setAttribute('aria-selected', String(tab.id === active));
    name.tabIndex = tab.id === active ? 0 : -1;
    name.setAttribute('aria-current', String(tab.id === active));
    name.onclick = () => activate(tab.id, true);
    windows.bind(name,tab);
    const close = document.createElement('button');
    close.textContent = '×';
    close.tabIndex = tab.id === active ? 0 : -1;
    close.setAttribute('aria-label', t('Chiudi ', 'Close ') + name.textContent);
    name.onkeydown = event => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const ids = [...tabs.keys()];
      const index = ids.indexOf(tab.id);
      switch (event.key) {
        case 'ArrowRight': activate(ids[(index + 1) % ids.length], true); break;
        case 'ArrowLeft': activate(ids[(index + ids.length - 1) % ids.length], true); break;
        case 'Home': activate(ids[0], true); break;
        case 'End': activate(ids.at(-1), true); break;
        case 'Delete': close.click(); break;
        default: return;
      }
      event.preventDefault();
    };
    close.onclick = async () => {
      if (tab.closing || tab.moving) return;
      if (!tab.stopDraft && !tab.saving) {
        try { tab.hasDraft = !!(await documents('readonly', store => store.get(tab.id)))?.draft; }
        catch { tell(t('Impossibile controllare la bozza locale. Riprova a chiudere la scheda.', 'Cannot check the local draft. Try closing the tab again.')); return; }
      }
      if ((tab.hasDraft || tab.app?.pdfDocument?.annotationStorage.size) && !confirm(t('Chiudendo la scheda elimini anche la bozza locale. Hai scaricato le modifiche che vuoi conservare?', 'Closing this tab also deletes the local draft. Have you downloaded any changes you want to keep?'))) return;
      tab.closing = true;
      try {
        await tab.saving;
        await documents('readwrite', store => store.delete(tab.id));
      }
      catch {
        tell(t('Impossibile aggiornare la sessione salvata.', 'Could not update the saved session.'));
        tab.closing = false;
        if (tab.hasDraft) return;
      }
      try { localStorage.removeItem('reader-order-' + tab.id); } catch {}
      detach(tab);
    };
    group.append(name, close); el('tabs').append(group);
  }
  split.sync();
}
// Closing deletes the record above. Moving only releases the local viewer.
function detach(tab) {
  tab.stopDraft?.();
  tab.life?.abort();
  tab.cancelNote?.();
  tab.stopNavigation?.();
  tab.stopSearch?.();
  tab.stopLayout?.();
  tab.stopSidebar?.();
  tab.stopImageCopy?.();
  tab.frame?.remove();
  tab.release?.();
  const ids = [...tabs.keys()];
  const index = ids.indexOf(tab.id);
  tabs.delete(tab.id);
  const peer = split.remove(tab.id);
  activate(active === tab.id ? peer ?? ids[index+1] ?? ids[index-1] : active, true);
}
el('readerLanguage').addEventListener('change', redraw);
function ensureFrame(tab) {
  if (tab && !tab.frame) {
    tab.life = new AbortController();
    tab.frame = document.createElement('iframe');
    tab.frame.title = tab.name;
    tab.frame.allowFullscreen = true;
    tab.frame.src = 'vendor/pdfjs/web/viewer.html?file=';
    el('frames').append(tab.frame);
  }
}
function activate(id, focusTab = false, fromPane = false) {
  if (active !== id) activeTab()?.cancelNote?.();
  const leaving = active !== id && document.activeElement?.matches('#frames iframe');
  split.select(id);
  active = id;
  const tab = tabs.get(id);
  ensureFrame(tab);
  if (sessionRestored) {
    try {
      const order = JSON.stringify([...tabs.values()].map(t => [t.id,t.name]));
      if (id) {
        localStorage.setItem('pdf-reader-tabs',order);
        localStorage.setItem('pdf-reader-active',id);
      }
      sessionStorage.setItem('pdf-reader-tabs',order);
      sessionStorage.setItem('pdf-reader-active',id || '');
    } catch {}
  }
  redraw();
  if (tab) {
    el('frames').setAttribute('role', 'tabpanel');
    el('frames').setAttribute('aria-labelledby', 'tab-' + id);
    const selected = el('tab-' + id);
    selected.scrollIntoView({block:'nearest',inline:'nearest'});
    // WebKit keeps focus in a frame once it is hidden, so keys such as Delete
    // would still change that document.
    if (focusTab) selected.focus();
    else if (leaving && !fromPane) tab.frame.focus();
  } else {
    el('frames').removeAttribute('role');
    el('frames').removeAttribute('aria-labelledby');
    if (focusTab) el('choose').focus();
  }
}
document.addEventListener('webviewerloaded', async event => {
  const view = event.detail.source;
  const tab = [...tabs.values()].find(t => t.frame?.contentWindow === view);
  if (!tab) return;
  windows.listen(view);
  split.watch(tab,view);
  view.PDFViewerApplicationOptions.setAll({
    localeProperties: { lang: t('it', 'en-US') },
    disablePreferences: true, enableScripting: false, enableSignatureEditor: true,
    enableComment: true, enableHighlightFloatingButton: true, defaultUrl: ''
  });
  tab.app = view.PDFViewerApplication;
  tab.app._initializeAutoPrint = () => {};
  tab.app.externalServices.createSignatureStorage = (bus, signal) =>
    signatureStorage(bus, signal, () => tell(t('Firma non salvata. Verifica lo sblocco e lo spazio disponibile.', 'Signature not saved. Check your vault and storage space.')));
  const hint = view.document.createElement('p');
  hint.id = 'readerSignatureLocked';
  hint.textContent = t('Per riutilizzare la firma, sblocca prima Strumenti → Profili e firme.', 'To reuse a signature, first unlock Tools → Profiles and signatures.');
  view.document.getElementById('addSignatureSaveContainer').after(hint);
  for (const type of ['drop','dragover']) view.addEventListener(type, acceptDrop, true);
  view.document.getElementById('secondaryOpenFile')?.addEventListener('click', event => {
    event.stopImmediatePropagation(); fileInput.click();
  }, true);
  try {
    await tab.app.initializedPromise;
    const data = tab.data;
    const saved = data ? null : tab.received ?? await documents('readonly', store => store.get(tab.id));
    delete tab.received;
    // The viewer's worker takes ownership of its buffer. Keep the original
    // intact for the session write, which can still be waiting for storage.
    const bytes = data ? (await data).slice(0) : saved.draft || saved.bytes || await saved.file.arrayBuffer();
    const digest = documentDigest(saved?.bytes || (saved?.draft && saved.file) || bytes).catch(() => null);
    tab.app.externalServices.createViewHistory = fingerprint => readingPosition(fingerprint, view, digest,tab.position);
    tab.data = null;
    if (tabs.get(tab.id) !== tab) return;
    tab.stopSidebar = attachSidebarNavigation(view, tab.app, digest);
    await tab.app.open({ data: new Uint8Array(bytes), filename: tab.name });
    if (tabs.get(tab.id) !== tab || !tab.app.pdfDocument) return;
    tab.hasDraft = !!saved?.draft;
    if (tab.hasDraft) tell(t('Bozza recuperata · ', 'Draft recovered · ') + tab.name);
    tab.stopDraft = watchDraft(tab, view, saved?.revision || 0, tell);
    tab.stopNavigation = attachNavigation(view, tab.app);
    tab.stopSearch = attachSearchResults(view, tab.app);
    tab.stopLayout = attachPageLayout(view, tab.app);
    tab.stopImageCopy = attachImageCopy(view, tab.app);
    tab.opened?.(true);
  } catch {
    tab.opened?.(false);
    if (tabs.get(tab.id) === tab) tell(t('Impossibile aprire ', 'Could not open ') + tab.name + t('. Verifica il file e la password.', '. Check the file and password.'));
  }
});
el('manage').onclick = async () => {
  const tab = tabs.get(active);
  if (!tab?.app?.pdfDocument) { tell(t('Attendi il caricamento del documento.', 'Wait for the document to load.')); return; }
  const { organize } = await import('./organizer.js');
  organize(tab);
};
let last;
function restore(existing) {
  let order;
  try { last = sessionStorage.getItem('pdf-reader-active') || localStorage.getItem('pdf-reader-active'); } catch {}
  try { order = JSON.parse(sessionStorage.getItem('pdf-reader-tabs') || localStorage.getItem('pdf-reader-tabs')); } catch {}
  const restored = [];
  if (Array.isArray(order)) {
    for (const entry of order) {
      if (!Array.isArray(entry)) continue;
      const [id, name] = entry;
      if (!existing.has(id)) continue;
      restored.push({id, name:existing.get(id) || (typeof name === 'string' && name) || t('Documento PDF', 'PDF document')});
      existing.delete(id);
    }
  }
  for (const [id, name] of existing) restored.push({id,name:name || t('Documento PDF', 'PDF document')});
  const openedDuringRestore = [...tabs.values()];
  tabs.clear();
  for (const tab of [...restored,...openedDuringRestore]) tabs.set(tab.id,tab);
  return restored;
}
try {
  if (!await windows.launch()) await restoreAvailable(restore);
  sessionRestored = true;
  activate(active ?? (tabs.has(last) ? last : tabs.keys().next().value));
} catch { tell(t('La sessione locale non è disponibile. Puoi comunque aprire un PDF.', 'Local session unavailable. You can still open a PDF.')); }
// A cached offline navigation already has a worker. Registering it again
// can trigger a network check for sw.js that WebKit reports as a page error.
if (!mobile && location.protocol !== 'reader:' && 'serviceWorker' in navigator &&
    (navigator.onLine || !navigator.serviceWorker.controller)) {
  navigator.serviceWorker.register('./sw.js').catch(() => tell(t('Preparazione offline non riuscita.', 'Offline setup failed.')));
}
