// Оптика и плёнка. Ни один проход не хранит состояние прошлого кадра: кадр зависит только от времени.
import * as THREE from 'three';
import { FSPass, rt, U, ATMO } from './core.js';
import * as G from './lens.js';

const VOL = G.DEPTH_FN + ATMO + /* glsl */`
uniform sampler2DShadow tSM; uniform mat4 uSM; uniform float uSMOn; uniform vec4 uBeam; uniform vec3 uCR, uCU, uCF, uCP;
float hg(float m, float g){ float d = 1.0 + g*g - 2.0*g*m; return (1.0 - g*g)/(d*sqrt(d)); }
void main(){
  float d0 = texture(tDepth, vUv).r, z = d0 >= 0.999999 ? 1e6 : linZ(d0);
  vec3 wd = uCR*((vUv.x*2.0 - 1.0)*uProj.x) + uCU*((vUv.y*2.0 - 1.0)*uProj.y) + uCF; float len = length(wd); vec3 dir = wd/len;
  float L = min(z*len, uBeam.w), ph = mix(1.0, hg(dot(dir, uSunDir), 0.6), 0.75), j = ign(gl_FragCoord.xy), T = 1.0, I = 0.0;
  for (int i = 0; i < 28; i++) {
    float u = (float(i) + j)/28.0, t = L*u*u, ds = L*2.0*u/28.0; vec3 p = uCP + dir*t; float vis = 1.0;
    if (uSMOn > 0.5) { vec4 s = uSM*vec4(p, 1.0); s.xyz /= s.w; if (all(greaterThan(s.xyz, vec3(0.0))) && all(lessThan(s.xyz, vec3(1.0)))) vis = texture(tSM, vec3(s.xy, s.z - 0.001)); }
    float sg = uBeam.y*exp(-max(p.y, 0.0)/uBeam.z)*(0.55 + 0.9*aN(p.xz*0.12 + p.y*0.2 + uTime*0.05));
    I += sg*ds*T*vis; T *= exp(-sg*ds);
  }
  o = vec4(I*ph*uBeam.x, mix(1.0, T, min(uBeam.x, 1.0)), 0.0, z);
}`;
const VOLB = `uniform sampler2D tVol; uniform vec2 uDir; void main(){ vec4 c = texture(tVol, vUv); float ws = 1.0; vec2 a = c.xy;
  for (int i = -3; i <= 3; i++) { if (i == 0) continue; vec4 s = texture(tVol, vUv + uDir*float(i)*1.5); float w = exp(-0.18*float(i*i))/(1.0 + abs(s.w - c.w)/(0.03*min(c.w, 2e4) + 0.3)*8.0); a += s.xy*w; ws += w; }
  o = vec4(a/ws, 0.0, c.w); }`;
// Лучи прожекторов: шагаем только внутри конуса, поэтому узкий луч не мерцает. До четырёх сразу.
const NS = 4, SPOTS = G.DEPTH_FN + ATMO + /* glsl */`
uniform vec3 uCR, uCU, uCF, uCP; uniform vec4 uBeam; uniform int uN; uniform vec3 uSP[${NS}], uSD[${NS}], uSC[${NS}]; uniform vec4 uSA[${NS}]; uniform mat4 uSSM[${NS}]; ${Array.from({ length: NS }, (_, i) => `uniform sampler2DShadow tS${i};`).join(' ')}
float hg(float m, float g){ float d = 1.0 + g*g - 2.0*g*m; return (1.0 - g*g)/(d*sqrt(d)); }
float lit(int i, vec3 p){ if (uSA[i].w < 0.5) return 1.0; vec4 s = uSSM[i]*vec4(p, 1.0); if (s.w <= 0.0) return 0.0; s.xyz /= s.w; if (any(lessThan(s.xyz, vec3(0.0))) || any(greaterThan(s.xyz, vec3(1.0)))) return 1.0; vec3 q = vec3(s.xy, s.z - 0.0004);
  ${Array.from({ length: NS }, (_, i) => `if (i == ${i}) return texture(tS${i}, q);`).join(' ')} return 1.0; }
void main(){
  float d0 = texture(tDepth, vUv).r, z = d0 >= 0.999999 ? 1e6 : linZ(d0); vec3 wd = uCR*((vUv.x*2.0 - 1.0)*uProj.x) + uCU*((vUv.y*2.0 - 1.0)*uProj.y) + uCF; float len = length(wd); vec3 dir = wd/len, C = vec3(0.0); float L = min(z*len, 400.0), j = fract(ign(gl_FragCoord.xy) + uTime*61.0);
  for (int i = 0; i < uN; i++) {
    vec3 co = uCP - uSP[i]; float c2 = uSA[i].x*uSA[i].x, dv = dot(dir, uSD[i]), cv = dot(co, uSD[i]), a = dv*dv - c2, b = dv*cv - dot(dir, co)*c2, c = cv*cv - dot(co, co)*c2, h = b*b - a*c, t0 = 0.0, t1 = L; if (h < 0.0 && a < 0.0) continue;
    h = sqrt(max(h, 0.0)); float r0 = (-b - h)/a, r1 = (-b + h)/a, lo = min(r0, r1), hi = max(r0, r1);
    if (a < 0.0) { t0 = max(lo, 0.0); t1 = min(hi, L); if (cv + dv*0.5*(lo + hi) < 0.0) continue; } else if (dv > 0.0) t0 = max(hi, 0.0); else t1 = min(lo, L);
    float far = (uSA[i].z - cv)/(abs(dv) > 1e-4 ? dv : 1e-4); if (dv > 0.0) t1 = min(t1, far); else t0 = max(t0, far); if (t1 <= t0) continue;
    float ds = (t1 - t0)/24.0, s = 0.0;
    for (int k = 0; k < 24; k++) { vec3 p = uCP + dir*(t0 + (float(k) + j)*ds), l = p - uSP[i]; float r = length(l); l /= max(r, 1e-3); float cone = smoothstep(uSA[i].x, uSA[i].y, dot(l, uSD[i]));
      if (cone > 0.0) s += cone*lit(i, p)/max(r*r, 0.6)*mix(1.0, hg(dot(l, -dir), 0.5), 0.6)*(0.6 + 0.8*aN(p.xz*0.5 + p.y*0.6 + uTime*0.25)); }
    C += uSC[i]*s*ds;
  }
  o = vec4(min(C*uBeam.y, vec3(14.0)), z);
}`;
const SPOTB = `uniform sampler2D tVol; uniform vec2 uDir; void main(){ vec4 c = texture(tVol, vUv); float ws = 1.0; vec3 a = c.rgb;
  for (int i = -4; i <= 4; i++) { if (i == 0) continue; vec4 s = texture(tVol, vUv + uDir*float(i)*1.5); float w = exp(-0.12*float(i*i))/(1.0 + abs(s.w - c.w)/(0.03*min(c.w, 2e4) + 0.3)*8.0); a += s.rgb*w; ws += w; }
  o = vec4(a/ws, c.w); }`;
const COMP = G.DEPTH_FN + /* glsl */`layout(location=1) out vec4 o2; uniform sampler2D tScene, tAO, tVol, tSpot; uniform vec3 uSunCol; uniform vec2 uHalf; uniform float uSpotOn;
void main(){
  float d = texture(tDepth, vUv).r, z = d >= 0.999999 ? 1e7 : linZ(d); vec3 c = texture(tScene, vUv).rgb*texture(tAO, vUv).r;
  if (any(isnan(c)) || any(isinf(c))) c = vec3(0.0);
  vec2 hp = vUv*uHalf - 0.5, f = fract(hp), b = (floor(hp) + 0.5)/uHalf, a = vec2(0.0); vec3 sp = vec3(0.0); float ws = 0.0, zq = min(z, 1e6);
  for (int k = 0; k < 4; k++) { vec2 q = vec2(float(k & 1), float(k >> 1)); vec4 s = texture(tVol, b + q/uHalf);
    float w = (mix(1.0 - f.x, f.x, q.x)*mix(1.0 - f.y, f.y, q.y) + 1e-3)/(1e-3 + abs(s.w - zq)/(0.04*min(zq, 2e4) + 0.3)); a += s.xy*w; ws += w; if (uSpotOn > 0.5) sp += texture(tSpot, b + q/uHalf).rgb*w; }
  a /= ws; o = vec4(c*a.y + uSunCol*a.x + sp/ws, 1.0); o2 = vec4(z, 0.0, 0.0, 1.0);
}`;
const FILM = custom => /* glsl */`
uniform sampler2D tColor, tBloom, tStreak, tGhost, tShaft; uniform vec2 uRes, uGrain; uniform float uExposure, uF24, uTime; uniform vec4 uLens, uGlow, uGrade; uniform vec3 uSh, uHi, uTint;
float h1(vec2 p){ vec3 q = fract(vec3(p.xyx)*0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y)*q.z); }
float gn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0 - 2.0*f); return mix(mix(h1(i), h1(i + vec2(1,0)), f.x), mix(h1(i + vec2(0,1)), h1(i + vec2(1,1)), f.x), f.y); }
vec3 hable(vec3 x){ return ((x*(0.15*x + 0.05) + 0.004)/(x*(0.15*x + 0.50) + 0.06)) - 0.0667; }
vec2 lens(vec2 p, float k){ float r2 = p.x*p.x + p.y*p.y*0.26; return p*(1.0 + k*r2)/(1.0 + k*1.26); }
float lum(vec3 c){ return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
${custom || 'vec3 custom(vec3 c, vec2 uv, float t){ return c; }'}
void main(){
  vec2 p = vUv*2.0 - 1.0; float r2 = p.x*p.x + p.y*p.y*0.26, k = uLens.x, ca = uLens.y;
  vec2 g = lens(p, k)*0.5 + 0.5, r = lens(p*(1.0 + ca*r2), k)*0.5 + 0.5, b = lens(p*(1.0 - ca*r2), k)*0.5 + 0.5;
  vec3 col = vec3(texture(tColor, r).r, texture(tColor, g).g, texture(tColor, b).b), bloom = texture(tBloom, g).rgb;
  col = mix(col, bloom, uGlow.x*(1.0 + 1.6*smoothstep(0.35, 1.2, r2)));
  col += vec3(1.0, 0.33, 0.12)*max(max(bloom.r, max(bloom.g, bloom.b)) - 1.0, 0.0)*uGlow.y;
  vec3 st = texture(tStreak, g).rgb; col += mix(st, vec3(0.45, 0.62, 1.0)*dot(st, vec3(0.3, 0.5, 0.2))*1.3, 0.5)*uGlow.z;
  vec2 gv = 1.0 - g, gd = 0.5 - gv;
  col += (texture(tGhost, gv + gd*0.35).rgb*vec3(0.9, 0.6, 0.4) + texture(tGhost, gv + gd*0.9).rgb*vec3(0.28, 0.49, 0.7) + texture(tGhost, gv + gd*1.6).rgb*vec3(0.3, 0.5, 0.35))*uGlow.w;
  col += texture(tShaft, g).rgb*vec3(1.0, 0.88, 0.70);
  col *= uExposure; float l = lum(col); col = mix(col, vec3(l), smoothstep(1.2, 9.0, l)*0.55); col = hable(col*1.9)/hable(vec3(11.2));
  l = lum(col); col *= mix(vec3(1.0), uHi, smoothstep(0.12, 0.70, l)); col = mix(col, col*uSh, (1.0 - smoothstep(0.0, 0.38, l))*0.65);
  col = max(col - uGrade.z, 0.0)/(1.0 - uGrade.z); col = pow(col, vec3(uGrade.w)); vec3 cc = clamp(col, 0.0, 1.0); col = mix(col, cc*cc*(3.0 - 2.0*cc), uGrade.x);
  col = max(mix(vec3(lum(col)), col, uGrade.y), 0.0)*uTint*(1.0 - uLens.w*smoothstep(0.20, 1.30, r2));
  col = custom(col, vUv, uTime);
  col = mix(col*12.92, 1.055*pow(max(col, 0.0), vec3(1.0/2.4)) - 0.055, step(0.0031308, col));
  vec2 gp = gl_FragCoord.xy*(1080.0/uRes.y)/uGrain.y + vec2(h1(vec2(uF24, 2.3)), h1(vec2(uF24, 7.9)))*977.0;
  float a = (gn(gp) + gn(gp*1.93 + 17.0)*0.62 + gn(gp*3.71 + 51.0)*0.38 - 1.0)*1.35, q = clamp(lum(col), 0.0, 1.0);
  col += a*uGrain.x*mix(0.35, 1.0, 4.0*q*(1.0 - q)); o = vec4(clamp(col, 0.0, 1.0), 1.0);
}`;

const n = () => ({ value: null }), v2 = () => ({ value: new THREE.Vector2() }), v3 = () => ({ value: new THREE.Vector3() }), v4 = () => ({ value: new THREE.Vector4() }), f = (x = 0) => ({ value: x });
export class Post {
  constructor(renderer) {
    this.r = renderer; const z = this.lz = n(), pr = this.proj = v4(), dp = this.dp = n(), ed = this.edge = f(); this.cam = { uCR: v3(), uCU: v3(), uCF: v3(), uCP: v3() };
    const D = { tDepth: dp, tLinZ: z, uProj: pr, uEdge: ed }; this.films = new Map();
    this.ao = new FSPass(G.AO_FRAG, { ...D, uRes: v2(), uFrame: f(), uAO: { value: new THREE.Vector2(1.4, 1.1) } }); this.aoB = new FSPass(G.AO_BLUR, { tAO: n(), uDir: v2() });
    this.vol = new FSPass(VOL, { ...U, ...D, ...this.cam, tSM: n(), uSM: { value: new THREE.Matrix4() }, uSMOn: f(), uBeam: v4() }); this.volB = new FSPass(VOLB, { tVol: n(), uDir: v2() });
    const arr = m => ({ value: Array.from({ length: NS }, m) }); this.spot = new FSPass(SPOTS, { ...U, ...D, ...this.cam, uBeam: this.vol.u.uBeam, uN: f(), uSP: arr(() => new THREE.Vector3()), uSD: arr(() => new THREE.Vector3()), uSC: arr(() => new THREE.Vector3()), uSA: arr(() => new THREE.Vector4()), uSSM: arr(() => new THREE.Matrix4()), ...Object.fromEntries(Array.from({ length: NS }, (_, i) => ['tS' + i, n()])) }); this.spotB = new FSPass(SPOTB, { tVol: n(), uDir: v2() });
    this.comp = new FSPass(COMP, { ...D, tScene: n(), tAO: n(), tVol: n(), tSpot: n(), uSpotOn: f(), uSunCol: U.uSunCol, uHalf: v2() });
    const dof = this.dofU = v3(); this.coc = new FSPass(G.COC_FRAG, { ...D, uRes: v2(), uDof: dof }); this.dof = new FSPass(G.DOF_FRAG, { ...D, uRes: v2(), uDof: dof, tColor: n(), tCoc: n() });
    this.mb = new FSPass(G.MB_FRAG, { ...D, tColor: n(), uReproj: { value: new THREE.Matrix4() }, uInvVP: { value: new THREE.Matrix4() }, uRes: v2(), uShutter: f(1), uMaxPx: f(70), uObj: v4() });
    this.down = new FSPass(G.DOWN_FRAG, { tSrc: n(), uTexel: v2(), uKaris: f() }); this.up = new FSPass(G.UP_FRAG, { tSrc: n(), tAdd: n(), uTexel: v2(), uW: f(.62) });
    this.bright = new FSPass(G.BRIGHT_FRAG, { tSrc: n(), uTexel: v2(), uTh: { value: new THREE.Vector2(1.9, 14) } }); this.hb = new FSPass(G.HBLUR_FRAG, { tSrc: n(), tAdd: n(), uTx: f(), uUp: f() });
    this.shaft = new FSPass(G.SHAFT_FRAG, { tSrc: n(), tDepth: z, uSun: v4() });
    this.acc = new FSPass('uniform sampler2D tA, tB; uniform vec2 uW; void main(){ o = vec4(texture(tA, vUv).rgb*uW.x + texture(tB, vUv).rgb*uW.y, 1.0); }', { tA: n(), tB: n(), uW: v2() });
  }
  film(src) { // свой шейдер цветокоррекции подключается сюда
    const k = src || ''; if (!this.films.has(k)) this.films.set(k, new FSPass(FILM(src), { tColor: n(), tBloom: n(), tStreak: n(), tGhost: n(), tShaft: n(), uRes: v2(), uGrain: v2(), uExposure: f(1), uF24: f(), uTime: U.uTime, uLens: v4(), uGlow: v4(), uGrade: v4(), uSh: v3(), uHi: v3(), uTint: v3() }));
    return this.films.get(k);
  }
  setSize(w, h, samples = 4) {
    if (this.w === w && this.h === h && this.s === samples) return; this.all?.forEach(t => { t.depthTexture?.dispose(); t.dispose(); }); Object.assign(this, { w, h, s: samples });
    const dt = new THREE.DepthTexture(w, h, THREE.UnsignedIntType), hw = Math.ceil(w / 2), hh = Math.ceil(h / 2), qw = Math.ceil(w / 4), qh = Math.ceil(h / 4);
    const N = { type: THREE.FloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter };
    this.main = rt(w, h, { samples, depthBuffer: true, depthTexture: dt }); this.a1 = rt(hw, hh); this.a2 = rt(hw, hh); this.v1 = rt(hw, hh, N); this.v2 = rt(hw, hh, N); this.s1 = rt(hw, hh, N); this.s2 = rt(hw, hh, N);
    this.cRT = rt(w, h, { count: 2 }); Object.assign(this.cRT.textures[1], N); this.dRT = rt(w, h); this.mRT = rt(w, h); this.cocRT = rt(w / 8, h / 8);
    this.mips = []; this.ups = []; let a = hw, b = hh; for (let i = 0; i < 6; i++) { this.mips.push(rt(a, b)); if (i < 5) this.ups.push(rt(a, b)); a = Math.max(2, Math.ceil(a / 2)); b = Math.max(2, Math.ceil(b / 2)); }
    this.br = rt(qw, qh); this.shRT = rt(qw, qh); this.st = []; this.su = []; let s = qw; for (let i = 0; i < 5; i++) { s = Math.max(2, Math.ceil(s / 2)); this.st.push(rt(s, qh)); if (i < 4) this.su.push(rt(s, qh)); }
    this.gh = [rt(qw / 2, qh / 2), rt(qw / 4, qh / 4)]; this.sub = rt(w, h); this.ac = [rt(w, h), rt(w, h)];
    this.all = [this.main, this.a1, this.a2, this.v1, this.v2, this.s1, this.s2, this.cRT, this.dRT, this.mRT, this.cocRT, ...this.mips, ...this.ups, this.br, this.shRT, ...this.st, ...this.su, ...this.gh, this.sub, ...this.ac];
  }
  // o: { L, sun, prevVP, dof:[K px·м, фокус м, макс px], obj, frame, custom }
  render(scene, cam, o, out = null) {
    const { r, w, h } = this, L = o.L, X = L.lens, e = cam.matrixWorld.elements, ty = Math.tan(cam.fov * Math.PI / 360), tx = ty * cam.aspect, sc = h / 820, px = (p, t) => p.u.uTexel.value.set(1 / t.width, 1 / t.height);
    this.proj.value.set(tx, ty, cam.near, cam.far); const C = this.cam; C.uCR.value.set(e[0], e[1], e[2]); C.uCU.value.set(e[4], e[5], e[6]); C.uCF.value.set(-e[8], -e[9], -e[10]); C.uCP.value.set(e[12], e[13], e[14]);
    r.setRenderTarget(this.main); r.setClearColor(0, 1); r.clear(); r.render(scene, cam); this.dp.value = this.main.depthTexture;
    this.ao.u.uRes.value.set(this.a1.width, this.a1.height); this.ao.u.uAO.value.y = X.ao; this.ao.render(r, this.a1);
    const blur = (p, k, A, B) => { p.u[k].value = A.texture; p.u.uDir.value.set(1 / A.width, 0); p.render(r, B); p.u[k].value = B.texture; p.u.uDir.value.set(0, 1 / A.height); p.render(r, A); };
    blur(this.aoB, 'tAO', this.a1, this.a2);
    const sm = o.sun.shadow.map?.depthTexture; this.vol.u.tSM.value = sm || null; this.vol.u.uSMOn.value = sm ? 1 : 0; if (sm) this.vol.u.uSM.value.copy(o.sun.shadow.matrix);
    this.vol.u.uBeam.value.set(L.beams.strength, L.beams.dust, L.beams.height, L.beams.distance); this.vol.render(r, this.v1); blur(this.volB, 'tVol', this.v1, this.v2);
    const sl = (o.spots || []).filter(l => l.visible && l.intensity > 0).slice(0, NS), su = this.spot.u; this.comp.u.uSpotOn.value = sl.length ? 1 : 0;
    if (sl.length) {
      su.uN.value = sl.length; sl.forEach((l, i) => { const A = su.uSP.value[i].setFromMatrixPosition(l.matrixWorld), m = l.shadow.map?.depthTexture; su.uSD.value[i].setFromMatrixPosition(l.target.matrixWorld).sub(A).normalize(); su.uSC.value[i].set(l.color.r, l.color.g, l.color.b).multiplyScalar(l.intensity * l.userData.beam); su.uSA.value[i].set(Math.cos(l.angle), Math.cos(l.angle * (1 - l.penumbra)), l.distance || 80, l.castShadow && m ? 1 : 0); su.uSSM.value[i].copy(l.shadow.matrix); su['tS' + i].value = m || null; });
      this.spot.render(r, this.s1); blur(this.spotB, 'tVol', this.s1, this.s2);
    }
    const c = this.comp.u; c.tSpot.value = this.s1.texture; c.tScene.value = this.main.texture; c.tAO.value = this.a1.texture; c.tVol.value = this.v1.texture; c.uHalf.value.set(this.v1.width, this.v1.height); this.comp.render(r, this.cRT); this.lz.value = this.cRT.textures[1];
    this.edge.value = X.edge * sc; this.dofU.value.set(o.dof[0], o.dof[1], Math.max(o.dof[2], X.edge * sc + 1)); this.coc.u.uRes.value.set(this.cocRT.width, this.cocRT.height); this.coc.render(r, this.cocRT);
    this.dof.u.tColor.value = this.cRT.textures[0]; this.dof.u.tCoc.value = this.cocRT.texture; this.dof.u.uRes.value.set(w, h); this.dof.render(r, this.dRT);
    const m = this.mb.u; m.uInvVP.value.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse).invert(); m.uReproj.value.multiplyMatrices(o.prevVP, m.uInvVP.value); m.uObj.value.fromArray(o.obj || [0, 0, 0, 0]); m.uMaxPx.value = 70 * Math.max(1, sc); m.uRes.value.set(w, h); m.tColor.value = this.dRT.texture; this.mb.render(r, this.mRT);
    let s = this.mRT; this.mips.forEach((t, i) => { this.down.u.tSrc.value = s.texture; px(this.down, s); this.down.u.uKaris.value = i ? 0 : 1; this.down.render(r, t); s = t; });
    for (let i = this.ups.length - 1; i >= 0; i--) { this.up.u.tSrc.value = s.texture; this.up.u.tAdd.value = this.mips[i].texture; px(this.up, s); this.up.render(r, this.ups[i]); s = this.ups[i]; }
    const sv = U.uSunDir.value.clone().multiplyScalar(5000).add(cam.position).project(cam), fw = -(e[8] * U.uSunDir.value.x + e[9] * U.uSunDir.value.y + e[10] * U.uSunDir.value.z), nr = fw > .15 ? Math.max(0, Math.min(1, (1.9 - Math.max(Math.abs(sv.x), Math.abs(sv.y))) / .8)) : 0;
    this.shaft.u.tSrc.value = this.mips[0].texture; this.shaft.u.uSun.value.set(sv.x * .5 + .5, sv.y * .5 + .5, nr * nr * X.shafts, 1); this.shaft.render(r, this.shRT);
    this.bright.u.tSrc.value = this.mips[0].texture; px(this.bright, this.mips[0]); this.bright.render(r, this.br); s = this.br; const H = this.hb.u;
    for (const t of this.st) { H.tSrc.value = H.tAdd.value = s.texture; H.uTx.value = 1 / s.width; H.uUp.value = 0; this.hb.render(r, t); s = t; }
    for (let i = this.su.length - 1; i >= 0; i--) { H.tSrc.value = s.texture; H.tAdd.value = this.st[i].texture; H.uTx.value = 1 / s.width; H.uUp.value = .5; this.hb.render(r, this.su[i]); s = this.su[i]; }
    this.down.u.uKaris.value = 0; [[this.br, this.gh[0]], [this.gh[0], this.gh[1]]].forEach(([a, b]) => { this.down.u.tSrc.value = a.texture; px(this.down, a); this.down.render(r, b); });
    const P = this.film(o.custom), u = P.u, g = L.grade; u.tColor.value = this.mRT.texture; u.tBloom.value = this.ups[0].texture; u.tStreak.value = s.texture; u.tGhost.value = this.gh[1].texture; u.tShaft.value = this.shRT.texture;
    u.uRes.value.set(w, h); u.uGrain.value.set(g.grain, g.grainSize); u.uExposure.value = g.exposure; u.uF24.value = o.frame % 4096; u.uLens.value.set(X.distortion, X.ca, 0, X.vignette); u.uGlow.value.set(X.bloom, X.halation, X.streak, X.ghosts);
    u.uGrade.value.set(g.contrast, g.saturation, g.black, g.gamma); u.uSh.value.fromArray(g.shadows); u.uHi.value.fromArray(g.highlights); u.uTint.value.fromArray(g.tint); P.render(r, out);
  }
  // накопление подкадров: настоящий смаз движущихся объектов
  begin() { this.r.setRenderTarget(this.ac[0]); this.r.setClearColor(0, 1); this.r.clear(); }
  add(w) { this.acc.u.tA.value = this.ac[0].texture; this.acc.u.tB.value = this.sub.texture; this.acc.u.uW.value.set(1, w); this.acc.render(this.r, this.ac[1]); this.ac.reverse(); }
  end() { this.acc.u.tA.value = this.acc.u.tB.value = this.ac[0].texture; this.acc.u.uW.value.set(1, 0); this.acc.render(this.r, null); }
}
