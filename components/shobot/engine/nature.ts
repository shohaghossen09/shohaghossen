/**
 * "Realistic" shading + nature for the About world (the mascot on the home page keeps its toy look).
 *
 *  - a physically-flavoured surface shader: linear-light sun + hemisphere sky, soft specular and sky reflection,
 *    world-space albedo variation, aerial fog and filmic (ACES) tone mapping
 *  - a GPU grass field: thousands of tufts wrapped around the player, each blade swaying in the wind (gusts travelling across
 *    the meadow), bending away from the buggy, lit with translucency and fading out with distance
 *  - water: animated wave normals, Fresnel sky reflection, sun glitter, depth tint, shore foam and ripples from the wheels
 *
 * No textures, no dependencies: everything is procedural.
 */
import { multiply, type Mat4, type Vec3 } from "./math";
import type { GpuMesh, Renderer } from "./renderer";
import { TrailMap } from "./trail";

// ----------------------------------------------------------------------------------------------------- atmosphere
export interface Atmosphere {
  /** world-space unit vector pointing at the sun */
  sun: Vec3;
  /** linear light colours */
  sunCol: Vec3;
  skyUp: Vec3;
  skyHor: Vec3;
  groundBounce: Vec3;
  fogCol: Vec3;
  fog: number;
  exposure: number;
  /** 0 = day, 1 = night: fades the stars / moon in and the clouds out */
  night: number;
  /** world-space unit vector pointing at the moon */
  moon: Vec3;
  /** headlamp positions, shared beam direction and strength (0 = off) */
  hlP0: Vec3;
  hlP1: Vec3;
  hlDir: Vec3;
  hlK: number;
}

export function defaultAtmosphere(): Atmosphere {
  const l = Math.hypot(0.5, 0.78, 0.55);
  return {
    sun: [0.5 / l, 0.78 / l, 0.55 / l],
    sunCol: [2.5, 2.15, 1.7],
    skyUp: [0.2, 0.42, 0.9],
    skyHor: [0.66, 0.78, 0.92],
    groundBounce: [0.2, 0.19, 0.12],
    fogCol: [0.6, 0.72, 0.84],
    fog: 0.0022,
    exposure: 0.72,
    night: 0,
    moon: [-0.4, 0.8, -0.45],
    hlP0: [0, 0, 0],
    hlP1: [0, 0, 0],
    hlDir: [0, 0, 1],
    hlK: 0,
  };
}

/** the fog colour as it ends up on screen (same tone curve as the shaders): used to clear the canvas */
export function fogDisplay(a: Atmosphere): Vec3 {
  const o: Vec3 = [0, 0, 0];
  for (let i = 0; i < 3; i++) {
    const c = a.fogCol[i] * a.exposure;
    const t = Math.min(1, Math.max(0, (c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14)));
    o[i] = Math.pow(t, 1 / 2.2);
  }
  return o;
}

const NOISE = `
float hash21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x), mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm(vec2 p) {
  float a = 0.5, s = 0.0;
  for (int i = 0; i < 4; i++) { s += a * vnoise(p); p = p * 2.03 + 17.1; a *= 0.5; }
  return s;
}
`;

/** two headlamps: soft cones with distance falloff, shared by the surface, grass and water shaders */
const HEAD_GLSL = `
uniform vec3 uHLP0;
uniform vec3 uHLP1;
uniform vec3 uHLD;
uniform float uHLK;
vec3 oneLamp(vec3 p, vec3 wp, vec3 N) {
  vec3 L = p - wp;
  float d = length(L);
  L /= max(d, 0.001);
  float cone = smoothstep(0.68, 0.95, dot(-L, uHLD));
  float att = 1.0 / (1.6 + 0.05 * d + 0.018 * d * d);
  float nd = clamp(dot(N, L) * 0.75 + 0.25, 0.0, 1.0);
  return vec3(cone * att * nd);
}
vec3 headlights(vec3 wp, vec3 N) {
  if (uHLK <= 0.001) return vec3(0.0);
  return (oneLamp(uHLP0, wp, N) + oneLamp(uHLP1, wp, N)) * uHLK * vec3(1.0, 0.9, 0.68) * 6.2;
}
`;

/** uniforms + helpers shared by the fragment shaders */
const ATMO_FS = `
uniform float uNight;
uniform vec3 uMoonW;
${HEAD_GLSL}
uniform vec3 uSunW;
uniform vec3 uSunCol;
uniform vec3 uSkyUp;
uniform vec3 uSkyHor;
uniform vec3 uGroundB;
uniform vec3 uFogCol;
uniform float uFog;
uniform float uExp;
uniform float uTime;
${NOISE}
/** the sky without clouds, stars or moon disc: used for the faint reflections on matte surfaces, where nobody can tell the difference */
vec3 skyCheap(vec3 d) {
  float h = clamp(d.y, 0.0, 1.0);
  vec3 c = mix(uSkyHor, uSkyUp, sqrt(h));
  float s = max(dot(d, uSunW), 0.0);
  c += uSunCol * (0.16 * pow(s, 6.0) + 0.22 * pow(s, 36.0)) * (1.0 - uNight);
  float mm = max(dot(d, uMoonW), 0.0);
  c += vec3(0.5, 0.62, 0.95) * pow(mm, 14.0) * 0.1 * uNight;
  return c;
}
vec3 skyCol(vec3 d) {
  float h = clamp(d.y, 0.0, 1.0);
  vec3 c = mix(uSkyHor, uSkyUp, pow(h, 0.5));
  float s = max(dot(d, uSunW), 0.0);
  // a soft glow around the sun, a wide warm band hugging the horizon on the sun's side, and a clear disc
  float lowSun = 1.0 - smoothstep(0.1, 0.55, uSunW.y);
  c += uSunCol * (0.16 * pow(s, 6.0) + 0.22 * pow(s, 36.0) + 1.5 * pow(s, 500.0) + 2.6 * smoothstep(0.99935, 0.9997, s)) * (1.0 - uNight);
  c += uSunCol * 0.2 * lowSun * pow(s, 2.5) * (1.0 - smoothstep(0.0, 0.55, d.y)) * (1.0 - uNight);
  if (uNight > 0.01) {
    // night sky: a field of twinkling stars, a faint band of haze, and the moon
    vec3 g = floor(d * 110.0);
    vec3 f = fract(d * 110.0) - 0.5;
    float hs = hash21(g.xy + g.z * 17.3);
    float star = step(0.986, hs) * smoothstep(0.34, 0.02, length(f));
    star *= 0.55 + 0.45 * sin(uTime * (1.5 + hs * 9.0) + hs * 80.0);
    vec3 g2 = floor(d * 46.0);
    vec3 f2 = fract(d * 46.0) - 0.5;
    float hb = hash21(g2.xy * 1.7 + g2.z * 9.1);
    float big = step(0.985, hb) * smoothstep(0.3, 0.0, length(f2));
    vec3 starC = mix(vec3(0.75, 0.85, 1.0), vec3(1.0, 0.9, 0.75), fract(hs * 57.0));
    c += starC * (star * 1.4 + big * 2.2) * smoothstep(0.02, 0.3, d.y) * uNight;
    float mm = dot(d, uMoonW);
    // a big full moon: pale disc with darker seas, limb darkening, a bright corona and a wide silver-blue glow
    float disc = smoothstep(0.99895, 0.99915, mm);
    vec3 mt = normalize(cross(uMoonW, vec3(0.0, 1.0, 0.0)));
    vec3 mb = cross(uMoonW, mt);
    vec2 muv = vec2(dot(d, mt), dot(d, mb)) / 0.045;
    float sea = smoothstep(0.42, 0.72, fbm(muv * 1.7 + 5.0));
    float crater = smoothstep(0.62, 0.9, fbm(muv * 6.0 + 11.0));
    vec3 mcol = mix(vec3(1.0, 0.96, 0.86), vec3(0.6, 0.6, 0.62), sea * 0.6 + crater * 0.15) * (1.0 - 0.28 * dot(muv, muv));
    c += mcol * disc * 3.6 * uNight;
    c += vec3(0.5, 0.62, 0.95) * (pow(max(mm, 0.0), 14.0) * 0.1 + pow(max(mm, 0.0), 120.0) * 0.28 + pow(max(mm, 0.0), 1400.0) * 0.9) * uNight;
  }
  if (d.y > 0.02) {
    vec2 q = d.xz / (d.y + 0.25) * 1.6 + uTime * 0.012;
    float cl = smoothstep(0.5, 0.85, fbm(q));
    // clouds pick up the colour of the sun: white at noon, gold in the afternoon, pink and orange at sunrise and sunset
    vec3 warm = uSunCol / max(max(uSunCol.r, uSunCol.g), max(uSunCol.b, 0.001));
    vec3 cc = mix(vec3(0.94), warm * 1.05, 0.7 * lowSun) * (1.0 - 0.96 * uNight) + vec3(0.02, 0.03, 0.06) * uNight;
    cc *= 1.0 + 0.5 * pow(s, 8.0) * lowSun;
    c = mix(c, cc, cl * (0.6 - 0.25 * uNight) * smoothstep(0.02, 0.25, d.y));
  }
  return c;
}
vec3 finish(vec3 c, float dist) {
  float f = 1.0 - exp(-dist * uFog);
  c = mix(c, uFogCol, f);
  c *= uExp;
  c = clamp((c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14), 0.0, 1.0);
  return pow(c, vec3(1.0 / 2.2));
}
`;

// ----------------------------------------------------------------------------------------------------- surfaces
export const REAL_VS = `
attribute vec3 aPos;
attribute vec3 aNor;
uniform mat4 uMV;
uniform mat4 uP;
uniform mat3 uNM;
uniform vec3 uSwayP;
uniform vec2 uWindV;
uniform float uTimeV;
uniform mat3 uIVv;
uniform vec3 uEyeV;
varying vec3 vN;
varying vec3 vV;
varying float vLeaf;
varying vec3 vWP;
void main() {
  vec4 mv = uMV * vec4(aPos, 1.0);
  vLeaf = 0.0;
  vWP = vec3(0.0);
  if (uSwayP.x > 0.0) {
    vLeaf = uSwayP.z > 0.0 ? 1.0 : 0.0;
    vWP = uIVv * mv.xyz + uEyeV;
    // wind: a gust front rolls across the land, everything leans with it (more the higher it is) and leaves flutter
    vec3 wp = uIVv * mv.xyz + uEyeV;
    float hh = max(wp.y, 0.0) / uSwayP.y;
    float w = min(hh * hh, 2.2);
    float ws = length(uWindV) + 0.001;
    vec2 wd = uWindV / ws;
    float ph = dot(wp.xz, wd) * 0.11 - uTimeV * 1.05;
    float gust = max(0.5 + 0.5 * sin(ph) + 0.25 * sin(ph * 2.7 + 1.3), 0.0);
    float sw = uSwayP.x * w * (0.35 + 0.65 * ws) * gust;
    vec3 d = vec3(wd.x, -0.1, wd.y) * sw;
    d += vec3(-wd.y, 0.0, wd.x) * sin(uTimeV * 1.3 + wp.x * 0.3 + wp.z * 0.2) * uSwayP.x * w * 0.25;
    float fl = uSwayP.z * min(hh, 1.5);
    d += vec3(sin(uTimeV * 3.1 + wp.x * 1.7 + wp.y * 2.1), sin(uTimeV * 2.3 + wp.z * 1.9 + wp.y * 1.3) * 0.6, cos(uTimeV * 2.7 + wp.z * 1.5 + wp.x * 0.9)) * fl * 0.5;
    mv.xyz += d * uIVv;
  }
  vN = uNM * aNor;
  vV = mv.xyz;
  gl_Position = uP * mv;
}`;

export const REAL_FS = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec3 vN;
varying vec3 vV;
varying float vLeaf;
varying vec3 vWP;
uniform vec3 uBase;
uniform vec3 uShade;
uniform vec3 uEmit;
uniform float uSpec;
uniform float uShine;
uniform float uFol;
uniform float uTurf;
uniform float uSurf;
uniform float uTrail;
uniform sampler2D uTrk;
uniform vec4 uTrkP;
uniform vec4 uHoleA[6];
uniform float uHoleB[6];
uniform sampler2D uMask;
uniform float uMaskHalf;
uniform float uHoleN;
uniform mat3 uInvV;
uniform vec3 uEye;
${ATMO_FS}
void main() {
  vec3 Nv = normalize(vN);
  if (!gl_FrontFacing) Nv = -Nv;
  vec3 N = normalize(uInvV * Nv);
  vec3 wp = uInvV * vV + uEye;
  vec3 V = normalize(uEye - wp);
  // the river channel is dug into the meadow: the painted map's blue channel marks where the ground is cut away
  if (uTurf > 0.0 && uMaskHalf > 0.0) {
    if (texture2D(uMask, wp.xz / (2.0 * uMaskHalf) + 0.5).b > 0.5) discard;
  }
  // the meadow has real basins dug out for the ponds: leave a hole in the turf where the ground drops away
  if (uTurf > 0.0 && uHoleN > 0.5) {
    for (int i = 0; i < 6; i++) {
      if (float(i) >= uHoleN) break;
      vec4 h = uHoleA[i];
      vec2 hd = wp.xz - h.xy;
      float h2 = dot(hd, hd);
      if (h2 > h.z * h.z * 1.7) continue;
      float th = atan(hd.y, hd.x);
      float HR = h.z * (1.0 + 0.07 * sin(3.0 * th + h.w) + 0.05 * sin(5.0 * th + uHoleB[i])) * 1.12;
      if (h2 < HR * HR) discard;
    }
  }
  vec3 Ng = N;
  float leafT = 1.0;
  float leafHv = 0.5;
  if (vLeaf > 0.5) {
    // ragged outline: leaf-sized gaps that grow towards the silhouette, so the canopy is lace, not a smooth balloon
    vec3 cell = floor(vWP * 11.0);
    float hc = vnoise(vWP.xz * 15.0 + vWP.y * 9.0) * 0.6 + vnoise(vWP.zx * 31.0 + vWP.y * 23.0) * 0.4;
    leafHv = hash21(cell.zx * 1.7 + cell.y * 5.1);
    float fr = 1.0 - abs(dot(normalize(vN), normalize(-vV)));
    if (hc < 0.27 + 0.3 * fr * fr * fr) discard;
    // foliage: break the smooth canopy surface into leaf clusters (noise stuck to the tree, so it does not swim while it sways)
    vec3 q = vWP * 2.6;
    vec3 q2 = vWP * 7.5;
#ifdef LITE
    vec3 g = vec3(vnoise(q.xz + q.y * 1.7), vnoise(q.zy * 1.3 + q.x), 0.5) - 0.5;
    N = normalize(N + g * 0.9);
#else
    vec3 g = vec3(vnoise(q.xz + q.y * 1.7), vnoise(q.zy * 1.3 + q.x), vnoise(q.yx * 1.9 + q.z)) - 0.5;
    g += (vec3(vnoise(q2.xz + q2.y * 1.3), vnoise(q2.zy + q2.x * 1.1), vnoise(q2.yx + q2.z * 0.9)) - 0.5) * 0.7;
    N = normalize(N + g * 0.9);
#endif
    leafT = 0.5 + 0.9 * vnoise(q2.xz * 1.7 + q2.y * 2.3);
  }
  // surface variation in world space: big soft patches and fine grain, so flat colours do not look like plastic
  float n1 = vnoise(wp.xz * 0.27 + wp.y * 0.2);
#ifdef LITE
  float n2 = 0.5;
#else
  float n2 = vnoise(wp.xz * 2.6 + wp.y * 1.9);
#endif
  vec3 alb = pow(uBase, vec3(2.2)) * (0.84 + 0.30 * (n1 * 0.6 + n2 * 0.4));
  if (vLeaf > 0.5) {
    alb = mix(alb * vec3(0.8, 0.85, 0.7) * leafT, alb * vec3(1.25, 1.2, 0.75), smoothstep(0.75, 1.15, leafT) * 0.5);
    // every leaf cluster is its own shade; undersides sit in shadow, the top of the canopy catches the sky
    alb *= mix(vec3(0.8, 0.88, 0.7), vec3(1.22, 1.14, 0.85), leafHv);
    alb *= mix(0.55, 1.05, smoothstep(-0.5, 0.8, Ng.y));
  }
  if (uSurf > 0.5 && uSurf < 1.5) {
#ifdef LITE
    float strata = vnoise(vec2(wp.y * 8.0 + wp.x * 0.9, 0.5));
    float mossN = vnoise(wp.xz * 4.6 + wp.y * 3.2);
    float moss = smoothstep(0.5, 0.88, Ng.y) * smoothstep(0.3, 0.68, mossN);
    alb *= (0.68 + 0.55 * strata);
    alb = mix(alb, vec3(0.07, 0.16, 0.035) * (0.55 + mossN), moss * 0.8);
    alb *= mix(0.55, 1.0, smoothstep(0.0, 0.5, wp.y));
#else
    // rock: bedding planes, mineral grain and flecks, cracks, moss on the sky-facing faces and damp, dark feet
    float strata = vnoise(vec2(wp.y * 8.0 + vnoise(wp.xz * 1.6) * 2.4, 0.5));
    float grain = vnoise(wp.xz * 17.0 + wp.y * 15.0);
    float fleck = step(0.8, hash21(floor(wp.xz * 41.0 + wp.y * 33.0)));
    float crack = smoothstep(0.035, 0.0, abs(vnoise(wp.xz * 2.7 + wp.y * 2.1) - 0.5));
    alb *= (0.68 + 0.55 * strata) * (0.78 + 0.4 * grain);
    alb = mix(alb, alb * 1.7, fleck * 0.35);
    alb *= 1.0 - 0.6 * crack;
    float mossN = vnoise(wp.xz * 4.6 + wp.y * 3.2);
    float moss = smoothstep(0.5, 0.88, Ng.y) * smoothstep(0.3, 0.68, mossN);
    alb = mix(alb, vec3(0.07, 0.16, 0.035) * (0.55 + mossN), moss * 0.8);
    alb *= mix(0.55, 1.0, smoothstep(0.0, 0.5, wp.y));
    N = normalize(N + (vec3(vnoise(wp.yz * 12.0), vnoise(wp.zx * 12.0), vnoise(wp.xy * 12.0)) - 0.5) * 1.1);
#endif
  }
  if (uSurf > 1.5) {
    // bark: long vertical ridges and fissures, darker in the grooves, lighter on the ridge tops
    vec3 bp = length(vWP) > 0.0 ? vWP : wp;
    float rid = vnoise(vec2((bp.x + bp.z * 0.7) * 7.5, bp.y * 0.8));
#ifdef LITE
    float rid2 = 0.6;
#else
    float rid2 = vnoise(vec2((bp.x * 0.8 - bp.z) * 17.0, bp.y * 1.5 + 3.0));
#endif
    alb *= (0.42 + 1.0 * rid) * (0.7 + 0.55 * rid2);
    alb = mix(alb, vec3(0.1, 0.17, 0.05) * (0.6 + rid2), smoothstep(0.7, 0.2, bp.y) * smoothstep(0.55, 0.8, rid) * 0.55);
    N = normalize(N + vec3(rid - 0.5, 0.0, rid2 - 0.5) * 1.3);
  }
  if (uTurf > 0.0) {
    // meadow floor: blade-like streaks, mown patches and a little sun-dried colour so the lawn never reads as flat paint
#ifdef LITE
    float st = vnoise(wp.xz * vec2(21.0, 17.0));
    float big = vnoise(wp.xz * 0.09);
    alb *= 0.55 + 0.9 * st;
    alb = mix(alb, vec3(0.2, 0.19, 0.04) * (0.5 + st), smoothstep(0.55, 0.8, big) * 0.5);
#else
    float st = vnoise(wp.xz * vec2(21.0, 17.0)) * 0.5 + vnoise(wp.xz * vec2(57.0, 49.0)) * 0.5;
    float big = fbm(wp.xz * 0.045);
    alb *= 0.55 + 0.9 * st;
    alb = mix(alb, vec3(0.2, 0.19, 0.04) * (0.5 + st), smoothstep(0.55, 0.8, big) * 0.5);
    alb *= 0.85 + 0.3 * vnoise(wp.xz * 0.6);
#endif
  }
  // tyre prints: pressed grass, worn soil, grooves in the sand, rubber on the road, wet marks where the tyres came out of a pond
  float wetT = 0.0;
  if (uTrail > 0.0) {
    float fd = 1.0 - smoothstep(uTrkP.w * 0.78, uTrkP.w, length(wp.xz - uTrkP.yz));
    vec2 uvt = wp.xz * uTrkP.x;
    vec2 t0 = texture2D(uTrk, uvt).ra;
    float te = 0.0009765625;
#ifdef LITE
    float pl = t0.x, pr = t0.x, pu = t0.x, pd = t0.x;
#else
    float pl = texture2D(uTrk, uvt + vec2(-te, 0.0)).r;
    float pr = texture2D(uTrk, uvt + vec2(te, 0.0)).r;
    float pu = texture2D(uTrk, uvt + vec2(0.0, -te)).r;
    float pd = texture2D(uTrk, uvt + vec2(0.0, te)).r;
#endif
    float press = t0.x * fd;
    wetT = t0.y * fd;
    vec2 tg = vec2(pl - pr, pu - pd) * fd;
    if (uTrail > 1.5) {
      press = smoothstep(0.86, 0.98, press) * 0.9;
      tg *= 0.0;
    }
    float worn = smoothstep(0.5, 0.95, press);
    if (uTurf > 0.0) {
      alb *= 1.0 - 0.45 * press;
      alb = mix(alb, vec3(0.15, 0.1, 0.055) * (0.7 + 0.6 * vnoise(wp.xz * 9.0)), worn * 0.7);
    } else if (uTrail < 1.5) {
      alb *= 1.0 - 0.24 * press;
    } else {
      alb = mix(alb, vec3(0.012, 0.012, 0.014), press);
    }
    alb *= 1.0 - 0.52 * wetT;
    N = normalize(N + vec3(tg.x, 0.0, tg.y) * 2.2);
  }
  float ndl = dot(N, uSunW);
  float wrap = 0.55 * uFol;
  float diff = clamp((ndl + wrap) / (1.0 + wrap), 0.0, 1.0);
  float sky = N.y * 0.5 + 0.5;
  vec3 hemi = mix(uGroundB, uSkyUp * 0.85 + uSkyHor * 0.45, sky);
  // the unlit side keeps a hint of the material's shade colour (cooler, slightly darker)
  vec3 shadeTint = mix(vec3(1.0), pow(uShade, vec3(2.2)) / max(pow(uBase, vec3(2.2)), vec3(0.02)), 0.35);
  vec3 col = alb * (uSunCol * diff + hemi * shadeTint + headlights(wp, N));
  if (vLeaf > 0.5) col += alb * uSunCol * pow(max(dot(-V, uSunW), 0.0), 3.0) * 0.55 * uFol * (1.0 - diff);
  // glossy highlight + sky reflection (car paint, windows, wet leaves, wet tyre prints)
  float uSpecW = uSpec + wetT * 0.5;
  vec3 H = normalize(uSunW + V);
  float nh = max(dot(N, H), 0.0);
  float vh = max(dot(V, H), 0.0);
  float fres = 0.04 + 0.96 * pow(1.0 - vh, 5.0);
  float hi = pow(nh, uShine) * (uShine * 0.045 + 0.4) * step(0.0, ndl);
  col += uSunCol * hi * uSpecW * (0.25 + 0.75 * fres);
  float nv = max(dot(N, V), 0.0);
  float rf = (0.03 + 0.97 * pow(1.0 - nv, 4.0)) * uSpecW * 0.55;
  vec3 rd = reflect(-V, N);
  if (uSpecW > 0.45) col += skyCol(rd) * rf;
  else col += skyCheap(rd) * rf;
  col += pow(uEmit, vec3(2.2)) * 2.0;
  gl_FragColor = vec4(finish(col, length(vV)), 1.0);
}`;

// ----------------------------------------------------------------------------------------------------- grass
const GRASS_VS = `
attribute vec3 aPos;
attribute vec3 aNor;
uniform mat4 uVP;
uniform vec2 uC;
uniform float uWin;
uniform float uScale;
uniform float uFar;
uniform float uTime;
uniform vec2 uWind;
uniform vec4 uCar;
uniform vec3 uEye;
uniform sampler2D uMask;
uniform float uMaskHalf;
uniform sampler2D uTrk;
uniform vec4 uTrkP;
uniform vec3 uSunW;
uniform vec3 uSunCol;
uniform vec3 uSkyUp;
uniform vec3 uSkyHor;
uniform vec3 uGroundB;
${HEAD_GLSL}
varying vec3 vCol;
varying vec2 vBase;
varying float vDist;
${NOISE}
float h11(float n) { return fract(sin(n * 91.345 + 17.23) * 43758.5453); }
void main() {
  float seed = aPos.z;
  float t = aNor.x;
  float side = aNor.y;
  float bi = aNor.z;
  vec2 base = aPos.xy * uWin;
  vec2 lo = uC - 0.5 * uWin;
  vec2 p = lo + mod(base - lo, uWin);
  float edge = max(abs(p.x - uC.x), abs(p.y - uC.y)) / (0.5 * uWin);
  float fade = 1.0 - smoothstep(0.8, 1.0, edge);
  if (uFar > 0.5) fade *= smoothstep(0.22, 0.34, edge);
  // painted map of the island: R = where grass may grow (roads, stations, ponds, beach are 0), G = wild-flower density
  vec4 mk = texture2D(uMask, p / (2.0 * uMaskHalf) + 0.5);
  float m = mk.r * fade;
  // no grass here (road, plaza, pond, window edge): drop the whole blade before doing any of the expensive work
  if (m < 0.02) {
    gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
    vCol = vec3(0.0);
    vBase = vec2(0.0);
    vDist = 0.0;
    return;
  }
  float n1 = vnoise(p * 0.09);
  float hb = h11(seed * 13.1 + bi * 5.7);
  float hc = h11(seed * 3.7 + bi * 9.1 + 2.0);
  float ang = h11(seed * 5.3 + bi * 1.9) * 6.2832;
  float spread = bi * 1.5708 + seed * 40.0;
  vec2 b = p + vec2(cos(spread), sin(spread)) * (0.02 + 0.16 * h11(seed * 2.9 + bi));
  // a few blades per tuft are wild flowers (more of them inside the painted flower meadows)
  float fr = h11(seed * 17.0 + bi * 0.37);
  float isFl = step(fr, 0.006 + mk.g * 0.2) * step(bi, 1.5);
  float H = (0.3 + 0.6 * hb) * (0.7 + 0.6 * n1) * m * uScale * (1.0 + 0.3 * isFl);
  float w = 0.088 * uScale * (1.0 - pow(t, 1.4)) * (1.0 + 1.2 * isFl * smoothstep(0.55, 0.9, t));
  vec2 face = vec2(-sin(ang), cos(ang));
  vec2 sd = vec2(cos(ang), sin(ang));
  float lean = 0.12 + 0.34 * hc;
  float tt = t * t;
  vec3 P = vec3(b.x, 0.0, b.y);
  P.xz += sd * side * w;
  P.xz += face * lean * tt * H;
  P.y = t * H * (1.0 - 0.22 * lean * t);
  // wind: a gust front travelling across the field + per-blade flutter
  float w0 = length(uWind) + 0.001;
  vec2 wd = uWind / w0;
#ifdef LITE
  float ph = dot(b, wd) * 0.16 - uTime * 1.15 + 1.1;
#else
  float ph = dot(b, wd) * 0.16 - uTime * 1.15 + 2.2 * vnoise(b * 0.12 + uTime * 0.07);
#endif
  float gust = 0.5 + 0.5 * sin(ph);
  float amp = (0.22 + 0.62 * gust) * (0.5 + 0.8 * w0);
  float fl = sin(uTime * 2.9 + hb * 25.0 + b.x * 0.8 + b.y * 0.6) * 0.05 + sin(uTime * 5.3 + hc * 30.0) * 0.02;
  P.xz += wd * amp * tt * H * 0.5 + vec2(-wd.y, wd.x) * fl * tt * H;
  P.y -= amp * tt * H * 0.1;
  // the buggy pushes the grass aside and flattens what is under it
  // tyre tracks: the blades under a print lie down
  float rk = 1.0 - smoothstep(uTrkP.w * 0.78, uTrkP.w, length(b - uTrkP.yz));
  vec2 tk = texture2D(uTrk, b * uTrkP.x).ra * rk;
  P.y *= 1.0 - 0.92 * smoothstep(0.0, 0.7, tk.x);
  vec2 dc = b - uCar.xy;
  float dist = length(dc) + 0.001;
  float inf = (1.0 - smoothstep(0.9, 3.4, dist)) * uCar.w;
  P.xz += dc / dist * inf * tt * H * 0.85;
  P.y *= 1.0 - 0.5 * inf * (1.0 - smoothstep(0.0, 1.8, dist));
  gl_Position = uVP * vec4(P, 1.0);
  vBase = p;
  vDist = length(uEye - P);
  // lighting per vertex (translucent blades, hemisphere ambient)
  vec3 toEye = normalize(uEye - P);
  vec3 nf = normalize(vec3(face.x, 0.55, face.y));
  if (dot(nf, toEye) < 0.0) nf = vec3(-nf.x, nf.y, -nf.z);
  vec3 N = normalize(mix(vec3(0.0, 1.0, 0.0), nf, 0.5));
  float diff = clamp((dot(N, uSunW) + 0.45) / 1.45, 0.0, 1.0);
  float trans = pow(max(dot(-toEye, uSunW), 0.0), 3.0) * 0.55 * t;
  vec3 hemi = mix(uGroundB, uSkyUp * 0.85 + uSkyHor * 0.45, N.y * 0.5 + 0.5);
  float dry = smoothstep(0.55, 0.85, vnoise(p * 0.06 + 4.0));
  float lush = smoothstep(0.35, 0.7, vnoise(p * 0.035 + 11.0));
  vec3 body = mix(vec3(0.05, 0.16, 0.02), vec3(0.17, 0.21, 0.04), dry * 0.55);
  body = mix(body, vec3(0.035, 0.13, 0.03), lush * 0.5);
  body *= 0.72 + 0.5 * h11(seed * 8.1 + bi * 1.3);
  vec3 col = mix(body * 0.28, body, smoothstep(0.0, 0.5, t));
  col = mix(col, body * 1.45 + vec3(0.015, 0.02, 0.0), smoothstep(0.5, 1.0, t) * 0.55);
  // sun-bleached, straw-coloured tips on some blades
  col = mix(col, vec3(0.3, 0.27, 0.08) * (0.55 + 0.7 * hb), dry * smoothstep(0.62, 1.0, t) * (0.35 + 0.45 * hc));
  if (isFl > 0.5 && t > 0.5) {
    float pc = h11(floor(p.x / 11.0) * 7.0 + floor(p.y / 11.0) * 13.0);
    vec3 fc = pc < 0.2 ? vec3(0.9, 0.88, 0.8) : (pc < 0.45 ? vec3(0.95, 0.7, 0.08) : (pc < 0.7 ? vec3(0.5, 0.3, 0.78) : (pc < 0.88 ? vec3(0.9, 0.35, 0.5) : vec3(0.9, 0.22, 0.12))));
    col = mix(col, fc, smoothstep(0.5, 0.85, t));
  }
  vec3 lit = col * (uSunCol * diff + hemi + headlights(P, N) * 0.55) + body * uSunCol * trans * 1.3;
  lit *= 0.22 + 0.78 * smoothstep(0.0, 0.45, t);
  vCol = lit * (1.0 - 0.42 * tk.x) * (1.0 - 0.4 * tk.y);
}`;

const GRASS_FS = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec3 vCol;
varying vec2 vBase;
varying float vDist;
uniform vec3 uFogCol;
uniform float uFog;
uniform float uExp;
uniform sampler2D uTex;
uniform vec2 uShC;
uniform float uShHalf;
uniform float uShA;
uniform vec3 uShCol;
void main() {
  vec3 c = vCol;
  vec2 uv = (vBase - uShC) / uShHalf * 0.5 + 0.5;
  float inside = step(0.02, min(min(uv.x, uv.y), min(1.0 - uv.x, 1.0 - uv.y)));
  float s = texture2D(uTex, uv).r;
  s += texture2D(uTex, uv + vec2(0.006, 0.0)).r + texture2D(uTex, uv - vec2(0.006, 0.0)).r;
  s += texture2D(uTex, uv + vec2(0.0, 0.006)).r + texture2D(uTex, uv - vec2(0.0, 0.006)).r;
  float a = clamp(s * 0.2 * uShA * 1.5, 0.0, 0.7) * inside;
  c *= mix(vec3(1.0), uShCol, a * 1.2);
  float f = 1.0 - exp(-vDist * uFog);
  c = mix(c, uFogCol, f);
  c *= uExp;
  c = clamp((c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14), 0.0, 1.0);
  gl_FragColor = vec4(pow(c, vec3(1.0 / 2.2)), 1.0);
}`;

// ----------------------------------------------------------------------------------------------------- water
/**
 * the sea's wave train: five crossing swells around the wind direction. Each is an "exponential sine" (sharp crests, broad troughs, like a
 * trochoidal ocean wave) travelling at its deep-water speed, sqrt(g / k). r = (height, d/dx, d/dz); the wind's strength scales the whole thing.
 */
const SEA_GLSL = `
void wv(inout vec3 r, vec2 p, float t, vec2 wd, float k, float ang, float a, float ph) {
  float c = cos(ang), s = sin(ang);
  vec2 dr = vec2(wd.x * c - wd.y * s, wd.x * s + wd.y * c);
  float th = dot(dr, p) * k - sqrt(9.8 * k) * t * 0.62 + ph;
  float e = exp(sin(th));
  r.x += a * (e - 1.266) * 0.6;
  r.yz += dr * (a * 0.6 * e * cos(th) * k);
}
vec3 seaWaves(vec2 p, float t, vec2 wd, float amp, float fine) {
  vec3 r = vec3(0.0);
  wv(r, p, t, wd, 0.30, 0.0, 0.34 * amp, 0.0);
  wv(r, p, t, wd, 0.52, 0.45, 0.19 * amp, 1.7);
  wv(r, p, t, wd, 0.85, -0.62, 0.10 * amp, 3.1);
  if (fine > 0.5) {
    wv(r, p, t, wd, 1.4, 1.0, 0.05 * amp, 0.6);
    wv(r, p, t, wd, 2.3, -1.25, 0.025 * amp, 2.2);
  }
  return r;
}
`;

const WATER_VS = `
attribute vec3 aPos;
attribute vec3 aNor;
uniform mat4 uVP;
uniform float uWT;
uniform vec2 uWV;
varying vec3 vW;
varying float vDepth;
varying float vFoam;
varying float vSea;
${SEA_GLSL}
void main() {
  vec3 P = aPos;
  vDepth = aNor.x;
  vFoam = aNor.y;
  vSea = aNor.z;
  if (aNor.z > 0.5) {
    // real swell: the open sea heaves up and down (it dies away to nothing at the waterline so the beach never pokes through)
    float len = length(uWV);
    float amp = 0.45 + 0.75 * min(len, 1.6);
    vec3 w = seaWaves(aPos.xz, uWT, vec2(0.88, 0.48), amp, 0.0);
    P.y += w.x * smoothstep(0.1, 2.0, aNor.x);
  }
  vW = P;
  gl_Position = uVP * vec4(P, 1.0);
}`;

const WATER_FS = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec3 vW;
varying float vDepth;
varying float vFoam;
varying float vSea;
uniform vec3 uEye;
uniform vec4 uRip[16];
uniform vec2 uWindW;
${ATMO_FS}
${SEA_GLSL}
vec2 waveGrad(vec2 p) {
  vec2 g = vec2(0.0);
  vec2 d0 = vec2(0.8, 0.6);   g += d0 * cos(dot(d0, p) * 0.55 + uTime * 0.9) * 0.040 * 0.55;
  vec2 d1 = vec2(-0.5, 0.86); g += d1 * cos(dot(d1, p) * 0.93 + uTime * 1.3) * 0.030 * 0.93;
  vec2 d2 = vec2(0.96, -0.28); g += d2 * cos(dot(d2, p) * 1.7 + uTime * 1.9) * 0.018 * 1.7;
  vec2 d3 = vec2(-0.3, -0.95); g += d3 * cos(dot(d3, p) * 2.9 + uTime * 2.4) * 0.010 * 2.9;
  return g;
}
/** a ring that opens and fades inside every cell of a grid: raindrops / fish touching the surface of a calm pond */
vec2 drops(vec2 p, float cell, float spd) {
  vec2 cid = floor(p / cell);
  vec2 g = vec2(0.0);
  float h = hash21(cid);
  float ph = fract(uTime * spd + h);
  vec2 c = (cid + 0.25 + 0.5 * vec2(h, hash21(cid + 7.3))) * cell;
  vec2 dd = p - c;
  float d = length(dd) + 0.0001;
  float x = d - ph * cell * 0.4;
  g += (dd / d) * cos(x * 16.0) * exp(-x * x * 55.0) * (1.0 - ph) * (1.0 - ph) * 0.35;
  return g;
}
void main() {
  vec2 p = vW.xz;
  // one water for the whole island: the sea, the river and the ponds share the same colour model and the same waves
  float fam = vFoam;
  const float sea = 1.0;
  vec2 g = waveGrad(p) * 1.15;
  // a long swell rolling in, with a second one crossing it, so the surface never looks like a single sine
  vec2 sw = vec2(0.9, 0.44);
  g += sw * cos(dot(sw, p) * 0.21 + uTime * 0.7) * 0.036;
  vec2 sw2 = vec2(-0.42, 0.91);
  g += sw2 * cos(dot(sw2, p) * 0.33 + uTime * 0.85 + 1.7) * 0.026;
  // the sea proper: the same swells the vertices ride on (plus two finer ones), turning the normals so the crests catch the light
  float wlen = length(uWindW);
  float wamp = 0.45 + 0.75 * min(wlen, 1.6);
  vec3 sw3 = vec3(0.0);
  if (vSea > 0.5) {
    sw3 = seaWaves(p, uTime, vec2(0.88, 0.48), wamp, 1.0);
    g += sw3.yz * 1.25 * smoothstep(0.05, 1.2, vDepth + 0.2);
  }
  float e = 0.3;
  vec2 q = p * 1.6 + vec2(uTime * 0.06, -uTime * 0.05);
  g += vec2(vnoise(q + vec2(e, 0.0)) - vnoise(q - vec2(e, 0.0)), vnoise(q + vec2(0.0, e)) - vnoise(q - vec2(0.0, e))) * 0.22;
#ifndef LITE
  // fine wind ripples on top: they run downwind and get rougher in a gust (cat's-paws darken the water where the gust hits)
  vec2 wdn = vec2(0.88, 0.48); // fixed bearing: a wind that turned would swirl the pattern far out at sea
  vec2 q2 = p * 4.3 - wdn * uTime * (0.35 + 0.5 * wlen);
  g += vec2(vnoise(q2 + vec2(0.2, 0.0)) - vnoise(q2 - vec2(0.2, 0.0)), vnoise(q2 + vec2(0.0, 0.2)) - vnoise(q2 - vec2(0.0, 0.2))) * (0.05 + 0.07 * min(wlen, 1.5));
#endif
  float wakeFoam = 0.0;
  for (int i = 0; i < 16; i++) {
    vec4 r = uRip[i];
    if (r.w > 0.0 && uTime - r.z < 5.0) {
      vec2 dd = p - r.xy;
      float d = length(dd) + 0.0001;
      float age = uTime - r.z;
      float x = d - age * 3.0;
      float env = exp(-x * x * 4.5) * exp(-age * 0.8) * r.w;
      g += (dd / d) * cos(x * 10.0) * env * 1.0;
      // churned-up white water where a wheel passed, and a slowly spreading crest
      float xf = d - age * 1.1;
      wakeFoam += (exp(-d * d * 4.0) * 0.8 + exp(-xf * xf * 7.0) * 0.45) * exp(-age * 0.75) * r.w;
    }
  }
  vec3 N = normalize(vec3(-g.x, 1.0, -g.y));
  vec3 V = normalize(uEye - vW);
  float cosv = max(dot(N, V), 0.0);
  float F = 0.02 + 0.98 * pow(1.0 - cosv, 5.0);
  vec3 R = reflect(-V, N);
  R.y = abs(R.y);
#ifdef LITE
  vec3 refl = skyCheap(R);
#else
  vec3 refl = skyCol(R);
#endif
  vec3 H = normalize(uSunW + V);
  float nh = max(dot(N, H), 0.0);
  float d = vDepth;
  float sunL = (0.35 + 0.65 * max(uSunW.y, 0.0)) * (1.0 - 0.95 * uNight);
  // Beer-Lambert: red light is absorbed first, so shallows are warm and clear, deeper water turns green then deep blue
  vec3 absorb = mix(vec3(0.55, 0.16, 0.20), vec3(0.42, 0.11, 0.07), sea);
  vec3 scatterCol = mix(vec3(0.03, 0.16, 0.12), vec3(0.02, 0.17, 0.22), sea) * sunL * 1.6;
  // ponds are murkier than the sea: the same depth hides the bottom sooner
  float dd = max(d, 0.0) * mix(2.8, 1.0, sea);
  vec3 trans = exp(-absorb * dd * 1.7);
  vec3 bedCol = mix(vec3(0.34, 0.27, 0.16), vec3(0.50, 0.42, 0.27), sea) * sunL * 1.3;
  // sunlight pooling on the bottom: a moving net of caustics in shallow water
  vec2 cq = p * 1.15;
  float c1 = 1.0 - abs(vnoise(cq + vec2(uTime * 0.17, uTime * 0.11)) * 2.0 - 1.0);
#ifdef LITE
  float caus = c1 * c1 * c1 * 0.9 * exp(-dd * 1.3) * (0.4 + 0.6 * sunL);
#else
  float c2 = 1.0 - abs(vnoise(cq * 1.9 - vec2(uTime * 0.13, -uTime * 0.19)) * 2.0 - 1.0);
  float caus = pow(c1 * c2, 5.0) * 2.6 * exp(-dd * 1.3) * (0.4 + 0.6 * sunL);
#endif
  vec3 bed = bedCol * (1.0 + caus) * trans;
  vec3 body = bed * exp(-dd * 0.35) + scatterCol * (1.0 - exp(-dd * 0.9));
  vec3 col = mix(body, refl, F);
  // sun glitter: broad shimmer plus tiny sparkles that come and go
  float glint = pow(nh, 220.0) * 3.0;
#ifdef LITE
  float sparkle = pow(nh, 36.0) * 0.5;
#else
  float sparkle = smoothstep(0.62, 0.9, vnoise(p * 11.0 + vec2(uTime * 1.7, -uTime * 1.3))) * pow(nh, 36.0) * 2.4;
#endif
  col += uSunCol * (glint + sparkle) * (0.3 + F);
  col += headlights(vW, vec3(0.0, 1.0, 0.0)) * vec3(0.05, 0.07, 0.07);
  // shore foam: a lapping band plus fine bubbles
  float edgeD = d + 0.05 * sin(uTime * 0.8 + p.x * 0.3 + p.y * 0.23);
#ifdef LITE
  float fn = vnoise(p * 3.0 + vec2(uTime * 0.2, 0.0));
#else
  float fn = vnoise(p * 3.0 + vec2(uTime * 0.2, 0.0)) * 0.6 + vnoise(p * 9.0 - uTime * 0.1) * 0.4;
#endif
  float band = smoothstep(0.42, 0.0, edgeD);
  float foam = band * smoothstep(0.3, 0.72, fn + band * 0.55);
  float lap = smoothstep(0.82, 1.0, sin(edgeD * 13.0 - uTime * 1.5) * 0.5 + 0.5) * smoothstep(0.8, 0.15, d) * 0.55;
  foam = clamp(foam + lap * fn, 0.0, 1.0) * fam;
  // whitecaps on the open sea: foam streaks along the crests of the swell
#ifdef LITE
  float crest = vnoise(p * 0.55 + vec2(uTime * 0.35, uTime * 0.2));
#else
  float crest = vnoise(p * 0.55 + vec2(uTime * 0.35, uTime * 0.2)) * 0.55 + vnoise(p * 1.9 - vec2(uTime * 0.6, 0.0)) * 0.45;
#endif
  float cap = smoothstep(0.76, 0.93, crest + 0.5 * g.x + 0.3 * g.y) * sea * smoothstep(1.6, 3.2, d);
  foam = clamp(foam + cap * 0.5, 0.0, 1.0);
  // breaking crests: where a swell peaks the water tips over into white, streaky foam that trails behind the crest
  float crestK = smoothstep(0.17, 0.4, sw3.x + 0.1 * (fn - 0.5)) * vSea * smoothstep(1.2, 2.8, d);
  foam = clamp(foam + crestK * (0.35 + 0.5 * smoothstep(0.7, 1.4, wamp)), 0.0, 1.0);
  col += vec3(0.02, 0.1, 0.09) * smoothstep(0.08, 0.3, sw3.x) * vSea * sunL;
  foam = clamp(foam + smoothstep(0.3, 0.85, wakeFoam * (0.55 + 0.9 * fn)) * 0.85, 0.0, 1.0);
  col = mix(col, vec3(0.9, 0.93, 0.95) * (0.45 + 0.75 * sunL) * (1.0 - 0.9 * uNight), foam * 0.88);
  float alpha = smoothstep(0.0, 0.1, d) * mix(0.55, 1.0, 1.0 - exp(-d * 1.6));
  alpha = max(alpha, foam * 0.92);
  gl_FragColor = vec4(finish(col, length(uEye - vW)), alpha);
}`;

// ----------------------------------------------------------------------------------------------------- plumbing
type U = Record<string, WebGLUniformLocation | null>;

function compile(gl: WebGLRenderingContext, type: number, src: string) {
  const sh = gl.createShader(type);
  if (!sh) throw new Error("nature: cannot create shader");
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh);
    gl.deleteShader(sh);
    throw new Error("nature shader error: " + log);
  }
  return sh;
}

/** phones: the same look with far fewer noise lookups per pixel (see the LITE branches in the shaders) */
let LITE = false;
export const setLiteShaders = (on: boolean) => {
  LITE = on;
};
export const isLiteShaders = () => LITE;

function link(gl: WebGLRenderingContext, vsSrc: string, fsSrc: string, names: string[]) {
  const fs = LITE ? "#define LITE\n" + fsSrc : fsSrc;
  const vs = LITE ? "#define LITE\n" + vsSrc : vsSrc;
  const prog = gl.createProgram();
  if (!prog) throw new Error("nature: cannot create program");
  const v = compile(gl, gl.VERTEX_SHADER, vs);
  const f = compile(gl, gl.FRAGMENT_SHADER, fs);
  gl.attachShader(prog, v);
  gl.attachShader(prog, f);
  gl.bindAttribLocation(prog, 0, "aPos");
  gl.bindAttribLocation(prog, 1, "aNor");
  gl.linkProgram(prog);
  gl.deleteShader(v);
  gl.deleteShader(f);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error("nature link error: " + gl.getProgramInfoLog(prog));
  const u: U = {};
  for (const n of names) u[n.replace("[0]", "")] = gl.getUniformLocation(prog, n);
  return { prog, u };
}

export const REAL_UNIFORMS = [
  "uMV", "uP", "uNM", "uBase", "uShade", "uEmit", "uSpec", "uShine", "uFol", "uInvV", "uEye", "uTurf",
  "uTrail", "uSurf", "uTrk", "uTrkP", "uHoleA[0]", "uHoleB[0]", "uHoleN", "uMask", "uMaskHalf",
  "uSwayP", "uWindV", "uTimeV", "uIVv", "uEyeV",
  "uSunW", "uSunCol", "uSkyUp", "uSkyHor", "uGroundB", "uFogCol", "uFog", "uExp", "uTime",
  "uNight", "uMoonW", "uHLP0", "uHLP1", "uHLD", "uHLK",
];

export function compileRealMain(gl: WebGLRenderingContext) {
  return link(gl, REAL_VS, REAL_FS, REAL_UNIFORMS);
}

export function setAtmosphere(gl: WebGLRenderingContext, u: U, a: Atmosphere, time: number) {
  gl.uniform3fv(u.uSunW, a.sun);
  gl.uniform3fv(u.uSunCol, a.sunCol);
  gl.uniform3fv(u.uSkyUp, a.skyUp);
  gl.uniform3fv(u.uSkyHor, a.skyHor);
  gl.uniform3fv(u.uGroundB, a.groundBounce);
  gl.uniform3fv(u.uFogCol, a.fogCol);
  gl.uniform1f(u.uFog, a.fog);
  gl.uniform1f(u.uExp, a.exposure);
  gl.uniform1f(u.uTime, time);
  gl.uniform1f(u.uNight, a.night);
  gl.uniform3fv(u.uMoonW, a.moon);
  gl.uniform3fv(u.uHLP0, a.hlP0);
  gl.uniform3fv(u.uHLP1, a.hlP1);
  gl.uniform3fv(u.uHLD, a.hlDir);
  gl.uniform1f(u.uHLK, a.hlK);
}

// ----------------------------------------------------------------------------------------------------- Nature
export class Nature {
  /** blade chunks (each draws up to ~65k vertices) and how many of them to draw (quality / adaptive) */
  private grassChunks: { mesh: GpuMesh; win: number; scale: number; far: number }[] = [];
  /** how many chunks are drawn (priority order; the adaptive quality lowers it when frames get slow) */
  grassDraw = 7;
  private waterMeshes: GpuMesh[] = [];
  private maskTex: WebGLTexture | null = null;
  private maskHalf = 120;
  /** world-space centre of the grass window (follows the buggy) */
  centre: [number, number] = [0, 0];
  /** buggy position and "how much to push": x, z, unused, 0..1 */
  car: [number, number, number, number] = [0, 0, 0, 0];
  /** wind: direction * strength (shared with the surface shader, so trees and plants lean with the grass) */
  get wind(): [number, number] {
    return this.r.wind;
  }
  /** ripples: x, z, start time, strength (16 slots, ring buffer) */
  ripples = new Float32Array(64);
  private ripN = 0;
  time = 0;
  /** shadow colour (linear-ish multiplier) and strength used by the grass */
  shadowCol: Vec3 = [0.42, 0.5, 0.68];
  shadowAlpha = 0.42;

  private grass: { prog: WebGLProgram; u: U };
  private water: { prog: WebGLProgram; u: U };
  private vp: Mat4 = new Float32Array(16);

  constructor(private r: Renderer) {
    const gl = r.gl;
    // the grass reads a painted map in the vertex shader: needs vertex texture fetch (virtually every GPU has it)
    if ((gl.getParameter(gl.MAX_VERTEX_TEXTURE_IMAGE_UNITS) as number) < 1) throw new Error("nature: no vertex texture fetch");
    this.grass = link(gl, GRASS_VS, GRASS_FS, [
      "uVP", "uC", "uWin", "uScale", "uFar", "uTime", "uWind", "uCar", "uEye", "uMask", "uMaskHalf", "uTrk", "uTrkP",
      "uSunW", "uSunCol", "uSkyUp", "uSkyHor", "uGroundB", "uFogCol", "uFog", "uExp", "uTex", "uShC", "uShHalf", "uShA", "uShCol",
      "uHLP0", "uHLP1", "uHLD", "uHLK",
    ]);
    this.water = link(gl, WATER_VS, WATER_FS, [
      "uVP", "uEye", "uRip[0]", "uWT", "uWV", "uWindW", "uSunW", "uSunCol", "uSkyUp", "uSkyHor", "uGroundB", "uFogCol", "uFog", "uExp", "uTime",
      "uNight", "uMoonW", "uHLP0", "uHLP1", "uHLD", "uHLK",
    ]);
  }

  /**
   * Build the meadow as several layers: `plan` lists chunks of tufts (4 blades each) that wrap around a window of `win` world units
   * centred on the buggy. A tight window = dense lawn near the camera; wide windows with bigger blades carry the meadow further out.
   */
  buildGrass(plan: { chunks: number; tufts: number; win: number; scale: number; far?: boolean }[], rnd: () => number) {
    const made: { mesh: GpuMesh; win: number; scale: number; far: number }[][] = [];
    for (const L of plan) {
      const list: { mesh: GpuMesh; win: number; scale: number; far: number }[] = [];
      for (let c = 0; c < L.chunks; c++) {
        const T = L.tufts;
        const VERTS = 20;
        const pos = new Float32Array(T * VERTS * 3);
        const nor = new Float32Array(T * VERTS * 3);
        const idx = new Uint16Array(T * 4 * 9);
        // blade profile: (t, side) at the bottom, middle, tip
        const prof: [number, number][] = [[0, -1], [0, 1], [0.5, -1], [0.5, 1], [1, 0]];
        let vi = 0;
        let ii = 0;
        for (let k = 0; k < T; k++) {
          const u = rnd(), v = rnd(), seed = rnd() * 50 + 0.5;
          for (let b = 0; b < 4; b++) {
            const base = vi;
            for (const [t, sd] of prof) {
              pos[vi * 3] = u;
              pos[vi * 3 + 1] = v;
              pos[vi * 3 + 2] = seed;
              nor[vi * 3] = t;
              nor[vi * 3 + 1] = sd;
              nor[vi * 3 + 2] = b;
              vi++;
            }
            idx[ii++] = base; idx[ii++] = base + 1; idx[ii++] = base + 2;
            idx[ii++] = base + 1; idx[ii++] = base + 3; idx[ii++] = base + 2;
            idx[ii++] = base + 2; idx[ii++] = base + 3; idx[ii++] = base + 4;
          }
        }
        list.push({ mesh: this.r.uploadMesh(pos, nor, idx), win: L.win, scale: L.scale, far: L.far ? 1 : 0 });
      }
      made.push(list);
    }
    // priority order: interleave the layers so that dropping chunks thins every layer evenly
    const order: typeof this.grassChunks = [];
    for (let i = 0; made.some((l) => i < l.length); i++) for (const l of made) if (i < l.length) order.push(l[i]);
    this.grassChunks = order;
    this.grassDraw = order.length;
  }

  /** the painted island map (RGBA, size x size, covering +-half world units): R = grass allowed, G = wild-flower density */
  setMask(data: Uint8Array, size: number, half: number) {
    const gl = this.r.gl;
    if (this.maskTex) gl.deleteTexture(this.maskTex);
    const t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.activeTexture(gl.TEXTURE0);
    this.maskTex = t;
    this.maskHalf = half;
  }

  /** positions (x,y,z), per-vertex water depth and per-vertex shore-foam amount (0..1) */
  addWater(pos: Float32Array, depth: Float32Array, foam: Float32Array, idx: Uint16Array | Uint32Array, sea = false) {
    const nor = new Float32Array(depth.length * 3);
    for (let i = 0; i < depth.length; i++) {
      nor[i * 3] = depth[i];
      nor[i * 3 + 1] = foam[i];
      nor[i * 3 + 2] = sea ? 1 : 0;
    }
    this.waterMeshes.push(this.r.uploadMesh(pos, nor, idx));
  }

  /** a ring on the water at (x, z) */
  ripple(x: number, z: number, strength: number) {
    const i = this.ripN++ % 16;
    this.ripples[i * 4] = x;
    this.ripples[i * 4 + 1] = z;
    this.ripples[i * 4 + 2] = this.time;
    this.ripples[i * 4 + 3] = strength;
  }

  private bindMesh(m: GpuMesh) {
    const gl = this.r.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, m.pos);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    gl.enableVertexAttribArray(0);
    gl.bindBuffer(gl.ARRAY_BUFFER, m.nor);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0);
    gl.enableVertexAttribArray(1);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, m.idx);
  }

  private viewProj() {
    multiply(this.vp, this.r.proj, this.r.view);
    return this.vp;
  }

  drawGrass() {
    if (!this.grassChunks.length || !this.maskTex) return;
    const gl = this.r.gl;
    const g = this.grass;
    const a = this.r.atmo;
    gl.useProgram(g.prog);
    this.r.setCull(false);
    gl.disable(gl.BLEND);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.uniformMatrix4fv(g.u.uVP, false, this.viewProj());
    gl.uniform2f(g.u.uC, this.centre[0], this.centre[1]);
    gl.uniform1f(g.u.uTime, this.time);
    gl.uniform2f(g.u.uWind, this.wind[0], this.wind[1]);
    gl.uniform4fv(g.u.uCar, this.car);
    gl.uniform3fv(g.u.uEye, this.r.eye);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.maskTex);
    gl.uniform1i(g.u.uMask, 1);
    gl.uniform1f(g.u.uMaskHalf, this.maskHalf);
    const tr = this.r.trail;
    gl.uniform1i(g.u.uTrk, 2);
    gl.uniform4f(g.u.uTrkP, TrailMap.INV_SPAN, tr ? tr.cx : 0, tr ? tr.cz : 0, tr ? TrailMap.RADIUS : 0.001);
    gl.uniform3fv(g.u.uSunW, a.sun);
    gl.uniform3fv(g.u.uSunCol, a.sunCol);
    gl.uniform3fv(g.u.uSkyUp, a.skyUp);
    gl.uniform3fv(g.u.uSkyHor, a.skyHor);
    gl.uniform3fv(g.u.uGroundB, a.groundBounce);
    gl.uniform3fv(g.u.uFogCol, a.fogCol);
    gl.uniform1f(g.u.uFog, a.fog);
    gl.uniform1f(g.u.uExp, a.exposure);
    gl.uniform3fv(g.u.uHLP0, a.hlP0);
    gl.uniform3fv(g.u.uHLP1, a.hlP1);
    gl.uniform3fv(g.u.uHLD, a.hlDir);
    gl.uniform1f(g.u.uHLK, a.hlK);
    const tex = this.r.getShadowTex();
    gl.activeTexture(gl.TEXTURE0);
    if (tex) {
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.uniform1i(g.u.uTex, 0);
    }
    gl.uniform2f(g.u.uShC, this.r.shadowCenter[0], this.r.shadowCenter[1]);
    gl.uniform1f(g.u.uShHalf, this.r.shadowHalf);
    gl.uniform1f(g.u.uShA, tex ? this.shadowAlpha : 0);
    gl.uniform3fv(g.u.uShCol, this.shadowCol);
    const n = Math.min(this.grassDraw, this.grassChunks.length);
    for (let i = 0; i < n; i++) {
      const c = this.grassChunks[i];
      gl.uniform1f(g.u.uWin, c.win);
      gl.uniform1f(g.u.uScale, c.scale);
      gl.uniform1f(g.u.uFar, c.far);
      this.bindMesh(c.mesh);
      gl.drawElements(gl.TRIANGLES, c.mesh.count, c.mesh.type, 0);
    }
  }

  /** free the GPU programs (the vertex buffers are released by the renderer) */
  dispose() {
    const gl = this.r.gl;
    gl.deleteProgram(this.grass.prog);
    gl.deleteProgram(this.water.prog);
    if (this.maskTex) gl.deleteTexture(this.maskTex);
    this.grassChunks = [];
    this.waterMeshes = [];
  }

  drawWater() {
    if (!this.waterMeshes.length) return;
    const gl = this.r.gl;
    const w = this.water;
    const a = this.r.atmo;
    gl.useProgram(w.prog);
    this.r.setCull(false);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.enable(gl.BLEND);
    // keep the framebuffer alpha at 1 so the page behind the canvas never shines through
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
    gl.uniformMatrix4fv(w.u.uVP, false, this.viewProj());
    gl.uniform3fv(w.u.uEye, this.r.eye);
    gl.uniform4fv(w.u.uRip, this.ripples);
    gl.uniform1f(w.u.uWT, this.time);
    gl.uniform2f(w.u.uWV, this.wind[0], this.wind[1]);
    gl.uniform2f(w.u.uWindW, this.wind[0], this.wind[1]);
    setAtmosphere(gl, w.u, a, this.time);
    for (const m of this.waterMeshes) {
      this.bindMesh(m);
      gl.drawElements(gl.TRIANGLES, m.count, m.type, 0);
    }
    gl.disable(gl.BLEND);
    gl.depthMask(true);
  }
}
