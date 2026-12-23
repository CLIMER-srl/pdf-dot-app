const {test} = require('node:test');
const assert = require('node:assert/strict');
const {spawn} = require('node:child_process');
const {lockSystemClipboard} = require('./system-clipboard.cjs');

// Prova solo il blocco tra processi: non legge e non scrive gli appunti.
test('Blocco degli appunti dopo un processo terminato',{timeout:60000,skip:process.platform !== 'win32' && 'solo Windows'},async t => {
  const holder = spawn(process.execPath,['-e',
    'require(process.argv[1]).lockSystemClipboard().then(() => { process.stdout.write("bloccato"); setInterval(() => {},1000); })',
    require.resolve('./system-clipboard.cjs')],{stdio:['ignore','pipe','inherit'],windowsHide:true});
  t.after(() => holder.kill());
  await new Promise(resolve => holder.stdout.once('data',resolve));
  await assert.rejects(lockSystemClipboard(300),/restano in uso/);
  // Due prove in attesa: arrestato il primo processo, una sola prende il blocco.
  let owners = 0;
  const wait = async () => {
    const release = await lockSystemClipboard();
    assert.equal(++owners,1);
    await new Promise(resolve => setImmediate(resolve));
    owners--;
    await release();
  };
  const waiting = [wait(),wait(),wait()];
  holder.kill('SIGKILL');
  await Promise.all(waiting);
});
