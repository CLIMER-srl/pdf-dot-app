const fs = require('node:fs');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const {build, Platform, Arch} = require('electron-builder');
const {name, version, main} = require('../../package.json');
const {files, manifest} = require('./artifacts.cjs');

const root = path.resolve(__dirname, '../..');
const platform = process.platform;
const targets = {
  win32: [Platform.WINDOWS, ['x64', 'x86', 'arm64'], ['nsis']],
  darwin: [Platform.MAC, ['universal'], ['dmg']],
  linux: [Platform.LINUX, ['x64', 'arm64'], ['AppImage', 'deb', 'rpm']],
};
const [os, arches, formats] = targets[platform] || [];
const args = process.argv.slice(2).filter(arg => arg !== '--smoke');
const arch = args[0] || (platform === 'darwin' ? 'universal' : process.arch);
if (!arches?.includes(arch) || args.length > 1) throw Error('Target non valido per ' + platform);
const type = arch === 'x86' ? 'ia32' : arch;
const label = {win32:'windows', darwin:'macos', linux:'linux'}[platform];
const base = `PDF-Reader-${version}-${label}-${arch}`;
const target = label + '-' + arch;
const output = path.join(root, 'outputs', 'desktop', target);
const cache = path.join(root, '.electron-cache');
process.env.ELECTRON_BUILDER_CACHE ||= path.join(cache, 'builder');
process.env.ELECTRON_BUILDER_COMPRESSION_LEVEL ||= '3';
process.env.CSC_IDENTITY_AUTO_DISCOVERY = 'false';

// Electron 44+ no longer ships ia32. Keep its separate runtime out of the web app.
const runtime = arch === 'x86' ? 'electron-x86' : 'electron';
const electronVersion = require(runtime + '/package.json').version;
const checksums = require(runtime + '/checksums.json');
fs.mkdirSync(cache, {recursive:true});
fs.writeFileSync(path.join(cache, 'SHASUMS256.txt-' + electronVersion),
  Object.entries(checksums).map(([file, sha]) => sha + '  ' + file + '\n').join(''));

function headerOf(file) {
  const fd = fs.openSync(file,'r');
  const bytes = Buffer.alloc(4096);
  try { fs.readSync(fd,bytes); } finally { fs.closeSync(fd); }
  return bytes;
}

function stage(dir) {
  // Use the ordinary build in an empty directory so stale dist files and
  // developer profiles can never enter the package.
  for (const file of ['build.cjs', 'web', 'node_modules/pdf-lib', 'node_modules/fflate']) {
    fs.cpSync(path.join(root, file), path.join(dir, file), {recursive:true});
  }
  execFileSync(process.execPath, ['build.cjs'], {cwd:dir, stdio:'inherit'});
  const projectDir = path.join(dir, 'app');
  fs.mkdirSync(projectDir);
  fs.renameSync(path.join(dir, 'dist'), path.join(projectDir, 'dist'));
  for (const file of [main, 'preload.cjs', 'static.cjs','updates.cjs']) {
    fs.copyFileSync(path.join(root, file), path.join(projectDir, file));
  }
  fs.writeFileSync(path.join(projectDir, 'package.json'), JSON.stringify({
    name, version, main, productName:'PDF Reader', description:'Lettore PDF offline',
    desktopName:name + '.desktop',
    author:'CLIMER-srl', homepage:'https://github.com/CLIMER-srl/pdf-dot-app',
  }));
  return projectDir;
}

async function pack(dir) {
  const out = path.join(dir, 'out');
  let unpacked;
  await build({
    projectDir:stage(dir),
    targets:os.createTarget(formats, Arch[type]),
    publish:'never',
    config:{
      appId:'srl.climer.pdfreader',
      icon:path.join(root,'web','reader-icon.svg'),
      directories:{output:out},
      electronVersion, electronDownload:{cache},
      npmRebuild:false,
      artifactName:base + '.${ext}',
      afterPack:({appOutDir}) => { unpacked = appOutDir; },
      win:{signExecutable:false},
      nsis:{
        artifactName:base + '-setup.exe', oneClick:true, perMachine:false,
        runAfterFinish:false, differentialPackage:false, packElevateHelper:false,
        include:path.join(__dirname, 'open-with.nsh'),
      },
      mac:{
        identity:'-', category:'public.app-category.productivity',
        fileAssociations:[{ext:'pdf', name:'PDF', role:'Viewer', rank:'Alternate'}],
      },
      linux:{
        executableName:name, category:'Office', maintainer:'CLIMER-srl',
        mimeTypes:['application/pdf'], executableArgs:[], syncDesktopName:true,
      },
      rpm:{compression:'gzip'},
    },
  });
  let executable;
  if (platform === 'win32') {
    const pe = headerOf(path.join(unpacked,'PDF Reader.exe'));
    const header = pe.readUInt32LE(60);
    if (pe.readUInt32LE(header) !== 0x4550 ||
        pe.readUInt16LE(header+4) !== {x64:0x8664,ia32:0x14c,arm64:0xaa64}[type]) {
      throw Error('Architettura Windows non valida per ' + target);
    }
    // The marker is added only after NSIS has closed its installer payload.
    fs.writeFileSync(path.join(unpacked, 'resources', 'portable.txt'), 'PDF Reader portable\n');
    const zip = path.join(out, base + '-portable.zip');
    execFileSync('tar.exe', ['-a', '-cf', zip, '-C', unpacked, '.']);
    if (process.argv.includes('--smoke')) {
      const portable = path.join(dir,'portable');
      fs.mkdirSync(portable);
      execFileSync('tar.exe', ['-xf', zip, '-C', portable]);
      executable = path.join(portable, 'PDF Reader.exe');
    }
  } else if (platform === 'darwin') {
    executable = path.join(unpacked, 'PDF Reader.app/Contents/MacOS/PDF Reader');
    execFileSync('lipo', [executable, '-verify_arch', 'x86_64', 'arm64']);
  } else {
    {
      const [deb, rpm] = arch === 'arm64' ? ['arm64','aarch64'] : ['amd64','x86_64'];
      const read = (tool,args) => execFileSync(tool,args,{cwd:out, encoding:'utf8'}).trim();
      if (read('dpkg-deb',['-f',base+'.deb','Architecture']) !== deb ||
          read('rpm',['-qp','--queryformat','%{ARCH}',base+'.rpm']) !== rpm) {
        throw Error('Architettura Linux non valida per ' + target);
      }
      const expected = arch === 'arm64' ? 183 : 62;
      for (const file of [path.join(unpacked,name),path.join(out,base+'.AppImage')]) {
        const elf = headerOf(file);
        if (elf.readUInt32BE(0) !== 0x7f454c46 || elf[4] !== 2 || elf.readUInt16LE(18) !== expected)
          throw Error('Architettura ELF non valida per ' + file);
      }
    }
    if (process.argv.includes('--smoke')) {
      execFileSync(path.join(out,base+'.AppImage'),['--appimage-extract'],{cwd:dir,stdio:'ignore'});
      executable = path.join(dir,'squashfs-root',name);
    }
  }
  if (process.argv.includes('--smoke')) {
    execFileSync(process.execPath, [path.join(__dirname,'smoke.cjs'), executable, type, electronVersion],
      {stdio:'inherit', cwd:dir, timeout:90000});
  }
  for (const file of files(target)) {
    fs.copyFileSync(path.join(out, file), path.join(output, file));
    console.log(path.join(output, file));
  }
  fs.writeFileSync(path.join(output,'SHA256SUMS-' + target), await manifest(output,target));
}

fs.mkdirSync(output, {recursive:true});
const dir = fs.mkdtempSync(path.join(root, 'outputs', 'build-'));
pack(dir).finally(() => fs.rmSync(dir, {recursive:true, force:true, maxRetries:4}));
