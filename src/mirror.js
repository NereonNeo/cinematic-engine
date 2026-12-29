// Плоские отражения: сцена рисуется ещё раз из камеры, отражённой в поверхности. На площадку одна высота зеркала.
// Для моря с волнами вид тот же, но шире: волна сама решает, куда смотрит отражённый луч (ocean.js), а сюда приходит за предметами.
import * as THREE from 'three';
import { rt, U, smooth } from './core.js';

const WIDE = 1.16, WAVY = 1.7; // запас по краям, чтобы рябь и волны не выглядывали за кадр
export const MIRROR = { tRefl: { value: null }, uReflM: { value: new THREE.Matrix4() }, uMirOn: { value: 1 } }; // uMirOn - сила зеркала: у самой воды плоский вид перестаёт годиться
export const MIRROR_GLSL = /* glsl */`
uniform sampler2D tRefl; uniform mat4 uReflM;
// wp - точка поверхности, v - к камере, n - нормаль с рябью, a - размытие, D - на каком расстоянии считаем отражаемые предметы
vec3 mirrorC(vec3 wp, vec3 v, vec3 n, float a, float D){
  vec3 s = vec3(0.0); float w = 0.0, j = 6.2831853*fract(52.9829189*fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))) + uTime*61.0);
  for (int i = 0; i < 8; i++) {
    float r = sqrt((float(i) + 0.5)/8.0), t = float(i)*2.39996 + j; vec3 d = reflect(-v, normalize(n + vec3(cos(t), 0.0, sin(t))*r*a)); d.y = max(d.y, 0.004);
    vec4 q = uReflM*vec4(wp + normalize(d)*D, 1.0); if (q.w <= 0.0) continue; s += textureLod(tRefl, clamp(q.xy/q.w, 0.002, 0.998), a*8.0).rgb; w += 1.0;
  }
  return s/max(w, 1.0);
}`;
const BIAS = new THREE.Matrix4().set(.5, 0, 0, .5, 0, .5, 0, .5, 0, 0, .5, .5, 0, 0, 0, 1), P = new THREE.Plane(), C = new THREE.Vector4(), Q = new THREE.Vector4(), F = new THREE.Vector3(), N = new THREE.Vector3(0, 1, 0), O = new THREE.Vector3();

export class Mirror {
  constructor(renderer) { this.r = renderer; this.cam = new THREE.PerspectiveCamera(); }
  render(scene, cam, y, hide, w, h, waves = 0) { // waves - высота волн, 0 - гладкая вода
    const r = this.r, c = this.cam, K = waves ? WAVY : WIDE, W = Math.round(w * K * .8), H = Math.round(h * K * .8); MIRROR.uMirOn.value = waves ? smooth(0, .4 + waves * .5, cam.position.y - y) : 1;
    if (this.t?.width !== W || this.t?.height !== H) { this.t?.dispose(); this.t = rt(W, H, { depthBuffer: true, samples: 4, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter }); }
    const e = cam.matrixWorld.elements; c.position.set(e[12], 2 * y - e[13], e[14]); c.up.set(e[4], -e[5], e[6]); c.lookAt(F.set(-e[8], e[9], -e[10]).add(c.position)); c.near = cam.near; c.far = cam.far; c.updateMatrixWorld(true);
    const p = c.projectionMatrix.copy(cam.projectionMatrix), m = p.elements; m[0] /= K; m[5] /= K; MIRROR.uReflM.value.copy(BIAS).multiply(p).multiply(c.matrixWorldInverse);
    P.setFromNormalAndCoplanarPoint(N, O.set(0, y - .02 - waves * .25, 0)).applyMatrix4(c.matrixWorldInverse); C.set(P.normal.x, P.normal.y, P.normal.z, P.constant); // всё, что ниже поверхности, отсекается
    Q.set((Math.sign(C.x) + m[8]) / m[0], (Math.sign(C.y) + m[9]) / m[5], -1, (1 + m[10]) / m[14]); C.multiplyScalar(2 / C.dot(Q)); m[2] = C.x; m[6] = C.y; m[10] = C.z + 1; m[14] = C.w; c.projectionMatrixInverse.copy(p).invert();
    hide.forEach(o => { o.visible = false; }); r.setRenderTarget(this.t); r.setClearColor(0, 1); r.clear(); U.uDisc.value = waves ? 0 : 1; r.render(scene, c); U.uDisc.value = 1; hide.forEach(o => { o.visible = true; }); MIRROR.tRefl.value = this.t.texture;
  }
}
