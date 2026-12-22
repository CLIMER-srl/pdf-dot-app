// Ordine delle pagine per il dialogo «Organizza pagine».
// Le funzioni pure lavorano su indici a base zero; il testo usa numeri da 1.

export function parseOrder(text, count) {
  const pages = [];
  for (const part of text.split(',')) {
    const match = /^(\d+)(?:\s*-\s*(\d+))?$/.exec(part.trim());
    if (!match) throw Error('Usa numeri o intervalli separati da virgole.');
    const first = Number(match[1]), last = Number(match[2] || first);
    if (first < 1 || last < first || last > count) throw Error('Intervallo fuori dal documento.');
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
    list.setAttribute('aria-label', 'Ordine delle pagine');
    range.closest('label').after(list);
  }
  let live = el('pageListStatus');
  if (!live) {
    live = document.createElement('p');
    live.id = 'pageListStatus';
    live.className = 'visually-hidden';
    live.setAttribute('aria-live', 'polite');
    list.after(live);
  }
  let pages = [], dragged = null;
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
  function commit(next, message, focus) {
    pages = next;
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
    list.replaceChildren(...pages.map((page, i) => {
      const item = document.createElement('li');
      item.draggable = true;
      item.dataset.index = i;
      const name = `pagina ${page + 1}, posizione ${i + 1} di ${pages.length}`;
      const img = document.createElement('img');
      img.alt = ''; img.dataset.page = page;
      const caption = document.createElement('span');
      caption.textContent = String(page + 1);
      caption.title = 'Pagina ' + (page + 1);
      const tools = document.createElement('span');
      tools.className = 'tools';
      tools.append(
        button('↑', 'Sposta prima: ' + name, 'up', i === 0),
        button('↓', 'Sposta dopo: ' + name, 'down', i === pages.length - 1),
        button('⧉', 'Duplica ' + name, 'copy'),
        button('✕', 'Rimuovi ' + name, 'drop'),
      );
      item.append(img, caption, tools);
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

  list.onclick = event => {
    const b = event.target.closest('button[data-action]');
    if (!b) return;
    const i = Number(b.closest('li').dataset.index), n = pages[i] + 1;
    const action = b.dataset.action;
    if (action === 'up') commit(move(pages, i, i - 1), `Pagina ${n} in posizione ${i}.`, [i - 1, 'up']);
    if (action === 'down') commit(move(pages, i, i + 1), `Pagina ${n} in posizione ${i + 2}.`, [i + 1, 'down']);
    if (action === 'copy') commit(duplicate(pages, i), `Pagina ${n} duplicata.`, [i + 1, 'copy']);
    if (action === 'drop') commit(remove(pages, i), `Pagina ${n} rimossa.`, [i, 'drop']);
  };
  list.onkeydown = event => {
    const item = event.target.closest('li');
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
    if (to !== from) commit(move(pages, from, to), `Pagina ${pages[from] + 1} in posizione ${to + 1}.`, [to, 'up']);
    else draw();
  };
  list.ondragend = () => {
    dragged = null;
    for (const li of list.querySelectorAll('.dragging,.before,.after')) li.classList.remove('dragging', 'before', 'after');
  };
  range.oninput = () => {
    try {
      pages = parseOrder(range.value, count);
      range.removeAttribute('aria-invalid');
      draw();
    } catch { range.setAttribute('aria-invalid', 'true'); }
  };

  commit([...Array(count).keys()]);
  announce('');
  return { stop() { observer.disconnect(); list.replaceChildren(); } };
}
