// Движок: фильм (JSON) + пакет канала (JSON) -> кадр в момент t. Кадр не зависит от того, что рендерилось раньше.
import * as THREE from 'three';
import { installAtmosphere, merge, resolve, val, isAnim, clamp, lerp, smooth } from './core.js';
import { World, Environment, LOOK, applySky } from './world.js';
import { Clouds, skyWindow, FULL_SKY } from './clouds.js';
import { Meter } from './meter.js';
import { Mirror, MIRROR } from './mirror.js';
import { Post } from './post.js';
import { evalCamera, applyCamera } from './camera.js';
import { buildEntity, placeAt } from './entities.js';
import { Sea } from './ocean.js';

installAtmosphere();
// Порядок отрисовки берётся из сцены. По умолчанию three сортирует по номерам материалов, а они зависят от того, какая модель загрузилась раньше: после перемотки кадр отличался бы на стыках
const rank = o => o.userData.rank ?? 0, nearFirst = (a, b) => a.groupOrder - b.groupOrder || a.renderOrder - b.renderOrder || a.z - b.z || rank(a.object) - rank(b.object), farFirst = (a, b) => a.groupOrder - b.groupOrder || a.renderOrder - b.renderOrder || b.z - a.z || rank(a.object) - rank(b.object);
const moves = o => isAnim(o) || (!!o && typeof o === 'object' && Object.values(o).some(moves)); // есть ли внутри анимация
const STYLES = {
  title: { font: 'serif', size: 104, weight: 600, color: '#f6f1e6', spacing: 14, x: .5, y: .5, align: 'center', upper: true }, subtitle: { font: 'serif', size: 44, weight: 500, color: '#e6dfcf', spacing: 4, x: .5, y: .6, align: 'center' },
  lower: { font: 'sans', size: 46, weight: 500, color: '#ffffff', spacing: 1, x: .06, y: .84, align: 'left', bar: '#d8a24a' }, caption: { font: 'sans', size: 42, weight: 400, color: '#ffffff', spacing: 0, x: .5, y: .92, align: 'center', plate: 'rgba(0,0,0,.45)', fade: .1, width: .8 },
  label: { font: 'sans', size: 32, weight: 500, color: '#ffffff', spacing: 1, align: 'center', plate: 'rgba(8,10,14,.6)' },
};

// перенос по словам: строк как можно меньше, длина строк почти равная, предлог не остаётся в конце строки. max - ширина в пикселях
export function wrap(text, max, width) {
  return String(text).split('\n').flatMap(line => {
    if (width(line) <= max) return [line]; const W = line.split(/\s+/).filter(Boolean).reduce((a, w) => { const p = a[a.length - 1]; if (p !== undefined && /^[^\s.,!?;:–—-]{1,2}$/.test(p.split(' ').pop()) && p.length < 14) a[a.length - 1] = p + ' ' + w; else a.push(w); return a; }, []);
    const fit = m => { const L = [W[0]]; for (const w of W.slice(1)) { const s = L[L.length - 1] + ' ' + w; if (width(s) <= m) L[L.length - 1] = s; else L.push(w); } return L; }; const n = fit(max).length; let a = max / 4, b = max; for (let i = 0; i < 12; i++) { const m = (a + b) / 2; fit(m).length > n || fit(m).some(s => width(s) > m && s.includes(' ')) ? a = m : b = m; } return fit(b);
  });
}

export class Engine {
  constructor(canvas, o = {}) {
    this.out = canvas; this.g = canvas.getContext('2d'); this.o = { scale: 1, samples: 4, ...o };
    this.gl = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
    this.gl.outputColorSpace = THREE.LinearSRGBColorSpace; this.gl.toneMapping = THREE.NoToneMapping; this.gl.shadowMap.enabled = true; this.gl.shadowMap.type = THREE.PCFShadowMap; this.gl.autoClear = false; this.gl.setOpaqueSort(nearFirst); this.gl.setTransparentSort(farFirst);
    this.gl.debug.onShaderError = (gl, p, v, f) => { throw new Error('шейдер: ' + (gl.getShaderInfoLog(f) || gl.getShaderInfoLog(v) || gl.getProgramInfoLog(p))); };
    this.post = new Post(this.gl); this.env = new Environment(this.gl); this.clouds = new Clouds(this.gl); this.meter = new Meter(this.gl); this.mirror = new Mirror(this.gl); this.curves = new Map(); this.cam = new THREE.PerspectiveCamera(); this.camB = new THREE.PerspectiveCamera(); this.sets = new Map(); this.texts = new Map(); this.free = null;
  }
  async text(p) { if (!this.texts.has(p)) this.texts.set(p, fetch('./' + p, { cache: 'no-store' }).then(r => { if (!r.ok) throw new Error('нет файла ' + p); return r.text(); })); return this.texts.get(p); }
  async load(film) {
    this.path = typeof film === 'string' ? film : null; this.film = this.path ? JSON.parse(await this.text(this.path)) : film;
    this.channelPath = `channels/${this.film.channel || 'history'}/channel.json`; this.channel = JSON.parse(await this.text(this.channelPath));
    for (const [k, f] of Object.entries(this.channel.fonts || {})) { const F = new FontFace('cine-' + k, `url(./${f})`, { weight: '100 900' }); document.fonts.add(await F.load()); }
    this.retime(); this.resize(); return this;
  }
  retime() { // раскладывает планы по времени и проверяет фильм
    const f = this.film, clock = {}; let t = 0; f.fps ||= 24; f.size ||= [1920, 1080];
    f.shots.forEach((s, i) => {
      if (!f.sets[s.set]) throw new Error(`план ${i + 1}: нет площадки "${s.set}"`); if (!(s.dur > 0)) throw new Error(`план ${i + 1}: dur должен быть больше 0`);
      const n = f.shots[i + 1]?.transition; s._t0 = t; s._span = s.dur + (n?.type === 'dissolve' ? n.dur ?? 1 : 0); s._at = s.at ?? clock[s.set] ?? 0; clock[s.set] = this.setTime(s, s.dur); t += s.dur;
    }); this.total = t;
  }
  setTime(s, tl) { const v = s.speed ?? 1; if (typeof v === 'number') return s._at + tl * v; let a = 0; const n = 48, h = tl / n; for (let i = 0; i < n; i++) a += val(v, (i + .5) * h, s.dur) * h; return s._at + a; } // замедление и ускорение
  resize() { const [W, H] = this.film.size, k = this.o.scale, a = this.film.aspect || W / H; this.W = Math.round(W * k / 2) * 2; this.H = Math.round(H * k / 2) * 2; this.out.width = this.W; this.out.height = this.H; this.vw = this.W; this.vh = Math.min(this.H, Math.round(this.W / a / 2) * 2); this.gl.setPixelRatio(1); this.gl.setSize(this.vw, this.vh, false); this.post.setSize(this.vw, this.vh, this.o.samples); }
  async getSet(id) {
    if (this.sets.has(id)) { const s = this.sets.get(id); this.sets.delete(id); this.sets.set(id, s); return s; }
    const p = this.buildSet(id); this.sets.set(id, p); p.catch(() => this.sets.delete(id));
    if (this.sets.size > 3) { const [k, v] = this.sets.entries().next().value; this.sets.delete(k); (await v).world.dispose(); } // в памяти не больше трёх площадок
    return p;
  }
  async buildSet(id) {
    const def = this.film.sets[id], world = new World(def.ground), list = def.entities ||= [], by = {}; list.forEach((d, i) => { d.id ||= `${d.type}${i + 1}`; if (by[d.id]) throw new Error(`${id}: id "${d.id}" повторяется`); by[d.id] = d; });
    const find = k => { if (!by[k]) throw new Error(`${id}: нет объекта "${k}"`); return by[k]; }, seas = new Map(), pools = list.filter(d => d.type === 'water'), wind = val(merge(merge(LOOK, this.channel.look), def.look).wind.dir, 0), last = new Map();
    const ctx = {
      heightAt: (x, z) => world.heightAt(x, z), text: p => this.text(p), url: p => './' + p, gl: this.gl, hulls: new Map(),
      placeOf: (k, t) => { const m = last.get(k); if (m?.t === t) return m.e; const e = placeAt(find(k), t, ctx); last.set(k, { t, e }); return e; },
      // вода площадки: без имени - первая в списке. surface - верх волн над точкой, swell - качка шлюпки в этой точке
      water: k => { const d = k === undefined ? pools[0] : find(k); if (d?.type !== 'water') throw new Error(`${id}: float - на площадке нет воды${k ? ` "${k}"` : ''}`); if (!seas.has(d)) seas.set(d, new Sea(d, placeAt(d, 0, ctx).p, wind, ctx.heightAt)); return seas.get(d); },
      surface: (x, z, t) => pools.reduce((m, d) => { const s = ctx.water(d.id); return s.n && s.inside(x, z) ? Math.max(m, s.height(x, z, t)) : m; }, -1e9),
      swell: (x, z, t) => { const s = pools.length && ctx.water(); return s ? s.ride({}, [2.5, 6], x, z, 0, 0, 0, t).y - s.y : 0; },
      boats: w => list.filter(d => d.float?.wake && (d.float.on ?? pools[0].id) === w.id).map(d => { const calm = { ...d, float: undefined, abs: true }; return { k: t => (d.show && (t < d.show[0] || t >= (d.show[1] ?? 1e9)) ? 0 : +d.float.wake), size: () => d.float.size || ctx.hulls.get(d) || [2, 5], rest: t => placeAt(calm, t, ctx), now: t => ctx.placeOf(d.id, t) }; }),
    };
    const entities = await Promise.all(list.map(d => buildEntity(d, ctx))); entities.forEach(e => world.scene.add(e.obj)); let k = 0; world.scene.traverse(o => {
      o.userData.rank = k++; // у толпы, обломков и персонажей three запоминает центр при первой отрисовке и по нему решает, что рисовать раньше: порядок зависел бы от того, с какого кадра начали
      if (o.isSkinnedMesh || (o.isInstancedMesh && o.instanceMatrix.usage === THREE.DynamicDrawUsage)) o.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    }); return { id, def, world, ctx, entities };
  }
  async rebuild(id) { this.curves.clear(); const s = this.sets.get(id); this.sets.delete(id); if (s) (await s.catch(() => null))?.world.dispose(); this.retime(); }
  forget() { this.curves.clear(); this.clouds.clear(); this.env.clear(); } // выбросить всё накопленное: следующий кадр считается с нуля
  shotAt(t) { const S = this.film.shots; for (let i = S.length - 1; i > 0; i--) if (t >= S[i]._t0) return i; return 0; }
  look(s) { return merge(merge(merge(LOOK, this.channel.look), this.film.sets[s.set].look), s.look); }

  camAt(set, s, x, plan) { const F = !plan && this.free; return F ? { pos: F.pos, look: F.look, roll: 0, fov: F.fov, dof: [0, 10, 0] } : evalCamera(s.camera || {}, x, s._span, this.setTime(s, x), set.ctx, this.vh); }
  stage(set, s, raw, x, plan) { // расставляет всё на момент x: вид, небо, объекты, камеру
    const st = this.setTime(s, x), L = resolve(raw, x, s._span), sky = applySky(L, st), e = this.camAt(set, s, x, plan); applyCamera(this.cam, e, this.vw / this.vh); for (const n of set.entities) n.update(st); this.lamps(set, e.pos);
    const d = Math.hypot(...e.look.map((v, j) => v - e.pos[j])), f = Math.min(1, L.sun.shadowRadius * .75 / d); set.world.apply(L, sky, new THREE.Vector3(...e.pos.map((v, j) => v + (e.look[j] - v) * f)), this.env); return { L, e, st };
  }
  lamps(set, cam) { // лампы площадки для дыма, тумана и дождя
    const L = set.entities.filter(n => n.lamp && n.obj.visible && n.lamp.intensity > 0).map(({ obj, lamp: l }) => { const p = obj.position, s = l.isSpotLight, d = s ? l.target.position.clone().applyQuaternion(obj.quaternion).normalize() : p; return { x: p.x, y: p.y, z: p.z, range: l.distance, color: l.color.toArray(), intensity: l.intensity, dir: s ? d.toArray() : [0, 1, 0], cos: s ? Math.cos(l.angle) : -2, edge: s ? Math.cos(l.angle * (1 - l.penumbra)) : -1 }; });
    for (const n of set.entities) if (n.lamps && n.obj.visible) n.lamps(L, cam);
  }
  reflect(set, st) { const m = set.entities.filter(e => e.mirror && e.obj.visible), y = m.length ? m[0].at(st).p[1] : 0; if (!m.length) return false; if (this.cam.position.y <= y) { MIRROR.uMirOn.value = 0; return false; } this.mirror.render(set.world.scene, this.cam, y, m.map(e => e.obj), this.vw, this.vh, m[0].waves); return true; }
  // автоэкспозиция: план заранее промеряется целиком, поэтому привыкание камеры не зависит от того, с какого кадра начали
  async exposure(i, set, s, raw, tl, still) {
    const a = raw.grade.auto; if (!(a > 0)) return 1; const key = JSON.stringify([s, set.def, this.channel.look]); let c = this.curves.get(i);
    if (c?.key !== key) {
      await still(); const n = clamp(Math.ceil(s._span / .3), 2, 48), dt = s._span / n, v = []; let m = 0;
      for (let j = 0; j <= n; j++) { const q = this.stage(set, s, raw, j * dt, true), g = q.L.grade; this.reflect(set, q.st); const want = clamp((Math.log2(g.key / g.exposure) - this.meter.read(set.world.scene, this.cam)) * a, -2, 2); m = j ? m + (want - m) * (1 - Math.exp(-dt / Math.max(.05, g.adapt))) : want; v.push(m); }
      c = { key, dt, v }; this.curves.set(i, c);
    }
    const x = clamp(tl / c.dt, 0, c.v.length - 1), j = Math.min(c.v.length - 2, Math.floor(x)); return 2 ** lerp(c.v[j], c.v[j + 1], x - j);
  }
  async drawShot(i, tl, alpha = 1, frame = 0) {
    const s = this.film.shots[i], set = await this.getSet(s.set), { world, ctx } = set, N = this.o.sub || 1, h = .5 / this.film.fps, P = this.post;
    const raw = this.look(s), custom = raw.shader ? await this.text(raw.shader) : null, vol = raw.clouds.volume === true, live = vol && (raw.clouds.live === true || ['sun', 'sky', 'clouds', 'fog', 'wind'].some(k => moves(raw[k])));
    const win = !vol ? null : this.free ? FULL_SKY : skyWindow(Array.from({ length: 25 }, (_, k) => this.camAt(set, s, s._span * k / 24)).flatMap(c => (set.entities.some(e => e.mirror) ? [c, { ...c, look: [c.look[0], 2 * c.pos[1] - c.look[1], c.look[2]] }] : [c])), this.vw / this.vh, set.entities.some(e => e.waves)); // в зеркале видно и то небо, что выше кадра
    const sky = async (id, x, step) => world.setSky(vol ? await this.clouds.prepare(i + id, resolve(raw, x, s._span), this.setTime(s, x), win, step, this.vh) : null), still = () => sky('s', s._span / 2, this.o.draft ? 2.2 : 1);
    const gain = await this.exposure(i, set, s, raw, tl, still); if (live) await sky('l', tl, 2.2); else await still();
    if (N > 1) P.begin(); let e, L, st; const spots = set.entities.filter(n => n.spot);
    for (let k = 0; k < N; k++) {
      const x = tl + (N > 1 ? (k + .5) / N * h : 0), x2 = x + h / N; applyCamera(this.camB, this.camAt(set, s, x2 > s._span ? x - h / N : x2), this.vw / this.vh); ({ L, e, st } = this.stage(set, s, raw, x)); L.grade.exposure *= gain;
      this.gl.shadowMap.autoUpdate = !this.reflect(set, st); // тени уже посчитаны, когда рисовали отражение
      P.render(world.scene, this.cam, { L, sun: world.sun, prevVP: this.camB.projectionMatrix.clone().multiply(this.camB.matrixWorldInverse), dof: e.dof, obj: e.obj, frame, custom, spots: spots.filter(n => n.obj.visible).map(n => n.spot) }, N > 1 ? P.sub : null); if (N > 1) P.add(1 / N);
    }
    this.gl.shadowMap.autoUpdate = true; if (N > 1) P.end(); const g = this.g; g.globalAlpha = alpha; g.drawImage(this.gl.domElement, 0, (this.H - this.vh) / 2); g.globalAlpha = 1; this.lastCam = this.cam; this.lastSet = set; this.lastEval = e;
    for (const x of s.text || []) this.drawText(x, tl, x.t0 ?? 0, x.t1 ?? s.dur, alpha, this.setTime(s, tl), ctx);
  }
  async renderAt(t) {
    t = clamp(t, 0, this.total - 1e-4); const S = this.film.shots, i = this.shotAt(t), s = S[i], tl = t - s._t0, g = this.g, frame = Math.round(t * this.film.fps); g.globalAlpha = 1; g.fillStyle = '#000'; g.fillRect(0, 0, this.W, this.H);
    const tr = s.transition, nx = S[i + 1]?.transition; let black = 0;
    if (tr?.type === 'dissolve' && i && tl < (tr.dur ?? 1)) { await this.drawShot(i - 1, S[i - 1].dur + tl, 1, frame); await this.drawShot(i, tl, smooth(0, tr.dur ?? 1, tl), frame); } else await this.drawShot(i, tl, 1, frame);
    if (tr?.type === 'fade') black = 1 - smooth(0, (tr.dur ?? 1) / 2, tl); if (nx?.type === 'fade') black = Math.max(black, smooth(s.dur - (nx.dur ?? 1) / 2, s.dur, tl)); if (this.film.fadeOut && t > this.total - this.film.fadeOut) black = Math.max(black, smooth(this.total - this.film.fadeOut, this.total - .05, t));
    if (black > 0) { g.globalAlpha = black; g.fillStyle = '#000'; g.fillRect(0, 0, this.W, this.H); g.globalAlpha = 1; }
    for (const c of this.film.captions || []) if (t >= c.t0 && t < c.t1) this.drawText({ style: 'caption', ...c }, t, c.t0, c.t1, 1);
  }
  drawText(x, t, t0, t1, alpha, st, ctx) {
    const S = { ...STYLES[x.style || 'title'], ...(this.channel.text?.[x.style || 'title'] || {}), ...x }, f = S.fade ?? .5, a = alpha * Math.min(smooth(t0, t0 + f, t), 1 - smooth(t1 - f, t1, t)); if (a <= 0) return;
    const g = this.g, k = this.H / 1080, z = S.size * k; let X = S.x * this.W, Y = S.y * this.H;
    if (S.on !== undefined) { const p = typeof S.on === 'string' ? ctx.placeOf(S.on, st).p : [S.on[0], S.on[1] + ctx.heightAt(S.on[0], S.on[2]), S.on[2]], v = new THREE.Vector3(p[0], p[1] + (S.up ?? 2.2), p[2]).project(this.cam); if (v.z > 1) return; X = (v.x + 1) / 2 * this.W; Y = (this.H - this.vh) / 2 + (1 - v.y) / 2 * this.vh; if (X < 0 || X > this.W) return; const m = z * 1.1, top = (this.H - this.vh) / 2; Y = clamp(Y, top + m, top + this.vh - m); }
    g.save(); g.globalAlpha = a; g.font = `${S.weight} ${z}px "cine-${S.font}", sans-serif`; g.letterSpacing = (S.spacing + (S.style === undefined || S.style === 'title' ? 5 * (t - t0) / (t1 - t0) : 0)) * k + 'px'; g.textAlign = S.align; g.textBaseline = 'middle'; const sp = g.letterSpacing; if (S.style === undefined || S.style === 'title') g.letterSpacing = (S.spacing + 5) * k + 'px'; const L = wrap(S.upper ? S.text.toUpperCase() : S.text, (S.width ?? .94) * this.W, s => g.measureText(s).width), lh = z * 1.25; g.letterSpacing = sp; if (S.on === undefined) Y = Math.min(Y, this.H * .972 - z * .68 - (L.length - 1) / 2 * lh); // длинная подпись растёт вверх, а не за край кадра
    L.forEach((s, j) => { const y = Y + (j - (L.length - 1) / 2) * lh, w = g.measureText(s).width; if (S.plate) { g.fillStyle = S.plate; g.fillRect(X - (S.align === 'center' ? w / 2 : 0) - z * .4, y - z * .68, w + z * .8, z * 1.32); } g.shadowColor = 'rgba(0,0,0,.55)'; g.shadowBlur = z * .25; g.fillStyle = S.color; g.fillText(s, X + (S.align === 'center' ? S.spacing * k / 2 : 0), y); g.shadowBlur = 0; });
    if (S.bar) { g.fillStyle = S.bar; g.fillRect(X - z * .5, Y - lh * L.length / 2, z * .1, lh * L.length); } g.restore();
  }
  // ---------- для рендера и тестов ----------
  hash() { const d = this.g.getImageData(0, 0, this.W, this.H).data; let h = 2166136261; for (let i = 0; i < d.length; i += 4) h = Math.imul(h ^ (d[i] | d[i + 1] << 8 | d[i + 2] << 16), 16777619); return h >>> 0; }
  async encode(a, b, bitrate = 16e6) { // кадры [a, b) -> H.264 Annex B
    const fps = this.film.fps, out = []; let err; const en = new VideoEncoder({ output: c => { const u = new Uint8Array(c.byteLength); c.copyTo(u); out.push(u); }, error: e => err = e }); en.configure({ codec: 'avc1.640033', width: this.W, height: this.H, bitrate, framerate: fps, avc: { format: 'annexb' }, latencyMode: 'quality' });
    for (let i = a; i < b; i++) { await this.renderAt(i / fps); const v = new VideoFrame(this.out, { timestamp: Math.round(i * 1e6 / fps), duration: Math.round(1e6 / fps) }); en.encode(v, { keyFrame: (i - a) % 48 === 0 }); v.close(); while (en.encodeQueueSize > 4) await new Promise(r => en.addEventListener('dequeue', r, { once: true })); if (err) throw err; }
    await en.flush(); en.close(); return new Blob(out);
  }
}
export { isAnim };
