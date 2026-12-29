// Камера: любое движение - чистая функция времени плана. Координаты Y отсчитываются от земли.
import { val, isAnim, track, clamp, ease } from './core.js';
import { curveOf, level, turn } from './place.js';

const SENSOR = 20.25; // мм, высота кадра 16:9 на полном кадре
export const mmToFov = mm => 2 * Math.atan(SENSOR / 2 / mm) * 180 / Math.PI;
const lin = v => (isAnim(v) && !v.ease ? { ...v, ease: 'linear' } : v); // камера по умолчанию едет равномерно

// цель: [x,y,z] | "id" | {target:"id", offset:[x,y,z], tilt} | {points:[...], target?, ease, t0, t1} - гладкая кривая | анимация между любыми из них
function point(v, t, dur, st, ctx) {
  if (isAnim(v)) {
    if (!(v.keys ? v.keys.map(k => k[1]) : [v.from, v.to]).every(Array.isArray)) return track(v, t, dur, q => point(q, t, dur, st, ctx)); // переход взгляда с объекта на объект
    v = val(lin(v), t, dur);
  }
  if (Array.isArray(v)) return [v[0], v[1] + ctx.heightAt(v[0], v[2]), v[2]];
  let off;
  if (v.points) { // с target точки кривой заданы в системе объекта: x вбок, y вверх, z вперёд
    const a = v.t0 ?? 0, q = curveOf(v.points, v.target ? null : ctx).getPointAt(ease(v.ease || 'linear', (t - a) / Math.max(1e-6, (v.t1 ?? dur) - a))); if (!v.target) return q.toArray(); off = q.toArray();
  } else off = val(v.offset, t, dur) || [0, 1.5, 0];
  const e = ctx.placeOf(typeof v === 'string' ? v : v.target, st), o = turn(level(e, v.tilt ?? 0), off); return e.p.map((x, i) => x + o[i]);
}
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const over = (y, m, k = .5) => { const d = (y - m) / k; return d > 12 ? y : m + k * Math.log1p(Math.exp(d)); }; // мягкий предел снизу

// t - время плана, st - время площадки (с учётом замедления)
export function evalCamera(c, t, dur, st, ctx, H) {
  if (c.abs) ctx = { ...ctx, heightAt: () => 0, free: true }; // Y от нуля, а не от земли: нужно над водой
  const own = v => (c.tilt && v?.target && v.target === c.target && v.tilt === undefined ? { ...v, tilt: c.tilt } : v), curve = v => (v?.points && !v.ease ? { ...v, ease: c.ease } : v), aim = d => point(own(curve(c.look)) || d, t, dur, st, ctx); // tilt: камера закреплена на объекте и качается с ним
  const g = k => val(lin(c[k]), t, dur); let pos, look, obj = null, fov = c.fov !== undefined ? g('fov') : mmToFov(g('lens') ?? 35);
  const type = c.type || 'move';
  if (type === 'orbit') {
    const o = point(c.target ?? c.center ?? [0, 1.5, 0], t, dur, st, ctx), a = (g('angle') ?? 0) * Math.PI / 180, r = g('radius') ?? 8;
    pos = [o[0] + Math.sin(a) * r, o[1] + (g('height') ?? 1), o[2] + Math.cos(a) * r]; look = c.look ? aim() : o;
  } else if (type === 'follow') {
    pos = point({ target: c.target, tilt: c.tilt, offset: g('offset') || [0, 2, -5] }, t, dur, st, ctx); look = aim({ target: c.target, tilt: c.tilt, offset: [0, 1.4, 0] });
    const e = ctx.placeOf(c.target, st); obj = [e.p[0], e.p[1] + 1, e.p[2], c.sharpRadius ?? 1.8];
  } else if (type === 'path') {
    pos = point({ points: c.points, target: c.target, tilt: c.tilt, ease: c.ease, t0: c.t0, t1: c.t1 }, t, dur, st, ctx); look = aim(c.target ? { target: c.target, tilt: c.tilt, offset: [0, 1.4, 0] } : [0, 1.5, 0]);
    if (c.target && c.sharpRadius) obj = [...ctx.placeOf(c.target, st).p, c.sharpRadius];
  } else { pos = point(c.pos || [0, 1.7, 8], t, dur, st, ctx); look = aim([0, 1.5, 0]); }
  if (type === 'dollyzoom') { const p0 = point(c.pos, 0, dur, st, ctx), l0 = point(c.look, 0, dur, st, ctx); fov = 2 * Math.atan(Math.tan(fov * Math.PI / 360) * dist(p0, l0) / dist(pos, look)) * 180 / Math.PI; }
  if (!ctx.free) pos[1] = Math.max(pos[1], ctx.heightAt(pos[0], pos[2]) + .25);
  if (c.float) pos[1] += ctx.swell(pos[0], pos[2], st) * (+g('float')); // камера на шлюпке: поднимается и опускается с волной
  const sea = ctx.surface?.(pos[0], pos[2], st) ?? -1e9; if (sea > -1e8) pos[1] = over(pos[1], sea + .3); // гребень не должен накрыть объектив
  let up = null, lean = 0; if (c.tilt && c.target) { up = turn(level(ctx.placeOf(c.target, st), c.tilt), [0, 1, 0]); lean = Math.acos(clamp(up[1], -1, 1)); }
  // рука оператора и тряска от событий
  let roll = (g('roll') ?? 0) * Math.PI / 180; const hand = g('hand') ?? 0, d = dist(pos, look);
  const n = (a, b, e) => Math.sin(t * a + b) * .6 + Math.sin(t * a * 2.13 + e) * .3 + Math.sin(t * a * 5.7 + b * 1.7) * .1;
  if (hand) { pos[0] += .05 * hand * n(1.1, .3, 2.1); pos[1] += .035 * hand * n(1.37, 1.9, .4); pos[2] += .04 * hand * n(.93, 4.1, 3.3); const k = d * .0042 * hand; look[0] += k * n(.71, 2.6, 5.1); look[1] += k * n(.83, .7, 1.2); look[2] += k * n(.67, 3.3, 4.4); roll += .0035 * hand * n(.57, 1.1, 2.9); }
  for (const s of c.shake || []) { const a = st - s.t; if (a < 0 || a > 3) continue; const k = (s.amp ?? 1) * Math.exp(-a * (s.decay ?? 3)) * d * .012; look[0] += k * Math.sin(a * 47); look[1] += k * Math.sin(a * 61 + 1); roll += k / d * .8 * Math.sin(a * 39 + 2); }
  // фокус: метры, объект или перевод между ними (равномерно в диоптриях, как у фокус-пуллера)
  const fd = f => Math.max(.3, f === undefined ? d : typeof f === 'number' ? f : dist(pos, point(f, t, dur, st, ctx)));
  const F = isAnim(c.focus) ? Math.max(.3, 1 / Math.max(1e-5, track(c.focus, t, dur, f => 1 / fd(f)))) : fd(c.focus), f = SENSOR / 2 / Math.tan(fov * Math.PI / 360) / 1000, N = g('fstop') ?? 4;
  return { pos, look, roll, up, lean, fov: fov * (1 - .12 / Math.max(F, 1.5)), dof: [f * f / N / 2 / (SENSOR / 1000) * H, F, .02 * H], obj };
}
export function applyCamera(cam, e, aspect) {
  cam.fov = e.fov; cam.aspect = aspect; cam.near = .1; cam.far = 12000; cam.updateProjectionMatrix();
  cam.position.fromArray(e.pos); cam.up.fromArray(e.up || [0, 1, 0]); cam.lookAt(...e.look); if (e.roll) cam.rotateZ(e.roll); cam.updateMatrixWorld(true);
}
