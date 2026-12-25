// Объекты площадки: примитивы, манекены, толпа, GLB-модели, растительность, свет, вода, флаги, частицы, физика.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SK from 'three/addons/utils/SkeletonUtils.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { U, val, isAnim, patch, rep, rng, clamp, ease, noise2 } from './core.js';
import { curveOf } from './camera.js';
import { MIRROR, MIRROR_GLSL } from './mirror.js';
import { Troop } from './dummy.js';
import { makeParticles } from './fx.js';
import { bakePhysics } from './physics.js';

// ---------- ветер в растениях: порывы идут по местности волной, верхушка гнётся сильнее основания ----------
const SWAY = { tree: [.0045, .05], grass: [1.1, .16] }; // [гибкость, дрожь]
const WIND = /* glsl */`
uniform float uTime; uniform vec4 uAir; uniform vec2 gSway;
vec3 windBend(vec3 root, float h){
  float al = dot(root.xz, uAir.xy), ac = dot(root.xz, vec2(-uAir.y, uAir.x)), id = 6.2831853*fract(dot(root.xz, vec2(0.7547, 0.5698)));
  float wave = 0.5 + 0.5*sin(al*0.055 - uTime*0.85 + 0.7*sin(ac*0.021 + al*0.011)), gust = mix(1.0, 0.25 + 1.5*wave*wave, uAir.w);
  float slow = sin(uTime*1.1 + id) + 0.5*sin(uTime*1.9 + id*1.7), fast = sin(uTime*6.3 + id*2.3) + 0.5*sin(uTime*9.7 + id*3.1);
  float d = clamp(uAir.z*gSway.x*h*h*gust*(0.65 + 0.22*slow + gSway.y*fast), -0.7*h, 0.7*h); return vec3(uAir.x*d, -0.5*d*d/max(h, 0.05), uAir.y*d);
}`;
const swayShader = s => { s.vertexShader = rep(rep(s.vertexShader, '#include <common>', '#include <common>' + WIND), '#include <begin_vertex>', `#include <begin_vertex>
      { mat4 wm = instanceMatrix; float s2 = dot(wm[0].xyz, wm[0].xyz); transformed += transpose(mat3(wm))*windBend(wm[3].xyz, max(position.y, 0.0)*sqrt(s2))/s2; }`); };
function swayDepth(gSway) { // тень качается вместе с растением
  const m = new THREE.MeshDepthMaterial(); m.onBeforeCompile = s => { Object.assign(s.uniforms, { uTime: U.uTime, uAir: U.uAir, gSway }); swayShader(s); }; m.customProgramCacheKey = () => 'cine|sway'; return m;
}

// ---------- вайтбокс-материал с метровой сеткой и подключаемым шейдером ----------
// свой шейдер: файл .glsl с функцией void surface(inout vec3 color, vec3 p, vec3 n, float t)
export async function boxMat(o, text) {
  const src = o.shader ? await text(o.shader) : '', grid = { gGrid: { value: o.grid === false ? 0 : 1 }, ...(o.gSway && { gSway: o.gSway }) };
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

// ---------- положение объекта в момент t ----------
export function placeAt(d, t, ctx) {
  if (d.attach) { const a = ctx.placeOf(d.attach.to, t), o = d.attach.offset || [0, 0, 0], c = Math.cos(a.yaw), s = Math.sin(a.yaw); return { p: [a.p[0] + o[0] * c + o[2] * s, a.p[1] + o[1], a.p[2] - o[0] * s + o[2] * c], yaw: a.yaw + (val(d.rot, t) || 0) * Math.PI / 180 }; }
  let p, yaw; const r = val(d.rot, t), ry = (Array.isArray(r) ? r[1] : r || 0) * Math.PI / 180;
  if (d.path) {
    const q = d.path, c = curveOf(q.points, ctx), t0 = q.t0 || 0, t1 = q.t1 ?? t0 + c.getLength() / (q.speed || 1.35), k = ease(q.ease || 'linear', (t - t0) / (t1 - t0)), v = c.getPointAt(k), g = c.getTangentAt(clamp(k, .001, .999));
    p = [v.x, 0, v.z]; const y = q.points[0][1]; p[1] = y + (d.abs ? 0 : ctx.heightAt(v.x, v.z)); yaw = Math.atan2(g.x, g.z) + ry;
  } else { const v = val(d.pos, t) || [0, 0, 0]; p = [v[0], v[1] + (d.abs ? 0 : ctx.heightAt(v[0], v[2])), v[2]]; yaw = ry; }
  return { p, yaw };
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
  house: r => mergeGeometries([tint(new THREE.BoxGeometry(5, 3, 7).translate(0, 1.5, 0), '#a39a8c'), tint(new THREE.ConeGeometry(5.1, 2.4, 4).rotateY(Math.PI / 4).scale(.85, 1, 1.1).translate(0, 4.2, 0), '#7b5747')]),
};

// ---------- зеркальные поверхности: вода и пол ----------
const WORLD_POS = s => { s.vertexShader = rep(rep(s.vertexShader, '#include <common>', '#include <common>\nvarying vec3 vWW;'), '#include <begin_vertex>', '#include <begin_vertex>\nvWW = (modelMatrix*vec4(position, 1.0)).xyz;'); s.fragmentShader = rep(s.fragmentShader, '#include <common>', '#include <common>\nvarying vec3 vWW;'); };
// выражения GLSL: f0 - отражение под прямым углом, amt - доля зеркала, a - размытие, D - расстояние до предметов
const reflectHook = (s, f0, amt, a, D, glint = '1.0') => { s.fragmentShader = rep(s.fragmentShader, '#include <lights_fragment_end>', `#include <lights_fragment_end>
  { vec3 nW = normalize(transpose(mat3(viewMatrix))*normal), vW = normalize(cameraPosition - vWW); float f0 = ${f0}, fr = (f0 + (1.0 - f0)*pow(1.0 - clamp(dot(nW, vW), 0.0, 1.0), 5.0))*(${amt});
    reflectedLight.indirectSpecular = mirrorC(vWW, vW, nW, ${a}, ${D})*fr; reflectedLight.indirectDiffuse *= 1.0 - fr; reflectedLight.directDiffuse *= 1.0 - fr; reflectedLight.directSpecular *= ${glint}; }`); };
function waterMat(d, at, ctx) {
  const [x, z] = d.size || [200, 200], p = at(0).p, n = 256, bed = new Uint16Array(n * n); for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) bed[j * n + i] = THREE.DataUtils.toHalfFloat(d.shore === false ? 50 : clamp(p[1] - ctx.heightAt(p[0] + ((i + .5) / n - .5) * x, p[2] + ((j + .5) / n - .5) * z), -50, 50));
  const t = new THREE.DataTexture(bed, n, n, THREE.RedFormat, THREE.HalfFloatType); t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true;
  const m = patch(new THREE.MeshStandardMaterial({ color: d.color || '#0d2026', roughness: .09, metalness: 0, transparent: d.shore !== false }), 'water', s => {
    WORLD_POS(s);
    s.fragmentShader = rep(s.fragmentShader, '#include <fog_pars_fragment>', `#include <fog_pars_fragment>\n${MIRROR_GLSL}\nuniform sampler2D tBed; uniform vec4 wBox; uniform vec2 wP;
      float wH(vec2 p){ return aF(p*0.55 + uTime*vec2(0.35, 0.18), 4)*0.5 + aF(p*1.9 - uTime*vec2(0.2, 0.5), 3)*0.14; }`);
    s.fragmentShader = rep(s.fragmentShader, '#include <map_fragment>', `float wDist = distance(cameraPosition, vWW), wDeep = texture2D(tBed, (vWW.xz - wBox.xy)/wBox.zw + 0.5).r;
      diffuseColor.rgb = mix(diffuseColor.rgb*2.6 + vec3(0.010, 0.022, 0.018), diffuseColor.rgb, 1.0 - exp(-max(wDeep, 0.0)*0.7)); // у берега вода светлее
      float foam = (1.0 - smoothstep(0.02, 0.34, wDeep + 0.10*sin(uTime*0.9 + aF(vWW.xz*0.4, 3)*9.0)))*smoothstep(0.42, 0.62, aF(vWW.xz*3.1 + uTime*0.12, 3)); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.55), foam*0.6); diffuseColor.a = smoothstep(-0.02, 0.30, wDeep);`);
    s.fragmentShader = rep(s.fragmentShader, '#include <normal_fragment_maps>', '{ vec2 p = vWW.xz; float e = 0.06, h0 = wH(p), k = 1.0 - smoothstep(10.0, 400.0, wDist); normal = normalize(normal + mat3(viewMatrix)*vec3(h0 - wH(p + vec2(e, 0.0)), 0.0, h0 - wH(p + vec2(0.0, e)))/e*0.28*wP.x*(0.12 + 0.88*k)); }');
    reflectHook(s, '0.022', '1.0 - foam*0.8', '0.006 + 0.05*wP.x*smoothstep(10.0, 400.0, wDist)', 'wP.y', '0.6*smoothstep(0.08, 0.6, wP.x)'); // в штиль солнце уже есть в зеркале, второй блик не нужен
  }, { ...MIRROR, tBed: { value: t }, wBox: { value: new THREE.Vector4(p[0], p[2], x, z) }, wP: { value: new THREE.Vector2(d.waves ?? 1, d.reach ?? 60) } });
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

const cache = new Map(), loader = new GLTFLoader();
const gltf = url => { if (!cache.has(url)) cache.set(url, loader.loadAsync(url).then(g => { g.scene.traverse(o => { if (o.isMesh) { o.castShadow = o.receiveShadow = true; o.frustumCulled = false; [].concat(o.material).forEach(m => m.isMeshStandardMaterial && patch(m, 'glb')); } }); return g; })); return cache.get(url); };
const shadow = m => { m.castShadow = m.receiveShadow = true; return m; };

export async function buildEntity(d, ctx) {
  const at = t => placeAt(d, t, ctx), mat = o => boxMat({ ...d, ...o }, ctx.text), T = d.type; let obj, step = null, own = false, mirror = false, spot = null;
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
    if (g.animations.length && d.anim) {
      const mx = new THREE.AnimationMixer(o), L = typeof d.anim === 'string' ? [{ t: 0, clip: d.anim }] : d.anim;
      const A = L.map(e => { const c = THREE.AnimationClip.findByName(g.animations, e.clip); if (!c) throw new Error(`${d.id}: нет анимации ${e.clip}`); const a = mx.clipAction(c.clone()); a.play(); return [e, a, c.duration]; });
      step = t => { let i = L.length - 1; while (i > 0 && t < L[i].t) i--; const k = i ? ease('inout', (t - L[i].t) / (L[i].fade ?? .3)) : 1; A.forEach(([e, a, D], j) => { const w = j === i ? k : j === i - 1 ? 1 - k : 0, x = Math.max(0, t - e.t) * (e.rate || 1); a.enabled = true; a.setEffectiveWeight(w); a.time = e.once ? Math.min(x, D - 1e-3) : x % D; }); mx.update(0); };
    }
  } else if (T === 'scatter') {
    const r = rng(d.seed ?? 3), n = d.count || 200, sw = SWAY[d.shape || 'tree'], k = d.sway ?? 1, gSway = sw && k > 0 ? { value: new THREE.Vector2(sw[0] * k, sw[1]) } : null, m = new THREE.InstancedMesh(SCATTER[d.shape || 'tree'](r), await mat({ color: d.color || '#ffffff', vertexColors: true, grid: false, gSway }), n), [r0, r1] = d.area || [30, 200], c = d.center || [0, 0, 0], [s0, s1] = d.scale || [.8, 1.4], o = new THREE.Object3D();
    for (let i = 0; i < n; i++) { let x, z, k = 0; do { const a = r() * 2 * Math.PI, q = Math.sqrt(r0 * r0 + r() * (r1 * r1 - r0 * r0)); x = c[0] + Math.cos(a) * q; z = c[2] + Math.sin(a) * q; } while (k++ < 20 && (d.avoid || []).some(([ax, az, ar]) => Math.hypot(x - ax, z - az) < ar)); o.position.set(x, ctx.heightAt(x, z) - .05, z); o.rotation.y = r() * 7; o.scale.setScalar(s0 + r() * (s1 - s0)); o.updateMatrix(); m.setMatrixAt(i, o.matrix); }
    obj = shadow(m); m.frustumCulled = false; if (gSway) m.customDepthMaterial = swayDepth(gSway); if (d.shape === 'grass') m.castShadow = false; own = true;
  } else if (T === 'light') {
    const L = d.spot ? new THREE.SpotLight(d.color || '#ffb070', 1, d.range || 0, (d.spot === true ? 35 : d.spot) * Math.PI / 180, .5) : new THREE.PointLight(d.color || '#ffb070', 1, d.range || 0); obj = new THREE.Group(); obj.add(L); if (d.spot) { L.target.position.set(...(val(d.aim, 0) || [0, -1, 1])); obj.add(L.target); L.penumbra = d.edge ?? .5; if (d.beam) { spot = L; L.userData.beam = d.beam; } }
    if (d.shadow) { const q = L.shadow; L.castShadow = true; q.mapSize.setScalar(d.shadowSize || (d.spot ? 2048 : 1024)); q.camera.near = .15; q.camera.far = d.range || 80; q.bias = d.spot ? -.0006 : -.002; q.normalBias = .03; q.radius = d.soft ?? 2; }
    step = t => { if (d.spot && isAnim(d.aim)) L.target.position.set(...val(d.aim, t)); L.intensity = (val(d.intensity, t) ?? 40) * (d.flicker ? 1 - d.flicker * noise2(t * 9, 1, 4) : 1); };
  } else if (T === 'flag') {
    const [x, y] = d.size || [2, 1.2], m = await boxMat({ color: d.color || '#8d2f2a', double: true, grid: false, rough: .95 }, ctx.text), h = m.onBeforeCompile; m.customProgramCacheKey = () => 'cine|flag';
    m.onBeforeCompile = s => { h(s); s.vertexShader = 'uniform float uTime; uniform vec4 uAir;\n' + rep(s.vertexShader, 'vLN = normal; }', `vLN = normal; }
      { float lift = smoothstep(0.02, 0.35, uAir.z), wav = lift*(0.5 + 1.25*min(uAir.z, 1.2)); transformed.x *= mix(0.35, 1.0, lift); transformed.y -= (1.0 - lift)*0.9*position.x; // в штиль полотно повисает
      transformed.z += sin(position.x*3.2 - uTime*6.0 + position.y)*0.13*position.x*wav; transformed.y += sin(position.x*2.1 - uTime*4.3)*0.05*position.x*wav; }`); };
    const f = new THREE.Mesh(new THREE.PlaneGeometry(x, y, 40, 16).translate(x / 2 + .04, 0, 0), m), pole = d.pole ?? 4; f.position.y = pole - y / 2 - .1; f.castShadow = f.receiveShadow = true; obj = new THREE.Group(); obj.add(f, shadow(new THREE.Mesh(new THREE.CylinderGeometry(.04, .05, pole, 10).translate(0, pole / 2, 0), await mat({ color: '#5d4a38', grid: false }))));
    step = t => { const a = U.uAir.value; f.rotation.y = Math.atan2(-a.y, a.x) - at(t).yaw; }; // летит по ветру, куда бы ни шёл знаменосец
  } else if (T === 'water' || T === 'floor') {
    const [x, z] = d.size || [200, 200]; obj = new THREE.Mesh(new THREE.PlaneGeometry(x, z).rotateX(-Math.PI / 2), T === 'water' ? waterMat(d, at, ctx) : floorMat(d)); obj.receiveShadow = true; mirror = true;
  } else if (T === 'particles') { const p = makeParticles(d); obj = p.obj; own = true; step = t => p.update(t, at); }
  else if (T === 'physics') { const p = await bakePhysics(d, at(0).p, m => mat(m)); obj = p.obj; own = true; step = t => p.update(t - (d.t0 || 0)); }
  else throw new Error(`объект ${d.id || '?'}: неизвестный тип "${T}"`);
  return { id: d.id, d, obj, at, mirror, spot, update(t) {
    const w = d.show; obj.visible = !w || (t >= w[0] && t < (w[1] ?? 1e9)); if (!obj.visible) return;
    if (!own) { const { p, yaw } = at(t), r = val(d.rot, t); obj.position.fromArray(p); obj.rotation.set(Array.isArray(r) ? r[0] * Math.PI / 180 : 0, yaw, Array.isArray(r) ? r[2] * Math.PI / 180 : 0, 'YXZ'); const s = val(d.scale, t) ?? 1; Array.isArray(s) ? obj.scale.fromArray(s) : obj.scale.setScalar(s); }
    step?.(t);
  } };
}
