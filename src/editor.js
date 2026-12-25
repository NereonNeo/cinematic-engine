import GUI from 'lil-gui';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import * as THREE from 'three';
import { Engine, isAnim } from './engine.js';
import { LOOK } from './world.js';
import { CLIPS } from './dummy.js';

const $ = s => document.querySelector(s), film = new URLSearchParams(location.search).get('film') || 'films/demo/film.json', say = (t, bad) => { $('#msg').textContent = t; $('#msg').className = bad ? 'bad' : ''; };
const E = window.cine = await new Engine($('canvas'), { scale: .5, draft: true }).load(film); let T = 0, playing = false, busy = false, dirty = true, gui, cur = -1, sel = 0; const S = { scope: 'план', scale: .5 };
E._idle = () => !busy && !dirty;
const shot = () => E.film.shots[E.shotAt(T)], setDef = () => E.film.sets[shot().set];

// ---------- цикл: рисуем только когда что-то изменилось ----------
let last = performance.now();
async function tick(now) {
  const dt = (now - last) / 1000; last = now; if (playing) { T += dt; if (T >= E.total) { T = 0; stopAudio(); playAudio(); } dirty = true; }
  if (dirty && !busy) { busy = true; dirty = false; try { await E.renderAt(T); if (E._bad) { say('Готово'); E._bad = 0; } } catch (e) { E._bad = 1; playing = false; say(e.message, true); } busy = false; const i = E.shotAt(T); if (i !== cur) { cur = i; panel(); } bar(); }
  requestAnimationFrame(tick);
}
// ---------- звук в предпросмотре ----------
let ac, src = [];
async function playAudio() { ac ||= new AudioContext(); for (const a of E.film.audio || []) { a._b ||= await fetch('./' + a.src).then(r => r.arrayBuffer()).then(b => ac.decodeAudioData(b)); if (!playing) return; const n = ac.createBufferSource(), g = ac.createGain(); n.buffer = a._b; g.gain.value = 10 ** ((a.gain || 0) / 20); n.connect(g).connect(ac.destination); const d = (a.at || 0) - T; d >= 0 ? n.start(ac.currentTime + d) : -d < a._b.duration && n.start(0, -d); src.push(n); } }
const stopAudio = () => { src.forEach(n => { try { n.stop(); } catch { /* уже остановлен */ } }); src = []; };
const play = () => { playing = !playing; $('#play').textContent = playing ? '❚❚' : '▶'; playing ? playAudio() : stopAudio(); };
// ---------- таймлайн ----------
function bar() { $('#time').textContent = `${T.toFixed(2)} / ${E.total.toFixed(2)} с`; $('#head').style.left = T / E.total * 100 + '%'; }
function strip() { const b = $('#shots'); b.innerHTML = ''; E.film.shots.forEach((s, i) => { const d = document.createElement('div'); d.style.width = s.dur / E.total * 100 + '%'; d.textContent = `${i + 1}. ${s.name || s.set}`; b.append(d); }); }
const seek = e => { const r = $('#line').getBoundingClientRect(); T = Math.min(.9999, Math.max(0, (e.clientX - r.left) / r.width)) * E.total; dirty = true; if (playing) { stopAudio(); playAudio(); } };
$('#line').onpointerdown = e => { $('#line').setPointerCapture(e.pointerId); seek(e); $('#line').onpointermove = seek; }; $('#line').onpointerup = () => { $('#line').onpointermove = null; }; $('#play').onclick = play;
addEventListener('keydown', e => { if (/INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return; if (e.code === 'Space') { e.preventDefault(); play(); } if (e.code === 'ArrowRight' || e.code === 'ArrowLeft') { T = Math.min(E.total - .01, Math.max(0, T + (e.code === 'ArrowRight' ? 1 : -1) / E.film.fps)); dirty = true; } });
// ---------- свободная камера ----------
const fc = new THREE.PerspectiveCamera(), oc = new OrbitControls(fc, $('canvas')); oc.enabled = false; oc.addEventListener('change', () => { if (E.free) { E.free.pos = fc.position.toArray(); E.free.look = oc.target.toArray(); dirty = true; } });
function freeCam(on) { oc.enabled = on; if (on) { const e = E.lastEval; fc.position.fromArray(e.pos); oc.target.fromArray(e.look); E.free = { pos: e.pos, look: e.look, fov: e.fov }; oc.update(); } else E.free = null; dirty = true; }
async function capture(k) { // текущий ракурс становится началом или концом движения
  if (!E.free) return say('Сначала включите свободную камеру', true); const { ctx } = await E.getSet(shot().set), c = shot().camera ||= {}, g = p => [p[0], p[1] - ctx.heightAt(p[0], p[2]), p[2]].map(v => +v.toFixed(2)), p = g(E.free.pos), l = g(E.free.look);
  if (c.type && c.type !== 'move') shot().camera = { lens: c.lens, fstop: c.fstop, hand: c.hand }; const n = shot().camera; for (const [f, v] of [['pos', p], ['look', l]]) { const o = isAnim(n[f]) && Array.isArray(n[f].from) ? n[f] : { from: Array.isArray(n[f]) ? n[f] : v, to: Array.isArray(n[f]) ? n[f] : v }; o[k] = v; n[f] = o; } say(k === 'from' ? 'Начальный ракурс записан' : 'Конечный ракурс записан'); panel();
}
// ---------- панель ----------
const RANGE = { 'sun.el': [-10, 90], 'sun.az': [0, 360], 'sun.intensity': [0, 12], 'sun.shadowRadius': [5, 200], 'sky.brightness': [0, 3], 'sky.stars': [0, 2], 'sky.env': [0, 3], 'clouds.cover': [0, 1], 'clouds.density': [0, 1], 'clouds.size': [400, 8000], 'clouds.speed': [0, 80], 'clouds.shadows': [0, 1], 'clouds.base': [400, 4000], 'clouds.thick': [500, 8000], 'clouds.light': [0, 3], 'clouds.detail': [0, .8], 'wind.speed': [0, 30], 'wind.dir': [0, 360], 'wind.gust': [0, 1], 'grade.auto': [0, 1], 'grade.key': [.1, 1.5], 'grade.adapt': [.1, 6], 'fog.density': [0, .03], 'fog.falloff': [.001, .3], 'fog.height': [-50, 100], 'fog.uniform': [0, .003], 'fog.sun': [0, 1], 'beams.strength': [0, 4], 'beams.dust': [0, .03], 'beams.height': [1, 100], 'beams.distance': [20, 600], 'lens.distortion': [0, .2], 'lens.ca': [0, .01], 'lens.edge': [0, 14], 'lens.vignette': [0, .8], 'lens.bloom': [0, .4], 'lens.halation': [0, .4], 'lens.streak': [0, .6], 'lens.ghosts': [0, .08], 'lens.shafts': [0, 5], 'lens.ao': [0, 2.5], 'grade.exposure': [.1, 4], 'grade.contrast': [0, 1], 'grade.saturation': [0, 2], 'grade.black': [0, .03], 'grade.gamma': [.6, 1.4], 'grade.grain': [0, .15], 'grade.grainSize': [.5, 3] };
const NAME = { sun: 'Солнце', sky: 'Небо', clouds: 'Облака', wind: 'Ветер', fog: 'Туман', beams: 'Лучи в воздухе', lens: 'Объектив', grade: 'Цвет и плёнка' }, hex = a => '#' + new THREE.Color(...a).getHexString();
const target = () => (S.scope === 'канал' ? (E.channel.look ||= {}) : S.scope === 'площадка' ? (setDef().look ||= {}) : (shot().look ||= {}));
function panel() {
  gui?.destroy(); gui = new GUI({ container: $('#gui'), title: `План ${cur + 1}: ${shot().name || shot().set}`, width: 330 }); const L = E.look(shot()), redraw = () => { dirty = true; };
  gui.add(S, 'scale', { 'Черновик 25%': .25, 'Обычное 50%': .5, 'Полное 100%': 1 }).name('Качество').onChange(v => { E.o.scale = v; E.o.draft = v < 1; E.resize(); redraw(); }); gui.add(shot(), 'dur', .5, 30, .1).name('Длительность, с').onFinishChange(() => { E.retime(); strip(); redraw(); });
  const c = gui.addFolder('Камера'), cam = shot().camera ||= {}, cv = { type: cam.type || 'move', free: !!E.free, lens: typeof cam.lens === 'number' ? cam.lens : 35, fstop: typeof cam.fstop === 'number' ? cam.fstop : 4, hand: typeof cam.hand === 'number' ? cam.hand : 0, a: () => capture('from'), b: () => capture('to') };
  c.add(cv, 'free').name('Свободная камера').onChange(freeCam); c.add(cv, 'a').name('Начать план отсюда'); c.add(cv, 'b').name('Закончить план здесь'); for (const [k, a, b, n] of [['lens', 12, 200, 'Объектив, мм'], ['fstop', .95, 22, 'Диафрагма'], ['hand', 0, 3, 'Рука оператора']]) if (!isAnim(cam[k])) c.add(cv, k, a, b).name(n).onChange(v => { cam[k] = v; redraw(); });
  gui.add(S, 'scope', ['план', 'площадка', 'канал']).name('Вид менять для');
  for (const [k, n] of Object.entries(NAME)) { const f = gui.addFolder(n).close(); for (const p in LOOK[k]) { const v = L[k][p]; if (isAnim(v)) continue; const put = x => { (target()[k] ||= {})[p] = x; redraw(); }, R = RANGE[k + '.' + p]; if (typeof v === 'number' && R) f.add({ [p]: v }, p, ...R).onChange(put); else if (typeof v === 'boolean') f.add({ [p]: v }, p).onChange(put); else if (LOOK[k][p] === null || Array.isArray(LOOK[k][p])) { const o = { [p]: Array.isArray(v) ? hex(v.map(x => Math.min(1, x))) : v || '#808080' }; f.addColor(o, p).onChange(x => put(Array.isArray(LOOK[k][p]) ? new THREE.Color(x).toArray().map(q => +q.toFixed(3)) : x)); } } }
  const sh = gui.addFolder('Свой шейдер').close(), so = { file: L.shader || '', re: () => { for (const k of [...E.texts.keys()]) if (k.endsWith('.glsl')) E.texts.delete(k); E.post.films.clear(); E.rebuild(shot().set).then(redraw); } }; sh.add(so, 'file').name('Файл .glsl').onFinishChange(v => { target().shader = v || null; redraw(); }); sh.add(so, 're').name('Перечитать с диска');
  const o = gui.addFolder('Объекты'), list = setDef().entities, names = Object.fromEntries(list.map((d, i) => [`${d.id} (${d.type})`, i])); sel = Math.min(sel, list.length - 1); const rb = () => E.rebuild(shot().set).then(redraw), O = { sel, add: 'box' };
  if (list.length) { o.add(O, 'sel', names).name('Выбран').onChange(v => { sel = v; panel(); }); const d = list[sel];
    if (Array.isArray(d.pos)) for (const [i, n] of [[0, 'X'], [1, 'Y'], [2, 'Z']]) o.add(d.pos, i, d.pos[i] - 40, d.pos[i] + 40, .05).name(n).onChange(redraw); if (!isAnim(d.rot) && !Array.isArray(d.rot)) { d.rot ??= 0; o.add(d, 'rot', -180, 180, 1).name('Поворот').onChange(redraw); } if (d.color) o.addColor(d, 'color').onFinishChange(rb); if (typeof d.anim === 'string' && d.type !== 'model') o.add(d, 'anim', Object.keys(CLIPS)).name('Поза').onChange(redraw); if (Array.isArray(d.size)) d.size.forEach((v, i) => o.add(d.size, i, .05, Math.max(10, v * 4), .05).name('Размер ' + (i + 1)).onFinishChange(rb));
    o.add({ x: () => { list.splice(sel, 1); rb(); panel(); } }, 'x').name('Удалить объект'); }
  o.add(O, 'add', ['box', 'ramp', 'cylinder', 'cone', 'sphere', 'dummy', 'crowd', 'light', 'flag', 'particles', 'scatter', 'water', 'floor', 'ring']).name('Тип нового'); o.add({ x: () => { const p = E.lastEval.look, D = { box: { size: [1, 1, 1] }, ramp: { size: [2, 1, 3] }, cylinder: { size: [.5, 2] }, cone: { size: [1, 2] }, sphere: { size: [.5] }, dummy: { anim: 'idle' }, crowd: { rows: 4, cols: 6, anim: 'idle' }, light: { intensity: 60 }, particles: { preset: 'smoke' }, scatter: { shape: 'tree', count: 100 }, water: { size: [60, 60] }, floor: { size: [30, 30] }, ring: { size: [2, .08] } }[O.add] || {}; push({ type: O.add, ...D, color: O.add === 'particles' ? undefined : O.add === 'light' ? '#ffb070' : '#a3a8ad', pos: [+p[0].toFixed(2), O.add === 'light' ? 2 : 0, +p[2].toFixed(2)] }); } }, 'x').name('Добавить перед камерой');
}
function push(d) { const l = setDef().entities; let n = l.length + 1; while (l.some(x => x.id === d.type + n)) n++; l.push({ id: d.type + n, ...d }); sel = l.length - 1; E.rebuild(shot().set).then(() => { dirty = true; panel(); }); }
// ---------- сохранение и модели ----------
const clean = o => JSON.stringify(o, (k, v) => (k.startsWith('_') ? undefined : v), 1).replace(/\[\n\s*([-\d.,\s"#\w]+?)\n\s*\]/g, (m, a) => '[' + a.replace(/\n\s*/g, ' ') + ']'), put = async (p, b) => { const r = await fetch('./' + p, { method: 'PUT', body: b }); if (!r.ok) throw new Error(await r.text()); };
$('#save').onclick = async () => { try { await put(E.path, clean(E.film)); await put(E.channelPath, clean(E.channel)); say('Сохранено'); } catch (e) { say('Не сохранилось: ' + e.message, true); } };
addEventListener('dragover', e => e.preventDefault()); addEventListener('drop', async e => { e.preventDefault(); for (const f of e.dataTransfer.files) { if (!/\.glb$/i.test(f.name)) { say('Нужен файл .glb', true); continue; } try { const p = 'assets/models/' + f.name.replace(/[^\w.-]/g, '_'); await put(p, f); const l = E.lastEval.look; push({ type: 'model', src: p, height: 1.8, pos: [+l[0].toFixed(2), 0, +l[2].toFixed(2)] }); say('Модель добавлена: ' + p); } catch (x) { say(x.message, true); } } });
strip(); say('Пробел: пуск. Модель .glb можно перетащить в окно.'); requestAnimationFrame(tick);
