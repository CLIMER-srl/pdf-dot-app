import { t } from './language.js';

const byId = id => document.getElementById(id);
export function enableReading(activeTab,tell) {
  function focusDocument() {
    const tab = activeTab();
    if (tab?.app?.pdfDocument) tab.app.pdfViewer.container.focus({preventScroll:true});
    else byId('choose').focus();
  }
  byId('skipDocument').onclick = focusDocument;
  byId('readText').onclick = () => {
    const tab = activeTab();
    if (!tab?.app?.pdfDocument) return tell(t('Attendi il caricamento del documento.', 'Please wait for the document to load.'));
    openText(tab);
  };
  document.addEventListener('webviewerloaded', event => {
    const view = event.detail.source;
    view.addEventListener('keydown', e => {
      if (e.key !== 'F6' || e.ctrlKey || e.altKey || e.metaKey || view.document.querySelector('dialog[open]')) return;
      e.preventDefault();
      byId('toolsButton').focus();
    }, true);
  });
  document.addEventListener('keydown',event => {
    if (event.key === 'F6' && !event.ctrlKey && !event.altKey && !event.metaKey &&
        activeTab() && !document.querySelector('dialog[open]')) {
      event.preventDefault();
      if (byId('readerTools').matches(':popover-open')) byId('readerTools').hidePopover();
      focusDocument();
    }
  });
}

function openText(tab) {
  const app = tab.app;
  const pdf = app.pdfDocument;
  const dialog = document.createElement('dialog');
  dialog.id = 'textReader';
  dialog.setAttribute('aria-labelledby','readerTitle');
  dialog.innerHTML = `
    <div class="readerHeading">
      <h2 id="readerTitle">${t('Lettura testo','Read text')}</h2>
      <button id="leaveText">${t('Chiudi','Close')}</button>
    </div>
    <div class="readerControls">
      <button id="previousText">${t('Precedente','Previous')}</button>
      <output id="textPage" aria-live="polite" aria-atomic="true"></output>
      <button id="nextText">${t('Successiva','Next')}</button>
    </div>
    <article tabindex="0" dir="auto"></article>`;
  document.body.append(dialog);
  const article = dialog.querySelector('article');
  const previous = byId('previousText'), next = byId('nextText');
  const label = byId('textPage');
  let current = app.page, revision = 0;
  async function render(number) {
    if (number < 1 || number > pdf.numPages) return;
    const token = ++revision;
    current = number;
    app.page = number;
    previous.disabled = number === 1;
    next.disabled = number === pdf.numPages;
    label.textContent = t('Pagina ','Page ') + number + t(' di ',' of ') + pdf.numPages;
    article.setAttribute('aria-label',label.textContent);
    article.setAttribute('aria-busy','true');
    article.replaceChildren();
    try {
      const page = await pdf.getPage(number);
      const content = await page.getTextContent();
      if (token !== revision) return;
      let text = '';
      for (const item of content.items) {
        if (typeof item.str !== 'string') continue;
        text += item.str;
        if (item.hasEOL) text += '\n';
      }
      article.textContent = text.trim() || t(
        'Questa pagina non contiene testo estraibile. Potrebbe essere una scansione.',
        'This page has no extractable text. It may be a scan.');
      if (content.lang) article.lang = content.lang;
      else article.removeAttribute('lang');
    } catch {
      if (token === revision) article.textContent = t('Testo non disponibile.', 'Text unavailable.');
    } finally {
      if (token === revision) {
        article.removeAttribute('aria-busy');
        article.scrollTop = 0;
        article.focus();
      }
    }
  }
  previous.onclick = () => render(current-1);
  next.onclick = () => render(current+1);
  byId('leaveText').onclick = () => dialog.close();
  dialog.addEventListener('keydown',event=>{
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      render(current+(event.key === 'ArrowLeft' ? -1 : 1));
    }
  });
  const close = () => dialog.close();
  tab.life.signal.addEventListener('abort',close,{once:true});
  dialog.onclose = () => {
    ++revision;
    tab.life.signal.removeEventListener('abort',close);
    dialog.remove();
    byId('toolsButton').focus();
  };
  dialog.showModal();
  render(current);
}
