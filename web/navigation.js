import { t } from './language.js';
// One history per viewer. Store PDF-space coordinates so zoom changes and
// different window sizes do not turn a saved position into a pixel offset.
export function attachNavigation(view, app) {
  const doc = view.document;
  const entries = [];
  let index = -1;
  let pending = null;
  let timer;
  let restoring = false;
  let interacted = false;
  const group = doc.createElement('span');
  group.setAttribute('role','group');
  group.setAttribute('aria-label',t('Cronologia di lettura', 'Reading history'));
  group.className = 'toolbarHorizontalGroup';

  function button(label, symbol, direction) {
    const control = doc.createElement('button');
    control.type = 'button';
    control.textContent = symbol;
    control.setAttribute('aria-label',label);
    control.title = label;
    control.disabled = true;
    control.onclick = () => travel(direction);
    group.append(control);
    return control;
  }
  const back = button(t('Indietro nella cronologia', 'Go back in history'),'←',-1);
  const forward = button(t('Avanti nella cronologia', 'Go forward in history'),'→',1);
  doc.getElementById('toolbarViewerLeft').append(group);

  function sync() {
    const newPosition = pending !== null && pending !== entries[index];
    back.disabled = index < 1 && !newPosition;
    forward.disabled = newPosition || index + 1 >= entries.length;
  }
  function commit() {
    clearTimeout(timer);
    if (!pending) return;
    if (pending !== entries[index]) {
      entries.splice(index + 1);
      entries.push(pending);
      if (entries.length > 100) entries.shift();
      index = entries.length - 1;
    }
    pending = null;
    sync();
  }
  function travel(direction) {
    commit();
    const next = index + direction;
    if (next < 0 || next >= entries.length) return;
    index = next;
    restoring = true;
    app.pdfLinkService.setHash(entries[index]);
    sync();
  }
  function update({location}) {
    if (view.frameElement?.hidden || !location.pdfOpenParams) return;
    const hash = location.pdfOpenParams.slice(1);
    if (!interacted) {
      // Initial layout and PDF.js session restoration establish one origin.
      entries[0] = hash;
      index = 0;
      return;
    }
    if (restoring) {
      // PDF.js can emit intermediate positions while it lays out the target.
      // Keep the forward branch until the next deliberate navigation.
      return;
    }
    pending = hash;
    sync();
    clearTimeout(timer);
    if (index < 0) commit();
    else timer = setTimeout(commit, 300);
  }
  function userAction(event) {
    if (event.type === 'keydown' && event.altKey &&
        !event.ctrlKey && !event.metaKey && !event.shiftKey &&
        ['ArrowLeft','ArrowRight'].includes(event.key)) {
      if (event.target.closest?.('input,textarea,select,[contenteditable="true"]')) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      travel(event.key === 'ArrowLeft' ? -1 : 1);
      return;
    }
    if (group.contains(event.target)) return;
    interacted = true;
    restoring = false;
    // Keep the origin of a discrete jump even when it follows another jump
    // quickly. Wheel and touch scrolling are grouped until movement settles.
    if (event.type === 'keydown' || event.type === 'click') commit();
  }
  const events = ['click','pointerdown','wheel','touchstart','keydown'];
  for (const type of events) view.addEventListener(type,userAction,true);
  app.eventBus.on('updateviewarea', update);
  if (app.pdfViewer._location) update({location:app.pdfViewer._location});
  return () => {
    clearTimeout(timer);
    for (const type of events) view.removeEventListener(type,userAction,true);
    app.eventBus.off('updateviewarea',update);
    group.remove();
  };
}
