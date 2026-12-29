// Вайтбокс-манекен: скелет из простых форм и позы-функции времени. Один код для героя и для толпы.
import * as THREE from 'three';
import { clamp, lerp, smooth, rng } from './core.js';
import { level, turn } from './place.js';

const box = (x, y, z, cy = 0, cz = 0) => new THREE.BoxGeometry(x, y, z).translate(0, cy, cz);
const cap = (r, l) => new THREE.CapsuleGeometry(r, l, 3, 10).translate(0, -l / 2, 0);
// Манекен смотрит в +Z, рост 1.8 м. [имя, родитель, точка крепления, форма, цвет]
export const PARTS = [
  ['hips', -1, [0, .95, 0], () => box(.32, .2, .2), 'body'], ['torso', 0, [0, .08, 0], () => box(.42, .5, .23, .28), 'body'], ['head', 1, [0, .56, 0], () => new THREE.SphereGeometry(.135, 16, 12).translate(0, .15, .01), 'skin'],
  ['armL', 1, [.26, .48, 0], () => cap(.055, .28), 'body'], ['foreL', 3, [0, -.3, 0], () => cap(.048, .26), 'skin'], ['armR', 1, [-.26, .48, 0], () => cap(.055, .28), 'body'], ['foreR', 5, [0, -.3, 0], () => cap(.048, .26), 'skin'],
  ['legL', 0, [.1, -.06, 0], () => cap(.08, .4), 'body'], ['shinL', 7, [0, -.42, 0], () => cap(.062, .4), 'dark'], ['legR', 0, [-.1, -.06, 0], () => cap(.08, .4), 'body'], ['shinR', 9, [0, -.42, 0], () => cap(.062, .4), 'dark'],
  ['sword', 6, [0, -.3, 0], () => box(.035, .035, .85, 0, .38), 'metal'], ['shield', 4, [.07, -.16, 0], () => box(.05, .75, .5), 'dark'],
];
const R = 33, P = { torso: 3, head: 6, armL: 9, foreL: 12, armR: 15, foreR: 18, legL: 21, shinL: 24, legR: 27, shinR: 30 }; // R: наклон корня xyz, R+3: сдвиг корня xyz
const { sin, cos, max, PI } = Math;
const gait = (T, A, knee, arm, elbow, lean, bob) => (t, o) => { const f = 2 * PI * t / T, s = sin(f), c = cos(f);
  o[P.legL] = -A * s; o[P.legR] = A * s; o[P.shinL] = .12 + knee * max(0, c); o[P.shinR] = .12 + knee * max(0, -c); o[P.armL] = arm * s; o[P.armR] = -arm * s; o[P.foreL] = o[P.foreR] = -elbow; o[P.torso] = lean; o[P.torso + 1] = .1 * s; o[R + 4] = -bob + bob * cos(2 * f); };
export const CLIPS = { // loop: цикл, иначе длительность в секундах
  idle: { loop: 1, f: (t, o) => { const s = sin(t * 1.7); o[P.torso] = .02 + .015 * s; o[P.armL + 2] = .1; o[P.armR + 2] = -.1; o[P.foreL] = o[P.foreR] = -.18 + .02 * s; o[P.head + 1] = .12 * sin(t * .43); } },
  walk: { loop: 1, f: gait(1.05, .5, .62, .42, .3, .04, .022) }, run: { loop: 1, f: gait(.68, .85, 1.25, .8, 1.35, .22, .05) },
  march: { loop: 1, f: (t, o) => { gait(1.05, .42, .5, .12, .9, .03, .02)(t, o); o[P.armR] = -.35; o[P.foreR] = -1.1; o[P.armL] = -.55; } },
  talk: { loop: 1, f: (t, o) => { CLIPS.idle.f(t, o); o[P.armR] = -.5 - .2 * sin(t * 2.3); o[P.foreR] = -1.1 - .35 * sin(t * 3.1); o[P.armL] = -.25 - .15 * sin(t * 1.9 + 1); o[P.foreL] = -.8 - .3 * sin(t * 2.7 + 2); o[P.head] = .06 * sin(t * 3.7); } },
  point: { loop: 1, f: (t, o) => { CLIPS.idle.f(t, o); o[P.armR] = -1.5; o[P.foreR] = -.05; o[P.torso + 1] = .15; } },
  cheer: { loop: 1, f: (t, o) => { const s = sin(t * 7); o[P.armR] = -2.7 + .25 * s; o[P.armL] = -2.5 - .25 * s; o[P.foreR] = o[P.foreL] = -.3; o[R + 4] = .04 * max(0, s); o[P.head] = -.2; } },
  block: { loop: 1, f: (t, o) => { o[P.armL] = -1.15 + .03 * sin(t * 3); o[P.foreL] = -.7; o[P.armR] = -.3; o[P.foreR] = -1.5; o[P.torso] = .12; o[P.torso + 1] = -.3; o[P.legL] = -.45; o[P.shinL] = .5; o[P.legR] = .25; o[P.shinR] = .35; o[R + 4] = -.07; } },
  attack: { loop: 1, f: (t, o) => { const k = (t / 1.15) % 1, up = smooth(0, .38, k) * (1 - smooth(.42, .58, k)), hit = smooth(.42, .58, k) * (1 - smooth(.72, 1, k)); CLIPS.block.f(t, o); o[P.armR] = -.3 - 2.5 * up - .9 * hit; o[P.foreR] = -1.5 + .6 * up + 1.2 * hit; o[P.torso] = .12 - .15 * up + .3 * hit; o[P.torso + 1] = -.3 - .4 * up + .75 * hit; } },
  kneel: { loop: 1, f: (t, o) => { o[P.legL] = -1.5; o[P.shinL] = 1.55; o[P.legR] = .1; o[P.shinR] = 1.6; o[R + 4] = -.45; o[P.torso] = .15 + .015 * sin(t * 1.7); o[P.head] = .35; o[P.foreL] = o[P.foreR] = -.9; o[P.armL] = o[P.armR] = -.3; } },
  sit: { loop: 1, f: (t, o) => { o[P.legL] = o[P.legR] = -1.5; o[P.shinL] = o[P.shinR] = 1.5; o[R + 4] = -.45; o[P.armL] = o[P.armR] = -.4; o[P.foreL] = o[P.foreR] = -.8; o[P.torso] = .05 + .015 * sin(t * 1.7); } },
  death: { loop: 0, dur: 1.1, f: (t, o) => { const k = clamp(t / 1.1), e = k * k * (3 - 2 * k), b = sin(PI * clamp((t - .9) / .3)) * .04; o[R] = -1.5 * e * e; o[R + 4] = -.83 * e * e + b; o[R + 5] = -.25 * e; o[P.armL] = -1.1 * e; o[P.armR] = -.6 * e; o[P.armL + 2] = .9 * e; o[P.armR + 2] = -1 * e; o[P.legL] = -.35 * e; o[P.shinL] = .7 * e; o[P.shinR] = .25 * e; o[P.head] = -.25 * e; } },
};
const A = new Float32Array(39), B = new Float32Array(39);
// anim: "walk" | [{t, clip, fade, rate}]
export function samplePose(anim, t, phase, rate) {
  const L = typeof anim === 'string' ? [{ t: 0, clip: anim }] : anim; let i = L.length - 1; while (i > 0 && t < L[i].t) i--;
  const put = (e, o) => { o.fill(0); const c = CLIPS[e.clip]; if (!c) throw new Error('нет позы: ' + e.clip); const r = (e.rate || 1) * rate; c.f(c.loop ? (t + phase) * r : max(0, t - e.t), o); };
  put(L[i], A); const fd = L[i].fade ?? .3, k = i ? smooth(0, fd, t - L[i].t) : 1;
  if (k < 1) { put(L[i - 1], B); for (let j = 0; j < 39; j++) A[j] = lerp(B[j], A[j], k); } return A;
}

const E = new THREE.Euler(), M = PARTS.map(() => new THREE.Matrix4()), Rm = new THREE.Matrix4(), T = new THREE.Matrix4(), SV = new THREE.Vector3();
export class Troop { // rows × cols манекенов на InstancedMesh
  constructor(d, mats) {
    this.d = d; const rows = d.rows || 1, cols = d.cols || 1, n = this.n = rows * cols, r = rng(d.seed ?? 1), sp = d.spacing || [1.3, 1.6], j = d.jitter ?? .25;
    this.unit = []; for (let a = 0; a < rows; a++) for (let b = 0; b < cols; b++) this.unit.push({ x: (b - (cols - 1) / 2) * sp[0] + (r() - .5) * 2 * j * (n > 1), z: -(a * sp[1]) + (r() - .5) * 2 * j * (n > 1), ph: n > 1 ? r() * (d.sync ? .12 : 4) : 0, rate: n > 1 ? .95 + r() * .1 : 1, lag: n > 1 ? r() * (d.delay ?? .4) : 0, s: n > 1 ? .94 + r() * .12 : d.size || 1, die: Infinity });
    const c = d.casualties; if (c) for (const u of this.unit) if (r() < c.share) u.die = lerp(c.t0, c.t1, r());
    this.group = new THREE.Group(); const armed = d.armed ?? n > 1;
    this.mesh = PARTS.map(([name, , , geo, m]) => { if (!armed && (name === 'sword' || name === 'shield')) return null; const k = new THREE.InstancedMesh(geo(), mats[m], n); k.castShadow = k.receiveShadow = true; k.frustumCulled = false; k.instanceMatrix.setUsage(THREE.DynamicDrawUsage); this.group.add(k); return k; });
  }
  update(t, place, heightAt) { // place(t) -> {p, yaw, q, deck} центра строя. На палубе строй стоит по её плоскости, а люди держатся почти прямо: lean 0 - отвесно, 1 - вместе с палубой
    const now = place(t), y0 = heightAt(now.p[0], now.p[2]);
    this.unit.forEach((u, i) => {
      const dead = t > u.die, C = dead && !now.deck ? (u.at ||= place(u.die)) : now, c = cos(C.yaw), s = sin(C.yaw), o3 = C.deck && turn(C.q, [u.x, 0, u.z]), x = C.p[0] + (o3 ? o3[0] : u.x * c + u.z * s), z = C.p[2] + (o3 ? o3[2] : u.z * c - u.x * s), y = o3 ? C.p[1] + o3[1] : this.n > 1 ? heightAt(x, z) + (C.p[1] - (dead ? heightAt(C.p[0], C.p[2]) : y0)) : C.p[1];
      const o = dead ? samplePose([{ t: -1, clip: 'block' }, { t: u.die, clip: 'death', fade: .15 }], t, 0, 1) : samplePose(this.d.anim || 'idle', t - u.lag, u.ph, u.rate);
      if (C.deck) { Rm.makeRotationFromQuaternion(level(C, dead ? 1 : this.d.lean ?? .3)); if (dead) Rm.multiply(T.makeRotationY(u.ph)); } else if (this.n === 1) Rm.makeRotationFromQuaternion(C.q); else Rm.makeRotationY(C.yaw + (dead ? u.ph : 0)); Rm.setPosition(x, y, z); if (u.s !== 1) Rm.scale(SV.setScalar(u.s));
      PARTS.forEach(([, par, pv], k) => {
        const q = k * 3; if (k < 11) E.set(o[q], o[q + 1], o[q + 2]); else E.set(0, 0, 0); if (!k) E.set(o[R], o[R + 1], o[R + 2]);
        T.makeRotationFromEuler(E).setPosition(pv[0] + (k ? 0 : o[R + 3]), pv[1] + (k ? 0 : o[R + 4]), pv[2] + (k ? 0 : o[R + 5])); M[k].multiplyMatrices(k ? M[par] : Rm, T); this.mesh[k]?.setMatrixAt(i, M[k]);
      });
    });
    for (const m of this.mesh) if (m) m.instanceMatrix.needsUpdate = true;
  }
}
