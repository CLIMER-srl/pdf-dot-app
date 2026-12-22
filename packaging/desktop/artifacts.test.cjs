const {test} = require('node:test');
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {execFileSync} = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const {tmpdir} = require('node:os');
const {targets, files, manifest, verify} = require('./artifacts.cjs');
const {version} = require('../../package.json');

test('Release desktop con 13 pacchetti, checksum e rilevamento guasti', async t => {
  const dir = fs.mkdtempSync(path.join(tmpdir(),'reader-packages-'));
  t.after(() => fs.rmSync(dir,{recursive:true,force:true}));
  const prefix = 'PDF-Reader-' + version + '-';
  const expected = [
    ...['x64','x86','arm64'].flatMap(a => ['windows-'+a+'-setup.exe','windows-'+a+'-portable.zip']),
    ...['x64','arm64'].flatMap(a => ['AppImage','deb','rpm'].map(ext => 'linux-'+a+'.'+ext)),
    'macos-universal.dmg',
  ].map(name => prefix + name);
  assert.deepEqual(Object.keys(targets).flatMap(files),expected);
  for (const name of expected) fs.writeFileSync(path.join(dir,name),name);
  for (const target of Object.keys(targets)) {
    fs.writeFileSync(path.join(dir,'SHA256SUMS-' + target),await manifest(dir,target));
  }
  const checksums = expected.map(name => createHash('sha256').update(name).digest('hex') + '  ' + name + '\n');
  assert.equal(await verify(dir),checksums.join(''));
  // The publish job runs on Ubuntu. Exercise its independent verification
  // against the same manifest, without credentials or network access.
  const check = (tag = 'v' + version) => execFileSync('bash',
    [path.resolve(__dirname, 'check-release.sh'), tag], {cwd:dir,stdio:'pipe'});
  if (process.platform === 'linux') {
    fs.writeFileSync(path.join(dir,'SHA256SUMS'),checksums.join(''));
    check();
    assert.throws(() => check('main'));
    assert.throws(() => check('v0.0.999'));
    fs.appendFileSync(path.join(dir,'SHA256SUMS'),'unexpected\n');
    assert.throws(() => check());
    fs.writeFileSync(path.join(dir,'SHA256SUMS'),checksums.join(''));
  }
  const dmg = path.join(dir,expected.at(-1));
  fs.appendFileSync(dmg,'changed');
  if (process.platform === 'linux') assert.throws(() => check());
  await assert.rejects(verify(dir),/Checksum/);
  fs.truncateSync(dmg,0);
  await assert.rejects(verify(dir),/Pacchetto/);
  fs.unlinkSync(dmg);
  if (process.platform === 'linux') assert.throws(() => check());
  await assert.rejects(verify(dir),{code:'ENOENT'});
});
