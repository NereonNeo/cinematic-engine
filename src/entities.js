// Объекты площадки: примитивы, манекены, толпа, GLB-модели, растительность, свет, вода, флаги, частицы, физика.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SK from 'three/addons/utils/SkeletonUtils.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { U, val, isAnim, patch, rep, rng, clamp, ease, noise2 } from './core.js';
import { placeAt } from './place.js';
import { MIRROR, MIRROR_GLSL } from './mirror.js';
import { Troop } from './dummy.js';
import { makeParticles } from './fx.js';
import { bakePhysics } from './physics.js';
import { seaMesh, setWakes, wakeUniforms, WAKE_GLSL } from './ocean.js';
export { placeAt };

// ---------- ветер в растениях: порывы идут по местности волной, верхушка гнётся сильнее основания ----------
const SWAY = { tree: [.0045, .05, 0], grass: [1.1, .16, 0] }; // [гибкость, дрожь ствола, трепет листьев]
// растение из GLB: чем оно выше, тем жёстче. H - высота в метрах
const swayOf = (H, k) => ({ value: new THREE.Vector3(.4 / (1 + (H / .8) ** 1.5) / Math.max(H, .05) * k, .12, .5 * Math.min(1, H) * k) });
const WIND = /* glsl */`
uniform float uTime; uniform vec4 uAir, gRoot; uniform vec3 gSway;
vec3 windBend(vec3 root, float h, vec3 wp){
  float al = dot(root.xz, uAir.xy), ac = dot(root.xz, vec2(-uAir.y, uAir.x)), id = 6.2831853*fract(dot(root.xz, vec2(0.7547, 0.5698)));
  float wave = 0.5 + 0.5*sin(al*0.055 - uTime*0.85 + 0.7*sin(ac*0.021 + al*0.011)), gust = mix(1.0, 0.25 + 1.5*wave*wave, uAir.w);
  float slow = sin(uTime*1.1 + id) + 0.5*sin(uTime*1.9 + id*1.7), fast = sin(uTime*6.3 + id*2.3) + 0.5*sin(uTime*9.7 + id*3.1);
  float d = clamp(uAir.z*gSway.x*h*h*gust*(0.65 + 0.22*slow + gSway.y*fast), -0.7*h, 0.7*h), l = gSway.z*0.022*min(uAir.z*gust, 1.5)*smoothstep(0.05, 0.5, h);
  return vec3(uAir.x*d, -0.5*d*d/max(h, 0.05), uAir.y*d) + l*vec3(sin(uTime*7.3 + dot(wp, vec3(7.1, 3.7, 5.3))), 0.7*sin(uTime*8.9 + dot(wp, vec3(4.3, 6.1, 8.7))), sin(uTime*6.1 + dot(wp, vec3(5.9, 4.9, 6.7))));
}`;
// корень - начало экземпляра, а у цельной модели точка gRoot. Считается в мировых осях: внутри GLB узлы бывают повёрнуты
const swayShader = s => { s.vertexShader = rep(rep(s.vertexShader, '#include <common>', '#include <common>' + WIND), '#include <begin_vertex>', `#include <begin_vertex>
      { mat4 wm = modelMatrix; vec3 root = gRoot.xyz;
      #ifdef USE_INSTANCING
        wm = modelMatrix*instanceMatrix; root = wm[3].xyz;
      #endif
      vec3 wp = (wm*vec4(transformed, 1.0)).xyz; transformed += inverse(mat3(wm))*windBend(root, max(wp.y - root.y, 0.0), wp); }`); };
const swayUni = (gSway, gRoot = { value: new THREE.Vector4() }) => ({ uTime: U.uTime, uAir: U.uAir, gSway, gRoot });
function swayShadow(mesh, uni) { // тень качается вместе с растением: от солнца и прожекторов - depth, от ламп - distance
  const mk = m => { m.onBeforeCompile = s => { Object.assign(s.uniforms, uni); swayShader(s); }; m.customProgramCacheKey = () => 'cine|sway'; return m; }; mesh.customDepthMaterial = mk(new THREE.MeshDepthMaterial()); mesh.customDistanceMaterial = mk(new THREE.MeshDistanceMaterial());
}

// ---------- вайтбокс-материал с метровой сеткой и подключаемым шейдером ----------
// свой шейдер: файл .glsl с функцией void surface(inout vec3 color, vec3 p, vec3 n, float t)
export async function boxMat(o, text) {
  const src = o.shader ? await text(o.shader) : '', grid = { gGrid: { value: o.grid === false ? 0 : 1 }, ...(o.gSway && swayUni(o.gSway)) };
  const m = new THREE.MeshStandardMaterial({ color: o.color || '#a3a8ad', roughness: o.rough ?? .85, metalness: o.metal ?? 0, emissive: o.emissive || '#000', emissiveIntensity: o.glow ?? 1, vertexColors: !!o.vertexColors, side: o.double ? THREE.DoubleSide : THREE.FrontSide });
  return patch(m, 'box' + (o.gSway ? '|sway|' : '') + src, s => {
    if (o.gSway) swayShader(s);
    s.vertexShader = rep(rep(s.vertexShader, '#include <common>', '#include <common>\nvarying vec3 vLP, vLN;'), '#include <begin_vertex>', `#include <begin_vertex>
      { mat4 gm = modelMatrix;
      #ifdef USE_INSTANCING
        gm = modelMatrix*instanceMatrix;
      #endif
      vLP = position*vec3(length(gm[0].xyz), length(gm[1].xyz), length(gm[2].xyz)); vLN = normal; }`);
    s.fragmentShader = rep(rep(s.fragmentShader, '#include <common>', '#include <common>\nvarying vec3 vLP, vLN; uniform float gGrid;'), '#include <fog_pars_fragment>', '#include <fog_pars_fragment>\n' + src);
    s.fragmentShader = rep(s.fragmentShader, '#include <map_fragment>', `
      if (gGrid > 0.0) { vec3 an = abs(vLN); vec2 q = an.y > an.x && an.y > an.z ? vLP.xz : an.x > an.z ? vLP.zy : vLP.xy, w = fwidth(q);
        vec2 g = 1.0 - smoothstep(vec2(0.012), 0.012 + w*1.5, abs(fract(q + 0.5) - 0.5)); diffuseColor.rgb *= 1.0 - 0.38*max(g.x, g.y)*smoothstep(0.5, 0.08, max(w.x, w.y)); }
      ${src ? 'surface(diffuseColor.rgb, vLP, normalize(vLN), uTime);' : ''}`);
  }, grid);
}

// ---------- геометрия ----------
const tint = (g, hex) => { const c = new THREE.Color(hex), n = g.attributes.position.count, a = new Float32Array(n * 3); for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3); g.setAttribute('color', new THREE.BufferAttribute(a, 3)); return g.index ? g.toNonIndexed() : g; };
const SHAPES = {
  box: ([x, y, z]) => new THREE.BoxGeometry(x, y, z).translate(0, y / 2, 0), sphere: ([r]) => new THREE.SphereGeometry(r, 40, 24).translate(0, r, 0),
  cylinder: ([r, h, r2]) => new THREE.CylinderGeometry(r2 ?? r, r, h, 32).translate(0, h / 2, 0), cone: ([r, h, n]) => new THREE.ConeGeometry(r, h, n || 32).translate(0, h / 2, 0), plane: ([x, z]) => new THREE.PlaneGeometry(x, z).rotateX(-Math.PI / 2), ring: ([r, w]) => new THREE.TorusGeometry(r, w ?? .1, 20, 128).translate(0, r, 0),
  ramp: ([x, y, z]) => { const s = new THREE.Shape([[0, 0], [z, 0], [z, y]].map(p => new THREE.Vector2(...p))); return new THREE.ExtrudeGeometry(s, { depth: x, bevelEnabled: false }).rotateY(-Math.PI / 2).translate(x / 2, 0, -z / 2); },
};
const SCATTER = {
  tree: r => mergeGeometries([tint(new THREE.CylinderGeometry(.12, .2, 1.8, 7).translate(0, .9, 0), '#5b4636'), tint(new THREE.ConeGeometry(1.35, 2.8, 9).translate(0, 2.8, 0), '#46603a'), tint(new THREE.ConeGeometry(.95, 2.3, 9).translate(0, 4.3, 0), '#56713f')]),
  rock: r => { const g = new THREE.IcosahedronGeometry(1, 2), p = g.attributes.position; for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i), k = .7 + .6 * noise2(x * 1.7 + 9 + y, z * 1.7 + 5 - y, 3); p.setXYZ(i, x * k, y * k * .65, z * k); } g.computeVertexNormals(); return tint(g, '#77736c'); },
  grass: r => { const b = []; for (let i = 0; i < 7; i++) { const a = i * 2.4, h = .25 + r() * .3; b.push(tint(new THREE.ConeGeometry(.018, h, 3).rotateX((r() - .5) * .7).translate(Math.cos(a) * .12, h / 2, Math.sin(a) * .12), i % 2 ? '#7c7a3d' : '#5f6a30')); } return mergeGeometries(b); },
  house: r => mergeGeometries([tint(new THREE.BoxGeometry(5, 5, 7).translate(0, .5, 0), '#a39a8c'), // стены уходят на два метра в землю: на склоне дом не висит
    ...[[0, .95, 3.5, 1, 1.9], [-1.6, 1.7, 3.5, .7, .9], [1.6, 1.7, 3.5, .7, .9], [-1.3, 1.7, -3.5, .7, .9], [1.3, 1.7, -3.5, .7, .9]].map(([x, y, z, w, h]) => tint(new THREE.BoxGeometry(w, h, .06).translate(x, y, z), '#3c342c')), ...[-1, 1].flatMap(k => [-1.8, 1.6].map(z => tint(new THREE.BoxGeometry(.06, .9, .7).translate(k * 2.5, 1.7, z), '#3c342c'))),
    tint(new THREE.ConeGeometry(5.1, 2.4, 4).rotateY(Math.PI / 4).scale(.85, 1, 1.1).translate(0, 4.2, 0), '#7b5747')]),
};

// ---------- зеркальные поверхности: вода и пол ----------
const WORLD_POS = s => { s.vertexShader = rep(rep(s.vertexShader, '#include <common>', '#include <common>\nvarying vec3 vWW;'), '#include <begin_vertex>', '#include <begin_vertex>\nvWW = (modelMatrix*vec4(position, 1.0)).xyz;'); s.fragmentShader = rep(s.fragmentShader, '#include <common>', '#include <common>\nvarying vec3 vWW;'); };
// выражения GLSL: f0 - отражение под прямым углом, amt - доля зеркала, a - размытие, D - расстояние до предметов
const reflectHook = (s, f0, amt, a, D, glint = '1.0') => { s.fragmentShader = rep(s.fragmentShader, '#include <lights_fragment_end>', `#include <lights_fragment_end>
  { vec3 nW = normalize(transpose(mat3(viewMatrix))*normal), vW = normalize(cameraPosition - vWW); float f0 = ${f0}, fr = (f0 + (1.0 - f0)*pow(1.0 - clamp(dot(nW, vW), 0.0, 1.0), 5.0))*(${amt});
    reflectedLight.indirectSpecular = mirrorC(vWW, vW, nW, ${a}, ${D})*fr; reflectedLight.indirectDiffuse *= 1.0 - fr; reflectedLight.directDiffuse *= 1.0 - fr; reflectedLight.directSpecular *= ${glint}; }`); };
function bedMap(d, p, ctx) { // глубина под водой, карта 256×256
  const [x, z] = d.size || [200, 200], n = d.shore === false ? 1 : 256, bed = new Uint16Array(n * n); for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) bed[j * n + i] = THREE.DataUtils.toHalfFloat(d.shore === false ? 50 : clamp(p[1] - ctx.heightAt(p[0] + ((i + .5) / n - .5) * x, p[2] + ((j + .5) / n - .5) * z), -50, 50));
  const t = new THREE.DataTexture(bed, n, n, THREE.RedFormat, THREE.HalfFloatType); t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true; return t;
}
function waterMat(d, at, ctx, wake) { // wake - uniform-ы следа, если на воде есть корабли
  const [x, z] = d.size || [200, 200], p = at(0).p, t = bedMap(d, p, ctx);
  const m = patch(new THREE.MeshStandardMaterial({ color: d.color || '#0d2026', roughness: .09, metalness: 0, transparent: d.shore !== false }), 'water' + (wake ? '|след' : ''), s => {
    WORLD_POS(s);
    s.fragmentShader = rep(s.fragmentShader, '#include <fog_pars_fragment>', `#include <fog_pars_fragment>\n${MIRROR_GLSL}\n${wake ? WAKE_GLSL : ''}\nuniform sampler2D tBed; uniform vec4 wBox; uniform vec2 wP;
      float wH(vec2 p){ return aF(p*0.55 + uTime*vec2(0.35, 0.18), 4)*0.5 + aF(p*1.9 - uTime*vec2(0.2, 0.5), 3)*0.14; }`);
    s.fragmentShader = rep(s.fragmentShader, '#include <map_fragment>', `float wDist = distance(cameraPosition, vWW), wDeep = texture2D(tBed, (vWW.xz - wBox.xy)/wBox.zw + 0.5).r;
      diffuseColor.rgb = mix(diffuseColor.rgb*2.6 + vec3(0.010, 0.022, 0.018), diffuseColor.rgb, 1.0 - exp(-max(wDeep, 0.0)*0.7)); // у берега вода светлее
      float foam = (1.0 - smoothstep(0.02, 0.34, wDeep + 0.10*sin(uTime*0.9 + aF(vWW.xz*0.4, 3)*9.0)))*smoothstep(0.42, 0.62, aF(vWW.xz*3.1 + uTime*0.12, 3)); ${wake ? `vec2 wk = wakeAt(vWW.xz); float churn = max(wk.x, hullFoam(vWW.xz)); foam = max(foam, smoothstep(0.0, 0.35, churn*1.25 - 0.95*aF(vWW.xz*vec2(2.3, 2.1), 5) - 0.25*aF(vWW.xz*0.31, 3)*(1.0 - churn))*1.2);` : ''}
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.55), foam*0.6); diffuseColor.a = smoothstep(-0.02, 0.30, wDeep);`);
    s.fragmentShader = rep(s.fragmentShader, '#include <normal_fragment_maps>', '{ vec2 p = vWW.xz; float e = 0.06, h0 = wH(p), k = 1.0 - smoothstep(10.0, 400.0, wDist); normal = normalize(normal + mat3(viewMatrix)*vec3(h0 - wH(p + vec2(e, 0.0)), 0.0, h0 - wH(p + vec2(0.0, e)))/e*0.28*wP.x*(0.12 + 0.88*k)); }');
    reflectHook(s, '0.022', '1.0 - foam*0.8', '0.006 + 0.05*wP.x*smoothstep(10.0, 400.0, wDist)', 'wP.y', '0.6*smoothstep(0.08, 0.6, wP.x)'); // в штиль солнце уже есть в зеркале, второй блик не нужен
  }, { ...MIRROR, ...wake, tBed: { value: t }, wBox: { value: new THREE.Vector4(p[0], p[2], x, z) }, wP: { value: new THREE.Vector2(d.waves ?? 1, d.reach ?? 60) } });
  m.addEventListener('dispose', () => t.dispose()); return m;
}
// пол: rough - размытие отражения, mirror - его сила, puddles - доля луж (0 - гладкий весь), rain - круги от капель, tile - шаг плитки в метрах
function floorMat(d) {
  return patch(new THREE.MeshStandardMaterial({ color: d.color || '#3a3d42', roughness: .5, metalness: 0 }), 'floor', s => {
    WORLD_POS(s);
    s.fragmentShader = rep(s.fragmentShader, '#include <fog_pars_fragment>', `#include <fog_pars_fragment>\n${MIRROR_GLSL}\nuniform vec4 fP; uniform vec2 fT;
      vec2 fRip(vec2 p){ vec2 g = vec2(0.0); for (int k = 0; k < 3; k++) { float K = float(k); vec2 q = p*(1.7 + 0.8*K) + K*7.3, i = floor(q); float h = aH(i + K*13.0), t = fract(uTime*(0.8 + 0.5*h) + h*7.0);
        vec2 e = fract(q) - 0.5 - (vec2(aH(i + 1.3), aH(i + 4.1)) - 0.5)*0.4; float r = length(e), w = r - t*0.3; g += e/max(r, 1e-3)*sin(w*70.0)*exp(-w*w*900.0)*(1.0 - t)*(1.0 - t); } return g; }`);
    s.fragmentShader = rep(s.fragmentShader, '#include <map_fragment>', `vec2 fp = vWW.xz; float fN = aF(fp*0.7, 4), fWet = fP.z <= 0.0 ? 1.0 : smoothstep(0.66 - 0.40*fP.z, 0.72 - 0.40*fP.z, aF(fp*0.17 + 3.7, 4)); vec2 fq = fp/max(fT.x, 1e-3), fw = fwidth(fq), fg = abs(fract(fq + 0.5) - 0.5);
      float fJ = fT.x > 0.0 ? (1.0 - smoothstep(0.008, 0.008 + fw.x*1.5, fg.x)*smoothstep(0.008, 0.008 + fw.y*1.5, fg.y))*(1.0 - smoothstep(0.08, 0.5, max(fw.x, fw.y))) : 0.0;
      diffuseColor.rgb *= (0.72 + 0.5*fN)*(fT.x > 0.0 ? 0.86 + 0.24*aH(floor(fq + 0.5)) : 1.0)*(1.0 - 0.6*fJ)*mix(1.0, 0.45, fP.z > 0.0 ? fWet : 0.0);`);
    s.fragmentShader = rep(s.fragmentShader, '#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n roughnessFactor = mix(0.85, clamp(0.06 + fP.x*1.6, 0.06, 1.0), fWet*(1.0 - fJ));');
    s.fragmentShader = rep(s.fragmentShader, '#include <normal_fragment_maps>', `{ float e = 0.03, dry = 1.0 - fWet, b0 = aF(fp*9.0, 3); vec2 g = vec2(b0 - aF((fp + vec2(e, 0.0))*9.0, 3), b0 - aF((fp + vec2(0.0, e))*9.0, 3))/e*(0.02*dry + 0.0016*fP.x*10.0)*(1.0 - smoothstep(5.0, 40.0, distance(cameraPosition, vWW)));
      if (fP.w > 0.0) g += fRip(fp)*0.16*fP.w*fWet*(1.0 - smoothstep(6.0, 30.0, distance(cameraPosition, vWW))); normal = normalize(normal + mat3(viewMatrix)*vec3(g.x, 0.0, g.y)); }`);
    reflectHook(s, '0.04 + 0.5*fP.y', 'mix(0.22, 1.0, fWet)*(1.0 - 0.7*fJ)', 'mix(0.16, 0.004 + 0.22*fP.x, fWet)', 'fT.y');
  }, { ...MIRROR, fP: { value: new THREE.Vector4(d.rough ?? .12, d.mirror ?? .2, d.puddles ?? 0, d.rain ?? 0) }, fT: { value: new THREE.Vector2(d.tile ?? 0, d.reach ?? 8) } });
}

const clear = o => [].concat(o.material).every(m => m.transparent || m.transmission > 0); // стекло, пламя, следы на воде: сплошной тени от них не бывает
const cache = new Map(), loader = new GLTFLoader();
const gltf = url => { if (!cache.has(url)) cache.set(url, loader.loadAsync(url).then(g => { g.scene.traverse(o => { if (o.isMesh) { o.castShadow = !clear(o); o.receiveShadow = true; o.frustumCulled = false; [].concat(o.material).forEach(m => m.isMeshStandardMaterial && patch(m, 'glb')); } }); return g; })); return cache.get(url); };
const shadow = m => { m.castShadow = m.receiveShadow = true; return m; };
// поле shadow у объекта: false - не отбрасывает, true - отбрасывает всё, даже стекло, ["узел"] - не отбрасывают эти узлы, { cast, receive, skip: ["узел"] }
function shadowRule(id, obj, r) {
  const o = Array.isArray(r) ? { skip: r } : typeof r === 'object' ? r : { cast: r }; obj.traverse(m => { if (!m.isMesh) return; if (o.cast !== undefined) m.castShadow = !!o.cast; if (o.receive !== undefined) m.receiveShadow = !!o.receive; });
  for (const n of o.skip || []) { let hit = false; obj.traverse(x => { if (x.name === n) { hit = true; x.traverse(m => { m.castShadow = false; }); } }); if (!hit) throw new Error(`${id}: в модели нет узла "${n}"`); }
}
// ветер в модели: материалы копируются, потому что исходные общие для всех площадок
function swayMesh(m, uni, done = new Map()) {
  if (!m.isMesh || m.isSkinnedMesh) return; const own = a => { if (!a.isMeshStandardMaterial) return a; if (!done.has(a)) done.set(a, patch(a.clone(), 'glb|sway', swayShader, uni)); return done.get(a); }; m.material = Array.isArray(m.material) ? m.material.map(own) : own(m.material); if (m.castShadow) swayShadow(m, uni);
}
const tall = m => { const b = new THREE.Box3(), M = new THREE.Matrix4(), n = m.isInstancedMesh ? Math.min(m.count, 12) : 1; let h = 0; m.geometry.computeBoundingBox(); for (let i = 0; i < n; i++) { if (m.isInstancedMesh) m.getMatrixAt(i, M); b.copy(m.geometry.boundingBox).applyMatrix4(M.premultiply(m.matrixWorld)); h += (b.max.y - b.min.y) / n; } return h; }; // средняя высота растения в метрах
// заготовка для посадки своей моделью: части GLB в метрах, корень в нуле
async function plant(src, ctx) {
  const g = await gltf(ctx.url(src)), parts = []; g.scene.updateMatrixWorld(true);
  g.scene.traverse(m => { if (!m.isMesh) return; if (m.isInstancedMesh || m.isSkinnedMesh) throw new Error(src + ': для scatter нужна простая модель, без скелета и экземпляров внутри');
    const q = new THREE.BufferGeometry(); q.setIndex(m.geometry.index); for (const [k, a] of Object.entries(m.geometry.attributes)) { const f = new Float32Array(a.count * a.itemSize); for (let i = 0; i < a.count; i++) for (let c = 0; c < a.itemSize; c++) f[i * a.itemSize + c] = a.getComponent(i, c); q.setAttribute(k, new THREE.BufferAttribute(f, a.itemSize)); } q.applyMatrix4(m.matrixWorld); q.computeBoundingBox(); parts.push({ geo: q, mat: m.material, cast: m.castShadow }); });
  const lo = Math.min(...parts.map(p => p.geo.boundingBox.min.y)), hi = Math.max(...parts.map(p => p.geo.boundingBox.max.y)); parts.forEach(p => p.geo.translate(0, -lo, 0)); return { parts, H: hi - lo };
}

export async function buildEntity(d, ctx) {
  const at = t => placeAt(d, t, ctx), mat = o => boxMat({ ...d, ...o }, ctx.text), T = d.type; let obj, step = null, own = false, mirror = false, spot = null, lamp = null, lamps = null, waves = 0;
  if (SHAPES[T] && d.repeat) { // ряд или кольцо одинаковых: { n, step: [x,y,z] } | { n, radius, arc }
    const q = d.repeat, n = q.n || 2, s = q.step || [2, 0, 0], M = new THREE.Matrix4(), V = new THREE.Vector3(), Y = new THREE.Quaternion(), one = new THREE.Vector3(1, 1, 1), up = new THREE.Vector3(0, 1, 0); obj = shadow(new THREE.InstancedMesh(SHAPES[T](d.size || [1, 1, 1]), await mat(), n)); obj.frustumCulled = false;
    for (let i = 0; i < n; i++) { const a = q.radius ? i / n * (q.arc ?? 360) * Math.PI / 180 : 0; q.radius ? V.set(Math.sin(a) * q.radius, 0, Math.cos(a) * q.radius) : V.set(s[0] * i, s[1] * i, s[2] * i); obj.setMatrixAt(i, M.compose(V, Y.setFromAxisAngle(up, a), one)); }
  } else if (SHAPES[T]) obj = shadow(new THREE.Mesh(SHAPES[T](d.size || [1, 1, 1]), await mat()));
  else if (T === 'dummy' || T === 'crowd') {
    const c = d.color || '#8f979e', q = o => boxMat({ grid: false, ...o }, ctx.text), k = new Troop(d, { body: await q({ color: c }), skin: await q({ color: d.skin || '#c9b8a4' }), dark: await q({ color: d.dark || '#4b4f55' }), metal: await q({ color: '#b9bec4', metal: .7, rough: .35 }) });
    obj = k.group; own = true; step = t => k.update(t, at, d.abs ? () => 0 : ctx.heightAt);
  } else if (T === 'model') {
    const g = await gltf(ctx.url(d.src)), o = SK.clone(g.scene); obj = new THREE.Group(); obj.add(o); for (const n of d.hide || []) o.traverse(x => { if (x.name === n) x.visible = false; });
    if (d.height) { const b = new THREE.Box3().setFromObject(o), k = d.height / (b.max.y - b.min.y); o.scale.multiplyScalar(k); o.position.y -= b.min.y * k; }
    const S = [].concat(val(d.scale, 0) ?? 1), box = d.float || d.sway ? new THREE.Box3().setFromObject(o).getSize(new THREE.Vector3()) : null; if (d.float) ctx.hulls.set(d, [box.x * S[0], box.z * (S[2] ?? S[0])]);
    let root = null; if (d.sway) { root = { value: new THREE.Vector4() }; const whole = swayUni(swayOf(box.y * (S[1] ?? S[0]), +d.sway), root), done = new Map(); o.updateMatrixWorld(true); o.traverse(m => { if (m.isMesh) m.isInstancedMesh ? swayMesh(m, swayUni(swayOf(tall(m) * (S[1] ?? S[0]), +d.sway), root)) : swayMesh(m, whole, done); }); step = t => { root.value.set(...at(t).p, 0); }; }
    if (g.animations.length && d.anim) {
      const mx = new THREE.AnimationMixer(o), L = typeof d.anim === 'string' ? [{ t: 0, clip: d.anim }] : d.anim;
      const A = L.map(e => { const c = THREE.AnimationClip.findByName(g.animations, e.clip); if (!c) throw new Error(`${d.id}: нет анимации ${e.clip}`); const a = mx.clipAction(c.clone()); a.play(); return [e, a, c.duration]; });
      const blow = step; step = t => { blow?.(t); let i = L.length - 1; while (i > 0 && t < L[i].t) i--; const k = i ? ease('inout', (t - L[i].t) / (L[i].fade ?? .3)) : 1; A.forEach(([e, a, D], j) => { const w = j === i ? k : j === i - 1 ? 1 - k : 0, x = Math.max(0, t - e.t) * (e.rate || 1); a.enabled = true; a.setEffectiveWeight(w); a.time = e.once ? Math.min(x, D - 1e-3) : x % D; }); mx.update(0); };
    }
  } else if (T === 'scatter') { // shape - заготовка движка, src - своя модель или несколько на выбор
    const r = rng(d.seed ?? 3), n = d.count || 200, [r0, r1] = d.area || [30, 200], c = d.center || [0, 0, 0], [s0, s1] = d.scale || [.8, 1.4], o = new THREE.Object3D(), own1 = d.src ? await Promise.all([].concat(d.src).map(q => plant(q, ctx))) : null, shape = own1 ? null : SCATTER[d.shape || 'tree'](r);
    const gap = d.gap ?? (d.shape === 'house' && !d.src ? 9 * s1 : 0), taken = [], near = (x, z) => gap > 0 && taken.some(p => Math.hypot(x - p[0], z - p[1]) < gap); // gap - не ближе стольких метров друг к другу; кому не нашлось места, тот не ставится
    const spots = Array.from({ length: n }, () => { let x, z, k = 0, bad; do { const a = r() * 2 * Math.PI, q = Math.sqrt(r0 * r0 + r() * (r1 * r1 - r0 * r0)); x = c[0] + Math.cos(a) * q; z = c[2] + Math.sin(a) * q; bad = (d.avoid || []).some(([ax, az, ar]) => Math.hypot(x - ax, z - az) < ar) || near(x, z); } while (k++ < (gap > 0 ? 60 : 20) && bad); const p = [x, z, r() * 7, r()]; if (gap > 0) { if (bad) return null; taken.push(p); } return p; }).filter(Boolean);
    const put = (m, L, f) => { L.forEach(([x, z, a, k], i) => { o.position.set(x, ctx.heightAt(x, z) - (d.sink ?? .05), z); o.rotation.y = a; o.scale.setScalar(f(k)); o.updateMatrix(); m.setMatrixAt(i, o.matrix); }); m.frustumCulled = false; return shadow(m); };
    if (own1) {
      const pick = rng((d.seed ?? 3) + 77), L = own1.map(() => []); spots.forEach(p => L[Math.floor(pick() * own1.length)].push(p)); obj = new THREE.Group(); const [h0, h1] = [].concat(d.height ?? [0, 0]);
      own1.forEach(({ parts, H }, i) => { if (!L[i].length) return; const f = d.height ? k => (h0 + k * ((h1 ?? h0) - h0)) / H : k => s0 + k * (s1 - s0), uni = d.sway > 0 && swayUni(swayOf(H * f(.5), +d.sway)), done = new Map(); for (const p of parts) { const m = put(new THREE.InstancedMesh(p.geo, p.mat, L[i].length), L[i], f); m.castShadow = p.cast; if (uni) swayMesh(m, uni, done); obj.add(m); } });
    } else {
      const sw = SWAY[d.shape || 'tree'], k = d.sway ?? 1, gSway = sw && k > 0 ? { value: new THREE.Vector3(sw[0] * k, sw[1], sw[2]) } : null; obj = put(new THREE.InstancedMesh(shape, await mat({ color: d.color || '#ffffff', vertexColors: true, grid: false, gSway }), spots.length), spots, k => s0 + k * (s1 - s0));
      if (gSway) swayShadow(obj, swayUni(gSway)); if (d.shape === 'grass') obj.castShadow = false;
    } own = true;
  } else if (T === 'light') {
    const L = d.spot ? new THREE.SpotLight(d.color || '#ffb070', 1, d.range || 0, (d.spot === true ? 35 : d.spot) * Math.PI / 180, .5) : new THREE.PointLight(d.color || '#ffb070', 1, d.range || 0); obj = new THREE.Group(); obj.add(L); if (d.spot) { L.target.position.set(...(val(d.aim, 0) || [0, -1, 1])); obj.add(L.target); L.penumbra = d.edge ?? .5; if (d.beam) { spot = L; L.userData.beam = d.beam; } }
    if (d.shadow) { const q = L.shadow; L.castShadow = true; q.mapSize.setScalar(d.shadowSize || (d.spot ? 2048 : 1024)); q.camera.near = .15; q.camera.far = d.range || 80; q.bias = d.spot ? -.0006 : -.002; q.normalBias = .03; q.radius = d.soft ?? 2; }
    step = t => { if (d.spot && isAnim(d.aim)) L.target.position.set(...val(d.aim, t)); L.intensity = (val(d.intensity, t) ?? 40) * (d.flicker ? 1 - d.flicker * noise2(t * 9, 1, 4) : 1); }; lamp = L;
  } else if (T === 'flag') {
    const [x, y] = d.size || [2, 1.2], m = await boxMat({ color: d.color || '#8d2f2a', double: true, grid: false, rough: .95 }, ctx.text), h = m.onBeforeCompile; m.customProgramCacheKey = () => 'cine|flag';
    m.onBeforeCompile = s => { h(s); s.vertexShader = 'uniform float uTime; uniform vec4 uAir;\n' + rep(s.vertexShader, 'vLN = normal; }', `vLN = normal; }
      { float lift = smoothstep(0.02, 0.35, uAir.z), wav = lift*(0.5 + 1.25*min(uAir.z, 1.2)); transformed.x *= mix(0.35, 1.0, lift); transformed.y -= (1.0 - lift)*0.9*position.x; // в штиль полотно повисает
      transformed.z += sin(position.x*3.2 - uTime*6.0 + position.y)*0.13*position.x*wav; transformed.y += sin(position.x*2.1 - uTime*4.3)*0.05*position.x*wav; }`); };
    const f = new THREE.Mesh(new THREE.PlaneGeometry(x, y, 40, 16).translate(x / 2 + .04, 0, 0), m), pole = d.pole ?? 4; f.position.y = pole - y / 2 - .1; f.castShadow = f.receiveShadow = true; obj = new THREE.Group(); obj.add(f, shadow(new THREE.Mesh(new THREE.CylinderGeometry(.04, .05, pole, 10).translate(0, pole / 2, 0), await mat({ color: '#5d4a38', grid: false }))));
    const w = new THREE.Vector3(); step = t => { const a = U.uAir.value; w.set(a.x, 0, a.y).applyQuaternion(at(t).q.conjugate()); f.rotation.y = Math.atan2(-w.z, w.x); }; // летит по ветру, куда бы ни шёл знаменосец и как бы ни качалась мачта
  } else if (T === 'water' || T === 'floor') {
    const [x, z] = d.size || [200, 200], boats = T === 'water' ? ctx.boats(d) : [], wake = boats.length ? wakeUniforms() : null, sea = T === 'water' && ctx.water(d.id); mirror = true;
    if (sea.n) { const p = at(0).p, M = seaMesh(d, sea, bedMap(d, p, ctx), ctx.gl, wake || wakeUniforms()); obj = M.mesh; waves = sea.H; own = true; obj.position.fromArray(p); step = t => { M.update(t); if (wake) setWakes(wake, boats, t); }; }
    else { obj = new THREE.Mesh(new THREE.PlaneGeometry(x, z).rotateX(-Math.PI / 2), T === 'water' ? waterMat(d, at, ctx, wake) : floorMat(d)); obj.receiveShadow = true; if (wake) step = t => setWakes(wake, boats, t); }
  } else if (T === 'particles') { const p = makeParticles(d, ctx.gl); obj = p.obj; own = true; step = t => p.update(t, at); lamps = p.lamps; }
  else if (T === 'physics') { const p = await bakePhysics(d, at(0).p, m => mat(m), ctx.heightAt); obj = p.obj; own = true; step = t => p.update(t - (d.t0 || 0)); }
  else throw new Error(`объект ${d.id || '?'}: неизвестный тип "${T}"`);
  if (d.float && !ctx.hulls.has(d)) { const q = d.size || [.6, .6, .6]; ctx.hulls.set(d, T === 'box' || T === 'ramp' ? [q[0], q[2]] : T === 'plane' ? q : T === 'cylinder' || T === 'cone' || T === 'sphere' ? [q[0] * 2, q[0] * 2] : [.6, .6]); }
  if (d.shadow !== undefined && T !== 'light') shadowRule(d.id, obj, d.shadow);
  return { id: d.id, d, obj, at, mirror, waves, spot, lamp, lamps, update(t) {
    const w = d.show; obj.visible = !w || (t >= w[0] && t < (w[1] ?? 1e9)); if (!obj.visible) return;
    if (!own) { const { p, q } = at(t); obj.position.fromArray(p); obj.quaternion.copy(q); const s = val(d.scale, t) ?? 1; Array.isArray(s) ? obj.scale.fromArray(s) : obj.scale.setScalar(s); }
    step?.(t);
  } };
}
