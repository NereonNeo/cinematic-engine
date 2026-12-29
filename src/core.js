// Ядро: полноэкранные проходы, общие uniform-ы, атмосфера для всех материалов, математика и значения во времени.
// FSPass, rt, sunTransmittance и приём с заменой fog-чанков: MIT, (c) 2026 Michael Heina (см. LICENSES).
import * as THREE from 'three';

// ---------- математика ----------
export const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
export const EASE = {
  linear: x => x, in: x => x * x, out: x => 1 - (1 - x) * (1 - x), inout: x => x * x * (3 - 2 * x),
  smooth: x => x * x * x * (x * (6 * x - 15) + 10), expo: x => (x >= 1 ? 1 : 1 - 2 ** (-10 * x)), hold: x => (x >= 1 ? 1 : 0),
};
export const ease = (n, x) => (EASE[n] || EASE.inout)(clamp(x));
export function rng(seed) { // mulberry32
  let a = seed >>> 0;
  return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const h2 = (x, y, s) => { let n = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(s, 1274126177); n = Math.imul(n ^ (n >>> 13), 1274126177); return ((n ^ (n >>> 16)) >>> 0) / 4294967296; };
export function noise2(x, y, s = 0) {
  const i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j, a = u * u * (3 - 2 * u), b = v * v * (3 - 2 * v);
  return lerp(lerp(h2(i, j, s), h2(i + 1, j, s), a), lerp(h2(i, j + 1, s), h2(i + 1, j + 1, s), a), b);
}
export function fbm(x, y, oct = 5, s = 0) { let a = .5, r = 0, n = 0; for (let i = 0; i < oct; i++) { r += a * noise2(x, y, s + i); n += a; x = x * 2.03 + 17.1; y = y * 2.03 + 9.7; a *= .5; } return r / n; }

// ---------- значения во времени ----------
// 5 | [1,2,3] | "текст" | {from,to,t0,t1,ease} | {keys:[[t, значение, ease?], ...]}
// ease "spline" у keys: гладкая кривая через все ключи, без остановки в каждом
const mixV = (a, b, k) => Array.isArray(a) ? a.map((v, i) => mixV(v, b[i], k)) : typeof a === 'number' ? lerp(a, b, k) : k < 1 ? a : b;
export const isAnim = v => v && typeof v === 'object' && !Array.isArray(v) && ('keys' in v || ('from' in v && 'to' in v));
function bend(b, c, a, d, x, h, ha, hd) { // кубика Эрмита между b и c, наклон в ключах берётся по соседям a и d
  if (Array.isArray(b)) return b.map((_, i) => bend(b[i], c[i], a?.[i], d?.[i], x, h, ha, hd));
  const s = (c - b) / h, m = a === undefined ? s : (c - a) / ha, n = d === undefined ? s : (d - b) / hd, y = x * x, z = y * x; return (2 * z - 3 * y + 1) * b + (z - 2 * y + x) * h * m + (3 * y - 2 * z) * c + (z - y) * h * n;
}
// Общий разбор анимации. f превращает каждый ключ в число или точку: так один код ведёт и числа, и взгляд с объекта на объект, и фокус
export function track(v, t, span = 1, f = x => x) {
  if (!v.keys) { const a = v.t0 ?? 0, b = v.t1 ?? span, k = ease(v.ease, (t - a) / Math.max(1e-6, b - a)); return k <= 0 ? f(v.from) : k >= 1 ? f(v.to) : mixV(f(v.from), f(v.to), k); }
  const k = v.keys, n = k.length - 1; if (t <= k[0][0]) return f(k[0][1]); if (t >= k[n][0]) return f(k[n][1]);
  let i = 1; while (t >= k[i][0]) i++; const p = k[i - 1], q = k[i], h = q[0] - p[0], x = (t - p[0]) / h, e = q[2] || v.ease, A = f(p[1]);
  if (e !== 'spline' || typeof A === 'string') return mixV(A, f(q[1]), ease(e, x));
  const o = k[i - 2], r = k[i + 1]; return bend(A, f(q[1]), o && f(o[1]), r && f(r[1]), x, h, o && q[0] - o[0], r && r[0] - p[0]);
}
export const val = (v, t, span = 1) => isAnim(v) ? track(v, t, span) : v;
export function resolve(o, t, span) { // рекурсивно считает все анимированные значения
  if (isAnim(o)) return val(o, t, span);
  if (Array.isArray(o) || !o || typeof o !== 'object') return o;
  const r = {}; for (const k in o) r[k] = resolve(o[k], t, span); return r;
}
export function merge(a, b) {
  if (b === undefined) return a;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) || Array.isArray(b) || isAnim(a) || isAnim(b)) return b;
  const r = { ...a }; for (const k in b) r[k] = merge(a[k], b[k]); return r;
}

// ---------- полноэкранный проход ----------
const FS_GEO = new THREE.BufferGeometry();
FS_GEO.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
const FS_CAM = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
export class FSPass {
  constructor(frag, uniforms = {}) {
    this.mat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader: 'in vec3 position; out vec2 vUv; void main(){ vUv = position.xy*0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: 'precision highp float;\nprecision highp int;\nprecision highp sampler2D;\nprecision highp sampler2DShadow;\nprecision highp sampler3D;\nin vec2 vUv;\nlayout(location=0) out vec4 o;\n' + frag,
      uniforms, depthTest: false, depthWrite: false,
    });
    this.u = this.mat.uniforms; this.mesh = new THREE.Mesh(FS_GEO, this.mat); this.mesh.frustumCulled = false;
  }
  render(r, target, layer = 0) { r.setRenderTarget(target, layer); r.render(this.mesh, FS_CAM); }
}
export const rt = (w, h, o = {}) => new THREE.WebGLRenderTarget(Math.max(1, w | 0), Math.max(1, h | 0), {
  type: THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false, generateMipmaps: false, ...o });

// ---------- общие uniform-ы ----------
export const U = {
  uTime: { value: 0 }, uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uSunCol: { value: new THREE.Vector3(1, 1, 1) },
  uZen: { value: new THREE.Vector3() }, uHor: { value: new THREE.Vector3() }, uHazeSun: { value: new THREE.Vector3() },
  uFogP: { value: new THREE.Vector4() },   // плотность у земли, спад по высоте, опорная высота, равномерная
  uCloud: { value: new THREE.Vector4() },  // покрытие, плотность, размер (м), скорость (м/с)
  uCloudSh: { value: 0 }, uStars: { value: 0 },
  uCloudV: { value: new THREE.Vector4() }, // объёмные: 0 - выключены, сдвиг покрытия, размер карты погоды (м), низ облаков (м)
  uCloudW: { value: new THREE.Vector2() }, // насколько ветер уже унёс облака (м)
  uSkyOn: { value: 0 }, tSky: { value: null }, uSkyV: { value: new THREE.Vector4(0, 1, 0, 1) }, uDisc: { value: 1 }, // готовое небо плана и его окно, виден ли солнечный диск
  tWeather: { value: null }, uAir: { value: new THREE.Vector4(-1, 0, 0, 0) }, // ветер у земли: направление xz, сила, порывистость
};
export const ATMO = /* glsl */`
uniform vec3 uSunDir, uSunCol, uZen, uHor, uHazeSun; uniform vec4 uFogP, uCloud; uniform float uTime, uCloudSh, uStars; uniform vec4 uCloudV; uniform vec2 uCloudW; uniform sampler2D tWeather;
float aH(vec2 p){ vec3 q = fract(vec3(p.xyx)*0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y)*q.z); }
float aN(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0 - 2.0*f);
  return mix(mix(aH(i), aH(i + vec2(1,0)), f.x), mix(aH(i + vec2(0,1)), aH(i + vec2(1,1)), f.x), f.y); }
float aF(vec2 p, int oct){ float a = 0.5, s = 0.0, n = 0.0; for (int i = 0; i < oct; i++) { s += a*aN(p); n += a; p = mat2(1.6, 1.2, -1.2, 1.6)*p + 7.3; a *= 0.5; } return s/n; }
vec3 atmoHaze(vec3 d){ float s = max(dot(normalize(d.xz + 1e-5), normalize(uSunDir.xz + 1e-5)), 0.0); return mix(uHor, uHazeSun, s*s*0.85); }
vec3 atmoSky(vec3 d){
  float y = clamp(d.y, 0.0, 1.0), sa = max(dot(d, uSunDir), 0.0);
  vec3 c = mix(mix(uHor, uZen, 0.45), uZen, smoothstep(0.0, 0.7, y));
  c = mix(atmoHaze(d), c, smoothstep(0.0, 0.32, pow(y, 0.8)));
  return c + uSunCol*(0.16*pow(sa, 6.0) + 0.7*pow(sa, 60.0));
}
float atmoCover(vec2 xz, int oct){ vec2 q = (xz - uCloudW)/uCloud.z;
  float n = aF(q, oct)*0.75 + aF(q*0.31 + 5.0, 3)*0.25; return smoothstep(1.0 - uCloud.x, 1.0 - uCloud.x + 0.28, n*1.25 - 0.1); }
// покрытие объёмных облаков: одно и то же для самих облаков и их теней. wq - точка с учётом сдвига ветром
float atmoCoverV(vec2 wq){ float c = clamp(textureLod(tWeather, wq/uCloudV.z, 0.0).r + uCloudV.y, 0.0, 1.0), m = textureLod(tWeather, wq/(uCloudV.z*2.7) + vec2(0.71, 0.23), 0.0).r + uCloudV.y;
  return clamp(max(c, smoothstep(0.42, 0.80, m)*0.55*step(0.02, c + m - 0.45)), 0.0, 1.0)*uCloudV.x; }
float atmoCloudShadow(vec3 wp){ if (uCloudSh < 0.01) return 0.0;
  if (uCloudV.x > 0.0) return smoothstep(0.32, 0.52, atmoCoverV(wp.xz + uSunDir.xz*(uCloudV.w + 600.0 - wp.y)/max(uSunDir.y, 0.12) - uCloudW))*uCloudSh;
  return atmoCover(wp.xz + uSunDir.xz*(1500.0 - wp.y)/max(uSunDir.y, 0.12), 3)*uCloudSh; }
float atmoFogOD(vec3 cam, vec3 v){ float b = uFogP.y, L = length(v), dy = v.y, k = abs(b*dy) > 1e-4 ? (1.0 - exp(-b*dy))/(b*dy) : 1.0;
  return uFogP.x*exp(-b*max(cam.y - uFogP.z, -20.0))*k*L + uFogP.w*L; }
vec3 atmoApply(vec3 col, vec3 wp, vec3 cam){
  vec3 v = wp - cam; float T = exp(-atmoFogOD(cam, v));
  col *= 1.0 - 0.55*atmoCloudShadow(wp);
  return col*T + atmoHaze(normalize(v))*(1.0 - T);
}`;

// Туман three.js заменяется нашей атмосферой: она действует на любой материал с fog: true.
export function installAtmosphere() {
  const C = THREE.ShaderChunk;
  C.fog_pars_vertex = '#ifdef USE_FOG\n varying vec3 vAtmoV;\n#endif\n';
  C.fog_vertex = '#ifdef USE_FOG\n vAtmoV = mvPosition.xyz;\n#endif\n';
  C.fog_pars_fragment = '#ifdef USE_FOG\n varying vec3 vAtmoV;\n' + ATMO + '\n#endif\n';
  C.fog_fragment = `#ifdef USE_FOG
  { vec3 aW = cameraPosition + transpose(mat3(viewMatrix))*vAtmoV; gl_FragColor.rgb = atmoApply(gl_FragColor.rgb, aW, cameraPosition);
    float aM = max(gl_FragColor.r, max(gl_FragColor.g, gl_FragColor.b)); gl_FragColor.rgb *= min(1.0, 14.0/max(aM, 1e-3)); }
#endif\n`;
}
// Каждый материал проходит через patch(): получает атмосферу и, если нужно, свой шейдерный код (hook).
export function patch(mat, key = '', hook = null, extra = null) {
  mat.onBeforeCompile = s => { Object.assign(s.uniforms, U, extra || {}); if (hook) hook(s); };
  mat.customProgramCacheKey = () => 'cine|' + key; mat.fog = true; return mat;
}
export function rep(src, a, b) { if (!src.includes(a)) throw new Error('шейдер: не найден фрагмент ' + a); return src.replace(a, b); }

// ---------- цвет солнца по высоте над горизонтом ----------
const A = { Rg: 6360, Rt: 6460, bR: [5.802e-3, 13.558e-3, 33.1e-3], bM: 3.996e-3 + 4.4e-3, bO: [0.65e-3, 1.881e-3, 0.085e-3] };
export function sunTransmittance(sunY, h = .1, dust = 1.8) {
  const oy = A.Rg + h, sx = Math.sqrt(Math.max(0, 1 - sunY * sunY)), b = oy * sunY, c = oy * oy - A.Rt * A.Rt, len = -b + Math.sqrt(Math.max(0, b * b - c)), N = 64;
  let R = 0, M = 0, O = 0;
  for (let i = 0; i < N; i++) {
    const t = ((i + .5) / N) ** 2 * len, dt = (2 * (i + .5) / N) * (len / N), alt = Math.max(0, Math.hypot(sx * t, oy + sunY * t) - A.Rg);
    R += Math.exp(-alt / 8) * dt; M += Math.exp(-alt / 1.2) * dt; O += Math.max(0, 1 - Math.abs(alt - 25) / 15) * dt;
  }
  return [0, 1, 2].map(k => Math.exp(-(A.bR[k] * R + A.bM * dust * M + A.bO[k] * O)));
}
