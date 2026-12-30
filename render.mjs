// node render.mjs films/demo/film.json --still 1,5.5,9 | --sheet 18 | --test | --video out/demo.mp4
// общие: --scale 0.5  --sub 4 (подкадры для смаза)  --workers 2  --from 0 --to 10  --mbps 16
import fs from 'node:fs'; import path from 'node:path'; import { spawnSync } from 'node:child_process'; import puppeteer from 'puppeteer-core'; import { start } from './server.mjs';
const [film, ...rest] = process.argv.slice(2), A = {}; rest.forEach((x, i) => { if (x.startsWith('--')) A[x.slice(2)] = rest[i + 1]?.startsWith('--') || rest[i + 1] === undefined ? true : rest[i + 1]; });
const mac = process.platform === 'darwin', { url, root, server } = await start(), chrome = process.env.CHROME || (mac ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : 'google-chrome');
const problems = []; fs.mkdirSync(path.join(root, 'out'), { recursive: true });
async function open() {
  const b = await puppeteer.launch({ executablePath: chrome, headless: true, protocolTimeout: 36e5, args: ['--no-first-run', '--ignore-gpu-blocklist', ...(mac ? ['--use-angle=metal'] : [])] }), p = await b.newPage();
  p.on('console', m => { if (/willReadFrequently/.test(m.text())) return; if (['error', 'warn', 'warning'].includes(m.type())) { problems.push(m.text()); console.log('[страница]', m.text().slice(0, 900)); } }); p.on('pageerror', e => { problems.push(e.message); console.log('[ошибка]', e.message.slice(0, 1500)); });
  await p.goto(url + 'headless.html'); await p.waitForFunction('window.Engine || window.failed', { timeout: 30000 }); await p.evaluate(async (f, o) => { window.cine = await new Engine(document.querySelector('canvas'), o).load(f); }, film, { scale: +A.scale || 1, sub: +A.sub || 1 }); return [b, p];
}
const ff = () => { if (process.env.FFMPEG) return process.env.FFMPEG; if (spawnSync('ffmpeg', ['-version']).status === 0) return 'ffmpeg'; const f = path.join(root, `node_modules/@ffmpeg-installer/${process.platform}-${process.arch}/ffmpeg` + (process.platform === 'win32' ? '.exe' : '')); if (fs.existsSync(f)) return f; throw new Error('нет ffmpeg: npm install или переменная FFMPEG'); };
const run = a => { const r = spawnSync(ff(), ['-v', 'error', '-y', ...a], { encoding: 'utf8', cwd: root }); if (r.status) throw new Error('ffmpeg: ' + r.stderr); };
const shot = (p, t, q = .9) => p.evaluate(async (t, q) => { const s = performance.now(); await cine.renderAt(t); return [cine.out.toDataURL('image/jpeg', q), performance.now() - s]; }, t, q);

// голос сводится отдельно, музыка и шумы приглушаются под него. Глубина в дБ для каждой шины: film.mix = { music: { duck: 10 }, sfx: { duck: 5 } }, 0 - не трогать
const DUCK = { music: 10, sfx: 5 };
function mix(F, total, out) {
  const L = F.audio || []; if (!L.length) return false; const n = L.map((a, i) => `[${i}:a]aresample=48000,aformat=channel_layouts=stereo,${a.fadeIn ? `afade=t=in:d=${a.fadeIn},` : ''}${a.fadeOut && a.dur ? `afade=t=out:st=${a.dur - a.fadeOut}:d=${a.fadeOut},` : ''}volume=${a.gain ?? 0}dB,adelay=${Math.round((a.at || 0) * 1000)}:all=1,apad=whole_dur=${total}[a${i}]`);
  const bus = r => L.map((a, i) => ((a.role || 'sfx') === r ? `[a${i}]` : '')).join(''), cnt = r => L.filter(a => (a.role || 'sfx') === r).length, B = [];
  for (const r of ['voice', 'music', 'sfx']) if (cnt(r)) { n.push(`${bus(r)}amix=inputs=${cnt(r)}:normalize=0[${r}]`); B.push(r); }
  const depth = r => F.mix?.[r]?.duck ?? DUCK[r], low = B.includes('voice') ? B.filter(r => r !== 'voice' && depth(r) > 0) : [];
  // управляющий сигнал - голос без пауз и выровненный, шина под ним сжимается почти до нуля и подмешивается к исходной: провал выходит заданной глубины и под громкий голос, и под тихий
  if (low.length) n.push(`[voice]asplit=2[voice1][key0]`, `[key0]agate=threshold=0.002:ratio=20:attack=5:release=300,volume=52dB,alimiter=limit=0.9:level=0,asplit=${low.length}${low.map(r => `[key_${r}]`).join('')}`, ...low.map(r => `[${r}][key_${r}]sidechaincompress=threshold=0.01:ratio=20:attack=40:release=500:mix=${(1 - 10 ** (-depth(r) / 20)).toFixed(4)}[${r}1]`));
  const m = B.map(r => (low.length && (r === 'voice' || low.includes(r)) ? `[${r}1]` : `[${r}]`)).join(''); n.push(`${m}amix=inputs=${B.length}:normalize=0,loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000,aformat=sample_fmts=s16:channel_layouts=stereo,atrim=0:${total}[o]`);
  run([...L.flatMap(a => ['-i', a.src]), '-filter_complex', n.join(';'), '-map', '[o]', out]); return true;
}

const temp = []; // временные файлы удаляются и при сбое
const t0 = Date.now(), sec = () => ((Date.now() - t0) / 1e3).toFixed(1); let code = 0;
try {
  if (A.video) {
    const ws = await Promise.all(Array.from({ length: +A.workers || 2 }, open)), P = ws[0][1], [total, fps] = await P.evaluate('[cine.total, cine.film.fps]'), a = Math.round((+A.from || 0) * fps), b = Math.round(Math.min(+A.to || total, total) * fps), S = 192, jobs = []; for (let i = a; i < b; i += S) jobs.push([i, Math.min(b, i + S)]);
    const F = JSON.parse(fs.readFileSync(path.join(root, film))), raw = path.join(root, `out/video_${process.pid}.h264`), wav = path.join(root, `out/mix_${process.pid}.wav`), parts = jobs.map((_, i) => path.join(root, `out/part_${process.pid}_${i}.h264`)); temp.push(raw, wav, ...parts); const snd = mix(F, total, wav); let k = 0, done = 0;
    await Promise.all(ws.map(async ([, p]) => { while (k < jobs.length) { const i = k++, [x, y] = jobs[i]; const s = await p.evaluate(async (x, y, m) => { const B = await cine.encode(x, y, m); return new Promise(r => { const f = new FileReader(); f.onload = () => r(f.result.split(',')[1]); f.readAsDataURL(B); }); }, x, y, (+A.mbps || 16) * 1e6); fs.writeFileSync(parts[i], Buffer.from(s, 'base64')); done += y - x; console.log(`${done}/${b - a} кадров, ${sec()} с`); } }));
    fs.writeFileSync(raw, Buffer.concat(parts.map(f => fs.readFileSync(f))));
    const file = path.resolve(A.video); run(['-r', String(fps), '-f', 'h264', '-i', raw, ...(snd ? ['-ss', String(a / fps), '-i', wav, '-map', '0:v:0', '-map', '1:a:0', '-c:a', 'aac', '-b:a', '192k'] : []), '-c:v', 'copy', '-t', String((b - a) / fps), '-movflags', '+faststart', file]);
    for (const [b] of ws) await b.close(); console.log(`готово: ${file}, ${b - a} кадров за ${sec()} с, ${((b - a) / sec()).toFixed(1)} кадр/с, ${(fs.statSync(file).size / 1e6).toFixed(1)} МБ`);
  } else {
    const [b, p] = await open(), [total, starts] = await p.evaluate('[cine.total, cine.film.shots.map(s => [s._t0, s.dur])]');
    if (A.test) { // один и тот же кадр после перемотки обязан совпасть побитово
      const T = starts.map(([s, d]) => s + d * .6), h1 = [], h2 = []; const H = t => p.evaluate(async t => { await cine.renderAt(t); return cine.hash(); }, t); for (const t of T) h1.push(await H(t)); for (const t of [...T].reverse()) { await p.evaluate('cine.forget()'); h2.unshift(await H(t)); } // второй проход считает небо и экспозицию заново
      T.forEach((t, i) => { const ok = h1[i] === h2[i]; if (!ok) code = 1; console.log(`план ${i + 1} (${t.toFixed(2)} с): ${ok ? 'совпал' : 'НЕ СОВПАЛ'}`); });
      const fps = await p.evaluate(async () => { const n = 48, r = []; for (const s of cine.film.shots) { const a = performance.now(); for (let i = 0; i < n; i++) await cine.renderAt(s._t0 + s.dur * i / n); cine.g.getImageData(0, 0, 1, 1); r.push(n / (performance.now() - a) * 1e3); } return r; }); console.log('кадр/с по планам: ' + fps.map(x => x.toFixed(0)).join(', '));
    } else {
      const T = A.sheet ? Array.from({ length: +A.sheet === 1 || A.sheet === true ? starts.length * 2 : +A.sheet }, (_, i, n = A.sheet === true ? starts.length * 2 : +A.sheet) => (A.sheet === true ? starts[i >> 1][0] + starts[i >> 1][1] * (i % 2 ? .85 : .2) : total * (i + .5) / n)) : String(A.still).split(',').map(Number), files = [];
      for (const t of T) { const [d, ms] = await shot(p, t); const f = `out/still_${t.toFixed(2)}.jpg`; fs.writeFileSync(path.join(root, f), Buffer.from(d.split(',')[1], 'base64')); files.push(f); console.log(f, ms.toFixed(0) + ' мс'); }
      if (A.sheet || A.cols) { const s = await p.evaluate(async (L, c, W) => { const w = W, I = await Promise.all(L.map(u => new Promise(r => { const i = new Image(); i.onload = () => r(i); i.src = './' + u; }))), h = Math.round(w * I[0].height / I[0].width), k = document.createElement('canvas'); k.width = w * c; k.height = h * Math.ceil(L.length / c); const g = k.getContext('2d'); I.forEach((im, i) => { const x = i % c * w, y = Math.floor(i / c) * h; g.drawImage(im, x, y, w, h); g.fillStyle = '#fd0'; g.font = '14px monospace'; g.fillText(L[i].slice(10, -4), x + 6, y + 16); }); return k.toDataURL('image/webp', .55); }, files, +A.cols || 3, +A.width || 480); fs.writeFileSync(path.join(root, 'out/sheet.webp'), Buffer.from(s.split(',')[1], 'base64')); console.log('out/sheet.webp'); }
    }
    await b.close();
  }
} catch (e) { code = 1; console.error('СБОЙ:', e.message.slice(0, 2500)); }
for (const f of temp) fs.rmSync(f, { force: true });
if (problems.length) { console.log(`проблем на странице: ${problems.length}`); code ||= 1; } server.close(); process.exit(code);
