const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const dist = path.join(__dirname,'dist');
fs.mkdirSync(dist,{recursive:true});
fs.cpSync('web',dist,{recursive:true,filter:file => !file.endsWith('.map')});
fs.copyFileSync('node_modules/pdf-lib/dist/pdf-lib.min.js',path.join(dist,'vendor/pdf-lib.min.js'));
fs.copyFileSync('node_modules/pdf-lib/LICENSE.md',path.join(dist,'vendor/pdf-lib-LICENSE.md'));
fs.copyFileSync('node_modules/fflate/esm/browser.js',path.join(dist,'vendor/fflate.js'));
fs.copyFileSync('node_modules/fflate/LICENSE',path.join(dist,'vendor/fflate-LICENSE'));
const files = fs.readdirSync(dist,{recursive:true,withFileTypes:true}).filter(entry => entry.isFile() && entry.name !== 'sw.js')
  .map(entry => path.relative(dist,path.join(entry.parentPath,entry.name)).split(path.sep).join('/')).sort();
const hash = crypto.createHash('sha256');
for (const file of files) hash.update(file).update(fs.readFileSync(path.join(dist,file)));
const id = 'pdf-reader-' + hash.digest('hex').slice(0,16);
fs.writeFileSync(path.join(dist,'sw.js'), `const cacheName = ${JSON.stringify(id)} + ':' + self.registration.scope;
const assets = ${JSON.stringify(files)};
self.addEventListener('install', event => event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(assets))));
self.addEventListener('activate', event => event.waitUntil((async () => {
  for (const key of await caches.keys()) if (key !== cacheName && key.startsWith('pdf-reader-') && key.endsWith(':'+self.registration.scope)) await caches.delete(key);
  await self.clients.claim();
})()));
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET' || !event.request.url.startsWith(self.registration.scope)) return;
  event.respondWith((async () => {
    const url = new URL(event.request.url);
    if (url.pathname.endsWith('/')) url.pathname += 'index.html';
    const hit = await (await caches.open(cacheName)).match(url.href,{ignoreSearch:true});
    return hit || fetch(event.request);
  })());
});`);
if (process.argv.includes('--windows')) {
  if (process.platform !== 'win32') throw Error('Eseguire la build Windows su Windows.');
  const out = path.join('release','PDF Reader-win-' + process.arch);
  fs.cpSync(path.dirname(require('electron')),out,{recursive:true});
  fs.renameSync(path.join(out,'electron.exe'),path.join(out,'PDF Reader.exe'));
  const pkg = path.join(out,'resources','app');
  fs.mkdirSync(pkg,{recursive:true});
  for (const file of ['package.json','desktop.cjs','static.cjs','preload.cjs','updates.cjs']) fs.copyFileSync(file,path.join(pkg,file));
  fs.cpSync(dist,path.join(pkg,'dist'),{recursive:true});
  console.log(path.resolve(out,'PDF Reader.exe'));
}
