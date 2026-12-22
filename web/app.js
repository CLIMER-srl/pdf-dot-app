import { documents } from './session.js';
import { watchDraft } from './recovery.js';
import { attachNavigation } from './navigation.js';
import { attachSearchResults } from './search-results.js';
import { attachPageLayout } from './page-layout.js';
import './theme.js';
const el = id => document.getElementById(id);
const tabs = new Map();
let active;
const tell = message => el('message').textContent = message;
const fileInput = el('files');
el('choose').onclick = el('open').onclick = () => fileInput.click();
fileInput.onchange = () => { addFiles([...fileInput.files]); fileInput.value = ''; };

function acceptDrop(event) {
  if (!event.dataTransfer.types.includes('Files')) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  if (event.type === 'drop') addFiles([...event.dataTransfer.files]);
}
for (const type of ['dragover','drop']) window.addEventListener(type, acceptDrop, true);

function addFiles(files) {
  let selected;
  for (const file of files) {
    if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') { tell('Seleziona un file PDF.'); continue; }
    const id = crypto.randomUUID();
    const tab = { id, name: file.name, data: file.arrayBuffer() };
    tabs.set(id, tab);
    selected = id;
    tab.saving = tab.data.then(bytes => documents('readwrite', store => store.put({ id, name:tab.name, bytes }))).then(() => {
      if (!tab.frame) tab.data = null;
    }).catch(() => {
      if (tabs.has(id)) tell('Salvataggio locale non riuscito per ' + file.name + '. La scheda è disponibile fino alla chiusura.');
    });
  }
  if (selected) activate(selected);
}
function redraw() {
  el('welcome').hidden = !!tabs.size;
  el('manage').hidden = !active;
  el('tabs').replaceChildren();
  for (const tab of tabs.values()) {
    const group = document.createElement('div');
    const name = document.createElement('button');
    name.textContent = tab.name || 'Documento PDF';
    name.setAttribute('aria-current', String(tab.id === active));
    name.onclick = () => activate(tab.id);
    const close = document.createElement('button');
    close.textContent = '×';
    close.setAttribute('aria-label', 'Chiudi ' + name.textContent);
    close.onclick = async () => {
      if (!tab.frame && !tab.saving) {
        try { tab.hasDraft = !!(await documents('readonly', store => store.get(tab.id)))?.draft; }
        catch { tell('Impossibile controllare la bozza locale. Riprova a chiudere la scheda.'); return; }
      }
      if ((tab.hasDraft || tab.app?.pdfDocument?.annotationStorage.size) && !confirm('Chiudendo la scheda elimini anche la bozza locale. Hai scaricato le modifiche che vuoi conservare?')) return;
      try {
        await tab.saving;
        await documents('readwrite', store => store.delete(tab.id));
      }
      catch { tell('Impossibile aggiornare la sessione salvata.'); if (tab.hasDraft) return; }
      tab.stopDraft?.();
      tab.stopNavigation?.();
      tab.stopSearch?.();
      tab.stopLayout?.();
      tab.frame?.remove();
      tabs.delete(tab.id);
      activate(active === tab.id ? tabs.keys().next().value : active);
    };
    group.append(name, close); el('tabs').append(group);
    if (tab.frame) tab.frame.hidden = tab.id !== active;
  }
}
function activate(id) {
  active = id;
  const tab = tabs.get(id);
  if (tab && !tab.frame) {
    tab.frame = document.createElement('iframe');
    tab.frame.title = tab.name;
    tab.frame.allowFullscreen = true;
    tab.frame.src = 'vendor/pdfjs/web/viewer.html?file=';
    el('frames').append(tab.frame);
  }
  try { localStorage.setItem('pdf-reader-active', id || ''); } catch {}
  redraw();
}
document.addEventListener('webviewerloaded', async event => {
  const view = event.detail.source;
  const tab = [...tabs.values()].find(t => t.frame?.contentWindow === view);
  if (!tab) return;
  view.PDFViewerApplicationOptions.setAll({
    disablePreferences: true, enableScripting: false, enableSignatureEditor: true,
    enableComment: true, enableHighlightFloatingButton: true, defaultUrl: ''
  });
  tab.app = view.PDFViewerApplication;
  for (const type of ['drop','dragover']) view.addEventListener(type, acceptDrop, true);
  view.document.getElementById('secondaryOpenFile')?.addEventListener('click', event => {
    event.stopImmediatePropagation(); fileInput.click();
  }, true);
  try {
    await tab.app.initializedPromise;
    const data = tab.data;
    const saved = data ? null : await documents('readonly', store => store.get(tab.id));
    // The viewer's worker takes ownership of its buffer. Keep the original
    // intact for the session write, which can still be waiting for storage.
    const bytes = data ? (await data).slice(0) : saved.draft || saved.bytes || await saved.file.arrayBuffer();
    tab.data = null;
    await tab.app.open({ data: new Uint8Array(bytes), filename: tab.name });
    if (!tabs.has(tab.id) || !tab.app.pdfDocument) return;
    tab.hasDraft = !!saved?.draft;
    if (tab.hasDraft) tell('Bozza recuperata · ' + tab.name);
    tab.stopDraft = watchDraft(tab, view, saved?.revision || 0, tell);
    tab.stopNavigation = attachNavigation(view, tab.app);
    tab.stopSearch = attachSearchResults(view, tab.app);
    tab.stopLayout = attachPageLayout(view, tab.app);
  } catch { if (tabs.has(tab.id)) tell('Impossibile aprire ' + tab.name + '. Verifica il file e la password.'); }
});
el('manage').onclick = async () => {
  const tab = tabs.get(active);
  if (!tab?.app?.pdfDocument) { tell('Attendi il caricamento del documento.'); return; }
  const { organize } = await import('./organizer.js');
  organize(tab);
};
try {
  const keys = await documents('readonly', store => store.getAllKeys());
  const names = JSON.parse(localStorage.getItem('pdf-reader-tabs') || '[]');
  const existing = new Set(keys);
  for (const [id, name] of names) if (existing.delete(id) && !tabs.has(id)) tabs.set(id, {id,name});
  for (const id of existing) {
    if (tabs.has(id)) continue;
    const record = await documents('readonly', store => store.get(id));
    if (record) tabs.set(id, {id,name:record.name || record.file.name});
  }
  const last = localStorage.getItem('pdf-reader-active');
  if (active) redraw();
  else activate(tabs.has(last) ? last : tabs.keys().next().value);
} catch { tell('La sessione locale non è disponibile. Puoi comunque aprire un PDF.'); }
new MutationObserver(() => {
  try { localStorage.setItem('pdf-reader-tabs', JSON.stringify([...tabs.values()].map(t => [t.id,t.name]))); } catch {}
}).observe(el('tabs'), {childList:true});
if (location.protocol !== 'reader:' && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => tell('Preparazione offline non riuscita.'));
}
