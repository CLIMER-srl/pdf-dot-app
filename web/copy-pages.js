// Annotations of each open document, so splitting a long one stays linear.
const annotations = new WeakMap();

// References that must not follow the selected pages into an export. A kept
// page can reach an omitted one through links, form fields, comments, article
// threads, the structure tree or a resource dictionary shared by all pages.
function omitted(source, pages, order) {
  const { PDFArray, PDFCatalog, PDFDict, PDFName, PDFPageLeaf, PDFPageTree, PDFRef, PDFStream, arrayAsString, decodePDFRawStream } = globalThis.PDFLib;
  const name = PDFName.of, { context } = source;
  const kept = new Set(order.map(index => pages[index].node));
  const cut = new Set();
  if (kept.size === pages.length) return cut;
  const structure = new Set(['StructTreeRoot','StructElem','Thread','Bead','DPart','DPartRoot'].map(name));
  const list = value => (value = context.lookup(value)) instanceof PDFArray ? value.asArray() : [value];
  let others = annotations.get(source);
  if (!others) {
    others = new Set(pages.flatMap(({ node }) => list(node.get(name('Annots'))).map(ref => context.lookup(ref))));
    annotations.set(source, others);
  }
  const own = new Set();
  for (const node of kept) for (const ref of list(node.get(name('Annots')))) {
    let item = context.lookup(ref);
    own.add(item);
    // A widget needs its parent fields, but not the other fields below them.
    if (item instanceof PDFDict && item.get(name('Subtype')) === name('Widget')) {
      while ((item = item.lookup(name('Parent'))) instanceof PDFDict && !own.has(item)) { own.add(item); item.delete(name('Kids')); }
    }
  }
  const excluded = item => item instanceof PDFDict && !kept.has(item) && !own.has(item) && (
    item instanceof PDFPageLeaf || item instanceof PDFPageTree || item instanceof PDFCatalog || others.has(item) ||
    structure.has(item.get(name('Type'))) || item.has(name('FT')) || item.has(name('T')) && (item.has(name('Kids')) || item.has(name('Parent'))));
  // Shared resources count only when a kept content stream names them.
  const shared = new Set(['XObject','Pattern','ExtGState','Properties'].map(name));
  const names = new Set(), seen = new Set(), queue = [...kept], unused = [];
  let unreadable = false;
  const readNames = stream => {
    try {
      if (list(stream.dict.get(name('DecodeParms'))).some(parms => (parms = context.lookup(parms)) instanceof PDFDict && Number(context.lookup(parms.get(name('Predictor'))) ?? 1) > 1)) throw Error('Predictor');
      const text = arrayAsString(decodePDFRawStream(stream).decode());
      for (const [, value] of text.matchAll(/\/([^\0\t\n\f\r ()<>[\]{}/%]+)/g)) names.add(name(value));
    } catch { unreadable = true; } // Never drop something the page may draw.
  };
  const drawn = ([key]) => unreadable || names.has(key);
  do {
    while (queue.length) {
      let item = queue.pop();
      if (item instanceof PDFRef) {
        const ref = item;
        if (excluded(item = context.lookup(ref))) { cut.add(ref); continue; }
      }
      if (!item || seen.has(item)) continue;
      seen.add(item);
      if (item instanceof PDFArray) for (const value of item.asArray()) queue.push(value);
      const dict = item instanceof PDFStream ? item.dict : item;
      if (!(dict instanceof PDFDict)) continue;
      dict.delete(name('PieceInfo'));
      // Article threads, document parts and structure elements may lack /Type:
      // drop them by the action or the destination that names them.
      const action = dict.get(name('S'));
      if (action === name('GoTo')) dict.delete(name('SD'));
      if (action === name('Thread')) for (const key of ['D','B']) dict.delete(name(key));
      if (action === name('GoToDp')) dict.delete(name('Dp'));
      for (const key of ['Dest', ...action === name('GoTo') ? ['D'] : []]) {
        const target = context.lookup(dict.get(name(key)));
        if (target instanceof PDFArray && context.lookup(target.get(0)) instanceof PDFDict && !(context.lookup(target.get(0)) instanceof PDFPageLeaf)) dict.delete(name(key));
      }
      if (dict instanceof PDFPageLeaf) {
        for (const key of ['B','DPart']) dict.delete(name(key));
        for (const part of list(dict.get(name('Contents')))) if (part) readNames(context.lookup(part));
        queue.push(dict.getInheritableAttribute(name('Resources')));
      } else if (item !== dict && (dict.get(name('Subtype')) === name('Form') || dict.has(name('Resources')) || dict.has(name('PatternType')))) readNames(item);
      for (const [key, value] of dict.entries()) {
        const entries = context.lookup(value);
        // In a shading pattern, /ExtGState is one state, not a list of names.
        if (shared.has(key) && entries instanceof PDFDict && !dict.has(name('PatternType'))) {
          unused.push(...entries.entries());
          continue;
        }
        if (key === name('CharProcs') && entries instanceof PDFDict) for (const glyph of entries.values()) readNames(context.lookup(glyph));
        queue.push(value);
      }
    }
    for (let i = unused.length; i--;) if (drawn(unused[i])) queue.push(unused.splice(i, 1)[0][1]);
  } while (queue.length);
  for (const [, value] of unused) if (!seen.has(context.lookup(value))) cut.add(value);
  return cut;
}

// Copy the page reference, so references back to it (e.g. an annotation's /P)
// resolve to the page that is actually inserted in the exported document.
export async function copyPages(target, source, order) {
  const { PDFNull, PDFObjectCopier, PDFPage, PDFPageLeaf } = globalThis.PDFLib;
  await source.flush();
  const pages = source.getPages();
  const cut = omitted(source, pages, order);
  const newCopier = () => {
    const copier = PDFObjectCopier.for(source.context, target.context);
    for (const ref of cut) copier.traversedObjects.set(ref, PDFNull);
    return copier;
  };
  const shared = newCopier();
  const copied = new Map(order.map(index => [pages[index].ref, shared.copy(pages[index].ref)]));
  const seen = new Set();
  return order.map(index => {
    // Share fonts and images across distinct pages. A duplicate needs its
    // own page and annotation objects so later edits affect only that copy.
    let ref = copied.get(pages[index].ref);
    if (seen.has(index)) {
      const copier = newCopier();
      // Links in a duplicate lead to the pages already in the copy.
      for (const [from, to] of copied) if (from !== pages[index].ref) copier.traversedObjects.set(from, to);
      ref = copier.copy(pages[index].ref);
    }
    seen.add(index);
    return PDFPage.of(target.context.lookup(ref, PDFPageLeaf), ref, target);
  });
}
