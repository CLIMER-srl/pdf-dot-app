const suite = require('./isolated-reader.cjs');
const assert = require('node:assert/strict');
const { PDFDocument } = require('pdf-lib');

suite('Ripristino di testo libero, firma e organizzazione pagine',async (page,{restart}) => {
  const doc = await PDFDocument.create();
  doc.addPage([600,800]);
  doc.addPage([600,800]);
  const buffer = Buffer.from(await doc.save());
  await page.locator('#files').setInputFiles({name:'lavoro.pdf',mimeType:'application/pdf',buffer});
  const viewer = page.frameLocator('iframe');
  await viewer.locator('.page[data-loaded=true] canvas').first().waitFor();
  await viewer.locator('#editorFreeTextButton').click();
  await viewer.locator('.annotationEditorLayer.freetextEditing').first().click({position:{x:120,y:220}});
  const box = viewer.locator('.freeTextEditor .internal').first();
  await box.fill('Controllare la fattura');
  await box.press('Escape');
  await viewer.locator('#editorFreeTextButton').click();
  await viewer.locator('#editorSignatureButton').click();
  await viewer.locator('#editorSignatureAddSignature').click();
  await viewer.locator('#addSignatureTypeInput').fill('Mario Rossi');
  await viewer.locator('#addSignatureAddButton').click();
  await viewer.locator('.signatureEditor').first().waitFor();
  await page.waitForFunction(async () => {
    const {documents} = await import('./session.js');
    const [record] = await documents('readonly',store=>store.getAll());
    if (!record?.draft) return false;
    const pdf = new TextDecoder('latin1').decode(record.draft);
    return pdf.includes('/FreeText') && pdf.includes('/Stamp');
  });
  await page.locator('#manage').click();
  await page.locator('#range').fill('2, 1, 2');
  await page.locator('#pageList li').last().locator('[data-action=cw]').click();
  await page.locator('#pageList li').last().locator('input').check();
  await page.locator('#angle').selectOption('180');
  await page.locator('#exportFormat').selectOption('zip');
  await page.locator('#partSize').fill('2');
  page = await restart();
  await page.getByText('Bozza recuperata · lavoro.pdf').waitFor();
  const recovered = await page.frameLocator('iframe').locator('body').evaluate(async () => {
    const doc = window.PDFViewerApplication.pdfDocument;
    const items = [];
    for(let i=1;i<=doc.numPages;i++) {
      const pdfPage = await doc.getPage(i);
      for(const a of await pdfPage.getAnnotations()) items.push([a.subtype,a.contentsObj?.str]);
    }
    return items;
  });
  assert.equal(recovered.filter(([kind])=>kind==='Stamp').length,1);
  assert.ok(recovered.some(([kind,text])=>kind==='FreeText' && text==='Controllare la fattura'),JSON.stringify(recovered));
  await page.locator('#manage').click();
  await page.getByText(/Organizzazione recuperata/).waitFor();
  assert.equal(await page.locator('#range').inputValue(),'2, 1-2');
  assert.equal(await page.locator('#angle').inputValue(),'180');
  assert.equal(await page.locator('#exportFormat').inputValue(),'zip');
  assert.equal(await page.locator('#partSize').inputValue(),'2');
  assert.equal(await page.locator('#pageList li').last().locator('input').isChecked(),true);
  assert.match(await page.locator('#pageList li').last().innerText(),/90/);
  await page.locator('#cancel').click();
  await page.waitForFunction(()=>!Object.keys(localStorage).some(k=>k.startsWith('reader-order-')));
});
