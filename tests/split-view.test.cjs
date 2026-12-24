const suite = require('./isolated-reader.cjs');
const assert = require('node:assert/strict');
const { PDFDocument } = require('pdf-lib');

async function fixture(name,count) {
  const pdf = await PDFDocument.create();
  for (let i=1;i<=count;i++) {
    pdf.addPage([600,800]).drawText(name+' - '+i,{x:40,y:640,size:32});
  }
  return {name:name+'.pdf',mimeType:'application/pdf',buffer:Buffer.from(await pdf.save())};
}

suite('Vista divisa offline · due assi, ridimensionamento e comandi per documento',async (page,{engine}) => {
  const frame = name => page.locator('iframe[title="'+name+'.pdf"]');
  const ready = name => frame(name).contentFrame().locator('.page[data-loaded=true] canvas').first().waitFor();
  const selected = name => page.locator('iframe[data-current][title="'+name+'.pdf"]').waitFor();
  const tab = name => page.getByRole('tab',{name:name+'.pdf',exact:true});
  const open = async () => {
    await page.locator('#toolsButton').click();
    await page.locator('#splitView').click();
    await page.locator('#splitDialog').waitFor();
  };
  const sizes = () => Promise.all(['Alfa','Beta'].map(name=>frame(name).boundingBox()));
  async function toolbarFits() {
    const toolbar = frame('Beta').contentFrame().locator('#toolbarViewer');
    assert.ok(await toolbar.evaluate(el=>document.documentElement.scrollWidth <= innerWidth &&
      el.scrollWidth <= el.clientWidth+1), 'La barra esce dal riquadro');
    const menu = toolbar.locator('#secondaryToolbarToggleButton');
    await menu.click();
    await toolbar.locator('#secondaryToolbar').waitFor();
    await menu.click();
  }
  await page.locator('#files').setInputFiles(await fixture('Alfa',3));
  await ready('Alfa');
  await open();
  const picker = page.waitForEvent('filechooser');
  await page.locator('#splitVertical').click();
  await (await picker).setFiles(await fixture('Beta',5));
  await ready('Beta');
  await selected('Alfa');
  const [a,b] = await sizes();
  assert.ok(a.x+a.width <= b.x && Math.abs(a.width-b.width) < 2);
  await toolbarFits();
  const divider = page.getByRole('separator',{name:'Ridimensiona riquadri'});
  await divider.press('ArrowRight');
  assert.ok((await sizes())[0].width > a.width);
  await divider.press('Enter');
  const handle = await divider.boundingBox();
  await page.mouse.move(handle.x+6,handle.y+handle.height/2);
  await page.mouse.down();
  await page.mouse.move(handle.x-65,handle.y+handle.height/2,{steps:4});
  await page.mouse.up();
  assert.ok((await sizes())[0].width < a.width-30);
  await divider.press('Enter');
  const right = frame('Beta').contentFrame();
  await right.locator('.page').first().click();
  await selected('Beta');
  await right.locator('#pageNumber').fill('3');
  await right.locator('#pageNumber').press('Enter');
  await right.locator('.page[data-page-number="3"][data-loaded=true]').waitFor();
  assert.equal(await frame('Alfa').contentFrame().locator('#pageNumber').inputValue(),'1');
  await page.locator('#toolsButton').click();
  await page.locator('#readText').click();
  await page.locator('#textReader article').getByText('Beta - 3').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('#toolsButton:focus').waitFor();
  await page.keyboard.press('Control+p');
  await page.locator('#printPreview').getByText(/1–5/).first().waitFor();
  await page.locator('#printPreview [name=cancel]').click();
  await page.locator('#shotMode').click();
  assert.ok((await page.locator('#shotLayer').boundingBox()).x >= b.x-1);
  await page.keyboard.press('Escape');
  if (engine !== 'windows') {
    await page.locator('#readMode').click();
    await page.locator('#readingBar').waitFor();
    assert.equal(await page.locator('#readingBar output').innerText(),'3 / 5');
    assert.ok((await frame('Beta').boundingBox()).width > b.width*1.8);
    await page.locator('#readingBar button').last().click();
    await divider.waitFor();
  }
  await page.locator('#switchSplit').click();
  const [top,bottom] = await sizes();
  assert.ok(top.y+top.height <= bottom.y && Math.abs(top.height-bottom.height) < 2);
  await divider.press('ArrowUp');
  assert.ok((await sizes())[0].height < top.height);
  await page.locator('#endSplit').click();
  await frame('Alfa').waitFor({state:'hidden'});
  assert.equal(await right.locator('#pageNumber').inputValue(),'3');
  await page.locator('#files').setInputFiles(await fixture('Gamma',2));
  await ready('Gamma');
  await open();
  await page.locator('#splitDocument').selectOption({label:'Beta.pdf'});
  await page.locator('#splitHorizontal').click();
  await frame('Beta').waitFor();
  await tab('Alfa').click();
  await selected('Alfa');
  await frame('Gamma').waitFor({state:'hidden'});
  await frame('Beta').waitFor();
  await tab('Alfa').press('Delete');
  await selected('Beta');
  await divider.waitFor({state:'detached'});
  assert.equal(await page.locator('iframe:not([hidden])').count(),1);
  await open();
  await page.locator('#splitDocument').selectOption('copy');
  await page.locator('#splitVertical').click();
  await ready('Copia di Beta');
  const copy = frame('Copia di Beta').contentFrame();
  await copy.locator('#pageNumber').fill('2');
  await copy.locator('#pageNumber').press('Enter');
  await selected('Copia di Beta');
  assert.equal(await right.locator('#pageNumber').inputValue(),'3');
  await tab('Copia di Beta').press('Delete');
  await selected('Beta');
  await divider.waitFor({state:'detached'});
  if (engine !== 'windows') {
    await page.setViewportSize({width:390,height:820});
    await open();
    await page.locator('#splitHorizontal').click();
    await frame('Gamma').waitFor();
    await toolbarFits();
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth));
  }
});
