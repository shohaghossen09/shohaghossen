/**
 * SHOBOT's tiny WebGL1 renderer: smooth glossy toy-plastic surfaces, soft projected ground shadow, optional outline, soft glow sprites.
 * Transparent canvas, premultiplied alpha, no dependencies.
 */
import { lookAt, normalMatrix, perspective, type Mat4, type Vec3 } from "./math";
import { compileRealMain, defaultAtmosphere, fogDisplay, setAtmosphere, type Atmosphere } from "./nature";
import { TrailMap } from "./trail";

export interface Material {
  base: Vec3;
  shade: Vec3;
  rim: Vec3;
  emissive: Vec3;
  spec: number;
  shine: number;
  outline: boolean;
  /** realistic mode only: wind sway amplitude (world units at height `swayH`), the height scale, and fine leaf flutter */
  sway?: number;
  swayH?: number;
  flut?: number;
  /** realistic mode only: draw fine blade-like turf detail on this surface (the meadow floor) */
  turf?: number;
  /** realistic mode only: procedural surface (1 = rock: strata, flecks, cracks, moss; 2 = bark: ridges and fissures) */
  surf?: number;
  /** realistic mode only: this ground remembers tyre tracks (1 = grass / soil / sand, 2 = road: skid marks and wet prints only) */
  trail?: number;
  /** realistic mode only: thin / flat geometry that must be drawn from both sides (no backface culling) */
  twoSided?: boolean;
}

export interface GpuMesh {
  pos: WebGLBuffer;
  nor: WebGLBuffer;
  idx: WebGLBuffer;
  count: number;
  type: number;
}

type Uniforms = Record<string, WebGLUniformLocation | null>;

const MAIN_VS = `
attribute vec3 aPos;
attribute vec3 aNor;
uniform mat4 uMV;
uniform mat4 uP;
uniform mat3 uNM;
varying vec3 vN;
varying vec3 vV;
void main() {
  vec4 mv = uMV * vec4(aPos, 1.0);
  vN = uNM * aNor;
  vV = mv.xyz;
  gl_Position = uP * mv;
}`;

const MAIN_FS = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec3 vN;
varying vec3 vV;
uniform vec3 uBase;
uniform vec3 uShade;
uniform vec3 uRim;
uniform vec3 uEmit;
uniform vec3 uLight;
uniform vec3 uFill;
uniform float uSpec;
uniform float uShine;
void main() {
  vec3 N = normalize(vN);
  if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(-vV);
  // soft wrapped key light: no hard terminator, the shaded side tints towards uShade
  float ndl = dot(N, uLight);
  float key = smoothstep(-0.55, 0.85, ndl);
  vec3 col = mix(uShade, uBase, key);
  // cool sky bounce from above, warm bounce from below
  col += uBase * 0.10 * (N.y * 0.5 + 0.5);
  col *= 0.94 + 0.10 * (N.y * 0.5 + 0.5);
  // gentle fill light from the opposite side
  col += uBase * 0.10 * max(dot(N, uFill), 0.0);
  // glossy plastic: a broad soft sheen plus a tight highlight
  vec3 H = normalize(uLight + V);
  float nh = max(dot(N, H), 0.0);
  float sheen = pow(nh, uShine * 0.28) * 0.20;
  float hi = pow(nh, uShine) * 1.15;
  col += vec3(1.0, 0.99, 0.96) * (sheen + hi) * uSpec;
  // soft fresnel rim so the silhouette glows a little
  float fres = pow(1.0 - max(dot(N, V), 0.0), 3.0);
  col += uRim * fres * 0.22;
  col += uEmit;
  gl_FragColor = vec4(col, 1.0);
}`;

const SHADOW_VS = `
attribute vec3 aPos;
uniform mat4 uM;
uniform vec2 uDir;
uniform vec2 uC;
uniform float uHalf;
void main() {
  vec4 w = uM * vec4(aPos, 1.0);
  vec2 g = w.xz - uC + uDir * max(w.y, 0.0);
  gl_Position = vec4(g.x / uHalf, g.y / uHalf, 0.0, 1.0);
}`;

const SHADOW_FS = `
precision mediump float;
void main() { gl_FragColor = vec4(1.0); }`;

const GROUND_VS = `
attribute vec3 aPos;
uniform mat4 uMV;
uniform mat4 uP;
uniform float uHalf;
uniform vec2 uC;
varying vec2 vG;
void main() {
  vG = aPos.xz;
  gl_Position = uP * (uMV * vec4(aPos + vec3(uC.x, 0.0, uC.y), 1.0));
}`;

const GROUND_FS = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec2 vG;
uniform sampler2D uTex;
uniform float uHalf;
uniform float uTexel;
uniform vec3 uCol;
uniform float uAlpha;
uniform float uAo;
uniform vec2 uAoR;
uniform float uSoft;
float tap(vec2 uv) { return texture2D(uTex, uv).r; }
void main() {
  vec2 uv = vG / uHalf * 0.5 + 0.5;
  float t = uTexel;
  // tight core
  float a = tap(uv) * 0.2;
  a += (tap(uv + vec2(t, 0.0)) + tap(uv - vec2(t, 0.0)) + tap(uv + vec2(0.0, t)) + tap(uv - vec2(0.0, t))) * 0.1;
  a += (tap(uv + vec2(t, t)) + tap(uv - vec2(t, t)) + tap(uv + vec2(t, -t)) + tap(uv - vec2(t, -t))) * 0.1;
  // wide penumbra
  float w = t * 3.4 * uSoft;
#ifdef LITE
  float b = (tap(uv + vec2(w, w) * 0.7) + tap(uv - vec2(w, w) * 0.7) + tap(uv + vec2(w, -w) * 0.7) + tap(uv - vec2(w, -w) * 0.7)) * 0.25;
#else
  float b = (tap(uv + vec2(w, 0.0)) + tap(uv - vec2(w, 0.0)) + tap(uv + vec2(0.0, w)) + tap(uv - vec2(0.0, w))
          + tap(uv + vec2(w, w) * 0.7) + tap(uv - vec2(w, w) * 0.7) + tap(uv + vec2(w, -w) * 0.7) + tap(uv - vec2(w, -w) * 0.7)) * 0.125;
#endif
  float sh = mix(a, b, 0.55);
  // contact darkening right under the feet
  vec2 d = vec2(vG.x / uAoR.x, vG.y / uAoR.y);
  float ao = exp(-dot(d, d) * 1.6) * uAo;
  float edge = 1.0 - smoothstep(0.62, 0.98, max(abs(uv.x - 0.5), abs(uv.y - 0.5)) * 2.0);
  float al = clamp(sh * uAlpha + ao, 0.0, 0.62) * edge;
  gl_FragColor = vec4(uCol * al, al);
}`;

const OUTLINE_VS = `
attribute vec3 aPos;
attribute vec3 aNor;
uniform mat4 uMV;
uniform mat4 uP;
uniform mat3 uNM;
uniform float uThick;
void main() {
  vec4 mv = uMV * vec4(aPos, 1.0);
  mv.xyz += normalize(uNM * aNor) * uThick;
  gl_Position = uP * mv;
}`;

const OUTLINE_FS = `
precision mediump float;
uniform vec3 uCol;
void main() { gl_FragColor = vec4(uCol, 1.0); }`;

const GLOW_VS = `
attribute vec3 aPos;
uniform mat4 uMV;
uniform mat4 uP;
uniform float uSize;
void main() {
  gl_Position = uP * (uMV * vec4(aPos, 1.0));
  gl_PointSize = uSize;
}`;

const GLOW_FS = `
precision mediump float;
uniform vec3 uCol;
uniform float uAlpha;
void main() {
  float r = length(gl_PointCoord - vec2(0.5)) * 2.0;
  float a = clamp(1.0 - r, 0.0, 1.0);
  a = a * a * uAlpha;
  gl_FragColor = vec4(uCol * a, a);
}`;

/** rain: thin streaks, each a line whose head (aNor.x = 1) is brighter than its tail (0) */
const RAIN_VS = `
attribute vec3 aPos;
attribute vec3 aNor;
uniform mat4 uMV;
uniform mat4 uP;
varying float vA;
void main() {
  vec4 e = uMV * vec4(aPos, 1.0);
  gl_Position = uP * e;
  vA = aNor.x * clamp(1.0 - (-e.z - 30.0) / 30.0, 0.0, 1.0); // fade out with distance
}`;
const RAIN_FS = `
precision mediump float;
uniform vec3 uCol;
uniform float uAlpha;
varying float vA;
void main() {
  float a = vA * uAlpha;
  gl_FragColor = vec4(uCol * a, a);
}`;

/** many glow sprites in one draw call: position, colour, size (world units) and alpha come from a vertex buffer */
const GLOWB_VS = `
attribute vec3 aPos;
attribute vec3 aNor;
attribute vec2 aMisc;
uniform mat4 uMV;
uniform mat4 uP;
uniform float uScale;
uniform float uMax;
varying vec3 vCol;
varying float vA;
void main() {
  vec4 mv = uMV * vec4(aPos, 1.0);
  gl_Position = uP * mv;
  float d = max(-mv.z, 0.5);
  gl_PointSize = clamp(aMisc.x * uScale / d, 2.0, uMax);
  vCol = aNor;
  vA = aMisc.y;
}`;

const GLOWB_FS = `
precision mediump float;
varying vec3 vCol;
varying float vA;
void main() {
  float r = length(gl_PointCoord - vec2(0.5)) * 2.0;
  float a = clamp(1.0 - r, 0.0, 1.0);
  a = a * a * vA;
  gl_FragColor = vec4(vCol * a, a);
}`;


/** fire: every flame is a point sprite whose fragment shader draws a tapering, wobbling tongue (white-yellow core, orange body, dark red rim) */
const FLAME_VS = `
attribute vec3 aPos;
attribute vec3 aNor;
attribute vec2 aMisc;
uniform mat4 uMV;
uniform mat4 uP;
uniform float uScale;
uniform float uMax;
varying float vAge;
varying float vSeed;
varying float vHeat;
varying float vA;
void main() {
  vec4 mv = uMV * vec4(aPos, 1.0);
  gl_Position = uP * mv;
  float d = max(-mv.z, 0.5);
  gl_PointSize = clamp(aMisc.x * uScale / d, 2.0, uMax);
  vAge = aNor.x;
  vSeed = aNor.y;
  vHeat = aNor.z;
  vA = aMisc.y;
}`;

const FLAME_FS = `
precision mediump float;
uniform float uTime;
varying float vAge;
varying float vSeed;
varying float vHeat;
varying float vA;
void main() {
  vec2 p = gl_PointCoord;
  float y = 1.0 - p.y;
  float x = (p.x - 0.5) * 2.0;
  // the tongue leans and licks sideways more towards its tip
  float sway = sin(uTime * 6.0 + vSeed * 6.283 + y * 4.5) * 0.2 + sin(uTime * 13.0 + vSeed * 17.0 + y * 8.0) * 0.09;
  x -= sway * y * y * 1.7;
  // wide belly low down, closing to a point; a ragged edge that moves
  float w = pow(max(1.0 - y, 0.0), 0.8) * (0.45 + 0.55 * smoothstep(0.0, 0.22, y));
  w *= 0.62 - 0.2 * vAge;
  w *= 1.0 + 0.2 * sin(y * 13.0 - uTime * 10.0 + vSeed * 31.0) * y;
  float d = abs(x) / max(w, 0.001);
  float body = 1.0 - smoothstep(0.5, 1.0, d);
  body *= smoothstep(0.0, 0.07, y) * (1.0 - smoothstep(0.78, 1.0, y));
  // hottest in the middle, low down, and when the tongue is young
  float heat = (1.0 - d) * (1.1 - y * 0.95) * vHeat + (1.0 - vAge) * 0.18 - y * 0.12;
  heat = clamp(heat, 0.0, 1.0);
  vec3 c = mix(vec3(0.5, 0.03, 0.0), vec3(1.0, 0.34, 0.03), smoothstep(0.0, 0.34, heat));
  c = mix(c, vec3(1.0, 0.74, 0.14), smoothstep(0.3, 0.62, heat));
  c = mix(c, vec3(1.0, 0.97, 0.82), smoothstep(0.68, 1.0, heat));
  float a = body * vA;
  gl_FragColor = vec4(c * a * 1.3, a * 0.7);
}`;

const DECAL_VS = `
attribute vec3 aPos;
attribute vec2 aNor;
uniform mat4 uMV;
uniform mat4 uP;
varying vec2 vUv;
varying float vDist;
void main() {
  vec4 mv = uMV * vec4(aPos, 1.0);
  vUv = aNor;
  vDist = length(mv.xyz);
  gl_Position = uP * mv;
}`;
const DECAL_FS = `
precision mediump float;
varying vec2 vUv;
varying float vDist;
uniform sampler2D uTex;
uniform float uFog;
uniform float uAlpha;
void main() {
  vec4 t = texture2D(uTex, vUv);
  float k = exp(-vDist * uFog) * uAlpha;
  gl_FragColor = t * k;
}`;

/** a flat textured quad (sign lettering, labels): premultiplied-alpha texture, fades into the fog with distance */
const SPRITE_VS = `
attribute vec3 aPos;
uniform mat4 uMV; uniform mat4 uP;
uniform vec3 uC; uniform vec3 uCam; uniform vec2 uSize; uniform vec2 uAnchor;
uniform float uCyl; uniform float uRot; uniform float uFlip;
varying vec2 vUv;
void main(){
  vec3 toCam = normalize(uCam - uC);
  vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), toCam));
  vec3 up = mix(cross(toCam, right), vec3(0.0, 1.0, 0.0), uCyl);
  vec2 l = (aPos.xy - uAnchor) * uSize;
  float cs = cos(uRot), sn = sin(uRot);
  l = vec2(l.x * cs - l.y * sn, l.x * sn + l.y * cs);
  vec3 w = uC + right * l.x + up * l.y;
  gl_Position = uP * uMV * vec4(w, 1.0);
  vUv = vec2(mix(aPos.x, 1.0 - aPos.x, uFlip), 1.0 - aPos.y);
}`;
const SPRITE_FS = `
precision mediump float;
uniform sampler2D uTex; uniform vec4 uTint; // rgb tint, a = opacity
varying vec2 vUv;
void main(){
  vec4 c = texture2D(uTex, vUv);
  gl_FragColor = vec4(c.rgb * uTint.rgb, c.a) * uTint.a;
}`;

export interface Sprite { tex: WebGLTexture; premult: boolean }

export interface Decal {
  tex: WebGLTexture;
  pos: WebGLBuffer;
  uv: WebGLBuffer;
  idx: WebGLBuffer;
}

function compile(gl: WebGLRenderingContext, type: number, src: string): WebGLShader {
  const sh = gl.createShader(type);
  if (!sh) throw new Error("SHOBOT: cannot create shader");
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh);
    gl.deleteShader(sh);
    throw new Error("SHOBOT shader error: " + log);
  }
  return sh;
}

function link(gl: WebGLRenderingContext, vs: string, fs: string, uniforms: string[]): { prog: WebGLProgram; u: Uniforms } {
  const prog = gl.createProgram();
  if (!prog) throw new Error("SHOBOT: cannot create program");
  const v = compile(gl, gl.VERTEX_SHADER, vs);
  const f = compile(gl, gl.FRAGMENT_SHADER, fs);
  gl.attachShader(prog, v);
  gl.attachShader(prog, f);
  gl.bindAttribLocation(prog, 0, "aPos");
  gl.bindAttribLocation(prog, 1, "aNor");
  gl.bindAttribLocation(prog, 2, "aMisc");
  gl.linkProgram(prog);
  gl.deleteShader(v);
  gl.deleteShader(f);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    throw new Error("SHOBOT link error: " + gl.getProgramInfoLog(prog));
  }
  const u: Uniforms = {};
  for (const name of uniforms) u[name] = gl.getUniformLocation(prog, name);
  return { prog, u };
}

export class Renderer {
  readonly gl: WebGLRenderingContext;
  readonly view: Mat4 = new Float32Array(16);
  readonly proj: Mat4 = new Float32Array(16);
  width = 1;
  height = 1;
  dpr = 1;
  outlineEnabled = false;
  outlineThickness = 0.045;
  outlineColor: Vec3 = [0.2, 0.12, 0.28];
  /** key light comes from the upper right / front (shadow falls to the left) */
  lightDir: Vec3 = [0.5, 0.78, 0.55];
  fillDir: Vec3 = [-0.7, 0.2, 0.5];
  /** ground shadow: how far it slides sideways per unit of height, and its settings */
  shadowDir: [number, number] = [-0.34, 0.1];
  shadowHalf = 6.5;
  /** world position (x, z) the shadow map is centred on, and the contact-darkening ellipse radii */
  shadowCenter: [number, number] = [0, 0];
  aoRadius: [number, number] = [1.9, 1.25];
  /** extra softness of the blurred shadow, 1 = default */
  shadowSoft = 1;
  /** far clip plane */
  farPlane = 120;
  shadowOk = false;
  lost = false;
  /** camera position in world space (set by setCamera) */
  eye: Vec3 = [0, 0, 0];
  /** sky / sun / fog settings used by the realistic surface shader, the sky, the grass and the water */
  atmo: Atmosphere = defaultAtmosphere();
  /** seconds, advanced by the caller; drives clouds, wind and waves */
  time = 0;
  /** how much the realistic shader wraps light around leaves and soft things (0 = hard) */
  foliage = 0.3;
  /** wind direction * strength (world x, z); drives the sway of trees, plants and the grass */
  wind: [number, number] = [0.8, 0.45];
  /** the wrap-around map of tyre tracks (realistic mode, set by the world) */
  trail: TrailMap | null = null;
  /** pond basins cut out of the meadow floor: (x, z, radius, phase a) per pond, phase b, and the count */
  holeA = new Float32Array(24);
  holeB = new Float32Array(6);
  holeN = 0;
  /** half-size of the painted island map (bound on texture unit 1 by the meadow); 0 = no river channel to cut */
  maskHalf = 0;

  private main: { prog: WebGLProgram; u: Uniforms };
  private outline: { prog: WebGLProgram; u: Uniforms };
  private glow: { prog: WebGLProgram; u: Uniforms };
  private glowB: { prog: WebGLProgram; u: Uniforms };
  private flameP: { prog: WebGLProgram; u: Uniforms } | null = null;
  private flameBuf: WebGLBuffer | null = null;
  private flameCap = 0;
  private spriteP: { prog: WebGLProgram; u: Uniforms } | null = null;
  private spriteBuf: WebGLBuffer | null = null;
  private sprites: Sprite[] = [];
  private glowBuf: WebGLBuffer | null = null;
  private rainP: { prog: WebGLProgram; u: Uniforms } | null = null;
  private rainBuf: WebGLBuffer | null = null;
  private rainCap = 0;
  private glowCap = 0;
  private camStamp = 1;
  private mainStamp = 0;
  private cull = true;
  private cullMode = 0;
  /** realistic pass: skip back faces of solid meshes (set false to compare / debug) */
  cullReal = true;
  /** other passes (grass, water) switch culling off themselves: keep the bookkeeping in step */
  setCull(on: boolean) {
    if (on === this.cull) return;
    if (on) this.gl.enable(this.gl.CULL_FACE);
    else this.gl.disable(this.gl.CULL_FACE);
    this.cull = on;
  }
  private front = 0;
  private shadowPass: { prog: WebGLProgram; u: Uniforms } | null = null;
  private ground: { prog: WebGLProgram; u: Uniforms } | null = null;
  private shadowFbo: WebGLFramebuffer | null = null;
  private shadowTex: WebGLTexture | null = null;
  private quad: WebGLBuffer | null = null;
  private shadowRes = 128;
  /** shadow-map resolution in texels (read by the world to snap the shadow centre) */
  get shadowTexels() {
    return this.shadowRes;
  }
  private lite = false;
  private dot: WebGLBuffer;
  private meshes: GpuMesh[] = [];
  private mv: Mat4 = new Float32Array(16);
  private nm = new Float32Array(9);
  private maxPoint = 64;
  private realMain: { prog: WebGLProgram; u: Uniforms } | null = null;
  private decalProg: { prog: WebGLProgram; u: Uniforms } | null = null;
  private decals: Decal[] = [];
  private invV = new Float32Array(9);
  private lightView: Vec3 = [0, 0, 1];
  private fillView: Vec3 = [0, 0, 1];

  constructor(
    readonly canvas: HTMLCanvasElement,
    opts: { shadowRes?: number; shadowHalf?: number; antialias?: boolean; powerPreference?: WebGLPowerPreference; lite?: boolean } = {},
  ) {
    if (opts.shadowRes) this.shadowRes = opts.shadowRes;
    this.lite = !!opts.lite;
    if (opts.shadowHalf) this.shadowHalf = opts.shadowHalf;
    const gl =
      (canvas.getContext("webgl", {
        alpha: true,
        antialias: opts.antialias ?? true,
        premultipliedAlpha: true,
        powerPreference: opts.powerPreference ?? "low-power",
      }) as WebGLRenderingContext | null) ??
      (canvas.getContext("experimental-webgl") as WebGLRenderingContext | null);
    if (!gl) throw new Error("SHOBOT: WebGL unavailable");
    this.gl = gl;

    this.main = link(gl, MAIN_VS, MAIN_FS, ["uMV", "uP", "uNM", "uBase", "uShade", "uRim", "uEmit", "uLight", "uFill", "uSpec", "uShine"]);
    this.outline = link(gl, OUTLINE_VS, OUTLINE_FS, ["uMV", "uP", "uNM", "uThick", "uCol"]);
    this.glow = link(gl, GLOW_VS, GLOW_FS, ["uMV", "uP", "uSize", "uCol", "uAlpha"]);
    this.glowB = link(gl, GLOWB_VS, GLOWB_FS, ["uMV", "uP", "uScale", "uMax"]);

    try {
      this.initShadow();
    } catch {
      this.shadowOk = false;
    }

    const dot = gl.createBuffer();
    if (!dot) throw new Error("SHOBOT: cannot create buffer");
    this.dot = dot;
    gl.bindBuffer(gl.ARRAY_BUFFER, dot);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 0]), gl.STATIC_DRAW);

    const range = gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE) as Float32Array | null;
    if (range && range[1]) this.maxPoint = range[1];

    gl.enableVertexAttribArray(0);
    gl.clearColor(0, 0, 0, 0);
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.CULL_FACE);
    this.cull = true;

    canvas.addEventListener("webglcontextlost", this.onLost, false);
  }

  private onLost = (e: Event) => {
    e.preventDefault();
    this.lost = true;
  };

  /**
   * Switch the surface shader to the realistic one (linear light, sky reflection, fog, filmic tone mapping).
   * Returns false (and keeps the toy look) when the GPU cannot compile it.
   */
  enableRealistic(on: boolean): boolean {
    if (!on) {
      this.realMain = null;
      return true;
    }
    if (this.realMain) return true;
    try {
      this.realMain = compileRealMain(this.gl);
      this.outlineEnabled = false;
      this.mainStamp = 0;
      return true;
    } catch (e) {
      if (typeof console !== "undefined") console.warn("SHOBOT: realistic shader unavailable, using the toy look.", e);
      this.realMain = null;
      return false;
    }
  }

  get realistic() {
    return this.realMain !== null;
  }

  /** the shadow silhouette texture (red channel), or null when shadows are unavailable */
  getShadowTex(): WebGLTexture | null {
    return this.shadowOk ? this.shadowTex : null;
  }

  setSize(cssW: number, cssH: number, dpr: number) {
    this.dpr = dpr;
    this.width = cssW;
    this.height = cssH;
    const w = Math.max(1, Math.round(cssW * dpr));
    const h = Math.max(1, Math.round(cssH * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.gl.viewport(0, 0, w, h);
  }

  /** Fixed 3/4 "mascot" camera that frames a ~10 unit tall slice of the world. */
  setCamera(eye: Vec3, target: Vec3, fovDeg: number) {
    this.camStamp++;
    this.eye = [eye[0], eye[1], eye[2]];
    lookAt(this.view, eye, target, [0, 1, 0]);
    perspective(this.proj, (fovDeg * Math.PI) / 180, this.width / this.height, 0.5, this.farPlane);
    // light direction into view space (rotation only)
    const v = this.view;
    // view -> world rotation (transpose of the view rotation), column-major
    const iv = this.invV;
    iv[0] = v[0]; iv[1] = v[4]; iv[2] = v[8];
    iv[3] = v[1]; iv[4] = v[5]; iv[5] = v[9];
    iv[6] = v[2]; iv[7] = v[6]; iv[8] = v[10];
    const l = this.lightDir;
    const x = v[0] * l[0] + v[4] * l[1] + v[8] * l[2];
    const y = v[1] * l[0] + v[5] * l[1] + v[9] * l[2];
    const z = v[2] * l[0] + v[6] * l[1] + v[10] * l[2];
    const n = Math.hypot(x, y, z) || 1;
    this.lightView = [x / n, y / n, z / n];
    const f = this.fillDir;
    const fx = v[0] * f[0] + v[4] * f[1] + v[8] * f[2];
    const fy = v[1] * f[0] + v[5] * f[1] + v[9] * f[2];
    const fz = v[2] * f[0] + v[6] * f[1] + v[10] * f[2];
    const fn = Math.hypot(fx, fy, fz) || 1;
    this.fillView = [fx / fn, fy / fn, fz / fn];
  }

  private initShadow() {
    const gl = this.gl;
    const R = this.shadowRes;
    const tex = gl.createTexture();
    const fbo = gl.createFramebuffer();
    const quad = gl.createBuffer();
    if (!tex || !fbo || !quad) return;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, R, R, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (!ok) {
      gl.deleteTexture(tex);
      gl.deleteFramebuffer(fbo);
      gl.deleteBuffer(quad);
      return;
    }
    const h = this.shadowHalf;
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-h, 0, -h, h, 0, -h, -h, 0, h, h, 0, h]), gl.STATIC_DRAW);
    this.shadowPass = link(gl, SHADOW_VS, SHADOW_FS, ["uM", "uDir", "uHalf", "uC"]);
    this.ground = link(gl, GROUND_VS, (this.lite ? "#define LITE\n" : "") + GROUND_FS, ["uMV", "uP", "uHalf", "uTex", "uTexel", "uCol", "uAlpha", "uAo", "uAoR", "uC", "uSoft"]);
    this.shadowTex = tex;
    this.shadowFbo = fbo;
    this.quad = quad;
    this.shadowOk = true;
  }

  /** Start collecting the silhouette (top-down, projected along the shadow direction) into the small shadow map. */
  beginShadow() {
    if (!this.shadowOk || !this.shadowPass) return;
    const gl = this.gl;
    const R = this.shadowRes;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFbo);
    gl.viewport(0, 0, R, R);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    this.cull = false;
    gl.disable(gl.BLEND);
    gl.useProgram(this.shadowPass.prog);
    gl.uniform2f(this.shadowPass.u.uDir, this.shadowDir[0], this.shadowDir[1]);
    gl.uniform1f(this.shadowPass.u.uHalf, this.shadowHalf);
    gl.uniform2f(this.shadowPass.u.uC, this.shadowCenter[0], this.shadowCenter[1]);
  }

  /** `model` maps mesh space to ground-aligned world space (the ground is y = 0). */
  shadowMesh(mesh: GpuMesh, model: Mat4) {
    if (!this.shadowOk || !this.shadowPass) return;
    const gl = this.gl;
    this.bindMesh(mesh);
    gl.disableVertexAttribArray(1);
    gl.uniformMatrix4fv(this.shadowPass.u.uM, false, model);
    gl.drawElements(gl.TRIANGLES, mesh.count, mesh.type, 0);
    gl.enableVertexAttribArray(1);
  }

  /** Blur the silhouette onto the floor quad (drawn before the robot) with soft contact darkening. */
  endShadow(strength: number, contact: number, color: Vec3) {
    if (!this.shadowOk || !this.ground || !this.quad) return;
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, Math.max(1, Math.round(this.width * this.dpr)), Math.max(1, Math.round(this.height * this.dpr)));
    const g = this.ground;
    gl.useProgram(g.prog);
    gl.disableVertexAttribArray(1);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.shadowTex);
    gl.uniform1i(g.u.uTex, 0);
    gl.uniform1f(g.u.uHalf, this.shadowHalf);
    gl.uniform1f(g.u.uTexel, 1 / this.shadowRes);
    gl.uniform3fv(g.u.uCol, color);
    gl.uniform1f(g.u.uAlpha, strength);
    gl.uniform1f(g.u.uAo, contact);
    gl.uniform1f(g.u.uSoft, this.shadowSoft);
    gl.uniform2f(g.u.uAoR, this.aoRadius[0], this.aoRadius[1]);
    gl.uniform2f(g.u.uC, this.shadowCenter[0], this.shadowCenter[1]);
    gl.uniformMatrix4fv(g.u.uMV, false, this.view);
    gl.uniformMatrix4fv(g.u.uP, false, this.proj);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    this.cull = false;
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.disable(gl.BLEND);
    gl.enable(gl.DEPTH_TEST);
    gl.enableVertexAttribArray(1);
  }

  /** Project a world-space point to CSS pixels inside the canvas (origin top-left). */
  project(p: Vec3): [number, number] {
    const v = this.view;
    const P = this.proj;
    const vx = v[0] * p[0] + v[4] * p[1] + v[8] * p[2] + v[12];
    const vy = v[1] * p[0] + v[5] * p[1] + v[9] * p[2] + v[13];
    const vz = v[2] * p[0] + v[6] * p[1] + v[10] * p[2] + v[14];
    const cx = P[0] * vx;
    const cy = P[5] * vy;
    const cw = -vz;
    return [((cx / cw) * 0.5 + 0.5) * this.width, (1 - ((cy / cw) * 0.5 + 0.5)) * this.height];
  }

  /** Conservative frustum test of a world-space box (false = certainly off screen). */
  boxVisible(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number): boolean {
    const v = this.view;
    const P = this.proj;
    let outL = 1, outR = 1, outB = 1, outT = 1, outN = 1, outF = 1;
    for (let i = 0; i < 8; i++) {
      const x = i & 1 ? x1 : x0;
      const y = i & 2 ? y1 : y0;
      const z = i & 4 ? z1 : z0;
      const vx = v[0] * x + v[4] * y + v[8] * z + v[12];
      const vy = v[1] * x + v[5] * y + v[9] * z + v[13];
      const vz = v[2] * x + v[6] * y + v[10] * z + v[14];
      const cx = P[0] * vx;
      const cy = P[5] * vy;
      const cw = -vz;
      if (cx >= -cw) outL = 0;
      if (cx <= cw) outR = 0;
      if (cy >= -cw) outB = 0;
      if (cy <= cw) outT = 0;
      if (cw >= 0.5) outN = 0;
      if (cw <= this.farPlane) outF = 0;
    }
    return !(outL | outR | outB | outT | outN | outF);
  }

  /** A dynamic mesh of up to `maxQuads` flat, upward-facing quads (tyre marks, decals); see updateQuadMesh. */
  createQuadMesh(maxQuads: number): GpuMesh {
    const gl = this.gl;
    const pos = gl.createBuffer();
    const nor = gl.createBuffer();
    const idx = gl.createBuffer();
    if (!pos || !nor || !idx) throw new Error("SHOBOT: cannot create buffer");
    gl.bindBuffer(gl.ARRAY_BUFFER, pos);
    gl.bufferData(gl.ARRAY_BUFFER, maxQuads * 12 * 4, gl.DYNAMIC_DRAW);
    const n = new Float32Array(maxQuads * 12);
    for (let i = 0; i < maxQuads * 4; i++) n[i * 3 + 1] = 1;
    gl.bindBuffer(gl.ARRAY_BUFFER, nor);
    gl.bufferData(gl.ARRAY_BUFFER, n, gl.STATIC_DRAW);
    const ix = new Uint16Array(maxQuads * 6);
    for (let q = 0; q < maxQuads; q++) ix.set([0, 2, 1, 0, 3, 2].map((k) => k + q * 4), q * 6);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idx);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, ix, gl.STATIC_DRAW);
    const mesh: GpuMesh = { pos, nor, idx, count: 0, type: gl.UNSIGNED_SHORT };
    this.meshes.push(mesh);
    return mesh;
  }

  /** `positions` holds 4 corners (12 floats) per quad. */
  updateQuadMesh(mesh: GpuMesh, positions: Float32Array, quads: number) {
    const gl = this.gl;
    mesh.count = quads * 6;
    if (!quads) return;
    gl.bindBuffer(gl.ARRAY_BUFFER, mesh.pos);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, positions.subarray(0, quads * 12));
  }

  /**
   * Draw many soft glow sprites in a single call. `data` holds 8 floats per sprite:
   * x, y, z, r, g, b, size (world units, diameter), alpha.
   */
  drawGlows(data: Float32Array, count: number) {
    if (!count) return;
    const gl = this.gl;
    if (!this.glowBuf) this.glowBuf = gl.createBuffer();
    if (!this.glowBuf) return;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.glowBuf);
    if (data.length > this.glowCap) {
      gl.bufferData(gl.ARRAY_BUFFER, data.byteLength, gl.DYNAMIC_DRAW);
      this.glowCap = data.length;
    }
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, data.subarray(0, count * 8));
    const g = this.glowB;
    gl.useProgram(g.prog);
    gl.uniformMatrix4fv(g.u.uMV, false, this.view);
    gl.uniformMatrix4fv(g.u.uP, false, this.proj);
    gl.uniform1f(g.u.uScale, this.proj[5] * 0.5 * this.height * this.dpr);
    gl.uniform1f(g.u.uMax, this.maxPoint);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 32, 0);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 32, 12);
    gl.enableVertexAttribArray(1);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 32, 24);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    gl.drawArrays(gl.POINTS, 0, count);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.disableVertexAttribArray(2);
  }


  /**
   * Draw rain streaks in a single call. `data` holds 12 floats per streak (two vertices of x, y, z, alpha, 0, 0): tail first (alpha 0), then head (alpha 1).
   */
  drawRain(data: Float32Array, count: number, col: Vec3, alpha: number) {
    if (!count) return;
    const gl = this.gl;
    if (!this.rainP) {
      try { this.rainP = link(gl, RAIN_VS, RAIN_FS, ["uMV", "uP", "uCol", "uAlpha"]); } catch { return; }
    }
    if (!this.rainBuf) this.rainBuf = gl.createBuffer();
    if (!this.rainBuf) return;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.rainBuf);
    if (data.length > this.rainCap) {
      gl.bufferData(gl.ARRAY_BUFFER, data.byteLength, gl.DYNAMIC_DRAW);
      this.rainCap = data.length;
    }
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, data.subarray(0, count * 12));
    const g = this.rainP;
    gl.useProgram(g.prog);
    gl.uniformMatrix4fv(g.u.uMV, false, this.view);
    gl.uniformMatrix4fv(g.u.uP, false, this.proj);
    gl.uniform3f(g.u.uCol, col[0], col[1], col[2]);
    gl.uniform1f(g.u.uAlpha, alpha);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12);
    gl.enableVertexAttribArray(1);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    gl.drawArrays(gl.LINES, 0, count * 2);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
  }

  /**
   * Draw fire tongues in a single call. `data` holds 8 floats per tongue: x, y, z (the centre of the sprite),
   * age 0..1, seed, heat 0..1, size (world units: the tongue is about this tall) and alpha.
   */
  drawFlames(data: Float32Array, count: number, time: number) {
    if (!count) return;
    const gl = this.gl;
    if (!this.flameP) {
      try { this.flameP = link(gl, FLAME_VS, FLAME_FS, ["uMV", "uP", "uScale", "uMax", "uTime"]); } catch { return; }
    }
    if (!this.flameBuf) this.flameBuf = gl.createBuffer();
    if (!this.flameBuf) return;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.flameBuf);
    if (data.length > this.flameCap) {
      gl.bufferData(gl.ARRAY_BUFFER, data.byteLength, gl.DYNAMIC_DRAW);
      this.flameCap = data.length;
    }
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, data.subarray(0, count * 8));
    const g = this.flameP;
    gl.useProgram(g.prog);
    gl.uniformMatrix4fv(g.u.uMV, false, this.view);
    gl.uniformMatrix4fv(g.u.uP, false, this.proj);
    gl.uniform1f(g.u.uScale, this.proj[5] * 0.5 * this.height * this.dpr);
    gl.uniform1f(g.u.uMax, this.maxPoint);
    gl.uniform1f(g.u.uTime, time % 1000);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 32, 0);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 32, 12);
    gl.enableVertexAttribArray(1);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 32, 24);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    gl.drawArrays(gl.POINTS, 0, count);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.disableVertexAttribArray(2);
  }

  /** a picture (with or without alpha) that can be drawn as a camera-facing billboard: explosion, lightning */
  createSprite(src: TexImageSource, premult: boolean): Sprite | null {
    const gl = this.gl;
    try {
      const tex = gl.createTexture();
      if (!tex) return null;
      gl.activeTexture(gl.TEXTURE4);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, premult);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.activeTexture(gl.TEXTURE0);
      const sp: Sprite = { tex, premult };
      this.sprites.push(sp);
      return sp;
    } catch {
      return null;
    }
  }

  /**
   * Draw a sprite as a billboard centred (via `ax`,`ay`, 0..1 from the bottom-left of the picture) on a world point.
   * `cyl` keeps it upright (a bolt) instead of facing the camera fully. Premultiplied pictures blend normally, the others add light.
   */
  drawSprite(sp: Sprite, x: number, y: number, z: number, cam: Vec3, w: number, h: number, ax: number, ay: number, opts: { cyl?: boolean; rot?: number; flip?: boolean; alpha?: number; tint?: Vec3 }) {
    const gl = this.gl;
    if (!this.spriteP) {
      try { this.spriteP = link(gl, SPRITE_VS, SPRITE_FS, ["uMV", "uP", "uC", "uCam", "uSize", "uAnchor", "uCyl", "uRot", "uFlip", "uTex", "uTint"]); } catch { return; }
    }
    if (!this.spriteBuf) {
      this.spriteBuf = gl.createBuffer();
      if (!this.spriteBuf) return;
      gl.bindBuffer(gl.ARRAY_BUFFER, this.spriteBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0]), gl.STATIC_DRAW);
    }
    const g = this.spriteP;
    gl.useProgram(g.prog);
    gl.uniformMatrix4fv(g.u.uMV, false, this.view);
    gl.uniformMatrix4fv(g.u.uP, false, this.proj);
    gl.uniform3f(g.u.uC, x, y, z);
    gl.uniform3f(g.u.uCam, cam[0], cam[1], cam[2]);
    gl.uniform2f(g.u.uSize, w, h);
    gl.uniform2f(g.u.uAnchor, ax, ay);
    gl.uniform1f(g.u.uCyl, opts.cyl ? 1 : 0);
    gl.uniform1f(g.u.uRot, opts.rot ?? 0);
    gl.uniform1f(g.u.uFlip, opts.flip ? 1 : 0);
    const t = opts.tint ?? [1, 1, 1];
    gl.uniform4f(g.u.uTint, t[0], t[1], t[2], opts.alpha ?? 1);
    gl.activeTexture(gl.TEXTURE4);
    gl.bindTexture(gl.TEXTURE_2D, sp.tex);
    gl.uniform1i(g.u.uTex, 4);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.spriteBuf);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 12, 0);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, sp.premult ? gl.ONE_MINUS_SRC_ALPHA : gl.ONE);
    gl.depthMask(false);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.activeTexture(gl.TEXTURE0);
  }

  /**
   * Make a decal from a canvas / image (a unit quad in the XY plane, facing +Z, centred on the origin; scale it with the model matrix).
   * `vMax` is how much of the texture height holds the picture (the texture is padded up to a power of two).
   */
  createDecal(src: TexImageSource, vMax = 1): Decal | null {
    const gl = this.gl;
    try {
      if (!this.decalProg) this.decalProg = link(gl, DECAL_VS, DECAL_FS, ["uMV", "uP", "uTex", "uFog", "uAlpha"]);
      const tex = gl.createTexture();
      const pos = gl.createBuffer();
      const uv = gl.createBuffer();
      const idx = gl.createBuffer();
      if (!tex || !pos || !uv || !idx) return null;
      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      const aniso = gl.getExtension("EXT_texture_filter_anisotropic");
      if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT) as number));
      gl.activeTexture(gl.TEXTURE0);
      gl.bindBuffer(gl.ARRAY_BUFFER, pos);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-0.5, 0.5, 0, 0.5, 0.5, 0, 0.5, -0.5, 0, -0.5, -0.5, 0]), gl.STATIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, uv);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 1, vMax, 0, vMax]), gl.STATIC_DRAW);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idx);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array([0, 2, 1, 0, 3, 2]), gl.STATIC_DRAW);
      const d: Decal = { tex, pos, uv, idx };
      this.decals.push(d);
      return d;
    } catch {
      return null;
    }
  }

  /** put a new picture (same size as before) into an existing decal */
  updateDecal(d: Decal, src: TexImageSource) {
    const gl = this.gl;
    try {
      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_2D, d.tex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.activeTexture(gl.TEXTURE0);
    } catch {
      /* keep the old picture */
    }
  }

  /** draw a decal; call after the opaque scene. The quad sits a hair in front of its surface (polygon offset stops flicker). */
  drawDecal(d: Decal, model: Mat4, alpha = 1) {
    const dp = this.decalProg;
    if (!dp) return;
    const gl = this.gl;
    const mv = this.mv;
    const v = this.view;
    for (let c = 0; c < 4; c++) {
      for (let r = 0; r < 4; r++) {
        let s = 0;
        for (let k = 0; k < 4; k++) s += v[k * 4 + r] * model[c * 4 + k];
        mv[c * 4 + r] = s;
      }
    }
    gl.useProgram(dp.prog);
    gl.uniformMatrix4fv(dp.u.uMV, false, mv);
    gl.uniformMatrix4fv(dp.u.uP, false, this.proj);
    gl.uniform1i(dp.u.uTex, 3);
    gl.uniform1f(dp.u.uFog, this.atmo.fog);
    gl.uniform1f(dp.u.uAlpha, alpha);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, d.tex);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindBuffer(gl.ARRAY_BUFFER, d.pos);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    gl.enableVertexAttribArray(0);
    gl.bindBuffer(gl.ARRAY_BUFFER, d.uv);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 0, 0);
    gl.enableVertexAttribArray(1);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, d.idx);
    if (this.cull) {
      gl.disable(gl.CULL_FACE);
      this.cull = false;
    }
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(-2, -2);
    gl.drawElements(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0);
    gl.disable(gl.POLYGON_OFFSET_FILL);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
  }

  uploadMesh(positions: Float32Array, normals: Float32Array, indices: Uint16Array | Uint32Array): GpuMesh {
    const gl = this.gl;
    if (indices instanceof Uint32Array && !gl.getExtension("OES_element_index_uint")) {
      throw new Error("SHOBOT: 32-bit indices unsupported");
    }
    const mk = (target: number, data: ArrayBufferView) => {
      const b = gl.createBuffer();
      if (!b) throw new Error("SHOBOT: cannot create buffer");
      gl.bindBuffer(target, b);
      gl.bufferData(target, data, gl.STATIC_DRAW);
      return b;
    };
    const mesh: GpuMesh = {
      pos: mk(gl.ARRAY_BUFFER, positions),
      nor: mk(gl.ARRAY_BUFFER, normals),
      idx: mk(gl.ELEMENT_ARRAY_BUFFER, indices),
      count: indices.length,
      type: indices instanceof Uint32Array ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT,
    };
    this.meshes.push(mesh);
    return mesh;
  }

  begin() {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (this.realMain) {
      // realistic mode owns every pixel: opaque, cleared to the haze colour
      const c = fogDisplay(this.atmo);
      gl.clearColor(c[0], c[1], c[2], 1);
    } else {
      gl.clearColor(0, 0, 0, 0);
    }
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
  }

  private bindMesh(mesh: GpuMesh) {
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, mesh.pos);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    gl.enableVertexAttribArray(0);
    gl.bindBuffer(gl.ARRAY_BUFFER, mesh.nor);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0);
    gl.enableVertexAttribArray(1);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh.idx);
  }

  draw(mesh: GpuMesh, model: Mat4, mat: Material) {
    const gl = this.gl;
    const mv = this.mv;
    // mv = view * model
    const v = this.view;
    for (let c = 0; c < 4; c++) {
      for (let r = 0; r < 4; r++) {
        let s = 0;
        for (let k = 0; k < 4; k++) s += v[k * 4 + r] * model[c * 4 + k];
        mv[c * 4 + r] = s;
      }
    }
    const sign = normalMatrix(this.nm, mv);
    this.bindMesh(mesh);
    const fr = sign < 0 ? 1 : 2;
    if (fr !== this.front) {
      this.front = fr;
      gl.frontFace(sign < 0 ? gl.CW : gl.CCW);
    }

    // 1) outline (back faces, pushed out along the normal)
    if (this.outlineEnabled && mat.outline) {
      const o = this.outline;
      gl.useProgram(o.prog);
      gl.uniformMatrix4fv(o.u.uMV, false, mv);
      gl.uniformMatrix4fv(o.u.uP, false, this.proj);
      gl.uniformMatrix3fv(o.u.uNM, false, this.nm);
      gl.uniform1f(o.u.uThick, this.outlineThickness);
      gl.uniform3fv(o.u.uCol, this.outlineColor);
      gl.enable(gl.CULL_FACE);
      this.cull = true;
      gl.cullFace(gl.FRONT);
      this.cullMode = gl.FRONT;
      gl.drawElements(gl.TRIANGLES, mesh.count, mesh.type, 0);
    }

    // 2) surface
    const rm = this.realMain;
    if (rm) {
      gl.useProgram(rm.prog);
      if (this.mainStamp !== this.camStamp) {
        this.mainStamp = this.camStamp;
        gl.uniformMatrix4fv(rm.u.uP, false, this.proj);
        gl.uniformMatrix3fv(rm.u.uInvV, false, this.invV);
        gl.uniform3fv(rm.u.uEye, this.eye);
        gl.uniform1f(rm.u.uFol, this.foliage);
        gl.uniformMatrix3fv(rm.u.uIVv, false, this.invV);
        gl.uniform3fv(rm.u.uEyeV, this.eye);
        gl.uniform2f(rm.u.uWindV, this.wind[0], this.wind[1]);
        gl.uniform1f(rm.u.uTimeV, this.time);
        setAtmosphere(gl, rm.u, this.atmo, this.time);
        gl.uniform1i(rm.u.uTrk, 2);
        gl.uniform4f(rm.u.uTrkP, TrailMap.INV_SPAN, this.trail ? this.trail.cx : 0, this.trail ? this.trail.cz : 0, TrailMap.RADIUS);
        gl.uniform4fv(rm.u.uHoleA, this.holeA);
        gl.uniform1fv(rm.u.uHoleB, this.holeB);
        gl.uniform1f(rm.u.uHoleN, this.holeN);
        gl.uniform1i(rm.u.uMask, 1);
        gl.uniform1f(rm.u.uMaskHalf, this.maskHalf);
      }
      gl.uniform3f(rm.u.uSwayP, mat.sway ?? 0, mat.swayH ?? 4, mat.flut ?? 0);
      gl.uniform1f(rm.u.uTurf, mat.turf ?? 0);
      gl.uniform1f(rm.u.uSurf, mat.surf ?? 0);
      gl.uniform1f(rm.u.uTrail, this.trail ? mat.trail ?? (mat.turf ? 1 : 0) : 0);
      gl.uniformMatrix4fv(rm.u.uMV, false, mv);
      gl.uniformMatrix3fv(rm.u.uNM, false, this.nm);
      gl.uniform3fv(rm.u.uBase, mat.base);
      gl.uniform3fv(rm.u.uShade, mat.shade);
      gl.uniform3fv(rm.u.uEmit, mat.emissive);
      gl.uniform1f(rm.u.uSpec, mat.spec);
      gl.uniform1f(rm.u.uShine, mat.shine);
      // backface culling: closed solids (rocks, trunks, walls, planks, the buggy) never show their inner side, so the GPU can skip half
      // of their triangles; thin double-sided things (leaf cards, flat ribbons) opt out with `twoSided` / sway / flutter
      const wantCull = this.cullReal && !mat.twoSided && !mat.flut && !mat.sway;
      if (wantCull !== this.cull) {
        if (wantCull) gl.enable(gl.CULL_FACE);
        else gl.disable(gl.CULL_FACE);
        this.cull = wantCull;
      }
      if (wantCull && this.cullMode !== gl.BACK) {
        gl.cullFace(gl.BACK);
        this.cullMode = gl.BACK;
      }
      gl.drawElements(gl.TRIANGLES, mesh.count, mesh.type, 0);
      return;
    }
    const m = this.main;
    gl.useProgram(m.prog);
    if (this.mainStamp !== this.camStamp) {
      // these only change when the camera does: set them once per frame instead of per draw call
      this.mainStamp = this.camStamp;
      gl.uniformMatrix4fv(m.u.uP, false, this.proj);
      gl.uniform3fv(m.u.uLight, this.lightView);
      gl.uniform3fv(m.u.uFill, this.fillView);
    }
    gl.uniformMatrix4fv(m.u.uMV, false, mv);
    gl.uniformMatrix3fv(m.u.uNM, false, this.nm);
    gl.uniform3fv(m.u.uBase, mat.base);
    gl.uniform3fv(m.u.uShade, mat.shade);
    gl.uniform3fv(m.u.uRim, mat.rim);
    gl.uniform3fv(m.u.uEmit, mat.emissive);
    gl.uniform1f(m.u.uSpec, mat.spec);
    gl.uniform1f(m.u.uShine, mat.shine);
    // double-sided surface pass: thin parts (hands, ears, antennas) must not turn into outline-only silhouettes
    if (this.cull) {
      gl.disable(gl.CULL_FACE);
      this.cull = false;
    }
    gl.drawElements(gl.TRIANGLES, mesh.count, mesh.type, 0);
  }

  /** Soft additive-ish glow sprite at the origin of `model`. sizeWorld is the sprite diameter in world units. */
  drawGlow(model: Mat4, color: Vec3, sizeWorld: number, alpha: number) {
    const gl = this.gl;
    const mv = this.mv;
    const v = this.view;
    for (let c = 0; c < 4; c++) {
      for (let r = 0; r < 4; r++) {
        let s = 0;
        for (let k = 0; k < 4; k++) s += v[k * 4 + r] * model[c * 4 + k];
        mv[c * 4 + r] = s;
      }
    }
    // perspective-correct point size in device pixels
    const dist = -mv[14] || 1;
    const pxPerUnit = (this.proj[5] * 0.5 * this.height * this.dpr) / dist;
    const size = Math.min(this.maxPoint, Math.max(2, sizeWorld * pxPerUnit));
    const g = this.glow;
    gl.useProgram(g.prog);
    gl.disableVertexAttribArray(1);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.dot);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    gl.uniformMatrix4fv(g.u.uMV, false, mv);
    gl.uniformMatrix4fv(g.u.uP, false, this.proj);
    gl.uniform1f(g.u.uSize, size);
    gl.uniform3fv(g.u.uCol, color);
    gl.uniform1f(g.u.uAlpha, alpha);
    gl.drawArrays(gl.POINTS, 0, 1);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.enableVertexAttribArray(1);
  }

  dispose() {
    const gl = this.gl;
    this.canvas.removeEventListener("webglcontextlost", this.onLost, false);
    if (!this.lost) {
      for (const m of this.meshes) {
        gl.deleteBuffer(m.pos);
        gl.deleteBuffer(m.nor);
        gl.deleteBuffer(m.idx);
      }
      gl.deleteBuffer(this.dot);
      for (const d of this.decals) {
        gl.deleteTexture(d.tex);
        gl.deleteBuffer(d.pos);
        gl.deleteBuffer(d.uv);
        gl.deleteBuffer(d.idx);
      }
      if (this.decalProg) gl.deleteProgram(this.decalProg.prog);
      if (this.glowBuf) gl.deleteBuffer(this.glowBuf);
      if (this.rainBuf) gl.deleteBuffer(this.rainBuf);
      gl.deleteProgram(this.glowB.prog);
      if (this.flameP) gl.deleteProgram(this.flameP.prog);
      if (this.flameBuf) gl.deleteBuffer(this.flameBuf);
      if (this.spriteP) gl.deleteProgram(this.spriteP.prog);
      if (this.spriteBuf) gl.deleteBuffer(this.spriteBuf);
      for (const sp of this.sprites) gl.deleteTexture(sp.tex);
      if (this.quad) gl.deleteBuffer(this.quad);
      if (this.shadowTex) gl.deleteTexture(this.shadowTex);
      if (this.shadowFbo) gl.deleteFramebuffer(this.shadowFbo);
      if (this.shadowPass) gl.deleteProgram(this.shadowPass.prog);
      if (this.ground) gl.deleteProgram(this.ground.prog);
      if (this.realMain) gl.deleteProgram(this.realMain.prog);
      gl.deleteProgram(this.main.prog);
      gl.deleteProgram(this.outline.prog);
      gl.deleteProgram(this.glow.prog);
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    }
    this.meshes = [];
    this.decals = [];
  }
}

