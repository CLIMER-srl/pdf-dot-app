import { t } from './language.js';
// Shows where the matches already found by PDF.js are, next to the vertical
// scrollbar. The list of previews stays the way to reach them by keyboard.
const gap = 6; // Closer marks share one element, which also bounds their number.
const reach = 8; // How far from a mark, in pixels, the pointer still picks it.

export function attachSearchMarkers(view, app) {
  const doc = view.document;
  const { findController: controller, findBar: bar, pdfViewer: viewer, eventBus: bus } = app;
  const { ScrollMode } = view.PDFViewerApplicationConstants;
  const scroller = viewer.container;
  const css = doc.createElement('link');
  css.rel = 'stylesheet';
  css.href = new URL('./search-markers.css', import.meta.url).href;
  doc.head.append(css);

  const strip = doc.createElement('div');
  strip.id = 'readerSearchMarks';
  strip.hidden = true;
  strip.setAttribute('aria-hidden', 'true');
  const marks = doc.createElement('div');
  const tip = doc.createElement('span');
  tip.hidden = true;
  strip.append(marks, tip);
  scroller.after(strip);

  let groups = [], drawn = '', frame = 0, timer = 0, pointer = null;

  const boxOf = sheet => sheet.readerCrop?.box || sheet.div;
  const any = () => controller.pageMatches.some(matches => matches?.length);
  // The strip takes room from the pages. Side by side they can move to another
  // row, so keep in place the one with the selected match or, if it is not in
  // view, the current one.
  function show(visible) {
    if (strip.hidden !== visible) return;
    const area = scroller.getBoundingClientRect();
    const place = index => {
      const sheet = viewer.getPageView(index);
      return sheet && boxOf(sheet).getBoundingClientRect();
    };
    const match = place(controller.selected.pageIdx);
    const seen = match && match.top < area.bottom && match.bottom > area.top;
    const page = seen ? controller.selected.pageIdx : viewer.currentPageNumber - 1;
    const top = () => place(page)?.top || 0;
    const before = top();
    strip.hidden = !visible;
    scroller.scrollTop += top() - before;
    viewer.update(); // Draws the pages that have just come into view.
  }
  function hide() {
    clear();
    show(false);
  }
  function clear() {
    groups = [];
    drawn = '';
    marks.replaceChildren();
    point();
  }
  // One group for each stretch of the track, never one for each match.
  function collect() {
    const found = [];
    controller.pageMatches.forEach((matches, page) => { if (matches?.length) found.push({ page, count: matches.length }); });
    if (!found.length) return [];
    // As wide as the bar, the arrows at its ends are not part of the track.
    const arrow = scroller.offsetWidth - scroller.clientWidth;
    const length = scroller.clientHeight - 2 * arrow;
    const scrolls = [ScrollMode.VERTICAL, ScrollMode.WRAPPED].includes(viewer.scrollMode);
    const origin = scroller.getBoundingClientRect().top - scroller.scrollTop;
    const place = page => {
      if (!scrolls) return (page + .5) / viewer.pagesCount;
      const box = boxOf(viewer.getPageView(page)).getBoundingClientRect();
      return (box.top + box.height / 2 - origin) / scroller.scrollHeight;
    };
    const result = [];
    for (const { page, count } of found) {
      const y = arrow + place(page) * length;
      const last = result.at(-1);
      if (last && y - last.from < gap) Object.assign(last, { to: y, end: page, count: last.count + count });
      else result.push({ from: y, to: y, page, end: page, count });
    }
    const selected = controller.selected.pageIdx;
    for (const group of result) {
      group.y = Math.round((group.from + group.to) / 2);
      group.current = group.page <= selected && selected <= group.end;
    }
    return result;
  }
  function draw() {
    frame = 0;
    if (!scroller.clientHeight) return; // Hidden tab: drawn when it comes back.
    // The find bar has no size in full screen.
    if (!bar.opened || !bar.findField.value || !bar.bar.clientHeight) return hide();
    // The query changed and the search has not restarted: these are old matches.
    if (controller._dirtyMatch) return;
    if (!any()) return clear();
    show(true); // Before measuring the pages, which it can move.
    groups = collect();
    const key = JSON.stringify(groups);
    if (key !== drawn) {
      drawn = key;
      marks.replaceChildren(...groups.map(group => {
        const mark = doc.createElement('i');
        mark.style.top = group.y + 'px';
        mark.style.width = 4 + Math.min(5, Math.floor(Math.log2(group.count))) + 'px';
        mark.classList.toggle('current', group.current);
        return mark;
      }));
    }
    point();
  }
  function schedule() {
    if (!frame) frame = view.requestAnimationFrame(draw);
  }
  // Sent for each page with matches: thousands of them in a long document.
  function progress() {
    timer ||= view.setTimeout(() => { timer = 0; schedule(); }, 120);
  }

  function near(y) {
    let best = null;
    for (const group of groups) {
      const distance = Math.abs(group.y - y);
      if (distance <= reach && (!best || distance < Math.abs(best.y - y))) best = group;
    }
    return best;
  }
  const inside = event => event.clientY - strip.getBoundingClientRect().top;
  // Also after each redraw: the mark under a still pointer can change.
  function point() {
    const group = pointer === null ? null : near(pointer);
    tip.hidden = !group;
    strip.classList.toggle('near', !!group);
    if (!group) return;
    const { page, end, count, y } = group;
    tip.textContent = (page === end ? t('Pagina ', 'Page ') + (page + 1) : t('Pagine ', 'Pages ') + (page + 1) + '–' + (end + 1)) +
      ' · ' + (count === 1 ? t('1 risultato', '1 result') : count + t(' risultati', ' results'));
    tip.style.insetInlineEnd = strip.offsetWidth + scroller.offsetWidth - scroller.clientWidth + 4 + 'px';
    const half = tip.offsetHeight / 2;
    tip.style.top = Math.max(half, Math.min(y, strip.clientHeight - half)) + 'px';
  }
  strip.addEventListener('pointermove', event => { pointer = inside(event); point(); });
  strip.addEventListener('pointerleave', () => { pointer = null; point(); });
  // Keep the focus in the search field, so that Enter goes on from here.
  strip.addEventListener('mousedown', event => event.preventDefault());
  strip.addEventListener('click', event => {
    const group = near(inside(event));
    if (group) controller.selectMatch(group.page, 0);
  });
  // The strip is outside the scrolling area. Ctrl and the wheel zoom as usual.
  strip.addEventListener('wheel', event => {
    if (event.ctrlKey || event.metaKey) return;
    const unit = [1, 16, scroller.clientHeight][event.deltaMode];
    scroller.scrollBy(event.deltaX * unit, event.deltaY * unit);
  }, { passive: true });

  function onFind({ type }) {
    if (type !== 'again' && type !== 'highlightallchange') clear();
    if (!bar.findField.value) hide();
  }
  function onState({ state }) {
    if (state === 3) return; // FindState.PENDING precedes recalculation.
    if (any()) schedule();
    else hide();
  }
  // Zoom, trimmed margins, page sizes read later and the window.
  const sizes = new view.ResizeObserver(schedule);
  sizes.observe(scroller);
  sizes.observe(viewer.viewer);
  const redraw = ['scrollmodechanged', 'spreadmodechanged', 'rotationchanging', 'pagesloaded'];
  for (const event of redraw) bus.on(event, schedule);
  bus.on('updatefindmatchescount', progress);
  bus.on('find', onFind);
  bus.on('updatefindcontrolstate', onState);
  bus.on('findbarclose', hide);
  return () => {
    view.cancelAnimationFrame(frame);
    view.clearTimeout(timer);
    sizes.disconnect();
    for (const event of redraw) bus.off(event, schedule);
    bus.off('updatefindmatchescount', progress);
    bus.off('find', onFind);
    bus.off('updatefindcontrolstate', onState);
    bus.off('findbarclose', hide);
    strip.remove();
    css.remove();
  };
}
