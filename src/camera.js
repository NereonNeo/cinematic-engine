// Камера: любое движение - чистая функция времени плана. Координаты Y отсчитываются от земли.
import * as THREE from 'three';
import { val, isAnim, clamp, lerp, ease } from './core.js';

const SENSOR = 20.25; // мм, высота кадра 16:9 на полном кадре
export const mmToFov = mm => 2 * Math.atan(SENSOR / 2 / mm) * 180 / Math.PI;
const lin = v => (isAnim(v) && !v.ease ? { ...v, ease: 'linear' } : v); // камера по умолчанию едет равномерно
const curves = new WeakMap();
export function curveOf(points, ctx) {
  if (!curves.has(points)) curves.set(points, new THREE.CatmullRomCurve3(points.map(p => new THREE.Vector3(p[0], p[1] + ctx.heightAt(p[0], p[2]), p[2])), false, 'centripetal'));
  return curves.get(points);
}

// цель: [x,y,z] | "id" | {target:"id", offset:[x,y,z]} | анимация между точками
function point(v, t, dur, st, ctx) {
  if (isAnim(v) && !Array.isArray(v.from ?? v.keys[0][1])) { // переход взгляда с объекта на объект
    const a = v.t0 ?? 0, b = v.t1 ?? dur, k = ease(v.ease || 'inout', (t - a) / (b - a)), A = point(v.from, t, dur, st, ctx), B = point(v.to, t, dur, st, ctx);
    return A.map((x, i) => lerp(x, B[i], k));
  }
  v = val(lin(v), t, dur);
  if (Array.isArray(v)) return [v[0], v[1] + ctx.heightAt(v[0], v[2]), v[2]];
  const id = typeof v === 'string' ? v : v.target, off = val(v.offset, t, dur) || [0, 1.5, 0], e = ctx.placeOf(id, st);
  const c = Math.cos(e.yaw), s = Math.sin(e.yaw); return [e.p[0] + off[0] * c + off[2] * s, e.p[1] + off[1], e.p[2] - off[0] * s + off[2] * c];
}
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

// t - время плана, st - время площадки (с учётом замедления)
export function evalCamera(c, t, dur, st, ctx, H) {
  if (c.abs) ctx = { ...ctx, heightAt: () => 0, free: true }; // Y от нуля, а не от земли: нужно над водой
  const u = clamp(t / dur), g = k => val(lin(c[k]), t, dur); let pos, look, obj = null, fov = c.fov !== undefined ? g('fov') : mmToFov(g('lens') ?? 35);
  const type = c.type || 'move';
  if (type === 'orbit') {
    const o = point(c.target ?? c.center ?? [0, 1.5, 0], t, dur, st, ctx), a = (g('angle') ?? 0) * Math.PI / 180, r = g('radius') ?? 8;
    pos = [o[0] + Math.sin(a) * r, o[1] + (g('height') ?? 1), o[2] + Math.cos(a) * r]; look = c.look ? point(c.look, t, dur, st, ctx) : o;
  } else if (type === 'follow') {
    pos = point({ target: c.target, offset: g('offset') || [0, 2, -5] }, t, dur, st, ctx); look = point(c.look || { target: c.target, offset: [0, 1.4, 0] }, t, dur, st, ctx);
    const e = ctx.placeOf(c.target, st); obj = [e.p[0], e.p[1] + 1, e.p[2], c.sharpRadius ?? 1.8];
  } else if (type === 'path') {
    const q = curveOf(c.points, ctx).getPointAt(ease(c.ease || 'linear', u)); pos = [q.x, q.y, q.z]; look = point(c.look || [0, 1.5, 0], t, dur, st, ctx);
  } else { pos = point(c.pos || [0, 1.7, 8], t, dur, st, ctx); look = point(c.look || [0, 1.5, 0], t, dur, st, ctx); }
  if (type === 'dollyzoom') { const p0 = point(c.pos, 0, dur, st, ctx), l0 = point(c.look, 0, dur, st, ctx); fov = 2 * Math.atan(Math.tan(fov * Math.PI / 360) * dist(p0, l0) / dist(pos, look)) * 180 / Math.PI; }
  if (!ctx.free) pos[1] = Math.max(pos[1], ctx.heightAt(pos[0], pos[2]) + .25);
  // рука оператора и тряска от событий
  let roll = (g('roll') ?? 0) * Math.PI / 180; const hand = g('hand') ?? 0, d = dist(pos, look);
  const n = (a, b, e) => Math.sin(t * a + b) * .6 + Math.sin(t * a * 2.13 + e) * .3 + Math.sin(t * a * 5.7 + b * 1.7) * .1;
  if (hand) { pos[0] += .05 * hand * n(1.1, .3, 2.1); pos[1] += .035 * hand * n(1.37, 1.9, .4); pos[2] += .04 * hand * n(.93, 4.1, 3.3); const k = d * .0042 * hand; look[0] += k * n(.71, 2.6, 5.1); look[1] += k * n(.83, .7, 1.2); look[2] += k * n(.67, 3.3, 4.4); roll += .0035 * hand * n(.57, 1.1, 2.9); }
  for (const s of c.shake || []) { const a = st - s.t; if (a < 0 || a > 3) continue; const k = (s.amp ?? 1) * Math.exp(-a * (s.decay ?? 3)) * d * .012; look[0] += k * Math.sin(a * 47); look[1] += k * Math.sin(a * 61 + 1); roll += k / d * .8 * Math.sin(a * 39 + 2); }
  // фокус: метры, объект или перевод между ними (равномерно в диоптриях, как у фокус-пуллера)
  const fd = f => (f === undefined ? d : typeof f === 'number' ? f : dist(pos, point(f, t, dur, st, ctx))); let F;
  if (isAnim(c.focus)) { const f = c.focus, a = f.t0 ?? 0, b = f.t1 ?? dur; F = 1 / lerp(1 / fd(f.from), 1 / fd(f.to), ease(f.ease, (t - a) / (b - a))); } else F = fd(c.focus);
  F = Math.max(.3, F); const f = SENSOR / 2 / Math.tan(fov * Math.PI / 360) / 1000, N = g('fstop') ?? 4;
  return { pos, look, roll, fov: fov * (1 - .12 / Math.max(F, 1.5)), dof: [f * f / N / 2 / (SENSOR / 1000) * H, F, .02 * H], obj };
}
export function applyCamera(cam, e, aspect) {
  cam.fov = e.fov; cam.aspect = aspect; cam.near = .1; cam.far = 12000; cam.updateProjectionMatrix();
  cam.position.fromArray(e.pos); cam.up.set(0, 1, 0); cam.lookAt(...e.look); if (e.roll) cam.rotateZ(e.roll); cam.updateMatrixWorld(true);
}
