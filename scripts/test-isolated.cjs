// Run a snapshot without rebuilding another developer's dist or release.
// Example: node scripts/test-isolated.cjs --windows tests/document-tools.test.cjs
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync, spawn } = require('node:child_process');
const net = require('node:net');

const root = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const desktopOnly = args.includes('--windows-only');
const windows = desktopOnly || args.includes('--windows');
const tests = args.filter(arg => !['--windows','--windows-only'].includes(arg));
if (!tests.length || tests.some(file => !/^tests\/[\w-]+\.test\.cjs$/.test(file))) {
  throw Error('Specifica almeno un file tests/nome.test.cjs');
}
const output = path.join(root,'outputs');
fs.mkdirSync(output,{recursive:true});
const cwd = fs.mkdtempSync(path.join(output,'test-'));
const env = {
  ...process.env,
  PLAYWRIGHT_BROWSERS_PATH:process.env.PLAYWRIGHT_BROWSERS_PATH || path.join(root,'.browsers'),
  PDF_TEST_DESKTOP:windows ? '1' : '',
  PDF_TEST_BACKGROUND:'1',
};
const node = (...params) => execFileSync(process.execPath,params,{cwd,env,stdio:'inherit'});
// A hung Playwright teardown can outlive node:test's timeout. Keep the
// remaining files runnable and print each file's diagnostics immediately.
function checkFile(file) {
  const windowsHost = process.platform === 'win32';
  const args = ['--test','--test-reporter=spec',
    ...(desktopOnly ? ['--test-name-pattern=windows|Windows'] : []),file];
  return new Promise((resolve,reject) => {
    const child = spawn(process.execPath,args,{
      cwd,env,windowsHide:true,detached:!windowsHost,stdio:['ignore','pipe','pipe']
    });
    let expired = false;
    const timer = setTimeout(() => {
      if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
      expired = true;
      console.error(file + ' bloccato da 400 secondi. Interrompo la singola prova.');
      try {
        if (windowsHost) {
          execFileSync('taskkill',['/T','/F','/PID',String(child.pid)],{windowsHide:true});
        } else {
          process.kill(-child.pid,'SIGKILL');
        }
      } catch (error) {
        if (child.kill('SIGKILL')) console.error(error.message);
      }
    },400000);
    for (const stream of ['stdout','stderr']) {
      child[stream].on('data',data => {
        if (!expired) timer.refresh();
        process[stream].write(data);
      });
    }
    child.once('error',error => { clearTimeout(timer); reject(error); });
    child.once('exit',() => clearTimeout(timer));
    child.once('close',code => resolve(!expired && code === 0));
  });
}
async function run() {
try {
  for (const file of ['build.cjs','package.json','desktop.cjs','preload.cjs','serve.cjs','updates.cjs',
    'static.cjs','tests','web','node_modules/pdf-lib','node_modules/fflate']) {
    fs.cpSync(path.join(root,file),path.join(cwd,file),{recursive:true});
  }
  node('build.cjs',...(windows ? ['--windows'] : []));
  // Older suites spawn serve.cjs and expect a known port. Reserve an OS-selected
  // free port for this serial run instead of using the shared 9417–9428 defaults.
  const vars = tests.flatMap(file =>
    fs.readFileSync(path.join(cwd,file),'utf8').match(/PDF_(?:[A-Z]+_)?TEST_PORT\b/g) || []);
  if (vars.length) {
    const probe = net.createServer();
    await new Promise((ok,fail) => probe.once('error',fail).listen(0,'127.0.0.1',ok));
    for (const key of vars) env[key] ||= String(probe.address().port);
    await new Promise(resolve=>probe.close(resolve));
  }
  for (const file of tests) {
    if (!await checkFile(file)) process.exitCode = 1;
  }
} catch (error) {
  if (!error.status) throw error;
  process.exitCode = error.status;
} finally {
  // A stuck browser can keep the folder in use. Report it without hiding the
  // result of the tests.
  try { fs.rmSync(cwd,{recursive:true,force:true,maxRetries:5}); }
  catch (error) { console.error('Cartella di prova non eliminata: ' + cwd + ' (' + error.code + ')'); }
}
}
run().catch(error => { console.error(error); process.exitCode = 1; });
