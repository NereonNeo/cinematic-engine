// Где стоит объект в момент t: точка p, курс yaw и полный поворот q. Чистая функция времени, ею пользуются и объекты, и камера, и частицы.
import * as THREE from 'three';
import { val, ease, clamp } from './core.js';

const D = Math.PI / 180, E = new THREE.Euler(), V = new THREE.Vector3(), curves = new WeakMap();
export const spin = (x, y, z) => new THREE.Quaternion().setFromEuler(E.set(x, y, z, 'YXZ'));
export const turn = (q, v) => V.fromArray(v).applyQuaternion(q).toArray();
// поворот носителя: tilt 1 - вместе с наклоном, 0 - только курс, между ними - частично (стабилизированная площадка)
export const level = (e, tilt = 1) => (tilt === true ? 1 : +tilt) >= 1 ? e.q : spin(0, e.yaw, 0).slerp(e.q, Math.max(0, +tilt));

// кривая по точкам: ground - с высотой земли под каждой точкой, raw - как записано
export function curveOf(points, ctx) {
  let c = curves.get(points); if (!c) { const mk = f => new THREE.CatmullRomCurve3(points.map(p => new THREE.Vector3(p[0], f(p), p[2])), false, 'centripetal'); curves.set(points, c = { raw: mk(p => p[1]), mk }); }
  return ctx ? (c.ground ||= c.mk(p => p[1] + ctx.heightAt(p[0], p[2]))) : c.raw;
}

// путь: { points, t0, t1 | speed, ease, tilt: нос по склону или траектории, bank: крен в повороте (1 - как в жизни) }
function onPath(d, t, ctx) {
  const q = d.path, free = d.abs || d.float, c = curveOf(q.points, free ? null : ctx), raw = curveOf(q.points), L = c.getLength(), t0 = q.t0 || 0, t1 = q.t1 ?? t0 + L / (q.speed || 1.35), at = s => ease(q.ease || 'linear', (s - t0) / (t1 - t0));
  const spot = k => { const u = c.getUtoTmapping(clamp(k)), v = c.getPoint(u); return [v.x, free ? v.y : raw.getPoint(u).y + ctx.heightAt(v.x, v.z), v.z]; }, dir = k => { const g = c.getTangentAt(clamp(k, .001, .999)); return Math.atan2(g.x, g.z); };
  const k = at(t), yaw = dir(k); let rx = 0, rz = 0;
  if (q.tilt) { const e = 1.2 / L, a = spot(k - e), b = spot(k + e); rx = -Math.atan2(b[1] - a[1], Math.hypot(b[0] - a[0], b[2] - a[2]) || 1e-3) * (+q.tilt); }
  if (q.bank) { const h = .6, a = at(t - h), b = at(t + h); let w = dir(b) - dir(a); w -= Math.round(w / 2 / Math.PI) * 2 * Math.PI; rz = -Math.atan(+q.bank * (b - a) * L / (2 * h) * w / (2 * h) / 9.81); }
  return { p: spot(k), yaw, rx, rz };
}
const base = (d, t, ctx) => { if (d.path) return onPath(d, t, ctx); const v = val(d.pos, t) || [0, 0, 0]; return { p: [v[0], v[1] + (d.abs || d.float ? 0 : ctx.heightAt(v[0], v[2])), v[2]], yaw: 0, rx: 0, rz: 0 }; };

export function placeAt(d, t, ctx) {
  const r = val(d.rot, t), [ax, ay, az] = Array.isArray(r) ? r.map(v => v * D) : [0, (r || 0) * D, 0];
  if (d.attach) { // стоит на носителе: качается вместе с ним
    const h = d.attach, a = ctx.placeOf(h.to, t), q = level(a, h.tilt ?? 1), o = turn(q, val(h.offset, t) || [0, 0, 0]), own = q.clone().multiply(spin(ax, ay, az)); V.set(0, 0, 1).applyQuaternion(own);
    return { p: a.p.map((x, i) => x + o[i]), yaw: Math.atan2(V.x, V.z), q: own, deck: true };
  }
  const b = base(d, t, ctx), p = b.p, yaw = b.yaw + ay; let { rx, rz } = b;
  if (d.float) { // высота считается от воды. Скорость нужна, чтобы встречная волна качала чаще попутной
    const h = .25, u = base(d, t - h, ctx).p, v = base(d, t + h, ctx).p, m = ctx.water(d.float.on).ride(d.float, d.float.size || ctx.hulls.get(d), p[0], p[2], yaw, (v[0] - u[0]) / 2 / h, (v[2] - u[2]) / 2 / h, t);
    p[0] += m.x; p[1] += m.y; p[2] += m.z; rx += m.rx; rz += m.rz;
  }
  return { p, yaw, q: spin(ax + rx, yaw, az + rz) };
}
