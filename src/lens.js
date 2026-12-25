// Lens passes adapted from github.com/michaelheina/threejs-cinematic-skill-for-agents
// MIT License, Copyright (c) 2026 Michael Heina. Full text: LICENSES/threejs-cinematic-skill.txt

export const DEPTH_FN = /* glsl */`
uniform sampler2D tDepth, tLinZ; uniform vec4 uProj;   // tanX, tanY, near, far
float linZ(float d){ return uProj.z*uProj.w / (uProj.w - d*(uProj.w - uProj.z)); }
float LZ(vec2 uv){ return min(texture(tLinZ, uv).r, 1e7); }
float ndcZ(float z){ float n = uProj.z, f = uProj.w; return (f + n)/(f - n) - 2.0*f*n/((f - n)*z); }
float ign(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
uniform float uEdge;   // extra blur (px) at the frame edges, like the soft field of an anamorphic lens
float edgeCoc(vec2 uv){ vec2 p = uv*2.0 - 1.0; return uEdge * smoothstep(0.28, 1.22, p.x*p.x + p.y*p.y*0.26); }
`;

export const AO_FRAG = DEPTH_FN + /* glsl */`
uniform vec2 uRes; uniform float uFrame; uniform vec2 uAO;   // radius (m), intensity
vec3 posAt(vec2 uv){ float z = linZ(texture(tDepth, uv).r); return vec3((uv*2.0 - 1.0)*uProj.xy*z, z); }
void main(){
  float d0 = texture(tDepth, vUv).r;
  if (d0 >= 0.999999) { o = vec4(1.0, 1e4, 0.0, 1.0); return; }
  vec3 P = posAt(vUv);
  if (P.z > 1200.0) { o = vec4(1.0, P.z, 0.0, 1.0); return; }
  vec2 px = 1.0/uRes;
  vec3 pr = posAt(vUv + vec2(px.x, 0.0)), pl = posAt(vUv - vec2(px.x, 0.0));
  vec3 pu = posAt(vUv + vec2(0.0, px.y)), pd = posAt(vUv - vec2(0.0, px.y));
  vec3 dx = abs(pr.z - P.z) < abs(P.z - pl.z) ? pr - P : P - pl;
  vec3 dy = abs(pu.z - P.z) < abs(P.z - pd.z) ? pu - P : P - pd;
  vec3 N = normalize(cross(dy, dx));
  float R = uAO.x * clamp(P.z*0.022, 0.30, 3.2);
  float rU = min(R / (P.z*uProj.x) * 0.5, 0.05);
  float asp = uRes.x/uRes.y;
  float ang = ign(gl_FragCoord.xy + uFrame*5.0) * 6.2831853, sum = 0.0;
  for(int i=0;i<12;i++){
    float fi = (float(i) + 0.5)/12.0, a = ang + float(i)*2.39996;
    vec3 v = posAt(vUv + vec2(cos(a), sin(a)*asp) * rU * sqrt(fi)) - P;
    float vv = dot(v, v), vn = dot(v, N);
    float f = max(R*R - vv, 0.0);
    sum += f*f*f * max((vn - 0.012*P.z - 0.02) / (vv + 0.01), 0.0);
  }
  float A = max(0.0, 1.0 - sum * (5.0 / (pow(R, 6.0) * 12.0)) * uAO.y);
  A = mix(A, 1.0, smoothstep(500.0, 1200.0, P.z));
  o = vec4(A, P.z, 0.0, 1.0);
}`;

export const AO_BLUR = /* glsl */`
uniform sampler2D tAO; uniform vec2 uDir;
void main(){
  vec2 c = texture(tAO, vUv).rg; float s = c.r, w = 1.0;
  for(int i=-3;i<=3;i++){ if (i == 0) continue;
    vec2 t = texture(tAO, vUv + uDir*float(i)).rg;
    float k = exp(-float(i*i)*0.18) * exp(-abs(t.g - c.g) / (0.04*c.g + 0.08));
    s += t.r*k; w += k; }
  o = vec4(s/w, c.g, 0.0, 1.0);
}`;

export const COC_FRAG = DEPTH_FN + /* glsl */`
uniform vec2 uRes; uniform vec3 uDof;
void main(){
  float m = 0.0;
  for(int y=-2;y<=2;y++) for(int x=-2;x<=2;x++){
    float z = LZ(vUv + vec2(float(x), float(y))*1.25/uRes);
    m = max(m, min(uDof.x*abs(1.0/z - 1.0/uDof.y), uDof.z));
  }
  o = vec4(min(m + edgeCoc(vUv), uDof.z)/uDof.z);
}`;

export const DOF_FRAG = DEPTH_FN + /* glsl */`
uniform sampler2D tColor, tCoc; uniform vec2 uRes; uniform vec3 uDof;   // K, focus, max px
float coc(float z, vec2 uv){ return min(uDof.x*abs(1.0/z - 1.0/uDof.y) + edgeCoc(uv), uDof.z); }
void main(){
  vec3 col = texture(tColor, vUv).rgb;
  if (texture(tCoc, vUv).r*uDof.z < 0.45) { o = vec4(col, 1.0); return; }
  float z0 = LZ(vUv), c0 = coc(z0, vUv), tot = 1.0, radius = 0.75;
  float stepK = max(1.35, uDof.z*uDof.z/112.0);         // 56 samples reach the largest blur radius
  float rot = ign(gl_FragCoord.xy)*6.2831853;
  for(int i=0;i<56;i++){
    if (radius >= uDof.z) break;
    float a = rot + float(i)*2.39996323;
    vec2 tc = vUv + vec2(cos(a)*0.60, sin(a)) * radius / uRes;
    float zs = LZ(tc), cs = coc(zs, tc);
    if (zs > z0) cs = min(cs, c0*2.0);
    float m = smoothstep(radius - 0.5, radius + 0.5, cs);
    col += mix(col/tot, texture(tColor, tc).rgb, m); tot += 1.0;
    radius += stepK/radius;
  }
  o = vec4(col/tot, 1.0);
}`;

export const MB_FRAG = DEPTH_FN + /* glsl */`
uniform sampler2D tColor; uniform mat4 uReproj, uInvVP; uniform vec2 uRes; uniform float uShutter, uMaxPx; uniform vec4 uObj;   // uObj: a body moving with the camera (xyz, radius) - not smeared
void main(){
  vec3 c = texture(tColor, vUv).rgb;
  float zc0 = LZ(vUv), dz = zc0 > 9e6 ? 1.0 : ndcZ(zc0);
  vec4 prev = uReproj * vec4(vUv*2.0 - 1.0, dz, 1.0);
  if (uObj.w > 0.0) { vec4 wp = uInvVP * vec4(vUv*2.0 - 1.0, dz, 1.0); vec3 w3 = wp.xyz/wp.w; if (distance(w3, uObj.xyz) < uObj.w && w3.y > uObj.y - 0.75) { o = vec4(c, 1.0); return; } }   // the bike, not the ground under it
  vec2 vel = (vUv - (prev.xy/prev.w*0.5 + 0.5)) * uShutter;
  float sp = length(vel*uRes);
  if (sp < 0.7 || prev.w <= 0.0) { o = vec4(c, 1.0); return; }
  vel *= min(1.0, uMaxPx/sp);
  // v3.9: depth-aware gather - a sample nearer than this pixel is skipped, so the sky round the tower is smeared only
  // with sky. (It used to pick up the rocket along the sky's own velocity: a ghost copy of every edge, the red band
  // running out into the air, and a halo that crawled as the frame time wobbled.)
  float j = ign(gl_FragCoord.xy) - 0.5, zc = zc0; vec3 acc = vec3(0.0); float ws = 0.0;
  for (int i = 0; i < 16; i++) {
    vec2 uv2 = vUv + vel*((float(i) + 0.5 + j)/16.0 - 0.5);
    float z2 = LZ(uv2);
    float w = step(zc*0.93, z2);
    acc += texture(tColor, uv2).rgb*w; ws += w;
  }
  o = vec4(ws > 0.5 ? acc/ws : c, 1.0);
}`;

export const DOWN_FRAG = /* glsl */`
uniform sampler2D tSrc; uniform vec2 uTexel; uniform float uKaris;
vec3 S(vec2 d){ return texture(tSrc, vUv + d*uTexel).rgb; }
float kw(vec3 c){ return 1.0 / (1.0 + dot(c, vec3(0.2126, 0.7152, 0.0722))); }
void main(){
  vec3 a = S(vec2(-2,2)), b = S(vec2(0,2)), c = S(vec2(2,2)), d = S(vec2(-2,0)), e = S(vec2(0,0)), f = S(vec2(2,0));
  vec3 g = S(vec2(-2,-2)), h = S(vec2(0,-2)), i = S(vec2(2,-2)), j = S(vec2(-1,1)), k = S(vec2(1,1)), l = S(vec2(-1,-1)), m = S(vec2(1,-1));
  if (uKaris > 0.5) {
    vec3 g0 = (a+b+d+e)*0.25, g1 = (b+c+e+f)*0.25, g2 = (d+e+g+h)*0.25, g3 = (e+f+h+i)*0.25, g4 = (j+k+l+m)*0.25;
    float w0 = kw(g0), w1 = kw(g1), w2 = kw(g2), w3 = kw(g3), w4 = kw(g4);
    float ws = 0.125*(w0+w1+w2+w3) + 0.5*w4;
    o = vec4(((g0*w0 + g1*w1 + g2*w2 + g3*w3)*0.125 + g4*w4*0.5) / ws, 1.0);
  } else {
    o = vec4(e*0.125 + (a+c+g+i)*0.03125 + (b+d+f+h)*0.0625 + (j+k+l+m)*0.125, 1.0);
  }
}`;

export const UP_FRAG = /* glsl */`
uniform sampler2D tSrc, tAdd; uniform vec2 uTexel; uniform float uW;
void main(){
  vec2 t = uTexel;
  vec3 s = texture(tSrc, vUv).rgb*4.0;
  s += (texture(tSrc, vUv + vec2(t.x,0)).rgb + texture(tSrc, vUv - vec2(t.x,0)).rgb + texture(tSrc, vUv + vec2(0,t.y)).rgb + texture(tSrc, vUv - vec2(0,t.y)).rgb)*2.0;
  s += texture(tSrc, vUv + t).rgb + texture(tSrc, vUv - t).rgb + texture(tSrc, vUv + vec2(t.x,-t.y)).rgb + texture(tSrc, vUv + vec2(-t.x,t.y)).rgb;
  o = vec4(mix(texture(tAdd, vUv).rgb, s/16.0, uW), 1.0);
}`;

export const BRIGHT_FRAG = /* glsl */`
uniform sampler2D tSrc; uniform vec2 uTexel; uniform vec2 uTh;   // threshold, clamp
vec3 pick(vec2 uv){ vec3 c = min(texture(tSrc, uv).rgb, vec3(uTh.y)); float l = max(c.r, max(c.g, c.b)); return c * max(l - uTh.x, 0.0) / max(l, 1e-4); }
void main(){
  o = vec4((pick(vUv + uTexel*vec2(0.5, 0.5)) + pick(vUv + uTexel*vec2(-0.5, 0.5)) + pick(vUv + uTexel*vec2(0.5, -0.5)) + pick(vUv + uTexel*vec2(-0.5, -0.5)))*0.25, 1.0);
}`;

export const HBLUR_FRAG = /* glsl */`
uniform sampler2D tSrc, tAdd; uniform float uTx; uniform float uUp;   // source texel width; upsample blend
void main(){
  vec3 s = texture(tSrc, vUv).rgb*0.34;
  s += (texture(tSrc, vUv + vec2(uTx*1.4, 0)).rgb + texture(tSrc, vUv - vec2(uTx*1.4, 0)).rgb)*0.24;
  s += (texture(tSrc, vUv + vec2(uTx*3.3, 0)).rgb + texture(tSrc, vUv - vec2(uTx*3.3, 0)).rgb)*0.09;
  o = vec4(uUp > 0.0 ? texture(tAdd, vUv).rgb + s*uUp : s, 1.0);
}`;

export const SHAFT_FRAG = /* glsl */`
uniform sampler2D tSrc, tDepth; uniform vec4 uSun;   // sun uv, strength, threshold
void main(){
  vec2 uv = vUv, dl = (uSun.xy - uv) * (0.92/40.0);
  uv += dl * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  vec3 acc = vec3(0.0); float dec = 1.0;
  for (int i = 0; i < 40; i++) {
    uv += dl;
    vec2 cu = clamp(uv, 0.001, 0.999);
    float sky = step(9e6, texture(tDepth, cu).r);
    vec3 c = texture(tSrc, cu).rgb; float l = max(c.r, max(c.g, c.b));
    acc += c * (max(l - uSun.w, 0.0) / max(l, 1e-3)) * sky * dec;
    dec *= 0.955;
  }
  o = vec4(acc * (uSun.z / 40.0), 1.0);
}`;
