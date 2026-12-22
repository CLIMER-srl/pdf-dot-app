const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');

// Validate a package the user downloaded. Never execute it or open a URL
// supplied by a package. A digest checks integrity, not the publisher.
async function inspectPackage(file,current,platform=process.platform,arch=process.arch) {
  const name = path.basename(file);
  const match = /^PDF-Reader-((?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8}))-(.+)$/.exec(name);
  if (!match) return {state:'invalid'};
  const version = match[1];
  const target = arch === 'ia32' ? 'x86' : arch;
  const types = {
    win32: ['-setup.exe','-portable.zip'].map(s=>'windows-'+target+s),
    darwin:['macos-universal.dmg'],
    linux:['.deb','.rpm','.AppImage'].map(s=>'linux-'+target+s)
  };
  if (!types[platform]?.includes(match[2])) return {state:'incompatible'};
  const compare = current.split('.').map(Number);
  const delta = version.split('.').map((part,i)=>Number(part)-compare[i]).find(n=>n!==0);
  if (!(delta>0)) return {state:'older',version};
  const sums = path.join(path.dirname(file),'SHA256SUMS');
  const regular = async file => {
    const stat = await fs.promises.lstat(file);
    return stat.isFile() && stat.size;
  };
  if (!await regular(file)) return {state:'invalid'};
  const size = await regular(sums).catch(()=>0);
  if (!size || size>65536) return {state:'missing'};
  const entries = (await fs.promises.readFile(sums,'utf8')).split(/\r?\n/)
    .filter(line=>line.slice(64)==='  '+name);
  if (entries.length!==1) return {state:'missing'};
  const hash = createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  if (hash.digest('hex')!==entries[0].slice(0,64)) return {state:'damaged'};
  return {state:'verified',version,name};
}
module.exports = {inspectPackage};
