// Море: сумма нескольких сотен волн из спектра настоящего ветрового волнения (JONSWAP). Состояния нет: поверхность - функция времени и seed.
// Одни и те же волны считает видеокарта (картинка) и JS (плавучесть, камера), поэтому корабль стоит ровно на той волне, которая видна.
// Волны разложены по трём плиткам: крупная зыбь, волны, рябь. Волновые числа кратны размеру плитки, поэтому она повторяется без шва.
import * as THREE from 'three';
import { FSPass, rng, clamp, smooth, patch, rep } from './core.js';
import { MIRROR } from './mirror.js';
import { SKY_FN } from './world.js';

const G = 9.81, TAU = 2 * Math.PI, N = 512, D = Math.PI / 180;
// [самая длинная и самая короткая волна, размер плитки] в длинах главной волны; сколько частот и направлений
const BANDS = [[3, 1 / 6, 8, 32, 4], [1 / 6, 1 / 60, 8 / 6, 18, 4], [1 / 60, 1 / 700, 8 / 60, 18, 4]], MAX = 128;

// ---------- волны в JS ----------
export class Sea {
  // d: описание воды { size, swell: { height, period, dir, spread, chop, foam, seed } }, p - центр, wind - азимут ветра
  constructor(d, p, wind, heightAt) {
    const s = d.swell || {}, H = this.H = d.swell ? s.height ?? 1.5 : 0, [sx, sz] = d.size || [200, 200]; this.d = d; this.y = p[1]; this.box = [p[0], p[2], sx, sz]; this.shore = d.shore !== false; this.ground = heightAt;
    this.chop = s.chop ?? 1; this.bands = []; this.L = [1, 1, 1]; this.n = 0; if (!(H > 0)) return;
    const T = this.T = s.period ?? 4.3 * Math.sqrt(H), lp = G * T * T / TAU, wp = TAU / T, r = rng(s.seed ?? 4), dir = (s.dir ?? wind) * D, spread = s.spread ?? 28;
    const S = w => w ** -5 * Math.exp(-1.25 * (wp / w) ** 4) * 3.3 ** Math.exp(-((w / wp - 1) ** 2) / (2 * (w < wp ? .07 : .09) ** 2)); let m0 = 0; for (let i = 0; i < 4000; i++) m0 += S(wp * (.3 + i * .01)) * wp * .01;
    this.bands = BANDS.map(([l0, l1, tile, nb, nd], c) => {
      const L = this.L[c] = tile * lp, W = [];
      for (let b = 0; b < nb; b++) {
        const K = f => TAU / (lp * l0) * (l0 / l1) ** ((b + f) / nb), w0 = Math.sqrt(G * K(0)), w1 = Math.sqrt(G * K(1)); let e = 0; for (let j = 0; j < 8; j++) e += S(w0 + (w1 - w0) * (j + .5) / 8) * (w1 - w0) / 8; e *= (H / 4) ** 2 / m0;
        for (let j = 0; j < nd; j++) { // короткие волны расходятся шире длинных
          const k = K(r()), q = clamp((j + r()) / nd, .015, .985), g = Math.sign(q - .5) * Math.sqrt(-2 * Math.log(1 - Math.abs(2 * q - 1))) * .85, a = dir + clamp(g * D * Math.min(75, spread * (1 + .45 * Math.log(Math.max(1, Math.sqrt(G * k) / wp)))), -1.5, 1.5);
          const x = Math.round(k * Math.sin(a) * L / TAU), z = Math.round(k * Math.cos(a) * L / TAU), kx = x * TAU / L, kz = (x || z ? z : 1) * TAU / L, m = Math.hypot(kx, kz); W.push([kx, kz, Math.sqrt(2 * e / nd), r() * TAU, m, Math.sqrt(G * m)]);
        }
      } return W;
    });
    const big = this.w = [...this.bands[0], ...this.bands[1]]; this.n = big.length;
    // пена: сколько моря белеет, известно из наблюдений по силе ветра. Порог сжатия гребня подбирается по самим волнам
    const u = 6.4 * Math.sqrt(H) * Math.min(1.25, (4.3 * Math.sqrt(H) / T) ** 1.5), white = clamp(3.84e-6 * u ** 3.41 * (s.foam ?? 1), 0, .4), a = [], b = [], n0 = this.bands[0].length;
    for (let i = 0; i < 4096; i++) { const x = r() * this.L[0], z = r() * this.L[0]; let jx = 1, jz = 1; big.forEach(([kx, kz, A, p, k], j) => { const c = Math.cos(kx * x + kz * z + p) * A * this.chop / k; jx -= kx * kx * c; jz -= kz * kz * c; if (j === n0 - 1) a.push(jx * jz); }); b.push(jx * jz); }
    const cut = (v, q) => v.sort((x, y) => x - y)[Math.floor(clamp(q) * 4095)]; this.foam = white > 0 ? [cut(a, white * .15), cut(a, white * .7), cut(b, white * .15), cut(b, white * .6)] : [-9, -8, -9, -8]; // след: полная и начало, свежая: полная и начало. Гребень бежит и тянет след за собой, поэтому пороги строже: вместе выходит как раз white
  }
  inside(x, z) { const [cx, cz, sx, sz] = this.box; return Math.abs(x - cx) <= sx / 2 && Math.abs(z - cz) <= sz / 2; }
  fade(x, z) { return this.shore ? smooth(0, 1.4 * this.H + .2, this.y - this.ground(x, z)) : 1; } // на мелководье волна гаснет
  sum(x, z, t) { let h = 0, dx = 0, dz = 0; for (const [kx, kz, A, p, k, w] of this.w) { const a = kx * x + kz * z + p - w * t, s = A * Math.sin(a) / k; h += A * Math.cos(a); dx -= kx * s; dz -= kz * s; } const f = this.fade(x, z); return [dx * this.chop * f, h * f, dz * this.chop * f]; }
  // высота воды над точкой карты: гребни сдвигают воду вбок, поэтому сначала ищется, какая частица сюда пришла
  height(x, z, t) { if (!this.n) return this.y; let a = x, b = z, s; for (let i = 0; i < 5; i++) { s = this.sum(a, b, t); a = x - s[0]; b = z - s[2]; } return this.y + s[1]; }
  // качка: отклик корпуса на каждую волну считается точно, с инерцией и резонансом, как в судовых расчётах. size: [ширина, длина] по воде
  ride(o, size, x, z, yaw, vx, vz, t) {
    const R = { x: 0, y: this.y, z: 0, rx: 0, rz: 0 }; if (!this.n) return R;
    const [B, L] = size || [2, 5], a = L * .42, b = B * .46, fx = Math.sin(yaw), fz = Math.cos(yaw), q = Math.sqrt(Math.max(B, .15)), wh = TAU / (1.3 * q), wr = TAU / (2.4 * q), f = this.fade(x, z), sinc = v => Math.abs(v) < 1e-3 ? 1 : Math.sin(v) / v, lean = (v, r) => Math.abs(v) < .02 ? v / r : 3 * (Math.sin(v) - v * Math.cos(v)) / (v * v * r);
    let up = 0, sx = 0, sz = 0, sf = 0, sr = 0;
    for (const [kx, kz, A, p, k, w] of this.w) {
      const kf = kx * fx + kz * fz, kr = kx * fz - kz * fx, th = kx * x + kz * z + p - w * t, e = w - kx * vx - kz * vz, F = sinc(kf * a), S = sinc(kr * b); // e - частота встречи с волной
      const u = e / wh, g = 1 / Math.hypot(1 - u * u, 1.1 * u), c = th + Math.atan2(1.1 * u, 1 - u * u), v = e / wr, G2 = 1 / Math.hypot(1 - v * v, .5 * v), c2 = th + Math.atan2(.5 * v, 1 - v * v), s = Math.sin(c) * A * g;
      up += A * g * F * S * Math.cos(c); sf -= s * lean(kf * a, a) * S; sr -= Math.sin(c2) * A * G2 * lean(kr * b, b) * F; const m = Math.sin(th) * A * F * S / k; sx -= kx * m; sz -= kz * m;
    }
    const K = v => v ?? 1, C = this.chop * f * K(o.surge); R.x = sx * C; R.z = sz * C; R.y += up * f * K(o.heave); R.rx = -Math.atan(sf * f * K(o.pitch)); R.rz = Math.atan(sr * f * K(o.roll)); return R;
  }
}

// ---------- те же волны на видеокарте ----------
const WAVES = /* glsl */`layout(location=1) out vec4 o2; uniform vec4 uW[${MAX}]; uniform int uN; uniform float uL, uChop;
void main(){ vec2 x = vUv*uL, d = vec2(0.0), s = vec2(0.0), j = vec2(0.0); float h = 0.0;
  for (int i = 0; i < uN; i++) { vec4 w = uW[i]; float k = length(w.xy), a = dot(w.xy, x) + w.w, S = sin(a)*w.z, C = cos(a)*w.z; h += C; d -= w.xy*(S/k); s -= w.xy*S; j -= w.xy*w.xy*(C/k); }
  o = vec4(d.x*uChop, h, d.y*uChop, dot(s, s)); o2 = vec4(s, j*uChop); }`;
// пена, оставленная гребнями за последние секунды: сжатие воды смотрится в прошлом, поэтому след не требует памяти между кадрами
const TRAIL = /* glsl */`uniform vec4 uW[${MAX}]; uniform int uN; uniform float uL, uChop; uniform vec4 uF; uniform vec2 uAge;
void main(){ vec2 x = vUv*uL; float m = 0.0;
  for (int q = 0; q < 22; q++) { float t = float(q)*uAge.x; vec2 j = vec2(1.0); for (int i = 0; i < uN; i++) { vec4 w = uW[i]; float k = length(w.xy); j -= w.xy*w.xy*(cos(dot(w.xy, x) + w.w + sqrt(${G}*k)*t)*w.z*uChop/k); }
    m = max(m, smoothstep(uF.y, uF.x, j.x*j.y)*exp(-t/uAge.y)); }
  o = vec4(m, 0.0, 0.0, 1.0); }`;
// рисунок пены: пузырчатая сетка (r) и крупные рваные пятна (g), плитка
const LACE = /* glsl */`vec2 h2(vec2 p, float n){ p = mod(p, n); vec3 q = fract(vec3(p.xyx)*vec3(0.1031, 0.1030, 0.0973)); q += dot(q, q.yzx + 33.33); return fract((q.xx + q.yz)*q.zy); }
vec2 cell(vec2 p, float n){ p *= n; vec2 i = floor(p), f = fract(p); float a = 9.0, b = 9.0; for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 g = vec2(float(x), float(y)), d = g + h2(i + g, n) - f; float r = dot(d, d); if (r < a) { b = a; a = r; } else b = min(b, r); } return sqrt(vec2(a, b)); }
float vn(vec2 p, float n){ p *= n; vec2 i = floor(p), f = fract(p); f = f*f*(3.0 - 2.0*f); return mix(mix(h2(i, n).x, h2(i + vec2(1, 0), n).x, f.x), mix(h2(i + vec2(0, 1), n).x, h2(i + vec2(1, 1), n).x, f.x), f.y); }
float edge(vec2 p, float n, float w){ vec2 c = cell(p, n); return 1.0 - smoothstep(0.0, w, c.y - c.x); }
void main(){ vec2 p = vUv + 0.035*vec2(vn(vUv, 6.0) - 0.5, vn(vUv + 0.37, 6.0) - 0.5) + 0.012*vec2(vn(vUv, 19.0) - 0.5, vn(vUv + 0.61, 19.0) - 0.5);
  float a = edge(p, 9.0, 0.30), b = edge(p + 0.31, 21.0, 0.36), c = edge(p + 0.17, 47.0, 0.45), g = vn(vUv, 4.0)*0.5 + vn(vUv + 0.23, 9.0)*0.28 + vn(vUv + 0.71, 20.0)*0.14 + vn(vUv + 0.13, 43.0)*0.08;
  o = vec4(clamp(max(a, b*0.8)*0.72 + c*0.34, 0.0, 1.0), g, 0.0, 1.0); }`;

let lace = null; // рисунок пены один на всех
const tile = (n, count, layers) => { // плитки лежат слоями одной текстуры: иначе не хватит текстурных входов на лампы с тенями
  const O = { type: THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, generateMipmaps: true, depthBuffer: false, anisotropy: 8, count }, t = layers ? new THREE.WebGLArrayRenderTarget(n, n, layers, O) : new THREE.WebGLRenderTarget(n, n, O); if (layers) t.textures.forEach(x => { x.wrapR = THREE.ClampToEdgeWrapping; }); return t; // второй текстуре three не задаёт wrapR
};
class Tiles {
  constructor(gl, sea) {
    this.gl = gl; this.sea = sea; const u = () => ({ uW: { value: Array.from({ length: MAX }, () => new THREE.Vector4()) }, uN: { value: 0 }, uL: { value: 1 }, uChop: { value: sea.chop } });
    this.map = tile(N, 2, 3); this.trail = tile(256, 1); this.pass = new FSPass(WAVES, u()); this.past = new FSPass(TRAIL, { ...u(), uF: { value: new THREE.Vector4(...sea.foam) }, uAge: { value: new THREE.Vector2(.028 * sea.T, .13 * sea.T + 1.2) } });
    if (!lace) { lace = tile(1024, 1); new FSPass(LACE).render(gl, lace); } this.lace = lace; this.t = null;
  }
  update(t) { // фазы считаются в JS с двойной точностью: на сотой секунде волна не дрожит
    if (this.t === t) return; this.t = t; const m = this.map;
    this.sea.bands.forEach((W, c) => { const fill = u => { W.forEach((w, i) => u.uW.value[i].set(w[0], w[1], w[2], (w[3] - w[5] * t) % TAU)); u.uN.value = W.length; u.uL.value = this.sea.L[c]; }; fill(this.pass.u); m.textures.forEach(x => { x.mipmapsAutoUpdate = c === 2; }); this.pass.render(this.gl, m, c); if (!c) { fill(this.past.u); this.past.render(this.gl, this.trail); } });
  }
  dispose() { this.map.dispose(); this.trail.dispose(); this.pass.mat.dispose(); this.past.mat.dispose(); }
}

// ---------- след и пена у борта: общие для моря и спокойной воды ----------
const NW = 48, NH = 4;
export const WAKE_GLSL = /* glsl */`
uniform vec4 uWk[${NW}]; uniform vec2 uWkS[${NW}]; uniform int uWkN, uHullN; uniform vec4 uHull[${NH}], uHullS[${NH}];
// p - точка воды (без сдвига волной), x: пена следа, y: где вода взбаламучена. Точки следа - где корабль был раньше: (x, z, возраст, сила)
vec2 wakeAt(vec2 p){ float foam = 0.0, stir = 0.0;
  for (int i = 0; i < uWkN - 1; i++) { vec4 a = uWk[i], b = uWk[i + 1]; if (a.w <= 0.0 || b.w <= 0.0) continue; vec2 d = b.xy - a.xy, e = p - a.xy; float l2 = dot(d, d), k0 = dot(e, d)/max(l2, 1e-4), k = clamp(k0, 0.0, 1.0), age = mix(a.z, b.z, k), s = mix(a.w, b.w, k), hw = uWkS[i].x, r = length(e - d*k);
    float w = hw*(0.62 + 0.05*age), core = (1.0 - smoothstep(w*0.35, w, r))*exp(-age/11.0), arm = hw*0.9 + 0.34*uWkS[i].y*age, x = (r - arm)/(0.22*hw + 0.035*uWkS[i].y*age), side = exp(-x*x)*0.5*exp(-age/4.0)*step(abs(k0 - 0.5), 0.75); // расходящиеся усы: угол Кельвина. Только сбоку от своего отрезка, иначе кольца от всех отрезков зальют середину
    foam = max(foam, max(core, side)*s); stir = max(stir, (1.0 - smoothstep(w, w*1.6, r))*exp(-age/16.0)*s); }
  return vec2(foam, stir); }
float hullFoam(vec2 w){ float m = 0.0; // бурун вдоль борта, сильнее у носа и на ходу
  for (int i = 0; i < uHullN; i++) { vec4 h = uHull[i], s = uHullS[i]; vec2 d = w - h.xy; vec2 q = vec2(d.x*h.w - d.y*h.z, d.x*h.z + d.y*h.w)/s.xy; float r = length(vec2(q.x*(1.0 + 0.30*smoothstep(0.2, 1.0, q.y)), q.y)), out1 = (r - 0.86)*s.x; q.y = clamp(q.y, -1.0, 1.0); // дальше кормы границы ниже поменялись бы местами
    m = max(m, smoothstep(-0.9, 0.0, out1)*(1.0 - smoothstep(0.1, 0.5 + 0.55*s.z*(0.5 + 0.5*q.y), out1))*clamp(0.35 + 0.22*s.z*(1.0 + 0.8*q.y), 0.0, 1.0)*s.w); }
  return m; }`;
export const wakeUniforms = () => ({ uWk: { value: Array.from({ length: NW }, () => new THREE.Vector4()) }, uWkS: { value: Array.from({ length: NW }, () => new THREE.Vector2()) }, uWkN: { value: 0 }, uHullN: { value: 0 }, uHull: { value: Array.from({ length: NH }, () => new THREE.Vector4()) }, uHullS: { value: Array.from({ length: NH }, () => new THREE.Vector4()) } });
// boats: [{ k(t): сила, size(): [ширина, длина], rest(t): точка без качки, now(t): точка с качкой }]. Прошлое берётся на общей сетке времени, поэтому след не дрожит
export function setWakes(u, boats, t) {
  const B = boats.slice(0, NH), per = B.length ? Math.floor(NW / B.length) : 0, dt = 14 / (per - 2 || 1); let n = 0;
  for (const b of B) {
    const [w, l] = b.size(), j0 = Math.floor(t / dt), pts = [t, ...Array.from({ length: per - 2 }, (_, i) => (j0 - i) * dt)].map(s => { const e = b.rest(s); return [e.p[0] - Math.sin(e.yaw) * l * .42, e.p[2] - Math.cos(e.yaw) * l * .42, t - s, b.k(s)]; });
    pts.forEach((p, i) => { const q = pts[Math.min(i + 1, pts.length - 1)], o = pts[Math.max(0, i - 1)], v = Math.hypot(q[0] - o[0], q[1] - o[1]) / Math.max(1e-3, q[2] - o[2]); u.uWk.value[n].set(p[0], p[1], p[2], p[3] * smooth(.25, 3, v) * (1 - smooth(9, 13.5, p[2]))); u.uWkS.value[n++].set(w / 2, v); }); u.uWk.value[n].set(0, 0, 0, 0); u.uWkS.value[n++].set(1, 0);
  }
  u.uWkN.value = n; u.uHullN.value = B.length;
  B.forEach((b, i) => { const [w, l] = b.size(), e = b.now(t), h = .2, p = b.rest(t - h).p, q = b.rest(t + h).p, v = Math.hypot(q[0] - p[0], q[2] - p[2]) / 2 / h; u.uHull.value[i].set(e.p[0], e.p[2], Math.sin(e.yaw), Math.cos(e.yaw)); u.uHullS.value[i].set(w / 2, l / 2, Math.min(3, v / 3), b.k(t)); });
}

// ---------- поверхность ----------
// Сетка едет вместе с камерой: рядом ячейки в сантиметры, у горизонта в сотни метров. Волны короче ячейки берутся уже сглаженными, поэтому сетка не дрожит
function seaGrid(R = 11500, na = 768) {
  const q = 1 + TAU / na, nr = Math.ceil(Math.log(R / .35) / Math.log(q)) + 1, P = new Float32Array((1 + na * nr) * 3), nrm = new Float32Array(P.length).map((_, i) => (i % 3 === 1 ? 1 : 0)), I = new Uint32Array(na * 3 + na * (nr - 1) * 6); let i = 3, k = 0; P[1] = .01;
  for (let a = 0; a < nr; a++) { const r = .35 * q ** a; for (let b = 0; b < na; b++) { const f = b / na * TAU; P[i++] = Math.cos(f) * r; P[i++] = r * TAU / na; P[i++] = Math.sin(f) * r; } } // y хранит размер ячейки
  for (let b = 0; b < na; b++) { const n = (b + 1) % na; I[k++] = 0; I[k++] = 1 + n; I[k++] = 1 + b; for (let a = 0; a < nr - 1; a++) { const p = 1 + a * na + b, s = 1 + a * na + n; I[k++] = p; I[k++] = s; I[k++] = p + na; I[k++] = s; I[k++] = s + na; I[k++] = p + na; } }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3)); g.setIndex(new THREE.BufferAttribute(I, 1)); return g;
}
const HEAD = /* glsl */`uniform vec4 wBox; uniform vec4 uTile; uniform sampler2D tBed; varying vec2 vX0; varying float vFade, vUp; varying vec3 vWW;\n#define seaBed(p) texture2D(tBed, ((p) - wBox.xy)/wBox.zw + 0.5).r\n`;

// bed - текстура глубин, sea - волны. Возвращает { mesh, update(t), dispose }
export function seaMesh(d, sea, bed, gl, extra) {
  const T = new Tiles(gl, sea), [cx, cz, sx, sz] = sea.box, c = x => { const k = new THREE.Color(x); return { value: new THREE.Vector3(k.r, k.g, k.b) }; };
  const uni = { ...MIRROR, ...extra, tBed: { value: bed }, tWave: { value: T.map.textures[0] }, tSlope: { value: T.map.textures[1] }, tTrail: { value: T.trail.texture }, tLace: { value: T.lace.texture }, wBox: { value: new THREE.Vector4(cx, cz, sx, sz) }, uTile: { value: new THREE.Vector4(...sea.L.map(l => 1 / l), N) }, uSea: { value: new THREE.Vector4(sea.H, 1.4 * sea.H + .2, d.waves ?? 1, d.reach ?? 60) }, uFoam: { value: new THREE.Vector4(...sea.foam) }, uGlowC: c(d.scatter || '#1d7a70') };
  const m = patch(new THREE.MeshStandardMaterial({ color: d.color || '#0a1c22', roughness: .06, metalness: 0, transparent: sea.shore }), 'sea', s => {
    s.vertexShader = rep(rep(s.vertexShader, '#include <common>', '#include <common>\nuniform highp sampler2DArray tWave; uniform vec4 uSea;\n' + HEAD), '#include <begin_vertex>', `#include <begin_vertex>
      { vec2 p = clamp(cameraPosition.xz + position.xz, wBox.xy - 0.5*wBox.zw, wBox.xy + 0.5*wBox.zw), n = position.y*uTile.xy*uTile.w; // сколько точек плитки в одной ячейке сетки
      vX0 = p; vFade = smoothstep(0.0, uSea.y, seaBed(p)); vec3 w = (textureLod(tWave, vec3(p*uTile.x, 0.0), log2(max(n.x, 1.0))).xyz + textureLod(tWave, vec3(p*uTile.y, 1.0), log2(max(n.y, 1.0))).xyz)*vFade;
      vUp = w.y; transformed = vec3(p.x - wBox.x + w.x, w.y, p.y - wBox.y + w.z); vWW = (modelMatrix*vec4(transformed, 1.0)).xyz; }`);
    s.fragmentShader = rep(s.fragmentShader, '#include <common>', '#include <common>\n' + HEAD + 'uniform highp sampler2DArray tWave, tSlope; uniform sampler2D tTrail, tLace, tRefl; uniform mat4 uReflM; uniform float uMirOn; uniform vec4 uSea, uFoam, uAir; uniform vec3 uGlowC;');
    s.fragmentShader = rep(s.fragmentShader, '#include <fog_pars_fragment>', `#include <fog_pars_fragment>\n${SKY_FN}\n${WAKE_GLSL}
      float micro(vec2 p){ return aF(p*2.3 + uTime*vec2(0.55, 0.3), 3)*0.5 + aF(p*7.1 - uTime*vec2(0.5, 1.1), 2)*0.13; }
      // отражение: небо берётся по направлению луча, предметы - из зеркального вида, если луч туда попадает
      vec3 seaMirror(vec3 v, vec3 n, float a){ vec3 s = vec3(0.0); float w = 0.0, j = 6.2831853*fract(52.9829189*fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))) + uTime*61.0);
        for (int i = 0; i < 8; i++) { float r = sqrt((float(i) + 0.5)/8.0), t = float(i)*2.39996 + j; vec3 h = normalize(n + vec3(cos(t), 0.0, sin(t))*r*a), d = reflect(-v, h); float low = smoothstep(0.02, -0.25, d.y); d.y = abs(d.y) + 0.003; d = normalize(d);
          vec3 c = skySeen(d); if (uMirOn > 0.0) { vec4 q = uReflM*vec4(vWW + d*uSea.w, 1.0); if (q.w > 0.0) { vec2 u = q.xy/q.w, e = smoothstep(vec2(0.0), vec2(0.07), u)*smoothstep(vec2(1.0), vec2(0.93), u); c = mix(c, textureLod(tRefl, clamp(u, 0.002, 0.998), a*7.0).rgb, e.x*e.y*uMirOn); } }
          s += c*mix(1.0, 0.45, low); w += 1.0; } // луч вниз попал бы в соседнюю волну: она темнее неба
        return s/w; }`);
    s.fragmentShader = rep(s.fragmentShader, '#include <map_fragment>', `
      float wDist = distance(cameraPosition, vWW), wNear = 1.0 - smoothstep(8.0, 90.0, wDist), wDeep = seaBed(vX0) + vUp; vec3 wV = normalize(cameraPosition - vWW); const mat2 wR = mat2(0.82, 0.57, -0.57, 0.82);
      vec3 u0 = vec3(vX0*uTile.x, 0.0), u1 = vec3(vX0*uTile.y, 1.0), u2 = vec3(vX0*uTile.z, 2.0), u3 = vec3(wR*vX0*uTile.z*0.71 + 0.37, 2.0); // рябь берётся дважды под углом: плитка не читается
      vec4 s0 = texture(tSlope, u0), s1 = texture(tSlope, u1), s2 = texture(tSlope, u2), s3 = texture(tSlope, u3); s3.xy = s3.xy*wR; float ww = uSea.z;
      vec2 sl = (s0.xy + s1.xy + (s2.xy*0.8 + s3.xy*0.6)*ww)*vFade, jc = (s0.zw + s1.zw)*vFade; float rest = 1.0 - vFade; // у берега, где волна погасла, остаётся рябь
      float wVar = (max(texture(tWave, u0).w - dot(s0.xy, s0.xy), 0.0) + max(texture(tWave, u1).w - dot(s1.xy, s1.xy), 0.0) + max(texture(tWave, u2).w - dot(s2.xy, s2.xy), 0.0)*ww*ww)*vFade*vFade;
      { float e = 0.05, h0 = micro(vX0); sl += vec2(micro(vX0 + vec2(e, 0.0)) - h0, micro(vX0 + vec2(0.0, e)) - h0)/e*ww*(0.05*wNear + 0.10*rest*(1.0 - smoothstep(40.0, 300.0, wDist))); }
      // пена: свежая на сжатом гребне, старая - где гребень уже прошёл, плюс след и бурун у борта
      vec2 wk = wakeAt(vX0); float fresh = smoothstep(uFoam.w, uFoam.z, (1.0 + jc.x)*(1.0 + jc.y));
      vec2 l0 = texture(tLace, vX0/9.0).rg, l1 = texture(tLace, (wR*vX0)/2.7 + 0.2).rg, l2 = texture(tLace, vX0/61.0).rg, wq = vec2(dot(vX0, vec2(uAir.y, -uAir.x)), dot(vX0, uAir.xy)); float net = clamp(l0.r*0.62 + l1.r*0.5, 0.0, 1.0);
      // ветер вытягивает старую пену в полосы, а край пятна рвёт: ровного контура у неё не бывает
      float strip = smoothstep(0.36, 0.62, texture(tLace, wq*vec2(1.0/23.0, 1.0/130.0)).g*0.55 + texture(tLace, wq*vec2(1.0/6.0, 1.0/37.0) + 0.4).g*0.45);
      vec2 tear = (vec2(l2.g, texture(tLace, vX0.yx/47.0 + 0.3).g) - 0.5)*14.0 + (vec2(l0.g, texture(tLace, vX0.yx/8.0 + 0.6).g) - 0.5)*4.0; float old = texture(tTrail, (vX0 + tear)*uTile.x).r*vFade;
      float amt = clamp(max(max(fresh*(0.55 + 0.9*l0.g)*smoothstep(-0.05, 0.30, vUp/max(uSea.x, 0.05)), /* рвётся гребень, а не ложбина */ old*(0.28 + 0.52*strip)), max(wk.x, hullFoam(vWW.xz))*(0.55 + 0.9*l0.g)), 0.0, 1.0), px = length(fwidth(vX0)), soft = mix(0.16, 0.60, smoothstep(0.15, 1.6, px)); // вдали ячейки меньше пикселя: там пена - ровная доля белого
      float foam = smoothstep(1.0 - amt*1.12 - soft, 1.0 - amt*1.12 + soft, net)*smoothstep(0.03, 0.22, amt), edge = (1.0 - smoothstep(0.02, 0.45, wDeep + 0.12*sin(uTime*0.9 + l2.g*18.0)))*net; foam = clamp(max(foam, edge*0.7), 0.0, 1.0);
      sl *= 1.0 - 0.45*wk.y; vec3 wN = normalize(vec3(-sl.x/max(1.0 + jc.x, 0.25), 1.0, -sl.y/max(1.0 + jc.y, 0.25))); wN.xz += foam*wNear*0.30*(vec2(net, l1.g) - vec2(0.55, 0.45)); { float f = dot(wN, wV); wN = normalize(wN + wV*max(0.02 - f, 0.0)); } // отвёрнутых от камеры граней не видно
      vec3 wBody = mix(diffuseColor.rgb*2.4 + vec3(0.010, 0.022, 0.018), diffuseColor.rgb, 1.0 - exp(-max(wDeep, 0.0)*0.5)); wBody = mix(wBody, uGlowC*0.35, clamp(wk.y*0.35 + old*0.25, 0.0, 0.5)); // под пеной вода светлее от пузырьков
      diffuseColor.rgb = mix(wBody, vec3(0.80, 0.84, 0.86)*(0.72 + 0.28*net), foam); diffuseColor.a = smoothstep(-0.02, 0.30, wDeep);`);
    s.fragmentShader = rep(s.fragmentShader, '#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n roughnessFactor = mix(clamp(sqrt(sqrt(wVar + 0.0004)), roughnessFactor, 0.75), 0.92, foam);');
    s.fragmentShader = rep(s.fragmentShader, '#include <normal_fragment_maps>', 'normal = normalize(mat3(viewMatrix)*wN);');
    s.fragmentShader = rep(s.fragmentShader, '#include <lights_fragment_end>', `#include <lights_fragment_end>
      { float sg = sqrt(wVar), nv = clamp(dot(wN, wV), 0.0, 1.0), fr = 0.02 + 0.98*pow(1.0 - nv, 5.0*exp(-2.2*sg))/(1.0 + 14.0*sg*sqrt(sg)), H = clamp(vUp/max(uSea.x, 0.05), -0.5, 1.4); // шершавая вода отражает меньше гладкой
        // свет сквозь гребень: солнце за волной, тонкая вода наверху светится. directLight - солнце, уже с тенью
        float thru = max(dot(uSunDir, -wV), 0.0); thru *= thru; thru *= thru; float slant = 0.5 - 0.5*dot(uSunDir, wN), up2 = max(H + 0.25, 0.0);
        vec3 glow = uGlowC*(directLight.color*RECIPROCAL_PI*(2.6*up2*thru*slant*slant*slant + 0.16*up2*nv*nv + 0.05*max(dot(wN, uSunDir), 0.0)) + mix(uZen, uHor, 0.5)*0.10*(0.4 + up2));
        float spec = max(reflectedLight.directSpecular.r, max(reflectedLight.directSpecular.g, reflectedLight.directSpecular.b)); // мягкий предел на блики: иначе от каждой волны полоса через кадр
        float f1 = 1.0 - foam, keep = (1.0 - fr*f1); reflectedLight.directDiffuse *= keep; reflectedLight.indirectDiffuse *= keep; reflectedLight.directDiffuse += glow*f1*(1.0 - fr);
        reflectedLight.directSpecular *= f1/(1.0 + spec/9.0); reflectedLight.indirectSpecular = seaMirror(wV, wN, clamp(sg*1.1, 0.004, 0.5))*fr*f1; }`);
  }, uni);
  const mesh = new THREE.Mesh(seaGrid(), m); mesh.frustumCulled = false; mesh.receiveShadow = true; m.addEventListener('dispose', () => { T.dispose(); bed.dispose(); }); return { mesh, uni, update: t => T.update(t) };
}
