// Stage Android resources without reading or overwriting a running web or Windows build.
const fs = require('node:fs');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const root = path.resolve(__dirname,'..');
const output = path.join(root,'outputs');
fs.mkdirSync(output,{recursive:true});
const cwd = fs.mkdtempSync(path.join(output,'android-build-'));
const args = process.argv.slice(2);
for (const option of ['--sdk','--bundletool']) {
  const i = args.indexOf(option);
  if (i !== -1) args[i+1] = path.resolve(args[i+1]);
}
const run = (binary,params) => execFileSync(binary,params,{cwd,stdio:'inherit'});
try {
  for (const entry of ['web','build.cjs','node_modules/pdf-lib','node_modules/fflate','packaging/android/reader']) {
    fs.cpSync(path.join(root,entry),path.join(cwd,entry),{recursive:true});
  }
  run(process.execPath,['build.cjs']);
  run(process.platform === 'win32' ? 'python' : 'python3',
      ['packaging/android/reader/build.py',...args,'--out',path.join(output,'android')]);
} finally {
  fs.rmSync(cwd,{recursive:true,force:true,maxRetries:4});
}
