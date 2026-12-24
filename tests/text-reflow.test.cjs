const test = require('node:test');
const assert = require('node:assert/strict');
const { PDFDocument } = require('pdf-lib');
const suite = require('./isolated-reader.cjs');

function run(str,x,y,width,hasEOL = true) {
  return {str,transform:[12,0,0,12,x,y],width,height:12,hasEOL};
}

test('Reflow · frammenti, trattini, elenchi e scritture senza spazi', async () => {
  const {reflowPage} = await import('../web/text-reflow.js');
  const {paragraphs} = reflowPage([
    run('Lib',20,700,17,false),run('ro',37,700,10,false),run('inte\u00ad',51,700,24),
    run('rattivo',20,685,30),run('• Pronto-',20,670,55),
    run('soccorso',32,655,44),run('• Acqua',20,640,45),
    run('山と',20,600,24),run('海',20,585,12)
  ]);
  assert.deepEqual(paragraphs.map(p => p.text),['Libro interattivo','• Pronto-soccorso','• Acqua','山と海']);
  assert.deepEqual(reflowPage([{...run('縦',0,0,20),dir:'ttb'}]),{original:'縦',paragraphs:[]});
});

async function fixture() {
  const doc = await PDFDocument.create();
  const first = doc.addPage([600,800]);
  function write(text,y,size = 12) { first.drawText(text,{x:40,y,size}); }
  write('Il sentiero del lago',750,22);
  write('Dal paese si sale attraverso il bosco',725);
  write('fino al primo belvedere.',709);
  write('Dopo il ponte, il sentiero costeggia',675);
  write('la riva del lago e prosegue verso il rifugio.',659);
  write('1. Seguire i segni rossi.',643);
  write('2. Tenere la destra al bivio.',627);
  write('Traccia: ' + 'abc'.repeat(35),580,8);
  for (let i=0;i<12;i++) write('Tappa '+(i+1)+' del percorso <b>Nord</b>.',550-i*32);
  const second = doc.addPage([600,800]);
  for (let i=1;i<=4;i++) {
    second.drawText('Passaggio a sinistra '+i,{x:40,y:700-i*16,size:12});
    second.drawText('Passaggio a destra '+i,{x:320,y:700-i*16,size:12});
  }
  doc.addPage([600,800]);
  return {name:'sentiero.pdf',mimeType:'application/pdf',buffer:Buffer.from(await doc.save())};
}

suite('Reflow offline · telefono verticale e orizzontale, colonne e caratteri', async (page,{engine}) => {
  const phone = engine !== 'windows';
  const press = button => phone ? button.tap() : button.click();
  await page.locator('#files').setInputFiles(await fixture());
  await page.frameLocator('iframe').locator('.page[data-loaded=true] canvas').first().waitFor();
  const dialog = page.locator('#textReader'), article = dialog.locator('article:not([aria-busy])');
  async function open() {
    await press(page.locator('#toolsButton'));
    await press(page.locator('#readText'));
    await article.waitFor();
  }
  async function fits() {
    const problems = await dialog.evaluate(d => {
      const failures = [];
      for (const el of [d,d.querySelector('article'),...d.querySelectorAll('button')]) {
        const r = el.getBoundingClientRect();
        if (r.x < -1 || r.right > innerWidth+1 || r.y < -1 || r.bottom > innerHeight+1 ||
            el.scrollWidth > el.clientWidth+1 || r.width < 44 || r.height < 44) {
          failures.push([el.id || el.tagName,r.toJSON(),el.scrollWidth,el.clientWidth]);
        }
      }
      return failures;
    });
    assert.deepEqual(problems,[]);
  }
  await open();
  assert.equal(await article.locator('h3').innerText(),'Il sentiero del lago');
  assert.deepEqual((await article.locator('p').allTextContents()).slice(0,4),[
    'Dal paese si sale attraverso il bosco fino al primo belvedere.',
    'Dopo il ponte, il sentiero costeggia la riva del lago e prosegue verso il rifugio.',
    '1. Seguire i segni rossi.', '2. Tenere la destra al bivio.'
  ]);
  assert.equal(await article.locator('b').count(),0);
  await fits();
  const flow = dialog.locator('#flowText');
  await press(flow);
  assert.match(await article.textContent(),/bosco\nfino/);
  await press(flow);
  assert.equal(await flow.getAttribute('aria-pressed'),'true');
  await article.evaluate(el => {el.scrollTop = (el.scrollHeight-el.clientHeight)/2;});
  const bigger = dialog.locator('#largerText');
  await press(bigger);
  const font = () => article.evaluate(el => getComputedStyle(el).fontSize);
  assert.equal(await font(),'22px');
  assert.ok(await article.evaluate(el => el.scrollTop > 0));
  if (phone) await page.setViewportSize({width:640,height:320});
  await fits();
  await press(dialog.locator('#leaveText'));
  await open();
  assert.equal(await font(),'22px');
  await press(dialog.locator('#smallerText'));
  assert.equal(await font(),'20px');
  await press(dialog.locator('#nextText'));
  await article.getByText(/Passaggio a sinistra/).first().waitFor();
  const columns = await article.innerText();
  assert.match(columns,/sinistra 4\s+Passaggio a destra 1/);
  await press(dialog.locator('#nextText'));
  await article.getByText(/Potrebbe essere una scansione/).waitFor();
  assert.ok(await flow.isDisabled());
  await press(dialog.locator('#previousText'));
  await article.getByText(/Passaggio a destra/).first().waitFor();
  assert.equal(await article.evaluate(el => el.scrollTop),0);
  await page.keyboard.press('Escape');
  await page.locator('#toolsButton:focus').waitFor();
},{phone:true});
