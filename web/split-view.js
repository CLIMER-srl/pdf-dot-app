import { t } from './language.js';

const byId = id => document.getElementById(id);
export const activeFrame = () => document.querySelector('#frames iframe[data-current]');

export function enableSplitView({tabs,activeTab,activate,ensureFrame,addFiles}) {
  const frames = byId('frames'), bar = byId('splitBar'), dialog = byId('splitDialog');
  const choices = byId('splitDocument'), file = byId('splitFile');
  const status = byId('splitStatus');
  const layouts = [byId('splitVertical'),byId('splitHorizontal')];
  const buttons = [byId('firstPane'),byId('secondPane')];
  const divider = document.createElement('div');
  divider.id = 'splitDivider';
  divider.tabIndex = 0;
  divider.setAttribute('role','separator');
  divider.setAttribute('aria-controls','frames');
  divider.setAttribute('aria-valuemin','20');
  divider.setAttribute('aria-valuemax','80');
  let panes = null, vertical = true, ratio = 50, request = 0;

  function resize(value) {
    ratio = Math.min(80,Math.max(20,Math.round(value)));
    frames.style.setProperty('--first-pane',ratio + '%');
    divider.setAttribute('aria-valuenow',String(ratio));
  }
  divider.onpointerdown = event => {
    if (event.button !== 0 || !event.isPrimary) return;
    divider.setPointerCapture(event.pointerId);
    frames.classList.add('resizing');
  };
  divider.onpointermove = event => {
    if (!divider.hasPointerCapture(event.pointerId)) return;
    const rect = frames.getBoundingClientRect();
    const offset = vertical ? event.clientX-rect.x : event.clientY-rect.y;
    resize(offset * 100 / (vertical ? rect.width : rect.height));
  };
  divider.onlostpointercapture = () => frames.classList.remove('resizing');
  divider.ondblclick = () => resize(50);
  divider.onkeydown = event => {
    const arrows = vertical ? ['ArrowLeft','ArrowRight'] : ['ArrowUp','ArrowDown'];
    if (event.key === arrows[0]) resize(ratio-5);
    else if (event.key === arrows[1]) resize(ratio+5);
    else if (event.key === 'Home') resize(20);
    else if (event.key === 'End') resize(80);
    else if (event.key === 'Enter') resize(50);
    else return;
    event.preventDefault();
  };

  function sync() {
    const current = activeTab();
    for (const tab of tabs.values()) {
      if (!tab.frame) continue;
      const index = panes?.indexOf(tab.id) ?? -1;
      tab.frame.hidden = tab !== current && index < 0;
      tab.frame.toggleAttribute('data-current',tab === current);
      if (index < 0) delete tab.frame.dataset.pane;
      else tab.frame.dataset.pane = String(index);
    }
    bar.hidden = !panes;
    if (!panes) {
      divider.remove();
      frames.classList.remove('resizing');
      delete frames.dataset.split;
      return;
    }
    if (!divider.isConnected) frames.append(divider);
    frames.dataset.split = vertical ? 'vertical' : 'horizontal';
    divider.setAttribute('aria-orientation',frames.dataset.split);
    divider.setAttribute('aria-label',t('Ridimensiona riquadri','Resize panes'));
    resize(ratio);
    buttons.forEach((button,index) => {
      const tab = tabs.get(panes[index]);
      button.textContent = button.title = (index+1) + ' · ' + tab.name;
      button.setAttribute('aria-pressed',String(tab === current));
    });
    byId('switchSplit').textContent = vertical ? t('Sopra e sotto','Stack') : t('Affianca','Side by side');
    byId('endSplit').textContent = t('Vista singola','Single view');
  }
  buttons.forEach((button,index) => button.onclick = () => {
    activate(panes[index]);
    activeTab().app?.pdfViewer?.container.focus({preventScroll:true});
  });
  byId('switchSplit').onclick = () => { vertical = !vertical; sync(); };
  byId('endSplit').onclick = () => {
    panes = null;
    activate(activeTab().id,true);
  };
  byId('splitView').onclick = () => {
    byId('splitTitle').textContent = t('Vista divisa','Split view');
    byId('splitLabel').textContent = t('Confronta con','Compare with');
    byId('splitVertical').textContent = t('Affianca','Side by side');
    byId('splitHorizontal').textContent = t('Sopra e sotto','Stack vertically');
    byId('cancelSplit').textContent = t('Annulla','Cancel');
    choices.replaceChildren();
    for (const tab of tabs.values()) {
      if (tab !== activeTab()) choices.add(new Option(tab.name,tab.id,false,!!panes?.includes(tab.id)));
    }
    choices.add(new Option(t('Apri un PDF…','Open a PDF…'),''));
    if (activeTab().app?.pdfDocument) {
      choices.add(new Option(t('Copia indipendente di ','Independent copy of ') + activeTab().name,'copy'));
    }
    status.textContent = '';
    dialog.showModal();
  };
  function start(other,sideBySide) {
    const current = activeTab();
    if (!current || !tabs.has(other) || current.id === other) return;
    panes = [current.id,other];
    vertical = sideBySide;
    ratio = 50;
    ensureFrame(tabs.get(other));
    dialog.close();
    activate(current.id,true);
  }
  function busy(value) {
    for (const control of [choices,...layouts]) control.disabled = value;
  }
  dialog.onclose = () => { request++; busy(false); };
  async function choose(sideBySide) {
    if (!choices.value) {
      file.onchange = () => {
        if (dialog.open && file.files.length) start(addFiles([...file.files],false),sideBySide);
        file.value = '';
      };
      return file.click();
    }
    if (choices.value !== 'copy') return start(choices.value,sideBySide);
    // Independent editors must never write to the same recovery record.
    const token = ++request;
    const tab = activeTab(), pdf = tab.app.pdfDocument;
    busy(true);
    status.textContent = t('Preparazione della copia…','Preparing a copy…');
    try {
      const bytes = pdf.annotationStorage.size ? await pdf.saveDocument() : await pdf.getData();
      if (token !== request || !dialog.open || tab !== activeTab()) return;
      const copy = new File([bytes],t('Copia di ','Copy of ') + tab.name,{type:'application/pdf'});
      start(addFiles([copy],false),sideBySide);
    } catch {
      if (token === request) status.textContent = t('Impossibile creare la copia.', 'Could not create the copy.');
    } finally {
      if (token === request) busy(false);
    }
  };
  byId('splitVertical').onclick = () => choose(true);
  byId('splitHorizontal').onclick = () => choose(false);
  byId('cancelSplit').onclick = () => dialog.close();

  return {
    sync,
    select(id) {
      if (!panes || panes.includes(id)) return;
      // Selecting a third tab replaces only the active pane.
      panes[panes.indexOf(activeTab().id)] = id;
    },
    remove(id) {
      if (!panes?.includes(id)) return;
      const remaining = panes.find(peer => peer !== id);
      panes = null;
      return remaining;
    },
    watch(tab,view) {
      const select = () => {
        if (panes?.includes(tab.id) && tab !== activeTab()) activate(tab.id,false,true);
      };
      for (const name of ['pointerdown','keydown']) view.addEventListener(name,select,{capture:true,signal:tab.life.signal});
    }
  };
}
