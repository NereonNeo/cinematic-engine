// Локальный сервер: статика, сохранение фильма и канала, загрузка моделей. Слушает только этот компьютер.
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const ROOT = path.dirname(fileURLToPath(import.meta.url));
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.glsl': 'text/plain', '.glb': 'model/gltf-binary', '.png': 'image/png', '.jpg': 'image/jpeg', '.ttf': 'font/ttf', '.wasm': 'application/wasm', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4' };
const SAVE = /^(films\/[\w-]+\/film|channels\/[\w-]+\/channel)\.json$/, UP = /^assets\/models\/[\w.-]+\.glb$/;
const body = q => new Promise((ok, no) => { const c = []; let n = 0; q.on('data', d => { n += d.length; if (n > 3e8) { no(new Error('файл слишком большой')); q.destroy(); } c.push(d); }); q.on('end', () => ok(Buffer.concat(c))); q.on('error', no); });
export function start(port = 0) {
  const s = http.createServer(async (q, r) => {
    const end = (c, t = '') => { r.writeHead(c, { 'content-type': 'text/plain; charset=utf-8' }); r.end(t); };
    try {
      const host = `127.0.0.1:${s.address().port}`, u = new URL(q.url, 'http://x'), rel = decodeURIComponent(u.pathname).replace(/^\/+/, '') || 'index.html';
      if (q.headers.host !== host && q.headers.host !== host.replace('127.0.0.1', 'localhost')) return end(403);
      if (q.method === 'PUT') {
        if (q.headers.origin && !q.headers.origin.endsWith('//' + q.headers.host)) return end(403); if (!SAVE.test(rel) && !UP.test(rel)) return end(403, 'сюда писать нельзя');
        const b = await body(q), f = path.join(ROOT, rel); if (SAVE.test(rel)) JSON.parse(b); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f + '.tmp', b); fs.renameSync(f + '.tmp', f); return end(200, 'ok');
      }
      const f = path.resolve(ROOT, rel); if (!f.startsWith(ROOT + path.sep) || rel.split('/').some(p => p.startsWith('.')) || !fs.existsSync(f) || !fs.statSync(f).isFile()) return end(404);
      r.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-store' }); fs.createReadStream(f).pipe(r);
    } catch (e) { end(500, String(e.message)); }
  });
  return new Promise(ok => s.listen(port, '127.0.0.1', () => ok({ server: s, url: `http://127.0.0.1:${s.address().port}/`, root: ROOT })));
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) start(+process.env.PORT || 5180).then(s => console.log('Редактор: ' + s.url));
