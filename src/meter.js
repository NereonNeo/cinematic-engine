// Экспонометр: средняя яркость кадра в ступенях (log2). Из замеров по плану движок строит кривую привыкания камеры к свету.
import * as THREE from 'three';
import { FSPass, rt } from './core.js';

const W = 160, H = 90, w = 16, h = 9; // замер маленький: на оценку света этого хватает
const FRAG = /* glsl */`uniform sampler2D tSrc; void main(){ vec2 c = gl_FragCoord.xy - 0.5; float s = 0.0;
  for (int y = 0; y < 10; y++) for (int x = 0; x < 10; x++) { vec3 k = textureLod(tSrc, (c + (vec2(float(x), float(y)) + 0.5)/10.0)/vec2(${w}.0, ${h}.0), 0.0).rgb; float l = dot(k, vec3(0.2126, 0.7152, 0.0722)); if (!(l > 0.0)) l = 0.0; s += log2(clamp(l, 0.0005, 14.0)); }
  o = vec4(s/100.0, 0.0, 0.0, 1.0); }`;

export class Meter {
  constructor(renderer) {
    this.r = renderer; this.full = rt(W, H, { depthBuffer: true }); this.low = rt(w, h, { type: THREE.FloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }); this.buf = new Float32Array(w * h * 4); this.pass = new FSPass(FRAG, { tSrc: { value: this.full.texture } });
    this.k = Array.from({ length: w * h }, (_, i) => Math.exp(-1.6 * ((((i % w) + .5) / w * 2 - 1) ** 2 + ((Math.floor(i / w) + .5) / h * 2 - 1) ** 2))); this.sum = this.k.reduce((a, b) => a + b, 0); // центр кадра важнее краёв
  }
  read(scene, cam) {
    const r = this.r; r.setRenderTarget(this.full); r.setClearColor(0, 1); r.clear(); r.render(scene, cam); this.pass.render(r, this.low); r.readRenderTargetPixels(this.low, 0, 0, w, h, this.buf);
    return this.k.reduce((a, k, i) => a + k * this.buf[i * 4], 0) / this.sum;
  }
}
