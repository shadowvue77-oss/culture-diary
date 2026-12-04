// Local server: node dev.js  →  http://localhost:3000/?join=local
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import handler from './lib/app.js';
const root = path.join(path.dirname(new URL(import.meta.url).pathname), 'public');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const port = process.env.PORT || 3000;
http.createServer((req, res) => {
  const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p.startsWith('/api/') || p.startsWith('/cal/')) return handler(req, res);
  let f = path.join(root, p === '/' ? 'index.html' : p);
  if (!f.startsWith(root) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(root, 'index.html');
  res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
}).listen(port, () => console.log(`Culture diary on http://localhost:${port}/?join=${process.env.INVITE_CODE || 'local'}`));
