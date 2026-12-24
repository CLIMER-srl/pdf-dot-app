import { t } from './language.js';
import { attachBookmarks } from './bookmarks.js';
// Personal bookmarks are one more view of the PDF.js sidebar, which uses 0 to 4.
const BOOKMARKS = 5;
// PDF.js owns the thumbnails, outline tree and destination handling in each frame.
export function attachSidebarNavigation(view, app, digest) {
  const doc = view.document;
  const manager = app.viewsManager;
  const controls = doc.createElement('div');
  controls.className = 'readerSidebarNavigation';
  controls.setAttribute('role', 'group');
  controls.setAttribute('aria-label', t('Navigazione nel PDF', 'PDF navigation'));

  function addButton(id, label, panel, show) {
    const button = doc.createElement('button');
    button.id = id;
    button.type = 'button';
    button.textContent = label;
    button.setAttribute('aria-controls', panel.id);
    button.onclick = show;
    controls.append(button);
    return button;
  }
  const thumbnails = addButton('readerThumbnails', t('Miniature', 'Thumbnails'), manager.thumbnailsView, () => manager.thumbnailButton.click());
  const outline = addButton('readerOutline', t('Indice', 'Outline'), manager.outlinesView, () => manager.outlineButton.click());
  const bookmarks = attachBookmarks(view, app, digest);
  manager.thumbnailsView.after(bookmarks.panel);
  const bookmarksButton = addButton('readerBookmarks', t('Segnalibri', 'Bookmarks'), bookmarks.panel, () => manager.switchView(BOOKMARKS));
  // PDF.js translates its own title in the background: use a separate one.
  const title = manager.viewsManagerHeaderLabel;
  const heading = title.cloneNode();
  heading.id = 'readerBookmarksTitle';
  heading.removeAttribute('data-l10n-id');
  heading.textContent = t('Segnalibri', 'Bookmarks');
  heading.hidden = true;
  title.before(heading);
  const { switchView } = manager;
  manager.switchView = (id, forceOpen = false) => {
    const changed = id !== manager.active;
    if (id !== BOOKMARKS) switchView.call(manager, id, forceOpen);
    else {
      for (const name of ['thumbnail', 'outline', 'attachments', 'layers']) {
        const item = manager[name + 'Button'];
        item.classList.remove('selected');
        item.setAttribute('aria-selected', 'false');
      }
      for (const name of ['thumbnails', 'outlines', 'attachments', 'layers']) manager[name + 'View'].classList.add('hidden');
      manager.viewsManagerCurrentOutlineButton.hidden = true;
      manager.active = BOOKMARKS;
    }
    const shown = manager.active === BOOKMARKS;
    bookmarks.panel.hidden = heading.hidden = !shown;
    title.hidden = shown;
    manager.sidebarContainer.setAttribute('aria-describedby', (shown ? heading : title).id);
    if (id !== BOOKMARKS) return;
    if (forceOpen && !manager.isOpen) manager.open();
    else if (changed) app.eventBus.dispatch('sidebarviewchanged', { source: manager, view: manager.visibleView });
  };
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
    bookmarksButton.setAttribute('aria-pressed', String(manager.active === BOOKMARKS));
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
    delete manager.switchView;
    bookmarks.stop();
    heading.remove();
    controls.remove();
    css.remove();
  };
}
