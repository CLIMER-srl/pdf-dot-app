// Browser-side check of Android's private port, with every asset served from
// disk. This exercises the full viewer and the Blob export used in both shells.
const path = require('node:path');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { PDFDocument } = require('pdf-lib');
const { resource } = require('../static.cjs');
const root = path.resolve(__dirname, '..');
process.env.PLAYWRIGHT_BROWSERS_PATH ||= path.join(root, '.browsers');
const { chromium, webkit } = require('playwright-core');
const origin = 'https://appassets.androidplatform.net';

for (const engine of [chromium, webkit]) test(engine.name() + ' offline mobile document channel', async () => {
  const browser = await engine.launch(engine === chromium ? {channel:'chrome'} : {});
  try {
    const page = await browser.newPage({viewport:{width:390,height:844}, hasTouch:true});
    const external = [];
    await page.route(/^https?:/, route => {
      const url = route.request().url();
      if (new URL(url).origin !== origin) {
        external.push(url);
        return route.abort();
      }
      const item = resource(path.join(root, 'dist'), url);
      return item ? route.fulfill({path:item.file,contentType:item.type}) : route.fulfill({status:404});
    });
    const pdf = await PDFDocument.create();
    const sheet = pdf.addPage([300,400]);
    sheet.drawText('Offline');
    pdf.getForm().createTextField('city').addToPage(sheet,{x:20,y:80,width:200,height:28});
    const data = Buffer.from(await pdf.save());
    await page.goto(origin + '/index.html');
    await page.evaluate(bytes => {
      const channel = new MessageChannel();
      const host = channel.port1;
      window.copies = [];
      window.shares = [];
      let copy;
      host.onmessage = ({ data }) => {
        if (data === 'ready') {
          host.postMessage(JSON.stringify({type:'start',name:'È prova'}));
          host.postMessage(JSON.stringify({type:'chunk',data:bytes}));
        } else if (data === 'ack') {
          host.postMessage(JSON.stringify({type:'end'}));
        } else {
          const message = JSON.parse(data);
          if (message.type === 'start') copy = {name:message.name,bytes:''};
          if (message.type === 'chunk') copy.bytes += atob(message.data);
          if (message.type === 'end') window.copies.push([copy.name,btoa(copy.bytes)]);
          if (message.type === 'share') window.shares.push([copy.name,btoa(copy.bytes)]);
          host.postMessage(JSON.stringify({type:'reply',ok:true}));
        }
      };
      window.dispatchEvent(new MessageEvent('message',{data:'reader',ports:[channel.port2]}));
    }, data.toString('base64'));
    await page.frameLocator('iframe[title="È prova.pdf"]').locator('.page[data-loaded="true"] canvas')
      .first().waitFor({timeout:15000});
    await page.evaluate(() => document.querySelector('iframe').contentDocument.querySelector('#downloadButton').click());
    await page.waitForFunction(() => window.copies.length === 1, null, {timeout:10000});
    assert.deepEqual(await page.evaluate(() => window.copies[0]), ['È prova.pdf',data.toString('base64')]);
    await page.evaluate(() => {
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob([new Uint8Array(100000).fill(42)]));
      link.download = 'parti.zip';
      link.click();
    });
    await page.waitForFunction(() => window.copies.length === 2, null, {timeout:10000});
    assert.deepEqual(await page.evaluate(() => window.copies[1]), ['parti.zip',Buffer.alloc(100000,42).toString('base64')]);
    const frame = page.frameLocator('iframe[title="È prova.pdf"]');
    const field = frame.locator('input[name=city]');
    await field.fill('Forlì');
    await field.press('Tab');
    await page.locator('#toolsButton').tap();
    await page.locator('#shareDocument').tap();
    await page.waitForFunction(() => window.shares.length === 1, null, {timeout:10000});
    const [name, content] = await page.evaluate(() => window.shares[0]);
    assert.equal(name,'È prova.pdf');
    const shared = await PDFDocument.load(Buffer.from(content,'base64'));
    assert.equal(shared.getForm().getTextField('city').getText(),'Forlì');
    await page.locator('#toolsButton').tap();
    await page.locator('#saveCopy').tap();
    await page.waitForFunction(() => window.copies.length === 3, null, {timeout:10000});
    const [copyName, copyContent] = await page.evaluate(() => window.copies[2]);
    assert.equal(copyName,'È prova-copy.pdf');
    const saved = await PDFDocument.load(Buffer.from(copyContent,'base64'));
    assert.equal(saved.getForm().getTextField('city').getText(),'Forlì');
    assert.deepEqual(external, []);
  } finally { await browser.close(); }
});
