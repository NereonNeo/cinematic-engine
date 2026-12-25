// Физика просчитывается один раз при загрузке и записывается. Дальше это просто воспроизведение, поэтому перемотка точная.
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { rng } from './core.js';

let ready = null; const HZ = 60;
// d: { layout:"wall"|"tower"|"pile", cols, rows, brick:[x,y,z], dur, balls:[{t,from,vel,radius,mass}], blasts:[{t,pos,force,radius}] }
export async function bakePhysics(d, origin, mat) {
  await (ready ||= RAPIER.init());
  const W = new RAPIER.World({ x: 0, y: -9.81, z: 0 }); W.timestep = 1 / HZ; const [ox, oy, oz] = origin, [bx, by, bz] = d.brick || [.8, .4, .4], r = rng(d.seed ?? 2), n0 = [], L = d.layout || 'wall', cols = d.cols || 10, rows = d.rows || 8;
  W.createCollider(RAPIER.ColliderDesc.cuboid(300, .5, 300).setTranslation(ox, oy - .5, oz).setFriction(.9));
  const yaw = (typeof d.rot === 'number' ? d.rot : 0) * Math.PI / 180, c = Math.cos(yaw), s = Math.sin(yaw), q = { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) };
  const put = (x, y, z, rot = q) => { const b = W.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(ox + x * c + z * s, oy + y, oz - x * s + z * c).setRotation(rot).setCanSleep(true)); W.createCollider(RAPIER.ColliderDesc.cuboid(bx / 2 - .004, by / 2 - .002, bz / 2 - .004).setFriction(.75).setRestitution(.05).setDensity(d.density ?? 1.8), b); n0.push(b); };
  if (L === 'tower') { const R = d.radius || 2.2, k = Math.max(6, Math.floor(2 * Math.PI * R / (bx * 1.04))); for (let j = 0; j < rows; j++) for (let i = 0; i < k; i++) { const a = (i + (j % 2) / 2) / k * 2 * Math.PI, h = yaw + a + Math.PI / 2; put(Math.cos(a) * R, by * (j + .5), -Math.sin(a) * R, { x: 0, y: Math.sin(h / 2), z: 0, w: Math.cos(h / 2) }); } }
  else if (L === 'pile') for (let i = 0; i < cols * rows; i++) put((r() - .5) * 3, 1 + i * by * .9, (r() - .5) * 3);
  else for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) put((i - (cols - 1) / 2 + (j % 2 ? .5 : 0)) * bx, by * (j + .5), 0);
  const balls = (d.balls || []).map(b => ({ ...b, body: null })), N = n0.length, F = Math.round((d.dur || 8) * HZ) + 1, rec = new Float32Array(F * (N + balls.length) * 7).fill(0), M = N + balls.length;
  n0.forEach(b => b.sleep());
  for (let f = 0; f < F; f++) {
    const t = f / HZ;
    for (const b of balls) if (!b.body && t >= b.t) { b.body = W.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(ox + b.from[0], oy + b.from[1], oz + b.from[2]).setLinvel(...b.vel).setCcdEnabled(true)); W.createCollider(RAPIER.ColliderDesc.ball(b.radius || .4).setDensity(b.density ?? 9).setFriction(.6), b.body); }
    for (const e of d.blasts || []) if (f === Math.round(e.t * HZ)) for (const b of n0) { const p = b.translation(), v = [p.x - ox - e.pos[0], p.y - oy - e.pos[1], p.z - oz - e.pos[2]], l = Math.hypot(...v) || .1, k = Math.max(0, 1 - l / (e.radius || 5)) * (e.force ?? 14) * b.mass(); if (k > 0) { b.applyImpulse({ x: v[0] / l * k, y: (v[1] / l + .45) * k, z: v[2] / l * k }, true); b.applyTorqueImpulse({ x: (r() - .5) * k * .15, y: (r() - .5) * k * .15, z: (r() - .5) * k * .15 }, true); } }
    [...n0, ...balls.map(b => b.body)].forEach((b, i) => { const o = (f * M + i) * 7; if (!b) { rec[o + 1] = -999; rec[o + 6] = 1; return; } const p = b.translation(), w = b.rotation(); rec.set([p.x, p.y, p.z, w.x, w.y, w.z, w.w], o); });
    W.step();
  }
  W.free();
  const obj = new THREE.Group(), im = new THREE.InstancedMesh(new THREE.BoxGeometry(bx * .985, by * .985, bz), await mat({ grid: false }), N), bm = balls.map(() => null); im.castShadow = im.receiveShadow = true; im.frustumCulled = false; obj.add(im);
  const col = new THREE.Color(); for (let i = 0; i < N; i++) im.setColorAt(i, col.setScalar(.82 + r() * .3));
  for (let i = 0; i < balls.length; i++) { bm[i] = new THREE.Mesh(new THREE.SphereGeometry(balls[i].radius || .4, 24, 16), await mat({ color: '#3b3d41', grid: false })); bm[i].castShadow = true; bm[i].frustumCulled = false; obj.add(bm[i]); }
  const A = new THREE.Vector3(), B = new THREE.Vector3(), Q = new THREE.Quaternion(), K = new THREE.Quaternion(), m = new THREE.Matrix4(), one = new THREE.Vector3(1, 1, 1);
  return { obj, frames: F, update(t) {
    const x = Math.min(F - 1, Math.max(0, t * HZ)), f = Math.min(F - 2, Math.floor(x)), k = x - f;
    for (let i = 0; i < M; i++) { const a = (f * M + i) * 7, b = a + M * 7; A.fromArray(rec, a); B.fromArray(rec, b); if (A.y < -900) A.copy(B); Q.fromArray(rec, a + 3); K.fromArray(rec, b + 3); A.lerp(B, k); Q.slerp(K, k); if (i < N) im.setMatrixAt(i, m.compose(A, Q, one)); else { bm[i - N].visible = A.y > -900; bm[i - N].position.copy(A); bm[i - N].quaternion.copy(Q); } }
    im.instanceMatrix.needsUpdate = true;
  } };
}
