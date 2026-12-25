// Пример шейдера материала: подключается полем shader у объекта. Кладка с неровным цветом.
void surface(inout vec3 color, vec3 p, vec3 n, float t){
  vec2 q = abs(n.y) > 0.7 ? p.xz : abs(n.x) > 0.7 ? p.zy : p.xy; q /= vec2(0.9, 0.45); q.x += 0.5*mod(floor(q.y), 2.0);
  vec2 f = abs(fract(q) - 0.5); float joint = smoothstep(0.44, 0.49, max(f.x, f.y));
  color *= (0.78 + 0.4*aH(floor(q)))*(0.8 + 0.35*aF(p.xz*3.0 + p.y*2.0, 3)); color = mix(color, color*0.35, joint);
}
