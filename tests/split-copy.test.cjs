const suite = require('./isolated-reader.cjs');
const assert = require('node:assert/strict');
const { PDFDocument } = require('pdf-lib');

suite('Copia indipendente · valore compilato e modifiche separate', async page => {
  const pdf = await PDFDocument.create();
  const sheet = pdf.addPage([600,800]);
  pdf.getForm().createTextField('Nome').addToPage(sheet,{x:40,y:650,width:240,height:28});
  const field = name => page.frameLocator('iframe[title="'+name+'.pdf"]').locator('input[name=Nome]');
  await page.locator('#files').setInputFiles({
    name:'Ordine.pdf',mimeType:'application/pdf',buffer:Buffer.from(await pdf.save())
  });
  await field('Ordine').fill('Prima');
  await page.locator('#toolsButton').click();
  await page.locator('#splitView').click();
  await page.locator('#splitDocument').selectOption('copy');
  await page.locator('#splitVertical').click();
  assert.equal(await field('Copia di Ordine').inputValue(),'Prima');
  await field('Copia di Ordine').fill('Dopo');
  await field('Copia di Ordine').press('Tab');
  assert.equal(await field('Ordine').inputValue(),'Prima');
  assert.equal(await field('Copia di Ordine').inputValue(),'Dopo');
});
