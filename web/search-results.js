import { t } from './language.js';
import { attachSearchMarkers } from './search-markers.js';
// Match offsets from PDF.js refer to the unnormalised text-layer strings,
// concatenated without the synthetic line breaks used during search.
export function attachSearchResults(view, app) {
  const doc = view.document;
  const controller = app.findController;
  const bar = app.findBar;
  const pdf = app.pdfDocument;
  const css = doc.createElement('link');
  css.rel = 'stylesheet';
  css.href = new URL('./search-results.css', import.meta.url).href;
  doc.head.append(css);

  const panel = doc.createElement('section');
  panel.className = 'searchPreviews';
  panel.setAttribute('aria-label',t('Anteprime dei risultati', 'Search previews'));
  panel.hidden = true;
  const list = doc.createElement('ol');
  const footer = doc.createElement('div');
  const count = doc.createElement('output');
  const makeButton = (text, click) => {
    const b = doc.createElement('button');
    b.type = 'button';
    b.textContent = text;
    b.onclick = click;
    return b;
  };
  const pageSize = 10;
  let start = 0, frame = 0, generation = 0, rowKey = '';
  const previous = makeButton(t('Precedenti', 'Previous'), () => {start -= pageSize; render();});
  const next = makeButton(t('Successivi', 'Next'), () => {start += pageSize; render();});
  footer.append(count,previous,next);
  panel.append(list,footer);
  bar.bar.append(panel);
  const cache = new Map();
  function pageText(index) {
    if (!cache.has(index)) {
      if (cache.size >= 24) cache.delete(cache.keys().next().value);
      cache.set(index,pdf.getPage(index+1)
        .then(page => page.getTextContent({disableNormalization:true}))
        .then(content => {
          let text = '';
          const breaks = new Set();
          for (const item of content.items) {
            text += item.str || '';
            if (item.hasEOL) breaks.add(text.length);
          }
          return {
            length: text.length,
            startsLine: index => breaks.has(index),
            slice(from,to) {
              let value = '';
              for (let i=from; i<Math.min(to,text.length); i++) {
                if (i > from && breaks.has(i)) value += ' ';
                value += text[i];
              }
              return value;
            }
          };
        }));
    }
    return cache.get(index);
  }
  function row(hit) {
    const {page, match, offset, length} = hit;
    const item = doc.createElement('li');
    const button = makeButton('', () => controller.selectMatch(page,match));
    button.dataset.match = page + '-' + match;
    const label = doc.createElement('strong');
    label.textContent = t('Pagina ', 'Page ') + (page + 1);
    const excerpt = doc.createElement('span');
    excerpt.textContent = bar.findField.value;
    button.append(label,excerpt);
    item.append(button);
    const current = generation;
    pageText(page).then(text => {
      if (current !== generation || !item.isConnected) return;
      const end = offset + length;
      const mark = doc.createElement('mark');
      mark.textContent = text.slice(offset,end);
      const before = text.slice(Math.max(0,offset-44),offset) + (text.startsLine(offset) ? ' ' : '');
      const after = (text.startsLine(end) ? ' ' : '') + text.slice(end,end+54);
      excerpt.replaceChildren((offset > 44 ? '…' : '') + before,
        mark,after + (text.length > end+54 ? '…' : ''));
    }).catch(() => { /* Keep the query and page link if text extraction fails. */ });
    return item;
  }
  function render() {
    frame = 0;
    const pages = controller.pageMatches;
    const total = pages.reduce((n,matches) => n + (matches?.length || 0),0);
    panel.hidden = !total || !bar.opened || !bar.findField.value;
    if (panel.hidden) return;
    start = Math.max(0,Math.min(start, Math.floor((total-1)/pageSize)*pageSize));
    const hits = [];
    let skipped = 0;
    for (let page=0; page<pages.length && hits.length<pageSize; page++) {
      const matches = pages[page] || [];
      for (let match=Math.max(0,start-skipped); match<matches.length && hits.length<pageSize; match++) {
        hits.push({page,match,offset:matches[match],length:controller.pageMatchesLength[page][match]});
      }
      skipped += matches.length;
    }
    const key = JSON.stringify(hits);
    if (key !== rowKey) {
      rowKey = key;
      list.replaceChildren(...hits.map(row));
      list.scrollTop = 0;
    }
    const selected = controller.selected;
    for (const button of list.querySelectorAll('button')) {
      button.setAttribute('aria-current',String(button.dataset.match === selected.pageIdx+'-'+selected.matchIdx));
    }
    count.textContent = total === 1 ? t('1 risultato', '1 result') : (start+1)+'–'+(start+hits.length)+t(' di ', ' of ')+total+t(' risultati', ' results');
    previous.hidden = next.hidden = total <= pageSize;
    previous.disabled = start === 0;
    next.disabled = start + pageSize >= total;
  }
  function schedule() {
    if (!frame) frame = view.requestAnimationFrame(render);
  }
  function reset() {
    view.cancelAnimationFrame(frame);
    frame = 0;
    generation++;
    start = 0;
    rowKey = '';
    list.replaceChildren();
    panel.hidden = true;
  }
  function onFind({type}) {
    if (type !== 'again' && type !== 'highlightallchange') reset();
  }
  function onState({state}) {
    if (state !== 3) schedule(); // FindState.PENDING precedes recalculation.
  }
  const visibility = new view.MutationObserver(() => {
    if (bar.opened && bar.findField.value) bar.dispatchEvent('');
  });
  visibility.observe(bar.toggleButton,{attributes:true,attributeFilter:['aria-expanded']});
  app.eventBus.on('find',onFind);
  app.eventBus.on('updatefindmatchescount',schedule);
  app.eventBus.on('updatefindcontrolstate',onState);
  app.eventBus.on('findbarclose',reset);
  const stopMarkers = attachSearchMarkers(view, app);
  return () => {
    stopMarkers();
    visibility.disconnect();
    reset();
    app.eventBus.off('find',onFind);
    app.eventBus.off('updatefindmatchescount',schedule);
    app.eventBus.off('updatefindcontrolstate',onState);
    app.eventBus.off('findbarclose',reset);
    cache.clear();
    panel.remove();
    css.remove();
  };
}
