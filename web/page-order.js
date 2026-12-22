import { t } from './language.js';
// Ordine delle pagine per il dialogo «Organizza pagine».
// Le funzioni pure lavorano su indici a base zero; il testo usa numeri da 1.

export function parseOrder(text, count) {
  const pages = [];
  for (const part of text.split(',')) {
    const match = /^(\d+)(?:\s*-\s*(\d+))?$/.exec(part.trim());
    if (!match) throw Error(t('Usa numeri o intervalli separati da virgole.', 'Use comma-separated page numbers or ranges.'));
    const first = Number(match[1]), last = Number(match[2] || first);
    if (first < 1 || last < first || last > count) throw Error(t('Intervallo fuori dal documento.', 'Page range outside the document.'));
    for (let n = first; n <= last; n++) pages.push(n - 1);
  }
  return pages;
}

// Comprime le sequenze crescenti consecutive: [2,0,1,2] → "3, 1-3".
export function formatOrder(pages) {
  const parts = [];
  for (let i = 0; i < pages.length;) {
    let j = i;
    while (j + 1 < pages.length && pages[j + 1] === pages[j] + 1) j++;
    parts.push(j > i ? `${pages[i] + 1}-${pages[j] + 1}` : String(pages[i] + 1));
    i = j + 1;
  }
  return parts.join(', ');
}

// Sposta l'elemento in posizione `from` affinché finisca in posizione `to`.
export function move(pages, from, to) {
  const next = [...pages];
  if (from < 0 || from >= next.length) return next;
  to = Math.max(0, Math.min(next.length - 1, to));
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

export const duplicate = (pages, at) => [...pages.slice(0, at + 1), pages[at], ...pages.slice(at + 1)];
export const remove = (pages, at) => pages.filter((_, i) => i !== at);

// Rotazioni scelte per le singole voci (gradi in senso orario, in aggiunta a quella del file).
export const normalizeAngle = angle => ((angle % 360) + 360) % 360;
export const turn = (turns, at, delta) => turns.map((t, i) => i === at ? normalizeAngle(t + delta) : t);

// Quando l'ordine cambia dal campo di testo, ogni voce riprende la rotazione della prima voce
// non ancora usata con la stessa pagina; le pagine nuove partono senza rotazione.
function carryValues(pages, values, next, fallback) {
  const left = new Map();
  pages.forEach((page, i) => { if (!left.has(page)) left.set(page, []); left.get(page).push(values[i]); });
  return next.map(page => left.get(page)?.shift() ?? fallback);
}
export function carryTurns(pages, turns, next) {
  return carryValues(pages, turns, next, 0);
}

const el = id => document.getElementById(id);

function ensureStyles() {
  if (document.querySelector('link[data-page-order]')) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = new URL('page-order.css', import.meta.url).href;
  link.dataset.pageOrder = '';
  document.head.append(link);
}

// Elenco riordinabile sincronizzato con il campo #range.
export function pageList(pdf) {
  ensureStyles();
  const range = el('range'), count = pdf.numPages;
  let list = el('pageList');
  if (!list) {
    list = document.createElement('ol');
    list.id = 'pageList';
    el('extractControls').after(list);
  }
  list.setAttribute('aria-label', t('Ordine delle pagine', 'Page order'));
  let live = el('pageListStatus');
  if (!live) {
    live = document.createElement('p');
    live.id = 'pageListStatus';
    live.className = 'visually-hidden';
    live.setAttribute('aria-live', 'polite');
    list.after(live);
  }
  let pages = [], turns = [], dragged = null;
  const extract = el('extractPages');
  const extractCount = el('extractCount');
  let selected = Array(count).fill(false);
  function showSelection() {
    const total = selected.filter(Boolean).length;
    extract.disabled = !total || range.hasAttribute('aria-invalid');
    extractCount.textContent = total === 0 ? t('Seleziona le miniature per estrarre le pagine.', 'Select thumbnails to extract pages.')
      : total === 1 ? t('1 pagina selezionata', '1 page selected') : total + t(' pagine selezionate', ' pages selected');
  }
  const thumbs = new Map();
  let rendering = Promise.resolve();
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) if (entry.isIntersecting) { observer.unobserve(entry.target); thumb(entry.target); }
  }, { root: list });

  function thumb(img) {
    const index = Number(img.dataset.page);
    if (!thumbs.has(index)) {
      thumbs.set(index, rendering = rendering.then(async () => {
        const page = await pdf.getPage(index + 1);
        const base = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: Math.min(96 / base.width, 128 / base.height) * (devicePixelRatio || 1) });
        const canvas = document.createElement('canvas');
        canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height);
        await page.render({ canvasContext: canvas.getContext('2d'), canvas, viewport }).promise;
        return canvas.toDataURL();
      }).catch(() => ''));
    }
    thumbs.get(index).then(src => { if (src) img.src = src; });
  }

  function announce(text) { live.textContent = text; }
  function commit(next, message, focus, nextTurns = next.map(() => 0)) {
    pages = next;
    turns = nextTurns;
    range.value = formatOrder(pages);
    range.removeAttribute('aria-invalid');
    draw(focus);
    if (message) announce(message);
  }
  function button(text, label, action, disabled) {
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = text; b.title = label;
    b.setAttribute('aria-label', label);
    b.dataset.action = action;
    b.disabled = !!disabled;
    return b;
  }
  function draw(focus) {
    observer.disconnect();
    showSelection();
    list.replaceChildren(...pages.map((page, i) => {
      const item = document.createElement('li');
      item.draggable = true;
      item.dataset.index = i;
      const name = t(`pagina ${page + 1}, posizione ${i + 1} di ${pages.length}`, `page ${page + 1}, position ${i + 1} of ${pages.length}`);
      const angle = turns[i] || 0;
      item.dataset.turn = angle;
      const img = document.createElement('img');
      img.alt = ''; img.dataset.page = page;
      img.style.setProperty('--turn', angle + 'deg');
      const caption = document.createElement('span');
      caption.textContent = String(page + 1);
      caption.title = t('Pagina ', 'Page ') + (page + 1);
      const tools = document.createElement('span');
      tools.className = 'tools';
      tools.append(
        button('↑', t('Sposta prima: ', 'Move earlier: ') + name, 'up', i === 0),
        button('↓', t('Sposta dopo: ', 'Move later: ') + name, 'down', i === pages.length - 1),
        button(t('Duplica', 'Duplicate'), t('Duplica ', 'Duplicate ') + name, 'copy'),
        button(t('Elimina', 'Delete'), t('Elimina ', 'Delete ') + name, 'drop', pages.length === 1),
      );
      const rotation = document.createElement('span');
      rotation.className = 'turns';
      const badge = document.createElement('small'); // non uno span: le miniature si leggono con span:first-of-type
      badge.className = 'turn';
      badge.textContent = angle ? angle + '°' : '';
      badge.title = angle ? t(`Ruotata di ${angle}° nella copia`, `Rotated ${angle}° in the copy`) : '';
      rotation.append(
        button('↺', t('Ruota a sinistra: ', 'Rotate left: ') + name, 'ccw'),
        badge,
        button('↻', t('Ruota a destra: ', 'Rotate right: ') + name, 'cw'),
      );
      const pick = document.createElement('input');
      pick.type = 'checkbox';
      pick.checked = selected[i];
      pick.setAttribute('aria-label', t('Estrai ', 'Extract ') + name);
      item.append(pick, img, caption, tools, rotation);
      observer.observe(img);
      return item;
    }));
    if (focus) {
      const [index, action] = focus;
      const item = list.children[Math.min(index, list.children.length - 1)];
      const target = item?.querySelector(`[data-action="${action}"]:not(:disabled)`) || item?.querySelector('button:not(:disabled)') || range;
      target.focus();
    }
  }

  list.onchange = event => {
    const pick = event.target;
    if (pick.type !== 'checkbox') return;
    selected[Number(pick.closest('li').dataset.index)] = pick.checked;
    showSelection();
  };
  list.onclick = event => {
    const b = event.target.closest('button[data-action]');
    if (!b) {
      if (event.target.matches('li, li > span:first-of-type')) event.target.closest('li').querySelector('input').click();
      return;
    }
    const i = Number(b.closest('li').dataset.index), n = pages[i] + 1;
    const action = b.dataset.action;
    if (action === 'up') selected = move(selected, i, i - 1);
    if (action === 'down') selected = move(selected, i, i + 1);
    if (action === 'copy') selected.splice(i + 1, 0, false);
    if (action === 'drop') selected.splice(i, 1);
    if (action === 'up') commit(move(pages, i, i - 1), t(`Pagina ${n} in posizione ${i}.`, `Page ${n} is now in position ${i}.`), [i - 1, 'up'], move(turns, i, i - 1));
    if (action === 'down') commit(move(pages, i, i + 1), t(`Pagina ${n} in posizione ${i + 2}.`, `Page ${n} is now in position ${i + 2}.`), [i + 1, 'down'], move(turns, i, i + 1));
    if (action === 'copy') commit(duplicate(pages, i), t(`Pagina ${n} duplicata.`, `Page ${n} duplicated.`), [i + 1, 'copy'], duplicate(turns, i));
    if (action === 'drop') commit(remove(pages, i), t(`Pagina ${n} rimossa.`, `Page ${n} removed.`), [i, 'drop'], remove(turns, i));
    if (action === 'cw' || action === 'ccw') {
      const next = turn(turns, i, action === 'cw' ? 90 : -90);
      commit(pages, t(`Pagina ${n} ruotata di ${next[i]}°.`, `Page ${n} rotated ${next[i]}°.`), [i, action], next);
    }
  };
  list.onkeydown = event => {
    const item = event.target.closest('li');
    if (item && event.key === 'Delete' && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
      event.preventDefault();
      if (!event.repeat) item.querySelector('[data-action="drop"]:not(:disabled)')?.click();
      return;
    }
    // R e Maiusc+R ruotano la voce che contiene il focus, come nella vista di lettura.
    if (item && (event.key === 'r' || event.key === 'R') && !event.ctrlKey && !event.altKey && !event.metaKey) {
      event.preventDefault();
      item.querySelector(`[data-action="${event.shiftKey ? 'ccw' : 'cw'}"]`)?.click();
      return;
    }
    if (!item || !event.altKey || !['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    item.querySelector(`[data-action="${/Up|Left/.test(event.key) ? 'up' : 'down'}"]:not(:disabled)`)?.click();
  };
  const target = event => event.target.closest?.('#pageList li');
  list.ondragstart = event => {
    const item = target(event);
    if (!item) return;
    dragged = Number(item.dataset.index);
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', String(pages[dragged] + 1));
    item.classList.add('dragging');
  };
  list.ondragover = event => {
    if (dragged === null) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    for (const li of list.querySelectorAll('.before,.after')) li.classList.remove('before', 'after');
    const item = target(event);
    if (!item) return;
    const box = item.getBoundingClientRect();
    item.classList.add(event.clientX < box.left + box.width / 2 ? 'before' : 'after');
  };
  list.ondrop = event => {
    if (dragged === null) return;
    event.preventDefault();
    const item = target(event);
    let to = pages.length - 1;
    if (item) {
      const box = item.getBoundingClientRect();
      to = Number(item.dataset.index) + (event.clientX < box.left + box.width / 2 ? 0 : 1);
      if (to > dragged) to--;
    }
    const from = dragged;
    dragged = null;
    selected = move(selected, from, to);
    if (to !== from) commit(move(pages, from, to), t(`Pagina ${pages[from] + 1} in posizione ${to + 1}.`, `Page ${pages[from] + 1} is now in position ${to + 1}.`), [to, 'up'], move(turns, from, to));
    else draw();
  };
  list.ondragend = () => {
    dragged = null;
    for (const li of list.querySelectorAll('.dragging,.before,.after')) li.classList.remove('dragging', 'before', 'after');
  };
  range.oninput = () => {
    try {
      const next = parseOrder(range.value, count);
      selected = carryValues(pages, selected, next, false);
      turns = carryTurns(pages, turns, next);
      pages = next;
      range.removeAttribute('aria-invalid');
      draw();
    } catch { range.setAttribute('aria-invalid', 'true'); showSelection(); }
  };

  commit([...Array(count).keys()]);
  announce('');
  return {
    stop() { observer.disconnect(); list.replaceChildren(); },
    restore(snapshot) {
      const {order, rotations, selection} = snapshot;
      if (!Array.isArray(order) || !order.length || !Array.isArray(rotations) ||
          !Array.isArray(selection) || order.length !== rotations.length || order.length !== selection.length ||
          order.some(n => !Number.isInteger(n) || n < 0 || n >= count) ||
          rotations.some(n => ![0,90,180,270].includes(n)) || selection.some(n => typeof n !== 'boolean')) return false;
      selected = selection;
      commit(order, '', undefined, rotations);
      return true;
    },
    snapshot: () => ({order:pages,rotations:turns,selection:selected}),
    // Rotazione aggiuntiva di ogni voce, nello stesso ordine del campo #range.
    rotations: () => [...turns],
    selection: () => [...selected],
  };
}
