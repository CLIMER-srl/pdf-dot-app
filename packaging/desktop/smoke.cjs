const assert = require('node:assert/strict');
const path = require('node:path');
const { _electron } = require('playwright-core');
const { PDFDocument } = require('pdf-lib');
const fs = require('node:fs/promises');

async function smoke(executablePath, arch, version) {
  const pdf = await PDFDocument.create();
  pdf.addPage().drawText('PDF Reader');
  const file = path.resolve('desktop check.pdf');
  await fs.writeFile(file, await pdf.save());
  const args = [file];
  if (process.platform !== 'win32') args.unshift('--user-data-dir=' + path.resolve('profile'));
  const reader = await _electron.launch({executablePath, args, env:{...process.env,PDF_TEST_BACKGROUND:'1'}, timeout:30000});
  try {
    const info = await reader.evaluate(({app}) => ({
      packaged:app.isPackaged, profile:app.getPath('userData'), version:app.getVersion(),
      arch:process.arch, electron:process.versions.electron,
    }));
    assert.equal(info.packaged, true);
    assert.equal(info.version, require('../../package.json').version);
    assert.equal(info.arch, arch === 'universal' ? process.arch : arch);
    assert.equal(info.electron, version);
    if (process.platform === 'win32') {
      assert.equal(info.profile, path.join(path.dirname(executablePath), 'Data'));
    }
    const page = await reader.firstWindow();
    assert.equal(await reader.evaluate(({BrowserWindow}) =>
      BrowserWindow.getAllWindows().some(win => win.isVisible() || win.isFocused())), false);
    await page.frameLocator('iframe[title="desktop check.pdf"]')
      .locator('.page[data-loaded="true"] canvas').first().waitFor({timeout:30000});
    assert.equal(page.url(), 'reader://local/');
    console.log('PDF aperto nella build ' + info.arch + ' con Electron ' + info.electron);
  } finally {
    await reader.close();
  }
}
smoke(...process.argv.slice(2));
