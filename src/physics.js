// Физика просчитывается один раз при загрузке и записывается. Дальше это просто воспроизведение, поэтому перемотка точная.
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { rng } from './core.js';

let ready = null; const HZ = 60;
// d: { layout:"wall"|"tower"|"pile", cols, rows, brick:[x,y,z], dur, balls:[{t,from,vel,radius,mass}], blasts:[{t,pos,force,radius}] }
// pile - готовая куча: count камней (или cols*rows), radius - её ширина у земли, vary - разброс размеров. drop: true - камни сыплются сверху
// heightAt - земля. На ровном месте пол плоский, на склоне обломки катятся по настоящему рельефу, а нижние ряды стены врастают в него фундаментом
export async function bakePhysics(d, origin, mat, heightAt = null) {
  await (ready ||= RAPIER.init());
  const W = new RAPIER.World({ x: 0, y: -9.81, z: 0 }); W.timestep = 1 / HZ; const [ox, oy, oz] = origin, [bx, by, bz] = d.brick || [.8, .4, .4], r = rng(d.seed ?? 2), n0 = [], size = [], L = d.layout || 'wall', cols = d.cols || 10, rows = d.rows || 8;
  const S = 48, rough = !!heightAt && !d.abs && !d.attach && Array.from({ length: 17 * 17 }, (_, i) => heightAt(ox + (i % 17 - 8) * 3, oz + (Math.floor(i / 17) - 8) * 3)).some(h => Math.abs(h - oy) > .03); let base = 0;
  if (rough) { const n = S * 2, H = new Float32Array((n + 1) * (n + 1)); for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) H[i * (n + 1) + j] = heightAt(ox + i - S, oz + j - S); W.createCollider(RAPIER.ColliderDesc.heightfield(n, n, H, { x: n, y: 1, z: n }).setTranslation(ox, 0, oz).setFriction(.9)); }
  else W.createCollider(RAPIER.ColliderDesc.cuboid(300, .5, 300).setTranslation(ox, oy - .5, oz).setFriction(.9));
  const yaw = (typeof d.rot === 'number' ? d.rot : 0) * Math.PI / 180, c = Math.cos(yaw), s = Math.sin(yaw), q = { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) };
  const world = (x, z) => [ox + x * c + z * s, oz - x * s + z * c], under = (x, z, e = bx / 2) => { const h = [[0, 0], [e, 0], [-e, 0], [0, e], [0, -e]].map(([i, j]) => heightAt(...world(x + i, z + j))); return [Math.min(...h), Math.max(...h)]; };
  const put = (x, y, z, rot = q, k = [1, 1, 1]) => { const [px, pz] = world(x, z), py = oy + base + y, held = rough && L !== 'pile' && py - by / 2 < under(x, z)[1] + .05, D = held ? RAPIER.RigidBodyDesc.fixed() : RAPIER.RigidBodyDesc.dynamic(); // камень, задевающий склон или почти лежащий на нём, - фундамент: он не проседает
    const b = W.createRigidBody(D.setTranslation(px, py, pz).setRotation(rot).setCanSleep(true)); W.createCollider(RAPIER.ColliderDesc.cuboid(bx * k[0] / 2 - .004, by * k[1] / 2 - .002, bz * k[2] / 2 - .004).setFriction(.75).setRestitution(.05).setDensity(d.density ?? 1.8), b); n0.push(b); size.push(k); };
  if (L === 'tower') { const R = d.radius || 2.2, k = Math.max(6, Math.floor(2 * Math.PI * R / (bx * 1.04))); if (rough) base = Math.min(...Array.from({ length: k }, (_, i) => under(Math.cos(i / k * 2 * Math.PI) * R, Math.sin(i / k * 2 * Math.PI) * R)[0])) - oy; for (let j = 0; j < rows; j++) for (let i = 0; i < k; i++) { const a = (i + (j % 2) / 2) / k * 2 * Math.PI, h = yaw + a + Math.PI / 2; put(Math.cos(a) * R, by * (j + .5), -Math.sin(a) * R, { x: 0, y: Math.sin(h / 2), z: 0, w: Math.cos(h / 2) }); } }
  else if (L === 'pile' && d.drop) for (let i = 0; i < (d.count || cols * rows); i++) put((r() - .5) * 3, 1 + i * by * .9, (r() - .5) * 3);
  else if (L === 'pile') { // куча складывается заранее: камни сыплются в невидимый колодец, стенки убираются, всё укладывается и замирает. В фильме это уже неподвижная куча
    const n = d.count || cols * rows, v = d.vary ?? .35, R = d.radius || 1.15 * Math.cbrt(n * bx * by * bz * 1.6), walls = Array.from({ length: 14 }, (_, i) => { const a = i / 14 * 2 * Math.PI, w = R * .62; return W.createCollider(RAPIER.ColliderDesc.cuboid(R * .2, 60, .25).setTranslation(ox + Math.sin(a) * (w + .25), oy, oz + Math.cos(a) * (w + .25)).setRotation({ x: 0, y: Math.sin(a / 2), z: 0, w: Math.cos(a / 2) }).setFriction(.1)); });
    if (rough) base = Math.max(...Array.from({ length: 12 }, (_, i) => under(Math.cos(i) * R * .6, Math.sin(i) * R * .6)[1])) - oy; const per = Math.max(1, Math.floor((R * .9 / Math.max(bx, bz)) ** 2)), still = () => n0.every(b => { const p = b.linvel(); return Math.hypot(p.x, p.y, p.z) < .06; }), run = (min, max) => { for (let i = 0; i < max && (i < min || i % 10 || !still()); i++) W.step(); };
    for (let i = 0; i < n; i++) { const a = r() * 2 * Math.PI, l = Math.sqrt(r()) * R * .35, k = 1 + (r() - .5) * 2 * v, e = new THREE.Quaternion().set(r() - .5, r() - .5, r() - .5, r() - .5).normalize(); put(Math.cos(a) * l, .6 + Math.floor(i / per) * Math.max(bx, bz) * 1.15, Math.sin(a) * l, { x: e.x, y: e.y, z: e.z, w: e.w }, [k * (1 + (r() - .5) * v), k * (1 + (r() - .5) * v), k * (1 + (r() - .5) * v)]); }
    run(90, 1500); walls.forEach(w => W.removeCollider(w, true));
    for (let k = 0; k < 2; k++) { n0.forEach(b => { const m = b.mass(), low = b.translation().y - oy < 1; b.applyImpulse({ x: (r() - .5) * .8 * m, y: 0, z: (r() - .5) * .8 * m }, true); if (low) b.applyTorqueImpulse({ x: (r() - .5) * m * .7, y: 0, z: (r() - .5) * m * .7 }, true); }); run(40, 40); } run(60, 900); // встряска: камни, стоящие торчком у края, ложатся
    n0.forEach(b => { b.setLinvel({ x: 0, y: 0, z: 0 }, false); b.setAngvel({ x: 0, y: 0, z: 0 }, false); });
  }
  else { if (rough) base = Math.min(...Array.from({ length: cols }, (_, i) => under((i - (cols - 1) / 2) * bx, 0)[0])) - oy; for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) put((i - (cols - 1) / 2 + (j % 2 ? .5 : 0)) * bx, by * (j + .5), 0); }
  const balls = (d.balls || []).map(b => ({ ...b, body: null })), N = n0.length, F = Math.round((d.dur || 8) * HZ) + 1, rec = new Float32Array(F * (N + balls.length) * 7).fill(0), M = N + balls.length;
  // до записи кладка оседает на место: иначе в первую десятую секунды она вздрагивает на 5 см. settle: false - как раньше
  if (d.settle !== false && !d.drop) { for (let i = 0; i < 150; i++) W.step(); n0.forEach(b => { if (b.isDynamic()) { b.setLinvel({ x: 0, y: 0, z: 0 }, false); b.setAngvel({ x: 0, y: 0, z: 0 }, false); } }); }
  n0.forEach(b => b.sleep());
  for (let f = 0; f < F; f++) {
    const t = f / HZ;
    for (const b of balls) if (!b.body && t >= b.t) { b.body = W.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(ox + b.from[0], oy + b.from[1], oz + b.from[2]).setLinvel(...b.vel).setCcdEnabled(true)); W.createCollider(RAPIER.ColliderDesc.ball(b.radius || .4).setDensity(b.density ?? 9).setFriction(.6), b.body); }
    for (const e of d.blasts || []) if (f === Math.round(e.t * HZ)) for (const b of n0) { const p = b.translation(), v = [p.x - ox - e.pos[0], p.y - oy - e.pos[1], p.z - oz - e.pos[2]], l = Math.hypot(...v) || .1, k = Math.max(0, 1 - l / (e.radius || 5)) * (e.force ?? 14) * b.mass(); if (k > 0) { b.applyImpulse({ x: v[0] / l * k, y: (v[1] / l + .45) * k, z: v[2] / l * k }, true); b.applyTorqueImpulse({ x: (r() - .5) * k * .15, y: (r() - .5) * k * .15, z: (r() - .5) * k * .15 }, true); } }
    [...n0, ...balls.map(b => b.body)].forEach((b, i) => { const o = (f * M + i) * 7; if (!b) { rec[o + 1] = -999; rec[o + 6] = 1; return; } const p = b.translation(), w = b.rotation(); rec.set([p.x, p.y, p.z, w.x, w.y, w.z, w.w], o); });
    W.step();
  }
  W.free();
  const obj = new THREE.Group(), im = new THREE.InstancedMesh(new THREE.BoxGeometry(bx * .985, by * .985, bz), await mat({ grid: false }), N), bm = balls.map(() => null); im.castShadow = im.receiveShadow = true; im.frustumCulled = false; im.instanceMatrix.setUsage(THREE.DynamicDrawUsage); obj.add(im);
  const col = new THREE.Color(); for (let i = 0; i < N; i++) im.setColorAt(i, col.setScalar(.82 + r() * .3));
  for (let i = 0; i < balls.length; i++) { bm[i] = new THREE.Mesh(new THREE.SphereGeometry(balls[i].radius || .4, 24, 16), await mat({ color: '#3b3d41', grid: false })); bm[i].castShadow = true; bm[i].frustumCulled = false; obj.add(bm[i]); }
  const A = new THREE.Vector3(), B = new THREE.Vector3(), Q = new THREE.Quaternion(), K = new THREE.Quaternion(), m = new THREE.Matrix4(), scale = size.map(k => new THREE.Vector3(...k));
  return { obj, frames: F, update(t) {
    const x = Math.min(F - 1, Math.max(0, t * HZ)), f = Math.min(F - 2, Math.floor(x)), k = x - f;
    for (let i = 0; i < M; i++) { const a = (f * M + i) * 7, b = a + M * 7; A.fromArray(rec, a); B.fromArray(rec, b); if (A.y < -900) A.copy(B); Q.fromArray(rec, a + 3); K.fromArray(rec, b + 3); A.lerp(B, k); Q.slerp(K, k); if (i < N) im.setMatrixAt(i, m.compose(A, Q, scale[i])); else { bm[i - N].visible = A.y > -900; bm[i - N].position.copy(A); bm[i - N].quaternion.copy(Q); } }
    im.instanceMatrix.needsUpdate = true;
  } };
}
