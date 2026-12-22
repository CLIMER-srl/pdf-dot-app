const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs');
const {resource} = require('./static.cjs');
const server = http.createServer((req,res) => {
  const item = resource(path.join(__dirname,'dist'), 'http://localhost' + req.url);
  if (!item || req.method !== 'GET') { res.writeHead(404).end(); return; }
  res.writeHead(200,{'Content-Type':item.type,'Cache-Control':'no-cache','X-Content-Type-Options':'nosniff'});
  fs.createReadStream(item.file).pipe(res);
});
if (require.main === module) {
  server.listen(Number(process.env.PORT || 4173),'127.0.0.1',() => console.log('PDF Reader: http://127.0.0.1:' + server.address().port));
}
module.exports = server;
