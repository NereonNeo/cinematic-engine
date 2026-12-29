// Мир съёмочной площадки: солнце, небо, туман, отражения, земля.
import * as THREE from 'three';
import { U, ATMO, patch, rep, sunTransmittance, fbm, noise2, smooth, lerp } from './core.js';

// Базовый «пакет вида». Канал, площадка и план переопределяют любые поля.
export const LOOK = {
  sun: { el: 28, az: 135, intensity: 4.2, color: null, shadowRadius: 45, shadowSize: 2048 },
  sky: { zenith: null, horizon: null, brightness: 1, stars: 0, env: 1 },
  clouds: { cover: .45, density: .9, size: 2600, speed: 12, shadows: .6, volume: false, live: false, base: 1250, thick: 5500, light: 1, detail: .4 }, // volume - объёмные; live - пересчитывать каждый кадр
  wind: { speed: 4, dir: 270, gust: .6 }, // м/с, азимут «куда дует», порывистость
  fog: { density: .0005, falloff: .035, height: 0, uniform: .00008, color: null, sun: 1 }, // sun - насколько дымка у солнца окрашена его цветом
  beams: { strength: 1, dust: .002, height: 30, distance: 160 },
  lens: { distortion: .04, ca: .0018, edge: 3, vignette: .22, bloom: .06, halation: .085, streak: .05, ghosts: .008, shafts: 1.2, ao: 1.1 },
  grade: { exposure: 1.75, contrast: .5, saturation: 1.1, black: .002, gamma: .97, shadows: [.9, .985, 1.1], highlights: [1.045, 1, .91], tint: [1, 1, 1], grain: .035, grainSize: 1.35, auto: 0, key: .5, adapt: 1.5 }, // auto - сила автоэкспозиции, key - целевая яркость, adapt - привыкание в секундах
  shader: null, // путь к .glsl с функцией vec3 custom(vec3 col, vec2 uv, float t)
};

// облака поверх чистого неба c в направлении d: готовый буфер плана или плоский слой. Общее для купола и для отражений в волнах
export const SKY_FN = /* glsl */`uniform float uSkyOn; uniform sampler2D tSky; uniform vec4 uSkyV;
vec3 skyVeil(vec3 c, vec3 d, bool ready, int oct){
  if (ready && uSkyOn > 0.5 && d.y > -0.012) { // за краем окна небо продолжается своим же отражением, без шва
    float a = atan(d.x, d.z) - uSkyV.x; a = (mod(a + 3.14159265, 6.2831853) - 3.14159265)/uSkyV.y; a = 1.0 - abs(mod(a + 1.0, 4.0) - 2.0);
    vec4 k = textureLod(tSky, vec2(a, min((asin(clamp(d.y, -1.0, 1.0)) - uSkyV.z)/uSkyV.w, 0.998))*0.5 + 0.5, 0.0); c = k.rgb + c*k.a;
  }
  if (uCloudV.x <= 0.0 && d.y > 0.01 && uCloud.y > 0.0) {
    vec2 p = cameraPosition.xz + d.xz/d.y*1500.0; float dist = length(d.xz)/d.y*1500.0;
    float m = atmoCover(p, oct);
    if (m > 0.003) {
      float tw = atmoCover(p + normalize(uSunDir.xz + 1e-4)*uCloud.z*0.09, min(oct, 4)), sa = max(dot(d, uSunDir), 0.0);
      float lit = clamp(1.0 - tw*0.75 + (1.0 - m)*0.35, 0.12, 1.2);
      vec3 cc = uSunCol*(0.30 + 0.75*lit + 1.6*pow(sa, 10.0)*(1.0 - m)) + mix(uZen, uHor, 0.6)*0.55;
      float a = m*uCloud.y*smoothstep(0.01, 0.10, d.y)*exp(-dist/26000.0);
      c = mix(c, mix(atmoHaze(d), cc, exp(-dist/15000.0)), a);
    }
  }
  return c;
}
vec3 skySeen(vec3 d){ return min(skyVeil(atmoSky(d), d, true, 3), vec3(14.0)); }`;
const SKY_FRAG = /* glsl */`varying vec3 vD; uniform float uEnv, uDisc; uniform vec3 uGroundC; ${ATMO}\n${SKY_FN}
void main(){
  vec3 d = normalize(vD), c = atmoSky(d);
  if (uStars > 0.0 && d.y > 0.0) { vec2 q = vec2(atan(d.z, d.x)*95.0, asin(d.y)*120.0), i = floor(q); float h = aH(i);
    if (h > 0.985) { float r = length(fract(q) - 0.5 - 0.3*(vec2(aH(i + 3.1), aH(i + 8.7)) - 0.5)); c += uStars*smoothstep(0.16, 0.0, r)*(h - 0.985)*66.0*(0.8 + 0.2*sin(uTime*3.0 + h*900.0))*smoothstep(0.02, 0.2, d.y); } }
  if (uEnv < 0.5) { float s = dot(d, uSunDir); c += uSunCol*14.0*uDisc*smoothstep(0.99985, 0.99996, s); }
  c = skyVeil(c, d, uEnv < 0.5, 6);
  if (d.y < 0.0) c = mix(c, uEnv > 0.5 ? uGroundC*(uHor + uSunCol*0.35) : atmoHaze(d), smoothstep(0.0, -0.03, d.y));
  gl_FragColor = vec4(min(c, vec3(14.0)), 1.0);
}`;
const skyMat = env => new THREE.ShaderMaterial({
  side: THREE.BackSide, depthWrite: false, uniforms: { ...U, uEnv: { value: env }, uGroundC: { value: new THREE.Vector3(.3, .27, .2) } },
  vertexShader: env ? 'varying vec3 vD; void main(){ vD = position; gl_Position = projectionMatrix*modelViewMatrix*vec4(position, 1.0); }'
    : 'varying vec3 vD; void main(){ vD = position; vec4 p = projectionMatrix*vec4(mat3(viewMatrix)*position, 1.0); gl_Position = p.xyww; }',
  fragmentShader: SKY_FRAG });
const DOME = new THREE.SphereGeometry(10, 48, 32);

const D = Math.PI / 180, V = new THREE.Vector3(), rgb = (a, d) => (a ? (typeof a === 'string' ? new THREE.Color(a).toArray() : a) : d);

// Вид неба на момент времени -> общие uniform-ы. Возвращает свет солнца для сцены.
export function applySky(L, time) {
  const s = L.sun, el = s.el * D, az = s.az * D, sy = Math.sin(Math.max(el, .5 * D)), w = L.wind.dir * D, C = L.clouds;
  U.uTime.value = time; U.uSunDir.value.set(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az));
  const T = sunTransmittance(sy), T0 = sunTransmittance(.56), rel = T.map((v, i) => v / T0[i] * [1, .93, .8][i]), mx = Math.max(...rel), lum = Math.min(1, .25 + .75 * mx);
  const col = rgb(s.color, rel.map(v => v / mx)), day = smooth(-6, 22, s.el), b = L.sky.brightness;
  U.uSunCol.value.fromArray(col).multiplyScalar(lum * b);
  const zen = rgb(L.sky.zenith, [lerp(.05, .17, day), lerp(.08, .31, day), lerp(.17, .56, day)]);
  const hor = rgb(L.sky.horizon || L.fog.color, [lerp(.20, .58, day), lerp(.21, .66, day), lerp(.27, .75, day)]);
  U.uZen.value.fromArray(zen).multiplyScalar(b); U.uHor.value.fromArray(hor).multiplyScalar(b);
  U.uHazeSun.value.fromArray(L.fog.color ? hor : col.map((c, i) => lerp(hor[i], c * [1.04, 1, .97][i] * lerp(.75, 1, day), L.fog.sun))).multiplyScalar(b);
  U.uFogP.value.set(L.fog.density, L.fog.falloff, L.fog.height, L.fog.uniform);
  U.uCloud.value.set(C.cover, C.density, C.size, C.speed); U.uCloudSh.value = C.shadows * C.density; U.uStars.value = L.sky.stars;
  U.uCloudV.value.set(C.volume ? Math.max(.001, smooth(0, .1, C.cover)) : 0, C.cover * .87 - .59 /* подобрано так, чтобы cover был долей закрытого неба */, C.size * 13, C.base); U.uCloudW.value.set(Math.sin(w), Math.cos(w)).multiplyScalar(C.speed * time);
  U.uAir.value.set(Math.sin(w), Math.cos(w), L.wind.speed / 10, L.wind.gust); return { col, lum };
}

const ENV = ['uSunDir', 'uSunCol', 'uZen', 'uHor', 'uHazeSun']; // от чего зависят отражения неба
export class Environment { // PMREM-отражения неба, кэш по округлённым параметрам. Считаются тоже по округлённым: иначе кадр зависел бы от порядка рендера
  constructor(r) { this.pm = new THREE.PMREMGenerator(r); this.scene = new THREE.Scene(); this.mat = skyMat(1); this.scene.add(new THREE.Mesh(DOME, this.mat)); this.cache = new Map(); }
  get(ground) {
    const q = v => Math.round(v * 100) / 100, A = ENV.map(k => U[k].value.toArray().map(q)), c = U.uCloud.value, C = [q(c.x), q(c.y), Math.round(c.z / 100) * 100, 0], key = [A, C, ground.map(q)].join();
    if (this.cache.has(key)) return this.cache.get(key);
    if (this.cache.size > 12) { const [k, v] = this.cache.entries().next().value; v.dispose(); this.cache.delete(k); }
    const old = [...ENV, 'uCloud', 'uCloudV', 'uCloudW'].map(k => [U[k].value, U[k].value.toArray()]), t = U.uTime.value, st = U.uStars.value;
    ENV.forEach((k, i) => U[k].value.fromArray(A[i])); c.fromArray(C); U.uCloudV.value.x = 0; U.uCloudW.value.set(0, 0); U.uTime.value = U.uStars.value = 0; this.mat.uniforms.uGroundC.value.fromArray(ground.map(q));
    const e = this.pm.fromScene(this.scene, 0, .1, 100); old.forEach(([v, a]) => v.fromArray(a)); U.uTime.value = t; U.uStars.value = st; this.cache.set(key, e); return e;
  }
  clear() { this.cache.forEach(e => e.dispose()); this.cache.clear(); }
}

export class World {
  constructor(ground = {}) {
    this.scene = new THREE.Scene(); this.scene.fog = new THREE.Fog(0xffffff, 1, 2);
    this.dome = new THREE.Mesh(DOME, skyMat(0)); this.dome.frustumCulled = false; this.dome.renderOrder = -1000; this.scene.add(this.dome);
    this.sun = new THREE.DirectionalLight(0xffffff, 3); this.sun.castShadow = true; this.scene.add(this.sun, this.sun.target);
    this.g = { type: 'terrain', seed: 7, amp: 0, scale: 220, flat: 60, mountains: 0, radius: 5000, color: [.20, .22, .09], dry: [.38, .31, .17], rock: [.28, .26, .24], snow: 1e9, ...ground };
    if (this.g.type !== 'none') this.scene.add(this.ground = this.makeGround());
  }
  heightAt(x, z) { // одна и та же функция для сетки, расстановки объектов и камеры
    const g = this.g; if (g.type === 'none' || (!g.amp && !g.mountains && !g.lakes)) return 0;
    const r = Math.hypot(x, z), k = smooth(g.flat, g.flat * 2.5 + 20, r);
    let h = (fbm(x / g.scale, z / g.scale, 5, g.seed) - .5) * 2 * g.amp * k;
    if (g.mountains) { const m = 1 - Math.abs(fbm(x / 1400, z / 1400, 6, g.seed + 50) * 2 - 1); h += g.mountains * smooth(900, 2600, r) * m * m * m * 1.3; }
    for (const [lx, lz, lr, depth] of g.lakes || []) { const q = Math.hypot(x - lx, z - lz) + (fbm(x / lr * 3, z / lr * 3, 3, g.seed + 90) - .5) * lr * .5; h = lerp(-depth, h, smooth(lr * .75, lr * 1.12, q)); } // [x, z, радиус, глубина]
    return h;
  }
  makeGround() {
    const g = this.g, na = 320, nr = 230, pos = [0, this.heightAt(0, 0), 0], idx = [];
    for (let i = 0; i < nr; i++) { const r = .6 * (g.radius / .6) ** (i / (nr - 1)); for (let j = 0; j < na; j++) { const a = j / na * 2 * Math.PI, x = Math.cos(a) * r, z = Math.sin(a) * r; pos.push(x, this.heightAt(x, z), z); } }
    for (let j = 0; j < na; j++) { idx.push(0, 1 + (j + 1) % na, 1 + j); for (let i = 0; i < nr - 1; i++) { const a = 1 + i * na + j, b = 1 + i * na + (j + 1) % na; idx.push(a, b, a + na, b, b + na, a + na); } }
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setIndex(idx); geo.computeVertexNormals();
    const V3 = a => ({ value: new THREE.Vector3(...rgb(a)) });
    const mat = patch(new THREE.MeshStandardMaterial({ roughness: .96, metalness: 0 }), 'ground', s => {
      s.vertexShader = rep(s.vertexShader, '#include <common>', '#include <common>\nvarying vec3 vGW; varying vec3 vGN;');
      s.vertexShader = rep(s.vertexShader, '#include <begin_vertex>', '#include <begin_vertex>\nvGW = (modelMatrix*vec4(position, 1.0)).xyz; vGN = normal;');
      s.fragmentShader = rep(s.fragmentShader, '#include <common>', '#include <common>\nvarying vec3 vGW; varying vec3 vGN; uniform vec3 gA, gB, gR; uniform float gSnow;');
      s.fragmentShader = rep(s.fragmentShader, '#include <fog_pars_fragment>', '#include <fog_pars_fragment>\nfloat gBump(vec2 p, float f){ return (aF(p*1.7, 4)*0.10 + aN(p*9.0)*0.025)*f; }');
      s.fragmentShader = rep(s.fragmentShader, '#include <map_fragment>', `
        float gd = distance(cameraPosition, vGW), sl = 1.0 - normalize(vGN).y;
        float n1 = aF(vGW.xz/38.0, 4), n2 = aF(vGW.xz*0.9, 3), n3 = aN(vGW.xz*7.0);
        vec3 gc = mix(gA, gB, smoothstep(0.38, 0.64, n1*0.75 + n2*0.25)); gc *= 0.72 + 0.4*n2 + mix(0.0, 0.32*(n3 - 0.5), smoothstep(90.0, 10.0, gd));
        gc = mix(gc, gR*(0.7 + 0.6*aF(vec2(vGW.x + vGW.z, vGW.y*3.0)/30.0, 4)), smoothstep(0.16, 0.36, sl + 0.12*(n1 - 0.5)));
        gc = mix(gc, vec3(0.82, 0.85, 0.90), smoothstep(-60.0, 90.0, vGW.y - gSnow + 160.0*(n1 - 0.5))*smoothstep(0.62, 0.34, sl));
        diffuseColor.rgb = gc;`);
      s.fragmentShader = rep(s.fragmentShader, '#include <normal_fragment_maps>', `
        { float f = smoothstep(70.0, 4.0, gd); if (f > 0.0) { float e = 0.05; vec2 p = vGW.xz; float h0 = gBump(p, f);
          vec3 b = vec3(h0 - gBump(p + vec2(e, 0.0), f), 0.0, h0 - gBump(p + vec2(0.0, e), f))/e; normal = normalize(normal + mat3(viewMatrix)*b*0.55); } }`);
    }, { gA: V3(g.color), gB: V3(g.dry), gR: V3(g.rock), gSnow: { value: g.snow } });
    const m = new THREE.Mesh(geo, mat); m.receiveShadow = true; m.frustumCulled = false; return m;
  }
  setSky(k) { U.uSkyOn.value = k ? 1 : 0; if (k) { U.tSky.value = k.rt.texture; U.uSkyV.value.fromArray(k.view); } } // буфер из clouds.js или null
  // применяет вид: L уже посчитан на момент времени, sky - результат applySky, focus - куда смотрит камера
  apply(L, sky, focus, env) {
    const s = L.sun; this.sun.color.setRGB(...sky.col, THREE.LinearSRGBColorSpace); this.sun.intensity = s.intensity * sky.lum;
    // тень накрывает область вокруг точки внимания; шаг кратен текселю, чтобы края не дрожали
    const R = s.shadowRadius, c = this.sun.shadow.camera, dir = U.uSunDir.value;
    if (c.right !== R || this.sun.shadow.mapSize.x !== s.shadowSize) { c.left = c.bottom = -R; c.right = c.top = R; c.near = 1; c.far = R * 8; this.sun.shadow.mapSize.set(s.shadowSize, s.shadowSize); this.sun.shadow.map?.dispose(); this.sun.shadow.map = null; c.updateProjectionMatrix(); }
    this.sun.shadow.normalBias = R / s.shadowSize * 2.2; this.sun.shadow.bias = -.0004;
    const tx = 2 * R / s.shadowSize, rx = V.set(dir.z, 0, -dir.x).normalize().clone(), up = new THREE.Vector3().crossVectors(dir, rx), f = focus.clone();
    for (const a of [rx, up]) { const k = f.dot(a); f.addScaledVector(a, Math.round(k / tx) * tx - k); }
    this.sun.target.position.copy(f); this.sun.position.copy(f).addScaledVector(dir, R * 4); this.sun.target.updateMatrixWorld(); this.sun.updateMatrixWorld();
    this.scene.environment = env.get(rgb(this.g.color)).texture; this.scene.environmentIntensity = L.sky.env;
  }
  dispose() { this.scene.traverse(o => { o.geometry?.dispose?.(); o.customDepthMaterial?.dispose(); o.customDistanceMaterial?.dispose(); if (o.isLight) o.dispose?.(); for (const m of [].concat(o.material || [])) m.dispose(); }); this.sun.shadow.map?.dispose(); }
}
export { noise2 };
