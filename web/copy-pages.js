// Copy the page reference, so references back to it (e.g. an annotation's /P)
// resolve to the page that is actually inserted in the exported document.
export async function copyPages(target, source, order) {
  const { PDFObjectCopier, PDFPage, PDFPageLeaf } = globalThis.PDFLib;
  await source.flush();
  const pages = source.getPages();
  const shared = PDFObjectCopier.for(source.context, target.context);
  const seen = new Set();
  return order.map(index => {
    // Share fonts and images across distinct pages. A duplicate needs its
    // own page and annotation objects so later edits affect only that copy.
    const copier = seen.has(index) ? PDFObjectCopier.for(source.context, target.context) : shared;
    seen.add(index);
    const ref = copier.copy(pages[index].ref);
    return PDFPage.of(target.context.lookup(ref, PDFPageLeaf), ref, target);
  });
}
