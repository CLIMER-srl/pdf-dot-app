// PDF.js returns positioned text runs. Keep the source order as a fallback
// for tables and for pages that aren't laid out as horizontal prose.
function linesFrom(items) {
  const lines = [];
  let line;
  for (const item of items) {
    if (typeof item.str !== 'string') continue;
    if (item.str.trim()) {
      const [a,b,,,x,y] = item.transform;
      if (item.dir === 'ttb' || a <= 0 || Math.abs(b) > a * .1) return null;
      const size = item.height || a;
      const end = x + item.width;
      const gap = line ? Math.max(x - line.end, line.x - end) : 0;
      if (!line || Math.abs(y - line.y) > size * .45 || gap > size * 2) {
        line = {x,y,end,size,text:item.str,rtl:item.dir === 'rtl'};
        lines.push(line);
      } else {
        if (gap > size * .16 && !/\s$/u.test(line.text)) line.text += ' ';
        line.text += item.str;
        line.x = Math.min(line.x,x);
        line.end = Math.max(line.end,end);
      }
    } else if (line && item.str) line.text += ' ';
    if (item.hasEOL) line = null;
  }
  for (const row of lines) row.text = row.text.trim().replace(/\s+/gu,' ');
  return lines;
}

// Only reorder when two substantial columns share a clear central gutter.
// Full-width headings and footers delimit independent sections.
function readingOrder(lines) {
  if (lines.length < 6) return lines;
  let left = Infinity, right = -Infinity;
  for (const line of lines) {
    left = Math.min(left,line.x);
    right = Math.max(right,line.end);
  }
  const center = (left + right) / 2;
  const ordered = [];
  let start = 0;
  for (let i = 0; i <= lines.length; i++) {
    const row = lines[i];
    if (row && (row.end < center || row.x > center)) continue;
    const group = lines.slice(start,i);
    const first = group.filter(r => r.end < center);
    const second = group.filter(r => r.x > center);
    const substantial = col => col.filter(r => r.end - r.x > (right-left) * .2).length >= 3;
    if (substantial(first) && substantial(second) &&
        first.some(r => second[0].y >= r.y && r.y >= second.at(-1).y)) {
      const columns = group[0].rtl ? [second,first] : [first,second];
      for (const column of columns) {
        column[0].newColumn = true;
        for (const r of column) ordered.push(r);
      }
    } else {
      for (const r of group) ordered.push(r);
    }
    if (row) ordered.push(row);
    start = i + 1;
  }
  return ordered;
}

const listMarker = /^(?:[•‣◦▪–—*-]|\(?\d{1,4}[.)]|[a-z][.)])\s/iu;
const eastAsian = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}、。]/u;

function startsParagraph(prev,row) {
  const step = prev.y - row.y;
  const indent = row.rtl ? prev.end - row.end : row.x - prev.x;
  return row.newColumn || step < row.size * .5 || step > row.size * 1.8 ||
    Math.abs(prev.size - row.size) > row.size * .18 || listMarker.test(row.text) ||
    (indent > row.size && !listMarker.test(prev.text)) ||
    (indent < -row.size && /[.!?…:]$/u.test(prev.text));
}

function joinLines(text,next) {
  if (text.endsWith('\u00ad')) return text.slice(0,-1) + next;
  // Keep visible hyphens, including those in names and compound words.
  if (/[-‐‑]$/u.test(text) || (eastAsian.test(text.slice(-1)) && eastAsian.test(next[0]))) {
    return text + next;
  }
  return text + ' ' + next;
}

export function reflowPage(items) {
  const original = items.map(i => typeof i.str === 'string' ? i.str + (i.hasEOL ? '\n' : '') : '').join('').trim();
  const lines = linesFrom(items);
  if (!lines) return {original,paragraphs:[]};
  const sizes = lines.map(r => r.size).sort((a,b) => a-b);
  const bodySize = sizes[Math.floor(sizes.length/2)];
  const paragraphs = [];
  let prev;
  for (const row of readingOrder(lines)) {
    if (!prev || startsParagraph(prev,row)) {
      paragraphs.push({text:row.text,heading:row.size >= bodySize * 1.25});
    } else {
      const paragraph = paragraphs.at(-1);
      paragraph.text = joinLines(paragraph.text,row.text);
    }
    prev = row;
  }
  return {original,paragraphs};
}
