// node serve.mjs [port]: the page on this computer, with the same safety rules it has online.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
const rules = Object.fromEntries([...(await readFile(new URL('customHttp.yml', import.meta.url), 'utf8')).matchAll(/key: (\S+)\n\s+value: "?([^"\n]+)"?/g)].map((m) => [m[1], m[2]]));
delete rules['Strict-Transport-Security'];
delete rules['Cache-Control'];
const types = { html: 'text/html', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml', webp: 'image/webp', png: 'image/png', ico: 'image/x-icon', woff2: 'font/woff2' };
const port = +process.argv[2] || 8080;
createServer(async (q, s) => {
  const path = new URL(q.url, 'http://x').pathname.replace(/\/$/, '/index.html');
  try { const body = await readFile(new URL(`.${path}`, import.meta.url)); s.writeHead(200, { ...rules, 'Content-Type': types[path.split('.').pop()] || 'application/octet-stream' }).end(body); } catch { s.writeHead(404).end(); }
}).listen(port, '127.0.0.1', () => console.log(`http://localhost:${port}`));
