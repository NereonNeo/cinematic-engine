// Частицы без состояния: положение каждой считается в шейдере из её номера и времени.
// Источник может ехать: каждая частица вылетает оттуда, где он был в момент её рождения, поэтому за ним остаётся след.
import * as THREE from 'three';
import { FSPass, U, ATMO, rng, val, isAnim, rt } from './core.js';

// mode: 0 источник, 1 объём вокруг камеры (снег, дождь), 2 взрыв
const PRESETS = {
  smoke: { count: 260, life: 6, size: [.8, 4.5], speed: 1.3, spread: .35, wind: [.8, 0, .2], color: '#6b6865', color2: '#a7a4a0', alpha: .22, turb: .9, relief: 1 },
  dust: { count: 220, life: 4, size: [.6, 3.2], speed: .5, spread: 1.4, wind: [.7, 0, 0], color: '#b39a72', color2: '#c9b894', alpha: .16, turb: .6, relief: .45 },
  fire: { count: 150, life: .85, size: [.42, .07], speed: 1.25, spread: .16, color: '#ffa040', color2: '#ff3205', alpha: .3, glow: 2.6, turb: .22 },
  embers: { count: 120, life: 3.5, size: [.045, .02], speed: 1.8, spread: .8, wind: [.6, 0, 0], color: '#ffb060', color2: '#ff4a10', alpha: 1, glow: 9, turb: 1.3 },
  fog: { count: 90, life: 16, size: [9, 16], speed: .05, spread: .3, wind: [.5, 0, .1], color: '#c4ccd4', color2: '#c4ccd4', alpha: .07, turb: .5, area: [40, 1.5, 40] },
  snow: { mode: 1, count: 5000, size: [.035, .035], area: [36, 18, 36], fall: 1.3, wind: [.9, 0, .3], color: '#ffffff', color2: '#ffffff', alpha: .85, turb: .5 },
  rain: { mode: 1, count: 6000, size: [.012, .012], area: [28, 16, 28], fall: 11, wind: [1.2, 0, 0], color: '#b9c7d4', color2: '#b9c7d4', alpha: .32, stretch: 32 },
  blast: { mode: 2, count: 320, life: 3.2, size: [.7, 4.2], speed: 15, drag: 2.4, color: '#6a5b49', color2: '#a39786', alpha: .6, turb: .5, flash: 1, relief: 1, thin: .5 },
};
const NL = 8, NS = 48; // ламп на облако частиц, отсчётов пути за жизнь частицы
// Клуб дыма: ком из комков. 4 разных клуба в одной текстуре 2×2, считаются один раз. rg - наклон поверхности, b - плотность, a - выпуклость (0 - щель между комками)
const PUFF = /* glsl */`vec2 h2(vec2 p){ vec3 q = fract(vec3(p.xyx)*vec3(0.1031, 0.1030, 0.0973)); q += dot(q, q.yzx + 33.33); return fract((q.xx + q.yz)*q.zy); }
float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0 - 2.0*f); return mix(mix(h2(i).x, h2(i + vec2(1, 0)).x, f.x), mix(h2(i + vec2(0, 1)).x, h2(i + vec2(1, 1)).x, f.x), f.y); }
float fb(vec2 p){ return vn(p)*0.55 + vn(p*2.1 + 7.0)*0.29 + vn(p*4.3 + 3.0)*0.16; }
float lump(vec2 p){ vec2 i = floor(p), f = fract(p); float m = 9.0; for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 g = vec2(float(x), float(y)), d = g + h2(i + g) - f; m = min(m, dot(d, d)); } return 1.0 - clamp(m, 0.0, 1.0); }
vec3 puff(vec2 q, float s){ // высота, плотность, выпуклость
  vec2 w = q + 0.30*vec2(fb(q*1.9 + s) - 0.5, fb(q*1.9 + s + 9.0) - 0.5) + 0.10*vec2(fb(q*6.0 + s) - 0.5, fb(q*6.0 + s + 5.0) - 0.5); float r = length(w)*(1.08 + 0.5*(fb(q*1.4 + s + 4.0) - 0.5)), b = sqrt(max(0.0, 1.0 - r*r));
  float l = lump(w*1.8 + s)*0.60 + lump(w*4.0 + s*1.7)*0.30 + lump(w*9.0 + s*2.3)*0.10; return vec3(b*0.55 + l*0.36*sqrt(b), b*b*(0.25 + 1.0*l)*(1.0 - smoothstep(0.70, 0.98, length(q))), l); }
void main(){ vec2 c = floor(vUv*2.0), q = fract(vUv*2.0)*2.0 - 1.0; float s = 13.7*(c.x + 2.0*c.y) + 3.0, e = 0.01; vec3 p = puff(q, s);
  vec2 g = vec2(p.x - puff(q + vec2(e, 0.0), s).x, p.x - puff(q + vec2(0.0, e), s).x)/e; o = vec4(g/sqrt(1.0 + dot(g, g)), clamp(p.y, 0.0, 1.0), p.z); }`;
let puffs = null;
const puffMap = gl => { if (!puffs && gl) { puffs = rt(1024, 1024, { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter }); new FSPass(PUFF).render(gl, puffs); } return puffs?.texture ?? null; };
const VERT = /* glsl */`
attribute vec4 aSeed; varying vec2 vQ; varying float vA, vK, vSeed; varying vec3 vWP;
uniform float uT, uMode, uLife, uSpeed, uSpread, uTurb, uFall, uStretch, uDrag, uStop, uGrav; uniform vec2 uSize; uniform vec3 uPos, uArea, uWind, uDir;
uniform float uThin, uAim; uniform vec3 uSunDir; varying float vOcc; uniform float uRelief; // vOcc - сколько солнца доходит сквозь само облако
uniform highp sampler2D tWay; uniform vec4 uWay; uniform float uYaw; varying float vSize; // где был источник: (первый отсчёт, шаг, сколько, доля его скорости)
vec3 yawed(vec3 v, float a){ float c = cos(a), s = sin(a); return vec3(v.x*c + v.z*s, v.y, v.z*c - v.x*s); }
vec4 h4(vec4 p){ p = fract(p*vec4(0.1031, 0.1030, 0.0973, 0.1099)); p += dot(p, p.wzxy + 33.33); return fract((p.xxyz + p.yzzw)*p.zywx); }
float n3(vec3 p){ vec3 i = floor(p), f = fract(p); f = f*f*(3.0 - 2.0*f); float s = 0.0; for (int k = 0; k < 8; k++) { vec3 o = vec3(float(k & 1), float((k >> 1) & 1), float(k >> 2)), w = mix(1.0 - f, f, o); s += w.x*w.y*w.z*h4(vec4(i + o + 40.0, 1.7)).x; } return s; }
void main(){
  vec3 c; float k = 0.5, alive = 1.0, size = uSize.x; vec4 s = aSeed; vOcc = 1.0;
  if (uMode > 0.5 && uMode < 1.5) {
    vec3 p = s.xyz*uArea + (uWind + vec3(0.0, -uFall*(0.8 + 0.4*s.w), 0.0))*uT + uTurb*vec3(sin(uT*0.9 + s.w*40.0), 0.0, cos(uT*0.7 + s.x*40.0));
    c = cameraPosition + mod(p - cameraPosition, uArea) - uArea*0.5; vec3 e = abs(c - cameraPosition)/(uArea*0.5); alive = smoothstep(1.0, 0.75, max(e.x, max(e.y, e.z)));
  } else {
    float b = s.x*uLife, age, cyc = 0.0, yaw = uYaw; vec3 src = uPos, vel = vec3(0.0);
    if (uMode > 1.5) { age = uT; alive = step(0.0, uT)*step(uT, uLife*(0.5 + 0.5*s.x)); }
    else { cyc = floor((uT - b)/uLife); age = uT - b - cyc*uLife; float born = uT - age; alive = step(0.0, born)*step(born, uStop); }
    if (uWay.z > 0.0) { float w = clamp((uT - age - uWay.x)/uWay.y, 0.0, uWay.z - 1.001); int i = int(w); vec4 a0 = texelFetch(tWay, ivec2(i, 0), 0), a1 = texelFetch(tWay, ivec2(i + 1, 0), 0); src = mix(a0.xyz, a1.xyz, fract(w)); yaw = mix(a0.w, a1.w, fract(w)); vel = (a1.xyz - a0.xyz)/uWay.y*uWay.w; }
    vec4 r = h4(vec4(s.yzw*917.0, cyc + 3.0)), q = h4(vec4(s.wyz*533.0, cyc + 71.0)); k = clamp(age/uLife, 0.0, 1.0);
    float a = r.x*6.2831853, u = sqrt(r.y), ext; vec3 off, kn; // off, ext - место клуба в облаке и размер облака, kn - то же место в поле сгущений
    if (uMode > 1.5) { vec3 d = normalize(vec3(cos(a)*u, 0.25 + 1.1*r.z, sin(a)*u)); if (uAim > 0.0) { float z = 2.0*r.z - 1.0, w = sqrt(1.0 - z*z); d = normalize(yawed(normalize(uDir), yaw) + uSpread*vec3(cos(a)*w, z, sin(a)*w)*sqrt(r.y)); }
      ext = uSpeed*(1.0 - exp(-uDrag*age))/uDrag; off = d*ext*(0.25 + 0.75*q.x); kn = off/max(ext, 1e-3)*2.2 + aSeed.w*0.25 + vec3(uPos.xz, 3.0)*0.37; c = src + yawed((q.yzw - vec3(0.5, 0.0, 0.5))*uArea, yaw) + off + vec3(0.0, uGrav > 0.0 ? 0.0 : 0.35*age, 0.0); }
    else { vec3 ar = yawed((r.xyz - vec3(0.5, 0.0, 0.5))*uArea, yaw), sp = uSpread*vec3(cos(a)*u, 0.0, sin(a)*u); c = src + ar + (yawed(uDir, yaw) + sp)*uSpeed*(0.6 + 0.8*q.x)*age; off = ar + sp*uSpeed*age; ext = 0.5*max(uArea.x, uArea.z) + uSpread*uSpeed*age; kn = vec3(off.x/max(ext, 0.05)*1.3, (uT - age)*max(uSpeed, 0.4)/max(uSize.y, 0.5)*1.5, off.z/max(ext, 0.05)*1.3) + vec3(uPos.xz, 0.0)*0.37; }
    c += vel*(1.0 - exp(-1.6*age))/1.6 - vec3(0.0, 0.5*uGrav*age*age, 0.0) + uWind*age*(0.4 + 0.6*k) + uTurb*k*vec3(sin(age*1.7 + q.y*20.0), 0.4*sin(age*1.3 + q.z*20.0), cos(age*1.5 + q.w*20.0)); float grown = mix(uSize.x, uSize.y, sqrt(k)); size = grown*(0.7 + 0.6*q.y);
    vOcc = 0.34 + 0.66*smoothstep(-0.75, 0.70, dot(off, uSunDir)/(ext*0.75 + size*0.5)); if (uRelief > 0.0) { float m = smoothstep(0.25, 0.72, n3(kn)*0.7 + n3(kn*2.3 + 9.0)*0.3); alive *= mix(0.12, 1.35, m); size *= mix(0.75, 1.15, m); vOcc *= mix(0.55, 1.1, m); } // соседние клубы сбиваются в комья: иначе сотни слоёв усредняются в ровную стену
    if (uThin > 0.0) alive *= pow(min(uSize.x/grown, 1.0), uThin); // пыли столько же, а облако больше: оно редеет
    alive *= smoothstep(0.0, uMode > 1.5 ? 0.015 : 0.12, k)*(1.0 - smoothstep(0.45, 1.0, k));
    alive *= smoothstep(0.1, 0.1 + min(size, 3.0), -(viewMatrix*vec4(c, 1.0)).z); // клуб, летящий в объектив, тает заранее: иначе он пропадал бы за один кадр и картинка мигала
  }
  vec3 R = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]), Up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  if (uStretch > 1.0) { Up = normalize(uWind - vec3(0.0, uFall, 0.0)); R = normalize(cross(Up, c - cameraPosition)); }
  vWP = c + (R*position.x + Up*position.y*max(uStretch, 1.0))*size; vQ = position.xy*2.0; vSize = size; vA = alive; vK = k; vSeed = s.w; gl_Position = projectionMatrix*viewMatrix*vec4(vWP, 1.0); if (alive < 0.002) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}`;
const FRAG = /* glsl */`
varying vec2 vQ; varying float vA, vK, vSeed, vSize, vOcc; varying vec3 vWP; uniform sampler2D tPuff; uniform float uRelief; uniform vec3 uC1, uC2; uniform float uAlpha, uGlow, uMode, uFlash, uT; ${ATMO}
uniform int uLampN; uniform float uLit; uniform vec4 uLampP[${NL}], uLampD[${NL}]; uniform vec3 uLampC[${NL}]; uniform float uLampE[${NL}];
// свет ламп и огня в дыму и каплях: в сторону от лампы рассеивается сильнее, поэтому дым перед огнём ярче
vec3 lampLight(vec3 n){ // n - куда смотрит поверхность клуба, 0 - у частицы нет рельефа
  vec3 s = vec3(0.0), v = normalize(cameraPosition - vWP); for (int i = 0; i < uLampN; i++) { vec3 d = vWP - uLampP[i].xyz; float r2 = dot(d, d), r = sqrt(r2), f = 1.0/max(r2, 0.12 + 0.10*vSize*vSize); d /= max(r, 1e-3);
    if (uLampP[i].w > 0.0) { float q = r/uLampP[i].w; q *= q; q = clamp(1.0 - q*q, 0.0, 1.0); f *= q*q; } if (uLampD[i].w > -1.5) f *= smoothstep(uLampD[i].w, uLampE[i], dot(d, uLampD[i].xyz));
    float m = dot(d, v); s += uLampC[i]*f*(0.55 + 0.35*m + 0.6*m*m*step(0.0, m))*mix(1.0, 0.45 + 1.0*max(-dot(d, n), 0.0), step(0.1, dot(n, n))); }
  s *= 0.3183*uLit; return s/(1.0 + max(s.r, max(s.g, s.b))/3.0); } // предел: густой дым сам заслоняет вспышку внутри себя, без него середина выгорает добела
void main(){
  float d = length(vQ); if (d > 1.0) discard; float a = 1.0 - smoothstep(0.35, 1.0, d);
  if (uMode < 0.5 || uMode > 1.5) a *= mix(1.0, smoothstep(0.22, 0.75, aF(vQ*1.3 + vSeed*60.0 + vK*0.8, 3)), uGlow > 8.0 ? 0.0 : 0.85);
  vec3 c = mix(uC1, uC2, vK); a *= vA*uAlpha;
  if (uRelief > 0.0) { // клуб с объёмом: свет ложится на комки, край рвётся, старый клуб распадается на клочья
    float t = vSeed*6.2831853 + (fract(vSeed*7.7) - 0.5)*1.6*vK, cs = cos(t), sn = sin(t); vec2 q = vec2(vQ.x*cs + vQ.y*sn, vQ.y*cs - vQ.x*sn), cell = vec2(step(0.5, fract(vSeed*13.1)), step(0.5, fract(vSeed*29.3)));
    vec4 p = texture2D(tPuff, (cell + q*0.49 + 0.5)*0.5); vec2 g = vec2(p.x*cs - p.y*sn, p.x*sn + p.y*cs)*mix(0.35, 1.0, uRelief); vec3 n = transpose(mat3(viewMatrix))*vec3(g, sqrt(max(1.0 - dot(g, g), 0.0))), v = normalize(vWP - cameraPosition);
    float er = mix(0.02, 0.60, vK*vK*0.6 + vK*0.4); a = smoothstep(er, er + 0.42, p.z)*vA*uAlpha*mix(0.35, 1.0, uRelief); if (a < 0.002) discard;
    float sun = clamp(dot(n, uSunDir)*0.62 + 0.38, 0.0, 1.0), rim = pow(max(dot(v, uSunDir), 0.0), 6.0)*(1.0 - p.z);
    vec3 li = uSunCol*(1.30*sun*vOcc + 0.8*rim*vOcc) + mix(uHor*0.45, mix(uZen, uHor, 0.45), n.y*0.5 + 0.5)*0.85*(0.5 + 0.5*p.w)*(0.6 + 0.4*vOcc) + lampLight(n);
    vec3 cr = c*li; if (uFlash > 0.0) { // огонь виден в щелях между комками и гаснет у каждого клуба в своё время: белый, рыжий, тёмно-красный
      float h = uFlash*exp(-uT*mix(5.0, 16.0, fract(vSeed*17.3)))*(1.5 - 1.2*p.w)*(0.5 + 0.8*p.z); h = clamp(h*1.12 - 0.12, 0.0, 1.2); cr += 11.0*vec3(h*smoothstep(0.0, 0.25, h), 0.60*pow(h, 1.6), 0.22*pow(h, 2.8)); }
    gl_FragColor = vec4(min(atmoApply(cr, vWP, cameraPosition), vec3(14.0)), a); return; }
  if (uGlow > 0.0) c *= uGlow; else { c *= uSunCol*(0.55 + 0.35*max(-vQ.y*-1.0, 0.0)) + mix(uZen, uHor, 0.6)*0.75 + lampLight(vec3(0.0)); c += uFlash*vec3(9.0, 4.2, 1.3)*exp(-uT*9.0); }
  gl_FragColor = vec4(uGlow > 0.0 ? c : min(atmoApply(c, vWP, cameraPosition), vec3(14.0)), a);
}`;

// trail: false - частицы едут вместе с источником; lit - сколько света ламп они берут, 0 - нисколько; inherit - какую долю его скорости уносит частица; gravity - м/с², для брызг
// relief - объёмные клубы (0 - плоские), thin - насколько облако редеет, расширяясь. У blast поле dir делает выброс направленным, spread - его разлёт
export function makeParticles(d, gl) {
  const p = { mode: 0, life: 4, speed: 1, spread: .5, turb: 0, fall: 0, stretch: 1, drag: 2, wind: [0, 0, 0], area: [.4, .1, .4], dir: [0, 1, 0], glow: 0, flash: 0, gravity: 0, inherit: 0, lit: 1, relief: 0, thin: 0, ...PRESETS[d.preset || 'smoke'], ...d };
  if (!PRESETS[d.preset || 'smoke']) throw new Error('нет пресета частиц: ' + d.preset);
  const g = new THREE.InstancedBufferGeometry().copy(new THREE.PlaneGeometry(1, 1)), r = rng(d.seed ?? 5), s = new Float32Array(p.count * 4).map(r); g.instanceCount = p.count; g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(s, 4));
  const c = x => { const k = new THREE.Color(x); return { value: new THREE.Vector3(k.r, k.g, k.b) }; }, v = a => ({ value: new THREE.Vector3(...a) }), f = x => ({ value: x }), L = m => ({ value: Array.from({ length: NL }, m) });
  const moving = p.trail !== false && p.mode !== 1 && !!(d.path || d.attach || d.float || isAnim(d.pos)), T0 = p.t0 ?? (p.mode === 0 ? -p.life * 2 : 0), n = NS + 3, way = new THREE.DataTexture(new Float32Array(n * 4), n, 1, THREE.RGBAFormat, THREE.FloatType), dt = p.life / NS, seen = new Map();
  const m = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, blending: p.glow ? THREE.AdditiveBlending : THREE.NormalBlending,
    uniforms: { ...U, uT: f(0), uMode: f(p.mode), uLife: f(p.life), uSpeed: f(p.speed), uSpread: f(p.spread), uTurb: f(p.turb), uFall: f(p.fall), uStretch: f(p.stretch), uDrag: f(p.drag), uStop: f(p.stop !== undefined ? p.stop - (p.t0 || 0) : 1e9), uGrav: f(p.gravity), uSize: { value: new THREE.Vector2(...p.size) }, uPos: v([0, 0, 0]), uArea: v(p.mode === 2 && !d.area ? [0, 0, 0] : p.area), uWind: v(p.wind), uDir: v(p.dir), uC1: c(p.color), uC2: c(p.color2), uAlpha: f(p.alpha), uGlow: f(p.glow), uFlash: f(p.flash),
      tWay: f(way), uWay: { value: new THREE.Vector4(0, dt, 0, p.inherit) }, uYaw: f(0), uLampN: f(0), uLit: f(p.lit), uRelief: f(p.relief), uThin: f(p.thin), uAim: f(p.mode === 2 && d.dir ? 1 : 0), tPuff: f(p.relief > 0 ? puffMap(gl) : null), uLampP: L(() => new THREE.Vector4()), uLampD: L(() => new THREE.Vector4()), uLampC: L(() => new THREE.Vector3()), uLampE: L(() => 0) } });
  const mesh = new THREE.Mesh(g, m), u = m.uniforms; mesh.frustumCulled = false; mesh.renderOrder = p.glow ? 11 : 10; m.addEventListener('dispose', () => way.dispose());
  return { obj: mesh, update(t, place) {
    const x = t - T0, e = place(moving && p.mode === 2 ? T0 : t); u.uT.value = x; u.uPos.value.fromArray(e.p); u.uYaw.value = e.yaw; u.uAlpha.value = val(p.alpha, t) ?? 1; mesh.userData.at = e.p;
    if (moving && p.mode === 0) { // отсчёты лежат на общей сетке времени: место рождения частицы не меняется от кадра к кадру
      const j = Math.floor((x - p.life) / dt), A = way.image.data; let py = null; if (seen.size > 4096) seen.clear();
      for (let i = 0; i < n; i++) { const k = j + i; let q = seen.get(k); if (!q) { const w = place(k * dt + T0); seen.set(k, q = [...w.p, w.yaw]); } let yaw = q[3]; if (py !== null) yaw -= Math.round((yaw - py) / 2 / Math.PI) * 2 * Math.PI; py = yaw; A.set([q[0], q[1], q[2], yaw], i * 4); }
      u.uWay.value.set(j * dt, dt, n, p.inherit); way.needsUpdate = true;
    } else if (moving) { const h = .05, a = place(T0 - h).p, b = place(T0 + h).p, A = way.image.data; A.set([...e.p, e.yaw, ...e.p.map((q, i) => q + (b[i] - a[i]) / 2 / h * dt), e.yaw]); u.uWay.value.set(0, 1e6, 2, p.inherit * 1e6 / dt); way.needsUpdate = true; } // взрыв остаётся там, где случился
  }, lamps(list, cam) { // ближние и яркие лампы площадки
    if (p.glow || !p.lit) return; const o = p.mode === 1 ? cam : mesh.userData.at, L = list.map(l => ({ l, k: l.intensity / (1 + (l.x - o[0]) ** 2 + (l.y - o[1]) ** 2 + (l.z - o[2]) ** 2) })).sort((a, b) => b.k - a.k).slice(0, NL); u.uLampN.value = L.length;
    L.forEach(({ l }, i) => { u.uLampP.value[i].set(l.x, l.y, l.z, l.range); u.uLampC.value[i].set(...l.color).multiplyScalar(l.intensity); u.uLampD.value[i].set(...l.dir, l.cos); u.uLampE.value[i] = l.edge; });
  } };
}
