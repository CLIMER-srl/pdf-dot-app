const fs = require('node:fs');
const path = require('node:path');
const types = {html:'text/html',css:'text/css',js:'text/javascript',mjs:'text/javascript',wasm:'application/wasm',svg:'image/svg+xml',json:'application/json',pdf:'application/pdf',png:'image/png',ftl:'text/plain',woff2:'font/woff2'};
types.webmanifest = 'application/manifest+json';
function resource(root, url) {
  let pathname;
  try { pathname = decodeURIComponent(new URL(url).pathname); } catch { return; }
  const file = path.resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
  if (!file.startsWith(root + path.sep) || !fs.statSync(file,{throwIfNoEntry:false})?.isFile()) return;
  return {file,type:types[path.extname(file).slice(1)] || 'application/octet-stream'};
}
module.exports = {resource};
