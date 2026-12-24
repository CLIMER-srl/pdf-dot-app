import { t } from './language.js';
import { reflowPage } from './text-reflow.js';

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

const fontKey = 'reader.textSize';
function preferredSize() {
  try {
    const saved = Number(localStorage.getItem(fontKey));
    if (Number.isInteger(saved) && saved >= 14 && saved <= 36) return saved;
  } catch { /* Local storage may be blocked. */ }
  return 20;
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
      <button id="flowText" aria-pressed="true">${t('Testo fluido','Reflow')}</button>
      <button id="smallerText" aria-label="${t('Riduci carattere','Decrease text size')}">A−</button>
      <button id="largerText" aria-label="${t('Ingrandisci carattere','Increase text size')}">A+</button>
      <button id="leaveText" aria-label="${t('Chiudi','Close')}">×</button>
    </div>
    <article tabindex="0" dir="auto"></article>
    <div class="readerControls">
      <button id="previousText" aria-label="${t('Precedente','Previous')}">← <span>${t('Precedente','Previous')}</span></button>
      <output id="textPage" aria-live="polite" aria-atomic="true"></output>
      <button id="nextText" aria-label="${t('Successiva','Next')}"><span>${t('Successiva','Next')}</span> →</button>
    </div>`;
  document.body.append(dialog);
  const article = dialog.querySelector('article');
  const previous = byId('previousText'), next = byId('nextText');
  const label = byId('textPage');
  const flow = byId('flowText'), smaller = byId('smallerText'), larger = byId('largerText');
  let current = app.page, revision = 0, size = preferredSize(), data;
  let fluid = true;
  function resize() {
    article.style.fontSize = size + 'px';
    smaller.disabled = size <= 14;
    larger.disabled = size >= 36;
  }
  function display() {
    if (!data) return;
    if (!fluid || !data.paragraphs.length) {
      article.textContent = data.original || t(
        'Questa pagina non contiene testo estraibile. Potrebbe essere una scansione.',
        'This page has no extractable text. It may be a scan.');
      return;
    }
    const fragment = document.createDocumentFragment();
    for (const {text,heading} of data.paragraphs) {
      const paragraph = document.createElement(heading ? 'h3' : 'p');
      paragraph.dir = 'auto';
      paragraph.textContent = text;
      fragment.append(paragraph);
    }
    article.replaceChildren(fragment);
  }
  function keepPosition(update) {
    const progress = article.scrollTop / Math.max(1,article.scrollHeight - article.clientHeight);
    update();
    article.scrollTop = progress * (article.scrollHeight - article.clientHeight);
  }
  function adjustSize(delta) {
    size += delta;
    keepPosition(resize);
    try { localStorage.setItem(fontKey,String(size)); } catch { /* Session only. */ }
  }
  smaller.onclick = () => adjustSize(-2);
  larger.onclick = () => adjustSize(2);
  resize();
  flow.onclick = () => {
    fluid = !fluid;
    flow.setAttribute('aria-pressed',String(fluid));
    keepPosition(display);
  };
  async function render(number) {
    if (number < 1 || number > pdf.numPages) return;
    const token = ++revision;
    current = number;
    if (app.page !== number) app.page = number;
    data = null;
    flow.disabled = true;
    previous.disabled = number === 1;
    next.disabled = number === pdf.numPages;
    label.textContent = t('Pagina ','Page ') + number + t(' di ',' of ') + pdf.numPages;
    article.setAttribute('aria-label',label.textContent);
    article.setAttribute('aria-busy','true');
    article.replaceChildren();
    try {
      const page = await pdf.getPage(number);
      if (token !== revision) return;
      const content = await page.getTextContent();
      if (token !== revision) return;
      data = reflowPage(content.items);
      flow.disabled = !data.paragraphs.length;
      display();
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
