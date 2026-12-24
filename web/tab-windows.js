import { documents, documentNames } from './session.js';
import { t } from './language.js';

const byId = id => document.getElementById(id);
const type = 'application/x-pdf-reader-tab';
const prefix = 'pdf-reader-tab:';
const tokenPattern = /^[a-f0-9-]{36}$/;
const lifetime = 30000;
const canCoordinate = !!navigator.locks?.query && !!window.BroadcastChannel;

// Each connected tab holds a shared lock. During handover both windows
// briefly hold it. Closing or crashing a window releases its locks.
function hold(tab) {
  if (!canCoordinate) return;
  return new Promise((resolve,reject) => {
    navigator.locks.request(prefix+tab.id,{mode:'shared'},() => new Promise(release => {
      tab.release = release;
      resolve();
    })).catch(reject);
  });
}

export async function restoreAvailable(restore) {
  const existing = await documentNames();
  if (!canCoordinate) return restore(existing);
  // Two windows may be launched together. Serialize discovery, without
  // putting the database startup or PDF rendering inside the lock.
  return navigator.locks.request('pdf-reader-restore', async () => {
    const {held} = await navigator.locks.query();
    for (const {name} of held) if (name.startsWith(prefix)) existing.delete(name.slice(prefix.length));
    const restored = restore(existing);
    await Promise.all(restored.map(hold));
  });
}

function position(tab) {
  const viewer = tab.app?.pdfViewer;
  if (!viewer) return;
  const location = viewer._location;
  const point = location?.pageNumber === tab.app.page ? location : null;
  return {
    page:tab.app.page, zoom:point?.scale ?? viewer.currentScale * 100,
    scrollLeft:point?.left ?? 0, scrollTop:point?.top ?? 0, rotation:viewer.pagesRotation
  };
}

export function tabWindows({tabs,activeTab,activate,detach,tell,mobile}) {
  const enabled = !mobile && canCoordinate;
  const strip = byId('tabs');
  const unavailable = () => tell(t('Spostamento non riuscito. Controlla la finestra di origine.',
    'Could not move the tab. Check the original window.'));
  const offers = new Map();
  const incoming = new Set();
  let highlight;

  function offer(tab) {
    const token = crypto.randomUUID();
    const channel = new BroadcastChannel(prefix+token);
    let receiver;
    let timer = setTimeout(() => finish(false),lifetime);
    function finish(moved) {
      if (!offers.delete(token)) return;
      clearTimeout(timer);
      channel.close();
      if (!receiver) return;
      if (moved) detach(tab);
      else {
        tab.moving = false;
        if (tab.frame) tab.frame.inert = false;
        byId('tab-'+tab.id)?.removeAttribute('aria-busy');
        unavailable();
      }
    }
    offers.set(token,finish);
    channel.onmessage = async ({data}) => {
      if (receiver) {
        if (receiver === data?.receiver && ['accepted','failed'].includes(data.action)) {
          finish(data.action === 'accepted');
        }
        return;
      }
      if (data?.action !== 'request') return;
      receiver = data.receiver;
      clearTimeout(timer);
      timer = setTimeout(() => finish(false),lifetime+5000);
      if (tab.closing || tab.moving || tabs.get(tab.id) !== tab || (tab.frame && !tab.flushDraft)) {
        channel.postMessage({action:'failed',receiver});
        receiver = null;
        return finish(false);
      }
      tab.moving = true;
      byId('tab-'+tab.id)?.setAttribute('aria-busy','true');
      try {
        if (tab.frame) {
          const doc = tab.frame.contentDocument;
          if (doc.querySelector('dialog[open]')) throw Error('Open editor');
          doc.activeElement?.blur();
          tab.frame.inert = true;
        }
        await tab.saving;
        if (tab.flushDraft && !await tab.flushDraft()) throw Error('Draft unavailable');
        if (!offers.has(token)) return;
        channel.postMessage({action:'ready',receiver,id:tab.id,name:tab.name,position:position(tab)});
      } catch {
        if (offers.has(token)) channel.postMessage({action:'failed',receiver});
        finish(false);
      }
    };
    return token;
  }

  function receive(token) {
    if (!tokenPattern.test(token) || offers.has(token) || incoming.has(token)) return;
    incoming.add(token);
    const receiver = crypto.randomUUID();
    const channel = new BroadcastChannel(prefix+token);
    let tab;
    const timer = setTimeout(() => finish(false),lifetime);
    function finish(ok) {
      if (!incoming.delete(token)) return;
      clearTimeout(timer);
      if (tab && tabs.get(tab.id) === tab) {
        delete tab.opened;
        tab.moving = false;
        if (ok) byId('tab-'+tab.id)?.removeAttribute('aria-busy');
        else detach(tab);
      }
      channel.postMessage({action:ok ? 'accepted' : 'failed',receiver});
      channel.close();
      if (!ok) unavailable();
    }
    channel.onmessage = async ({data}) => {
      if (data?.receiver !== receiver) return;
      if (data.action !== 'ready' || tabs.has(data.id)) return finish(false);
      tab = {id:data.id,name:data.name,position:data.position,moving:true};
      try {
        // The drag payload contains only a one-use ticket. Never import
        // document bytes, paths, or URLs provided by the drag source.
        tab.received = await documents('readonly',store => store.get(tab.id));
        if (!tab.received) return finish(false);
        await hold(tab);
        if (!incoming.has(token)) return tab.release();
        tab.opened = finish;
        tabs.set(tab.id,tab);
        activate(tab.id,true);
      } catch {
        tab.release?.();
        finish(false);
      }
    };
    channel.postMessage({action:'request',receiver});
  }

  async function openWindow(tab) {
    const token = tab ? offer(tab) : '';
    try {
      if (window.readerDesktop) {
        if (!await window.readerDesktop.newWindow(token)) throw Error('Window unavailable');
      } else {
        const url = new URL(location.href);
        url.hash = 'reader-window-' + token;
        const child = window.open('about:blank','_blank','popup,width=1100,height=800');
        if (!child) throw Error('Popup blocked');
        child.opener = null;
        child.location.replace(url.href);
      }
    } catch {
      offers.get(token)?.(false);
      tell(t('Finestra non aperta. Verifica che i popup siano consentiti.',
        'Could not open the window. Check that popups are allowed.'));
    }
  }
  byId('newWindow').hidden = !enabled;
  byId('newWindow').onclick = () => openWindow();
  byId('moveWindow').onclick = () => openWindow(activeTab());
  function clearHighlight() {
    strip.classList.remove('tab-drop');
    delete strip.dataset.dropHint;
    clearTimeout(highlight);
  }
  function listen(view) {
    if (!enabled) return;
    view.addEventListener('dragover',event => {
      if (!event.dataTransfer.types.includes(type)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      event.dataTransfer.dropEffect = 'move';
      strip.dataset.dropHint = t('Rilascia qui la scheda','Drop tab here');
      strip.classList.add('tab-drop');
      clearTimeout(highlight);
      highlight = setTimeout(clearHighlight,450);
    },true);
    view.addEventListener('drop',event => {
      clearHighlight();
      const token = event.dataTransfer.getData(type);
      if (!token) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      receive(token);
    },true);
  }
  listen(window);
  return {
    hold,listen,
    bind(button,tab) {
      if (!enabled) return;
      button.draggable = true;
      button.title += t(' · Trascina in un’altra finestra del lettore',' · Drag to another reader window');
      if (tab.moving) button.setAttribute('aria-busy','true');
      button.ondragstart = event => {
        if (tab.closing || tab.moving) return event.preventDefault();
        event.dataTransfer.setData(type,offer(tab));
        event.dataTransfer.effectAllowed = 'move';
      };
      button.ondragend = clearHighlight;
    },
    sync() { byId('moveWindow').hidden = !enabled || !activeTab(); },
    async launch() {
      if (!enabled) return false;
      let launch;
      if (window.readerDesktop) launch = await window.readerDesktop.launch();
      else if (location.hash.startsWith('#reader-window-')) {
        launch = {token:location.hash.slice('#reader-window-'.length)};
        history.replaceState(null,'',location.pathname+location.search);
      }
      if (launch?.token) receive(launch.token);
      return !!launch;
    }
  };
}
