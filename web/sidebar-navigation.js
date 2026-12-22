import { t } from './language.js';
// PDF.js owns the thumbnails, outline tree and destination handling in each frame.
export function attachSidebarNavigation(view, app) {
  const doc = view.document;
  const manager = app.viewsManager;
  const controls = doc.createElement('div');
  controls.className = 'readerSidebarNavigation';
  controls.setAttribute('role', 'group');
  controls.setAttribute('aria-label', t('Navigazione nel PDF', 'PDF navigation'));

  function addButton(id, label, panel, menuItem) {
    const button = doc.createElement('button');
    button.id = id;
    button.type = 'button';
    button.textContent = label;
    button.setAttribute('aria-controls', panel.id);
    button.onclick = () => menuItem.click();
    controls.append(button);
    return button;
  }
  const thumbnails = addButton('readerThumbnails', t('Miniature', 'Thumbnails'), manager.thumbnailsView, manager.thumbnailButton);
  const outline = addButton('readerOutline', t('Indice', 'Outline'), manager.outlinesView, manager.outlineButton);
  outline.disabled = true;
  const note = doc.createElement('small');
  note.id = 'readerOutlineStatus';
  note.setAttribute('role', 'status');
  note.textContent = t('Caricamento indice…', 'Loading outline…');
  outline.setAttribute('aria-describedby', note.id);
  controls.append(note);
  doc.getElementById('viewsManagerTitle').after(controls);
  const css = doc.createElement('link');
  css.rel = 'stylesheet';
  css.href = new URL('./sidebar-navigation.css', import.meta.url).href;
  doc.head.append(css);

  function syncSelection() {
    thumbnails.setAttribute('aria-pressed', String(!manager.thumbnailsView.classList.contains('hidden')));
    outline.setAttribute('aria-pressed', String(!manager.outlinesView.classList.contains('hidden')));
  }
  // PDF.js uses a zero-size div with a clickable pseudo-element for disclosure.
  // Keep its delegated click handler and also allow focus, Enter and Space.
  const expansion = new view.MutationObserver(records => {
    for (const { target } of records) {
      target.setAttribute('aria-expanded', String(!target.classList.contains('treeItemsHidden')));
    }
  });
  function outlineLoaded({ outlineCount }) {
    outline.disabled = !outlineCount;
    note.textContent = outlineCount ? '' : t('Questo PDF non contiene un indice.', 'This PDF has no outline.');
    note.hidden = !!outlineCount;
    expansion.disconnect();
    for (const marker of manager.outlinesView.querySelectorAll('.treeItemToggler')) {
      const button = doc.createElement('button');
      button.type = 'button';
      button.className = marker.className;
      button.setAttribute('aria-label', t('Sottocapitoli di ', 'Subsections of ') + marker.nextElementSibling.textContent);
      button.setAttribute('aria-expanded', String(!marker.classList.contains('treeItemsHidden')));
      marker.replaceWith(button);
      expansion.observe(button, { attributes: true, attributeFilter: ['class'] });
    }
  }
  syncSelection();
  app.eventBus.on('sidebarviewchanged', syncSelection);
  app.eventBus.on('outlineloaded', outlineLoaded);
  return () => {
    app.eventBus.off('sidebarviewchanged', syncSelection);
    app.eventBus.off('outlineloaded', outlineLoaded);
    expansion.disconnect();
    controls.remove();
    css.remove();
  };
}
