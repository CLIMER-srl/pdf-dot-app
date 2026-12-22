const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {version} = require('../../package.json');

const targets = {
  'windows-x64': ['-setup.exe', '-portable.zip'],
  'windows-x86': ['-setup.exe', '-portable.zip'],
  'windows-arm64': ['-setup.exe', '-portable.zip'],
  'linux-x64': ['.AppImage', '.deb', '.rpm'],
  'linux-arm64': ['.AppImage', '.deb', '.rpm'],
  'macos-universal': ['.dmg'],
};

function files(target) {
  if (!Object.hasOwn(targets, target)) throw Error('Target non valido ' + target);
  return targets[target].map(extension => 'PDF-Reader-' + version + '-' + target + extension);
}

async function manifest(dir, target) {
  const lines = [];
  for (const name of files(target)) {
    const file = path.join(dir,name);
    const stat = await fs.promises.lstat(file);
    if (!stat.isFile() || !stat.size) throw Error('Pacchetto non valido ' + name);
    const hash = createHash('sha256');
    for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
    lines.push(hash.digest('hex') + '  ' + name + '\n');
  }
  return lines.join('');
}

async function verify(dir) {
  const sums = [];
  for (const target of Object.keys(targets)) {
    const digest = await manifest(dir,target);
    if (digest !== fs.readFileSync(path.join(dir,'SHA256SUMS-' + target),'utf8')) {
      throw Error('Checksum non valido per ' + target);
    }
    sums.push(digest);
  }
  return sums.join('');
}

if (require.main === module) {
  const dir = path.resolve(process.argv[2]);
  verify(dir).then(content => fs.writeFileSync(path.join(dir,'SHA256SUMS'),content,{flag:'wx'}));
}
module.exports = {targets, files, manifest, verify};
