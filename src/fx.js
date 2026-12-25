// Частицы без состояния: положение каждой считается в шейдере из её номера и времени.
import * as THREE from 'three';
import { U, ATMO, rng, val } from './core.js';

// mode: 0 источник, 1 объём вокруг камеры (снег, дождь), 2 взрыв
const PRESETS = {
  smoke: { count: 260, life: 6, size: [.8, 4.5], speed: 1.3, spread: .35, wind: [.8, 0, .2], color: '#6b6865', color2: '#a7a4a0', alpha: .22, turb: .9 },
  dust: { count: 220, life: 4, size: [.6, 3.2], speed: .5, spread: 1.4, wind: [.7, 0, 0], color: '#b39a72', color2: '#c9b894', alpha: .16, turb: .6 },
  fire: { count: 150, life: .85, size: [.42, .07], speed: 1.25, spread: .16, color: '#ffa040', color2: '#ff3205', alpha: .3, glow: 2.6, turb: .22 },
  embers: { count: 120, life: 3.5, size: [.045, .02], speed: 1.8, spread: .8, wind: [.6, 0, 0], color: '#ffb060', color2: '#ff4a10', alpha: 1, glow: 9, turb: 1.3 },
  fog: { count: 90, life: 16, size: [9, 16], speed: .05, spread: .3, wind: [.5, 0, .1], color: '#c4ccd4', color2: '#c4ccd4', alpha: .07, turb: .5, area: [40, 1.5, 40] },
  snow: { mode: 1, count: 5000, size: [.035, .035], area: [36, 18, 36], fall: 1.3, wind: [.9, 0, .3], color: '#ffffff', color2: '#ffffff', alpha: .85, turb: .5 },
  rain: { mode: 1, count: 6000, size: [.012, .012], area: [28, 16, 28], fall: 11, wind: [1.2, 0, 0], color: '#b9c7d4', color2: '#b9c7d4', alpha: .32, stretch: 32 },
  blast: { mode: 2, count: 320, life: 3.2, size: [.7, 4.2], speed: 15, drag: 2.4, color: '#6a5b49', color2: '#a39786', alpha: .6, turb: .5, flash: 1 },
};
const VERT = /* glsl */`
attribute vec4 aSeed; varying vec2 vQ; varying float vA, vK, vSeed; varying vec3 vWP;
uniform float uT, uMode, uLife, uSpeed, uSpread, uTurb, uFall, uStretch, uDrag, uStop; uniform vec2 uSize; uniform vec3 uPos, uArea, uWind, uDir;
vec4 h4(vec4 p){ p = fract(p*vec4(0.1031, 0.1030, 0.0973, 0.1099)); p += dot(p, p.wzxy + 33.33); return fract((p.xxyz + p.yzzw)*p.zywx); }
void main(){
  vec3 c; float k = 0.5, alive = 1.0, size = uSize.x; vec4 s = aSeed;
  if (uMode > 0.5 && uMode < 1.5) {
    vec3 p = s.xyz*uArea + (uWind + vec3(0.0, -uFall*(0.8 + 0.4*s.w), 0.0))*uT + uTurb*vec3(sin(uT*0.9 + s.w*40.0), 0.0, cos(uT*0.7 + s.x*40.0));
    c = cameraPosition + mod(p - cameraPosition, uArea) - uArea*0.5; vec3 e = abs(c - cameraPosition)/(uArea*0.5); alive = smoothstep(1.0, 0.75, max(e.x, max(e.y, e.z)));
  } else {
    float b = s.x*uLife, age, cyc = 0.0;
    if (uMode > 1.5) { age = uT; alive = step(0.0, uT)*step(uT, uLife*(0.5 + 0.5*s.x)); }
    else { cyc = floor((uT - b)/uLife); age = uT - b - cyc*uLife; float born = uT - age; alive = step(0.0, born)*step(born, uStop); }
    vec4 r = h4(vec4(s.yzw*917.0, cyc + 3.0)), q = h4(vec4(s.wyz*533.0, cyc + 71.0)); k = clamp(age/uLife, 0.0, 1.0);
    float a = r.x*6.2831853, u = sqrt(r.y);
    if (uMode > 1.5) { vec3 d = normalize(vec3(cos(a)*u, 0.25 + 1.1*r.z, sin(a)*u)); c = uPos + d*uSpeed*(0.25 + 0.75*q.x)*(1.0 - exp(-uDrag*age))/uDrag + vec3(0.0, 0.35*age, 0.0); }
    else c = uPos + (r.xyz - vec3(0.5, 0.0, 0.5))*uArea + (uDir + uSpread*vec3(cos(a)*u, 0.0, sin(a)*u))*uSpeed*(0.6 + 0.8*q.x)*age;
    c += uWind*age*(0.4 + 0.6*k) + uTurb*k*vec3(sin(age*1.7 + q.y*20.0), 0.4*sin(age*1.3 + q.z*20.0), cos(age*1.5 + q.w*20.0)); size = mix(uSize.x, uSize.y, sqrt(k))*(0.7 + 0.6*q.y);
    alive *= smoothstep(0.0, uMode > 1.5 ? 0.015 : 0.12, k)*(1.0 - smoothstep(0.45, 1.0, k));
  }
  vec3 R = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]), Up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  if (uStretch > 1.0) { Up = normalize(uWind - vec3(0.0, uFall, 0.0)); R = normalize(cross(Up, c - cameraPosition)); }
  vWP = c + (R*position.x + Up*position.y*max(uStretch, 1.0))*size; vQ = position.xy*2.0; vA = alive; vK = k; vSeed = s.w; gl_Position = projectionMatrix*viewMatrix*vec4(vWP, 1.0); if (alive < 0.002) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}`;
const FRAG = /* glsl */`
varying vec2 vQ; varying float vA, vK, vSeed; varying vec3 vWP; uniform vec3 uC1, uC2; uniform float uAlpha, uGlow, uMode, uFlash, uT; ${ATMO}
void main(){
  float d = length(vQ); if (d > 1.0) discard; float a = 1.0 - smoothstep(0.35, 1.0, d);
  if (uMode < 0.5 || uMode > 1.5) a *= mix(1.0, smoothstep(0.22, 0.75, aF(vQ*1.3 + vSeed*60.0 + vK*0.8, 3)), uGlow > 8.0 ? 0.0 : 0.85);
  vec3 c = mix(uC1, uC2, vK); a *= vA*uAlpha;
  if (uGlow > 0.0) c *= uGlow; else { c *= uSunCol*(0.55 + 0.35*max(-vQ.y*-1.0, 0.0)) + mix(uZen, uHor, 0.6)*0.75; c += uFlash*vec3(9.0, 4.2, 1.3)*exp(-uT*9.0); }
  gl_FragColor = vec4(uGlow > 0.0 ? c : atmoApply(c, vWP, cameraPosition), a);
}`;

export function makeParticles(d) {
  const p = { mode: 0, life: 4, speed: 1, spread: .5, turb: 0, fall: 0, stretch: 1, drag: 2, wind: [0, 0, 0], area: [.4, .1, .4], dir: [0, 1, 0], glow: 0, flash: 0, ...PRESETS[d.preset || 'smoke'], ...d };
  if (!PRESETS[d.preset || 'smoke']) throw new Error('нет пресета частиц: ' + d.preset);
  const g = new THREE.InstancedBufferGeometry().copy(new THREE.PlaneGeometry(1, 1)), r = rng(d.seed ?? 5), s = new Float32Array(p.count * 4).map(r); g.instanceCount = p.count; g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(s, 4));
  const c = x => { const k = new THREE.Color(x); return { value: new THREE.Vector3(k.r, k.g, k.b) }; }, v = a => ({ value: new THREE.Vector3(...a) }), f = x => ({ value: x });
  const m = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, blending: p.glow ? THREE.AdditiveBlending : THREE.NormalBlending,
    uniforms: { ...U, uT: f(0), uMode: f(p.mode), uLife: f(p.life), uSpeed: f(p.speed), uSpread: f(p.spread), uTurb: f(p.turb), uFall: f(p.fall), uStretch: f(p.stretch), uDrag: f(p.drag), uStop: f(p.stop !== undefined ? p.stop - (p.t0 || 0) : 1e9), uSize: { value: new THREE.Vector2(...p.size) }, uPos: v([0, 0, 0]), uArea: v(p.area), uWind: v(p.wind), uDir: v(p.dir), uC1: c(p.color), uC2: c(p.color2), uAlpha: f(p.alpha), uGlow: f(p.glow), uFlash: f(p.flash) } });
  const mesh = new THREE.Mesh(g, m); mesh.frustumCulled = false; mesh.renderOrder = p.glow ? 11 : 10;
  return { obj: mesh, update(t, place) { m.uniforms.uT.value = t - (p.t0 ?? (p.mode === 0 ? -p.life * 2 : 0)); m.uniforms.uPos.value.fromArray(place(t).p); m.uniforms.uAlpha.value = val(p.alpha, t) ?? 1; } };
}
