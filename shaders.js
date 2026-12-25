// All GLSL of the viewer. Lengths are metres; +x is the east front, +z the south side, y is up.

// ---- shared: tone curve, sky, sun shadows, stored light -------------------------------------
export const COMMON = /* glsl */`
precision highp sampler3D; precision highp sampler2DShadow;
uniform vec3 uSun, uSunL, uSkyL, uEye, uZen, uHor, uGlow;
uniform float uExp, uFrame, uOpen, uPoly, uLamp;
uniform mat4 uM0, uM1; uniform sampler2DShadow uS0, uS1; uniform vec4 uSh, uBias;
uniform sampler3D uV0, uV1; uniform vec3 uLo, uHi; uniform sampler2D uTex;

vec3 show(vec3 x) { // exposure, filmic curve, sRGB, a little noise against banding
  x *= uExp; float l = dot(x, vec3(.2126, .7152, .0722)); x = max(mix(vec3(l), x, 1.22), 0.);
  x = mat3(.59719,.07600,.02840, .35458,.90834,.13383, .04823,.01566,.83777) * x;
  x = (x * (x + .0245786) - .000090537) / (x * (.983729 * x + .4329510) + .238081);
  x = clamp(mat3(1.60475,-.10208,-.00327, -.53108,1.10813,-.07276, -.07367,-.00605,1.07602) * x, 0., 1.);
  x = mix(12.92 * x, 1.055 * pow(x, vec3(1. / 2.4)) - .055, step(.0031308, x));
  return x + (fract(sin(dot(gl_FragCoord.xy + uFrame * 7.13, vec2(12.9898, 78.233))) * 43758.5453) - .5) / 255.;
}
vec3 air(vec3 d) { // clear sky, no sun disc
  float y = clamp(d.y, 0., 1.), s = max(dot(d, uSun), 0.);
  vec3 c = mix(uHor, uZen, 1. - pow(1. - y, 3.4));
  return c + uGlow * (.10 * pow(s, 5.) + .22 * pow(s, 40.)) * (1. - .6 * y);
}
float disc(sampler2DShadow s, vec3 c, float r, float a) {
  float t = 0.;
  for (int i = 0; i < TAPS; i++) { float k = sqrt((float(i) + .5) / float(TAPS)) * r, w = float(i) * 2.39996323 + a; t += texture(s, vec3(c.xy + vec2(cos(w), sin(w)) * k, c.z)); }
  return t / float(TAPS);
}
float sunlit(vec3 W, vec3 N) { // two shadow maps: the whole temple, and a sharp one around the point of interest
  float slope = 1. + 2.2 * (1. - clamp(dot(N, uSun), 0., 1.));
  float a = 6.2831853 * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))) + uFrame * .61803399);
  vec3 q = (uM1 * vec4(W + N * uBias.y * slope, 1.)).xyz; float near = uSh.z * smoothstep(1., .9, max(abs(q.x), abs(q.y))), s1 = 1., s0 = 1.;
  if (near > 0.) s1 = disc(uS1, vec3(q.xy, min(q.z, .9999)) * .5 + .5 - vec3(0., 0., uBias.w), uSh.y, a);
  if (near < 1.) { vec3 p = (uM0 * vec4(W + N * uBias.x * slope, 1.)).xyz; if (max(abs(p.x), abs(p.y)) < 1.) s0 = disc(uS0, vec3(p.xy, min(p.z, .9999)) * .5 + .5 - vec3(0., 0., uBias.z), uSh.x, a); }
  return mix(s0, s1, near);
}
vec4 stored(sampler3D v, vec3 q) { vec4 t = texture(v, q); return vec4(t.gba * 2. - 1., t.r * t.r); }
float flux(vec4 l, vec3 n) { return l.w * max(.06, 1. + 2.3 * dot(l.xyz, n)); }
float seen(vec4 l, vec3 r) { return l.w * max(.0, 1. + 2.6 * dot(l.xyz, r)); }
`;

// ---- the building ----------------------------------------------------------------------------
export const STONE_VS = /* glsl */`
attribute vec4 tint; uniform mat4 uMir;
varying vec3 vP, vW, vN; varying vec4 vC;
void main() {
  mat4 M = modelMatrix * instanceMatrix; mat3 m = mat3(M);
  vec4 w = M * vec4(position, 1.);
  vW = w.xyz; vP = w.xyz - modelMatrix[3].xyz; // vP: where the piece stands in the finished temple
  vN = m * (normal / vec3(dot(m[0], m[0]), dot(m[1], m[1]), dot(m[2], m[2])));
  vC = tint;
  gl_Position = projectionMatrix * viewMatrix * uMir * w;
}`;

export const STONE_FS = COMMON + /* glsl */`
varying vec3 vP, vW, vN; varying vec4 vC;
uniform vec3 uBase, uPaint; uniform vec4 uK, uCut; uniform float uFill, uWater, uFree;
#ifdef WATER
uniform sampler2D uRefl; uniform vec2 uRes;
#endif
vec3 hall(vec3 r, float lamp, float door) { // what the gold sees inside the cella
  float col = .10 + 1.05 * pow(.5 + .5 * cos(atan(r.z, r.x) * 13.), 3.), band = smoothstep(-.75, -.1, r.y) * smoothstep(.95, .35, r.y);
  vec3 c = vec3(1., .72, .45) * lamp * (.10 + col * band + .5 * smoothstep(-.2, -.9, r.y));
  return c + uSkyL * 6. * door * smoothstep(.90, .985, r.x) * smoothstep(-.2, .0, r.y);
}
void main() {
  if (uFree < .5 && dot(vW, uCut.xyz) > uCut.w) discard;
  if (uWater > -50. && vW.y < uWater) discard;
  vec3 Ng = normalize(vN), V = normalize(uEye - vW);
  if (!gl_FrontFacing) {
    if (uFill > .5 && uFree < .5) { gl_FragColor = vec4(.62, .185, .135, 1.); return; } // cut stone
    Ng = -Ng;
  }
  vec3 P = vP, w = pow(abs(Ng), vec3(4.)); w /= w.x + w.y + w.z;
  vec3 t = P * .333, a = texture(uTex, t.zy + .13).rgb, b = texture(uTex, t.xz).rgb, c = texture(uTex, t.xy + .37).rgb;
  float grain = (a.r * w.x + b.r * w.y + c.r * w.z) / .845, broad = texture(uTex, vec2(P.x + P.z * .7, P.y * 1.7 + P.z * .3) * .031, 1.).r / .845;
  vec3 dn = vec3(0., a.b - .5, a.g - .5) * w.x + vec3(b.g - .5, 0., b.b - .5) * w.y + vec3(c.g - .5, c.b - .5, 0.) * w.z;
  vec3 N = normalize(Ng + dn * uK.z * .38);
  float rough = uK.x, metal = uK.y, ao = .10 + .90 * vC.a;
  vec3 alb = uBase * vC.rgb * mix(1., grain, uK.z * .6) * mix(vec3(1.), mix(vec3(.95, .915, .86), vec3(1.02, 1.02, 1.03), clamp(broad * 1.3 - .75, 0., 1.)), uK.z * .28);
  #ifdef PAINT
  alb = mix(alb, uPaint * (.80 + .22 * grain), uPoly); metal = mix(metal, uK.w, uPoly); rough = mix(rough, .42, uPoly);
  #endif
  #ifdef WOOD
  { float g = texture(uTex, vec2(P.x * .08 + P.y, (P.z + P.y) * 1.7)).g, k = texture(uTex, vec2(P.x * .5, P.z * 2.3)).r; alb *= .55 + .9 * g * k; }
  #endif
  // stored light: sky and bounced sun reaching this place
  vec3 q = (P + Ng * .42 - uLo) / (uHi - uLo); vec4 S = stored(uV0, q), B = stored(uV1, q); B.w *= .25;
  S = mix(S, vec4(0., .5, 0., .5), uOpen); B = mix(B, vec4(0., -.35, 0., .085), uOpen * .8);
  float nl = max(dot(N, uSun), 0.), ng = dot(Ng, uSun), sun = nl > 0. ? sunlit(vW, Ng) * smoothstep(-.02, .09, ng) : 0.;
  vec3 sunC = uSunL * sun, amb = uSkyL * flux(S, N) + uSunL * 3.14159 * flux(B, N);
  // oil lamps in the cella, only seen from inside
  vec3 lampL = vec3(0.); float hallZ = step(abs(P.z), 9.9) * step(P.y, 13.62), in1 = step(-8.2, P.x) * step(P.x, 22.7) * hallZ, in2 = step(-22.7, P.x) * step(P.x, -8.3) * hallZ;
  vec3 spec = vec3(0.); float f0 = .045; vec3 F0 = mix(vec3(f0), alb, metal);
  if (uLamp > 0. && in1 + in2 > 0.) for (int i = 0; i < 5; i++) {
    float side = (i == 0 || i == 2) ? 1. : -1.; bool high = i == 4; if (high && in1 < .5) break; // the fifth one lights the face of the statue
    vec3 o = high ? vec3(9.2, 8.6, 1.6) : in1 > 0. ? vec3(i < 2 ? 7.2 : 15.6, i < 2 ? 3.4 : 2.9, side * 3.5) : vec3(i < 2 ? -12.2 : -18.8, 3.4, side * 5.6);
    vec3 l = o - P; float d2 = dot(l, l), at = uLamp * (high ? 11. : i < 2 ? 5.6 : 4.4) / (d2 + (high ? 14. : 5.)); l *= inversesqrt(d2);
    vec3 h = normalize(l + V); float nh = max(dot(N, h), 0.), g = rough * rough + .02, dg = nh * nh * (g * g - 1.) + 1., k = max(dot(N, l), 0.);
    lampL += vec3(1., .69, .42) * at * (k * .85 + .15 * (.5 + .5 * dot(N, l)));
    spec += vec3(1., .69, .42) * at * k * F0 * min(g * g / (dg * dg) * .25 / max(dot(l, h) * dot(l, h), .1), 6.);
  }
  vec3 aoc = max(vec3(ao), ((ao * (2.0404 * alb - .3324) + (-4.7951 * alb + .6417)) * ao + (2.7552 * alb + .6903)) * ao); // light bouncing inside white crevices
  vec3 col = alb * (1. - metal) * (sunC * nl + (amb + lampL) * aoc);
  // gloss: the sun, and the surroundings
  { vec3 h = normalize(uSun + V); float nh = max(dot(N, h), 0.), vh = max(dot(V, h), 0.), g = rough * rough, dg = nh * nh * (g * g - 1.) + 1.; vec3 F = F0 + (1. - F0) * pow(1. - vh, 5.); spec += sunC * nl * F * min(g * g / (dg * dg) * .25 / max(vh * vh * (rough + .5), .05), 12.); }
  vec3 R = reflect(-V, N); float nv = clamp(dot(N, V), 0., 1.), fr = pow(1. - nv, 5.) * (1. - rough) * (1. - rough);
  if (metal > .01) {
    float inside = max(in1, in2) * (1. - uOpen);
    vec3 env = mix(uSkyL * seen(S, R) * 1.4 + uSunL * 3.14159 * seen(B, R), hall(R, uLamp * .55, S.w * 60. * step(0., P.x)) + uSunL * 5. * seen(B, R), inside);
    env = mix(env, mix(vec3(.30, .26, .21) * dot(uSunL, vec3(.33)) * max(uSun.y, .2), air(vec3(R.x, abs(R.y), R.z)) * 1.6, smoothstep(-.15, .1, R.y)) * (.35 + .65 * ao), uOpen);
    spec += env * (F0 + (1. - F0) * fr) * mix(1., ao, .75);
  } else spec += (uSkyL * seen(S, R) + uSunL * 3.14159 * seen(B, R) + lampL * .3) * (f0 + fr) * ao;
  #ifdef WATER
  { float f = .03 + .97 * pow(1. - nv, 4.); vec2 r = texture(uTex, P.xz * .22).gb - .5; vec3 m = texture(uRefl, gl_FragCoord.xy / uRes + r * .010).rgb; m = m * m; // stored as a square root
    col = mix(col * .5 + vec3(.004, .008, .009), m / max(uExp, .001) * 4., clamp(f * 1.5 + .12, 0., 1.)); spec *= .4; }
  #endif
  col += spec;
  #ifdef REFLECT
  #endif
  gl_FragColor = vec4(uWater > -50. ? sqrt(clamp(col * uExp * .25, 0., 1.)) : show(col), 1.);
}`;

// ---- shadow maps -----------------------------------------------------------------------------
export const DEPTH_VS = /* glsl */`varying vec3 vW; void main() { vec4 w = modelMatrix * instanceMatrix * vec4(position, 1.); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;
export const DEPTH_FS = /* glsl */`varying vec3 vW; uniform vec4 uCut; void main() { if (dot(vW, uCut.xyz) > uCut.w) discard; gl_FragColor = vec4(1.); }`;

// ---- sky, hills and plain around the rock ------------------------------------------------------
export const PANORAMA = /* glsl */`
float h1(float n) { return fract(sin(n * 127.1) * 43758.5453); }
float h2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float n1(float x) { float i = floor(x), f = x - i; f *= f * (3. - 2. * f); return mix(h1(i), h1(i + 1.), f); }
float n2(vec2 p) { vec2 i = floor(p), f = p - i; f *= f * (3. - 2. * f); return mix(mix(h2(i), h2(i + vec2(1., 0.)), f.x), mix(h2(i + vec2(0., 1.)), h2(i + vec2(1., 1.)), f.x), f.y); }
float f1(float x) { return n1(x) * .5 + n1(x * 2.1 + 7.) * .27 + n1(x * 4.6 + 3.) * .15 + n1(x * 9.7) * .08; }
float f2(vec2 p) { float s = 0., a = .5; for (int i = 0; i < 5; i++) { s += a * n2(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 3.1; a *= .5; } return s; }
float hump(float az, float c, float w, float h, float k) { float x = abs(mod(az - c + 540., 360.) - 180.) / w; return h * exp(-pow(x, k)); }
vec3 plain(vec3 d, float az, vec3 haze) { // the Attic plain, and the Saronic gulf to the south
  float dist = 95. / max(-d.y, .0004); vec2 g = d.xz * dist;
  float f = f2(g * .0035), v = n2(g * .021), sea = smoothstep(3900., 4500., dist + 900. * (f1(az * .09) - .5)) * smoothstep(150., 172., az) * smoothstep(292., 262., az);
  vec3 land = mix(vec3(.24, .225, .14), vec3(.33, .285, .19), f) * (.80 + .32 * v); land = mix(land, vec3(.14, .16, .085), smoothstep(.40, .72, f2(g * vec2(.007, .011) + 9.)) * .55);
  land *= uSunL * max(uSun.y, .05) * 1.05 + uSkyL * 1.1;
  vec3 r = normalize(vec3(d.x, -d.y + .05, d.z)); vec3 water = air(r) * .55 + uGlow * .5 * pow(max(dot(r, uSun), 0.), 60.);
  return mix(mix(land, water, sea), haze, 1. - exp(-dist / 5200.));
}
vec3 world(vec3 d) {
  float az = mod(77. + degrees(atan(d.z, d.x)) + 360., 360.), el = degrees(asin(clamp(d.y, -1., 1.)));
  vec3 flat_ = normalize(vec3(d.x, .012, d.z)), haze = air(flat_), c = d.y > 0. ? air(d) : plain(d, az, haze);
  float far = hump(az, 358., 19., 3.2, 2.2) + hump(az, 51., 12., 2.7, 2.) + hump(az, 200., 5., .8, 2.) + hump(az, 264., 13., 1.2, 2.4) + hump(az, 283., 11., 1.4, 2.), r1 = far * (.72 + .5 * f1(az * .21)) ;
  float mid = hump(az, 113., 33., 5.6, 3.4) * (.80 + .32 * f1(az * .13 + 5.)) + hump(az, 303., 17., 2., 2.6) * (.7 + .5 * f1(az * .3)), low = hump(az, 52., 3.4, 3.5, 1.7) * (.9 + .2 * f1(az * .9)) + .35 * f1(az * .35) * smoothstep(300., 330., az + (az < 160. ? 360. : 0.));
  vec3 lit = uSunL * (.35 + .5 * uSun.y) + uSkyL * 1.4;
  float e = fwidth(el) + .004;
  c = mix(c, mix(vec3(.20, .21, .19) * lit, haze, .80), smoothstep(e, -e, el - r1) * smoothstep(-.35, -.05, el) * smoothstep(.0, .3, far));
  float shade = f2(vec2(az * .8 + el * .5, el * 1.7)) * .7 + f2(vec2(az * 3.1, el * 5.)) * .3; c = mix(c, mix(vec3(.24, .22, .18) * lit * (.55 + .8 * shade), haze, .60), smoothstep(e, -e, el - mid) * smoothstep(-.6, -.1, el) * smoothstep(.0, .3, mid));
  c = mix(c, mix(vec3(.18, .185, .12) * lit * (.55 + .5 * f2(vec2(az * 3.6 + el * 2., el * 4.)) + .4 * f2(vec2(az * 14., el * 17.))), haze, .46), smoothstep(e, -e, el - low) * smoothstep(-1.6, -.8, el) * smoothstep(.0, .5, low));
  return c;
}`;

export const SKY_VS = /* glsl */`varying vec2 vS; void main() { vS = position.xy; gl_Position = vec4(position.xy, 1., 1.); }`;
export const SKY_FS = COMMON + PANORAMA + /* glsl */`
varying vec2 vS; uniform mat4 uInv;
void main() {
  vec4 p = uInv * vec4(vS, 1., 1.); vec3 d = normalize(p.xyz / p.w - uEye), c = world(d);
  if (d.y > .02) { // thin high cloud, and the sun
    vec2 u = d.xz / (d.y + .16); float n = f2(u * vec2(.9, 2.1) + 4.) * .6 + f2(u * vec2(2.2, 5.) + 11.) * .4, k = smoothstep(.50, .86, n) * smoothstep(.02, .22, d.y);
    c = mix(c, uHor * 1.25 + uSunL * .20 + uGlow * .25 * pow(max(dot(d, uSun), 0.), 6.), k * .55);
    c += uSunL * 22. * smoothstep(.99994, .99998, dot(d, uSun));
  }
  gl_FragColor = vec4(show(c), 1.);
}`;

// ---- the rock ----------------------------------------------------------------------------------
export const ROCK_VS = /* glsl */`attribute float edge; varying vec3 vW, vN; varying float vE; void main() { vW = position; vN = normal; vE = edge; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.); }`;
export const ROCK_FS = COMMON + PANORAMA + /* glsl */`
varying vec3 vW, vN; varying float vE;
void main() {
  vec3 Ng = normalize(vN), P = vW, V = uEye - P; float dist = length(V); V /= dist;
  float steep = smoothstep(.80, .55, Ng.y); vec2 u = mix(P.xz, vec2(P.x + P.z, P.y * 1.6), steep);
  vec3 a = texture(uTex, u * .47).rgb, b = texture(uTex, u.yx * .131 + .3).rgb, c = texture(uTex, u * .037 + .6).rgb, g = texture(uTex, u * 1.9 + .1).rgb;
  float grit = n2(u * 5.) * .5 + n2(u * 11. + 3.) * .3 + n2(u * 23.) * .2, chip = smoothstep(.62, .70, n2(u * 3.1 + 21.) * .6 + n2(u * 8.3) * .4);
  float big = f2(P.xz * .055), mid = f2(P.xz * .33 + 5.), crack = 1. - smoothstep(.0, .055, abs(f2(P.xz * .16 + 40.) - .47)), soil = smoothstep(.50, .66, big + .20 * (mid - .5)) * (1. - steep);
  vec3 alb = mix(vec3(.50, .455, .39), vec3(.62, .58, .52), smoothstep(.25, .75, mid)) * (a.r * .5 + b.r * .7) * 1.02;
  alb = mix(alb, vec3(.37, .285, .19) * (.75 + .5 * a.r), soil * .75); float fine = 1. - smoothstep(.0, .05, abs(f2(P.xz * .62 + 11.) - .47)); alb *= (1. - .30 * crack * (1. - soil)) * (1. - .26 * fine * (1. - soil)) * mix(1., .74 + .52 * grit, 1. - smoothstep(25., 90., dist)); alb *= 1. - .16 * chip * (1. - smoothstep(20., 70., dist)); alb = mix(alb, vec3(.42, .37, .30) * (.6 + .8 * c.r), steep * .7);
  alb = mix(alb, vec3(.19, .20, .09), smoothstep(.60, .78, f2(P.xz * .21 + 17.)) * smoothstep(.45, .62, big) * .45);
  float k = 1. - smoothstep(60., 260., dist); vec3 N = normalize(Ng + k * (vec3(a.g - .5, 0., a.b - .5) * .75 + vec3(b.g - .5, 0., b.b - .5) * .9) + vec3(mid - .5, 0., n2(P.xz * .4 + 3.) - .5) * .55 * (1. - soil) + vec3(g.g - .5, 0., g.b - .5) * .9 * (1. - smoothstep(12., 45., dist)));
  vec3 q = (P + vec3(0., .55, 0.) - uLo) / (uHi - uLo); vec4 S = stored(uV0, q), B = stored(uV1, q); B.w *= .25;
  float m = smoothstep(.0, .05, min(min(q.x, 1. - q.x), min(q.z, 1. - q.z))) * (1. - uOpen);
  S = mix(vec4(0., .5, 0., .5), S, m); B = mix(vec4(0., .1, 0., .02), B, m);
  float nl = max(dot(N, uSun), 0.), sun = nl > 0. ? sunlit(P, Ng) : 0.;
  vec3 col = alb * (uSunL * nl * sun + uSkyL * flux(S, N) + uSunL * 3.14159 * flux(B, N));
  vec3 d = -V, haze = air(normalize(vec3(d.x, .012, d.z)));
  col = mix(col, haze, 1. - exp(-dist / 5200.));
  if (vE > 0.) { float az = mod(77. + degrees(atan(d.z, d.x)) + 360., 360.); col = mix(col, plain(vec3(d.x, min(d.y, -.004), d.z), az, haze), vE); }
  gl_FragColor = vec4(show(col), 1.);
}`;

// ---- marking a chosen piece, and putting frames on screen --------------------------------------
export const MARK_FS = /* glsl */`varying vec3 vP, vW, vN; varying vec4 vC; uniform vec3 uEye; uniform vec4 uCut; void main() { if (dot(vW, uCut.xyz) > uCut.w) discard; float f = 1. - abs(dot(normalize(vN), normalize(uEye - vW))); gl_FragColor = vec4(.10, .36, .95, .30 + .55 * f * f); }`;
export const QUAD_VS = /* glsl */`varying vec2 vS; uniform vec2 uPart; void main() { vS = (position.xy * .5 + .5) * uPart; gl_Position = vec4(position.xy, 0., 1.); }`;
export const QUAD_FS = /* glsl */`varying vec2 vS; uniform sampler2D uImg; uniform float uA; void main() { gl_FragColor = vec4(texture(uImg, vS).rgb, uA); }`;
