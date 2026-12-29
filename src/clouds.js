// Объёмные облака: шум и марш лучей по мотивам sky.js, MIT, (c) 2026 Michael Heina (см. LICENSES).
// Небо плана считается один раз в буфер «азимут × высота», который покрывает всё, что увидит камера, и дальше просто читается.
// Содержимое буфера определяется только его ключом, поэтому перемотка и параллельный рендер дают тот же кадр.
import * as THREE from 'three';
import { FSPass, rt, U, ATMO, clamp } from './core.js';
import { applySky } from './world.js';

const NOISE = /* glsl */`
uniform float uZ; uniform int uMode;
uvec3 pcg(uvec3 v){ v = v*1664525u + 1013904223u; v.x += v.y*v.z; v.y += v.z*v.x; v.z += v.x*v.y; v ^= v >> 16u; v.x += v.y*v.z; v.y += v.z*v.x; v.z += v.x*v.y; return v; }
vec3 h3(vec3 c, float per, float seed){ return vec3(pcg(uvec3(ivec3(mod(c, per))) + uvec3(uint(seed))))*(1.0/4294967295.0); }
float worley(vec3 p, float f, float seed){
  p *= f; vec3 id = floor(p), fr = fract(p); float md = 1e3;
  for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) for (int z = -1; z <= 1; z++) { vec3 k = vec3(float(x), float(y), float(z)), d = k + h3(id + k, f, seed) - fr; md = min(md, dot(d, d)); }
  return 1.0 - clamp(sqrt(md), 0.0, 1.0);
}
float grad(vec3 i, vec3 w, vec3 k, float f, float seed){ return dot(normalize(h3(i + k, f, seed)*2.0 - 1.0), w - k); }
float perlin(vec3 p, float f, float seed){
  p *= f; vec3 i = floor(p), w = fract(p), u = w*w*w*(w*(w*6.0 - 15.0) + 10.0);
  return mix(mix(mix(grad(i, w, vec3(0,0,0), f, seed), grad(i, w, vec3(1,0,0), f, seed), u.x), mix(grad(i, w, vec3(0,1,0), f, seed), grad(i, w, vec3(1,1,0), f, seed), u.x), u.y),
             mix(mix(grad(i, w, vec3(0,0,1), f, seed), grad(i, w, vec3(1,0,1), f, seed), u.x), mix(grad(i, w, vec3(0,1,1), f, seed), grad(i, w, vec3(1,1,1), f, seed), u.x), u.y), u.z);
}
float pfbm(vec3 p, float f, int oct, float seed){ float a = 1.0, s = 0.0, n = 0.0; for (int i = 0; i < oct; i++) { s += a*perlin(p, f, seed + float(i)*13.0); n += a; f *= 2.0; a *= 0.5; } return s/n; }
float wfbm(vec3 p, float f, float seed){ return worley(p, f, seed)*0.625 + worley(p, f*2.0, seed + 3.0)*0.25 + worley(p, f*4.0, seed + 7.0)*0.125; }
void main(){
  vec3 p = vec3(vUv, uZ);
  if (uMode == 0) { float n = clamp(pfbm(p, 4.0, 5, 1.0)*1.25 + 0.5, 0.0, 1.0), w = wfbm(p, 4.0, 11.0); o = vec4(mix(w, 1.0, n), w, wfbm(p, 8.0, 23.0), wfbm(p, 16.0, 37.0)); }
  else if (uMode == 1) o = vec4(wfbm(p, 2.0, 51.0), wfbm(p, 4.0, 63.0), wfbm(p, 8.0, 77.0), 1.0);
  else { vec3 q = vec3(vUv, 0.37); float c = clamp(pfbm(q, 3.0, 4, 91.0)*1.5 + 0.5, 0.0, 1.0), w = worley(vec3(vUv, 0.5), 6.0, 97.0);
    o = vec4(smoothstep(0.22, 0.80, mix(c, w, 0.32)), clamp(pfbm(q + 0.31, 2.0, 3, 131.0)*1.6 + 0.5, 0.0, 1.0), 0.0, 1.0); }
}`;

const MARCH = ATMO + /* glsl */`
uniform sampler3D tBase, tDetail; uniform vec3 uCam;
uniform vec4 uView;   // окно неба: азимут центра, полуширина, высота центра, полувысота (радианы)
uniform vec4 uBody;   // низ, верх (м), размер клубов (м), плотность
uniform vec4 uLit;    // сила солнца, сила неба, рваность краёв, шаг (1 - чистовой)
const float PR = 6360000.0, MAXD = 64000.0;
float hitAlt(vec3 ro, vec3 rd, float h){ float a = dot(rd.xz, rd.xz)*(0.5/PR), dh = h - ro.y; return 2.0*dh/(rd.y + sqrt(max(rd.y*rd.y + 4.0*a*dh, 0.0)) + 1e-9); }
float cloudD(vec3 p, bool fine, out float hh){
  float hN = (p.y + dot(p.xz, p.xz)*(0.5/PR) - uBody.x)/(uBody.y - uBody.x); hh = hN; if (hN <= 0.0 || hN >= 1.0) return 0.0;
  vec2 wq = p.xz - uCloudW; float cov = atmoCoverV(wq); if (cov <= 0.02) return 0.0;
  float top = mix(0.5, 1.0, clamp(textureLod(tWeather, wq/uCloudV.z, 0.0).g*0.55 + textureLod(tWeather, wq/(uCloudV.z*0.24) + vec2(0.37, 0.11), 0.0).g*0.75 - 0.12, 0.0, 1.0));
  hh = hN/top; if (hh >= 1.0) return 0.0;
  float prof = smoothstep(0.0, 0.09, hh)*smoothstep(1.0, 0.50, hh), c = cov*mix(1.0, 0.55, smoothstep(0.12, 0.95, hh));
  vec3 q = vec3(wq.x, p.y - uTime*0.6, wq.y); vec4 n = textureLod(tBase, q/uBody.z, 0.0); float wf = n.g*0.625 + n.b*0.25 + n.a*0.125;
  float d = clamp((n.r - (wf - 1.0))/(2.0 - wf), 0.0, 1.0)*prof - (1.0 - c); if (d <= 0.0) return 0.0;
  if (!fine) return min(d*2.5, 1.0);
  vec3 dq = (q + vec3(uTime*2.0, 0.0, uTime*1.3))/(uBody.z*0.11), dn = textureLod(tDetail, dq, 0.0).rgb;
  float hf = mix(dn.r*0.55 + dn.g*0.28 + dn.b*0.17, textureLod(tDetail, dq*3.7, 0.0).g, 0.22), bil = clamp(hh*4.0, 0.0, 1.0);
  float m = mix(hf, 1.0 - hf, bil)*uLit.z + (1.0 - n.b)*0.22*bil;
  return clamp((d - m)/(1.0 - min(m, 0.9))*2.5, 0.0, 1.0);
}
float hg(float c, float g){ float k = 1.0 + g*g - 2.0*g*c; return (1.0 - g*g)/(k*sqrt(k)); }
vec3 cloudLight(vec3 p, float d, float hh, float cosT, vec3 amb){
  float od = 0.0, ds = 60.0, acc = 0.0, h2;
  for (int i = 0; i < 6; i++) { od += cloudD(p + uSunDir*(acc + ds*0.5), i < 2, h2)*ds; acc += ds; ds *= 1.65; }
  float tau = od*0.006, ms = 0.0, a = 1.0, b = 1.0, c = 1.0;   // четыре порядка рассеяния: каждый шире, слабее и глубже
  for (int k = 0; k < 4; k++) { ms += a*exp(-tau*b)*(0.55 + 0.45*(mix(hg(cosT, 0.62*c), hg(cosT, -0.22*c), 0.42) + 0.025*hg(cosT, 0.86*c))); a *= 0.52; b *= 0.38; c *= 0.55; }
  float e = (exp(-tau) + 0.5*exp(-tau*0.35) + 0.25*exp(-tau*0.10))/1.75, powder = mix(1.0, 1.0 - exp(-d*9.0), 0.55*(1.0 - e)), hc = clamp(hh, 0.0, 1.0);
  float open = exp(-(cloudD(p + vec3(0.0, 170.0, 0.0), false, h2)*170.0 + cloudD(p + vec3(0.0, 520.0, 0.0), false, h2)*400.0)*0.0078);
  return uSunCol*(uLit.x*1.25*ms/2.05*powder) + amb*(open*(0.40 + 0.60*hc) + 0.38*(0.34 + 0.2*hc))*uLit.y*mix(0.78, 1.0, hc);
}
void main(){
  vec2 nd = vUv*2.0 - 1.0; float az = uView.x + nd.x*uView.y, el = uView.z + nd.y*uView.w; vec3 rd = vec3(sin(az)*cos(el), sin(el), cos(az)*cos(el)), hz = atmoHaze(rd);
  if (rd.y < -0.012) { o = vec4(hz, 0.0); return; }
  vec3 ro = vec3(uCam.x, min(uCam.y, uBody.x - 100.0), uCam.z), amb = mix(uZen, uHor, 0.75); amb = mix(amb, vec3(dot(amb, vec3(0.2126, 0.7152, 0.0722))), 0.35)*1.5;
  float t = hitAlt(ro, rd, uBody.x), t1 = min(hitAlt(ro, rd, uBody.y), MAXD), T = 1.0, cosT = dot(rd, uSunDir), j = fract(52.9829189*fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))); vec3 C = vec3(0.0);
  for (int i = 0; i < 350; i++) {
    if (t >= t1) break;
    float ds = max(32.0, t*0.0092)*uLit.w, tt = t + ds*j, hh; vec3 p = ro + rd*tt; float d = cloudD(p, true, hh);
    if (d > 0.002) { float a = 1.0 - exp(-d*uBody.w*ds); C += T*a*mix(hz, cloudLight(p, d, hh, cosT, amb), exp(-tt/30000.0)); T *= 1.0 - a; if (T < 0.012) { T = 0.0; break; } }
    t += ds;
  }
  float f = smoothstep(-0.012, 0.035, rd.y); o = vec4(min(C*f + hz*(1.0 - f), vec3(14.0)), T*f);   // цвет и доля неба, видимая сквозь облака
}`;

const D = Math.PI / 180, LOW = -1.5 * D;
export const FULL_SKY = { v: [0, Math.PI, (90 * D + LOW) / 2, (90 * D - LOW) / 2], ppr: 1.4, pos: [0, 2, 0] };
// окно неба для всех положений камеры за план: [{ pos, look, fov, roll, lean }]. null - неба в кадре нет. wide - запас для волн: они отражают небо далеко за краями кадра
export function skyWindow(poses, aspect, wide = false) {
  let a0 = 1e9, a1 = -1e9, top = -1e9, fov = 180, prev = null, full = false;
  for (const c of poses) {
    const d = c.look.map((v, i) => v - c.pos[i]), l = Math.hypot(...d) || 1, el = Math.asin(clamp(d[1] / l, -1, 1)), r = Math.abs(c.roll || 0) + (c.lean || 0), tv = Math.tan(c.fov * D / 2), th = tv * aspect; let az = Math.atan2(d[0], d[2]);
    if (prev !== null) az -= Math.round((az - prev) / (2 * Math.PI)) * 2 * Math.PI; prev = az; // облёт камеры не должен рваться на ±180°
    const near = Math.cos(el) - tv * Math.abs(Math.sin(el)); if (near < .2) full = true; const w = Math.atan2(th, Math.max(near, .2)) + r + 4 * D;
    a0 = Math.min(a0, az - w); a1 = Math.max(a1, az + w); top = Math.max(top, el + c.fov * D / 2 + r * aspect + 3 * D); fov = Math.min(fov, c.fov);
  }
  if (wide) { top = 80 * D; a0 -= 40 * D; a1 += 40 * D; }
  if (top < LOW) return null; top = clamp(top, 6 * D, 90 * D); full ||= a1 - a0 >= 2 * Math.PI; const m = poses[poses.length >> 1];
  return { v: [full ? 0 : (a0 + a1) / 2, full ? Math.PI : (a1 - a0) / 2, (top + LOW) / 2, (top - LOW) / 2], ppr: 1 / (fov * D), pos: m.pos };
}
const breathe = () => new Promise(ok => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); ok(); }; c.port2.postMessage(0); });

export class Clouds {
  constructor(renderer) { this.r = renderer; this.slots = new Map(); }
  noise() { // тайловые объёмы шума и карта погоды, один раз на запуск
    const r = this.r, pass = new FSPass(NOISE, { uZ: { value: 0 }, uMode: { value: 0 } }), O = { format: THREE.RGBAFormat, type: THREE.UnsignedByteType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, depthBuffer: false, generateMipmaps: false };
    const cube = (n, mode) => { const t = new THREE.WebGL3DRenderTarget(n, n, n, O); t.texture.wrapR = THREE.RepeatWrapping; pass.u.uMode.value = mode; for (let z = 0; z < n; z++) { pass.u.uZ.value = (z + .5) / n; pass.render(r, t, z); if (z % 16 === 15) this.sync(); } return t; };
    const base = cube(128, 0), detail = cube(32, 1), map = new THREE.WebGLRenderTarget(512, 512, O); pass.u.uMode.value = 2; pass.render(r, map); pass.mat.dispose(); U.tWeather.value = map.texture;
    this.pass = new FSPass(MARCH, { ...U, tBase: { value: base.texture }, tDetail: { value: detail.texture }, uCam: { value: new THREE.Vector3() }, uView: { value: new THREE.Vector4() }, uBody: { value: new THREE.Vector4() }, uLit: { value: new THREE.Vector4() } });
  }
  sync() { const gl = this.r.getContext(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, this.b8 ||= new Uint8Array(4)); } // ждём видеокарту, чтобы не копить очередь
  // L - вид на момент облаков, time - время площадки, win - окно, step: 1 чистовой, больше - быстрее и грубее
  async prepare(id, L, time, win, step, vh) {
    if (!win) return null; if (!this.pass) this.noise(); applySky(L, time);
    const c = L.clouds, u = this.pass.u, ppr = win.ppr * vh * (step > 1 ? .4 : .7), W = clamp(Math.round(2 * win.v[1] * ppr), 256, 4096), H = clamp(Math.round(2 * win.v[3] * ppr), 96, 2048);
    u.uView.value.fromArray(win.v); u.uCam.value.fromArray(win.pos); u.uBody.value.set(c.base, c.base + Math.max(200, c.thick), c.size * 4, .1 * c.density); u.uLit.value.set(1.7 * c.light * L.sun.intensity / 4.2, 1, c.detail, step);
    const key = [W, H, time, ...['uView', 'uCam', 'uBody', 'uLit', 'uSunDir', 'uSunCol', 'uZen', 'uHor', 'uHazeSun', 'uCloudV', 'uCloudW'].flatMap(k => u[k].value.toArray())].join();
    let s = this.slots.get(id); if (s?.key === key) return s;
    if (s && (s.W !== W || s.H !== H)) { s.rt.dispose(); s = null; }
    s ||= { rt: rt(W, H, { wrapS: THREE.RepeatWrapping }), W, H }; s.key = null; s.view = win.v; this.slots.delete(id); this.slots.set(id, s);
    if (this.slots.size > 4) { const [k, old] = this.slots.entries().next().value; old.rt.dispose(); this.slots.delete(k); }
    const nx = step > 1 ? 4 : 8, ny = step > 1 ? 2 : 6, tw = Math.ceil(W / nx), th = Math.ceil(H / ny), t = s.rt; t.scissorTest = true; // по плиткам: одна длинная команда может уронить видеодрайвер
    const one = this.f32 ||= new Float32Array(4), gl = this.r.getContext();
    for (let y = 0; y < ny; y++) { for (let x = 0; x < nx; x++) { t.scissor.set(x * tw, y * th, Math.min(tw, W - x * tw), Math.min(th, H - y * th)); this.pass.render(this.r, t); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, one); } await breathe(); }
    t.scissorTest = false; s.key = key; return s;
  }
  clear() { this.slots.forEach(s => s.rt.dispose()); this.slots.clear(); }
}
