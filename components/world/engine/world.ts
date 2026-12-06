/**
 * SHOBOT's drivable About world: a small floating toy island you explore in a buggy driven by SHOBOT.
 * Own scene, physics and loop on top of the same zero-dependency WebGL engine as the mascot.
 * Drive into the glowing stations to read each chapter of the About page.
 */
import { parseGLB } from "../../shobot/engine/glb";
import { loadSmdl, type Smdl, type SmdlGroup } from "./smodel";
import { Renderer, type GpuMesh, type Material } from "../../shobot/engine/renderer";
import { Nature, setLiteShaders } from "../../shobot/engine/nature";
import { TrailMap } from "../../shobot/engine/trail";
import { Rig } from "../../shobot/engine/rig";
import { THEMES, buildTheme, hexToVec, type BuiltTheme } from "../../shobot/engine/theme";
import { C, deriveMouth, newPose, type Pose } from "../../shobot/engine/pose";
import { composePose, type ClipCtx } from "../../shobot/engine/behaviors";
import { clamp, damp, fromTRS, mat4, multiply, rotEuler, mat3, type Mat4, type Vec3 } from "../../shobot/engine/math";
import { createAudio, type BumpKind } from "./audio";
import {
  CAR, Terrain, RiverChannel, BANK_OUT, RIVER_DEPTH, bankProfile, bridgeProfile, UNDER_CLEAR, UNDER_MARGIN, basinR, basinFrac, newCar, stepCar as stepCarPhysics, carCircle, carVsCircle, carVsProp, carImpulse, carInvMass, carPointVel,
  PROP_DEFS, blastProp, newProp, resetProp, stepProp, supportFor, propPair, propVsCircle, type Prop, type PropEvent, type PropKind,
} from "./physics";
import { ISLAND_R, PLAY_R, ROADS, ZONES, ZONE_R, roadClearance, roadNearest, straightenRoads, zonePos, type V2, type WorldPose, type ZoneDef } from "./layout";
import { paintMask, MASK_HALF, MASK_SIZE } from "./mask";
import { birch, boulders, flowers, lump, oak, palm, reeds, spruce, poplar, bush, type Part, type Rnd, type Tree } from "./flora";
import { BOARD_H, BOARD_PIC_H, paintBoard, type BoardContent } from "./boards";
import { SCREEN_H, SCREEN_TEX, SCREEN_W, THUMB_H, THUMB_TEX, paintArrow, paintThumbRing, paintWorkBeam, paintWorkScreen, paintWorkThumb, type WorkInfo } from "./workboard";
import type { Decal, Sprite } from "../../shobot/engine/renderer";
import { barn, barrel, bench, campfire, logSeat, fallenLog, fence, hayBale, lampPost, LAMP_GLOW_Y, lanternBox, lighthouse, lilies, lounger, paleBlock, pier, rowboat, signpost, stoneWall, stump, tent, umbrella } from "./props";
import {
  MeshBuilder, cylinder, disc, fixWinding, lathe, place, plane, ring, roundedBox, sphere, torus, transformMesh,
  type MeshData,
} from "./geometry";

// ---------------------------------------------------------------------------------------------------------------
// public API

export { ZONES };
export type { ZoneDef, WorldPose };

export interface WorldFrameInfo {
  speed: number;
  /** direction (radians, 0 = up the screen, clockwise) to the nearest unvisited station, or null */
  arrow: number | null;
  distance: number;
  /** 0 = broad daylight, 1 = deep night (smooth through dusk and dawn) */
  night: number;
  phase: "morning" | "afternoon" | "evening" | "night";
  /** clock hour 0..24 (6 = sunrise, 12 = noon, 18 = evening, 0 = midnight) */
  hour: number;
  /** golden stars collected, how many there are, and the latest cheer (a new toastSeq means a new message) */
  stars: number;
  starsTotal: number;
  toast: string;
  toastSeq: number;
}

export interface WorldOptions {
  canvas: HTMLCanvasElement;
  labels: HTMLElement;
  modelUrl: string;
  themeIndex: number;
  reducedMotion: boolean;
  /** start with sound muted (the UI remembers the visitor's choice) */
  muted?: boolean;
  onZone: (index: number | null) => void;
  onVisited: (visited: boolean[]) => void;
  onFrame?: (info: WorldFrameInfo) => void;
  onReady?: () => void;
  onFail?: () => void;
  /** lettering for the six station signs, in station order (blank signs if omitted) */
  boards?: BoardContent[];
  /** the projects shown as exhibits on the works stage (title + colour), and the click / Enter callback with the project index */
  works?: WorkInfo[];
  onWork?: (index: number | null) => void;
}

export interface MapFeatures {
  /** x, z, canopy radius, kind (0 oak, 1 spruce, 2 blossom, 3 birch/poplar) */
  trees: [number, number, number, number][];
  houses: [number, number, number][];
  ponds: { x: number; z: number; r: number }[];
}

export interface WorldInstance {
  setAxis(throttle: number, steer: number): void;
  setBoost(on: boolean): void;
  /** hold the handbrake (drift) from touch controls */
  setHandbrake(on: boolean): void;
  jump(): void;
  respawn(): void;
  teleport(zone: number): void;
  /** current position / heading of the buggy (cheap; call every frame for the map) */
  getPose(): WorldPose;
  /** trees, houses and ponds, for painting the map */
  getFeatures(): MapFeatures;
  /** jump the day/night clock (seconds into the cycle); the world runs its own clock, this is for tests */
  setClock(seconds: number): void;
  /** hold the horn */
  horn(on: boolean): void;
  setMuted(muted: boolean): void;
  /** start audio from a user gesture (also happens automatically on the first key press or tap) */
  unlockAudio(): void;
  setTheme(index: number): void;
  /** the exhibit under a screen point (CSS px relative to the canvas), or -1; `open` also fires onWork for it */
  pickWork(x: number, y: number, open?: boolean): number;
  /** open the exhibit the buggy is parked beside (Enter key); returns false if none is near */
  openNearWork(): boolean;
  dispose(): void;
}

// ---------------------------------------------------------------------------------------------------------------
// helpers

function mulberry32(a: number) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const mix = (a: Vec3, b: Vec3, t: number): Vec3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const PLUM: Vec3 = [0.3, 0.24, 0.42];
const SKY: Vec3 = [0.9, 0.95, 1];

/** set once per world: true while the realistic renderer is active */
let REAL = false;
/** the toy-pastel palette mapped to natural colours (used only in realistic mode) */
const NAT: Record<string, string> = {
  "#a6cf92": "#3a5722", "#f3e6c9": "#d6c298", "#6f6b78": "#4a4947", "#fff6e2": "#d9d4c4", "#ffe7b0": "#a89c86",
  "#fff8e6": "#cfc7b3", "#fff8ea": "#cfc8b8", "#4a4553": "#3b3a3f", "#fff4df": "#e8e1d0",
  "#a8714b": "#5a4130", "#7bc58c": "#466f2e", "#5fb384": "#395f29", "#4f9e78": "#2c5236", "#f6a9bd": "#c98a9b",
  "#6ebd86": "#3d6a2a", "#bdb6c9": "#8c8982", "#a39cb2": "#6e6c68",
  "#ff8fab": "#d6577a", "#ffd166": "#e8b923", "#ffffff": "#ece8dc", "#b79cff": "#8a6fc4",
  "#f8e8d0": "#e6d8bf", "#f4bdb4": "#d9a79b", "#bde3d5": "#a9c4b5",
  "#e2703a": "#9c4a30", "#78a6da": "#4f6b8c", "#a98bd8": "#6b5a8a",
  "#9ad7f2": "#6f95a8", "#8a5a44": "#5e3f2e", "#3d3946": "#35343a",
  "#f6ead4": "#e2d6bd", "#e9c9a2": "#c9ab84", "#d9654a": "#8c3f2c",
  "#ffcf5d": "#d9a62e", "#f2976c": "#d9622f", "#fff1dc": "#e9e1d0", "#2b2930": "#1c1c1f", "#f6a8a0": "#b9b9c0",
};
/** blend a hex colour towards a neutral grey-brown (keeps station colours recognisable but natural) */
function soften(hex: string, k: number): string {
  const b = hexToVec(hex);
  const g: Vec3 = [0.52, 0.5, 0.45];
  const m = mix(b, g, k);
  return "#" + m.map((v) => Math.round(clamp(v, 0, 1) * 255).toString(16).padStart(2, "0")).join("");
}

/** every glowing material (lamps, windows, headlights, pads): at night their emission is turned up */
let GLOW_REG: { m: Material; day: Vec3 }[] = [];

function mat(hex: string, o: { spec?: number; shine?: number; emissive?: number; shade?: number; keepSpec?: boolean } = {}): Material {
  const m = matRaw(hex, o);
  if (o.emissive) GLOW_REG.push({ m, day: [m.emissive[0], m.emissive[1], m.emissive[2]] });
  return m;
}

function matRaw(hex: string, o: { spec?: number; shine?: number; emissive?: number; shade?: number; keepSpec?: boolean } = {}): Material {
  const b = hexToVec(REAL ? NAT[hex.toLowerCase()] ?? hex : hex);
  return {
    base: b,
    shade: REAL ? b : (mix(b, PLUM, o.shade ?? 0.38).map((v) => v * 0.92) as Vec3),
    rim: mix(b, SKY, 0.6),
    emissive: o.emissive ? [b[0] * o.emissive, b[1] * o.emissive, b[2] * o.emissive] : [0, 0, 0],
    spec: (o.spec ?? 0.35) * (REAL && !o.keepSpec ? 0.45 : 1),
    shine: o.shine ?? 48,
    outline: false,
  };
}

const TRS = (x: number, y: number, z: number, pitch = 0, yaw = 0, roll = 0, sx = 1, sy = sx, sz = sx): Mat4 => {
  const m = mat4();
  const r = mat3();
  rotEuler(r, pitch, yaw, roll);
  return fromTRS(m, [x, y, z], r, [sx, sy, sz]);
};

interface StaticGroup {
  mat: Material;
  meshes: GpuMesh[];
  casts: boolean;
  /** 0 = ground decals (drawn before the soft shadow), 1 = standing props */
  layer: 0 | 1;
  /** world-space bounds: minX, maxX, minY, maxY, minZ, maxZ (props are baked per 24-unit cell so they can be culled) */
  box: [number, number, number, number, number, number];
  /** per-frame visibility results */
  vis: boolean;
  shadowVis: boolean;
}

interface Circle {
  /** part of a ramp: ignored while the buggy is driving on that ramp */
  ramp?: boolean;
  /** a bridge rail: ignored while the buggy is below the deck (in the river) */
  deck?: boolean;
  /** deck height above this spot (for deck / uw circles) */
  dh?: number;
  /** a wall under a bridge: only exists for a buggy below the deck (the bank / bed rising into the planks) */
  uw?: boolean;
  x: number;
  z: number;
  r: number;
  h: number;
}

interface ToyPart { mesh: GpuMesh; mat: Material; cast: boolean }
interface Toy {
  p: Prop;
  mat: Material;
  mesh: GpuMesh;
  /** mesh-space height of the rotation pivot (the prop's centre) and mesh scale */
  pivotY: number;
  scale: number;
  vis: boolean;
  shadowVis: boolean;
  /** more meshes drawn with the same matrix (a lamp's glass, a bench's iron feet) */
  extra?: ToyPart[];
  /** a night-time glow that sits at this mesh-space height and follows the prop when it falls over */
  glowY?: number;
}

// ---------------------------------------------------------------------------------------------------------------

export async function createWorld(opts: WorldOptions): Promise<WorldInstance> {
  const { canvas, labels } = opts;

  const res = await fetch(opts.modelUrl);
  if (!res.ok) throw new Error("world: model download failed");
  const gltf = parseGLB(await res.arrayBuffer());
  // the real 3D car and cottage (compact baked models); if they cannot be fetched the procedural buggy and houses are used
  const modelBase = opts.modelUrl.replace(/[^/]*$/, "");
  const [carModel, cottageModel] = await Promise.all([
    loadSmdl(modelBase + "shobot-car.smdl").catch(() => null as Smdl | null),
    loadSmdl(modelBase + "cottage.smdl").catch(() => null as Smdl | null),
  ]);

  // phones, tablets and weak laptops get the "lite" tier: lower render scale, smaller shadow map, cheaper surface noise, a thinner meadow.
  // (?q=low / ?q=high in the address bar forces a tier, for testing)
  const qForce = typeof location !== "undefined" ? new URLSearchParams(location.search).get("q") : null;
  const nav = navigator as Navigator & { deviceMemory?: number };
  const coarse = typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
  const lite =
    qForce === "low" ? true : qForce === "high" ? false : coarse || (nav.deviceMemory ?? 8) <= 4 || (nav.hardwareConcurrency ?? 8) <= 4;
  setLiteShaders(lite);
  const renderer = new Renderer(canvas, {
    shadowRes: lite ? 384 : 512,
    shadowHalf: 15,
    // sharp high-DPI screens do not need multisampling (and phones cannot afford it)
    antialias: !lite && (window.devicePixelRatio || 1) < 1.5,
    powerPreference: "high-performance",
    lite,
  });
  renderer.farPlane = 300;
  // the explosion and lightning pictures (cut out of the reference photos); drawn as billboards once they have loaded
  let sprBoom: Sprite | null = null, sprSmoke: Sprite | null = null, sprBolt: Sprite | null = null;
  const loadSprite = (url: string, premult: boolean, set: (s: Sprite | null) => void) => {
    if (typeof Image === "undefined") return;
    const im = new Image();
    im.onload = () => { if (!disposed) set(renderer.createSprite(im, premult)); };
    im.src = url;
  };
  loadSprite("/fx/boom_full.webp", true, (v) => { sprBoom = v; });
  loadSprite("/fx/boom_smoke.webp", true, (v) => { sprSmoke = v; });
  loadSprite("/fx/bolt.webp", false, (v) => { sprBolt = v; });
  renderer.shadowSoft = 1.2;
  renderer.aoRadius = [2.1, 2.7];
  renderer.shadowDir = [-0.42, 0.14];
  // realistic look: linear-light shading, haze, filmic tones, swaying grass and real water (falls back to the toy look if the GPU refuses)
  let nature: Nature | null = null;
  const real = renderer.enableRealistic(true);
  if (real) {
    try {
      nature = new Nature(renderer);
      renderer.trail = new TrailMap(renderer.gl);
      renderer.trail.uploadEvery = lite ? 4 : 1;
    } catch (e) {
      if (typeof console !== "undefined") console.warn("world: grass/water unavailable, using the toy look.", e);
      renderer.enableRealistic(false);
    }
  }
  const useReal = nature !== null;
  REAL = useReal;
  GLOW_REG = [];
  if (useReal) {
    const A = renderer.atmo;
    const sl = Math.hypot(0.55, 1, 0.35);
    A.sun = [0.55 / sl, 1 / sl, 0.35 / sl];
    renderer.lightDir = [A.sun[0], A.sun[1], A.sun[2]];
    renderer.shadowDir = [-0.55, -0.35];
    renderer.shadowSoft = 1.5;
  }
  const rig = new Rig(gltf, renderer, 34);
  let theme: BuiltTheme = buildTheme(THEMES[opts.themeIndex % THEMES.length]);

  // ------------------------------------------------------------------------------------------------ static scene
  const groups: StaticGroup[] = [];
  const builders = new Map<string, { b: MeshBuilder; mat: Material; casts: boolean; layer: 0 | 1 }>();
  const CELL = 28;
  const extentOf = (mesh: MeshData) => {
    let m = 0;
    for (let i = 0; i < mesh.pos.length; i++) {
      const v = Math.abs(mesh.pos[i]);
      if (v > m) m = v;
    }
    return m;
  };
  const part = (baseKey: string, m: Material, casts: boolean, layer: 0 | 1, mesh: MeshData, xf?: Mat4) => {
    // small props are grouped by where they stand, so whole cells can be skipped when they are off screen
    const key = xf && extentOf(mesh) < 9 ? `${baseKey}|${Math.floor((xf[12] + 130) / CELL)}|${Math.floor((xf[14] + 130) / CELL)}` : baseKey;
    let e = builders.get(key);
    if (!e) {
      e = { b: new MeshBuilder(), mat: m, casts, layer };
      builders.set(key, e);
    }
    e.b.add(mesh, xf);
  };

  const colliders: Circle[] = [];
  const rand = mulberry32(2026);
  const zones = ZONES.map((z) => ({ def: z, pos: zonePos(z) }));
  const distToZone = (x: number, z: number) => Math.min(...zones.map((q) => Math.hypot(q.pos[0] - x, q.pos[1] - z)));

  // island: sand rim, grass top, earth underside (toy) / a wide beach sloping into a real sea (realistic)
  const WATER_Y = -0.5;
  const R0 = ISLAND_R - 3.4;
  const bedY = (r: number) => {
    // offsets from the edge of the turf: dry sand, damp sand, waterline at +9.5, then the sea floor
    const K: [number, number][] = [[-0.2, 0], [2, -0.06], [5, -0.2], [8, -0.42], [9.5, -0.5], [12, -0.9], [16, -1.5], [22, -2.4], [60, -4.4], [350, -4.5]];
    const o = r - R0;
    if (o <= K[0][0]) return 0;
    for (let i = 1; i < K.length; i++) {
      if (o <= K[i][0]) {
        const t = (o - K[i - 1][0]) / (K[i][0] - K[i - 1][0]);
        return K[i - 1][1] + (K[i][1] - K[i - 1][1]) * t;
      }
    }
    return K[K.length - 1][1];
  };
  if (!useReal) {
    part("earth", mat("#c19a73", { spec: 0.1 }), false, 0, cylinder(ISLAND_R, 36, 22, 72), TRS(0, -12, 0));
    part("earth2", mat("#a9805c", { spec: 0.1 }), false, 0, cylinder(36, 18, 20, 48), TRS(0, -32, 0));
    part("sand", mat("#f3e6c9", { spec: 0.1, shade: 0.2 }), false, 0, cylinder(ISLAND_R, ISLAND_R, 1, 72), TRS(0, -0.5, 0));
    part("grass", mat("#a6cf92", { spec: 0.08, shade: 0.3 }), false, 0, disc(ISLAND_R - 3.4, 72), TRS(0, 0.03, 0));
  } else if (nature) {
    const turfM = mat("#a6cf92", { spec: 0.04 });
    turfM.turf = 1;
    part("grass", turfM, false, 0, disc(R0, 128), TRS(0, 0.03, 0));
    const band = (r0: number, r1: number, step: number): [number, number][] => {
      const o: [number, number][] = [];
      for (let r = r0; r < r1 - 1e-6; r += step) o.push([r, bedY(r)]);
      o.push([r1, bedY(r1)]);
      return o;
    };
    // dry sand, damp sand at the waterline, then the sea floor
    part("sandDry", Object.assign(mat("#f3e6c9", { spec: 0.04 }), { trail: 1 }), false, 0, lathe(band(R0 - 0.2, R0 + 4.5, 0.9), 200));
    part("sandWet", Object.assign(mat("#b3a07a", { spec: 0.14 }), { trail: 1 }), false, 0, lathe(band(R0 + 4.5, R0 + 9.2, 0.6), 200));
    part("seaBed", mat("#8d8160", { spec: 0.04 }), false, 0, lathe([...band(R0 + 9.2, R0 + 22, 2.4), [R0 + 60, bedY(R0 + 60)], [R0 + 160, bedY(R0 + 160)], [R0 + 350, bedY(R0 + 350)]], 200));
    // the sea: depth runs from 0 at the waterline to 4+ in the open water (it drives colour, foam and transparency)
    const rr = [7, 8.5, 10, 12, 14, 16, 19, 22, 26, 31, 37, 44, 52, 62, 74, 90, 110, 140, 200, 350].map((o) => R0 + o); // fine rings: the swell lifts the vertices
    const N = 200;
    const wp = new Float32Array(rr.length * (N + 1) * 3);
    const wd = new Float32Array(rr.length * (N + 1));
    const wf = new Float32Array(rr.length * (N + 1)).fill(1);
    const wi: number[] = [];
    for (let j = 0; j <= N; j++) {
      const th = (j / N) * Math.PI * 2;
      for (let i = 0; i < rr.length; i++) {
        const k = j * rr.length + i;
        wp[k * 3] = Math.cos(th) * rr[i];
        wp[k * 3 + 1] = WATER_Y;
        wp[k * 3 + 2] = Math.sin(th) * rr[i];
        wd[k] = WATER_Y - bedY(rr[i]);
      }
    }
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < rr.length - 1; i++) {
        const a = j * rr.length + i;
        const b = a + rr.length;
        wi.push(a, a + 1, b, a + 1, b + 1, b);
      }
    }
    const wIdx = new Uint16Array(wi);
    nature.addWater(wp, wd, wf, wIdx, true);
  }

  // ---------------------------------------------------------------------------------------------- roads
  // real country roads: smooth winding ribbons with a gravel shoulder, painted edge lines and a dashed centre line
  const roadMat = Object.assign(mat("#6f6b78", { spec: 0.15, shade: 0.3 }), { trail: 2 });
  const shoulderMat = Object.assign(mat(REAL ? "#7a6e55" : "#d9c9a6", { spec: 0.04, shade: 0.2 }), { trail: 1 });
  const lineMat = mat("#fff6e2", { spec: 0.1, shade: 0.1 });
  const tangentAt = (p: V2[], i: number, closed: boolean): V2 => {
    const n = p.length;
    const a = closed ? p[(i - 1 + n) % n] : p[Math.max(0, i - 1)];
    const b = closed ? p[(i + 1) % n] : p[Math.min(n - 1, i + 1)];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
  };
  /** a flat ribbon along the centre line, `off` to the side, `w` wide, at height y */
  const ribbon = (pts: V2[], closed: boolean, w: number, off: number, y: number): MeshData => {
    const n = pts.length;
    const pos: number[] = [], nor: number[] = [], idx: number[] = [];
    for (let i = 0; i < n; i++) {
      const t = tangentAt(pts, i, closed);
      const nx = -t[1], nz = t[0];
      pos.push(pts[i][0] + nx * (off + w / 2), y, pts[i][1] + nz * (off + w / 2), pts[i][0] + nx * (off - w / 2), y, pts[i][1] + nz * (off - w / 2));
      nor.push(0, 1, 0, 0, 1, 0);
    }
    const segs = closed ? n : n - 1;
    for (let i = 0; i < segs; i++) {
      const a = i * 2, b = ((i + 1) % n) * 2;
      idx.push(a, a + 1, b, a + 1, b + 1, b);
    }
    const m = { pos, nor, idx };
    fixWinding(m);
    return m;
  };
  /** dashes of length `on` every `period` along the centre line */
  const dashes = (pts: V2[], closed: boolean, w: number, on: number, period: number, y: number): MeshData => {
    const n = pts.length;
    const cum: number[] = [0];
    const lim = closed ? n : n - 1;
    for (let i = 0; i < lim; i++) {
      const a = pts[i], b = pts[(i + 1) % n];
      cum.push(cum[i] + Math.hypot(b[0] - a[0], b[1] - a[1]));
    }
    const total = cum[cum.length - 1];
    const sample = (s: number): [number, number, number, number] => {
      let i = 0;
      while (i < lim - 1 && cum[i + 1] < s) i++;
      const a = pts[i], b = pts[(i + 1) % n];
      const l = cum[i + 1] - cum[i] || 1;
      const t = Math.max(0, Math.min(1, (s - cum[i]) / l));
      const dx = (b[0] - a[0]) / l, dz = (b[1] - a[1]) / l;
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, -dz, dx];
    };
    const pos: number[] = [], nor: number[] = [], idx: number[] = [];
    for (let s0 = period * 0.3; s0 + on < total; s0 += period) {
      const base = pos.length / 3;
      for (let k = 0; k < 3; k++) {
        const [x, z, nx, nz] = sample(s0 + (on * k) / 2);
        pos.push(x + nx * (w / 2), y, z + nz * (w / 2), x - nx * (w / 2), y, z - nz * (w / 2));
        nor.push(0, 1, 0, 0, 1, 0);
      }
      for (let k = 0; k < 2; k++) {
        const a = base + k * 2, b = a + 2;
        idx.push(a, a + 1, b, a + 1, b + 1, b);
      }
    }
    const m = { pos, nor, idx };
    fixWinding(m);
    return m;
  };
  /** the road meshes are made after the river is known (the roads are cut where the water runs: the bridges carry the traffic) */
  const densify = (pts: V2[], closed: boolean, step: number): V2[] => {
    const out: V2[] = [];
    const n = pts.length;
    const lim = closed ? n : n - 1;
    for (let i = 0; i < lim; i++) {
      const a = pts[i], b = pts[(i + 1) % n];
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const k = Math.max(1, Math.round(l / step));
      for (let j = 0; j < k; j++) out.push([a[0] + ((b[0] - a[0]) * j) / k, a[1] + ((b[1] - a[1]) * j) / k]);
    }
    if (!closed) out.push(pts[n - 1]);
    return out;
  };
  /** drop the triangles of a mesh whose centre satisfies `cut` */
  const cutMesh = (m: MeshData, cut: (x: number, z: number) => boolean): MeshData => {
    const idx: number[] = [];
    for (let i = 0; i < m.idx.length; i += 3) {
      const a = m.idx[i] * 3, b = m.idx[i + 1] * 3, c = m.idx[i + 2] * 3;
      const x = (m.pos[a] + m.pos[b] + m.pos[c]) / 3, z = (m.pos[a + 2] + m.pos[b + 2] + m.pos[c + 2]) / 3;
      if (!cut(x, z)) idx.push(m.idx[i], m.idx[i + 1], m.idx[i + 2]);
    }
    return { pos: m.pos, nor: m.nor, idx };
  };
  let roadWaterGap: (x: number, z: number) => number = () => 1e9;
  let roadBridgeN = 0; // the first roadBridgeN entries of bridgeDefs carry a road (the last one is the plaza footbridge)
  /** true where the road must be cut: under a bridge deck, or in the river anywhere else (never under the sloping ends of a bridge, so the tarmac runs right up to the planks) */
  const roadCutAt = (x: number, z: number, thr: number): boolean => {
    for (let i = 0; i < roadBridgeN; i++) {
      const bd = bridgeDefs[i];
      const sy = Math.sin(bd.yaw), cy = Math.cos(bd.yaw);
      const u = Math.abs((x - bd.x) * sy + (z - bd.z) * cy), v = Math.abs((x - bd.x) * cy - (z - bd.z) * sy);
      if (v > bd.width / 2 + 3) continue;
      if (u < bd.span / 2) return true;
      if (u < bd.span / 2 + bd.ramp + 1.5) return false;
    }
    return roadWaterGap(x, z) < thr;
  };
  const buildRoads = () => {
    const cut = (x: number, z: number) => roadCutAt(x, z, 0.9);
    ROADS.forEach((rd, ri) => {
      const key = "r" + ri;
      const pts = densify(rd.pts, rd.closed, 0.8);
      part("shoulder" + key, shoulderMat, false, 0, cutMesh(ribbon(pts, rd.closed, rd.width + 1.6, 0, 0.045), cut));
      part("road" + key, roadMat, false, 0, cutMesh(ribbon(pts, rd.closed, rd.width, 0, 0.07), cut));
      if (rd.closed) {
        for (const sd of [-1, 1]) part("edge" + key + sd, lineMat, false, 0, cutMesh(ribbon(pts, rd.closed, 0.16, sd * (rd.width / 2 - 0.4), 0.085), cut));
      }
      part("dash" + key, lineMat, false, 0, cutMesh(dashes(rd.pts, rd.closed, 0.22, 1.8, 4.6, 0.09), (x, z) => roadCutAt(x, z, 1.2)));
    });
  };

  // start pad: a small roundabout in the same tarmac as the lanes that run into it, ringed by the same sandy shoulder
  part("padshoulder", shoulderMat, false, 0, ring(6.0, 7.5, 48), TRS(0, 0.05, 0));
  part("pad", roadMat, false, 0, disc(6.5, 48), TRS(0, 0.1, 0));
  part("padring", lineMat, false, 0, ring(5.55, 5.75, 64), TRS(0, 0.12, 0));
  part("padhub", mat(REAL ? "#8a8696" : "#a9a5b6", { spec: 0.15, shade: 0.2 }), false, 0, disc(2.2, 32), TRS(0, 0.115, 0));
  part("padhubring", lineMat, false, 0, ring(2.2, 2.38, 48), TRS(0, 0.125, 0));
  // station platforms
  for (const q of zones) {
    const c = hexToVec(q.def.color);
    const hex = useReal ? soften(q.def.color, 0.45) : q.def.color;
    part("pf-" + q.def.id, mat(hex, { spec: 0.3, shade: 0.25, emissive: 0.12 }), false, 0, disc(ZONE_R - 0.4, 48), TRS(q.pos[0], 0.11, q.pos[1]));
    part("pfr-" + q.def.id, mat("#fff8ea", { spec: 0.3, shade: 0.1 }), false, 0, ring(ZONE_R - 0.4, ZONE_R + 0.15, 48), TRS(q.pos[0], 0.13, q.pos[1]));
    void c;
  }

  // station signs: a board on two posts, set beside the road (never on it) and facing its platform, with a solid wall under the board
  const postMat = mat("#4a4553", { spec: 0.4 });
  const cream = mat("#fff4df", { spec: 0.45 });
  interface SignSpot { x: number; z: number; yaw: number }
  const signs: SignSpot[] = [];
  for (const q of zones) {
    const cx = q.pos[0], cz = q.pos[1];
    let best: SignSpot | null = null;
    let bestScore = 1e9;
    for (let ring = 0; ring < 3; ring++) {
      const D = 10.4 + ring * 1.8;
      for (let k = 0; k < 24; k++) {
        const a = -Math.PI / 2 + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * (Math.PI / 12); // fan out from due north
        const sx = cx + Math.cos(a) * D, sz = cz + Math.sin(a) * D;
        if (Math.hypot(sx, sz) > PLAY_R - 7) continue;
        const yaw = Math.atan2(cx - sx, cz - sz);
        const tx = Math.cos(yaw), tz = -Math.sin(yaw);
        // the whole board (and the buggy's room around it) must be off the tarmac
        let clear = 1e9;
        for (const o of [-3.6, -1.8, 0, 1.8, 3.6]) clear = Math.min(clear, roadClearance(sx + tx * o, sz + tz * o));
        clear = Math.min(clear, roadClearance(sx - Math.sin(yaw) * 1.6, sz - Math.cos(yaw) * 1.6), roadClearance(sx + Math.sin(yaw) * 1.6, sz + Math.cos(yaw) * 1.6));
        if (clear < 3.2) continue;
        // keep clear of the other platforms, ponds and the lake
        if (zones.some((o) => o !== q && Math.hypot(o.pos[0] - sx, o.pos[1] - sz) < 12)) continue;
        if (Math.hypot(sx, sz) < 16) continue;
        const score = ring * 3 + Math.abs(Math.ceil(k / 2)) * 0.4 - Math.min(clear, 6) * 0.05;
        if (score < bestScore) {
          bestScore = score;
          best = { x: sx, z: sz, yaw };
        }
      }
      if (best) break;
    }
    if (!best) best = { x: cx, z: cz - 10.4, yaw: 0 };
    signs.push(best);
    const { x, z, yaw } = best;
    const nx = Math.sin(yaw), nz = Math.cos(yaw), tx = Math.cos(yaw), tz = -Math.sin(yaw);
    const boardM = mat(useReal ? soften(q.def.color, 0.2) : q.def.color, { spec: 0.6, shine: 70, shade: 0.3 });
    part("sb-" + q.def.id, boardM, true, 1, roundedBox(6.4, 3.0, 0.5, 0.24), TRS(x, 3.55, z, 0, yaw));
    for (const side of [1, -1]) {
      part("sbi-" + q.def.id, cream, true, 1, roundedBox(5.6, 2.2, 0.12, 0.08), TRS(x + nx * 0.28 * side, 3.55, z + nz * 0.28 * side, 0, yaw));
    }
    for (const s of [-1, 1]) {
      const px = x + tx * 2.7 * s, pz = z + tz * 2.7 * s;
      part("post", postMat, true, 1, cylinder(0.22, 0.28, 3.4, 12), TRS(px, 1.7, pz));
      part("post", postMat, true, 1, sphere(0.34, 10, 8), TRS(px, 3.4, pz));
    }
    // solid along the whole board, so the buggy cannot slip under it
    for (const o of [-2.7, -1.35, 0, 1.35, 2.7]) colliders.push({ x: x + tx * o, z: z + tz * o, r: 0.7, h: 4 });
  }

  // lettering on both faces of every sign (a textured quad a hair in front of the cream panel)
  const boardQuads: { d: Decal; x: number; z: number; front: Mat4; back: Mat4 }[] = [];
  if (opts.boards) {
    const BW = 5.3, BHt = (BW * BOARD_PIC_H) / 1024;
    zones.forEach((q, i) => {
      const c = opts.boards?.[i];
      if (!c) return;
      const d = renderer.createDecal(paintBoard(c, q.def.color), BOARD_PIC_H / BOARD_H);
      if (!d) return;
      const { x, z, yaw } = signs[i];
      const nx = Math.sin(yaw) * 0.345, nz = Math.cos(yaw) * 0.345;
      boardQuads.push({ d, x, z, front: TRS(x + nx, 3.55, z + nz, 0, yaw, 0, BW, BHt, 1), back: TRS(x - nx, 3.55, z - nz, 0, yaw + Math.PI, 0, BW, BHt, 1) });
    });
  }
  const drawBoards = () => {
    for (const b of boardQuads) {
      const dx = b.x - camX, dz = b.z - camZ;
      if (dx * dx + dz * dz > 11000 || !renderer.boxVisible(b.x - 3.3, b.x + 3.3, 1.8, 5.4, b.z - 0.6, b.z + 0.6)) continue;
      renderer.drawDecal(b.d, b.front);
      renderer.drawDecal(b.d, b.back);
    }
  };

  // ---------------------------------------------------------------------------------------------- scenery helpers
  const taken: { x: number; z: number; r: number }[] = [];
  /** the run-up and landing strip of each jump (see "jump sites"): nothing is planted or stood in them */
  const jumpLanes: { x: number; z: number; yaw: number; len: number; hw: number }[] = [];
  const inLane = (x: number, z: number, r: number) =>
    jumpLanes.some((q) => {
      const dx = x - q.x, dz = z - q.z;
      return Math.abs(dx * Math.sin(q.yaw) + dz * Math.cos(q.yaw)) < q.len / 2 + r && Math.abs(dx * Math.cos(q.yaw) - dz * Math.sin(q.yaw)) < q.hw + r;
    });
  for (const sg of signs) {
    taken.push({ x: sg.x, z: sg.z, r: 5.2 });
    taken.push({ x: sg.x + Math.sin(sg.yaw) * 4.5, z: sg.z + Math.cos(sg.yaw) * 4.5, r: 3.4 });
  }
  const free = (x: number, z: number, r: number) => {
    const d = Math.hypot(x, z);
    if (d > PLAY_R - r - 1) return false;
    if (d < 11) return false;
    if (distToZone(x, z) < ZONE_R + 1.6 + r) return false;
    if (roadClearance(x, z) < r + 1.4) return false;
    if (inLane(x, z, r)) return false;
    for (const t of taken) if (Math.hypot(t.x - x, t.z - z) < t.r + r + 0.3) return false;
    return true;
  };
  const spot = (r: number, rmin = 12, rmax = PLAY_R - 2, tries = 40): [number, number] | null => {
    for (let k = 0; k < tries; k++) {
      const a = rand() * Math.PI * 2;
      const d = rmin + Math.sqrt(rand()) * (rmax - rmin);
      const x = Math.cos(a) * d;
      const z = Math.sin(a) * d;
      if (free(x, z, r)) return [x, z];
    }
    return null;
  };
  const claim = (x: number, z: number, r: number, h: number, solid = true) => {
    taken.push({ x, z, r });
    if (solid) colliders.push({ x, z, r, h });
  };

  // --- plant and prop materials: one per role (wind sway is part of the material: amplitude, height scale, flutter)
  type RoleDef = [hex: string, spec: number, sway?: [number, number, number], emissive?: number];
  const TS: [number, number, number] = [0.34, 5.2, 0.12];
  const ROLES: Record<string, RoleDef> = {
    leaf0: ["#3f6428", 0.14, TS], leaf1: ["#4d7430", 0.14, TS], leaf2: ["#62873a", 0.14, TS],
    blossom0: ["#dd8fb0", 0.18, TS], blossom1: ["#e9a3c0", 0.18, TS], blossom2: ["#f2bcd0", 0.18, TS],
    tbark: ["#4e3b2c", 0.06, [0.34, 5.2, 0]], birch: ["#d6d2c6", 0.1, [0.34, 5.2, 0]],
    pine0: ["#2b4a30", 0.12, [0.24, 6.4, 0.06]], pine1: ["#376040", 0.12, [0.24, 6.4, 0.06]],
    palmTrunk: ["#8a7458", 0.05, [0.5, 5.5, 0]], frond: ["#55822f", 0.18, [0.6, 5.5, 0.3]], coco: ["#5b4026", 0.1],
    bush0: ["#3b6428", 0.12, [0.18, 1.3, 0.06]], bush1: ["#4b7a33", 0.12, [0.18, 1.3, 0.06]], bush2: ["#34592b", 0.12, [0.18, 1.3, 0.06]],
    reed: ["#86a04e", 0.1, [0.55, 1.6, 0.1]], cattail: ["#4b3524", 0.08, [0.55, 1.6, 0.1]],
    stem: ["#4f7a2f", 0.05, [0.3, 0.7, 0.04]],
    flY: ["#f0cc2a", 0.2, [0.3, 0.7, 0.04]], flW: ["#f1eee6", 0.2, [0.3, 0.7, 0.04]], flP: ["#d86a9a", 0.2, [0.3, 0.7, 0.04]],
    flV: ["#8e6fd0", 0.2, [0.3, 0.7, 0.04]], flO: ["#e8802a", 0.2, [0.3, 0.7, 0.04]],
    rock0: ["#8a8780", 0.12], rock1: ["#6f6d68", 0.12],
    aleaf0: ["#c4501f", 0.14, TS], aleaf1: ["#e0881f", 0.14, TS], aleaf2: ["#a92b20", 0.14, TS], aleaf3: ["#dcae32", 0.14, TS],
    shroomStem: ["#e6dfcf", 0.1], shroomCap: ["#b3392b", 0.3],
    hay: ["#d6b254", 0.05], twine: ["#8a6a3a", 0.05], barrel: ["#7a5233", 0.15], metal: ["#55565a", 0.5],
    wood: ["#8f6c48", 0.1], wood2: ["#b48a5a", 0.1], bark: ["#4e3b2c", 0.06],
    tent: ["#d9822b", 0.1], tentDoor: ["#6a3b1c", 0.1], umbrellaA: ["#d9433b", 0.2], umbrellaB: ["#2f78c4", 0.2], towel: ["#e8e0cc", 0.05],
    ash: ["#2a2624", 0.02], barnRed: ["#8c2f26", 0.1], barnRoof: ["#4a4a50", 0.2], barnTrim: ["#ece6d8", 0.1],
    lampIron: ["#2c3050", 0.5], lampGlass: ["#ffb64d", 0.9, undefined, 0.95], block: ["#e6defa", 0.12],
    white: ["#ece8dd", 0.2], red: ["#c0392b", 0.25], dark: ["#2e2e33", 0.3], lamp: ["#ffe9a8", 0.9, undefined, 0.9],
    boat: ["#2f5f8a", 0.3], lily: ["#3f7a3a", 0.25], lilyFlower: ["#f0a8c8", 0.2],
  };
  const SURF: Record<string, number> = { rock0: 1, rock1: 1, tbark: 2, bark: 2 };
  const roleMats = new Map<string, Material>();
  const rmat = (role: string): Material => {
    let m = roleMats.get(role);
    if (!m) {
      const d = ROLES[role] ?? ["#888888", 0.1];
      m = mat(d[0], { spec: d[1], emissive: d[3] });
      if (d[2] && useReal) {
        m.sway = d[2][0];
        m.swayH = d[2][1];
        m.flut = d[2][2];
      }
      if (useReal && SURF[role]) m.surf = SURF[role];
      roleMats.set(role, m);
    }
    return m;
  };
  const NOCAST = new Set(["reed", "cattail", "stem", "flY", "flW", "flP", "flV", "flO", "lily", "lilyFlower", "towel", "ash", "shroomStem", "shroomCap", "twine"]);
  /** bake a set of role-tagged parts into the static scene at (x, y, z) */
  const put = (parts: Part[], x: number, y: number, z: number, yaw: number, sc = 1, tag = "", casts = true) => {
    const xfm = TRS(x, y, z, 0, yaw, 0, sc);
    for (const p of parts) part(p.role + tag, rmat(p.role), casts && !NOCAST.has(p.role), 1, p.mesh, xfm);
  };
  const pool = <T,>(n: number, seed: number, f: (r: Rnd) => T): T[] => Array.from({ length: n }, (_, i) => f(mulberry32(seed * 1000 + i * 77 + 5)));
  /** trunks of trees move with the wind, trunks of props (posts, logs) do not */
  const asTree = (t: Tree): Tree => ({ ...t, parts: t.parts.map((p) => (p.role === "bark" ? { ...p, role: "tbark" } : p)) });
  let lumpN = 0;
  /** sphere that is organically lumpy in realistic mode, a plain smooth ball in toy mode */
  const blob = (r: number, seg: number, rings: number, amp = 0.14): MeshData =>
    useReal ? lump(sphere(r, seg + 4, rings + 3), amp * r, ++lumpN * 1.9) : sphere(r, seg, rings);
  void blob;

  // --- ponds and a lake (realistic mode): irregular outline, muddy bank, clear shallow water you can wade through
  const ponds: { x: number; z: number; r: number; a: number; b: number; depth: number; bowl: number }[] = [];
  /** the muddy bank rings are made once the river is known (they are trimmed where the river runs) */
  const pondRims: { mesh: MeshData; m: Material }[] = [];
  const pondR = basinR;
  /** the water in the ponds sits a hand's width below the meadow; the basin floor is dug out under it */
  const POND_Y = -0.05;
  const bowlY = (q: { bowl: number }, f: number) => 0.02 - q.bowl * basinFrac(f);
  /** where the lily pads float (frogs sit on them) */
  const padSpots: { x: number; z: number; pond: number }[] = [];
  if (useReal && nature) {
    const rp = mulberry32(4242);
    for (const [R, depth, bowl] of [[10.5, 0.9, 0.95], [6.2, 0.5, 0.72], [4.6, 0.4, 0.62], [3.6, 0.35, 0.55]] as [number, number, number][]) {
      for (let k = 0; k < 700; k++) {
        const a = rp() * Math.PI * 2;
        const d = 22 + rp() * (PLAY_R - 22 - R - 4);
        const x = Math.cos(a) * d, z = Math.sin(a) * d;
        if (!free(x, z, R * 1.1 + 2.2)) continue;
        if (ponds.some((q) => Math.hypot(q.x - x, q.z - z) < q.r + R + 14)) continue;
        ponds.push({ x, z, r: R, a: rp() * 6.28, b: rp() * 6.28, depth, bowl });
        claim(x, z, R * 1.1 + 2.2, 0, false);
        break;
      }
    }
    // the meadow floor gets a hole where each basin is dug (the turf shader discards inside the outline)
    renderer.holeN = Math.min(6, ponds.length);
    ponds.slice(0, 6).forEach((q, i) => {
      renderer.holeA[i * 4] = q.x; renderer.holeA[i * 4 + 1] = q.z; renderer.holeA[i * 4 + 2] = q.r; renderer.holeA[i * 4 + 3] = q.a;
      renderer.holeB[i] = q.b;
    });
    const NS = 56;
    /** rings of a pond as a mesh: f = fraction of the outline radius, y = height; normals follow the slope of the basin */
    const ringsMesh = (q: (typeof ponds)[number], list: { f: number; y: number; d: number }[]) => {
      const pos: number[] = [], nor: number[] = [], dep: number[] = [], idx: number[] = [];
      const nr = list.length;
      for (let j = 0; j <= NS; j++) {
        const th = (j / NS) * Math.PI * 2;
        const R = pondR(q, th);
        const cs = Math.cos(th), sn = Math.sin(th);
        for (let i = 0; i < nr; i++) {
          const L = list[i];
          pos.push(q.x + cs * R * L.f, L.y, q.z + sn * R * L.f);
          dep.push(L.d);
          const a = list[Math.max(0, i - 1)], b = list[Math.min(nr - 1, i + 1)];
          const slope = (b.y - a.y) / (Math.max(1e-4, Math.abs(b.f - a.f)) * R * Math.sign(b.f - a.f || 1));
          const nl = Math.hypot(slope, 1);
          nor.push((-slope * cs) / nl, 1 / nl, (-slope * sn) / nl);
        }
      }
      for (let j = 0; j < NS; j++) for (let i = 0; i < nr - 1; i++) {
        const a = j * nr + i, b = a + nr;
        idx.push(a, a + 1, b, a + 1, b + 1, b);
      }
      return { pos, nor, dep, idx };
    };
    const rimM = mat("#52502f", { spec: 0.08 });
    const mudM = mat("#42342a", { spec: 0.32, shine: 24 });
    for (const q of ponds) {
      // the bank (outer lip) and the dug-out basin floor
      const rimL = [1.34, 1.2, 1.12].map((f) => ({ f, y: 0.02, d: 0 }));
      const bowlF = [1.12, 1.0, 0.9, 0.8, 0.7, 0.6, 0.5, 0.4, 0.28, 0.14, 0];
      const rim = ringsMesh(q, rimL);
      const rimMesh: MeshData = { pos: rim.pos, nor: rim.nor, idx: rim.idx };
      fixWinding(rimMesh);
      pondRims.push({ mesh: rimMesh, m: rimM });
      const bw = ringsMesh(q, bowlF.map((f) => ({ f, y: bowlY(q, f), d: 0 })));
      const bowlMesh: MeshData = { pos: bw.pos, nor: bw.nor, idx: bw.idx };
      fixWinding(bowlMesh);
      part("mud", mudM, false, 0, bowlMesh);
      // water: depth is measured down to the basin floor
      const wf = [1.12, 1.0, 0.95, 0.9, 0.85, 0.78, 0.7, 0.6, 0.5, 0.4, 0.28, 0.14, 0];
      const w = ringsMesh(q, wf.map((f) => ({ f, y: POND_Y, d: Math.max(0, POND_Y - bowlY(q, f)) * 3.6 })));
      nature.addWater(new Float32Array(w.pos), new Float32Array(w.dep), new Float32Array(w.dep.length).fill(1), new Uint16Array(w.idx));
    }
  }

  // house colours (shared with the windmill)
  const wallCols = ["#f8e8d0", "#f4bdb4", "#bde3d5"].map((c) => mat(c, { spec: 0.35 }));
  const roofCols = ["#e2703a", "#78a6da", "#a98bd8"].map((c) => mat(c, { spec: 0.4 }));
  const winM = mat("#9ad7f2", { spec: 0.9, shine: 90, emissive: 0.35 });
  const doorM = mat("#8a5a44", { spec: 0.2 });

  // ---- extras added with the sound upgrade: a windmill and a bowling alley, placed with their own random stream so the
  // existing layout of trees, rocks and houses stays exactly as it was
  const rng2 = mulberry32(777);
  const keepClear: [number, number, number][] = [[-13, -4, 6], [17, 10, 10], [11, -8.5, 6.5], [0, 7, 6.5]];
  const findClear = (r: number, dmin: number, dmax: number): [number, number] | null => {
    for (let k = 0; k < 700; k++) {
      const a = rng2() * Math.PI * 2;
      const d = dmin + rng2() * (dmax - dmin);
      const x = Math.cos(a) * d;
      const z = Math.sin(a) * d;
      if (!free(x, z, r)) continue;
      if (keepClear.some((q) => Math.hypot(q[0] - x, q[1] - z) < q[2] + r)) continue;
      return [x, z];
    }
    return null;
  };
  const terrain = new Terrain();
  for (const q of ponds) terrain.basins.push({ x: q.x, z: q.z, r: q.r, a: q.a, b: q.b, d: q.bowl });
  const windSpot = findClear(4.4, 30, 90);
  if (windSpot) {
    const [x, z] = windSpot;
    const yaw = Math.atan2(-x, -z);
    claim(x, z, 4.2, 9, false);
    colliders.push({ x, z, r: 2.0, h: 9 });
    part("wmTower", mat("#f6ead4", { spec: 0.3 }), true, 1, cylinder(1.25, 1.95, 5.4, 20), TRS(x, 2.7, z));
    part("wmBand", mat("#e9c9a2", { spec: 0.3 }), true, 1, cylinder(1.45, 1.5, 0.35, 20), TRS(x, 1.3, z));
    part("wmRoof", mat("#d9654a", { spec: 0.5, shine: 60 }), true, 1, cylinder(0.05, 1.8, 1.9, 20), TRS(x, 6.35, z));
    part("wmDoor", doorM, false, 1, roundedBox(0.95, 1.5, 0.14, 0.1, 1), TRS(x + Math.sin(yaw) * 1.9, 0.8, z + Math.cos(yaw) * 1.9, 0, yaw));
    part("wmWin", winM, false, 1, roundedBox(0.7, 0.8, 0.12, 0.1, 1), TRS(x + Math.sin(yaw) * 1.55, 3.2, z + Math.cos(yaw) * 1.55, 0, yaw));
  }
  const bowlSpot = findClear(3.6, 22, 85);

  // two kickers: drive up the slope at speed (boost helps) and fly
  const RAMP_W = 4.6, RAMP_L = 5.4, RAMP_H = 2.3;
  const rampMesh = (w: number, L: number, H: number): MeshData => {
    const sk = 0.7, a = w / 2, b = w / 2 + sk, u0 = -L / 2, u1 = L / 2;
    const pos: number[] = [], nor: number[] = [], idx: number[] = [];
    const face = (pts: [number, number, number][]) => {
      let [p0, p1, p2] = pts;
      const cr = (a1: number[], b1: number[]) => [a1[1] * b1[2] - a1[2] * b1[1], a1[2] * b1[0] - a1[0] * b1[2], a1[0] * b1[1] - a1[1] * b1[0]];
      const sub = (a1: number[], b1: number[]) => [a1[0] - b1[0], a1[1] - b1[1], a1[2] - b1[2]];
      let n = cr(sub(p1, p0), sub(p2, p0));
      const cx = pts.reduce((t, p) => t + p[0], 0) / pts.length, cy = pts.reduce((t, p) => t + p[1], 0) / pts.length, cz = pts.reduce((t, p) => t + p[2], 0) / pts.length;
      let ordered = pts;
      if (n[0] * cx + n[1] * (cy - H / 3) + n[2] * cz < 0) { ordered = pts.slice().reverse(); [p0, p1, p2] = ordered; n = cr(sub(p1, p0), sub(p2, p0)); }
      const l = Math.hypot(n[0], n[1], n[2]) || 1;
      const base = pos.length / 3;
      for (const p of ordered) { pos.push(p[0], p[1], p[2]); nor.push(n[0] / l, n[1] / l, n[2] / l); }
      for (let k = 1; k < ordered.length - 1; k++) idx.push(base, base + k, base + k + 1);
    };
    face([[-a, 0, u0], [a, 0, u0], [a, H, u1], [-a, H, u1]]);
    face([[a, 0, u0], [a, H, u1], [b, 0, u1]]);
    face([[-a, 0, u0], [-b, 0, u1], [-a, H, u1]]);
    face([[-b, 0, u1], [b, 0, u1], [a, H, u1], [-a, H, u1]]);
    return { pos, nor, idx };
  };
  const stripeMesh = (w: number, L: number, H: number): MeshData => {
    const pos: number[] = [], nor: number[] = [], idx: number[] = [];
    const slope = Math.atan2(H, L);
    const ny = Math.cos(slope), nz = -Math.sin(slope);
    for (const t of [0.3, 0.52, 0.74]) {
      const th = 0.12;
      const t0 = t - th / 2, t1 = t + th / 2;
      const a = w / 2 - 0.3;
      const base = pos.length / 3;
      for (const [x, tt] of [[-a, t0], [a, t0], [a, t1], [-a, t1]] as [number, number][]) {
        pos.push(x, H * tt + 0.035, -L / 2 + L * tt);
        nor.push(0, ny, nz);
      }
      idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
    }
    return { pos, nor, idx };
  };
  {
    const rampMat = mat("#ffcf5d", { spec: 0.45, shine: 50, shade: 0.25 });
    const stripeMat = mat("#fff6df", { spec: 0.3, shade: 0.1 });
    const blocked = (sx: number, sz: number, pad: number) =>
      colliders.some((cc) => Math.hypot(cc.x - sx, cc.z - sz) < cc.r + pad) ||
      (!!bowlSpot && Math.hypot(bowlSpot[0] - sx, bowlSpot[1] - sz) < 5 + pad) ||
      keepClear.some((q) => Math.hypot(q[0] - sx, q[1] - sz) < q[2] * 0.7 + pad);
    let made = 0;
    for (let attempt = 0; attempt < 120 && made < 3; attempt++) {
      const c = findClear(4.2, 16, 92);
      if (!c) continue;
      if (terrain.ramps.some((q) => Math.hypot(q.x - c[0], q.z - c[1]) < 38)) continue;
      if (blocked(c[0], c[1], 4.5)) continue;
      const yaw0 = rng2() * Math.PI * 2;
      let yaw = NaN;
      for (let k = 0; k < 8 && Number.isNaN(yaw); k++) {
        const y = yaw0 + (k * Math.PI) / 4;
        const fx = Math.sin(y), fz = Math.cos(y);
        let ok = true;
        for (const u of [-5, -8, -11, -14, 6, 9, 12]) {
          const px = c[0] + fx * u, pz = c[1] + fz * u;
          if (Math.hypot(px, pz) > PLAY_R - 3 || roadClearance(px, pz) < 2.5 || blocked(px, pz, 2.0)) { ok = false; break; }
        }
        if (ok) yaw = y;
      }
      if (Number.isNaN(yaw)) continue;
      const [x, z] = c;
      terrain.ramps.push({ x, z, yaw, width: RAMP_W, len: RAMP_L, height: RAMP_H });
      claim(x, z, 4.2, 0, false);
      const xf = TRS(x, 0, z, 0, yaw);
      part("ramp", rampMat, true, 1, rampMesh(RAMP_W, RAMP_L, RAMP_H), xf);
      part("rampStripe", stripeMat, false, 1, stripeMesh(RAMP_W, RAMP_L, RAMP_H), xf);
      // the tall back of the ramp is solid when you drive into it from behind
      for (const v of [-1.5, 0, 1.5]) {
        const u = RAMP_L / 2 + 0.5;
        colliders.push({ x: x + Math.sin(yaw) * u + Math.cos(yaw) * v, z: z + Math.cos(yaw) * u - Math.sin(yaw) * v, r: 0.9, h: RAMP_H + 0.1, ramp: true });
      }
      made++;
    }
  }


  // ---------------------------------------------------------------------------------------------- playgrounds (reserved before the plants)
  const rr2 = mulberry32(5150);
  const L2W = (ox: number, oz: number, yaw: number, lx: number, lz: number): V2 => [ox + lx * Math.cos(yaw) + lz * Math.sin(yaw), oz - lx * Math.sin(yaw) + lz * Math.cos(yaw)];
  const clearOfKeep = (x: number, z: number, r: number) => !keepClear.some((q) => Math.hypot(q[0] - x, q[1] - z) < q[2] + r);
  const crateWall = findClear(5, 24, 88);
  if (crateWall) claim(crateWall[0], crateWall[1], 5, 0, false);
  const ballSpot = findClear(4, 20, 90);
  if (ballSpot) claim(ballSpot[0], ballSpot[1], 4, 0, false);
  // the autumn plaza: the biggest clear space on the island goes to it first
  let plaza: { x: number; z: number; R: number } | null = null;
  /** the plaza bridge (centre, half length, width): the planks clatter under the wheels */
  let plankAcc = 0;
  const plazaTagDefs: { text: string; x: number; y: number; z: number }[] = [];
  /** scenery that is a real physics prop (lamp-posts, benches, stacks of blocks): placed here, built into props with the toys */
  const dynDefs: { kind: "lamp" | "bench" | "stack" | "log"; x: number; z: number; yaw: number }[] = [];
  for (const R of [17, 15, 13, 11]) {
    const c = findClear(R + 4.5, 28, 82);
    if (c) {
      plaza = { x: c[0], z: c[1], R };
      claim(c[0], c[1], R + 4.5, 0, false);
      break;
    }
  }
  // ---- where the name stands: open ground close to the start roundabout, reserved before the river, trees and rocks are placed
  // (so nothing grows on it), with a paved pad under the letters
  let nameSpot: [number, number] | null = null;
  {
    const ok = (cx: number, cz: number) => {
      for (let k = -5; k <= 5; k++) for (const dz of [-4.3, -2, 0, 2, 4.3]) {
        const x = cx + k * 1.4, z = cz + dz;
        if (roadClearance(x, z) < 1.6 || distToZone(x, z) < ZONE_R + 5 || Math.hypot(x, z) > PLAY_R - 12) return false;
        if (taken.some((t) => Math.hypot(t.x - x, t.z - z) < t.r + 1.5)) return false;
        for (const q of ponds) if (Math.hypot(q.x - x, q.z - z) < q.r * 1.55 + 2) return false;
        for (const q of terrain.ramps) if (Math.hypot(q.x - x, q.z - z) < 9) return false;
      }
      return true;
    };
    let bs = 1e9;
    for (let ang = 0; ang < 360; ang += 4) for (let d = 12; d < 40; d += 1.2) {
      const cx = Math.cos((ang * Math.PI) / 180) * d, cz = Math.sin((ang * Math.PI) / 180) * d;
      const sc = d + (cz > 0 ? 7 : 0) + Math.abs(cx) * 0.2;
      if (sc < bs && ok(cx, cz)) { bs = sc; nameSpot = [cx, cz]; }
    }
    if (nameSpot) {
      for (let k = -5; k <= 5; k++) for (const dz of [-3.6, 0, 3.6]) taken.push({ x: nameSpot[0] + k * 1.4, z: nameSpot[1] + dz, r: 2.6 });
      part("namePad", Object.assign(mat("#c9c0b2", { spec: 0.06, shade: 0.25 }), { trail: 1 }), false, 0, roundedBox(13.6, 0.12, 8.0, 0.04, 1), TRS(nameSpot[0], 0, nameSpot[1]));
      part("namePadEdge", shoulderMat, false, 0, roundedBox(14.2, 0.1, 8.6, 0.04, 1), TRS(nameSpot[0], -0.015, nameSpot[1]));
    }
  }

  // ---- the works gallery: one round stone stage with an exhibit for every project, on the clearest open ground not too far from the start
  let worksSpot: { x: number; z: number; R: number } | null = null;
  {
    const okAt = (cx: number, cz: number, R: number) => {
      for (let a = 0; a < 360; a += 30) for (const f of [0.3, 0.65, 1]) {
        const x = cx + Math.cos((a * Math.PI) / 180) * R * f, z = cz + Math.sin((a * Math.PI) / 180) * R * f;
        if (roadClearance(x, z) < 1.8 || distToZone(x, z) < ZONE_R + 4) return false;
        if (Math.hypot(x, z) > PLAY_R - 6) return false;
      }
      if (roadClearance(cx, cz) < 1.8 || distToZone(cx, cz) < ZONE_R + 4) return false;
      if (taken.some((t) => Math.hypot(t.x - cx, t.z - cz) < t.r + R * 0.9)) return false;
      for (const q of ponds) if (Math.hypot(q.x - cx, q.z - cz) < q.r * 1.55 + R) return false;
      for (const q of terrain.ramps) if (Math.hypot(q.x - cx, q.z - cz) < R + 6) return false;
      return true;
    };
    for (const R of [11.5, 10, 8.8]) {
      let best = 1e9;
      for (let ang = 0; ang < 360; ang += 5) for (let d = 18; d < 70; d += 1.5) {
        const cx = Math.cos((ang * Math.PI) / 180) * d, cz = Math.sin((ang * Math.PI) / 180) * d;
        const sc = d + Math.abs(Math.hypot(cx - (nameSpot ? nameSpot[0] : 0), cz - (nameSpot ? nameSpot[1] : 0)) - 24) * 0.4;
        if (sc < best && okAt(cx, cz, R)) { best = sc; worksSpot = { x: cx, z: cz, R }; }
      }
      if (worksSpot) break;
    }
    if (worksSpot) {
      const { x: WX, z: WZ, R: WR } = worksSpot;
      for (let a = 0; a < 360; a += 40) for (const f of [0.35, 0.8]) taken.push({ x: WX + Math.cos((a * Math.PI) / 180) * WR * f, z: WZ + Math.sin((a * Math.PI) / 180) * WR * f, r: 3.2 });
      taken.push({ x: WX, z: WZ, r: 4 });
      part("worksPad", Object.assign(mat("#cfc6b6", { spec: 0.06, shade: 0.25 }), { trail: 1 }), false, 0, cylinder(WR, WR, 0.14, 56), TRS(WX, 0.07, WZ));
      part("worksPadEdge", shoulderMat, false, 0, cylinder(WR + 0.7, WR + 0.7, 0.1, 56), TRS(WX, 0.03, WZ));
    }
  }
  // ---- the river: one long river from shore to shore, winding through the plaza. It is a shallow ford (no walls, nothing dug),
  // so the buggy can drive straight in; wherever it crosses a road there is a proper bridge.
  const RIVER_W = 5.4;
  interface RPt { x: number; z: number; hw: number }
  const river: { pts: RPt[]; box: [number, number, number, number] } = { pts: [], box: [1e9, 1e9, -1e9, -1e9] };
  const riverX = (z: number) => 6.2 + 1.9 * Math.sin(z * 0.21 + 0.6);
  const riverZ = plaza ? Math.sqrt(Math.max(0, plaza.R * plaza.R - 8.5 * 8.5)) - 0.6 : 0;
  /** every bridge on the island: the plaza one (built with the plaza) and one for each place the river crosses a road */
  interface BridgeDef { x: number; z: number; yaw: number; width: number; span: number; ramp: number; height: number; y0: number }
  const bridgeDefs: BridgeDef[] = [];
  const BRIDGE_H = 1.5, BRIDGE_RAMP = 7.0; // a low arched footbridge: the buggy fits underneath in the river (deck underside ~0.85 m above the water line)
  const sstep = (a: number, b: number, v: number) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  if (plaza) {
    const { x: PX, z: PZ, R: PR } = plaza;
    const plazaIdx = taken.length - 1;
    const R_END = R0 + 9.5;
    /** how much free space there is around (x, z): stations, jump ramps, ponds and everything placed so far (roads are handled by the bridges) */
    const room = (x: number, z: number): number => {
      let c = distToZone(x, z) - ZONE_R - 4;
      for (let i = 0; i < taken.length; i++) {
        if (i === plazaIdx) continue;
        const t = taken[i];
        c = Math.min(c, Math.hypot(t.x - x, t.z - z) - t.r - 1);
      }
      for (const q of terrain.ramps) c = Math.min(c, Math.hypot(q.x - x, q.z - z) - 9);
      for (const q of ponds) c = Math.min(c, Math.hypot(q.x - x, q.z - z) - q.r * 1.55 - 1.5); // the muddy bank of a pond reaches 1.34 R
      return c;
    };
    const makePath = (amp: number, lam: number, ph: number): RPt[] => {
      const out: RPt[] = [];
      for (let z = -126; z <= 126; z += 1) {
        const zl = z - PZ;
        const k = sstep(riverZ + 6, riverZ + 34, Math.abs(zl));
        const x = PX + riverX(zl) + amp * k * Math.sin((z * Math.PI * 2) / lam + ph);
        const r = Math.hypot(x, z);
        if (r > R_END) continue;
        // a little wider and narrower here and there, and a wide delta where it meets the sea
        const hw = (RIVER_W / 2) * (1 + 0.1 * Math.sin(z * 0.07 + 1.3)) * (1 + 1.3 * sstep(R0 - 16, R0 + 8, r));
        out.push({ x, z, hw });
      }
      return out;
    };
    /** the places along a path where it meets a road: one entry per crossing (index of the point nearest the road, and how square the crossing is) */
    const crossings = (path: RPt[]) => {
      const res: { i: number; sin: number; len: number }[] = [];
      let run: number[] = [];
      const flush = () => {
        if (!run.length) return;
        let bi = run[0], bd = 1e9;
        for (const i of run) {
          const d = roadClearance(path[i].x, path[i].z);
          if (d < bd) { bd = d; bi = i; }
        }
        const a = path[Math.max(0, bi - 1)], b = path[Math.min(path.length - 1, bi + 1)];
        const tl = Math.hypot(b.x - a.x, b.z - a.z) || 1;
        const rn = roadNearest(path[bi].x, path[bi].z);
        res.push({ i: bi, sin: Math.abs(((b.x - a.x) / tl) * rn.tz - ((b.z - a.z) / tl) * rn.tx), len: run.length });
        run = [];
      };
      let gap = 99;
      for (let i = 0; i < path.length; i++) {
        if (roadClearance(path[i].x, path[i].z) < path[i].hw + 2.4) { run.push(i); gap = 0; }
        else if (++gap > 3) flush();
      }
      flush();
      return res;
    };
    let best: RPt[] = [], bestSc = -1e9;
    for (const amp of [3, 5, 7, 9, 12, 15, 18, 21]) for (const lam of [70, 95, 130]) for (let ph = 0; ph < 6.28; ph += 0.39) {
      const path = makePath(amp, lam, ph);
      let sc = 1e9;
      for (let i = 0; i < path.length; i += 2) {
        if (Math.hypot(path[i].x - PX, path[i].z - PZ) < PR + 3) continue;
        sc = Math.min(sc, room(path[i].x, path[i].z) - path[i].hw);
      }
      for (const c of crossings(path)) {
        if (Math.hypot(path[c.i].x - PX, path[c.i].z - PZ) < PR + 2) continue;
        if (c.sin < 0.62) sc -= 14; // a road and a river side by side look wrong: only square crossings
        if (c.len > 22) sc -= 20;
      }
      if (sc > bestSc) { bestSc = sc; best = path; }
    }
    river.pts = best;
    // a pond must never touch the river: its muddy bank reaches ~1.34 R, so a pond that would overlap the water is made smaller (or nudged away) until
    // there is a clear strip of meadow between the two, instead of the river and the pond running into each other
    for (const q of ponds) {
      let d = 1e9, hw = 2.7, nx = 0, nz = 0;
      for (const p of river.pts) { const e = Math.hypot(p.x - q.x, p.z - q.z); if (e < d) { d = e; hw = p.hw; nx = (q.x - p.x) / (e || 1); nz = (q.z - p.z) / (e || 1); } }
      const MIN_R = 4.2, GAP_M = 2.4;
      const reach = (r: number) => 1.4 * r + hw + GAP_M;
      if (d >= reach(q.r)) continue;
      q.r = Math.max(MIN_R, Math.min(q.r, (d - hw - GAP_M) / 1.4));
      if (d < reach(q.r)) { const push = reach(q.r) - d; q.x += nx * push; q.z += nz * push; }
    }
    for (const p of river.pts) {
      river.box[0] = Math.min(river.box[0], p.x - p.hw - 2); river.box[1] = Math.min(river.box[1], p.z - p.hw - 2);
      river.box[2] = Math.max(river.box[2], p.x + p.hw + 2); river.box[3] = Math.max(river.box[3], p.z + p.hw + 2);
    }
    // a bridge wherever the river meets a road (square to the road, long enough to clear the banks)
    for (const c of crossings(river.pts)) {
      const pt = river.pts[c.i];
      if (Math.hypot(pt.x - PX, pt.z - PZ) < PR + 2) continue;
      let rn = roadNearest(pt.x, pt.z);
      let span = (2 * (pt.hw + BANK_OUT + 0.45)) / Math.max(0.6, c.sin) + 0.2; // the flat deck just clears the bank on both sides (the bank starts to fall away 0.8 m outside the waterline)
      // where the river bends along the road the water goes on under the tarmac beyond that span: walk along the road from the crossing both ways until
      // it has been dry for a few metres, make the deck long enough to cover all of it, and slide the centre so it sits over the middle of the water
      {
        const thr = BANK_OUT + 0.75;
        const gapAt = (x: number, z: number) => { let d = 1e9; for (const q of river.pts) { const e = Math.hypot(q.x - x, q.z - z) - q.hw; if (e < d) d = e; } return d; };
        const reachDir = (dir: number) => {
          let last = 0, dry = 0;
          for (let sdist = 0; sdist <= 40; sdist += 0.3) {
            if (gapAt(rn.px + rn.tx * dir * sdist, rn.pz + rn.tz * dir * sdist) < thr) { last = sdist; dry = 0; } else if ((dry += 0.3) > 2.4) break;
          }
          return last;
        };
        const ea = reachDir(1), eb = reachDir(-1);
        span = Math.max(span, 2 * Math.max(ea, eb) + 0.4);
        const shift = Math.max(-5, Math.min(5, (ea - eb) / 2));
        if (Math.abs(shift) > 1) {
          const q = roadNearest(rn.px + rn.tx * shift, rn.pz + rn.tz * shift);
          if (Math.hypot(q.px - rn.px, q.pz - rn.pz) < 8) rn = q;
        }
      }
      bridgeDefs.push({ x: rn.px, z: rn.pz, yaw: Math.atan2(rn.tx, rn.tz), width: rn.w + 0.4, span, ramp: BRIDGE_RAMP, height: BRIDGE_H, y0: 0.07 });
      // the road runs dead straight over the deck and for a few metres either side, so both ends of the bridge meet the tarmac square-on
      straightenRoads(rn.px, rn.pz, rn.tx, rn.tz, span / 2 + BRIDGE_RAMP + 1.2, 18);
    }
    roadBridgeN = bridgeDefs.length;
    // the plaza bridge, level with the cobbles
    {
      const bz = PZ - 1.2;
      const hwB = river.pts.reduce((m, q) => (Math.abs(q.z - bz) < Math.abs(m.z - bz) ? q : m), river.pts[0]);
      bridgeDefs.push({ x: hwB.x, z: bz, yaw: Math.PI / 2, width: 5.0, span: 2 * (hwB.hw + BANK_OUT + 0.45), ramp: BRIDGE_RAMP, height: BRIDGE_H, y0: 0.05 });
    }
    for (const d of bridgeDefs) terrain.bridges.push({ x: d.x, z: d.z, yaw: d.yaw, width: d.width, span: d.span, ramp: d.ramp, height: d.height });
    // keep trees, houses and props away from the whole length of the water
    for (let i = 0; i < river.pts.length; i += 3) {
      const p = river.pts[i];
      if (Math.hypot(p.x - PX, p.z - PZ) < PR + 4) continue;
      claim(p.x, p.z, p.hw + 3.2, 0, false);
    }
  }
  /** distance to the middle of the river minus its half width (negative = in the water), or 1e9 far away */
  const riverGap = (x: number, z: number): number => {
    const bx = river.box;
    if (x < bx[0] || x > bx[2] || z < bx[1] || z > bx[3]) return 1e9;
    let best = 1e9;
    const p = river.pts;
    for (let i = 0; i < p.length - 1; i++) {
      const a = p[i], b = p[i + 1];
      const dx = b.x - a.x, dz = b.z - a.z;
      let t = ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1);
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const d = Math.hypot(a.x + dx * t - x, a.z + dz * t - z) - (a.hw + (b.hw - a.hw) * t);
      if (d < best) best = d;
    }
    return best;
  };
  roadWaterGap = riverGap;
  if (river.pts.length) terrain.channel = new RiverChannel(river.pts, R0 - 14, R0 - 4);
  buildRoads();
  for (const q of pondRims) part("mudRim", q.m, false, 0, cutMesh(q.mesh, (x, z) => riverGap(x, z) < 1.5));
  // ---- jump sites: a big kicker on one bank of the river (or beside a road) aimed across it, with a clear run-up behind and a clear landing on the far side.
  // Sites come in pairs offset along the water so each bank has its own ramp: take one to fly this side -> that side, then the other to come back.
  const jumpSites: { x: number; z: number; yaw: number; gap: number; kind: "river" | "road" }[] = [];
  {
    const JW = 5.0, JL = 6.4, JH = 3.3;
    const jumpMat = mat("#ff7a3d", { spec: 0.45, shine: 50, shade: 0.25 });
    const jumpStripe = mat("#fff6df", { spec: 0.3, shade: 0.1 });
    const postMat = mat("#ff4d4d", { spec: 0.3, shade: 0.15 });
    const hitsCollider = (x: number, z: number, pad: number) => colliders.some((cc) => Math.hypot(cc.x - x, cc.z - z) < cc.r + pad);
    /** open ground: on the island, out of the water, clear of stations and scenery (a road across the run-up or the landing is fine: it is just tarmac to drive over, and the lamps are kept out of the lanes) */
    const dry = (x: number, z: number, roadOk = true) => Math.hypot(x, z) < PLAY_R - 3 && riverGap(x, z) > 0.5 && terrain.at(x, z) > -0.08 && (roadOk || roadClearance(x, z) > 2.8) && distToZone(x, z) > ZONE_R + 3 && !hitsCollider(x, z, 1.3) && Math.hypot(x, z) > 12;
    /** one ramp whose tall end sits at the near bank edge (`edge` from the centre line Q), aimed at the far bank (`gap` across, bank edge to bank edge) */
    const tryLane = (qx: number, qz: number, nx: number, nz: number, s: number, edge: number, gap0: number, inset: number, kind: "river" | "road"): boolean => {
      let gap = gap0;
      const fx = -s * nx, fz = -s * nz; // towards the water / the road
      const cx = qx - fx * (edge - inset + JL / 2), cz = qz - fz * (edge - inset + JL / 2);
      const yaw = Math.atan2(fx, fz);
      const lx = fz, lz = -fx; // sideways
      if (kind === "river") {
        // measure the real gap along the line of flight (the river bends): from the lip to the first dry ground beyond the water
        const tx0 = cx + fx * (JL / 2), tz0 = cz + fz * (JL / 2);
        let wet0 = -1, dry1 = -1;
        for (let k = 0; k <= 22; k += 0.2) {
          const g = riverGap(tx0 + fx * k, tz0 + fz * k);
          if (wet0 < 0 && g < 0) wet0 = k;
          else if (wet0 >= 0 && g > 0.5) { dry1 = k; break; }
        }
        if (wet0 < 0 || dry1 < 0 || dry1 > 6.9) return false;
        gap = dry1;
      }
      // the run-up behind the ramp: long and clear so the buggy can reach speed
      for (let k = 2; k <= 26; k += 2) for (const o of [-2.4, 0, 2.4]) {
        if (!dry(cx - fx * (JL / 2 + k) + lx * o, cz - fz * (JL / 2 + k) + lz * o)) return false;
      }
      // the ramp itself
      for (const u of [-JL / 2, 0]) for (const o of [-JW / 2 - 0.8, 0, JW / 2 + 0.8]) if (!dry(cx + fx * u + lx * o, cz + fz * u + lz * o, false)) return false;
      // the landing: a clear strip on the far side
      for (let k = gap + 1.2; k <= gap + 10; k += 1.6) for (const o of [-2.4, 0, 2.4]) {
        const px = cx + fx * (JL / 2 + k) + lx * o, pz = cz + fz * (JL / 2 + k) + lz * o;
        if (!dry(px, pz)) return false;
      }
      // not on top of another jump
      if (terrain.ramps.some((q) => Math.hypot(q.x - cx, q.z - cz) < 9)) return false;
      terrain.ramps.push({ x: cx, z: cz, yaw, width: JW, len: JL, height: JH });
      const xf = TRS(cx, 0, cz, 0, yaw);
      part("ramp", jumpMat, true, 1, rampMesh(JW, JL, JH), xf);
      part("rampStripe", jumpStripe, false, 1, stripeMesh(JW, JL, JH), xf);
      for (const v of [-1.8, -0.6, 0.6, 1.8]) {
        const u = JL / 2 + 0.5;
        colliders.push({ x: cx + fx * u + lx * v, z: cz + fz * u + lz * v, r: 0.8, h: JH + 0.1, ramp: true });
      }
      // two red marker posts on the far bank show where to land
      for (const o of [-2.6, 2.6]) {
        const px = cx + fx * (JL / 2 + gap + 3.2) + lx * o, pz = cz + fz * (JL / 2 + gap + 3.2) + lz * o;
        part("jumpPost", postMat, true, 1, roundedBox(0.16, 1.5, 0.16, 0.04, 1), TRS(px, 0.75, pz, 0, 0));
        colliders.push({ x: px, z: pz, r: 0.2, h: 1.5 });
      }
      const len = JL + 26 + gap + 11;
      const mid = (gap + 11 - 26) / 2;
      jumpLanes.push({ x: cx + fx * mid, z: cz + fz * mid, yaw, len, hw: JW / 2 + 1.4 });
      jumpSites.push({ x: cx, z: cz, yaw, gap, kind });
      return true;
    };
    const farFromSites = (x: number, z: number, d: number) => jumpSites.every((q) => Math.hypot(q.x - x, q.z - z) > d);
    // the river: the narrowest straight stretches, away from the bridges
    const rp = river.pts;
    let riverSites = 0;
    const order = rp.map((_, i) => i).sort((a, b) => rp[a].hw - rp[b].hw);
    for (const i of order) {
      if (riverSites >= 2) break;
      if (i < 8 || i > rp.length - 9) continue;
      const Q = rp[i], A = rp[i - 5], B = rp[i + 5];
      if (Math.hypot(Q.x, Q.z) > PLAY_R - 22 || Math.hypot(Q.x, Q.z) < 22) continue;
      if (Q.hw > 3.4) continue;
      if (!terrain.bridges.every((q) => Math.hypot(q.x - Q.x, q.z - Q.z) > q.span / 2 + q.ramp + 9)) continue;
      if (!farFromSites(Q.x, Q.z, 45)) continue;
      let tx = B.x - A.x, tz = B.z - A.z;
      const tl = Math.hypot(tx, tz) || 1; tx /= tl; tz /= tl;
      // straight: the stretch either side must head the same way
      const a0 = Math.atan2(Q.x - A.x, Q.z - A.z), a1 = Math.atan2(B.x - Q.x, B.z - Q.z);
      if (Math.abs(Math.atan2(Math.sin(a1 - a0), Math.cos(a1 - a0))) > 0.3) continue;
      const nx = -tz, nz = tx;
      const off = 4;
      const qa = { x: Q.x + tx * off, z: Q.z + tz * off }, qb = { x: Q.x - tx * off, z: Q.z - tz * off };
      const edge = Q.hw + BANK_OUT;
      const gap = 2 * edge - 0.2;
      const okA = tryLane(qa.x, qa.z, nx, nz, 1, edge, gap, 0.2, "river");
      const okB = tryLane(qb.x, qb.z, nx, nz, -1, edge, gap, 0.2, "river");
      if (okA || okB) riverSites++;
    }
    // beside a road: kick off the verge, fly across the tarmac
    let roadSites = 0;
    for (const road of ROADS) {
      if (roadSites >= 2) continue;
      for (let i = 8; i < road.pts.length - 8 && roadSites < 2; i += 4) {
        const [qx, qz] = road.pts[i];
        if (Math.hypot(qx, qz) > PLAY_R - 24 || Math.hypot(qx, qz) < 26) continue;
        if (!terrain.bridges.every((q) => Math.hypot(q.x - qx, q.z - qz) > q.span / 2 + q.ramp + 18)) continue;
        if (!farFromSites(qx, qz, 40) || riverGap(qx, qz) < 30) continue;
        const A = road.pts[i - 6], B = road.pts[i + 6], M = road.pts[i];
        const a0 = Math.atan2(M[0] - A[0], M[1] - A[1]), a1 = Math.atan2(B[0] - M[0], B[1] - M[1]);
        if (Math.abs(Math.atan2(Math.sin(a1 - a0), Math.cos(a1 - a0))) > 0.16) continue;
        let tx = B[0] - A[0], tz = B[1] - A[1];
        const tl = Math.hypot(tx, tz) || 1; tx /= tl; tz /= tl;
        const nx = -tz, nz = tx;
        const edge = road.width / 2 + 0.5, gap = road.width + 1.0;
        const okA = tryLane(qx + tx * 4, qz + tz * 4, nx, nz, 1, edge, gap, 0, "road");
        const okB = tryLane(qx - tx * 4, qz - tz * 4, nx, nz, -1, edge, gap, 0, "road");
        if (okA || okB) roadSites++;
      }
    }
  }
  /** true when something placed at (x, z) with radius r would sit in the water, on a road, a pad, a ramp or the bridge */
  const noGo = (x: number, z: number, r: number, m = 1.2): boolean => {
    if (Math.hypot(x, z) < 6.5 + r + m) return true; // the start roundabout
    if (roadClearance(x, z) < r + m) return true;
    if (distToZone(x, z) < ZONE_R + r + 1) return true;
    if (riverGap(x, z) < r + 0.8) return true;
    if (nameSpot && Math.abs(x - nameSpot[0]) < 7.6 + r && Math.abs(z - nameSpot[1]) < 4.6 + r) return true; // the paved pad of the name
    for (const q of terrain.bridges) {
      const dx = x - q.x, dz = z - q.z;
      const u = dx * Math.sin(q.yaw) + dz * Math.cos(q.yaw), v = dx * Math.cos(q.yaw) - dz * Math.sin(q.yaw);
      if (Math.abs(u) < q.span / 2 + q.ramp + r + 1.2 && Math.abs(v) < q.width / 2 + r + 1.2) return true;
    }
    for (const q of jumpLanes) {
      // the run-up and the landing strip of a jump are kept free of trees, rocks and props
      const dx = x - q.x, dz = z - q.z;
      const u = dx * Math.sin(q.yaw) + dz * Math.cos(q.yaw), v = dx * Math.cos(q.yaw) - dz * Math.sin(q.yaw);
      if (Math.abs(u) < q.len / 2 + r && Math.abs(v) < q.hw + r) return true;
    }
    for (const q of terrain.ramps) {
      // a ramp is a width x len rectangle along (sin yaw, cos yaw): test the point against it, padded
      const dx = x - q.x, dz = z - q.z;
      const u = dx * Math.sin(q.yaw) + dz * Math.cos(q.yaw), v = dx * Math.cos(q.yaw) - dz * Math.sin(q.yaw);
      if (Math.abs(u) < q.len / 2 + r + 1.2 && Math.abs(v) < q.width / 2 + r + 1.2) return true;
    }
    return false;
  };
  const slalom: V2[] = [];
  for (let k = 0; k < 120 && !slalom.length; k++) {
    const a = rng2() * 6.28, d = 25 + rng2() * 55, dir = rng2() * 6.28;
    const cx = Math.cos(a) * d, cz = Math.sin(a) * d;
    const pts: V2[] = [];
    for (let i = 0; i < 9; i++) {
      const s = (i - 4) * 3.6, o = i % 2 ? 1.3 : -1.3;
      pts.push([cx + Math.cos(dir) * s - Math.sin(dir) * o, cz + Math.sin(dir) * s + Math.cos(dir) * o]);
    }
    if (pts.every((p) => free(p[0], p[1], 1.0) && clearOfKeep(p[0], p[1], 1.5))) {
      for (const p of pts) {
        slalom.push(p);
        claim(p[0], p[1], 1.4, 0, false);
      }
    }
  }

  // a campsite: fire, two tents, log seats, a bench and a barrel
  const fires: Vec3[] = [];
  const camp = findClear(8, 22, 90);
  if (camp) {
    const [cx, cz] = camp;
    claim(cx, cz, 8, 0, false);
    const cf = campfire(rr2);
    put(cf.parts, cx, 0, cz, 0);
    colliders.push({ x: cx, z: cz, r: 0.85, h: 2 });
    fires.push([cx, 0.5, cz]);
    for (let k = 0; k < 2; k++) {
      const a = (k ? 1 : -1) * 1.25 + 0.4;
      const tx = cx + Math.sin(a) * 5.2, tz = cz + Math.cos(a) * 5.2;
      const tt = tent(rr2);
      put(tt.parts, tx, 0, tz, Math.atan2(cx - tx, cz - tz) + Math.PI);
      colliders.push({ x: tx, z: tz, r: 1.6, h: 3 });
    }
    for (let k = 0; k < 3; k++) {
      const a = 3.2 + k * 0.9;
      const lg = fallenLog(rr2);
      put(lg.parts, cx + Math.sin(a) * 2.7, 0, cz + Math.cos(a) * 2.7, a + Math.PI / 2, 0.7);
    }
    const bn = barrel();
    put(bn.parts, cx - 3.6, 0, cz + 3.6, 0);
    colliders.push({ x: cx - 3.6, z: cz + 3.6, r: 0.5, h: 2 });
  }

  // a farm: barn, paddock fence with a gate gap, hay bales and barrels
  const fencePieces = (a: V2, b: V2, rnd: Rnd, solid = true) => {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const yaw = Math.atan2(-(b[1] - a[1]), b[0] - a[0]);
    const f = fence(rnd, len);
    put(f.parts, a[0], 0, a[1], yaw);
    if (solid) {
      const n = Math.max(1, Math.round(len / 2));
      for (let i = 0; i <= n; i++) colliders.push({ x: a[0] + ((b[0] - a[0]) * i) / n, z: a[1] + ((b[1] - a[1]) * i) / n, r: 0.3, h: 1.2 });
    }
  };
  const farm = findClear(11, 28, 88);
  if (farm) {
    const [fx, fz] = farm;
    claim(fx, fz, 11, 0, false);
    const yaw = Math.atan2(-fx, -fz) + (rr2() - 0.5) * 0.4;
    const bp = L2W(fx, fz, yaw, 0, -5);
    const b = barn();
    put(b.parts, bp[0], 0, bp[1], yaw);
    for (const lx of [-3, 0, 3]) {
      const c = L2W(bp[0], bp[1], yaw, lx, 0);
      colliders.push({ x: c[0], z: c[1], r: 3.3, h: 8 });
    }
    const P = (lx: number, lz: number) => L2W(fx, fz, yaw, lx, lz);
    const side = (lx0: number, lz0: number, lx1: number, lz1: number) => fencePieces(P(lx0, lz0), P(lx1, lz1), rr2);
    side(-7, -1.5, -7, 9);
    side(7, -1.5, 7, 9);
    side(-7, 9, -2, 9);
    side(2, 9, 7, 9);
    for (let k = 0; k < 6; k++) {
      const h = hayBale(rr2);
      const p = P(-5 + (k % 3) * 2.3, 2 + Math.floor(k / 3) * 2.2);
      put(h.parts, p[0], 0, p[1], rr2() * 6);
      colliders.push({ x: p[0], z: p[1], r: 0.8, h: 2 });
    }
    const hp = P(5.4, -0.5);
    put(hayBale(rr2).parts, hp[0], 0, hp[1], 0.4);
    put(hayBale(rr2).parts, hp[0] + 1.3, 0.9, hp[1], 0.9);
    colliders.push({ x: hp[0], z: hp[1], r: 1.2, h: 2 });
    const bb = P(-5.8, -0.2);
    put(barrel().parts, bb[0], 0, bb[1], 0);
    colliders.push({ x: bb[0], z: bb[1], r: 0.5, h: 2 });
  }

  // the shore: a lighthouse, a pier with a rowboat, palms, umbrellas, loungers and reeds
  if (useReal) {
    const lhA = (-70 * Math.PI) / 180;
    const lhR = R0 + 1.2;
    put(lighthouse().parts, Math.cos(lhA) * lhR, -0.1, Math.sin(lhA) * lhR, 0, 1, "#lh");
    for (let k = 0; k < 9; k++) {
      const a = lhA + (k - 4) * 0.055 + (rr2() - 0.5) * 0.03;
      const r = lhR + 2.2 + rr2() * 3.4;
      const s = 0.9 + rr2() * 1.0;
      const bp = boulders(rr2);
      put(bp.parts, Math.cos(a) * r, bedY(r), Math.sin(a) * r, rr2() * 6, s, "", true);
    }
    const piA = (55 * Math.PI) / 180;
    const piR = R0 + 1.4;
    put(pier(24).parts, Math.cos(piA) * piR, 0, Math.sin(piA) * piR, -piA, 1, "#pier");
    const bx = Math.cos(piA) * (piR + 18) - Math.sin(piA) * 2.9, bz = Math.sin(piA) * (piR + 18) + Math.cos(piA) * 2.9;
    put(rowboat().parts, bx, WATER_Y - 0.12, bz, -piA + 0.5, 1, "#boat");
    const palmP = pool(5, 6, (r) => asTree(palm(r)));
    for (let k = 0; k < 26; k++) {
      const a = (k / 26) * Math.PI * 2 + (rr2() - 0.5) * 0.14;
      if (Math.abs(a - piA) < 0.1 || Math.abs(a - lhA - Math.PI * 2) < 0.18 || Math.abs(a - lhA) < 0.18) continue;
      const r = R0 + 0.8 + rr2() * 2.6;
      const s = 0.85 + rr2() * 0.5;
      put(palmP[k % palmP.length].parts, Math.cos(a) * r, bedY(r) - 0.05, Math.sin(a) * r, rr2() * 6.28, s);
    }
    // sunbathing spots
    for (const deg of [120, 175, 235, 290]) {
      const a = (deg * Math.PI) / 180;
      const r = R0 + 2.6;
      const bx0 = Math.cos(a) * r, bz0 = Math.sin(a) * r;
      const yaw = -a + Math.PI / 2;
      const um = umbrella(rr2);
      put(um.parts, bx0, bedY(r), bz0, rr2() * 6, 1);
      for (const o of [-1.5, 1.5]) {
        const p = L2W(bx0, bz0, yaw, o, 0.6);
        put(lounger().parts, p[0], bedY(r), p[1], yaw + (o > 0 ? 0.1 : -0.1));
      }
    }
    const reedP = pool(5, 9, (r) => reeds(r, 16));
    for (let k = 0; k < 46; k++) {
      const a = rr2() * Math.PI * 2;
      if (Math.abs(a - piA) < 0.12) continue;
      const r = R0 + 6.6 + rr2() * 2.0;
      put(reedP[k % 5].parts, Math.cos(a) * r, bedY(r) - 0.02, Math.sin(a) * r, rr2() * 6.28, 0.8 + rr2() * 0.7);
    }
    for (let k = 0; k < 20; k++) {
      const a = rr2() * Math.PI * 2;
      const r = R0 + 3 + rr2() * 5;
      const bp = boulders(rr2);
      put(bp.parts, Math.cos(a) * r, bedY(r), Math.sin(a) * r, rr2() * 6, 0.35 + rr2() * 0.5);
    }
  }

  // ---------------------------------------------------------------------------------------------- vegetation
  const oaks = pool(8, 1, (r) => asTree(oak(r)));
  const blossoms = pool(3, 2, (r) => asTree(oak(r, true)));
  const birches = pool(6, 3, (r) => asTree(birch(r)));
  const spruces = pool(6, 4, (r) => asTree(spruce(r)));
  const poplars = pool(4, 5, (r) => asTree(poplar(r)));
  const bushP = pool(6, 7, (r) => bush(r));
  const rockP = pool(6, 8, (r) => boulders(r));
  const reedPond = pool(5, 10, (r) => reeds(r, 14));
  const FLR = ["flY", "flW", "flP", "flV", "flO"];
  const flowerP = FLR.map((role, i) => pool(3, 20 + i, (r) => flowers(r, role, 16, 1.2)));
  const stumpP = pool(3, 31, (r) => stump(r));
  const logP = pool(3, 32, (r) => fallenLog(r));
  type Species = "oak" | "blossom" | "birch" | "spruce" | "poplar";
  const SPEC: Record<Species, { list: Tree[]; canopy: number; sc: [number, number] }> = {
    oak: { list: oaks, canopy: 2.1, sc: [0.95, 1.5] },
    blossom: { list: blossoms, canopy: 2.1, sc: [0.9, 1.25] },
    birch: { list: birches, canopy: 1.3, sc: [0.95, 1.35] },
    spruce: { list: spruces, canopy: 1.6, sc: [0.9, 1.5] },
    poplar: { list: poplars, canopy: 1.0, sc: [0.9, 1.3] },
  };
  /** what the map paints: [x, z, radius, kind] for trees, houses [x, z, yaw] */
  const mapTrees: [number, number, number, number][] = [];
  const mapHouses: [number, number, number][] = [];
  const plant = (sp: Species, x: number, z: number): boolean => {
    const S = SPEC[sp];
    const sc = S.sc[0] + rand() * (S.sc[1] - S.sc[0]);
    if (!free(x, z, S.canopy * sc * 0.8)) return false;
    const t = S.list[Math.floor(rand() * S.list.length)];
    put(t.parts, x, 0, z, rand() * 6.28, sc);
    mapTrees.push([x, z, S.canopy * sc, sp === "spruce" ? 1 : sp === "blossom" ? 2 : sp === "birch" || sp === "poplar" ? 3 : 0]);
    taken.push({ x, z, r: S.canopy * sc * 0.8 });
    colliders.push({ x, z, r: Math.max(0.3, t.trunkR * sc * 1.05), h: 6 });
    return true;
  };
  const plantBush = (x: number, z: number) => {
    const sc = 0.8 + rand() * 0.8;
    if (!free(x, z, 0.8 * sc)) return false;
    put(bushP[Math.floor(rand() * bushP.length)].parts, x, 0, z, rand() * 6.28, sc);
    taken.push({ x, z, r: 0.8 * sc });
    colliders.push({ x, z, r: 0.7 * sc, h: 1.2 });
    return true;
  };
  const plantRock = (x: number, z: number, big = 1) => {
    const sc = (0.75 + rand() * 0.9) * big;
    if (!free(x, z, 1.1 * sc)) return false;
    put(rockP[Math.floor(rand() * rockP.length)].parts, x, 0, z, rand() * 6.28, sc);
    taken.push({ x, z, r: 1.1 * sc });
    colliders.push({ x, z, r: 0.9 * sc, h: 1.4 });
    return true;
  };

  // forests: clumps of spruce, birch and oak with mushrooms, stumps, logs and boulders underneath
  const forests: { x: number; z: number; r: number }[] = [];
  const FOREST_MIX: Species[][] = [["spruce"], ["spruce", "spruce", "birch"], ["birch", "birch", "oak"], ["oak", "oak", "birch", "blossom"], ["oak", "poplar", "birch"], ["spruce", "birch"], ["oak", "oak", "oak"], ["birch", "poplar"]];
  for (let f = 0; f < 9; f++) {
    let c: V2 | null = null;
    for (let k = 0; k < 120 && !c; k++) {
      const a = rand() * 6.28, d = 24 + rand() * (PLAY_R - 38);
      const x = Math.cos(a) * d, z = Math.sin(a) * d;
      if (distToZone(x, z) < 16 || forests.some((q) => Math.hypot(q.x - x, q.z - z) < 34)) continue;
      c = [x, z];
    }
    if (!c) continue;
    const r = 9 + rand() * 6;
    forests.push({ x: c[0], z: c[1], r });
    const mix = FOREST_MIX[f % FOREST_MIX.length];
    const want = 18 + Math.floor(rand() * 10);
    let got = 0;
    for (let k = 0; k < want * 6 && got < want; k++) {
      const a = rand() * 6.28, d = Math.sqrt(rand()) * r;
      if (plant(mix[Math.floor(rand() * mix.length)], c[0] + Math.cos(a) * d, c[1] + Math.sin(a) * d)) got++;
    }
    for (let k = 0; k < 24; k++) {
      const a = rand() * 6.28, d = Math.sqrt(rand()) * r * 1.1;
      const x = c[0] + Math.cos(a) * d, z = c[1] + Math.sin(a) * d;
      const q = k % 6;
      if (q < 2) plantBush(x, z);
      else if (q === 2) { /* no scattered mushrooms: a cleaner forest floor */ }
      else if (q === 3 && free(x, z, 0.7)) { put(stumpP[k % 3].parts, x, 0, z, rand() * 6.28, 0.9 + rand() * 0.5); taken.push({ x, z, r: 0.7 }); colliders.push({ x, z, r: 0.5, h: 1 }); }
      else if (q === 4 && free(x, z, 1.4)) { put(logP[k % 3].parts, x, 0, z, rand() * 6.28, 1); taken.push({ x, z, r: 1.3 }); }
      else if (q === 5) plantRock(x, z, 0.8);
    }
  }
  // trees standing on their own in the meadows
  const lone: Species[] = ["oak", "oak", "oak", "birch", "oak", "blossom", "poplar", "birch", "spruce"];
  for (let i = 0, got = 0; i < 400 && got < 70; i++) {
    const s = spot(1.8, 12, PLAY_R - 2, 10);
    if (s && plant(lone[i % lone.length], s[0], s[1])) got++;
  }
  for (let i = 0, got = 0; i < 300 && got < 70; i++) {
    const s = spot(0.9, 12, PLAY_R - 2, 6);
    if (s && plantBush(s[0], s[1])) got++;
  }
  for (let i = 0, got = 0; i < 200 && got < 26; i++) {
    const s = spot(1.2, 12, PLAY_R - 2, 6);
    if (s && plantRock(s[0], s[1])) got++;
  }
  // wild flowers, in clumps you can see from the camera
  for (let i = 0, got = 0; i < 300 && got < 90; i++) {
    const s = spot(0.5, 12, PLAY_R - 2, 4);
    if (!s) continue;
    put(flowerP[i % 5][(i >> 1) % 3].parts, s[0], 0, s[1], rand() * 6.28, 0.9 + rand() * 0.6);
    got++;
  }
  // pond life: reeds and cattails round the banks, stones, lily pads
  if (useReal) {
    const rp = mulberry32(777);
    for (const q of ponds) {
      const nR = Math.round(q.r * 2.2);
      for (let k = 0; k < nR; k++) {
        const th = rp() * Math.PI * 2;
        const d = pondR(q, th) * (0.95 + rp() * 0.15);
        const t = reedPond[k % 5];
        put(t.parts, q.x + Math.cos(th) * d, -0.04, q.z + Math.sin(th) * d, rp() * 6.28, 0.8 + rp() * 0.7);
      }
      for (let k = 0; k < Math.round(q.r * 2); k++) {
        const th = rp() * Math.PI * 2;
        const d = pondR(q, th) + 0.6 + rp() * 1.2;
        const x = q.x + Math.cos(th) * d, z = q.z + Math.sin(th) * d;
        const bp = boulders(rp);
        put(bp.parts, x, 0, z, rp() * 6.28, 0.28 + rp() * 0.4);
      }
      for (let k = 0; k < Math.max(2, Math.round(q.r / 2)); k++) {
        const th = rp() * Math.PI * 2;
        const d = Math.sqrt(rp()) * pondR(q, th) * 0.55;
        const lp = lilies(rp, 7, 1.4);
        put(lp.parts, q.x + Math.cos(th) * d, POND_Y + 0.012, q.z + Math.sin(th) * d, rp() * 6.28);
        padSpots.push({ x: q.x + Math.cos(th) * d, z: q.z + Math.sin(th) * d, pond: ponds.indexOf(q) });
      }
    }
  }

  // along the roads: lamps, benches, fences and stone walls, finger posts at the junctions
  const lampSpots: [number, number][] = [];
  const loopR = ROADS[0];
  const loop = loopR.pts;
  const hw0 = loopR.width / 2;
  const nL = loop.length;
  const sideAt = (i: number, off: number, s: number): V2 => {
    const t = tangentAt(loop, ((i % nL) + nL) % nL, true);
    const p = loop[((i % nL) + nL) % nL];
    return [p[0] - t[1] * off * s, p[1] + t[0] * off * s];
  };
  const nearZone = (x: number, z: number, m: number) => distToZone(x, z) < ZONE_R + m;
  for (let i = 4; i < nL; i += 22) {
    const [x, z] = sideAt(i, hw0 + 1.7, 1);
    if (nearZone(x, z, 2.5) || roadClearance(x, z) < 0.9 || Math.hypot(x, z) > PLAY_R - 2 || inLane(x, z, 1)) continue;
    dynDefs.push({ kind: "lamp", x, z, yaw: 0 });
    taken.push({ x, z, r: 0.6 });
  }
  for (let k = 0; k < 8; k++) {
    const i = Math.floor(((k + 0.5) / 8) * nL) + 8;
    const [x, z] = sideAt(i, hw0 + 2.6, 1);
    if (nearZone(x, z, 3) || roadClearance(x, z) < 1.6 || Math.hypot(x, z) > PLAY_R - 3 || inLane(x, z, 1.4)) continue;
    const t = tangentAt(loop, i % nL, true);
    dynDefs.push({ kind: "bench", x, z, yaw: Math.atan2(t[1], -t[0]) });
    taken.push({ x, z, r: 1.4 });
  }
  const pieceOk = (a: V2, b: V2) => {
    const mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2;
    return !nearZone(mx, mz, 3.5) && !inLane(mx, mz, 1.5) && roadClearance(mx, mz) > 1.6 && Math.hypot(mx, mz) < PLAY_R - 3 && !taken.some((t) => Math.hypot(t.x - mx, t.z - mz) < t.r + 1.5);
  };
  for (let k = 0; k < 7; k++) {
    const i0 = Math.floor(nL * (0.03 + k * 0.14)) + 2;
    for (let j = 0; j < 12; j += 3) {
      const a = sideAt(i0 + j, hw0 + 2.7, -1);
      const b = sideAt(i0 + j + 3, hw0 + 2.7, -1);
      if (!pieceOk(a, b)) continue;
      if (k % 2 === 0) fencePieces(a, b, rr2);
      else {
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const w = stoneWall(rr2, len);
        put(w.parts, a[0], 0, a[1], Math.atan2(-(b[1] - a[1]), b[0] - a[0]));
        for (let q = 0; q <= 2; q++) colliders.push({ x: a[0] + ((b[0] - a[0]) * q) / 2, z: a[1] + ((b[1] - a[1]) * q) / 2, r: 0.45, h: 1 });
      }
      taken.push({ x: (a[0] + b[0]) / 2, z: (a[1] + b[1]) / 2, r: 2 });
    }
  }
  for (let ri = 1; ri < ROADS.length; ri++) {
    const p = ROADS[ri].pts;
    const q = p[p.length - 1], q0 = p[p.length - 4];
    const dx = q[0] - q0[0], dz = q[1] - q0[1];
    const l = Math.hypot(dx, dz) || 1;
    const x = q[0] - (dz / l) * 6.2 - (dx / l) * 3, z = q[1] + (dx / l) * 6.2 - (dz / l) * 3;
    if (roadClearance(x, z) < 1.8 || Math.hypot(x, z) > PLAY_R - 3) continue;
    put(signpost().parts, x, 0, z, Math.atan2(-x, -z) - Math.PI / 2);
    colliders.push({ x, z, r: 0.3, h: 3 });
    taken.push({ x, z, r: 1 });
  }

  // ---------------------------------------------------------------------------------------------- the autumn plaza
  // Orange cobbles, a stone-edged teal river with a hump-back bridge, big SHOHAG HOSSEN letters you can knock about,
  // autumn trees made of little cubes, iron lamp-posts and a camp fire. Its own random stream keeps everything else where it was.
  if (plaza) {
    const { x: PX, z: PZ, R: PR } = plaza;
    const pr = mulberry32(8800);
    const Y0 = 0.05;
    const quadXZ = (x0: number, z0: number, x1: number, z1: number, y: number): MeshData => ({
      pos: [x0, y, z0, x0, y, z1, x1, y, z1, x1, y, z0],
      nor: [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0],
      idx: [0, 1, 2, 0, 2, 3],
    });
    const cobbleM = Object.assign(mat("#e8a35d", { spec: 0.06, shade: 0.25 }), { trail: 1 });
    const tileA = mat("#f2b878", { spec: 0.06, shade: 0.2 });
    const tileB = mat("#d98d4a", { spec: 0.06, shade: 0.2 });
    const jointM = mat("#b9733a", { spec: 0.02, shade: 0.1 });
    const creamM = mat("#f7e6c0", { spec: 0.1, shade: 0.15 });
    // the floor is a grid of 0.75 m squares with the river's cells left out (a stone kerb along the water hides the stepped edge)
    const plazaOk = (x: number, z: number) => riverGap(PX + x, PZ + z) >= 0.75;
    {
      const fb = new MeshBuilder();
      const C = 0.75;
      for (let zr = -PR; zr < PR; zr += C) for (let xr = -PR; xr < PR; xr += C) {
        const cx = xr + C / 2, cz = zr + C / 2;
        if (Math.hypot(cx, cz) > PR - 0.2 || !plazaOk(cx, cz)) continue;
        fb.add(quadXZ(xr, zr, xr + C, zr + C, 0));
      }
      for (const d of fb.done()) part("plzDisc", cobbleM, false, 0, d, TRS(PX, Y0, PZ));
    }
    part("plzEdge", shoulderMat, false, 0, cutMesh(ring(PR - 0.2, PR + 1.5, 220), (x, z) => riverGap(x + PX, z + PZ) < 0.9), TRS(PX, Y0 - 0.008, PZ));
    // cobbles: rows 1.2 m deep, bricks 1.8 m long, every other row shifted; some tiles lighter or darker
    {
      const jb: MeshData[] = [];
      const ta: MeshData[] = [];
      const tb: MeshData[] = [];
      const inside = (x: number, z: number) => Math.hypot(x, z) < PR - 0.35 && riverGap(PX + x, PZ + z) > 1.0;
      for (let zr = -PR; zr < PR; zr += 1.2) {
        const row = Math.round((zr + PR) / 1.2);
        const off = row % 2 ? 0.9 : 0;
        for (let xr = -PR - 1.8 + off; xr < PR; xr += 1.8) {
          const x0 = xr + 0.04, x1 = xr + 1.76, z0 = zr + 0.04, z1 = zr + 1.16;
          if (!(inside(x0, z0) && inside(x1, z0) && inside(x0, z1) && inside(x1, z1))) continue;
          const h = pr();
          if (h < 0.22) ta.push(quadXZ(x0, z0, x1, z1, Y0 + 0.004));
          else if (h < 0.4) tb.push(quadXZ(x0, z0, x1, z1, Y0 + 0.004));
        }
        // joints
        const zc = zr;
        const c = Math.sqrt(Math.max(0, (PR - 0.4) * (PR - 0.4) - Math.min(zc * zc, (zc + 1.2) * (zc + 1.2))));
        for (let xr = -c; xr < c - 0.9; xr += 0.9) if (inside(xr + 0.45, zc)) jb.push(quadXZ(xr, zc - 0.03, xr + 0.9, zc + 0.03, Y0 + 0.002));
        for (let xr = -PR - 1.8 + off; xr < PR; xr += 1.8) {
          if (inside(xr, zc + 0.1) && inside(xr, zc + 1.1)) jb.push(quadXZ(xr - 0.03, zc, xr + 0.03, zc + 1.2, Y0 + 0.002));
        }
      }
      const pushAll = (list: MeshData[], m: Material, tag: string) => {
        const b = new MeshBuilder();
        for (const q of list) b.add(q);
        for (const d of b.done()) part(tag, m, false, 0, d, TRS(PX, 0, PZ));
      };
      pushAll(jb, jointM, "plzJoint");
      pushAll(ta, tileA, "plzTileA");
      pushAll(tb, tileB, "plzTileB");
    }
    part("plzRing1", creamM, false, 0, cutMesh(ring(PR - 2.4, PR - 2.0, 200), (x, z) => riverGap(x + PX, z + PZ) < 1.0), TRS(PX, Y0 + 0.006, PZ));
    part("plzRing2", creamM, false, 0, cutMesh(ring(PR - 4.6, PR - 4.35, 200), (x, z) => riverGap(x + PX, z + PZ) < 1.0), TRS(PX, Y0 + 0.006, PZ));

    // ---- the river (its path was worked out above): clear water over a sandy bed, no walls, so the buggy can drive straight in
    const BZ = -1.2; // where the plaza bridge crosses
    const BH = BRIDGE_H;
    const WYR = -0.22; // the river's surface: a hand below the meadow, with a steep, soft bank
    const DEPTH_K = 3.6; // same depth-to-colour factor as the ponds: one water
    const RP = river.pts;
    const noGoBridge = (x: number, z: number): boolean => {
      for (const q of terrain.bridges) {
        const dx = x - q.x, dz = z - q.z;
        const u = dx * Math.sin(q.yaw) + dz * Math.cos(q.yaw), v = dx * Math.cos(q.yaw) - dz * Math.sin(q.yaw);
        if (Math.abs(u) < q.span / 2 + q.ramp + 1.5 && Math.abs(v) < q.width / 2 + 1.5) return true;
      }
      return roadClearance(x, z) < 1.8;
    };
    {
      const ch = terrain.channel;
      const N = RP.length - 1;
      // the stretch that is dug (up to where the bed climbs back to the meadow at the shore)
      let i0 = 0, i1 = N;
      while (i0 < N && !(ch && ch.fade(Math.hypot(RP[i0].x, RP[i0].z)) > 0.004)) i0++;
      while (i1 > i0 && !(ch && ch.fade(Math.hypot(RP[i1].x, RP[i1].z)) > 0.004)) i1--;
      const sec = (i: number) => {
        const a0 = RP[Math.max(0, i - 1)], b0 = RP[Math.min(N, i + 1)];
        const tl = Math.hypot(b0.x - a0.x, b0.z - a0.z) || 1;
        return { nx: (b0.z - a0.z) / tl, nz: -(b0.x - a0.x) / tl };
      };
      const bedAt = (g: number, r: number) => 0.03 - RIVER_DEPTH * bankProfile(g) * (ch ? ch.fade(r) : 0) + 0.014 * (1 - bankProfile(g));
      /** a strip along the river: g runs from the outer edge (distance outside the waterline) in towards the middle, mirrored to the other bank */
      const strip = (T: number[], g0: number, yOf: (g: number, r: number) => number) => {
        const nc = T.length * 2 - 1;
        const pos: number[] = [], nor: number[] = [], gs: number[] = [], rs: number[] = [], idx: number[] = [];
        for (let i = i0; i <= i1; i++) {
          const { nx, nz } = sec(i);
          const hw = RP[i].hw, r = Math.hypot(RP[i].x, RP[i].z);
          const G = T.map((t) => g0 - (g0 + hw) * t);
          const row: { off: number; g: number }[] = [];
          for (let k = 0; k < G.length; k++) row.push({ off: -(hw + G[k]), g: G[k] });
          for (let k = G.length - 2; k >= 0; k--) row.push({ off: hw + G[k], g: G[k] });
          const ys = row.map((q) => yOf(q.g, r));
          row.forEach((q, k) => {
            pos.push(RP[i].x + nx * q.off, ys[k], RP[i].z + nz * q.off);
            const ka = Math.max(0, k - 1), kb = Math.min(row.length - 1, k + 1);
            const sl = (ys[kb] - ys[ka]) / Math.max(1e-3, row[kb].off - row[ka].off);
            const nl = Math.hypot(sl, 1);
            nor.push((-sl * nx) / nl, 1 / nl, (-sl * nz) / nl);
            gs.push(q.g); rs.push(r);
          });
        }
        for (let i = 0; i < i1 - i0; i++) for (let j = 0; j < nc - 1; j++) {
          const a1 = i * nc + j, b1 = a1 + nc;
          idx.push(a1, a1 + 1, b1, a1 + 1, b1 + 1, b1);
        }
        return { pos, nor, idx, gs, rs };
      };
      if (ch && i1 > i0) {
        // the trench: banks that fall away into a sandy bed
        const tr = strip([0, 0.07, 0.14, 0.22, 0.33, 0.46, 0.62, 0.8, 1], BANK_OUT, bedAt);
        const tm: MeshData = { pos: tr.pos, nor: tr.nor, idx: tr.idx };
        fixWinding(tm);
        part("riverBed", Object.assign(mat("#b4a074", { spec: 0.06, shade: 0.25 }), { trail: 1 }), false, 0, tm);
        // the water: its depth is measured down to that bed, so the colour is exactly the ponds' and the sea's
        const wt = strip([0, 0.12, 0.26, 0.42, 0.62, 0.8, 1], 0.25, () => WYR);
        const dep = wt.gs.map((g, k) => Math.max(0, WYR - bedAt(g, wt.rs[k])) * DEPTH_K);
        // wet banks: the water creeps up the bed and the shallows are lighter
        if (nature) nature.addWater(new Float32Array(wt.pos), new Float32Array(dep), new Float32Array(dep.length).fill(1), new Uint16Array(wt.idx));
        else {
          const wm: MeshData = { pos: wt.pos, nor: wt.pos.map((_, k) => (k % 3 === 1 ? 1 : 0)), idx: wt.idx };
          fixWinding(wm);
          part("plzWater", mat("#39c6c0", { spec: 0.6, shine: 60 }), false, 0, wm);
        }
      }
      // a stone kerb along the water where it runs over the plaza
      {
        const kp: number[] = [], kn: number[] = [], ki: number[] = [];
        let n = 0;
        for (let i = 0; i <= N; i++) {
          if (Math.hypot(RP[i].x - PX, RP[i].z - PZ) > PR - 0.3) continue;
          const { nx, nz } = sec(i);
          for (const sd of [-1, 1]) {
            const o0 = sd * (RP[i].hw + 0.15), o1 = sd * (RP[i].hw + 1.35);
            kp.push(RP[i].x + nx * o0, Y0 + 0.02, RP[i].z + nz * o0, RP[i].x + nx * o1, Y0 + 0.02, RP[i].z + nz * o1);
            kn.push(0, 1, 0, 0, 1, 0);
          }
          if (n > 0) for (let q = 0; q < 2; q++) { const a1 = (n - 1) * 4 + q * 2, b1 = a1 + 4; ki.push(a1, a1 + 1, b1, a1 + 1, b1 + 1, b1); }
          n++;
        }
        if (n > 1) {
          const km: MeshData = { pos: kp, nor: kn, idx: ki };
          fixWinding(km);
          part("riverKerb", mat("#a39a8c", { spec: 0.06, shade: 0.3 }), false, 0, km);
        }
      }
      // the banks: pebbles and boulders along the edge, reeds on the stretches outside the plaza
      for (let i = 2; i < RP.length - 2; i += 2) {
        if (Math.hypot(RP[i].x, RP[i].z) > R0 - 3) continue;
        const a0 = RP[i - 1], b0 = RP[i + 1];
        const tl = Math.hypot(b0.x - a0.x, b0.z - a0.z) || 1;
        const nx = (b0.z - a0.z) / tl, nz = -(b0.x - a0.x) / tl;
        const sd = pr() < 0.5 ? -1 : 1;
        const off = RP[i].hw + 0.5 + pr() * 1.2;
        const bx0 = RP[i].x + nx * sd * off, bz0 = RP[i].z + nz * sd * off;
        if (i % 8 === 0 && !noGoBridge(bx0, bz0)) put(boulders(pr).parts, bx0, 0, bz0, pr() * 6.28, 0.22 + pr() * 0.35);
        const outside = Math.hypot(RP[i].x - PX, RP[i].z - PZ) > PR + 1;
        if (outside && useReal && i % 4 === 0 && !noGoBridge(RP[i].x, RP[i].z)) {
          const t = reedPond[i % reedPond.length];
          put(t.parts, RP[i].x + nx * -sd * (RP[i].hw - 0.1), -0.02, RP[i].z + nz * -sd * (RP[i].hw - 0.1), pr() * 6.28, 0.8 + pr() * 0.7);
        }
      }
    }
    // ---- bridges: a level deck of planks between two smooth approaches, side rails you cannot drive through, and piles in the water
    const woodA = mat("#b57e49", { spec: 0.12, shade: 0.3 });
    const woodB = mat("#9a6636", { spec: 0.12, shade: 0.3 });
    const woodC = mat("#7a4f2b", { spec: 0.1, shade: 0.3 });
    const slab = (x0: number, y0: number, x1: number, y1: number, z0: number, z1: number, th: number): MeshData => {
      const T = [[x0, y0, z0], [x0, y0, z1], [x1, y1, z1], [x1, y1, z0]];
      const B = T.map(([x, y, z]) => [x, y - th, z]);
      const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2 - th / 2, cz = (z0 + z1) / 2;
      const o: MeshData = { pos: [], nor: [], idx: [] };
      const quad = (a: number[], b: number[], c: number[], d: number[]) => {
        let nx = (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]);
        let ny = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
        let nz = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
        const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
        const mx = (a[0] + c[0]) / 2 - cx, my = (a[1] + c[1]) / 2 - cy, mz = (a[2] + c[2]) / 2 - cz;
        const flip = nx * mx + ny * my + nz * mz < 0;
        const base = o.pos.length / 3;
        for (const v of [a, b, c, d]) { o.pos.push(v[0], v[1], v[2]); o.nor.push(flip ? -nx : nx, flip ? -ny : ny, flip ? -nz : nz); }
        if (flip) o.idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
        else o.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
      };
      quad(T[0], T[1], T[2], T[3]);
      quad(B[3], B[2], B[1], B[0]);
      quad(T[0], T[3], B[3], B[0]);
      quad(T[2], T[1], B[1], B[2]);
      quad(T[1], T[0], B[0], B[1]);
      quad(T[3], T[2], B[2], B[3]);
      return o;
    };
    for (const bd of bridgeDefs) {
      const half = bd.span / 2 + bd.ramp;
      const prof = (u: number) => bridgeProfile(bd, Math.abs(u));
      /** the rails come down to knee height over the last two metres, so the ends of the bridge are clean and the buggy is led in */
      const taper = (u: number) => 0.3 + 0.7 * sstep(0, 2.6, half - Math.abs(u));
      // the mesh is built in the bridge's own frame (x along the road, z across) and turned into place
      const xf = TRS(bd.x, bd.y0, bd.z, 0, bd.yaw - Math.PI / 2);
      const nP = Math.max(8, Math.round((half * 2) / 0.92));
      const dz = bd.width / 2;
      for (let i = 0; i < nP; i++) {
        const u0 = -half + (i * half * 2) / nP, u1 = u0 + (half * 2) / nP - 0.05;
        part("plzPlank", i % 2 ? woodA : woodB, true, 1, slab(u0, prof(u0), u1, prof(u1), -dz + 0.1, dz - 0.1, 0.18), xf);
      }
      // two long beams under the deck, and piles standing in the water
      for (const sd of [-1, 1]) {
        const SEG = 14;
        for (let i = 0; i < SEG; i++) {
          const u0 = -half + (i * half * 2) / SEG, u1 = u0 + (half * 2) / SEG;
          part("plzBeam", woodC, false, 1, slab(u0, prof(u0) - 0.17, u1, prof(u1) - 0.17, sd * (dz - 0.9) - 0.13, sd * (dz - 0.9) + 0.13, 0.3), xf);
        }
        for (const u of [-bd.span / 2 + 0.6, bd.span / 2 - 0.6]) {
          const cyw = Math.cos(bd.yaw), syw = Math.sin(bd.yaw);
          const px0 = bd.x + syw * u + cyw * sd * (dz - 0.9), pz0 = bd.z + cyw * u - syw * sd * (dz - 0.9);
          const top = bd.y0 + prof(u) - 0.2, bot = -1.1;
          part("plzPile", woodC, true, 1, roundedBox(0.34, top - bot, 0.34, 0.08, 1), TRS(px0, (top + bot) / 2, pz0, 0, bd.yaw));
        }
      }
      // under the deck: invisible walls wherever the bank or the bed climbs up into the planks (the buggy needs UNDER_CLEAR of headroom),
      // so the river is a tunnel the buggy can drive through but never squeeze into the deck
      if (terrain.channel) {
        const ch = terrain.channel, cy2 = Math.cos(bd.yaw), sy2 = Math.sin(bd.yaw);
        for (let u = -half; u <= half + 1e-6; u += 0.6) {
          for (let v = -dz - 0.4; v <= dz + 1e-6; v += 0.6) {
            const wx = bd.x + sy2 * u + cy2 * v, wz = bd.z + cy2 * u - sy2 * v;
            const base = -ch.depth(wx, wz);
            if (base >= -0.01) continue; // dry ground: the buggy cannot be below the deck here
            if (base + UNDER_CLEAR > prof(u) - 0.42 - 0.03) colliders.push({ x: wx, z: wz, r: 0.3, h: 3, uw: true, dh: prof(u) });
          }
        }
        // the piles that stand in the water are solid too
        for (const sd of [-1, 1]) for (const u of [-bd.span / 2 + 0.6, bd.span / 2 - 0.6]) {
          colliders.push({ x: bd.x + sy2 * u + cy2 * sd * (dz - 0.9), z: bd.z + cy2 * u - sy2 * sd * (dz - 0.9), r: 0.3, h: 3, uw: true, dh: prof(u) });
        }
      }
      // stone thresholds where the deck meets the road, and a taller post at each rail end
      for (const e of [-1, 1]) {
        const cyw = Math.cos(bd.yaw), syw = Math.sin(bd.yaw);
        part("plzSill", mat("#a39a8c", { spec: 0.08, shade: 0.3 }), false, 1, roundedBox(bd.width + 0.9, 0.16, 0.7, 0.05, 1), TRS(bd.x + syw * e * (half - 0.2), bd.y0 + 0.02, bd.z + cyw * e * (half - 0.2), 0, bd.yaw));
        for (const sd of [-1, 1]) {
          const zz = sd * (dz - 0.15);
          part("plzPost", woodC, true, 1, roundedBox(0.3, 0.8, 0.3, 0.06, 1), TRS(bd.x + syw * e * (half - 0.05) + cyw * zz, bd.y0 + 0.4, bd.z + cyw * e * (half - 0.05) - syw * zz, 0, bd.yaw));
        }
      }
      // rails: posts every other plank + two rails each side, along the whole bridge, with a solid collider under every post
      for (const sd of [-1, 1]) {
        const zz = sd * (dz - 0.15);
        for (let i = 0; i <= nP; i += 2) {
          const u = -half + (i * half * 2) / nP;
          const cyw = Math.cos(bd.yaw), syw = Math.sin(bd.yaw);
          { const tp = taper(u); part("plzPost", woodC, true, 1, roundedBox(0.2, 1.1 * tp, 0.2, 0.05, 1), TRS(bd.x + syw * u + cyw * zz, bd.y0 + prof(u) + 0.55 * tp, bd.z + cyw * u - syw * zz, 0, bd.yaw)); }
        }
        for (const hy of [0.55, 1.0]) {
          for (let i = 0; i < nP; i += 1) {
            const u0 = -half + (i * half * 2) / nP, u1 = u0 + (half * 2) / nP;
            part("plzRail", woodC, true, 1, slab(u0, prof(u0) + hy * taper(u0) + 0.06, u1, prof(u1) + hy * taper(u1) + 0.06, zz - 0.07, zz + 0.07, 0.12), xf);
          }
        }
        const sy = Math.sin(bd.yaw), cy = Math.cos(bd.yaw);
        for (let u = -half; u <= half + 1e-6; u += 0.9) {
          const wx = bd.x + sy * u + cy * zz, wz = bd.z + cy * u - sy * zz;
          colliders.push({ x: wx, z: wz, r: 0.32, h: bd.y0 + prof(u) + 1.05, deck: true, dh: prof(u) });
        }
      }
    }
    {
      const pb = bridgeDefs[bridgeDefs.length - 1];
      plazaTagDefs.push({ text: "Cross the bridge", x: pb.x, y: BH + 2.9, z: pb.z });
    }

    // ---- lamp-posts: the slim iron posts with a small lantern from the reference. They are real props now (see the toys below):
    // here only the places are chosen, away from the water, the bridge and its ramps
    {
      const bx = PX + riverX(BZ), bz = PZ + BZ;
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) dynDefs.push({ kind: "lamp", x: bx + sx * 8.6, z: bz + sz * 4.4, yaw: 0 });
      for (let k = 0; k < 7; k++) {
        const a = Math.PI * 0.62 + k * 0.5;
        const lx = PX + Math.cos(a) * (PR - 2.6), lz = PZ + Math.sin(a) * (PR - 2.6);
        if (riverGap(lx, lz) < 3.4) continue;
        dynDefs.push({ kind: "lamp", x: lx, z: lz, yaw: 0 });
      }
    }

    // ---- autumn trees: the island's own oaks and birches (trunk with root flare, boughs, ragged canopy) in autumn colours
    const AUT: [string, string, string] = ["aleaf0", "aleaf1", "aleaf2"];
    const AUTB: [string, string, string] = ["aleaf3", "aleaf1", "aleaf3"];
    const autOaks = pool(5, 41, (r) => asTree(oak(r, false, AUT)));
    const autBirches = pool(3, 43, (r) => asTree(birch(r, AUTB)));
    const autumnTree = (x: number, z: number, sc: number, k: number) => {
      const bi = k % 4 === 3;
      const t = bi ? autBirches[k % autBirches.length] : autOaks[k % autOaks.length];
      put(t.parts, x, Y0, z, pr() * 6.28, bi ? sc * 1.15 : sc * 1.25);
      colliders.push({ x, z, r: 0.5 * sc, h: 6 });
      taken.push({ x, z, r: 1.4 * sc });
    };
    {
      const nT = 15;
      for (let k = 0; k < nT; k++) {
        const a = (k / nT) * Math.PI * 2 + pr() * 0.22;
        if (Math.sin(a) > 0.82 && Math.abs(Math.cos(a)) < 0.55) continue; // leave the south side open: the way in
        const d = PR - 1.4 + pr() * 4.2;
        const x = PX + Math.cos(a) * d, z = PZ + Math.sin(a) * d;
        if (riverGap(x, z) < 3.4) continue;
        autumnTree(x, z, 0.95 + pr() * 0.5, k);
      }
      autumnTree(PX + 12.5, PZ + 4, 0.9, 1);
      autumnTree(PX + 11.5, PZ - 7, 1.0, 3);
    }

    // ---- benches by the water (props you can shove about), a camp fire with log seats (lit at night), and a barrel
    {
      for (const sz of [-1, 1]) {
        const zz = PZ + 6 + sz * 3.4;
        dynDefs.push({ kind: "bench", x: PX + riverX(zz - PZ) - RIVER_W / 2 - 2.6, z: zz, yaw: Math.PI / 2 });
      }
      // two stacks of pale stone blocks, each topped with a lantern
      dynDefs.push({ kind: "stack", x: PX + 13.6, z: PZ - 1.5, yaw: 0.4 });
      dynDefs.push({ kind: "stack", x: PX - 12.8, z: PZ + 7.6, yaw: 2.2 });
      const fx = PX - 8.5, fz = PZ + 9;
      const cf = campfire(pr);
      put(cf.parts, fx, 0.05, fz, 0);
      colliders.push({ x: fx, z: fz, r: 0.85, h: 2 });
      fires.push([fx, 0.55, fz]);
      for (let k = 0; k < 3; k++) {
        const a = 3.4 + k * 1.1;
        dynDefs.push({ kind: "log", x: fx + Math.sin(a) * 2.8, z: fz + Math.cos(a) * 2.8, yaw: a + Math.PI / 2 });
      }
      const bn2 = barrel();
      put(bn2.parts, PX + 12.6, 0.05, PZ + 8.8, 0);
      colliders.push({ x: PX + 12.6, z: PZ + 8.8, r: 0.5, h: 2 });
    }
    plazaTagDefs.push({ text: "Great works!", x: PX - 7.4, y: 3.6, z: PZ - 5.2 });
    plazaTagDefs.push({ text: "Welcome to the plaza", x: PX, y: 2.4, z: PZ + PR - 1.2 });
    plazaTagDefs.push({ text: "Knock them over", x: PX - 7.4, y: 3.2, z: PZ - 1.4 });
  }


  // houses: the baked thatched cottage (or, if it cannot load, simple procedural houses)
  const cottageMats = new Map<SmdlGroup, Material>();
  const cotMat = (g: SmdlGroup): Material => {
    let c = g.color;
    if (g.name.includes("moss_ivy")) c = [0.42, 0.52, 0.25]; // the roof: mossy thatch
    if (g.name.includes("straw")) c = [0.74, 0.6, 0.34];
    if (g.name.includes("lime_plaster")) c = [0.93, 0.87, 0.74];
    const hex = "#" + c.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, "0")).join("");
    return mat(hex, { spec: 0.05 + g.metal * 0.4, shine: 14 + (1 - g.rough) * 60, emissive: g.emissive > 0 ? 0.85 : 0 });
  };
  const chimneys: Vec3[] = [];
  for (let i = 0; i < 10; i++) {
    const s = spot(4.6, 24, PLAY_R - 6, 120);
    if (!s) continue;
    const [x, z] = s;
    const yaw = Math.atan2(-x, -z) + (rand() - 0.5) * 0.5;
    claim(x, z, 4.6, 6, false);
    mapHouses.push([x, z, yaw]);
    if (cottageModel) {
      const CS = 1.5;
      for (const g of cottageModel.groups) {
        if (g.alpha < 1) continue; // the chimney smoke is drawn as drifting puffs instead
        const cm = cottageMats.get(g) ?? cottageMats.set(g, cotMat(g)).get(g)!;
        part("cot" + g.cls + g.name, cm, g.emissive === 0, 1, { pos: Array.from(g.pos), nor: Array.from(g.nor), idx: Array.from(g.idx) }, TRS(x, 0, z, 0, yaw, 0, CS));
      }
      const c0 = L2W(x, z, yaw, -0.2, 0), c1 = L2W(x, z, yaw, 2.7, -0.2), c2 = L2W(x, z, yaw, -3.5, 0);
      colliders.push({ x: c0[0], z: c0[1], r: 2.6, h: 6 }, { x: c1[0], z: c1[1], r: 1.0, h: 6 }, { x: c2[0], z: c2[1], r: 1.5, h: 2 });
      const ch = L2W(x, z, yaw, 1.62 * CS, -0.15 * CS);
      chimneys.push([ch[0], 5.1 * CS, ch[1]]);
      continue;
    }
    const w = 3.6 + rand() * 1.2;
    const wm = wallCols[i % 3];
    part("hw" + (i % 3), wm, true, 1, roundedBox(w, 3.0, 3.4, 0.35), TRS(x, 1.5, z, 0, yaw));
    part("hr" + (i % 3), roofCols[i % 3], true, 1, cylinder(0.05, w * 0.82, 2.0, 4), TRS(x, 4.0, z, 0, yaw + Math.PI / 4, 0, 1, 1, 0.86));
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    part("win", winM, false, 1, roundedBox(0.9, 0.9, 0.12, 0.1, 1), TRS(x + fx * 1.72 + Math.cos(yaw) * 1.0, 1.9, z + fz * 1.72 - Math.sin(yaw) * 1.0, 0, yaw));
    part("door", doorM, false, 1, roundedBox(0.9, 1.5, 0.14, 0.1, 1), TRS(x + fx * 1.72 - Math.cos(yaw) * 0.8, 0.8, z + fz * 1.72 + Math.sin(yaw) * 0.8, 0, yaw));
    for (const o of [[-1.2, -1.2], [1.2, -1.2], [-1.2, 1.2], [1.2, 1.2]]) {
      const lx = x + Math.cos(yaw) * o[0] * (w / 3.2) + Math.sin(yaw) * o[1];
      const lz = z - Math.sin(yaw) * o[0] * (w / 3.2) + Math.cos(yaw) * o[1];
      colliders.push({ x: lx, z: lz, r: 1.45, h: 6 });
    }
  }
  // clouds below / around the island
  const cloudM = mat("#ffffff", { spec: 0.05, shade: 0.18 });
  for (let i = 0; i < (useReal ? 0 : 22); i++) {
    const a = rand() * Math.PI * 2;
    const d = ISLAND_R + 6 + rand() * 60;
    const y = -9 - rand() * 14;
    const sc = 3 + rand() * 4;
    for (let j = 0; j < 4; j++) {
      part("cloud", cloudM, false, 1, sphere(1, 9, 6), TRS(Math.cos(a) * d + (j - 1.5) * sc * 0.9, y + (j % 2) * sc * 0.25, Math.sin(a) * d, 0, 0, 0, sc * (0.7 + 0.2 * (j % 2)), sc * 0.55, sc * 0.7));
    }
  }


  // ---------------------------------------------------------------------------------------------- the painted map + the meadow
  const patches: { x: number; z: number; r: number }[] = [];
  for (let i = 0; i < 24; i++) {
    const a = rr2() * 6.28, d = 12 + Math.sqrt(rr2()) * (R0 - 26);
    patches.push({ x: Math.cos(a) * d, z: Math.sin(a) * d, r: 5 + rr2() * 8 });
  }
  for (const q of ponds) patches.push({ x: q.x, z: q.z, r: q.r * 2.1 });
  const pondShapes: V2[][] = ponds.map((q) => {
    const o: V2[] = [];
    for (let k = 0; k < 40; k++) {
      const th = (k / 40) * Math.PI * 2;
      const r = pondR(q, th) * 1.12 + 1.1;
      o.push([q.x + Math.cos(th) * r, q.z + Math.sin(th) * r]);
    }
    return o;
  });
  const islandMask = paintMask({ zones: zones.map((q) => q.pos), pondShapes, ramps: terrain.ramps.map((q) => ({ x: q.x, z: q.z, yaw: q.yaw })), patches, plazas: [...(plaza ? [{ x: plaza.x, z: plaza.z, r: plaza.R + 1.2 }] : []), ...(worksSpot ? [{ x: worksSpot.x, z: worksSpot.z, r: worksSpot.R + 1 }] : []), ...(nameSpot ? [-2, -1, 0, 1, 2].map((k) => ({ x: nameSpot![0] + k * 2.5, z: nameSpot![1], r: 4.9 })) : [])], rivers: river.pts.length ? [{ pts: river.pts.map((q) => [q.x, q.z] as V2), w: RIVER_W + 1.2, ws: river.pts.map((q) => 2 * (q.hw + 1.6)), hole: river.pts.map((q) => (terrain.channel && terrain.channel.fade(Math.hypot(q.x, q.z)) > 0.004 ? 2 * (q.hw + BANK_OUT - 0.15) : 0)) }] : [] });
  if (nature && islandMask.data) {
    nature.setMask(islandMask.data, MASK_SIZE, MASK_HALF);
    renderer.maskHalf = MASK_HALF;
    // a dense lawn close to the camera and a wider meadow of bigger blades beyond it
    nature.buildGrass(
      [
        // three layers so the meadow fills the whole island: a packed lawn around the buggy, a mid meadow, and big blades far out
        { chunks: lite ? 3 : 4, tufts: 3200, win: lite ? 26 : 32, scale: 1.0 },
        { chunks: lite ? 3 : 4, tufts: 3200, win: lite ? 52 : 58, scale: 1.45, far: true },
        { chunks: lite ? 3 : 4, tufts: 3200, win: lite ? 92 : 102, scale: 1.75, far: true },
        { chunks: lite ? 3 : 4, tufts: 3200, win: lite ? 125 : 155, scale: 2.1, far: true },
      ],
      mulberry32(99),
    );
    // the adaptive quality trims the meadow only after the resolution is spent, and never below grassFloor (a bare ring round the buggy looks broken)
  }

  // upload baked groups
  for (const e of builders.values()) {
    const datas = e.b.done();
    const box: [number, number, number, number, number, number] = [1e9, -1e9, 1e9, -1e9, 1e9, -1e9];
    for (const d of datas) {
      for (let i = 0; i < d.pos.length; i += 3) {
        const x = d.pos[i], y = d.pos[i + 1], z = d.pos[i + 2];
        if (x < box[0]) box[0] = x;
        if (x > box[1]) box[1] = x;
        if (y < box[2]) box[2] = y;
        if (y > box[3]) box[3] = y;
        if (z < box[4]) box[4] = z;
        if (z > box[5]) box[5] = z;
      }
    }
    const meshes = datas.map((d) => renderer.uploadMesh(new Float32Array(d.pos), new Float32Array(d.nor), new Uint16Array(d.idx)));
    groups.push({ mat: e.mat, meshes, casts: e.casts, layer: e.layer, box, vis: true, shadowVis: true });
  }
  const up = (d: MeshData): GpuMesh => renderer.uploadMesh(new Float32Array(d.pos), new Float32Array(d.nor), new Uint16Array(d.idx));

  // ------------------------------------------------------------------------------------------------ the buggy
  const M = {
    body: mat("#f2976c", { spec: 0.65, shine: 70 }),
    trim: mat("#fff1dc", { spec: 0.55, shine: 60 }),
    dark: mat("#2d2a35", { spec: 0.5, shine: 60 }),
    tire: mat("#2b2930", { spec: 0.25, shine: 30 }),
    hub: mat("#f6a8a0", { spec: 0.6, shine: 60 }),
    head: mat("#fff3b8", { spec: 0.9, shine: 90, emissive: 0.8 }),
    tail: mat("#ff6f6f", { spec: 0.6, emissive: 0.5 }),
    seat: mat("#7e6bd1", { spec: 0.4 }),
    glass: mat("#a9def2", { spec: 1.0, shine: 100, emissive: 0.2 }),
  };
  type CarPart = { mesh: GpuMesh; mat: Material; sh?: boolean };
  const car: CarPart[] = [];
  const carBuild = new Map<Material, MeshBuilder>();
  const cp = (m: Material, mesh: MeshData, xf: Mat4) => {
    let b = carBuild.get(m);
    if (!b) carBuild.set(m, (b = new MeshBuilder()));
    b.add(mesh, xf);
  };
  cp(M.body, roundedBox(2.3, 0.62, 4.3, 0.26, 2), TRS(0, 0.86, 0));
  cp(M.body, roundedBox(1.9, 0.5, 1.5, 0.22, 2), TRS(0, 1.0, 1.35));
  cp(M.trim, roundedBox(2.0, 0.75, 1.2, 0.3, 2), TRS(0, 1.25, -1.62));
  cp(M.seat, roundedBox(1.55, 0.22, 1.5, 0.1, 1), TRS(0, 1.17, -0.4));
  cp(M.seat, roundedBox(1.55, 0.7, 0.24, 0.1, 1), TRS(0, 1.45, -1.0, -0.12));
  cp(M.dark, roundedBox(2.0, 0.28, 0.34, 0.13, 1), TRS(0, 0.7, 2.28));
  cp(M.dark, roundedBox(2.0, 0.28, 0.34, 0.13, 1), TRS(0, 0.7, -2.28));
  cp(M.trim, roundedBox(1.7, 0.1, 0.9, 0.04, 1), TRS(0, 1.34, 1.2, 0.0));
  cp(M.glass, roundedBox(1.7, 0.5, 0.08, 0.04, 1), TRS(0, 1.62, 0.9, -0.5));
  cp(M.dark, torus(0.3, 0.055, 14, 6), TRS(0, 1.55, 0.35, -0.9));
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) cp(M.trim, roundedBox(0.62, 0.2, 1.2, 0.09, 1), TRS(sx * 1.13, 1.0, sz * 1.38));
    cp(M.head, sphere(0.23, 10, 8), TRS(sx * 0.7, 1.02, 2.08, 0, 0, 0, 1, 1, 0.7));
    cp(M.tail, sphere(0.2, 10, 8), TRS(sx * 0.82, 1.1, -2.1, 0, 0, 0, 1, 1, 0.7));
  }
  cp(M.dark, cylinder(0.035, 0.035, 1.2, 6), TRS(0.8, 1.9, -1.9));
  cp(M.head, sphere(0.14, 8, 6), TRS(0.8, 2.52, -1.9));
  for (const [m, b] of carBuild) for (const d of b.done()) car.push({ mesh: up(d), mat: m });

  let tireB = new MeshBuilder();
  tireB.add(cylinder(0.5, 0.5, 0.42, 18));
  let tireMesh = up(tireB.done()[0]);
  const hubB = new MeshBuilder();
  hubB.add(cylinder(0.27, 0.27, 0.47, 16));
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    hubB.add(roundedBox(0.1, 0.5, 0.08, 0.03, 1), TRS(Math.cos(a) * 0.28, 0, Math.sin(a) * 0.28, 0, -a));
  }
  const hubMesh = up(hubB.done()[0]);
  const WHEELS: [number, number, number][] = [[-1.18, 0.5, 1.42], [1.18, 0.5, 1.42], [-1.18, 0.5, -1.42], [1.18, 0.5, -1.42]];
  // ---- the real car: baked glTF groups, one flat material each; the four wheels share one mesh
  const wheelParts: CarPart[] = [];
  let wheelRoll = Math.PI / 2;
  /** where the driver sits (car space) and how big he is */
  let seat: [number, number, number] = [0, 1.28, -0.5];
  if (carModel) {
    const carMat = (g: SmdlGroup): Material => {
      let c = g.color;
      const n = g.name;
      // a cleaner paint job than the wasteland original: warm sage-olive body, rust on the lower panels
      if (n.includes("Wasteland_Body")) c = [0.42, 0.5, 0.3];
      else if (n.includes("Rocker")) c = [0.5, 0.3, 0.17];
      else if (n.includes("Steel_Wheel_Rim")) c = [0.55, 0.5, 0.42];
      else if (n.includes("Rusted_ExoCage")) c = [0.62, 0.42, 0.26];
      else if (n.includes("Chassis")) c = [0.25, 0.22, 0.2];
      const hex = "#" + c.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, "0")).join("");
      const m = mat(hex, { spec: 0.08 + g.metal * 0.6 + (1 - g.rough) * 0.5, shine: 14 + (1 - g.rough) * 110, emissive: g.emissive > 0 ? 0.9 : 0, keepSpec: g.metal > 0.3 });
      if (n.includes("Windshield")) {
        m.spec = 1;
        m.shine = 110;
        m.emissive = [0.04, 0.06, 0.07];
      }
      return m;
    };
    car.length = 0;
    for (const g of carModel.groups) {
      const part: CarPart = { mesh: renderer.uploadMesh(g.pos, g.nor, g.idx), mat: carMat(g), sh: g.pos.length / 3 > 150 };
      if (g.cls === "wheel") wheelParts.push(part);
      else car.push(part);
    }
    const wc = carModel.wheels;
    WHEELS.length = 0;
    for (const k of ["wFL", "wFR", "wRL", "wRR"]) WHEELS.push(wc[k] ?? [0, 0.5, 0]);
    wheelRoll = 0;
    // the shadow of a wheel is just a short cylinder along the axle
    tireB = new MeshBuilder();
    tireB.add(cylinder(0.5, 0.5, 0.4, 14), TRS(0, 0, 0, 0, 0, Math.PI / 2));
    tireMesh = up(tireB.done()[0]);
    seat = [0, 0.98, -0.15];
  }

  // dynamic toys
  // wooden crates: pale boards in a darker frame with corner posts and cross braces
  const crateM = [mat("#c29a62", { spec: 0.07, shade: 0.3 }), mat("#b08754", { spec: 0.07, shade: 0.3 }), mat("#cba474", { spec: 0.07, shade: 0.3 })];
  const crateMesh = up(roundedBox(1.31, 1.31, 1.31, 0.04, 1));
  const crateFrameM = mat("#7a5532", { spec: 0.06, shade: 0.3 });
  const crateExtra: ToyPart[] = (() => {
    const fb = new MeshBuilder();
    const q = 0.6;
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) fb.add(roundedBox(0.15, 1.36, 0.15, 0.03, 1), TRS(sx * q, 0, sz * q));
    for (const sy of [-1, 1]) for (const sz of [-1, 1]) fb.add(roundedBox(1.36, 0.15, 0.15, 0.03, 1), TRS(0, sy * q, sz * q));
    for (const sy of [-1, 1]) for (const sx of [-1, 1]) fb.add(roundedBox(0.15, 0.15, 1.36, 0.03, 1), TRS(sx * q, sy * q, 0));
    for (const sz of [-1, 1]) fb.add(roundedBox(0.1, 1.62, 0.045, 0.015, 1), TRS(0, 0, sz * 0.67, 0, 0, Math.PI / 4));
    for (const sx of [-1, 1]) fb.add(roundedBox(0.045, 1.62, 0.1, 0.015, 1), TRS(sx * 0.67, 0, 0, Math.PI / 4, 0, 0));
    return [{ mesh: up(fb.done()[0]), mat: crateFrameM, cast: false }];
  })();
  const coneBuilder = new MeshBuilder();
  coneBuilder.add(cylinder(0.06, 0.42, 1.0, 14), TRS(0, 0.5, 0));
  coneBuilder.add(roundedBox(1.0, 0.1, 1.0, 0.04), TRS(0, 0.05, 0));
  const coneMesh = up(coneBuilder.done()[0]);
  const coneM = mat("#f2641e", { spec: 0.35, shine: 40, shade: 0.3 });
  // the reflective white collars of a traffic cone
  const coneExtra: ToyPart[] = (() => {
    const cb = new MeshBuilder();
    const rAt = (y: number) => 0.42 - 0.36 * y;
    cb.add(cylinder(rAt(0.58) + 0.012, rAt(0.34) + 0.012, 0.24, 14), TRS(0, 0.46, 0));
    cb.add(cylinder(rAt(0.86) + 0.012, rAt(0.7) + 0.012, 0.16, 14), TRS(0, 0.78, 0));
    return [{ mesh: up(cb.done()[0]), mat: mat("#f4f1ea", { spec: 0.5, shine: 50, shade: 0.2 }), cast: false }];
  })();
  const ballMesh = up(sphere(0.85, 14, 10));
  const ballM = [mat("#ff8fab", { spec: 0.8, shine: 80 }), mat("#ffd166", { spec: 0.8, shine: 80 }), mat("#74c0fc", { spec: 0.8, shine: 80 }), mat("#8ce99a", { spec: 0.8, shine: 80 })];
  const toys: Toy[] = [];
  const propList: Prop[] = [];
  /** nothing is put on a road, a station pad, a ramp, the bridge or in the river: spawn() skips such a spot */
  const spawn = (kind: PropKind, x: number, z: number, m: Material, mesh: GpuMesh, pivotY: number, scale: number, y0 = 0) => {
    const yaw = rand() * 6; // always drawn, so the layout of everything placed afterwards does not depend on what was skipped
    if (noGo(x, z, PROP_DEFS[kind].r * 0.8, 1.9)) return;
    const p = newProp(kind, x, z, yaw, y0);
    propList.push(p);
    toys.push({ p, mat: m, mesh, pivotY, scale, vis: true, shadowVis: true, extra: kind === "crate" ? crateExtra : kind === "cone" ? coneExtra : undefined });
  };
  /** a prop built from several role-tagged parts (lamp-post, bench, lantern...) */
  const spawnParts = (kind: PropKind, x: number, z: number, yaw: number, y0: number, parts: ToyPart[], pivotY: number, glowY?: number, margin = 1.9) => {
    if (noGo(x, z, PROP_DEFS[kind].r * 0.8, margin)) return;
    const p = newProp(kind, x, z, yaw, y0);
    propList.push(p);
    toys.push({ p, mat: parts[0].mat, mesh: parts[0].mesh, pivotY, scale: 1, vis: true, shadowVis: true, extra: parts.slice(1), glowY });
  };
  const toyParts = (parts: Part[]): ToyPart[] => parts.map((q) => ({ mesh: up(q.mesh), mat: rmat(q.role), cast: q.role !== "lampGlass" }));
  /** the smallest sideways shift of a whole group of spots (spiralling out from where it was meant to be) that clears every driving surface */
  const shiftGroup = (pts: [number, number][], r: number): [number, number] => {
    const ok = (dx: number, dz: number) => pts.every((q) => Math.hypot(q[0] + dx, q[1] + dz) < PLAY_R - 4 && !noGo(q[0] + dx, q[1] + dz, r, 1.9));
    if (ok(0, 0)) return [0, 0];
    for (let ring = 1; ring <= 50; ring++) {
      for (let k = 0; k < ring * 8; k++) {
        const a = (k / (ring * 8)) * Math.PI * 2;
        const dx = Math.cos(a) * ring * 1.5, dz = Math.sin(a) * ring * 1.5;
        if (ok(dx, dz)) return [dx, dz];
      }
    }
    return [0, 0];
  };
  // crate pyramid west of the start pad (3 + 2 + 1: knock out the bottom and the rest comes down), slalom cones east, balls north-east
  const CR = 1.62;
  {
    const [dx, dz] = shiftGroup([[-13, -4 - CR], [-13, -4 + CR]], 1.6);
    for (let i = 0; i < 3; i++) spawn("crate", -13 + dx, -4 + dz + (i - 1) * CR, crateM[i % 3], crateMesh, 0, 1);
    for (let i = 0; i < 2; i++) spawn("crate", -13 + dx, -4 + dz + (i - 0.5) * CR, crateM[(i + 1) % 3], crateMesh, 0, 1, 1.35);
    spawn("crate", -13 + dx, -4 + dz, crateM[2], crateMesh, 0, 1, 2.7);
    const cones: [number, number][] = Array.from({ length: 7 }, (_, i) => [9 + i * 2.6, 10 + (i % 2 ? 1.4 : -1.4)]);
    const [cx, cz] = shiftGroup(cones, 0.5);
    cones.forEach((q) => spawn("cone", q[0] + cx, q[1] + cz, coneM, coneMesh, 0.5, 1));
    const balls: [number, number][] = Array.from({ length: 4 }, (_, i) => [8 + i * 1.8, -8 - (i % 2) * 1.5]);
    const [bx, bz] = shiftGroup(balls, 0.9);
    balls.forEach((q, i) => spawn("ball", q[0] + bx, q[1] + bz, ballM[i % 4], ballMesh, 0, 1));
  }
  // more to knock about: a wall of crates, a cone slalom and a pit of balls out in the meadows
  if (crateWall) {
    for (let row = 0; row < 3; row++) for (let i = 0; i < 4 - (row > 1 ? 1 : 0); i++) {
      spawn("crate", crateWall[0] + (i - 1.5 + (row > 1 ? 0.5 : 0)) * 1.5, crateWall[1], crateM[(i + row) % 3], crateMesh, 0, 1, row * 1.35);
    }
  }
  slalom.forEach((q) => spawn("cone", q[0], q[1], coneM, coneMesh, 0.5, 1));
  if (ballSpot) for (let i = 0; i < 9; i++) spawn("ball", ballSpot[0] + ((i % 3) - 1) * 1.9, ballSpot[1] + (Math.floor(i / 3) - 1) * 1.9, ballM[i % 4], ballMesh, 0, 1);
  // ten-pin triangle (bowling alley for the buggy)
  const pinB = new MeshBuilder();
  pinB.add(cylinder(0.25, 0.29, 0.1, 14), TRS(0, 0.05, 0));
  pinB.add(sphere(0.3, 14, 10), TRS(0, 0.5, 0, 0, 0, 0, 1, 1.35, 1));
  pinB.add(cylinder(0.11, 0.2, 0.5, 12), TRS(0, 0.98, 0));
  pinB.add(sphere(0.2, 12, 8), TRS(0, 1.3, 0));
  const pinMesh = up(pinB.done()[0]);
  const pinM = [mat("#fff4df", { spec: 0.7, shine: 80 }), mat("#ffc2d4", { spec: 0.7, shine: 80 }), mat("#bfeadb", { spec: 0.7, shine: 80 })];
  if (bowlSpot) {
    let n = 0;
    for (let row = 0; row < 4; row++) {
      for (let i = 0; i <= row; i++) {
        spawn("pin", bowlSpot[0] + (i - row / 2) * 1.3, bowlSpot[1] + (row - 1.5) * 1.15, pinM[n++ % 3], pinMesh, 0.75, 1.45);
      }
    }
  }

  // bowling lanes right on the road: a ten-pin triangle across the lane every so often, for the buggy to strike through
  {
    const sets: [number, number, number, number][] = [];
    const farFromBridges = (x: number, z: number) => terrain.bridges.every((q) => Math.hypot(q.x - x, q.z - z) > q.span / 2 + q.ramp + 9);
    const farFromZones = (x: number, z: number) => ZONES.every((zz) => { const [zx, zzz] = zonePos(zz); return Math.hypot(zx - x, zzz - z) > ZONE_R + 14; });
    for (let ri = 0; ri < ROADS.length && sets.length < 9; ri++) {
      const pts = ROADS[ri].pts;
      const step = Math.max(6, Math.floor(pts.length / 4));
      for (let i = Math.floor(step / 2); i < pts.length - 2 && sets.length < 9; i += step) {
        const a0 = pts[i], b0 = pts[i + 1];
        const tl = Math.hypot(b0[0] - a0[0], b0[1] - a0[1]) || 1;
        const tx = (b0[0] - a0[0]) / tl, tz = (b0[1] - a0[1]) / tl;
        const x = a0[0], z = a0[1];
        if (Math.hypot(x, z) < 30 || Math.hypot(x, z) > PLAY_R - 12) continue;
        if (plaza && Math.hypot(x - plaza.x, z - plaza.z) < plaza.R + 14) continue;
        if (!farFromBridges(x, z) || !farFromZones(x, z)) continue;
        // the road must be straight here: the pins span 3 m along it
        const c0 = pts[Math.min(pts.length - 1, i + 3)];
        if (Math.abs((c0[0] - a0[0]) * tz - (c0[1] - a0[1]) * tx) > 0.5) continue;
        if (sets.some((q) => Math.hypot(q[0] - x, q[1] - z) < 40)) continue;
        sets.push([x, z, tx, tz]);
      }
    }
    for (const [x, z, tx, tz] of sets) {
      let n = 0;
      const nx = -tz, nz = tx;
      for (let row = 0; row < 4; row++) {
        for (let i = 0; i <= row; i++) {
          const across = (i - row / 2) * 0.98, along = row * 0.86;
          const px = x + nx * across + tx * along, pz = z + nz * across + tz * along;
          const p = newProp("pin", px, pz, rand() * 6, 0.07);
          propList.push(p);
          toys.push({ p, mat: pinM[n++ % 3], mesh: pinMesh, pivotY: 0.75, scale: 1.45, vis: true, shadowVis: true });
        }
      }
    }
  }

  // ---- the name in big letters on the plaza: chunky pale blocks of stone, every one a heavy slab that tips over, slides and clunks like brick
  if (plaza) {
    // real letter shapes: every glyph is a few thick, round-ended strokes (lines and arcs) extruded into a chunky slab
    const LW = 1.5, LH = 2.3, T = 0.58, D = 1.1; // fat, cube-like blocks
    const HW = LW / 2 - T / 2, HH = LH / 2 - T / 2;
    type Seg = [number, number, number, number];
    // blocky capitals built from straight square-ended bars, like bricks stacked into letters
    const GLYPH: Record<string, Seg[]> = {
      H: [[-HW, -HH, -HW, HH], [HW, -HH, HW, HH], [-HW, 0, HW, 0]],
      E: [[-HW, -HH, -HW, HH], [-HW, HH, HW, HH], [-HW, 0, HW * 0.85, 0], [-HW, -HH, HW, -HH]],
      N: [[-HW, -HH, -HW, HH], [HW, -HH, HW, HH], [-HW + 0.05, HH - 0.1, HW - 0.05, -HH + 0.1]],
      A: [[-HW, -HH, -HW * 0.35, HH], [HW, -HH, HW * 0.35, HH], [-HW * 0.35, HH, HW * 0.35, HH], [-HW * 0.6, -0.2, HW * 0.6, -0.2]],
      O: [[-HW, -HH, -HW, HH], [HW, -HH, HW, HH], [-HW, HH, HW, HH], [-HW, -HH, HW, -HH]],
      S: [[-HW, HH, HW, HH], [-HW, 0, -HW, HH], [-HW, 0, HW, 0], [HW, -HH, HW, 0], [-HW, -HH, HW, -HH]],
      G: [[-HW, -HH, -HW, HH], [-HW, HH, HW, HH], [-HW, -HH, HW, -HH], [HW, -HH, HW, 0], [0.05, 0, HW, 0]],
    };
    // white stone with a hint of lavender in the shade (the reference letters are white, shaded violet)
    const palette = ["#f5f1ff", "#f0ebff"].map((c) => mat(c, { spec: 0.16, shine: 26, shade: 0.35 }));
    const glyphMesh = new Map<string, GpuMesh>();
    const meshFor = (ch: string) => {
      let m = glyphMesh.get(ch);
      if (!m) {
        const b = new MeshBuilder();
        for (const [x0, y0, x1, y1] of GLYPH[ch]) {
          const diag = Math.abs(x1 - x0) > 0.05 && Math.abs(y1 - y0) > 0.05;
          const len = Math.hypot(x1 - x0, y1 - y0) + T * (diag ? 0.8 : 1);
          b.add(roundedBox(len, T, D, 0.035, 1), TRS((x0 + x1) / 2, (y0 + y1) / 2, 0, 0, 0, Math.atan2(y1 - y0, x1 - x0)));
        }
        m = up(b.done()[0]);
        glyphMesh.set(ch, m);
      }
      return m;
    };
    const row = (text: string, cx: number, cz: number, seed: number) => {
      const gap = 1.95;
      const x0 = cx - ((text.length - 1) * gap) / 2;
      for (let i = 0; i < text.length; i++) {
        const p = newProp("letter", x0 + i * gap, cz, 0, 0.05);
        propList.push(p);
        toys.push({ p, mat: palette[(i + seed) % palette.length], mesh: meshFor(text[i]), pivotY: 0, scale: 1, vis: true, shadowVis: true });
      }
    };
    // (the name stands only at the start: see below)
    // the name at the start, on a paved pad of its own (the spot was chosen before the meadow was painted, see nameSpot)
    if (nameSpot) {
      const [nx, nz] = nameSpot;
      row("SHOHAG", nx, nz - 2.25, 1);
      row("HOSSEN", nx, nz + 2.25, 4);
    }
    // toys for the plaza: footballs on the cobbles, a small crate tower and a cone slalom (all clear of the water and the bridge)
    // (never on top of the name: the letters have their own paved pad)
    const onName = (x: number, z: number) => !!nameSpot && Math.abs(x - nameSpot[0]) < 9 && Math.abs(z - nameSpot[1]) < 6.2;
    const spawnT = ((...a: Parameters<typeof spawn>) => { if (!onName(a[1], a[2])) spawn(...a); }) as typeof spawn;
    for (let i = 0; i < 4; i++) spawnT("ball", plaza.x - 3.4 + i * 1.9 - 3, plaza.z + 5.6 + (i % 2) * 1.2, ballM[i % 4], ballMesh, 0, 1, 0.05);
    for (let i = 0; i < 2; i++) spawnT("crate", plaza.x - 13, plaza.z + 2.4 + (i - 0.5) * CR, crateM[i % 3], crateMesh, 0, 1, 0.05);
    spawnT("crate", plaza.x - 13, plaza.z + 2.4, crateM[2], crateMesh, 0, 1, 1.4);
    for (let i = 0; i < 5; i++) spawnT("cone", plaza.x - 4.5 + i * 1.6, plaza.z + 12.6 + (i % 2) * 0.8, coneM, coneMesh, 0.5, 1, 0.05);
  }

  // ---- lamp-posts, benches and stacks of stone blocks: real props, so they topple and slide when the buggy hits them
  {
    const lampP = toyParts(lampPost().parts);
    const benchP = toyParts(bench().parts);
    const lanternP = toyParts(lanternBox().parts);
    const logP = toyParts(logSeat().parts);
    const blockMesh = up(paleBlock(1).parts[0].mesh);
    const blockM = rmat("block");
    for (const d of dynDefs) {
      const onPlaza = !!plaza && Math.hypot(d.x - plaza.x, d.z - plaza.z) < plaza.R;
      const y0 = onPlaza ? 0.05 : 0;
      if (d.kind === "lamp") spawnParts("lamp", d.x, d.z, d.yaw, y0, lampP, 2.05, LAMP_GLOW_Y, 0.1);
      else if (d.kind === "bench") spawnParts("bench", d.x, d.z, d.yaw, y0, benchP, 0.55, undefined, 0.1);
      else if (d.kind === "log") spawnParts("log", d.x, d.z, d.yaw, y0, logP, 0, undefined, 0.1);
      else {
        // three blocks on the ground, one on top, a lantern on that
        const c = Math.cos(d.yaw), sn = Math.sin(d.yaw);
        const at = (u: number, v: number): [number, number] => [d.x + c * u + sn * v, d.z - sn * u + c * v];
        const base: [number, number][] = [at(0, 0), at(1.15, 0.2), at(0.45, -1.1)];
        const bp: ToyPart[] = [{ mesh: blockMesh, mat: blockM, cast: true }];
        base.forEach(([x, z], i) => spawnParts("block", x, z, d.yaw + i * 0.35, y0, bp, 0));
        spawnParts("block", base[0][0] + 0.03, base[0][1], d.yaw + 0.2, y0 + 1.02, bp, 0);
        spawnParts("lantern", base[0][0] + 0.03, base[0][1], d.yaw, y0 + 2.04, lanternP, 0, 0);
      }
    }
  }

  // ---- breakables: barrels, picket fences, pumpkins and hay that burst into pieces when the buggy hits them fast
  type BKind = "barrel" | "fence" | "pumpkin" | "hay";
  interface Brk { kind: BKind; x: number; z: number; r: number; yaw: number; alive: boolean; m: Mat4 }
  interface Shard { x: number; y: number; z: number; vx: number; vy: number; vz: number; a: number; b: number; c: number; wa: number; wb: number; wc: number; sx: number; sy: number; sz: number; age: number; mat: Material; life?: number; mesh?: GpuMesh }
  const brkMat: Record<BKind, Material[]> = {
    // explosive drums: red steel with dark rolling hoops and a pale warning band
    barrel: [mat("#c4382b", { spec: 0.45, shine: 50, shade: 0.3 }), mat("#34353b", { spec: 0.5, shine: 40 }), mat("#f0e2b6", { spec: 0.2 })],
    fence: [mat("#d9c9a8", { spec: 0.1 }), mat("#b59b72", { spec: 0.1 })],
    pumpkin: [mat("#ee8a2a", { spec: 0.35, shine: 40 }), mat("#4d6e2a", { spec: 0.1 })],
    hay: [mat("#dcbc5c", { spec: 0.05 }), mat("#b89a42", { spec: 0.05 })],
  };
  const brkMesh: Record<BKind, { mesh: GpuMesh; m: Material }[]> = { barrel: [], fence: [], pumpkin: [], hay: [] };
  {
    const bb = new MeshBuilder();
    bb.add(cylinder(0.43, 0.43, 0.96, 16), TRS(0, 0.49, 0));
    bb.add(cylinder(0.47, 0.47, 0.34, 16), TRS(0, 0.49, 0));
    brkMesh.barrel.push({ mesh: up(bb.done()[0]), m: brkMat.barrel[0] });
    const hb = new MeshBuilder();
    for (const y of [0.1, 0.3, 0.7, 0.9]) hb.add(cylinder(0.46, 0.46, 0.05, 16), TRS(0, y, 0));
    hb.add(cylinder(0.4, 0.4, 0.04, 16), TRS(0, 0.985, 0));
    hb.add(cylinder(0.1, 0.1, 0.07, 8), TRS(0.17, 1.0, 0.12));
    brkMesh.barrel.push({ mesh: up(hb.done()[0]), m: brkMat.barrel[1] });
    const sb = new MeshBuilder();
    sb.add(cylinder(0.482, 0.482, 0.2, 16), TRS(0, 0.5, 0));
    brkMesh.barrel.push({ mesh: up(sb.done()[0]), m: brkMat.barrel[2] });
    const fp = new MeshBuilder();
    for (const x of [-0.95, 0, 0.95]) fp.add(roundedBox(0.14, 1.05, 0.14, 0.03, 1), TRS(x, 0.52, 0));
    brkMesh.fence.push({ mesh: up(fp.done()[0]), m: brkMat.fence[0] });
    const fr = new MeshBuilder();
    for (const y of [0.4, 0.8]) fr.add(roundedBox(2.1, 0.1, 0.05, 0.02, 1), TRS(0, y, 0.07));
    brkMesh.fence.push({ mesh: up(fr.done()[0]), m: brkMat.fence[1] });
    const pk = new MeshBuilder();
    pk.add(sphere(0.5, 14, 10), TRS(0, 0.4, 0, 0, 0, 0, 1, 0.78, 1));
    brkMesh.pumpkin.push({ mesh: up(pk.done()[0]), m: brkMat.pumpkin[0] });
    const ps = new MeshBuilder();
    ps.add(cylinder(0.06, 0.09, 0.22, 8), TRS(0, 0.84, 0));
    brkMesh.pumpkin.push({ mesh: up(ps.done()[0]), m: brkMat.pumpkin[1] });
    const hy = new MeshBuilder();
    hy.add(roundedBox(1.25, 0.8, 0.8, 0.2, 2), TRS(0, 0.4, 0));
    brkMesh.hay.push({ mesh: up(hy.done()[0]), m: brkMat.hay[0] });
  }
  const shardMesh = up(roundedBox(1, 1, 1, 0.12, 1));
  const brks: Brk[] = [];
  const shards: Shard[] = [];
  const addBrk = (kind: BKind, x: number, z: number, r: number, yaw: number) => {
    taken.push({ x, z, r });
    brks.push({ kind, x, z, r, yaw, alive: true, m: TRS(x, 0, z, 0, yaw, 0) });
  };
  {
    // barrel clusters
    for (let k = 0; k < 9; k++) {
      const s = spot(2.2);
      if (!s) continue;
      for (let i = 0; i < 3; i++) {
        const a = rand() * 6.28;
        addBrk("barrel", s[0] + Math.cos(a) * 0.9 * (i ? 1 : 0), s[1] + Math.sin(a) * 0.9 * (i ? 1 : 0), 0.55, rand() * 6);
      }
    }
    // picket fence runs (4 panels each)
    for (let k = 0; k < 8; k++) {
      const s = spot(4.5);
      if (!s) continue;
      const yaw = rand() * Math.PI;
      for (let i = 0; i < 4; i++) {
        const o = (i - 1.5) * 2.0;
        addBrk("fence", s[0] + Math.cos(yaw) * o, s[1] - Math.sin(yaw) * o, 1.05, yaw);
      }
    }
    // pumpkin patches
    for (let k = 0; k < 0; k++) { // (removed: loose pumpkins were visual noise)
      const s = spot(2.4);
      if (!s) continue;
      for (let i = 0; i < 4; i++) {
        const a = rand() * 6.28, d = 0.4 + rand() * 1.4;
        addBrk("pumpkin", s[0] + Math.cos(a) * d, s[1] + Math.sin(a) * d, 0.52, rand() * 6);
      }
    }
    // loose hay bales
    for (let k = 0; k < 2; k++) {
      const s = spot(1.2);
      if (s) addBrk("hay", s[0], s[1], 0.8, rand() * 6);
    }
    // explosive drums at both ends of the name on the plaza: hit one and the letters go flying
    if (plaza) {
      for (const [ddx, ddz] of [[-13.7, -3.3], [-14.6, -2.1], [-1.7, -3.3], [-1.9, -2.1]]) {
        if (!noGo(plaza.x + ddx, plaza.z + ddz, 0.5, 0.2)) addBrk("barrel", plaza.x + ddx, plaza.z + ddz, 0.55, rand() * 6);
      }
    }
  }
  const SHARD_MAX = 300;
  const burst = (b: Brk, vx: number, vz: number, sp: number) => {
    const n = b.kind === "fence" ? 8 : b.kind === "barrel" ? 12 : b.kind === "pumpkin" ? 9 : 10;
    const cols = brkMat[b.kind];
    const ox = b.kind === "fence" ? Math.cos(b.yaw) : 0, oz = b.kind === "fence" ? -Math.sin(b.yaw) : 0;
    for (let i = 0; i < n; i++) {
      if (shards.length >= SHARD_MAX) shards.shift();
      const along = b.kind === "fence" ? (rand() - 0.5) * 2 : 0;
      const k = 0.55 + rand() * 0.7;
      let sx = 0.2, sy = 0.2, sz = 0.2;
      if (b.kind === "barrel") { sx = 0.09; sy = 0.55 * k; sz = 0.2; }
      else if (b.kind === "fence") { if (i < 3) { sx = 0.13; sy = 0.5 * k; sz = 0.13; } else { sx = 0.7 * k; sy = 0.09; sz = 0.05; } }
      else if (b.kind === "pumpkin") { sx = sy = sz = 0.24 * k; }
      else { sx = 0.38 * k; sy = 0.2 * k; sz = 0.26 * k; }
      const m = b.kind === "pumpkin" ? cols[i % 4 === 3 ? 1 : 0] : b.kind === "barrel" && i > 8 ? cols[1] : cols[i % 2 === 0 || b.kind === "hay" || b.kind === "barrel" ? 0 : 1];
      const ang = rand() * 6.28, out = 1.5 + rand() * 3.2 + sp * 0.12;
      shards.push({
        x: b.x + ox * along, y: 0.25 + rand() * 0.8, z: b.z + oz * along,
        vx: vx * 0.55 + Math.cos(ang) * out, vy: 2.5 + rand() * 4 + sp * 0.18, vz: vz * 0.55 + Math.sin(ang) * out,
        a: rand() * 6, b: rand() * 6, c: rand() * 6, wa: (rand() - 0.5) * 16, wb: (rand() - 0.5) * 16, wc: (rand() - 0.5) * 16,
        sx, sy, sz, age: 0, mat: m,
      });
    }
    const col: Vec3 = b.kind === "pumpkin" ? [1, 0.6, 0.2] : b.kind === "hay" ? [0.95, 0.82, 0.4] : [0.85, 0.7, 0.5];
    for (let i = 0; i < 6; i++) {
      const a = Math.random() * 6.28;
      emitSpark(b.x, 0.5, b.z, Math.cos(a) * 3 + vx * 0.3, 1.5 + Math.random() * 3, Math.sin(a) * 3 + vz * 0.3, 0.26, col, 0.55, 14);
    }
    emitDust(b.x, b.z, vx, vz, 1.3);
    if (b.kind !== "barrel") impact(b.kind === "pumpkin" ? "ball" : "wood", 3 + sp * 0.6, b.x, b.z);
  };
  // ---- explosive drums: a hit blows the drum up: a fireball, flying flame blobs and burning chunks, smoke, a shock wave that throws
  // every prop and the buggy about, and a chain reaction through any drums or breakables close by
  interface Blast { x: number; z: number; age: number; power: number; rot: number; flip: boolean }
  const blasts: Blast[] = [];
  const scorches: { x: number; z: number; age: number; r: number }[] = []; // the black burn left on the ground
  const chain: { t: number; b: Brk }[] = [];
  const fireM = [mat("#ff7a1c", { emissive: 1, spec: 0 }), mat("#ffd23d", { emissive: 1, spec: 0 }), mat("#ff4a1a", { emissive: 1, spec: 0 })];
  const charM = mat("#2b2522", { spec: 0.1 });
  const redM = mat("#6e1d12", { spec: 0.1 }); // dark red flying chunks, like in the photo
  const blobMesh = up(sphere(0.5, 8, 6));
  const explode = (b: Brk, vx: number, vz: number, sp: number, power = 1) => {
    b.alive = false;
    burst(b, vx, vz, sp + 5);
    const y0 = 0.55;
    blasts.push({ x: b.x, z: b.z, age: 0, power, rot: (Math.random() - 0.5) * 0.5, flip: Math.random() < 0.5 });
    scorches.push({ x: b.x, z: b.z, age: 0, r: 2.4 * Math.min(1.3, power) });
    for (let i = 0; i < 24; i++) {
      if (shards.length >= SHARD_MAX + 40) shards.shift();
      const ang = rand() * 6.28, out = 2.5 + rand() * 7, sz = 0.2 + rand() * 0.34;
      shards.push({
        x: b.x, y: y0, z: b.z, vx: Math.cos(ang) * out, vy: 3 + rand() * 8, vz: Math.sin(ang) * out,
        a: rand() * 6, b: rand() * 6, c: rand() * 6, wa: (rand() - 0.5) * 9, wb: (rand() - 0.5) * 9, wc: (rand() - 0.5) * 9,
        sx: sz, sy: sz, sz, age: 0, mat: i % 6 === 0 ? fireM[0] : i % 3 === 1 ? redM : charM, mesh: blobMesh, life: 1.6 + rand() * 2.6,
      });
    }
    for (let i = 0; i < 22; i++) {
      const a = Math.random() * 6.28, o = 3 + Math.random() * 7;
      emitSpark(b.x, 0.6, b.z, Math.cos(a) * o, 2 + Math.random() * 7, Math.sin(a) * o, 0.3, [1, 0.55 + Math.random() * 0.35, 0.18], 0.55 + Math.random() * 0.6, 14);
    }
    for (let i = 0; i < 6; i++) emitDust(b.x + (Math.random() - 0.5) * 1.4, b.z + (Math.random() - 0.5) * 1.4, vx, vz, 2.2 + Math.random() * 1.8);
    const PW = Math.min(1.3, power); // the fireball and its smoke are the sprites drawn by drawBlastSprites
    // charred debris and glowing embers thrown out in every direction
    for (let i = 0; i < (lite ? 14 : 34); i++) {
      const a = Math.random() * 6.283, o = (3 + Math.random() * 11) * PW, hot = Math.random() < 0.35;
      emitSpark(b.x, 0.7, b.z, Math.cos(a) * o, 3 + Math.random() * 10, Math.sin(a) * o, 0.12 + Math.random() * 0.2, hot ? [1, 0.5, 0.12] : [0.2 + Math.random() * 0.12, 0.07, 0.04], 0.9 + Math.random() * 1.2, 16, undefined, 1);
    }
    // pale dust streaks racing out along the ground
    for (let i = 0; i < (lite ? 6 : 12); i++) {
      const a = Math.random() * 6.283, o = (7 + Math.random() * 7) * PW;
      emitSpark(b.x, 0.5 + Math.random() * 0.8, b.z, Math.cos(a) * o, 1 + Math.random() * 2, Math.sin(a) * o, 0.55, [0.86, 0.66, 0.46], 0.55, 6, 1.4, 0.45);
    }
    // the fire: the procedural flame tongues (the same ones as the camp fires) thrown out and up in a big burst, so there are real, flickering flames
    // moving inside the photographed fireball, and a fire that keeps burning on the ground for several seconds afterwards
    const nF = lite ? 28 : 70;
    for (let i = 0; i < nF; i++) {
      const a = Math.random() * 6.283, o = (0.8 + Math.random() * 5.6) * PW, upv = 2 + Math.random() * 8;
      emitFlame(b.x + Math.cos(a) * 0.4, 0.4 + Math.random() * 1.0, b.z + Math.sin(a) * 0.4, Math.cos(a) * o, upv, Math.sin(a) * o, (1.0 + Math.random() * 1.8) * PW, 0.7 + Math.random() * 1.0);
    }
    fireSites.push({ x: b.x, z: b.z, age: 0, life: 5 + Math.random() * 2.5, power: power * 0.95 });
    impact("blast", 13 * Math.min(1.4, power), b.x, b.z);
    shake = Math.max(shake, 0.5 * Math.min(1, power));
    for (const p of propList) blastProp(p, b.x, b.z, power * 1.5);
    // the shock wave shoves the buggy too
    const dx = state.x - b.x, dz = state.z - b.z, d = Math.hypot(dx, dz) || 1;
    if (d < 8) {
      const f = Math.pow(1 - d / 8, 2) * power;
      state.vx += (dx / d) * f * 7; state.vz += (dz / d) * f * 7;
      if (d < 5.5 && state.y < 1) { state.vy = Math.max(state.vy, f * 5.5); state.grounded = false; state.y += 0.05; }
    }
    // neighbours: other drums go up a moment later, fences / pumpkins / hay just burst
    for (const o of brks) {
      if (!o.alive || o === b) continue;
      const od = Math.hypot(o.x - b.x, o.z - b.z);
      if (o.kind === "barrel" && od < 3.2) chain.push({ t: 0.09 + od * 0.07 + Math.random() * 0.08, b: o });
      else if (o.kind !== "barrel" && od < 4.5) { o.alive = false; burst(o, (o.x - b.x) * 2, (o.z - b.z) * 2, 8); }
    }
  };
  const stepBlasts = (dt: number) => {
    for (let i = blasts.length - 1; i >= 0; i--) { blasts[i].age += dt; if (blasts[i].age > 3.8) blasts.splice(i, 1); }
    // the rising column of flame that feeds the fireball for its first moments
    for (const bl of blasts) {
      if (bl.age > 0.85) continue;
      const k = 1 - bl.age / 0.85, nEm = dt * (lite ? 60 : 130) * k * Math.min(1.3, bl.power);
      let em = Math.floor(nEm) + (Math.random() < nEm % 1 ? 1 : 0);
      while (em-- > 0) emitFlame(bl.x + (Math.random() - 0.5) * 1.6, 0.5 + Math.random() * 0.8, bl.z + (Math.random() - 0.5) * 1.6, (Math.random() - 0.5) * 2.6, 3.5 + Math.random() * 7 * k, (Math.random() - 0.5) * 2.6, 1.2 + Math.random() * 1.7, 0.5 + Math.random() * 0.7);
    }
    for (let i = scorches.length - 1; i >= 0; i--) { scorches[i].age += dt; if (scorches[i].age > 12) scorches.splice(i, 1); }
    for (let i = chain.length - 1; i >= 0; i--) {
      chain[i].t -= dt;
      if (chain[i].t <= 0) {
        const c = chain.splice(i, 1)[0];
        if (c.b.alive) explode(c.b, 0, 0, 3, 0.8);
      }
    }
  };
  /** the fireball itself: additive glow sprites (a white-hot core, an orange body and a red-brown halo) that swell and die */
  const pushBlastGlows = () => {
    for (const bl of blasts) {
      const t = bl.age, P = bl.power, fade = Math.max(0, 1 - t / 2.0);
      // the first instant is a white flash, then the heat of the fireball lights up its surroundings
      if (t < 0.12) pushGlow(bl.x, 1.4, bl.z, [1, 1, 0.92], P * (4 + 12 * (t / 0.12)), 0.8 * (1 - t / 0.12));
      pushGlow(bl.x, 2.6 + t * 1.5, bl.z, [1, 0.6, 0.18], P * (6 + 6 * Math.min(1, t * 3)), 0.3 * fade);
      // the shock wave: a ring of heat and dust racing out over the ground
      if (t < 0.6) {
        const k = t / 0.6, rad = Math.pow(k, 0.55) * 8.5 * Math.min(1.3, P), na = lite ? 16 : 28, al = 0.3 * Math.pow(1 - k, 1.6);
        for (let i = 0; i < na; i++) { const aa = (i / na) * 6.283 + 0.2; pushGlow(bl.x + Math.cos(aa) * rad, 0.4, bl.z + Math.sin(aa) * rad, [1, 0.82, 0.55], 1.6 + 1.6 * k, al); }
      }
    }
  };
  const sm01 = (a: number, b: number, v: number) => { const c = Math.max(0, Math.min(1, (v - a) / (b - a))); return c * c * (3 - 2 * c); };
  /** the explosion itself: a real fireball photo (flame, black smoke, flying chunks) that bursts open, then the smoke stays and drifts up */
  const drawBlastSprites = () => {
    if (!sprBoom || !sprSmoke) return;
    for (const bl of blasts) {
      const t = bl.age, PP = Math.min(1.3, bl.power);
      const burst = 1 - Math.pow(1 - Math.min(1, t / 0.3), 3);
      const sc = 10.5 * PP * (0.14 + 0.86 * burst) * (1 + 0.12 * Math.min(t, 2.5)), cy = sc * 0.48 + t * 0.7;
      const dim = 1 - 0.55 * nightK; // the smoke is lit by the day; the fire lights itself
      const smokeA = sm01(0.18, 0.8, t) * (1 - sm01(1.9, 3.7, t)) * 0.95;
      if (smokeA > 0.01) renderer.drawSprite(sprSmoke, bl.x, cy + t * 0.6, bl.z, camPos, sc * (1.1 + 0.1 * t), sc * (1.1 + 0.1 * t), 0.5, 0.5, { rot: bl.rot, flip: bl.flip, alpha: smokeA, tint: [dim, dim, dim] });
      const fireA = Math.min(1, t / 0.04) * (1 - sm01(0.4, 1.3, t));
      if (fireA > 0.01) {
        // a second, smaller burst a moment later, turned the other way and thrown a little up and sideways, so the fireball is lumpy and bigger like the photo
        const t2 = t - 0.06;
        if (t2 > 0) {
          const b2 = 1 - Math.pow(1 - Math.min(1, t2 / 0.3), 3), s2 = sc * 0.72 * (0.2 + 0.8 * b2) / (0.14 + 0.86 * burst);
          const sx = Math.cos(bl.rot * 7) * sc * 0.16, sz = Math.sin(bl.rot * 7) * sc * 0.16;
          renderer.drawSprite(sprBoom, bl.x + sx, cy + sc * 0.2, bl.z + sz, camPos, s2, s2, 0.5, 0.5, { rot: -bl.rot * 2.3, flip: !bl.flip, alpha: fireA * 0.9, tint: [1, 1, 1] });
        }
        renderer.drawSprite(sprBoom, bl.x, cy, bl.z, camPos, sc, sc, 0.5, 0.5, { rot: bl.rot, flip: bl.flip, alpha: fireA, tint: [1, 1, 1] });
      }
    }
  };
  /** the lightning bolt: a real photograph of one, additive, upright, always facing the camera */
  const drawBoltSprite = () => {
    const b = bolt;
    if (!b || !sprBolt) return;
    const wk = 0.55 + 0.45 * nightK;
    const bodyH = b.top; // the bright bolt is 52% of the picture's height
    const H = bodyH / 0.52, Wd = H * (335 / 597);
    renderer.drawSprite(sprBolt, b.gx, 0, b.gz, camPos, Wd, H, 0.469, 0.121, { cyl: true, flip: b.flip, alpha: Math.min(1.4, b.fl * 1.25 * wk), tint: [1, 1, 1] });
  };

  /** burn marks: a dark soft stain on the ground that fades after a while */
  const pushScorches = () => {
    for (const sc of scorches) {
      const k = sc.age < 0.15 ? sc.age / 0.15 : 1, fade = sc.age > 8 ? Math.max(0, 1 - (sc.age - 8) / 4) : 1;
      pushGlow(sc.x, 0.06, sc.z, [0.035, 0.03, 0.03], sc.r * 2 * k, 0.5 * fade);
      pushGlow(sc.x, 0.07, sc.z, [0.05, 0.04, 0.03], sc.r * 1.1 * k, 0.4 * fade);
    }
  };
  const stepShards = (dt: number) => {
    for (let i = shards.length - 1; i >= 0; i--) {
      const s = shards[i];
      s.age += dt;
      if (s.age > (s.life ?? 12)) { shards.splice(i, 1); continue; }
      s.vy -= 22 * dt;
      s.x += s.vx * dt; s.y += s.vy * dt; s.z += s.vz * dt;
      // the glowing chunks thrown out by a blast burn as they fly
      if (s.mat === fireM[0] && s.age < 1.4 && !calm && Math.random() < dt * 16) emitFlame(s.x, s.y, s.z, 0, 0.5, 0, 0.35 + Math.random() * 0.3, 0.3 + Math.random() * 0.2);
      s.a += s.wa * dt; s.b += s.wb * dt; s.c += s.wc * dt;
      const floor = Math.max(s.sx, s.sy, s.sz) * 0.5 + terrain.at(s.x, s.z) * 0.0;
      if (s.y < floor) {
        s.y = floor;
        if (s.vy < -1.2) { s.vy *= -0.32; } else s.vy = 0;
        const f = Math.exp(-6 * dt);
        s.vx *= f; s.vz *= f; s.wa *= f; s.wb *= f; s.wc *= f;
      }
    }
  };
  /** car against a breakable: fast contact smashes it (and costs a little speed), slow contact just bumps */
  const carVsBreakables = () => {
    for (const b of brks) {
      if (!b.alive || Math.abs(b.x - state.x) > 5 || Math.abs(b.z - state.z) > 5 || state.y > 0.9) continue;
      let hit = false;
      for (let i = 0; i < CAR.OFFS.length && !hit; i++) {
        const cx = state.x + Math.sin(state.h) * CAR.OFFS[i], cz = state.z + Math.cos(state.h) * CAR.OFFS[i];
        if (Math.hypot(cx - b.x, cz - b.z) < CAR.RADIUS + b.r) hit = true;
      }
      if (!hit) continue;
      if (state.speed >= 3.2) {
        b.alive = false;
        const k = b.kind === "fence" ? 0.985 : b.kind === "pumpkin" ? 0.992 : 0.96;
        state.vx *= k; state.vz *= k;
        if (b.kind === "barrel") explode(b, state.vx, state.vz, state.speed, 1);
        else burst(b, state.vx, state.vz, state.speed);
      } else {
        const v = carVsCircle(state, b.x, b.z, b.r, 1.2);
        if (v > 1.2) impact(b.kind === "barrel" ? "metal" : "wood", v, b.x, b.z);
      }
    }
  };
  const resetBreakables = () => { for (const b of brks) b.alive = true; shards.length = 0; blasts.length = 0; scorches.length = 0; chain.length = 0; };
  const drawBreakables = (shadow: boolean) => {
    for (const b of brks) {
      if (!b.alive) continue;
      const dx = b.x - camX, dz = b.z - camZ;
      if (dx * dx + dz * dz > (shadow ? 3000 : 12000)) continue;
      // only what the camera can see (or what could throw a shadow into view)
      if (!shadow && !renderer.boxVisible(b.x - 1.4, b.x + 1.4, -0.2, 3.2, b.z - 1.4, b.z + 1.4)) continue;
      if (shadow && (Math.abs(b.x - renderer.shadowCenter[0]) > renderer.shadowHalf + 2 || Math.abs(b.z - renderer.shadowCenter[1]) > renderer.shadowHalf + 2)) continue;
      for (const p of brkMesh[b.kind]) {
        if (shadow) renderer.shadowMesh(p.mesh, b.m);
        else renderer.draw(p.mesh, b.m, p.m);
      }
    }
    for (const s of shards) {
      const dx = s.x - camX, dz = s.z - camZ;
      if (dx * dx + dz * dz > (shadow ? 3000 : 12000)) continue;
      if (!shadow && !renderer.boxVisible(s.x - 1, s.x + 1, s.y - 1, s.y + 1, s.z - 1, s.z + 1)) continue;
      const life = s.life ?? 12;
      const k = s.age > life * 0.75 ? Math.max(0, 1 - (s.age - life * 0.75) / (life * 0.25)) : 1;
      rotEuler(gemRot, s.a, s.b, s.c);
      fromTRS(tmpM, [s.x, s.y, s.z], gemRot, [s.sx * k, s.sy * k, s.sz * k]);
      if (shadow) { if (!s.mesh) renderer.shadowMesh(shardMesh, tmpM); }
      else renderer.draw(s.mesh ?? shardMesh, tmpM, s.mat);
    }
  };

  // ---- birds: gulls and swallows circling overhead, songbirds that peck about on the ground and flutter off when the buggy comes
  interface BirdSpecies { scale: number; main: string; belly: string | null; wing: string; beak: string; flapHz: number; glide: number; call: number }
  const SPECIES: BirdSpecies[] = [
    { scale: 1.25, main: "#f3f3ef", belly: null, wing: "#c9ced4", beak: "#f2b52c", flapHz: 5.5, glide: 0.8, call: 1 }, // gull
    { scale: 0.7, main: "#1f3b63", belly: "#f1e4cb", wing: "#1a2e4c", beak: "#2a2a2a", flapHz: 9.5, glide: 0.3, call: 0 }, // swallow
    { scale: 0.58, main: "#8a6a49", belly: "#e8803c", wing: "#6a5136", beak: "#3b3128", flapHz: 11, glide: 0.35, call: 0 }, // robin: a readable wingbeat, in bounding bursts with the wings folded in between
    { scale: 0.58, main: "#7b7f86", belly: "#d9d6cf", wing: "#5d6168", beak: "#3b3128", flapHz: 11.5, glide: 0.35, call: 0 }, // dove-grey finch
  ];
  const birdDark = mat("#16120f", { spec: 0.35, shine: 50 });
  // ---- wings: lofted, tapered, cambered surfaces (not boxes). A wing is an arm (shoulder to wrist, the secondaries) plus a hand (the primary feathers:
  // separate tapered blades that fan out like fingers). Built per species: gulls long and narrow, swallows swept and pointed, songbirds short and round.
  interface WingSpec { arm: number; hand: number; c0: number; c1: number; sweep: number; fingers: number; fw: number; spread: number }
  const WING_SPECS: WingSpec[] = [
    { arm: 0.66, hand: 0.72, c0: 0.6, c1: 0.4, sweep: 0.05, fingers: 5, fw: 0.125, spread: 0.5 }, // gull
    { arm: 0.46, hand: 0.78, c0: 0.46, c1: 0.24, sweep: 0.3, fingers: 4, fw: 0.09, spread: 0.28 }, // swallow
    { arm: 0.42, hand: 0.36, c0: 0.52, c1: 0.4, sweep: 0.06, fingers: 5, fw: 0.12, spread: 0.7 }, // robin
    { arm: 0.42, hand: 0.36, c0: 0.52, c1: 0.4, sweep: 0.06, fingers: 5, fw: 0.12, spread: 0.7 }, // finch
  ];
  /**
   * one lofted blade along +x (mirrored for sgn = -1): stations from x0 to x1, chord c(x) running back from a leading edge at z = le(x),
   * a cambered top and a flatter bottom, smooth normals pointing out of the cross-section
   */
  const loft = (sgn: number, x0: number, x1: number, le0: number, le1: number, c0: number, c1: number, camber: number, thick: number, n = 5): MeshData => {
    const K = 5;
    const pos: number[] = [], nor: number[] = [], idx: number[] = [];
    const ring = 2 * (K + 1) - 2;
    for (let i = 0; i <= n; i++) {
      const u = i / n, x = x0 + (x1 - x0) * u;
      const le = le0 + (le1 - le0) * u, ch = c0 + (c1 - c0) * Math.pow(u, 1.15);
      const cb = camber * (1 - 0.7 * u), th = thick * (1 - 0.65 * u);
      const sec: [number, number][] = [];
      for (let k = 0; k <= K; k++) { const f = k / K; sec.push([le - ch * f, cb * Math.sin(Math.PI * Math.pow(f, 0.75)) + th * 0.5 * Math.sqrt(Math.max(0, 4 * f * (1 - f))) + 0.004]); }
      const bot: [number, number][] = [];
      for (let k = K - 1; k >= 1; k--) { const f = k / K; bot.push([le - ch * f, cb * Math.sin(Math.PI * Math.pow(f, 0.75)) - th * 0.5 * Math.sqrt(Math.max(0, 4 * f * (1 - f))) - 0.004]); }
      const all = sec.concat(bot);
      let cy = 0, cz = 0;
      for (const [z, y] of all) { cy += y; cz += z; }
      cy /= all.length; cz /= all.length;
      for (const [z, y] of all) {
        pos.push(sgn * x, y, z);
        const ny = (y - cy), nz = (z - cz) * 0.35, l = Math.hypot(ny, nz) || 1;
        nor.push(0, ny / l, nz / l);
      }
    }
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < ring; j++) {
        const a = i * ring + j, b = i * ring + ((j + 1) % ring), c = (i + 1) * ring + j, d = (i + 1) * ring + ((j + 1) % ring);
        idx.push(a, b, c, b, d, c);
      }
    }
    const m: MeshData = { pos, nor, idx };
    fixWinding(m);
    return m;
  };
  const wingParts = (si: number) => {
    const W = WING_SPECS[si];
    const mk = (sgn: number) => {
      // arm: shoulder -> wrist, the leading edge sweeping back a little towards the wrist
      const arm = new MeshBuilder();
      arm.add(loft(sgn, 0, W.arm, 0.2, 0.2 - W.sweep * 0.6, W.c0, W.c1, 0.035, 0.034, 6));
      // hand (origin at the wrist): a short panel and then the primaries fanning out, longest at the front, each tapering to a soft tip
      const hand = new MeshBuilder();
      hand.add(loft(sgn, 0, W.hand * 0.42, 0.2 - W.sweep * 0.6, 0.2 - W.sweep, W.c1, W.c1 * 0.8, 0.025, 0.026, 3));
      for (let k = 0; k < W.fingers; k++) {
        const f = k / Math.max(1, W.fingers - 1);
        const len = W.hand * (1 - 0.2 * f) - 0.04;
        const ang = -(0.06 + f * W.spread * 0.5) - W.sweep * 0.5;
        const lz = 0.2 - W.sweep * 0.8 - f * W.c1 * 0.55;
        hand.add(loft(sgn, 0, len - W.hand * 0.3, 0.0, 0.0, W.fw * (1.05 - 0.15 * f), W.fw * 0.45, 0.01, 0.014, 3), TRS(sgn * W.hand * 0.3, -0.004 * k, lz, 0, sgn * ang, sgn * -0.02 * k));
      }
      const whole = new MeshBuilder();
      whole.add(arm.done()[0]);
      whole.add(hand.done()[0], TRS(sgn * W.arm, 0, 0));
      return { arm: up(arm.done()[0]), hand: up(hand.done()[0]), whole: up(whole.done()[0]) };
    };
    return { L: mk(-1), R: mk(1), armLen: W.arm };
  };
  const birdShared = (() => {
    const eyes = new MeshBuilder();
    for (const s of [-1, 1]) eyes.add(sphere(0.035, 6, 5), TRS(s * 0.13, 0.27, 0.56));
    // legs and feet: only shown while the bird stands or is about to land (they tuck away in flight)
    const legs = new MeshBuilder();
    for (const s of [-1, 1]) {
      legs.add(cylinder(0.012, 0.014, 0.3, 5), TRS(s * 0.08, -0.4, 0.04));
      for (const a of [-0.4, 0, 0.4]) legs.add(roundedBox(0.016, 0.014, 0.12, 0.005, 1), TRS(s * 0.08 + Math.sin(a) * 0.04, -0.545, 0.1 + Math.cos(a) * 0.03, 0, a));
    }
    return { eyes: up(eyes.done()[0]), legs: up(legs.done()[0]) };
  })();
  const SPM = SPECIES.map((sp, si) => {
    const body = new MeshBuilder();
    body.add(sphere(0.5, 12, 9), TRS(0, 0, 0, 0, 0, 0, 0.5, 0.46, 0.92));
    body.add(sphere(0.3, 10, 8), TRS(0, 0.2, 0.5));
    // tail: a wide fan for the gull, a long forked pair of streamers for the swallow, a short upturned one for the songbirds
    if (si === 0) {
      body.add(roundedBox(0.34, 0.04, 0.5, 0.02, 1), TRS(0, 0, -0.78, -0.1));
      body.add(roundedBox(0.22, 0.035, 0.3, 0.02, 1), TRS(0, 0.005, -0.95, -0.1));
    } else if (si === 1) {
      for (const sd of [-1, 1]) body.add(roundedBox(0.07, 0.03, 0.75, 0.012, 1), TRS(sd * 0.06, 0, -0.95, -0.06, sd * 0.1));
      body.add(roundedBox(0.22, 0.03, 0.3, 0.015, 1), TRS(0, 0, -0.7, -0.08));
    } else {
      body.add(roundedBox(0.2, 0.035, 0.6, 0.016, 1), TRS(0, 0.04, -0.82, -0.32));
    }
    // a slim neck so the head does not sit on the body like a ball
    body.add(sphere(0.2, 8, 6), TRS(0, 0.12, 0.34, 0, 0, 0, 0.9, 0.9, 1.1));
    const beak = new MeshBuilder();
    beak.add(cylinder(0.012, 0.085, 0.28, 8), TRS(0, 0.18, 0.84, Math.PI / 2));
    const belly = new MeshBuilder();
    belly.add(sphere(0.4, 10, 7), TRS(0, -0.14, 0.12, 0, 0, 0, 0.5, 0.42, 0.8));
    return {
      wings: wingParts(si), body: up(body.done()[0]), beak: up(beak.done()[0]), belly: sp.belly ? up(belly.done()[0]) : null,
      mMain: mat(sp.main, { spec: 0.22, shine: 30 }), mBelly: mat(sp.belly ?? sp.main, { spec: 0.2, shine: 30 }),
      mWing: mat(sp.wing, { spec: 0.18, shine: 26 }), mTip: mat(si === 0 ? "#2a2c33" : sp.wing, { spec: 0.18, shine: 26 }), mBeak: mat(sp.beak, { spec: 0.4, shine: 50 }),
    };
  });
  interface Bird {
    sp: number; mode: "circle" | "perch" | "fly" | "land";
    x: number; y: number; z: number; yaw: number; pitch: number; bank: number;
    ph: number; flap: number; t: number;
    // circling
    cx: number; cz: number; R: number; w: number; ang: number; h: number; hv: number;
    // ground / transit
    hx: number; hz: number; tx: number; tz: number; ty: number; peck: number; hop: number; call: number;
    turn: number;
    /** wing-beat phase (cycles), blend flapping(1)/gliding(0), flap velocity (rad/s), airspeed (m/s), climb rate (m/s) */
    fp: number; fb: number; fv: number; spd: number; vy: number;
  }
  const birds: Bird[] = [];
  /** one wing-beat cycle: a fast, powerful downstroke (40 % of the beat, +1 -> -1) and a slower recovery upstroke (60 %, -1 -> +1) */
  const flapWave = (c: number) => {
    const u = c - Math.floor(c);
    return u < 0.4 ? Math.cos((u / 0.4) * Math.PI) : -Math.cos(((u - 0.4) / 0.6) * Math.PI);
  };
  const mkBird = (sp: number, mode: Bird["mode"]): Bird => ({
    sp, mode, x: 0, y: 0, z: 0, yaw: rand() * 6.28, pitch: 0, bank: 0, ph: rand() * 20, flap: 0, t: rand() * 5,
    cx: 0, cz: 0, R: 0, w: 0, ang: rand() * 6.28, h: 0, hv: 0, hx: 0, hz: 0, tx: 0, tz: 0, ty: 0, peck: rand() * 4, hop: 0, call: 4 + rand() * 8, turn: 0, fp: rand(), fb: 1, fv: 0, spd: 0, vy: 0,
  });
  const gy = (sp: number) => 0.3 * SPECIES[sp].scale + 0.02;
  /** a random spot on the tarmac (birds on the grass would vanish in the blades) */
  const roadSpot = (): [number, number] | null => {
    for (let k = 0; k < 30; k++) {
      const rd = ROADS[Math.floor(rand() * ROADS.length)];
      const n = rd.pts.length, lim = rd.closed ? n : n - 1;
      const i = Math.floor(rand() * lim);
      const a = rd.pts[i], b = rd.pts[(i + 1) % n];
      const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1;
      const t = rand(), off = (rand() - 0.5) * (rd.width - 1.8);
      const x = a[0] + dx * t - (dz / l) * off, z = a[1] + dz * t + (dx / l) * off;
      if (Math.hypot(x, z) > 15 && Math.hypot(x, z) < PLAY_R - 4 && distToZone(x, z) > ZONE_R + 2) return [x, z];
    }
    return null;
  };
  {
    // flocks (gulls near the start and the coast, swallows low over the meadows)
    const flocks: [number, number, number, number, number, number, number][] = [
      // species, cx, cz, radius, height, count, direction
      [0, 14, 4, 30, 17, 4, 1], [0, -70, 40, 38, 21, 4, -1], [1, 42, -48, 24, 6.5, 6, 1], [1, -38, 30, 30, 5.5, 5, -1], [0, 20, 80, 34, 19, 3, 1],
    ];
    for (const [sp, cx, cz, R, h, n, dir] of flocks) {
      for (let i = 0; i < n; i++) {
        const b = mkBird(sp, "circle");
        b.cx = cx; b.cz = cz; b.R = R * (0.85 + rand() * 0.3); b.h = h + rand() * 3; b.hv = 0.6 + rand() * 0.8;
        b.w = (dir * (sp === 0 ? 5.4 : 9)) / b.R * (0.9 + rand() * 0.2);
        b.ang = (i / n) * 6.28 + rand() * 0.6;
        birds.push(b);
      }
    }
    // ground songbirds in little groups
    for (let k = 0; k < 9; k++) {
      const s = roadSpot();
      if (!s) continue;
      const n = 1 + Math.floor(rand() * 3);
      for (let i = 0; i < n; i++) {
        const b = mkBird(2 + (rand() < 0.5 ? 0 : 1), "perch");
        b.x = b.hx = s[0] + (rand() - 0.5) * 2.4; b.z = b.hz = s[1] + (rand() - 0.5) * 2.4;
        b.y = gy(b.sp);
        birds.push(b);
      }
    }
  }
  const landingSpot = (b: Bird): [number, number] => {
    for (let k = 0; k < 14; k++) {
      const q = roadSpot();
      if (!q) continue;
      const d = Math.hypot(q[0] - b.hx, q[1] - b.hz);
      if (d > 12 && d < 60 && Math.hypot(q[0] - state.x, q[1] - state.z) > 16) return q;
    }
    return [b.hx, b.hz];
  };
  const wrapPI = (a: number) => { while (a > Math.PI) a -= 6.2832; while (a < -Math.PI) a += 6.2832; return a; };
  const stepBirds = (dt: number) => {
    for (const b of birds) {
      b.ph += dt;
      b.t += dt;
      const S = SPECIES[b.sp];
      const flap0 = b.flap;
      if (b.mode === "circle") {
        // not a perfect circle: speed, radius and the centre of the loop all wander slowly (thermals and gusts), and each bird rises and sinks
        // on its own rhythm, so a flock drifts apart and together instead of marching round a track
        b.ang += b.w * (1 + 0.2 * Math.sin(b.ph * 0.17 + b.cx * 0.3) + 0.08 * Math.sin(b.ph * 0.53 + b.cz)) * dt;
        const px = b.x, pz = b.z, py = b.y;
        const rr = b.R * (1 + 0.13 * Math.sin(b.ph * 0.11 + b.cz * 0.2) + 0.05 * Math.sin(b.ph * 0.37 + b.cx));
        b.x = b.cx + 7 * Math.sin(b.ph * 0.045 + b.cz) + Math.cos(b.ang) * rr;
        b.z = b.cz + 7 * Math.cos(b.ph * 0.04 + b.cx) + Math.sin(b.ang) * rr;
        b.y = b.h + Math.sin(b.ph * 0.4 + b.cx) * b.hv * 1.4 + Math.sin(b.ph * 0.17 + b.cz) * b.hv * 1.8;
        if (dt > 0 && (px !== 0 || pz !== 0)) {
          const vx = (b.x - px) / dt, vz = (b.z - pz) / dt;
          const ny = Math.atan2(vx, vz);
          const tr = wrapPI(ny - b.yaw) / Math.max(dt, 1e-3);
          b.yaw = ny;
          b.turn += (tr - b.turn) * Math.min(1, dt * 4);
          b.pitch = -Math.atan2((b.y - py) / dt, Math.hypot(vx, vz));
        }
        // banking comes from the turn itself (centripetal: tan(bank) = v * turn-rate / g), with a little wobble from the air
        const vAir = Math.abs(b.w) * b.R;
        const bankT = Math.max(-0.7, Math.min(0.7, -Math.atan((b.turn * vAir) / 9.8) * 2.4)) + Math.sin(b.ph * 1.3 + b.cx) * 0.05;
        b.bank += (bankT - b.bank) * Math.min(1, dt * 3);
        // gulls soar on wide, nearly still wings between slow deep beats; swallows flap in quick bursts and glide between them
        const gliding = S.glide > 0.5 ? Math.max(0, Math.sin(b.ph * 0.7 + b.cz)) < 0.45 : S.glide > 0 ? Math.sin(b.ph * 1.9 + b.cx) > 0.55 : false;
        b.fb += ((gliding ? 0 : 1) - b.fb) * Math.min(1, dt * 2.5);
        const gl = 0.3 + Math.sin(b.ph * 0.9) * 0.05;
        const cyc0 = Math.floor(b.fp);
        b.fp += dt * S.flapHz * (S.glide > 0.5 ? 0.62 : 1) * (0.92 + 0.16 * Math.sin(b.ph * 0.5 + b.cz));
        if (Math.floor(b.fp) !== cyc0 && b.fb > 0.5) {
          const fx = b.x - camX, fz = b.z - camZ, fd = Math.hypot(fx, fz, (b.y - 2) * 0.6);
          if (fd < 34) audio.flap(1 / (1 + fd / 8) * (S.scale > 0.9 ? 1.3 : 0.9), Math.max(-1, Math.min(1, fx / 22)), 0.55);
        }
        b.flap = gl + (0.2 + 0.85 * flapWave(b.fp) - gl) * b.fb;
        // every downstroke pushes the bird up a touch: it surges and sinks with each beat
        b.y += 0.035 * b.fb * S.scale * Math.max(0, -b.fv) * 0.12;
        if (S.call && Math.random() < dt * 0.035) {
          const dx = b.x - state.x, dz = b.z - state.z;
          audio.chirp(1, Math.max(-1, Math.min(1, dx / 40)), 1 / (1 + Math.hypot(dx, dz) / 30));
        }
      } else if (b.mode === "perch") {
        b.flap = -1.25;
        b.pitch = 0;
        b.bank = 0;
        b.peck -= dt;
        // peck at the ground, now and then a little hop and a turn
        if (b.peck < 0) { b.hop = 1; b.peck = 1.5 + rand() * 3.5; b.yaw += (rand() - 0.5) * 1.8; }
        if (b.hop > 0) {
          b.hop = Math.max(0, b.hop - dt * 2.4);
          const k = Math.sin(b.hop * Math.PI);
          b.y = gy(b.sp) + k * 0.1;
          b.pitch = 0.5 * Math.sin(Math.min(1, (1 - b.hop) * 2.2) * Math.PI);
          if (b.hop > 0.4 && Math.random() < 0.5) { b.x += Math.sin(b.yaw) * dt * 0.35; b.z += Math.cos(b.yaw) * dt * 0.35; }
        }
        b.call -= dt;
        if (b.call < 0) {
          b.call = 5 + Math.random() * 12;
          const dx = b.x - state.x, dz = b.z - state.z, d = Math.hypot(dx, dz);
          if (d < 45) audio.chirp(0, Math.max(-1, Math.min(1, dx / 30)), 1 / (1 + d / 12));
        }
        const dcar = Math.hypot(b.x - state.x, b.z - state.z);
        if ((dcar < 12 && state.speed > 1.5) || dcar < 4.5) {
          // startled: flutter up and away from the buggy
          b.mode = "fly";
          b.t = 0; b.fp = 0; b.fb = 1; b.spd = 1.6; b.vy = 3.4;
          audio.flutter(1 / (1 + dcar / 12), Math.max(-1, Math.min(1, (b.x - state.x) / 25)), 7);
          const ax = b.x - state.x, az = b.z - state.z, al = Math.hypot(ax, az) || 1;
          b.yaw = Math.atan2(ax / al + (Math.random() - 0.5) * 0.8, az / al + (Math.random() - 0.5) * 0.8);
          b.tx = b.x + (ax / al) * 26 + (Math.random() - 0.5) * 14; b.tz = b.z + (az / al) * 26 + (Math.random() - 0.5) * 14;
          b.ty = 7 + Math.random() * 5;
          const dx = b.x - state.x;
          audio.chirp(0, Math.max(-1, Math.min(1, dx / 25)), 1 / (1 + dcar / 14));
        }
      } else {
        // fly (away) then land (at a new spot)
        const landing = b.mode === "land";
        const dx = b.tx - b.x, dz = b.tz - b.z, dist = Math.hypot(dx, dz);
        const want = Math.atan2(dx, dz);
        const diff = wrapPI(want - b.yaw);
        const rate = Math.max(-3.2, Math.min(3.2, diff * 3));
        b.yaw += rate * dt;
        b.turn += (rate - b.turn) * Math.min(1, dt * 5);
        // speed and climb follow from thrust and lift rather than being set: a hard flap-up from the ground, levelling off as speed builds,
        // then on the way in a gentle glide-slope, a flare (nose up, wings wide, braking) and a short run on the ground
        const flare = landing && dist < 5 && b.y < 2.6;
        const spT = flare ? 1.3 + dist * 0.45 : landing ? Math.min(7.5, 2.2 + dist * 0.5) : 8.5;
        b.spd += (spT - b.spd) * Math.min(1, dt * (flare ? 3.2 : landing ? 2.2 : 1.5));
        const sp = b.spd;
        b.x += Math.sin(b.yaw) * sp * dt + (nature ? nature.wind[0] : 0) * 0.9 * dt; // the air carries them: a bird in a gust is pushed sideways
        b.z += Math.cos(b.yaw) * sp * dt + (nature ? nature.wind[1] : 0) * 0.9 * dt;
        const climbMax = 2.8 + 3.4 * Math.max(0, 1 - b.t / 1.4);
        const targetY = landing ? Math.max(gy(b.sp), Math.min(b.ty, dist * 0.5)) : b.ty;
        const vyT = Math.max(flare ? -1.3 : -5, Math.min(landing ? 3 : climbMax, (targetY - b.y) * 1.6));
        b.vy += (vyT - b.vy) * Math.min(1, dt * 3.5);
        b.y += b.vy * dt;
        if (b.y < gy(b.sp)) { b.y = gy(b.sp); if (b.vy < 0) b.vy = 0; }
        const bankT = Math.max(-0.75, Math.min(0.75, -Math.atan((b.turn * sp) / 9.8) * 0.9));
        b.bank += (bankT - b.bank) * Math.min(1, dt * 6);
        b.pitch = -Math.atan2(b.vy, Math.max(1, sp)) + (flare ? -0.55 : 0);
        // wingbeat: fast and deep at take-off, settling into a steady cruise, big braking beats in the flare
        const fr = flare ? 1.25 : 0.88 + 0.4 * Math.max(0, 1 - b.t / 1.2);
        const cyc = Math.floor(b.fp);
        b.fp += dt * S.flapHz * fr;
        const amp = flare ? 1.05 : 0.78 + 0.25 * Math.max(0, 1 - b.t / 1.2);
        b.flap = 0.1 + amp * flapWave(b.fp);
        if (Math.floor(b.fp) !== cyc) {
          const fx = b.x - camX, fz = b.z - camZ;
          audio.flap(1 / (1 + Math.hypot(fx, fz) / 9) * (S.scale > 0.9 ? 1.4 : 1), Math.max(-1, Math.min(1, fx / 22)), flare || b.t < 1.2 ? 1 : 0.6);
        }
        if (!landing && (dist < 3 || b.t > 7)) {
          const l = landingSpot(b);
          b.tx = l[0]; b.tz = l[1]; b.ty = 9; b.mode = "land";
        } else if (landing && dist < 0.8 && b.y < gy(b.sp) + 0.25) {
          b.mode = "perch";
          b.hx = b.x; b.hz = b.z; b.y = gy(b.sp); b.pitch = 0; b.bank = 0; b.peck = 1 + Math.random() * 2;
        }
        if (landing && b.t > 40) { b.mode = "perch"; b.x = b.hx; b.z = b.hz; b.y = gy(b.sp); }
        // never park right under the wheels
        if (landing && Math.hypot(b.tx - state.x, b.tz - state.z) < 8) { const l = landingSpot(b); b.tx = l[0]; b.tz = l[1]; }
      }
      if (dt > 0) b.fv += (Math.max(-40, Math.min(40, (b.flap - flap0) / dt)) - b.fv) * Math.min(1, dt * 30);
    }
  };
  const birdM = mat4(), wingLocal = mat4(), wingW = mat4(), wingH = mat4();
  const drawBirds = () => {
    if (nightK > 0.6) return;
    for (const b of birds) {
      const dx = b.x - camX, dz = b.z - camZ;
      if (dx * dx + dz * dz > (lite ? 4200 : 9000)) continue;
      if (!renderer.boxVisible(b.x - 1.6, b.x + 1.6, b.y - 1, b.y + 1, b.z - 1.6, b.z + 1.6)) continue;
      const S = SPECIES[b.sp], M = SPM[b.sp];
      rotEuler(gemRot, b.pitch, b.yaw, b.bank);
      // the body rides up on each downstroke and sinks as the wings come back up
      const bob = b.mode === "perch" ? 0 : -0.07 * S.scale * (b.flap - 0.1) * b.fb;
      fromTRS(birdM, [b.x, b.y + bob, b.z], gemRot, [S.scale, S.scale, S.scale]);
      renderer.draw(M.body, birdM, M.mMain);
      if (M.belly) renderer.draw(M.belly, birdM, M.mBelly);
      renderer.draw(M.beak, birdM, M.mBeak);
      renderer.draw(birdShared.eyes, birdM, birdDark);
      if (b.mode === "perch" || (b.mode === "land" && b.y < gy(b.sp) + 1.1)) renderer.draw(birdShared.legs, birdM, M.mBeak);
      const folded = b.mode === "perch";
      const split = !lite && !folded && dx * dx + dz * dz < 3600;
      // the hand follows the arm a fraction of a beat later, and bends further, so the tips whip like real wings
      const lag = split ? (b.mode === "circle" && S.glide > 0.5 && b.flap < 0.5 ? b.flap * 0.8 : 0.2 + 0.95 * Math.sin(b.ph * S.flapHz - 0.85)) : 0;
      const WP = M.wings;
      // upstroke: the wing is flexed at the wrist and the hand folds in and back so it slices up through the air (a real bird barely pushes on the way up)
      const upK = folded ? 0 : Math.max(0, Math.min(1, b.fv / 20)) * b.fb;
      for (const sgn of [-1, 1]) {
        const wp = sgn < 0 ? WP.L : WP.R;
        // wing twist: the leading edge tips down through the downstroke and up on the recovery; the whole wing sweeps forward at the bottom of the
        // beat and back at the top
        rotEuler(gemRot, folded ? 0 : Math.max(-0.38, Math.min(0.38, -b.fv * 0.035)), folded ? sgn * -0.04 : sgn * (0.05 + 0.15 * Math.max(-1, Math.min(1, b.flap))), sgn * b.flap);
        fromTRS(wingLocal, [sgn * 0.14, 0.08, 0.12], gemRot, [folded ? 0.45 : 1, 1, folded ? 0.9 : 1]);
        multiply(wingW, birdM, wingLocal);
        if (split) {
          renderer.draw(wp.arm, wingW, M.mWing);
          // the wrist sits at the end of the arm: pivot the hand there
          rotEuler(gemRot, 0, sgn * 0.32 * upK, sgn * ((lag - b.flap) * 0.9 - 0.5 * upK));
          fromTRS(wingLocal, [sgn * WP.armLen, 0, -0.02], gemRot, [1 - 0.22 * upK, 1, 1]);
          multiply(wingH, wingW, wingLocal);
          renderer.draw(wp.hand, wingH, M.mTip);
        } else {
          renderer.draw(wp.whole, wingW, M.mWing);
        }
      }
    }
  };
  const resetBirds = () => { for (const b of birds) if (b.mode !== "circle") { b.mode = "perch"; b.x = b.hx; b.z = b.hz; b.y = gy(b.sp); b.pitch = 0; b.bank = 0; } };

  // ---- frogs: they sit on the lily pads and the bank, blink, croak, hop from pad to pad, and jump away from the buggy
  const frogSkin = mat("#5b9a3a", { spec: 0.6, shine: 36 });
  const frogDark = mat("#2d5527", { spec: 0.4, shine: 30 });
  const frogBelly = mat("#e8e6b0", { spec: 0.3, shine: 24 });
  const frogEye = mat("#e2b83a", { spec: 0.85, shine: 70 });
  const frogPupil = mat("#0a0a0a", { spec: 0.9, shine: 80 });
  const FM = (() => {
    const body = new MeshBuilder();
    body.add(sphere(0.5, 14, 10), TRS(0, 0.34, 0, 0, 0, 0, 0.58, 0.44, 0.78));
    body.add(sphere(0.3, 12, 9), TRS(0, 0.36, 0.52, 0, 0, 0, 0.62, 0.42, 0.62));
    for (const sg of [-1, 1]) body.add(sphere(0.13, 8, 6), TRS(sg * 0.2, 0.58, 0.5));
    for (const sg of [-1, 1]) body.add(sphere(0.07, 6, 5), TRS(sg * 0.12, 0.12, 0.44, 0, 0, 0, 0.9, 1.7, 0.9));
    const belly = new MeshBuilder();
    belly.add(sphere(0.5, 12, 8), TRS(0, 0.24, 0.02, 0, 0, 0, 0.5, 0.3, 0.74));
    const spots = new MeshBuilder();
    for (const [x, z, r] of [[-0.16, -0.06, 0.09], [0.14, -0.14, 0.08], [0.02, 0.1, 0.06], [-0.1, -0.3, 0.07], [0.16, 0.12, 0.05], [0, -0.22, 0.06]] as [number, number, number][]) spots.add(sphere(r, 6, 4), TRS(x, 0.585 - z * z * 0.7, z, 0, 0, 0, 1, 0.35, 1));
    const eyes = new MeshBuilder();
    for (const sg of [-1, 1]) eyes.add(sphere(0.095, 8, 6), TRS(sg * 0.22, 0.6, 0.55));
    const pupils = new MeshBuilder();
    for (const sg of [-1, 1]) pupils.add(sphere(0.05, 6, 5), TRS(sg * 0.26, 0.61, 0.63, 0, 0, 0, 0.7, 1.5, 0.6));
    const sac = new MeshBuilder();
    sac.add(sphere(0.17, 10, 7), TRS(0, 0.22, 0.62));
    const leg = (sg: number) => {
      const b = new MeshBuilder();
      b.add(sphere(0.2, 9, 7), TRS(0, 0.0, -0.1, 0, 0, 0, 0.62, 0.9, 1.5));
      b.add(sphere(0.12, 8, 6), TRS(sg * 0.06, -0.02, -0.5, 0, 0, 0, 0.7, 0.7, 2.1));
      b.add(roundedBox(0.2, 0.035, 0.3, 0.015, 1), TRS(sg * 0.08, -0.1, -0.72));
      return up(b.done()[0]);
    };
    return {
      body: up(body.done()[0]), belly: up(belly.done()[0]), spots: up(spots.done()[0]), eyes: up(eyes.done()[0]), pupils: up(pupils.done()[0]),
      sac: up(sac.done()[0]), legL: leg(-1), legR: leg(1),
    };
  })();
  interface Frog {
    pond: number; x: number; z: number; y: number; yaw: number; mode: "sit" | "hop";
    t: number; wait: number; x0: number; z0: number; y0: number; x1: number; z1: number; y1: number; dur: number; arc: number;
    sac: number; croak: number; croakT: number; blinkT: number; sz: number; swim: boolean; scx: number; scz: number; scared: boolean;
  }
  const frogs: Frog[] = [];
  /** surface a frog stands on at (x, z): a lily pad, the bank, or open water (it floats with only its back and eyes showing) */
  const frogSurface = (x: number, z: number): { y: number; swim: boolean } | null => {
    const g = terrain.at(x, z);
    if (g < POND_Y - 0.02) {
      for (const pd of padSpots) if ((pd.x - x) * (pd.x - x) + (pd.z - z) * (pd.z - z) < 0.3) return { y: POND_Y + 0.05, swim: false };
      return { y: POND_Y - 0.035, swim: true };
    }
    return { y: Math.max(0.03, g + 0.03), swim: false };
  };
  if (ponds.length) {
    const fr = mulberry32(777);
    ponds.forEach((q, pi) => {
      const n = q.r >= 10 ? 5 : q.r >= 6 ? 3 : 2;
      const pads = padSpots.filter((pd) => pd.pond === pi);
      for (let k = 0; k < n; k++) {
        let x: number, z: number;
        if (pads.length && k < pads.length && k % 2 === 0) {
          const pd = pads[k % pads.length];
          x = pd.x; z = pd.z;
        } else {
          const th = fr() * 6.28;
          const R = pondR(q, th) * (1.02 + fr() * 0.22);
          x = q.x + Math.cos(th) * R; z = q.z + Math.sin(th) * R;
        }
        const sf = frogSurface(x, z) ?? { y: 0.03, swim: false };
        frogs.push({
          pond: pi, x, z, y: sf.y, yaw: fr() * 6.28, mode: "sit", t: 0, wait: 0.5 + fr() * 5, x0: x, z0: z, y0: sf.y, x1: x, z1: z, y1: sf.y, dur: 0.5, arc: 0.3,
          sac: 0, croak: 0, croakT: 1 + fr() * 6, blinkT: 1 + fr() * 3, sz: 0.85 + fr() * 0.4, swim: sf.swim, scx: 0, scz: 0, scared: false,
        });
      }
    });
  }
  /** frogs within r of (x, z) leap away from it */
  const frogScare = (x: number, z: number, r: number) => {
    for (const f of frogs) {
      if (f.mode === "hop" || (f.x - x) * (f.x - x) + (f.z - z) * (f.z - z) > r * r) continue;
      f.wait = Math.min(f.wait, 0.04 + Math.random() * 0.25);
      f.scx = x; f.scz = z; f.scared = true;
      frogsHopped++;
      if (frogsHopped === 1) toast("Ribbit! You startled a frog");
    }
  };
  const frogHop = (f: Frog): boolean => {
    const q = ponds[f.pond];
    for (let tries = 0; tries < 10; tries++) {
      let ang: number, dist: number;
      if (f.scared) {
        ang = Math.atan2(f.z - f.scz, f.x - f.scx) + (Math.random() - 0.5) * 1.1;
        dist = 1.6 + Math.random() * 1.8;
      } else {
        ang = Math.random() * 6.28;
        dist = 0.9 + Math.random() * 2.3;
      }
      const x = f.x + Math.cos(ang) * dist, z = f.z + Math.sin(ang) * dist;
      // stay by this pond
      const dp = Math.hypot(x - q.x, z - q.z);
      if (dp > pondR(q, Math.atan2(z - q.z, x - q.x)) * 1.45) continue;
      const sf = frogSurface(x, z);
      if (!sf) continue;
      f.x0 = f.x; f.z0 = f.z; f.y0 = f.y; f.x1 = x; f.z1 = z; f.y1 = sf.y;
      f.dur = 0.34 + dist * 0.13;
      f.arc = 0.16 + dist * 0.1;
      f.mode = "hop"; f.t = 0; f.scared = false;
      f.yaw = Math.atan2(x - f.x, z - f.z);
      return true;
    }
    f.wait = 0.8 + Math.random() * 2;
    f.scared = false;
    return false;
  };
  const stepFrogs = (dt: number) => {
    for (const f of frogs) {
      const dx = f.x - state.x, dz = f.z - state.z;
      const d2 = dx * dx + dz * dz;
      if (d2 > 70 * 70) continue;
      if (f.mode === "sit") {
        f.t += dt;
        // the buggy coming close: jump
        const alarm = 4 + state.speed * 0.35;
        if (d2 < alarm * alarm && (state.speed > 1.2 || d2 < 6)) {
          f.scx = state.x; f.scz = state.z; f.scared = true;
          if (f.wait > 0.1) f.wait = 0.05 + Math.random() * 0.2;
        }
        f.wait -= dt;
        if (f.wait <= 0 && frogHop(f)) f.wait = 1.3 + Math.random() * 4.5;
        f.croakT -= dt;
        if (f.croakT <= 0) {
          f.croakT = (nightK > 0.5 ? 2.2 : 6) + Math.random() * (nightK > 0.5 ? 5 : 11);
          if (!f.scared) {
            f.croak = 0.5;
            const dist = Math.sqrt(d2);
            if (dist < 48) audio.croak(Math.max(-1, Math.min(1, dx / 30)), 1 / (1 + dist / 9));
          }
        }
        f.blinkT -= dt;
        if (f.blinkT < -0.14) f.blinkT = 1.5 + Math.random() * 4;
      } else {
        f.t += dt;
        const k = Math.min(1, f.t / f.dur);
        f.x = f.x0 + (f.x1 - f.x0) * k;
        f.z = f.z0 + (f.z1 - f.z0) * k;
        f.y = f.y0 + (f.y1 - f.y0) * k + f.arc * 4 * k * (1 - k);
        if (k >= 1) {
          f.mode = "sit"; f.t = 0;
          f.swim = (frogSurface(f.x, f.z) ?? { swim: false }).swim;
          if (f.y1 < 0.01) {
            // landing on the water or a pad: a ring and a few drops
            nature?.ripple(f.x, f.z, 0.34);
            for (let i = 0; i < 3; i++) emitSpark(f.x, f.y + 0.08, f.z, (Math.random() - 0.5) * 0.9, 0.9 + Math.random() * 0.8, (Math.random() - 0.5) * 0.9, 0.09, [0.86, 0.94, 1], 0.4, 12);
          }
        }
      }
      if (f.croak > 0) f.croak -= dt;
      f.sac = damp(f.sac, f.croak > 0 ? 1 : 0, 16, dt);
    }
  };
  const frogM = mat4(), frogLeg = mat4(), frogLegW = mat4(), frogSac = mat4();
  const drawFrogs = () => {
    for (const f of frogs) {
      const dx = f.x - camX, dz = f.z - camZ;
      if (dx * dx + dz * dz > 5200) continue;
      if (!renderer.boxVisible(f.x - 1.2, f.x + 1.2, f.y - 0.3, f.y + 2, f.z - 1.2, f.z + 1.2)) continue;
      const S = 0.42 * f.sz;
      let pitch = 0, air = 0;
      if (f.mode === "hop") {
        const k = Math.min(1, f.t / f.dur);
        air = Math.sin(Math.PI * k);
        pitch = -(0.5 - k) * 0.9;
      }
      rotEuler(gemRot, pitch, f.yaw, 0);
      fromTRS(frogM, [f.x, f.y, f.z], gemRot, [S, S, S]);
      renderer.draw(FM.body, frogM, frogSkin);
      renderer.draw(FM.belly, frogM, frogBelly);
      renderer.draw(FM.spots, frogM, frogDark);
      const blinking = f.blinkT < 0;
      if (!blinking) {
        renderer.draw(FM.eyes, frogM, frogEye);
        renderer.draw(FM.pupils, frogM, frogPupil);
      }
      // throat sac: swells when it croaks
      const sk = 1 + 1.1 * f.sac;
      rotEuler(gemRot, 0, 0, 0);
      fromTRS(frogSac, [0, 0.22 * (1 - sk), 0.62 * (1 - sk)], gemRot, [sk, sk, sk]);
      multiply(frogLegW, frogM, frogSac);
      renderer.draw(FM.sac, frogLegW, frogBelly);
      // hind legs: folded when sitting, stretched out behind when it jumps
      for (const sg of [-1, 1]) {
        rotEuler(gemRot, 0.1 * air, sg * (0.5 - 0.42 * air), 0);
        fromTRS(frogLeg, [sg * 0.3, 0.3, -0.28], gemRot, [1, 1, 0.55 + 0.95 * air]);
        multiply(frogLegW, frogM, frogLeg);
        renderer.draw(sg < 0 ? FM.legL : FM.legR, frogLegW, frogSkin);
      }
    }
  };

  // (the golden stars are gone: the world is for driving, not for collecting points)
  let toastText = "", toastSeq = 0;
  const toast = (t: string) => { toastText = t; toastSeq++; };
  let airT = 0, frogsHopped = 0, lastSplashToast = -99;
  const stepStars = (dt: number) => {
    // air time and big splashes get a cheer
    if (!state.grounded) airT += dt;
    else {
      if (airT > 0.9 && state.speed > 1) toast("Airtime " + airT.toFixed(1) + " s");
      airT = 0;
    }
  };

  // gems that float above the stations
  const gemMesh = up(roundedBox(1.15, 1.15, 1.15, 0.4, 2));
  const gemMats = zones.map((q) => mat(q.def.color, { spec: 0.9, shine: 90, emissive: 0.45 }));
  const gemDone = mat("#8ee0a8", { spec: 0.9, shine: 90, emissive: 0.5 });

  // ------------------------------------------------------------------------------------------------ the works showcase
  // one big wooden board on the stage: a screen with the chosen project (title, address, little dashboard), a list of thumbnails beside it
  // and two arrow buttons. Click an arrow or a thumbnail to flip through the projects, click the screen (or press Enter nearby) to open one.
  const worksList = opts.works ?? [];
  interface Hot { u: number; v: number; hw: number; hh: number; kind: "screen" | "prev" | "next" | "thumb"; i: number }
  const SH_Y0 = 0.14, SH_VC = 3.45, SH_SU = -2.3, SH_SW = 7.2, SH_SHt = (SH_SW * SCREEN_H) / SCREEN_W, SH_RU = 4.6, SH_STEP = 1.7, SH_TW = 2.4, SH_TH = 1.8;
  const wsp = worksSpot as { x: number; z: number; R: number } | null;
  const showcase = (() => {
    if (!wsp || !worksList.length) return null;
    const worksSpot = wsp;
    const N = worksList.length;
    const len = Math.hypot(worksSpot.x, worksSpot.z) || 1;
    const nx = -worksSpot.x / len, nz = -worksSpot.z / len; // the board faces the middle of the island, where the buggy starts
    const yaw = Math.atan2(nx, nz);
    const bx = worksSpot.x - nx * worksSpot.R * 0.38, bz = worksSpot.z - nz * worksSpot.R * 0.38;
    const cs = Math.cos(yaw), sn = Math.sin(yaw);
    const at = (u: number, v: number, w: number): Vec3 => [bx + u * cs + w * sn, SH_Y0 + v, bz - u * sn + w * cs];
    const wood = new MeshBuilder(), dark = new MeshBuilder();
    // posts, feet, backing boards and the top beam
    for (const u of [-6.35, 1.75, 6.4]) {
      wood.add(roundedBox(0.55, 8.2, 0.55, 0.12, 2), TRS(u, 3.5, 0));
      dark.add(roundedBox(1.15, 0.32, 1.15, 0.1, 1), TRS(u, 0.1, 0));
    }
    wood.add(roundedBox(8.5, 5.6, 0.3, 0.08, 1), TRS(SH_SU, SH_VC, -0.2));
    wood.add(roundedBox(3.3, 6.5, 0.3, 0.08, 1), TRS(SH_RU, 3.45, -0.2));
    dark.add(roundedBox(13.4, 1.3, 0.5, 0.1, 2), TRS(-0.1, 7.0, 0.02));
    // the frame round the screen
    const fw = SH_SW / 2 + 0.2, fh = SH_SHt / 2 + 0.2;
    dark.add(roundedBox(SH_SW + 0.7, 0.28, 0.3, 0.06, 1), TRS(SH_SU, SH_VC + fh, -0.02));
    dark.add(roundedBox(SH_SW + 0.7, 0.28, 0.3, 0.06, 1), TRS(SH_SU, SH_VC - fh, -0.02));
    dark.add(roundedBox(0.28, SH_SHt + 0.7, 0.3, 0.06, 1), TRS(SH_SU - fw, SH_VC, -0.02));
    dark.add(roundedBox(0.28, SH_SHt + 0.7, 0.3, 0.06, 1), TRS(SH_SU + fw, SH_VC, -0.02));
    // little roof lips over the screen and the list
    dark.add(roundedBox(SH_SW + 1.2, 0.18, 0.7, 0.06, 1), TRS(SH_SU, SH_VC + fh + 0.38, 0.1));
    dark.add(roundedBox(3.7, 0.18, 0.7, 0.06, 1), TRS(SH_RU, 6.78, 0.1));
    const woodM = mat("#c0804f", { spec: 0.1, shade: 0.3 });
    const darkM = mat("#7c4c2c", { spec: 0.1, shade: 0.3 });
    const woodMesh = up(wood.done()[0]), darkMesh = up(dark.done()[0]);
    // the pictures
    const decA = renderer.createDecal(paintWorkScreen(worksList[0], 0, N), SCREEN_H / SCREEN_TEX);
    const decB = renderer.createDecal(paintWorkScreen(worksList[Math.min(1, N - 1)], Math.min(1, N - 1), N), SCREEN_H / SCREEN_TEX);
    const thumbs = worksList.map((w) => renderer.createDecal(paintWorkThumb(w), THUMB_H / THUMB_TEX));
    const arrowL = renderer.createDecal(paintArrow(-1), 1);
    const arrowR = renderer.createDecal(paintArrow(1), 1);
    const beam = renderer.createDecal(paintWorkBeam(N), 1);
    const ring = renderer.createDecal(paintThumbRing(), THUMB_H / THUMB_TEX);
    for (let k = 0; k < 10; k++) colliders.push({ ...(() => { const p = at(-6.4 + k * 1.42, 0, 0); return { x: p[0], z: p[2] }; })(), r: 0.78, h: 8 });
    return {
      N, yaw, bx, bz, cs, sn, at, woodM, darkM, woodMesh, darkMesh, decs: [decA, decB], front: 0, shown: 0, fade: 1,
      selT: 0, selA: 0, hot: [] as Hot[], hover: "", popT: 0, idle: 0, thumbs, arrowL, arrowR, beam, ring,
      model: TRS(bx, SH_Y0, bz, 0, yaw, 0),
    };
  })();
  const showSelect = (i: number, userAction: boolean) => {
    const sc = showcase;
    if (!sc) return;
    const N = sc.N;
    i = ((i % N) + N) % N;
    if (i === sc.shown) return;
    // the shortest way round the loop
    let d = i - (((Math.round(sc.selT) % N) + N) % N);
    if (d > N / 2) d -= N; else if (d < -N / 2) d += N;
    sc.selT += d;
    const back = 1 - sc.front;
    const dec = sc.decs[back];
    if (dec) renderer.updateDecal(dec, paintWorkScreen(worksList[i], i, N));
    sc.front = back;
    sc.shown = i;
    sc.fade = 0;
    sc.idle = userAction ? 0 : sc.idle;
  }
  const showStep = (dir: number) => { if (showcase) showSelect(showcase.shown + dir, true); };
  const wrapN = (x: number, n: number) => x - n * Math.round(x / n);
  const openShown = () => {
    const sc = showcase;
    if (!sc) return;
    audio.chime(sc.shown + 2);
    sc.popT = 1;
    sc.idle = 0;
    const k = sc.shown;
    window.setTimeout(() => opts.onWork?.(k), 420);
  };
  const drawShowcase = (dt: number) => {
    const sc = showcase;
    if (!sc) return;
    const d = Math.hypot(sc.bx - state.x, sc.bz - state.z);
    nearWork = d < 16;
    sc.hot.length = 0;
    if (d > 130 || !renderer.boxVisible(sc.bx - 8, sc.bx + 8, 0, 9, sc.bz - 8, sc.bz + 8)) return;
    sc.selA += (sc.selT - sc.selA) * Math.min(1, dt * 7);
    if (sc.fade < 1) sc.fade = Math.min(1, sc.fade + dt * 3.2);
    sc.popT = Math.max(0, sc.popT - dt * 2.5);
    // flips through the projects by itself while you are near and not pointing at anything
    if (d < 34 && !sc.hover) {
      sc.idle += dt;
      if (sc.idle > 7) { showSelect(sc.shown + 1, false); sc.idle = 0; }
    } else sc.idle = 0;
    renderer.draw(sc.woodMesh, sc.model, sc.woodM);
    renderer.draw(sc.darkMesh, sc.model, sc.darkM);
    const put = (u: number, v: number, w: number, sw: number, sh: number) => { const p = sc.at(u, v, w); return TRS(p[0], p[1], p[2], 0, sc.yaw, 0, sw, sh, 1); };
    if (sc.beam) renderer.drawDecal(sc.beam, put(-0.1, 7.0, 0.27, 12.9, 1.2));
    // the screen (the old picture stays underneath while the new one fades in)
    const pop = 1 + 0.03 * Math.sin(Math.PI * (1 - sc.popT)) * (sc.popT > 0 ? 1 : 0) + (sc.hover === "screen0" ? 0.012 : 0);
    const old = sc.decs[1 - sc.front], cur = sc.decs[sc.front];
    if (sc.fade < 1 && old) renderer.drawDecal(old, put(SH_SU, SH_VC, 0.02, SH_SW * pop, SH_SHt * pop));
    if (cur) renderer.drawDecal(cur, put(SH_SU, SH_VC, 0.02, SH_SW * pop, SH_SHt * pop), sc.fade < 1 ? sc.fade : 1);
    sc.hot.push({ u: SH_SU, v: SH_VC, hw: SH_SW / 2, hh: SH_SHt / 2, kind: "screen", i: 0 });
    // arrows
    for (const [kind, u, dec] of [["prev", -6.35, sc.arrowL], ["next", 1.75, sc.arrowR]] as ["prev" | "next", number, Decal | null][]) {
      const hv = sc.hover === kind + "0" ? 1.14 : 1;
      if (dec) renderer.drawDecal(dec, put(u, SH_VC, 0.3, 0.95 * hv, 0.95 * hv));
      sc.hot.push({ u, v: SH_VC, hw: 0.5, hh: 0.5, kind, i: 0 });
    }
    // the thumbnail list: it slides so the chosen project sits in the middle, and the ends fade out
    for (let i = 0; i < sc.N; i++) {
      const r = wrapN(i - sc.selA, sc.N), ar = Math.abs(r);
      if (ar > 1.55) continue;
      const dec = sc.thumbs[i];
      if (!dec) continue;
      const hv = sc.hover === "thumb" + i ? 1.06 : 1;
      const k = (1.1 - 0.2 * Math.min(1, ar)) * hv;
      const v = SH_VC - r * SH_STEP;
      renderer.drawDecal(dec, put(SH_RU, v, 0.02, SH_TW * k, SH_TH * k), clamp((1.55 - ar) / 0.4, 0, 1));
      if (i === sc.shown && sc.ring) renderer.drawDecal(sc.ring, put(SH_RU, v, 0.03, SH_TW * k * 1.03, SH_TH * k * 1.03), 0.85 + 0.15 * Math.sin(time * 4));
      if (ar < 1.3) sc.hot.push({ u: SH_RU, v, hw: (SH_TW * k) / 2, hh: (SH_TH * k) / 2, kind: "thumb", i });
    }
  };

  // windmill sails (spin) and tyre marks
  const barB = new MeshBuilder();
  barB.add(roundedBox(0.34, 8.6, 0.14, 0.06, 1));
  barB.add(roundedBox(8.6, 0.34, 0.14, 0.06, 1));
  barB.add(sphere(0.42, 12, 8), TRS(0, 0, 0.06));
  const sailBars = up(barB.done()[0]);
  const panB = new MeshBuilder();
  panB.add(roundedBox(1.1, 2.8, 0.07, 0.03, 1), TRS(0.8, 2.6, 0.04));
  panB.add(roundedBox(2.8, 1.1, 0.07, 0.03, 1), TRS(-2.6, 0.8, 0.04));
  panB.add(roundedBox(1.1, 2.8, 0.07, 0.03, 1), TRS(-0.8, -2.6, 0.04));
  panB.add(roundedBox(2.8, 1.1, 0.07, 0.03, 1), TRS(2.6, -0.8, 0.04));
  const sailPanels = up(panB.done()[0]);
  const sailBarM = mat("#8a5a44", { spec: 0.2 });
  const sailPanM = mat("#fff1dc", { spec: 0.3 });
  const wmHub: Vec3 | null = windSpot
    ? [windSpot[0] + Math.sin(Math.atan2(-windSpot[0], -windSpot[1])) * 1.85, 5.1, windSpot[1] + Math.cos(Math.atan2(-windSpot[0], -windSpot[1])) * 1.85]
    : null;
  const wmYaw = windSpot ? Math.atan2(-windSpot[0], -windSpot[1]) : 0;
  let sailAng = 0, sailSpd = 0.6;
  const sailM = mat4();

  const MAX_MARKS = 150;
  const marksMesh = renderer.createQuadMesh(MAX_MARKS);
  const markPos = new Float32Array(MAX_MARKS * 12);
  const MAX_GLOWS = 1100;
  const glowData = new Float32Array(MAX_GLOWS * 8);
  let glowN = 0;
  // fire tongues are drawn by their own shader (renderer.drawFlames)
  const FLAME_CAP = 420;
  const flameData = new Float32Array(FLAME_CAP * 8);
  let flameN = 0;
  const pushFlame = (x: number, y: number, z: number, age: number, seed: number, heat: number, size: number, alpha: number) => {
    if (flameN >= FLAME_CAP) return;
    const o = flameN++ * 8;
    flameData[o] = x; flameData[o + 1] = y; flameData[o + 2] = z; flameData[o + 3] = age; flameData[o + 4] = seed; flameData[o + 5] = heat; flameData[o + 6] = size; flameData[o + 7] = alpha;
  };
  const pushGlow = (x: number, y: number, z: number, c: Vec3, size: number, alpha: number) => {
    if (glowN >= MAX_GLOWS) return;
    const o = glowN++ * 8;
    glowData[o] = x; glowData[o + 1] = y; glowData[o + 2] = z;
    glowData[o + 3] = c[0]; glowData[o + 4] = c[1]; glowData[o + 5] = c[2];
    glowData[o + 6] = size; glowData[o + 7] = alpha;
  };
  const RED: Vec3 = [1, 0.25, 0.25];
  const DUST_C: Vec3 = [0.96, 0.9, 0.78];
  const gemRot = mat3();
  const sailRot = mat3();
  const markM = mat("#5d4e5a", { spec: 0.02, shade: 0.1 });

  // ------------------------------------------------------------------------------------------------ labels
  const labelEls: HTMLElement[] = [];
  const mkLabel = (text: string, cls: string) => {
    const el = document.createElement("div");
    el.className = "aw-label " + cls;
    el.textContent = text;
    el.style.visibility = "hidden";
    labels.appendChild(el);
    labelEls.push(el);
    return el;
  };
  const zoneLabels = zones.map((q, i) => {
    const el = mkLabel(q.def.name, "");
    el.style.setProperty("--c", q.def.color);
    el.dataset.index = String(i + 1);
    return el;
  });
  const startLabel = mkLabel("START", "aw-label-start");
  const plazaTags = plazaTagDefs.map((t) => ({ ...t, el: mkLabel(t.text, "aw-label-tag") }));
  let nearWork = false;

  // ------------------------------------------------------------------------------------------------ state
  const START = { x: 0, z: 7, h: Math.PI };
  const state = newCar(START.x, START.z, START.h);
  const visited = zones.map(() => false);
  const calm = opts.reducedMotion;
  let current: number | null = null;
  let waveT = 99;
  let blinkT = 2;
  let blink = 0;
  let boost = false;
  let kbBoost = false;
  let hbKey = false;
  let hbTouch = false;
  const keys = new Set<string>();
  let axisT = 0;
  let axisS = 0;
  let disposed = false;
  let time = 0;
  let camX = START.x, camZ = START.z;
  let lastW = 0, lastH = 0;
  // render scale: the device pixel ratio, capped by a pixel budget (a big or high-density screen would otherwise ask the GPU for 4-6 million
  // heavily shaded pixels), then trimmed further by the frame-time controller below. The CSS size never changes.
  // phones are small in CSS pixels, so their native density is affordable: a 390x844 screen at 2.0 is ~1.3M pixels (the controller trims it if the phone struggles)
  const dprCap = Math.min(window.devicePixelRatio || 1, lite ? 2 : 1.5);
  const PIXEL_BUDGET = lite ? 1.35e6 : 2.3e6;
  let resScale = 1;
  const MIN_SCALE = lite ? 0.6 : 0.45;
  const effDpr = () => Math.max(0.3, Math.min(dprCap, Math.sqrt(PIXEL_BUDGET / Math.max(1, lastW * lastH))) * resScale);
  const grassFloor = nature ? Math.ceil(nature.grassDraw * (lite ? 0.62 : 0.75)) : 0;
  let ema = 0, warm = 0, cool = 1.5, downs = 0;
  let infoClock = 0;

  // sound + juice
  const audio = createAudio(!!opts.muted);
  const unlockAudio = () => audio.unlock();
  window.addEventListener("pointerdown", unlockAudio, { passive: true });
  window.addEventListener("keydown", unlockAudio);
  let hornHeld = false;
  let hornT = 0;
  let shake = 0;
  let markT = 0;
  const marks: { x: number; z: number; yaw: number; age: number }[] = [];
  type Spark = { x: number; y: number; z: number; vx: number; vy: number; vz: number; life: number; max: number; size: number; c: Vec3; g: number; grow?: number; al?: number };
  const sparks: Spark[] = [];
  const emitSpark = (x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, c: Vec3, max = 0.7, g = 16, grow?: number, al?: number) => {
    if (sparks.length > 320) sparks.shift();
    sparks.push({ x, y, z, vx, vy, vz, life: 0, max, size, c, g, grow, al });
  };
  const petals = Array.from({ length: calm ? 0 : 44 }, (_, i) => ({
    x: (mulberry32(i + 5)() - 0.5) * 90,
    y: 1 + mulberry32(i + 50)() * 8,
    z: (mulberry32(i + 90)() - 0.5) * 70,
    ph: i * 1.7,
    c: ([[1, 0.7, 0.8], [1, 0.95, 0.85], [1, 0.9, 0.5], [0.62, 0.8, 0.35], [0.9, 0.75, 0.3]] as Vec3[])[i % 5],
  }));
  /** butterflies: a few bright wings flitting low over the meadow near the buggy */
  const flies = Array.from({ length: calm ? 0 : 9 }, (_, i) => ({
    x: (mulberry32(i + 300)() - 0.5) * 60, z: (mulberry32(i + 330)() - 0.5) * 44, ph: i * 2.3,
    c: ([[1, 0.78, 0.2], [0.95, 0.95, 1], [1, 0.55, 0.25], [0.6, 0.75, 1]] as Vec3[])[i % 4],
  }));
  const impact = (kind: BumpKind, strength: number, x: number, z: number) => {
    const dx = x - state.x, dz = z - state.z;
    audio.bump(kind, strength, Math.max(-1, Math.min(1, dx / 26)), 1 / (1 + Math.hypot(dx, dz) / 22));
    if (strength > 3) {
      const n = Math.min(7, 2 + Math.floor(strength / 3));
      for (let i = 0; i < n; i++) {
        const a = Math.random() * Math.PI * 2;
        emitSpark(x, 0.7, z, Math.cos(a) * 3.5, 2 + Math.random() * 3, Math.sin(a) * 3.5, 0.34, [1, 0.93, 0.7], 0.45);
      }
    }
    if (!calm && (kind === "wall" || kind === "land") && strength > 5) shake = Math.max(shake, Math.min(0.5, strength * 0.028));
  };

  const dust: { x: number; y: number; z: number; vx: number; vz: number; life: number; max: number; size: number }[] = [];
  const emitDust = (x: number, z: number, vx: number, vz: number, size: number) => {
    if (dust.length > 40) dust.shift();
    dust.push({ x, y: 0.25, z, vx: vx * 0.15 + (Math.random() - 0.5) * 1.2, vz: vz * 0.15 + (Math.random() - 0.5) * 1.2, life: 0, max: 0.55 + Math.random() * 0.35, size });
  };

  // ---- real flames: tongues of fire that rise, flicker, shrink and turn from white-yellow through orange to red, then smoke.
  // Each tongue is two soft sprites (a red-orange body and a hot core); the camp fires burn all the time, drum blasts leave a fire behind.
  interface Flame { x: number; y: number; z: number; vx: number; vy: number; vz: number; life: number; max: number; size: number; ph: number }
  const flames: Flame[] = [];
  const FLAME_MAX = lite ? 110 : 260;
  const emitFlame = (x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, max: number) => {
    if (flames.length >= FLAME_MAX) flames.shift();
    flames.push({ x, y, z, vx, vy, vz, life: 0, max, size, ph: Math.random() * 6.28 });
  };
  const fireSites: { x: number; z: number; age: number; life: number; power: number }[] = [];
  const FL_B: Vec3 = [1, 0.46, 0.08];
  const stepFlames = (dt: number) => {
    const wx = nature ? nature.wind[0] : 0, wz = nature ? nature.wind[1] : 0;
    for (let i = flames.length - 1; i >= 0; i--) {
      const f = flames[i];
      f.life += dt;
      if (f.life > f.max) {
        // the last of each tongue turns into a puff of smoke
        if (!calm && Math.random() < 0.7) emitSpark(f.x, f.y + f.size * 0.9, f.z, wx * 0.6 + (Math.random() - 0.5) * 0.4, 1.1, wz * 0.6 + (Math.random() - 0.5) * 0.4, 0.9 * f.size + 0.35, [0.16, 0.15, 0.15], 3.2, -0.2, 3.0);
        flames.splice(i, 1);
        continue;
      }
      const t = f.life / f.max;
      f.vy += (1.8 - t * 0.6) * dt;
      f.vx += (Math.sin(time * 8 + f.ph) * 0.9 + wx * 0.7) * dt;
      f.vz += (Math.cos(time * 7 + f.ph * 1.3) * 0.9 + wz * 0.7) * dt;
      f.x += f.vx * dt; f.y += f.vy * dt; f.z += f.vz * dt;
      f.vx *= 1 - 1.6 * dt; f.vz *= 1 - 1.6 * dt;
      // a tongue grows quickly, holds, then thins away; its base stays on the fuel and its tip leans with the wind
      const grow = t < 0.22 ? 0.4 + 0.6 * (t / 0.22) : 1 - 0.62 * ((t - 0.22) / 0.78);
      const k = 1 + Math.sin(time * 19 + f.ph * 3) * 0.08;
      const sz = f.size * 1.5 * grow * k;
      const seed = (f.ph / 6.283) % 1;
      pushFlame(f.x, f.y + sz * 0.42, f.z, t, seed, 1 - t * 0.55, sz, Math.min(1, 1.15 * (1 - t * t)));
      // a faint warm halo gives the fire its light on the ground and grass
      if (t < 0.6) pushGlow(f.x, f.y + sz * 0.3, f.z, FL_B, sz * 1.5, 0.16 * (1 - t / 0.6));
    }
    for (let i = fireSites.length - 1; i >= 0; i--) {
      const q = fireSites[i];
      q.age += dt;
      if (q.age > q.life) { fireSites.splice(i, 1); continue; }
      const burn = 1 - q.age / q.life;
      const near = Math.abs(q.x - camX) < 40 && Math.abs(q.z - camZ) < 32;
      if (!near) continue;
      const nEm = dt * (lite ? 26 : 50) * (0.3 + 0.7 * burn) * Math.min(1.4, q.power);
      let em = Math.floor(nEm) + (Math.random() < nEm % 1 ? 1 : 0);
      while (em-- > 0) {
        const a = Math.random() * 6.28, r = Math.random() * 0.7;
        emitFlame(q.x + Math.cos(a) * r, 0.25, q.z + Math.sin(a) * r, Math.cos(a) * 0.4, 1.4 + Math.random() * 2.2 * burn, Math.sin(a) * 0.4, 0.8 + Math.random() * 0.8 * burn, 0.5 + Math.random() * 0.55);
      }
      if (!calm && Math.random() < dt * 4 * burn) emitSpark(q.x + (Math.random() - 0.5), 1.6, q.z + (Math.random() - 0.5), (Math.random() - 0.5) * 0.8, 1.6 + Math.random(), (Math.random() - 0.5) * 0.8, 1.3 + Math.random(), [0.15, 0.14, 0.14], 3.4, -0.15, 3.0);
      if (Math.random() < dt * 9 * burn) audio.crackle(1 / (1 + Math.hypot(q.x - camX, q.z - camZ) / 14), Math.max(-1, Math.min(1, (q.x - camX) / 30)));
      const fk = 0.75 + 0.25 * Math.sin(time * 14 + q.x);
      pushGlow(q.x, 1.0, q.z, [1, 0.5, 0.16], 4.5 * burn * fk + 1.2, 0.55 * burn);
      if (!calm && Math.random() < dt * 5 * burn) emitSpark(q.x, 0.9, q.z, (Math.random() - 0.5) * 2, 2.5 + Math.random() * 2, (Math.random() - 0.5) * 2, 0.12, [1, 0.7, 0.25], 1.2, 3);
    }
  };
  // ---- thunderstorms at night only: now and then a jagged white-violet bolt drops from the sky, the whole scene flashes, pink sparks burst where it lands
  // and the thunder arrives a moment later (sooner and sharper when it is close)
  interface Bolt { gx: number; gz: number; top: number; flip: boolean; age: number; life: number; flick: number[]; fl: number }
  let bolt: Bolt | null = null;
  let boltT = 6 + Math.random() * 8;
  let boltFlash = 0;
  let thunderShake: { t: number; amp: number } | null = null;
  let rumbleT = 0, rumbleAmp = 0; // the shaking that goes on while the thunder rolls
  const strike = () => {
    // mostly ahead of the buggy (where the camera looks) so the bolt is seen, sometimes anywhere around
    const a = Math.random() < 0.8 ? Math.atan2(-Math.cos(camYaw), -Math.sin(camYaw)) + (Math.random() - 0.5) * 0.6 : Math.random() * 6.28, d = 36 + Math.random() * 22;
    const gx = camX + Math.cos(a) * d, gz = camZ + Math.sin(a) * d;
    // the strike itself is the photograph of a real bolt, standing on the ground at (gx, gz) and always facing the camera
    bolt = { gx, gz, top: 21 + Math.random() * 8, flip: Math.random() < 0.5, age: 0, life: 0.85 + Math.random() * 0.35, flick: [Math.random(), Math.random(), Math.random()], fl: 1 };
    const dist = Math.hypot(gx - camX, gz - camZ);
    audio.thunder(1 / (1 + dist / 28), 0.12 + dist / 90, Math.max(-1, Math.min(1, (gx - camX) / 40)));
    if (!calm) shake = Math.max(shake, 0.2 + 0.2 / (1 + dist / 25)); // a jolt with the flash itself
    thunderShake = { t: 0.12 + dist / 90, amp: 0.34 + 0.5 / (1 + dist / 22) }; // and the whole world shakes when the sound arrives
    for (let i = 0; i < (lite ? 20 : 46); i++) {
      const aa = Math.random() * 6.28, o = 1 + Math.random() * 5;
      emitSpark(gx, 0.4, gz, Math.cos(aa) * o, 2 + Math.random() * 6, Math.sin(aa) * o, 0.16, [0.75 + Math.random() * 0.15, 0.85, 1], 0.5 + Math.random() * 0.7, 12);
    }
  };
  // ---- night showers: now and then, for a minute or so, rain sets in (streaks, a hush of fog, the rain on the leaves), then it clears again
  let rainK = 0; // 0..1 how hard it is raining right now
  let rainOn = false;
  let rainT = 14 + Math.random() * 20; // seconds until the next change
  const RAIN_N = lite ? 420 : 1100;
  const rainData = new Float32Array(RAIN_N * 12);
  const rainSeed = Float32Array.from({ length: RAIN_N * 3 }, () => Math.random());
  let rainTime = 0, rainRip = 0, rainWasNight = false;
  const stepRain = (dt: number) => {
    if (calm) { rainK = Math.max(0, rainK - dt * 0.4); return; }
    rainT -= dt;
    const isNight = nightK >= 0.55;
    if (isNight && !rainWasNight) { rainOn = false; rainT = 8 + Math.random() * 45; } // each night the first shower comes a little while after dark
    rainWasNight = isNight;
    if (!isNight) {
      // morning and evening are dry: a shower that is still on when the light comes back just fades away
      if (rainOn) { rainOn = false; rainT = 30 + Math.random() * 40; }
    } else if (rainT <= 0) {
      rainOn = !rainOn;
      rainT = rainOn ? 40 + Math.random() * 35 : 75 + Math.random() * 110; // a shower lasts 40-75 s, then 75-185 s of dry night
    }
    rainK += ((rainOn ? 1 : 0) - rainK) * Math.min(1, dt * (rainOn ? 0.45 : 0.3));
    if (rainK < 0.01) { rainK = 0; return; }
    rainTime += dt;
    // rings on the river under the drops (near the camera only)
    rainRip -= dt;
    if (rainRip <= 0 && nature) {
      rainRip = 0.18 / (0.3 + rainK);
      const pts = river.pts, i = Math.floor(Math.random() * pts.length);
      const q = pts[i];
      if (Math.hypot(q.x - camX, q.z - camZ) < 34) nature.ripple(q.x + (Math.random() - 0.5) * q.hw, q.z + (Math.random() - 0.5) * q.hw, 0.1 + 0.12 * Math.random());
    }
  };
  const drawRain = () => {
    if (rainK < 0.02) return;
    const eye = renderer.eye, W = 46, H = 22, cx = (camX + eye[0]) / 2, cz = (camZ + eye[2]) / 2; // the rain falls round the buggy and the camera between
    const wx = nature ? nature.wind[0] : 0.5, wz = nature ? nature.wind[1] : 0.3;
    const sp = 21; // m/s
    const vx = wx * 2.2, vz = wz * 2.2;
    const n = Math.floor(RAIN_N * (0.25 + 0.75 * rainK));
    const base = 0;
    const len = 0.075; // streak length in seconds of fall: ~1.6 m
    let o = 0;
    for (let i = 0; i < n; i++) {
      const rx = rainSeed[i * 3], rz = rainSeed[i * 3 + 1], ph = rainSeed[i * 3 + 2];
      // the lattice stays put in the world while the camera moves through it, and wraps round the camera
      const ff = (ph - (rainTime * sp) / H) % 1;
      const y = base + H * (ff < 0 ? ff + 1 : ff);
      const fall = (y - base) / sp; // seconds still to fall: the slant carries the drop sideways meanwhile
      const px = cx + ((((rx * W - cx) % W) + W) % W) - W / 2 - vx * fall;
      const pz = cz + ((((rz * W - cz) % W) + W) % W) - W / 2 - vz * fall;
      rainData[o++] = px - vx * len; rainData[o++] = y + sp * len; rainData[o++] = pz - vz * len; rainData[o++] = 0; rainData[o++] = 0; rainData[o++] = 0;
      rainData[o++] = px; rainData[o++] = y; rainData[o++] = pz; rainData[o++] = 1; rainData[o++] = 0; rainData[o++] = 0;
    }
    renderer.drawRain(rainData, n, [0.8, 0.88, 1.0], 0.95 * (0.45 + 0.55 * rainK));
  };
  const stepLightning = (dt: number) => {
    if (thunderShake) { thunderShake.t -= dt; if (thunderShake.t <= 0) { if (!calm) { shake = Math.max(shake, thunderShake.amp); rumbleT = 1.6; rumbleAmp = thunderShake.amp; } thunderShake = null; } }
    if (rumbleT > 0) { rumbleT -= dt; if (!calm) shake = Math.max(shake, rumbleAmp * Math.max(0, rumbleT / 1.6) * (0.55 + 0.45 * Math.sin(rumbleT * 38))); }
    if (calm) { bolt = null; boltFlash = Math.max(0, boltFlash - dt * 4); return; }
    boltT -= dt;
    if (boltT <= 0 && !bolt) { if (nightK > 0.6) { boltT = rainK > 0.4 ? 4 + Math.random() * 9 : 10 + Math.random() * 18; strike(); } else boltT = 3; } // thunderstorms only at night
    boltFlash = Math.max(0, boltFlash - dt * 3.2);
    if (!bolt) return;
    const b = bolt;
    b.age += dt;
    if (b.age > b.life) { bolt = null; return; }
    // a flicker: bright, a gap, bright again, then it fades
    const t = b.age;
    const fl = t < 0.09 ? 1 : t < 0.17 ? 0.25 : t < 0.3 ? 1 : Math.max(0, 1 - (t - 0.3) / (b.life - 0.3));
    boltFlash = Math.max(boltFlash, fl * (t < 0.35 ? 0.9 : 0.25));
    b.fl = fl;
    const wk = 1;
    const g: Vec3 = [b.gx, 0, b.gz];
    // the bright cloud the bolt hangs from, and the glow where it lands
    pushGlow(b.gx, b.top * 1.05, b.gz, [0.5, 0.62, 1], 60, 0.4 * fl * wk);
    pushGlow(g[0], 0.6, g[2], [0.7, 0.8, 1], 6 * (0.5 + fl), 0.7 * fl * wk);
    if (t < 0.5 && Math.random() < dt * 40) emitSpark(g[0], 0.4, g[2], (Math.random() - 0.5) * 7, 2 + Math.random() * 5, (Math.random() - 0.5) * 7, 0.14, [0.8, 0.88, 1], 0.6, 12);
  };

  let smokeT = 0;
  const pose: Pose = newPose();
  const ctx: ClipCtx = { t: 3, time: 0, phase: 0, gazeX: 0, gazeY: 0, gazeW: 0, blink: 0, happy: 0.6 };
  const tmpPose: Pose = newPose();
  const Gm = mat4();
  const rot = mat3();
  const carM = mat4();
  const wheelM = mat4();
  const seatM = mat4();
  const robotM = mat4();
  const tmpM = mat4();
  const idM = mat4();
  const gemM = mat4();

  const reset = () => {
    Object.assign(state, newCar(START.x, START.z, START.h));
    for (const t of toys) resetProp(t.p);
    resetBreakables();
    resetBirds();
    marks.length = 0;
  };

  // ------------------------------------------------------------------------------------------------ input
  const typing = (t: EventTarget | null) => {
    const el = t as HTMLElement | null;
    return !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable);
  };
  const GAME_KEYS = new Set(["w", "a", "s", "d", "arrowup", "arrowdown", "arrowleft", "arrowright", " ", "shift", "r", "h", "b", "q", "e", "c"]);
  const onKeyDown = (e: KeyboardEvent) => {
    if (typing(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (!GAME_KEYS.has(k)) return;
    // keep Enter/Space on focused buttons working for the UI
    if (k === " " && (e.target as HTMLElement | null)?.tagName === "BUTTON") return;
    e.preventDefault();
    if (k === "r") reset();
    else if (k === "c") {
      if (!e.repeat) cycleCamera();
    }

    else if (k === " ") doJump();
    else if (k === "h") {
      if (!e.repeat) {
        hornHeld = true;
        audio.horn(true);
      }
    }
    else if (k === "shift") kbBoost = true;
    else if (k === "b") hbKey = true;
    else keys.add(k);
  };
  const onKeyUp = (e: KeyboardEvent) => {
    const k = e.key.toLowerCase();
    if (k === "shift") kbBoost = false;
    if (k === "b") hbKey = false;
    if (k === "h" && hornHeld) {
      hornHeld = false;
      audio.horn(false);
    }
    keys.delete(k);
  };
  // ---- free camera: drag to orbit, wheel / pinch to zoom, Q / E to turn, C cycles overview / chase / free
  let camYaw = 0, camYawT = 0, camPitch = 0.78, camPitchT = 0.78, camZoom = 1, camZoomT = 1;
  let camMode: "overview" | "chase" | "free" = "overview";
  const cycleCamera = () => {
    camMode = camMode === "overview" ? "chase" : camMode === "chase" ? "free" : "overview";
    if (camMode === "overview") {
      camYawT = 0;
      camPitchT = 0.78;
      camZoomT = 1;
    } else if (camMode === "chase") {
      camPitchT = 0.36;
      camZoomT = 0.3;
    }
  };
  const ptrs = new Map<number, { x: number; y: number }>();
  let pinch0 = 0;
  const onPtrDown = (e: PointerEvent) => {
    if (e.pointerType === "mouse" && e.button !== 0 && e.button !== 2) return;
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try { canvas.setPointerCapture(e.pointerId); } catch { /* not capturable */ }
    if (ptrs.size === 2) {
      const [a, b] = [...ptrs.values()];
      pinch0 = Math.hypot(a.x - b.x, a.y - b.y);
    }
  };
  const onPtrMove = (e: PointerEvent) => {
    const p = ptrs.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    p.x = e.clientX;
    p.y = e.clientY;
    if (ptrs.size === 1) {
      if (camMode === "overview") camMode = "free";
      camYawT -= dx * 0.0065;
      camPitchT = clamp(camPitchT + dy * 0.0055, 0.06, 1.5);
    } else if (ptrs.size === 2) {
      const [a, b] = [...ptrs.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinch0 > 8 && d > 8) camZoomT = clamp(camZoomT * (pinch0 / d), 0.1, 1.6);
      pinch0 = d;
      if (camMode === "overview") camMode = "free";
    }
  };
  const onPtrUp = (e: PointerEvent) => {
    ptrs.delete(e.pointerId);
    pinch0 = 0;
  };
  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    camZoomT = clamp(camZoomT * Math.exp(e.deltaY * 0.0012), 0.1, 1.6);
    if (camMode === "overview") camMode = "free";
  };
  const onCtx = (e: Event) => e.preventDefault();
  canvas.style.touchAction = "none";
  canvas.addEventListener("pointerdown", onPtrDown);
  canvas.addEventListener("pointermove", onPtrMove);
  canvas.addEventListener("pointerup", onPtrUp);
  canvas.addEventListener("pointercancel", onPtrUp);
  canvas.addEventListener("wheel", onWheel, { passive: false });
  canvas.addEventListener("contextmenu", onCtx);
  canvas.addEventListener("dblclick", () => {
    camMode = "overview";
    camYawT = 0;
    camPitchT = 0.78;
    camZoomT = 1;
  });
  const onBlur = () => {
    keys.clear();
    kbBoost = false;
    hbKey = false;
    hornHeld = false;
    audio.horn(false);
  };
  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("keyup", onKeyUp);
  window.addEventListener("blur", onBlur);

  const doJump = () => {
    if (state.grounded) {
      state.vy = 8.6;
      state.grounded = false;
      state.y += 0.06;
      state.heaveV -= 1.6;
      audio.jump();
    }
  };

  // ------------------------------------------------------------------------------------------------ physics
  /** 0 on the pad / roads / platforms / ramps / ponds, 1 on grass: the same painted map the GPU grass reads */
  const grassAt = (x: number, z: number) => islandMask.grassAt(x, z);
  const events: PropEvent[] = [];
  const carIn = { throttle: 0, steer: 0, boost: false, handbrake: false };
  const cc: [number, number] = [0, 0];
  let grass = 0;
  /** 0..1: how many wheels are in a pond, and when the last ripple / spray was made */
  let wet = 0;
  let wetPrev = 0;
  let rippleT = 0;
  let rippleWheel = 0;
  /** how wet each tyre still is (1 = just came out of the pond); it dries over a few metres and leaves dark prints */
  const wWet = [0, 0, 0, 0];
  const wPX = [0, 0, 0, 0], wPZ = [0, 0, 0, 0];
  let wPok = false;
  /** white water on the surface: where the tyres churned the pond, fading out */
  const foam: { x: number; z: number; life: number; max: number; size: number }[] = [];
  const emitFoam = (x: number, z: number, size: number, max: number) => {
    if (foam.length > 150) foam.shift();
    foam.push({ x, z, life: 0, max, size });
  };
  const wheelInWater = (x: number, z: number) => (ponds.length > 0 && terrain.at(x, z, state.y) < POND_Y - 0.02) || (river.pts.length > 0 && terrain.at(x, z, state.y) < -0.26);
  const WX = [-1.18, 1.18, -1.18, 1.18];
  const WZ = [CAR.LF, CAR.LF, -CAR.LR, -CAR.LR];
  const wheelWorld = (i: number, out: [number, number]) => {
    const sn = Math.sin(state.h), cs = Math.cos(state.h);
    out[0] = state.x + sn * WZ[i] + cs * WX[i];
    out[1] = state.z + cs * WZ[i] - sn * WX[i];
  };
  const wp: [number, number] = [0, 0];

  /** wheel prints: pressed grass, scuffed soil, wet prints after a pond (the trail map is shared with the GPU) */
  const leaveTracks = () => {
    const tm = renderer.trail;
    if (!tm) return;
    for (let i = 0; i < 4; i++) {
      wheelWorld(i, wp);
      const moved = wPok ? Math.hypot(wp[0] - wPX[i], wp[1] - wPZ[i]) : 0;
      if (moved > 8) { wPX[i] = wp[0]; wPZ[i] = wp[1]; continue; }
      const inW = wheelInWater(wp[0], wp[1]);
      if (inW) wWet[i] = 1;
      else if (wWet[i] > 0) wWet[i] = Math.max(0, wWet[i] - moved * 0.06);
      if (wPok && state.grounded && !inW && moved > 0.004 && terrain.at(wp[0], wp[1], state.y) >= -0.2) {
        const slip = i < 2 ? Math.max(state.slipF * 0.8, state.lockSlip * 0.8) : Math.max(state.slipR, state.spinSlip, state.lockSlip, state.handbrake ? 0.6 : 0);
        const press = clamp(0.8 + 0.2 * Math.min(1, slip * 2), 0, 1);
        const w = wWet[i] > 0.04 ? wWet[i] : 0;
        tm.line(wPX[i], wPZ[i], wp[0], wp[1], 0.2, press, w);
      }
      wPX[i] = wp[0]; wPZ[i] = wp[1];
    }
    wPok = true;
  };

  const stepCarWorld = (dt: number) => {
    carIn.throttle = clamp((keys.has("w") || keys.has("arrowup") ? 1 : 0) - (keys.has("s") || keys.has("arrowdown") ? 1 : 0) + axisT, -1, 1);
    carIn.steer = clamp((keys.has("a") || keys.has("arrowleft") ? 1 : 0) - (keys.has("d") || keys.has("arrowright") ? 1 : 0) + axisS, -1, 1);
    carIn.boost = boost || kbBoost;
    carIn.handbrake = hbKey || hbTouch;
    grass = damp(grass, grassAt(state.x, state.z), 10, dt);
    // wading through a pond: heavier, less grip; each wet tyre throws spray, churns white water and sends rings across the surface
    let nWet = 0;
    if ((ponds.length || river.pts.length) && state.grounded) {
      const fwx = Math.sin(state.h), fwz = Math.cos(state.h);
      for (let i = 0; i < 4; i++) {
        wheelWorld(i, wp);
        if (!wheelInWater(wp[0], wp[1])) continue;
        nWet++;
        wWet[i] = 1;
        const sp = state.speed;
        if (sp > 0.8 && Math.random() < dt * (4 + sp * 3)) {
          // droplets: thrown out sideways and up, a little backwards
          const side = WX[i] > 0 ? 1 : -1;
          const a = Math.random() - 0.5;
          emitSpark(wp[0], 0.1, wp[1], Math.cos(state.h) * side * (1 + Math.random() * 2) - fwx * sp * 0.25 + a, 1.6 + Math.random() * 2.2 + sp * 0.12, -Math.sin(state.h) * side * (1 + Math.random() * 2) - fwz * sp * 0.25 + a, 0.2 + Math.random() * 0.1, [0.84, 0.93, 1], 0.55, 13);
        }
        if (sp > 0.6 && Math.random() < dt * (3 + sp * 2.2)) emitFoam(wp[0] + (Math.random() - 0.5) * 0.3, wp[1] + (Math.random() - 0.5) * 0.3, 0.45 + Math.random() * 0.45, 1.8 + Math.random() * 1.2);
      }
      // the bow wave: a heap of white water pushed ahead of the grille
      if (nWet >= 2 && state.speed > 2 && Math.random() < dt * state.speed * 1.6) {
        const sidew = (Math.random() - 0.5) * 1.8;
        emitFoam(state.x + fwx * (CAR.LF + 0.9) + Math.cos(state.h) * sidew, state.z + fwz * (CAR.LF + 0.9) - Math.sin(state.h) * sidew, 0.7 + Math.random() * 0.5, 1.6 + Math.random());
      }
    }
    wet = damp(wet, nWet / 4, 9, dt);
    if (wet > 0.3 && wetPrev <= 0.3 && state.speed > 2) {
      impact("splash", 3 + state.speed * 0.5, state.x, state.z);
      for (let i = 0; i < 12; i++) {
        const a = Math.random() * 6.28;
        emitSpark(state.x, 0.3, state.z, Math.cos(a) * 3, 2.5 + Math.random() * 3, Math.sin(a) * 3, 0.3, [0.85, 0.94, 1], 0.6, 13);
      }
      for (let i = 0; i < 8; i++) emitFoam(state.x + (Math.random() - 0.5) * 3, state.z + (Math.random() - 0.5) * 3.6, 0.6 + Math.random() * 0.6, 2 + Math.random());
      nature?.ripple(state.x, state.z, 1.3);
      frogScare(state.x, state.z, 9);
      if (state.speed > 9 && time - lastSplashToast > 6) { lastSplashToast = time; toast("Big splash!"); }
    }
    wetPrev = wet;
    rippleT -= dt;
    if (nature && wet > 0.1 && state.speed > 0.8 && rippleT <= 0) {
      rippleT = 0.14;
      for (let k = 0; k < 4; k++) {
        const i = (rippleWheel + k) & 3;
        wheelWorld(i, wp);
        if (!wheelInWater(wp[0], wp[1])) continue;
        rippleWheel = i + 1;
        nature.ripple(wp[0], wp[1], 0.45 + Math.min(0.9, state.speed / 12));
        break;
      }
    }
    carIn.throttle *= 1 - 0.22 * wet;
    stepCarPhysics(state, carIn, dt, terrain, (1 - 0.24 * grass) * (1 - 0.3 * wet));
    if (state.landed > 0) {
      for (let i = 0; i < 6; i++) emitDust(state.x + (Math.random() - 0.5) * 2, state.z + (Math.random() - 0.5) * 3, 0, 0, 1.4);
      impact("land", state.landed * 0.9, state.x, state.z);
    }
    // scenery (trees, houses, posts, the backs of ramps)
    const onRamp = terrain.at(state.x, state.z, state.y) > 0.03;
    for (let pass = 0; pass < 2; pass++) {
      for (const sc of colliders) {
        if (Math.abs(sc.x - state.x) > 6 || Math.abs(sc.z - state.z) > 6) continue;
        if (sc.ramp && (onRamp || state.y > 0.35)) continue;
        if (sc.deck && state.y < (sc.dh as number) - UNDER_MARGIN) continue;
        if (sc.uw && state.y >= (sc.dh as number) - UNDER_MARGIN) continue;
        const v = carVsCircle(state, sc.x, sc.z, sc.r, sc.h);
        if (v > 2.2 && pass === 0) {
          const dx = state.x - sc.x, dz = state.z - sc.z, d = Math.hypot(dx, dz) || 1;
          const bk: BumpKind = sc.h === 5 ? "tree" : sc.h === 4 ? "metal" : sc.h < 3 ? "wood" : sc.h >= 6 ? "wall" : "stone";
          impact(bk, v, sc.x + (dx / d) * sc.r, sc.z + (dz / d) * sc.r);
        }
      }
    }
    // the island's rim is a soft invisible wall
    for (let i = 0; i < CAR.OFFS.length; i++) {
      carCircle(state, i, cc);
      const d = Math.hypot(cc[0], cc[1]);
      const pen = d + CAR.RADIUS - (PLAY_R - 0.5);
      if (pen <= 0 || d < 1e-3) continue;
      const nx = -cc[0] / d, nz = -cc[1] / d;
      state.x += nx * pen;
      state.z += nz * pen;
      const rx = cc[0] - state.x - nx * CAR.RADIUS, rz = cc[1] - state.z - nz * CAR.RADIUS;
      const vn = carPointVel(state, nx, nz, rx, rz);
      if (vn < 0) {
        carImpulse(state, nx, nz, rx, rz, -vn / carInvMass(nx, nz, rx, rz));
        if (-vn > 2.2) impact("wall", -vn, cc[0], cc[1]);
      }
    }
    // toys
    for (const t of toys) {
      const v = carVsProp(state, t.p, 0);
      if (v > 1.2) {
        impact(propSound(t.p.kind), v * 1.4, t.p.x, t.p.z);
        if (v > 3 && (t.p.kind === "letter" || t.p.kind === "block")) emitDust(t.p.x, t.p.z, state.vx * 0.3, state.vz * 0.3, 0.9);
      }
    }
    carVsBreakables();
    // wooden planks: a knock for every plank the wheels roll over, louder and faster with speed
    if (state.grounded && state.speed > 1.5) {
      let onDeck = false;
      for (const q of terrain.bridges) {
        const dx = state.x - q.x, dz = state.z - q.z;
        if (Math.abs(dx) > q.span / 2 + 3 || Math.abs(dz) > q.span / 2 + 3) continue;
        const u = dx * Math.sin(q.yaw) + dz * Math.cos(q.yaw), v = dx * Math.cos(q.yaw) - dz * Math.sin(q.yaw);
        if (Math.abs(u) < q.span / 2 + q.ramp * 0.5 && Math.abs(v) < q.width / 2) { onDeck = true; break; }
      }
      if (onDeck) {
        plankAcc += state.speed * dt;
        if (plankAcc > 0.92) {
          plankAcc -= 0.92;
          impact("wood", Math.min(2.6, 0.7 + state.speed * 0.12), state.x, state.z);
          if (state.speed > 7) emitDust(state.x, state.z, state.vx, state.vz, 0.5);
        }
      }
    }

    // ---- effects --------------------------------------------------------------------------------------------
    const nfx = Math.sin(state.h), nfz = Math.cos(state.h);
    state.skid = state.grounded
      ? Math.max(state.slipR, state.slipF * 0.85, state.spinSlip, state.lockSlip * 0.9, state.handbrake && state.speed > 3 ? 0.6 : 0)
      : 0;
    if (state.skid > 0.25 && state.grounded) {
      markT -= dt;
      if (markT <= 0) {
        markT = 0.045;
        const yaw = state.speed > 1.5 ? Math.atan2(state.vx, state.vz) : state.h;
        const wheels = [] as number[];
        if (state.slipR > 0.25 || state.spinSlip > 0.25 || state.lockSlip > 0.4 || state.handbrake) wheels.push(2, 3);
        if (state.slipF > 0.3 || state.lockSlip > 0.55) wheels.push(0, 1);
        for (const wi of wheels) {
          wheelWorld(wi, wp);
          marks.push({ x: wp[0], z: wp[1], yaw, age: 0 });
          if (Math.random() < 0.5) emitDust(wp[0], wp[1], -state.vx, -state.vz, 1.1);
        }
        if (marks.length > MAX_MARKS) marks.splice(0, marks.length - MAX_MARKS);
      }
    }
    leaveTracks();
    // boost flames from the exhaust
    if (state.boosting && state.grounded && Math.random() < 0.9) {
      emitSpark(state.x - nfx * 2.45, 0.85 + state.y, state.z - nfz * 2.45, -nfx * 5 + (Math.random() - 0.5) * 1.5, 0.6 + Math.random(), -nfz * 5 + (Math.random() - 0.5) * 1.5, 0.75, Math.random() < 0.5 ? [1, 0.62, 0.22] : [1, 0.85, 0.4], 0.32, 2);
    }
    // dust: kicked up on grass, sideways slip and wheelspin
    const vlat = Math.abs(state.vx * Math.cos(state.h) - state.vz * Math.sin(state.h));
    if (state.grounded && ((grass > 0.5 && state.speed > 5 && Math.random() < 0.35) || vlat > 2.6 || state.boosting || (carIn.throttle > 0.5 && state.spinSlip > 0.2))) {
      if (Math.random() < 0.6) emitDust(state.x - nfx * 1.7, state.z - nfz * 1.7, -state.vx, -state.vz, state.boosting ? 1.5 : 1.0);
    }
  };

  /** which sound a prop makes when it is hit: letters and blocks are stone (a brick-like clunk), lamps ring, lanterns clink */
  const propSound = (k: PropKind): BumpKind => (k === "letter" || k === "block" ? "brick" : k === "lamp" ? "lamp" : k === "bench" || k === "log" ? "wood" : k === "lantern" ? "metal" : k);
  let toyStep = 0;
  const stepToys = (dt: number) => {
    // sleeping props are only re-checked now and then (did the crate under them move?); everything awake is stepped every time
    toyStep++;
    for (let i = 0; i < propList.length; i++) {
      const p = propList[i];
      if (p.asleep && ((toyStep + i) & 7) !== 0) { p.hitT += dt; continue; }
      stepProp(p, dt, supportFor(p, propList, terrain), events);
      // a brick or letter block dragging along the ground makes the scrape of the recording (the loudest one wins)
      if (!p.asleep && p.grounded && (p.kind === "letter" || p.kind === "block")) {
        const sp = Math.hypot(p.vx, p.vz);
        if (sp > 0.5 && Math.abs(p.vy) < 1.2) {
          const dx = p.x - camX, dz = p.z - camZ;
          audio.scrape(sp, Math.max(-1, Math.min(1, dx / 26)), 1 / (1 + Math.hypot(dx, dz) / 20));
        }
      }
    }
    // pairs: only props that are awake look for partners (awake-awake pairs are visited once)
    for (let i = 0; i < propList.length; i++) {
      const a = propList[i];
      if (a.asleep) continue;
      for (let j = 0; j < propList.length; j++) {
        if (j === i) continue;
        const b = propList[j];
        if (!b.asleep && j < i) continue;
        propPair(a, b, events);
      }
    }
    for (const p of propList) {
      if (p.asleep) continue;
      for (const sc of colliders) {
        if (Math.abs(sc.x - p.x) > 4 || Math.abs(sc.z - p.z) > 4) continue;
        propVsCircle(p, sc.x, sc.z, sc.r, sc.h, events);
      }
      const d = Math.hypot(p.x, p.z);
      const lim = PLAY_R - p.def.r;
      if (d > lim) {
        const k = lim / d;
        p.x *= k; p.z *= k;
        const nx = p.x / lim, nz = p.z / lim;
        const vn = p.vx * nx + p.vz * nz;
        if (vn > 0) { p.vx -= nx * vn * 1.6; p.vz -= nz * vn * 1.6; }
      }
    }
    for (const e of events) {
      impact(e.kind === "wall" ? "wall" : propSound(e.kind), e.strength, e.x, e.z);
      if (e.strength > 3 && (e.kind === "letter" || e.kind === "block")) emitDust(e.x, e.z, 0, 0, 0.8);
    }
    events.length = 0;
    stepShards(dt);
    stepBlasts(dt);
  };

  // ------------------------------------------------------------------------------------------------ zones
  const updateZones = (dt: number) => {
    let inside: number | null = null;
    for (let i = 0; i < zones.length; i++) {
      const d = Math.hypot(zones[i].pos[0] - state.x, zones[i].pos[1] - state.z);
      const lim = current === i ? ZONE_R + 2.2 : ZONE_R;
      if (d < lim) { inside = i; break; }
    }
    if (inside !== current) {
      current = inside;
      if (inside !== null) {
        waveT = 0;
        audio.chime(inside);
        const zc = hexToVec(zones[inside].def.color);
        for (let i = 0; i < 40; i++) {
          const a = Math.random() * Math.PI * 2;
          const sp = 3 + Math.random() * 6;
          const lite = Math.random() < 0.4;
          emitSpark(state.x, 1.4, state.z, Math.cos(a) * sp, 7 + Math.random() * 6, Math.sin(a) * sp, 0.5, lite ? [1, 1, 0.95] : mix(zc, [1, 1, 1], 0.25), 1.1, 14);
        }
        if (!visited[inside]) {
          visited[inside] = true;
          zoneLabels[inside].classList.add("is-visited");
          opts.onVisited(visited.slice());
        }
      }
      opts.onZone(current);
    }
    waveT += dt;
  };

  // ------------------------------------------------------------------------------------------------ robot pose
  const poseRobot = (dt: number) => {
    ctx.time = time;
    blinkT -= dt;
    if (blinkT < 0) { blink = 1; if (blinkT < -0.14) { blinkT = 1.8 + Math.random() * 3; blink = 0; } }
    ctx.blink = blink;
    ctx.t = 3;
    ctx.happy = damp(ctx.happy, state.speed > 14 || waveT < 2 || !state.grounded ? 1 : 0.55, 5, dt);
    composePose(pose, "sit", ctx);
    const steer = clamp(state.steer / 0.5, -1, 1);
    // hands on the wheel
    pose[C.armL] = -0.95 + steer * 0.22;
    pose[C.armR] = -0.95 - steer * 0.22;
    pose[C.armL + 1] = 0;
    pose[C.armR + 1] = 0;
    pose[C.armL + 2] = -0.62;
    pose[C.armR + 2] = 0.62;
    pose[C.handL] = pose[C.handR] = -0.3;
    pose[C.head + 1] = steer * 0.4;
    pose[C.head] = -0.04 - (state.speed > 20 ? 0.08 : 0);
    pose[C.head + 2] = -steer * 0.08;
    pose[C.torsoR + 2] = -steer * 0.05;
    pose[C.legL] = -1.5 + Math.sin(time * 2) * 0.03;
    pose[C.legR] = -1.5 - Math.sin(time * 2) * 0.03;
    pose[C.mouthS + 1] = state.speed > 14 ? 0.35 : -0.5 + ctx.happy * 0.45;
    pose[C.antL] = Math.sin(time * 6) * 0.08 + state.speed * 0.02;
    pose[C.antR] = Math.sin(time * 6 + 1) * 0.08 + state.speed * 0.02;
    pose[C.antL + 2] = Math.sin(time * 5) * 0.1;
    pose[C.antR + 2] = Math.sin(time * 5 + 1) * 0.1;
    if (!state.grounded) {
      // wheeeee: both arms up
      pose[C.armL] = 0;
      pose[C.armR] = 0;
      pose[C.armL + 2] = 1.5;
      pose[C.armR + 2] = -1.5;
      pose[C.mouthS + 1] = 0.7;
    } else if (waveT < 2.4) {
      composePose(tmpPose, "wave", { ...ctx, t: waveT });
      pose[C.armR] = tmpPose[C.armR];
      pose[C.armR + 1] = tmpPose[C.armR + 1];
      pose[C.armR + 2] = tmpPose[C.armR + 2];
      pose[C.handR + 2] = tmpPose[C.handR + 2];
      pose[C.mouthS + 1] = 0.5;
    }
    if (hornHeld) {
      pose[C.mouthS + 1] = 0.85;
      pose[C.antL + 2] += Math.sin(time * 38) * 0.22;
      pose[C.antR + 2] -= Math.sin(time * 38) * 0.22;
      pose[C.head] -= 0.05;
    }
    deriveMouth(pose);
    rig.update(pose);
  };

  // ------------------------------------------------------------------------------------------------ frame
  const ROBOT_SCALE = 0.235;
  const camPos: Vec3 = [0, 0, 0];
  const smooth = (a: number, b: number, x: number) => {
    const t = clamp((x - a) / (b - a), 0, 1);
    return t * t * (3 - 2 * t);
  };
  const draw = (dt: number) => {
    // camera
    camX = damp(camX, state.x, 5.5, dt);
    camZ = damp(camZ, state.z, 5.5, dt);
    const aspect = lastW / Math.max(1, lastH);
    const dist0 = 44 * clamp(1.12 / Math.pow(aspect, 0.5), 0.92, 1.9) + clamp(state.speed - 12, 0, 20) * 0.22;
    if (keys.has("q")) camYawT += 1.6 * dt;
    if (keys.has("e")) camYawT -= 1.6 * dt;
    if ((keys.has("q") || keys.has("e")) && camMode === "overview") camMode = "free";
    if (camMode === "chase") {
      // swing in behind the car, lazily
      let want = state.h + Math.PI;
      while (want - camYawT > Math.PI) want -= Math.PI * 2;
      while (want - camYawT < -Math.PI) want += Math.PI * 2;
      camYawT = damp(camYawT, want, 1.6, dt);
    }
    camYaw = damp(camYaw, camYawT, 7, dt);
    camPitch = damp(camPitch, camPitchT, 7, dt);
    camZoom = damp(camZoom, camZoomT, 7, dt);
    const dist = dist0 * camZoom;
    const pitch = camPitch;
    const close = smooth(0.1, 0.7, camZoom); // 0 = right behind the car, 1 = the classic overview
    const tx = camX, tz = camZ + 1.6 * close;
    const jx = shake > 0.01 ? (Math.random() - 0.5) * shake : 0;
    const jy = shake > 0.01 ? (Math.random() - 0.5) * shake : 0;
    shake *= Math.exp(-9 * dt);
    const fov = 62 + (27 + clamp(state.speed - 14, 0, 14) * 0.22 - 62) * close;
    const ty = 0.6 + (1 - close) * 1.1;
    renderer.time = time;
    const cosP = Math.cos(pitch);
    camPos[0] = tx + Math.sin(camYaw) * cosP * dist + jx;
    camPos[1] = Math.max(0.6, ty + 0.4 + Math.sin(pitch) * dist) + jy;
    camPos[2] = tz + Math.cos(camYaw) * cosP * dist;
    renderer.setCamera(camPos, [tx + jx, ty + jy, tz], fov);
    if (nature) {
      nature.time = time;
      nature.centre[0] = tx;
      nature.centre[1] = tz;
      // a breeze that swells and eases, turning slowly
      const gs = 0.75 + 0.35 * Math.sin(time * 0.21) + 0.15 * Math.sin(time * 0.57);
      const wa = 0.5 + 0.25 * Math.sin(time * 0.05);
      nature.wind[0] = Math.cos(wa) * gs * (calm ? 0.35 : 1);
      nature.wind[1] = Math.sin(wa) * gs * (calm ? 0.35 : 1);
      nature.car[0] = state.x;
      nature.car[1] = state.z;
      nature.car[3] = state.y < 0.6 ? 1 : 0.3;
    }

    // car transform (body pitch / roll / heave come from the suspension model)
    const r = rot;
    rotEuler(r, state.pitch, state.h, state.roll);
    fromTRS(carM, [state.x, state.y + state.heave, state.z], r, [1, 1, 1]);

    // spinning sails
    // the sails turn with the wind: a gust spins them up, a lull lets them slow
    const windS = nature ? Math.hypot(nature.wind[0], nature.wind[1]) : 0.7;
    sailSpd += (0.25 + windS * 0.95 + 0.2 * Math.sin(time * 0.37) - sailSpd) * Math.min(1, dt * 0.8);
    sailAng += dt * sailSpd;
    if (wmHub) {
      rotEuler(sailRot, 0, wmYaw, sailAng);
      fromTRS(sailM, wmHub, sailRot, [1, 1, 1]);
    }

    // snapped shadow-map centre (so shadows do not shimmer), then work out which prop cells are worth drawing
    const texel = (renderer.shadowHalf * 2) / renderer.shadowTexels;
    renderer.shadowCenter[0] = Math.round(state.x / texel) * texel;
    renderer.shadowCenter[1] = Math.round(state.z / texel) * texel;
    const scx = renderer.shadowCenter[0], scz = renderer.shadowCenter[1];
    const sh = renderer.shadowHalf + 1.5;
    for (const g of groups) {
      const b = g.box;
      g.vis = renderer.boxVisible(b[0] - 0.5, b[1] + 0.5, b[2] - 0.5, b[3] + 0.5, b[4] - 0.5, b[5] + 0.5);
      const m = b[3] * 0.5 + 1; // shadows slide sideways with height
      g.shadowVis = g.casts && b[1] + m > scx - sh && b[0] - m < scx + sh && b[5] + m > scz - sh && b[4] - m < scz + sh;
    }

    for (const t of toys) {
      const p = t.p;
      t.vis = renderer.boxVisible(p.x - 1.6, p.x + 1.6, 0, 4.2, p.z - 1.6, p.z + 1.6);
      t.shadowVis = p.x + 3 > scx - sh && p.x - 3 < scx + sh && p.z + 3 > scz - sh && p.z - 3 < scz + sh;
    }

    renderer.begin();
    // 1) ground
    for (const g of groups) if (g.layer === 0 && g.vis) for (const m of g.meshes) renderer.draw(m, idM, g.mat);
    // tyre marks (one dynamic mesh; they fade out by shrinking)
    {
      let n = 0;
      for (let i = marks.length - 1; i >= 0; i--) {
        const mk = marks[i];
        mk.age += dt;
        if (mk.age > 10) { marks.splice(i, 1); continue; }
      }
      for (const mk of marks) {
        const k = 1 - clamp((mk.age - 7) / 3, 0, 1);
        const c = Math.cos(mk.yaw), s2 = Math.sin(mk.yaw);
        const hw = 0.2 * k, hl = 0.45 * k;
        const o = n++ * 12;
        // corners (-w,-l) (w,-l) (w,l) (-w,l); local x -> (c, -s), local z -> (s, c)
        markPos[o] = mk.x - hw * c - hl * s2; markPos[o + 1] = 0.18; markPos[o + 2] = mk.z + hw * s2 - hl * c;
        markPos[o + 3] = mk.x + hw * c - hl * s2; markPos[o + 4] = 0.18; markPos[o + 5] = mk.z - hw * s2 - hl * c;
        markPos[o + 6] = mk.x + hw * c + hl * s2; markPos[o + 7] = 0.18; markPos[o + 8] = mk.z - hw * s2 + hl * c;
        markPos[o + 9] = mk.x - hw * c + hl * s2; markPos[o + 10] = 0.18; markPos[o + 11] = mk.z + hw * s2 + hl * c;
      }
      renderer.updateQuadMesh(marksMesh, markPos, n);
      if (n) renderer.draw(marksMesh, idM, markM);
    }

    // 2) soft shadows (snapped to the shadow-map texel grid so they don't shimmer)
    if (renderer.shadowOk) {
      renderer.beginShadow();
      for (const g of groups) if (g.shadowVis) for (const m of g.meshes) renderer.shadowMesh(m, idM);
      for (const p of car) if (p.sh !== false) renderer.shadowMesh(p.mesh, carM);
      WHEELS.forEach((w, i) => {
        wheelMatrix(w, i, false);
        renderer.shadowMesh(tireMesh, wheelM);
      });
      for (const t of toys) {
        if (!t.shadowVis) continue;
        toyMatrix(t);
        renderer.shadowMesh(t.mesh, tmpM);
        if (t.extra) for (const q of t.extra) if (q.cast) renderer.shadowMesh(q.mesh, tmpM);
      }
      drawBreakables(true);
      if (wmHub) {
        renderer.shadowMesh(sailBars, sailM);
        renderer.shadowMesh(sailPanels, sailM);
      }
      robotMatrix();
      rig.castShadow(renderer, robotM);
      if (useReal) renderer.endShadow(0.58, 0.34, [0.03, 0.045, 0.08]);
      else renderer.endShadow(0.42, 0.3, theme.shadow);
    }
    // the meadow: thousands of blades swaying in the breeze (they also take the soft shadow of the buggy and the props)
    if (nature) nature.drawGrass();

    // 3) props
    for (const g of groups) if (g.layer === 1 && g.vis) for (const m of g.meshes) renderer.draw(m, idM, g.mat);

    if (wmHub) {
      renderer.draw(sailBars, sailM, sailBarM);
      renderer.draw(sailPanels, sailM, sailPanM);
    }
    // 4) toys (only the ones in view)
    for (const t of toys) {
      if (!t.vis) continue;
      toyMatrix(t);
      renderer.draw(t.mesh, tmpM, t.mat);
      if (t.extra) for (const q of t.extra) renderer.draw(q.mesh, tmpM, q.mat);
    }
    drawBreakables(false);
    drawBirds();
    drawFrogs();
    drawBoards();
    // gems
    zones.forEach((q, i) => {
      const bob = Math.sin(time * 2 + i) * 0.25;
      rotEuler(gemRot, time * 0.7 + i, time * 1.1 + i, 0.6);
      fromTRS(gemM, [q.pos[0], 8.2 + bob, q.pos[1] - 3.7], gemRot, [1, 1, 1]);
      renderer.draw(gemMesh, gemM, visited[i] ? gemDone : gemMats[i]);
    });
    drawShowcase(dt);

    // 5) the buggy + driver
    for (const p of car) renderer.draw(p.mesh, carM, p.mat);
    WHEELS.forEach((w, i) => {
      wheelMatrix(w, i, true);
      if (wheelParts.length) for (const q of wheelParts) renderer.draw(q.mesh, wheelM, q.mat);
      else {
        renderer.draw(tireMesh, wheelM, M.tire);
        renderer.draw(hubMesh, wheelM, M.hub);
      }
    });
    robotMatrix();
    rig.drawBody(renderer, robotM, theme, 0.6 + 0.4 * Math.sin(time * 2.4), ROBOT_SCALE);

    // ponds and the sea (blended over everything solid, before the glow sprites)
    if (nature) nature.drawWater();

    glowN = 0;
    flameN = 0;
    pushScorches();
    // brake lights
    if (state.brake) {
      const fx = Math.sin(state.h), fz = Math.cos(state.h);
      for (const side of [-1, 1]) {
        pushGlow(state.x - fx * 2.2 + -fz * 0.82 * side, state.y + state.heave + 1.12, state.z - fz * 2.2 + fx * 0.82 * side, RED, 1.3, 0.9);
      }
    }

    drawNightGlows();

    // petals drifting on the breeze
    for (const pt of petals) {
      // carried along by the same breeze that bends the trees and the grass
      const wx = nature ? nature.wind[0] : 0.8, wz = nature ? nature.wind[1] : 0.4;
      pt.x += (0.5 + wx * 1.7 + Math.sin(time * 0.4 + pt.ph) * 0.5) * dt;
      pt.z += (wz * 1.7 + Math.sin(time * 0.6 + pt.ph * 2) * 0.5) * dt;
      pt.y -= (0.35 + 0.15 * Math.sin(time + pt.ph)) * dt;
      if (pt.y < 0.4) pt.y = 8 + Math.random() * 2;
      if (pt.x > camX + 46) pt.x -= 92;
      else if (pt.x < camX - 46) pt.x += 92;
      if (pt.z > camZ + 36) pt.z -= 72;
      else if (pt.z < camZ - 36) pt.z += 72;
      pushGlow(pt.x, pt.y, pt.z, pt.c, 0.32, 0.62);
    }
    for (const fl of flies) {
      fl.x += (Math.sin(time * 0.7 + fl.ph) * 1.8 + 0.5) * dt;
      fl.z += Math.cos(time * 0.5 + fl.ph * 1.3) * 1.6 * dt;
      if (fl.x > camX + 34) fl.x -= 68; else if (fl.x < camX - 34) fl.x += 68;
      if (fl.z > camZ + 26) fl.z -= 52; else if (fl.z < camZ - 26) fl.z += 52;
      const fy = 0.9 + Math.sin(time * 1.6 + fl.ph) * 0.35;
      const flap = Math.abs(Math.sin(time * 15 + fl.ph));
      pushGlow(fl.x - 0.09, fy, fl.z, fl.c, 0.1 + 0.16 * flap, 0.9);
      pushGlow(fl.x + 0.09, fy, fl.z, fl.c, 0.26 - 0.16 * flap, 0.9);
    }
    // campfires: a flickering glow and rising embers
    for (const f of fires) {
      if (Math.abs(f[0] - camX) > 40 || Math.abs(f[2] - camZ) > 32) continue;
      const fk = 0.78 + 0.22 * Math.sin(time * 13 + f[0]) * Math.sin(time * 7.3 + f[2]);
      if (Math.random() < dt * 5) audio.crackle(0.9 / (1 + Math.hypot(f[0] - camX, f[2] - camZ) / 10), Math.max(-1, Math.min(1, (f[0] - camX) / 24)));
      pushGlow(f[0], f[1] + 0.2, f[2], [1, 0.5, 0.18], 2.2 * fk, 0.8);
      pushGlow(f[0], f[1] + 0.7, f[2], [1, 0.78, 0.3], 1.0 * fk, 0.9);
      // the fire itself: a ring of tongues round a tall central one
      {
        const nEm = dt * (lite ? 22 : 44) * fk;
        let em = Math.floor(nEm) + (Math.random() < nEm % 1 ? 1 : 0);
        while (em-- > 0) {
          const a = Math.random() * 6.28, r = Math.random() * 0.34;
          const tall = Math.random() < 0.25;
          emitFlame(f[0] + Math.cos(a) * r, f[1] + 0.1, f[2] + Math.sin(a) * r, -Math.cos(a) * 0.25, (tall ? 1.7 : 1.0) + Math.random() * 0.8, -Math.sin(a) * 0.25, ((tall ? 0.55 : 0.5) + Math.random() * 0.25) * 1.05, (tall ? 0.8 : 0.5) + Math.random() * 0.35);
        }
      }
      if (!calm && Math.random() < dt * 9) emitSpark(f[0] + (Math.random() - 0.5) * 0.4, f[1] + 0.8, f[2] + (Math.random() - 0.5) * 0.4, (Math.random() - 0.5) * 0.8 + (nature ? nature.wind[0] : 0) * 0.8, 1.6 + Math.random(), (Math.random() - 0.5) * 0.8, 0.14, [1, 0.6, 0.2], 1.1, -0.5);
    }
    stepFlames(dt);
    stepLightning(dt);
    // sparks: confetti, boost flames, impact stars, horn notes
    for (let i = sparks.length - 1; i >= 0; i--) {
      const sp = sparks[i];
      sp.life += dt;
      if (sp.life > sp.max) { sparks.splice(i, 1); continue; }
      sp.vy -= sp.g * dt;
      sp.x += sp.vx * dt; sp.y += sp.vy * dt; sp.z += sp.vz * dt;
      if (sp.y < 0.1) { sp.y = 0.1; sp.vy *= -0.3; sp.vx *= 0.7; sp.vz *= 0.7; }
    }
    // drawn in layers so a blast reads like a real one: smoke at the back, the fireball over it, sparks and debris in front
    const drawSparks = (smoke: boolean) => {
      for (const sp of sparks) {
        if (!!sp.grow !== smoke) continue;
        const t = sp.life / sp.max;
        pushGlow(sp.x, sp.y, sp.z, sp.c, sp.size * (sp.grow ? 1 + t * sp.grow : 1 - t * 0.5), (sp.al ?? (sp.grow ? 0.5 : 0.95)) * (1 - t * t));
      }
    };
    drawSparks(true);
    pushBlastGlows();
    drawSparks(false);

    // foam on the water, drifting a little and fading
    for (let i = foam.length - 1; i >= 0; i--) {
      const f = foam[i];
      f.life += dt;
      if (f.life > f.max) { foam.splice(i, 1); continue; }
      const t = f.life / f.max;
      const lit = 0.28 + 0.72 * (1 - nightK * 0.8);
      pushGlow(f.x, POND_Y + 0.03, f.z, [0.95 * lit, 0.98 * lit, lit], f.size * (0.8 + 0.7 * t), 0.5 * (1 - t) * Math.min(1, f.life * 6));
    }

    // 6) dust
    for (let i = dust.length - 1; i >= 0; i--) {
      const d = dust[i];
      d.life += dt;
      if (d.life > d.max) { dust.splice(i, 1); continue; }
      d.x += d.vx * dt; d.z += d.vz * dt; d.y += dt * 0.8;
      const t = d.life / d.max;
      pushGlow(d.x, d.y, d.z, DUST_C, d.size * (0.6 + t * 1.4), 0.5 * (1 - t));
    }
    // every glow sprite of the frame in one draw call
    drawBlastSprites();
    drawBoltSprite();
    renderer.drawGlows(glowData, glowN);
    drawRain();
    renderer.drawFlames(flameData, flameN, time);

    // 7) labels
    const place3 = (el: HTMLElement, x: number, y: number, z: number, hideFar: number) => {
      const dx0 = x - state.x, dz0 = z - state.z;
      if (Math.hypot(dx0, dz0) > hideFar + 20) {
        // far away: no need to project at all
        if (el.style.visibility !== "hidden") el.style.visibility = "hidden";
        return;
      }
      const p = renderer.project([x, y, z]);
      const dx = x - state.x, dz = z - state.z;
      const far = Math.hypot(dx, dz) > hideFar;
      const off = p[0] < -80 || p[0] > lastW + 80 || p[1] < -40 || p[1] > lastH + 40;
      if (far || off) { if (el.style.visibility !== "hidden") el.style.visibility = "hidden"; return; }
      if (el.style.visibility !== "visible") el.style.visibility = "visible";
      const lp = lastLabel.get(el);
      if (lp && Math.abs(lp[0] - p[0]) < 0.25 && Math.abs(lp[1] - p[1]) < 0.25) return;
      lastLabel.set(el, [p[0], p[1]]);
      el.style.transform = `translate(${p[0].toFixed(1)}px, ${p[1].toFixed(1)}px) translate(-50%, -100%)`;
    };
    zones.forEach((q, i) => place3(zoneLabels[i], q.pos[0], 5.9, q.pos[1] - 3.7, 46));
    place3(startLabel, 0, 0.3, 0, 40);
    for (const t of plazaTags) place3(t.el, t.x, t.y, t.z, 30);
  };

  const lastLabel = new Map<HTMLElement, [number, number]>();
  const wheelMatrix = (w: [number, number, number], i: number, withSteer: boolean) => {
    const front = w[2] > 0;
    const r = rot;
    rotEuler(r, front ? state.wheelF : state.wheelR, front && withSteer ? state.steer : 0, wheelRoll);
    fromTRS(tmpM, [w[0], w[1] + state.wheelY[i], w[2]], r, [1, 1, 1]);
    multiply(wheelM, carM, tmpM);
  };

  /** model matrix of a prop: orientation from its rigid-body state, mesh pivot moved to the prop's centre */
  const toyMatrix = (t: Toy) => {
    const p = t.p, R = p.R, k = t.scale, py = t.pivotY * k;
    tmpM[0] = R[0] * k; tmpM[1] = R[3] * k; tmpM[2] = R[6] * k; tmpM[3] = 0;
    tmpM[4] = R[1] * k; tmpM[5] = R[4] * k; tmpM[6] = R[7] * k; tmpM[7] = 0;
    tmpM[8] = R[2] * k; tmpM[9] = R[5] * k; tmpM[10] = R[8] * k; tmpM[11] = 0;
    tmpM[12] = p.x - R[1] * py; tmpM[13] = p.y - R[4] * py; tmpM[14] = p.z - R[7] * py; tmpM[15] = 1;
  };

  const robotMatrix = () => {
    rotEuler(rot, pose[C.rootPitch], pose[C.rootYaw], pose[C.rootRoll]);
    fromTRS(Gm, [0, pose[C.rootY], 0], rot, [
      Math.max(0.2, 1 + pose[C.rootScale]), Math.max(0.2, 1 + pose[C.rootScale + 1]), Math.max(0.2, 1 + pose[C.rootScale + 2]),
    ]);
    place(seatM, seat[0], seat[1], seat[2], 0, ROBOT_SCALE);
    multiply(tmpM, seatM, Gm);
    multiply(robotM, carM, tmpM);
  };

  // ------------------------------------------------------------------------------------------------ loop
  const resize = () => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    if (w === lastW && h === lastH) return;
    lastW = w; lastH = h;
    renderer.setSize(w, h, effDpr());
  };
  resize();
  window.addEventListener("resize", resize);

  const poseOut: WorldPose = { x: 0, z: 0, h: 0, speed: 0 };
  // ------------------------------------------------------------------------------------------------ day / night
  // Day keeps the look it has always had; night swaps the whole light rig: a thin cold moon, a near-black sky with stars,
  // dense dark haze, lit lamps and windows, and two real headlamps that light the road and the grass in front of the car.
  const nightOk = useReal;
  // the moon is a full moon, high and bright, and drifts across the sky during the night
  const MOON: Vec3 = [-0.45, 0.8, -0.4];
  // ---- the day: one cycle is 8 minutes, and it passes through four clearly different looks.
  // u runs 0..1 (0 = midnight, 0.25 = sunrise, 0.5 = noon, 0.75 = sunset). Colours are linear light.
  //   MORNING   (about 05:30 to 12:00)  low cool-gold sun from the east, pale mist over the grass, fresh blue sky
  //   AFTERNOON (about 12:00 to 16:30)  high white sun, deep blue sky, crisp air, short shadows, then warming
  //   EVENING   (about 16:00 to 19:30)  long golden light, then a red-orange sunset and a violet dusk
  //   NIGHT     (about 19:30 to 05:00)  full moon, stars, lamps, fireflies, headlamps
  interface Key { t: number; sunCol: Vec3; skyUp: Vec3; skyHor: Vec3; gb: Vec3; fogCol: Vec3; fog: number; exp: number; night: number }
  const KEYS: Key[] = [
    { t: 0.0,  sunCol: [0.15, 0.2, 0.38],  skyUp: [0.006, 0.013, 0.045], skyHor: [0.022, 0.04, 0.095],  gb: [0.012, 0.018, 0.036], fogCol: [0.01, 0.019, 0.045], fog: 0.0036, exp: 1.0,  night: 1 },
    { t: 0.19, sunCol: [0.17, 0.22, 0.42], skyUp: [0.01, 0.022, 0.07],   skyHor: [0.045, 0.065, 0.15],  gb: [0.014, 0.02, 0.04],   fogCol: [0.02, 0.03, 0.07],   fog: 0.0036, exp: 1.0,  night: 1 },
    { t: 0.235,sunCol: [0.9, 0.55, 0.55],  skyUp: [0.05, 0.09, 0.28],   skyHor: [0.55, 0.3, 0.32],    gb: [0.07, 0.05, 0.06],   fogCol: [0.42, 0.28, 0.32],  fog: 0.0032, exp: 0.9,  night: 0.45 },
    { t: 0.27, sunCol: [2.6, 1.1, 0.5],    skyUp: [0.1, 0.19, 0.52],    skyHor: [1.1, 0.55, 0.32],   gb: [0.16, 0.1, 0.07],    fogCol: [0.92, 0.56, 0.4],    fog: 0.0034, exp: 0.78, night: 0.05 },
    { t: 0.36, sunCol: [2.1, 1.85, 1.55],  skyUp: [0.2, 0.44, 0.95],    skyHor: [0.8, 0.88, 1.0],   gb: [0.14, 0.18, 0.2],    fogCol: [0.78, 0.85, 0.95],   fog: 0.0042, exp: 0.74, night: 0 },
    { t: 0.5,  sunCol: [2.9, 2.7, 2.35],   skyUp: [0.1, 0.33, 1.0],     skyHor: [0.55, 0.74, 0.98],  gb: [0.2, 0.2, 0.12],     fogCol: [0.55, 0.72, 0.9],    fog: 0.0016, exp: 0.68, night: 0 },
    { t: 0.63, sunCol: [3.1, 2.2, 1.1],    skyUp: [0.17, 0.34, 0.8],    skyHor: [0.95, 0.8, 0.62],  gb: [0.24, 0.18, 0.08],  fogCol: [0.9, 0.78, 0.62],    fog: 0.0026, exp: 0.72, night: 0 },
    { t: 0.72, sunCol: [3.5, 1.4, 0.5],    skyUp: [0.14, 0.24, 0.6],    skyHor: [1.1, 0.55, 0.28],  gb: [0.22, 0.12, 0.06],  fogCol: [1.0, 0.56, 0.34],    fog: 0.0032, exp: 0.76, night: 0 },
    { t: 0.78, sunCol: [2.5, 0.85, 0.32],  skyUp: [0.12, 0.15, 0.44],   skyHor: [1.08, 0.4, 0.22],   gb: [0.15, 0.08, 0.05],   fogCol: [0.82, 0.38, 0.28],  fog: 0.0031, exp: 0.78, night: 0.12 },
    { t: 0.84, sunCol: [0.7, 0.38, 0.55],  skyUp: [0.04, 0.06, 0.2],    skyHor: [0.34, 0.17, 0.3],   gb: [0.05, 0.04, 0.07],   fogCol: [0.22, 0.13, 0.22],   fog: 0.0033, exp: 0.9,  night: 0.7 },
    { t: 0.9,  sunCol: [0.17, 0.22, 0.42], skyUp: [0.01, 0.022, 0.07],   skyHor: [0.045, 0.065, 0.15], gb: [0.014, 0.02, 0.04],   fogCol: [0.02, 0.03, 0.07],   fog: 0.0036, exp: 1.0,  night: 1 },
    { t: 1.0,  sunCol: [0.15, 0.2, 0.38],  skyUp: [0.006, 0.013, 0.045], skyHor: [0.022, 0.04, 0.095], gb: [0.012, 0.018, 0.036], fogCol: [0.01, 0.019, 0.045], fog: 0.0036, exp: 1.0,  night: 1 },
  ];
  const T_CYCLE = 480;
  const U_RISE = 0.22, U_SET = 0.78;
  /** the four named parts of the day, for the HUD */
  const phaseAt = (u: number): "morning" | "afternoon" | "evening" | "night" =>
    u >= 0.225 && u < 0.5 ? "morning" : u >= 0.5 && u < 0.68 ? "afternoon" : u >= 0.68 && u < 0.82 ? "evening" : "night";
  let clock = 0.33 * T_CYCLE; // the game starts on a fresh morning
  const keyAt = (u: number, out: Key) => {
    let i = 1;
    while (i < KEYS.length - 1 && u > KEYS[i].t) i++;
    const a = KEYS[i - 1], b = KEYS[i];
    let k = (u - a.t) / (b.t - a.t);
    k = k * k * (3 - 2 * k);
    lerp3(out.sunCol, a.sunCol, b.sunCol, k);
    lerp3(out.skyUp, a.skyUp, b.skyUp, k);
    lerp3(out.skyHor, a.skyHor, b.skyHor, k);
    lerp3(out.gb, a.gb, b.gb, k);
    lerp3(out.fogCol, a.fogCol, b.fogCol, k);
    out.fog = a.fog + (b.fog - a.fog) * k;
    out.exp = a.exp + (b.exp - a.exp) * k;
    out.night = a.night + (b.night - a.night) * k;
  };
  const KNOW: Key = { t: 0, sunCol: [0, 0, 0], skyUp: [0, 0, 0], skyHor: [0, 0, 0], gb: [0, 0, 0], fogCol: [0, 0, 0], fog: 0, exp: 1, night: 0 };
  let nightK = 0;
  let nightApplied = -1;
  let lastClockApplied = -1;
  let lastGlowE = -1;
  let glowDone = false;
  function lerp3(out: Vec3, a: Vec3, b: Vec3, t: number) {
    out[0] = a[0] + (b[0] - a[0]) * t; out[1] = a[1] + (b[1] - a[1]) * t; out[2] = a[2] + (b[2] - a[2]) * t;
  }
  const FF_R = 34;
  const fireflies = Array.from({ length: 150 }, (_, i) => ({
    x: 0, y: 0.5 + (i % 7) * 0.22, z: 0, vx: 0, vz: 0, ph: i * 1.7, hd: i * 2.399,
    per: 1.6 + (i % 9) * 0.32, hue: (i * 0.618) % 1, init: false,
  }));
  const stepFireflies = (dt: number) => {
    if (nightApplied < 0.05 || calm) return;
    for (const f of fireflies) {
      if (!f.init || Math.hypot(f.x - state.x, f.z - state.z) > FF_R) {
        // (re)seed on a ring around the car, mostly out of sight of the camera's centre
        const a = Math.random() * Math.PI * 2, r = 5 + Math.random() * (FF_R - 6);
        f.x = state.x + Math.cos(a) * r; f.z = state.z + Math.sin(a) * r;
        f.hd = Math.random() * 6.28; f.init = true;
      }
      // lazy wandering flight
      f.hd += (Math.sin(time * 0.7 + f.ph) * 1.6 + Math.sin(time * 1.9 + f.ph * 3) * 0.8) * dt;
      const sp = 0.55 + 0.35 * Math.sin(time * 0.4 + f.ph * 2);
      f.vx += (Math.sin(f.hd) * sp - f.vx) * Math.min(1, dt * 2.5);
      f.vz += (Math.cos(f.hd) * sp - f.vz) * Math.min(1, dt * 2.5);
      // the car startles them
      const dx = f.x - state.x, dz = f.z - state.z, dd = Math.hypot(dx, dz);
      if (dd < 4.5) { const k = (4.5 - dd) * 5 * dt / Math.max(dd, 0.3); f.vx += dx * k; f.vz += dz * k; }
      f.x += f.vx * dt; f.z += f.vz * dt;
    }
  };
  const dayNight = (dt: number) => {
    if (!nightOk) return;
    clock = (clock + dt) % T_CYCLE;
    const u = clock / T_CYCLE;
    keyAt(u, KNOW);
    nightK = KNOW.night;
    const e = nightK;
    // sun path: rises in the east, climbs high at noon, sets in the west; the shadows stretch long at both ends
    const pd = clamp((u - U_RISE) / (U_SET - U_RISE), 0, 1);
    const saz = (pd - 0.5) * 2.5, sel = 0.15 + 0.85 * Math.sin(Math.PI * pd);
    let sx = Math.sin(saz) * 0.95, sy = sel, sz = 0.32;
    const sl = Math.hypot(sx, sy, sz);
    sx /= sl; sy /= sl; sz /= sl;
    // moon path
    const mp = ((u - 0.78 + 1) % 1) / 0.44; // 0 at moonrise (sunset), 1 at moonset (just after sunrise)
    const mpc = clamp(mp, 0, 1);
    const maz = (mpc - 0.5) * 2.4, mel = 0.42 + 0.5 * Math.sin(Math.PI * mpc);
    const mx = Math.sin(maz) * 0.85, mz = -Math.cos(maz) * 0.85, ml = Math.hypot(mx, mel, mz);
    MOON[0] = mx / ml; MOON[1] = mel / ml; MOON[2] = mz / ml;
    const A = renderer.atmo;
    if (e !== nightApplied || e > 0 || clock !== lastClockApplied) {
      lastClockApplied = clock;
      glowDone = false;
      nightApplied = e;
      A.night = e;
      for (let i = 0; i < 3; i++) {
        A.sunCol[i] = KNOW.sunCol[i]; A.skyUp[i] = KNOW.skyUp[i]; A.skyHor[i] = KNOW.skyHor[i];
        A.groundBounce[i] = KNOW.gb[i]; A.fogCol[i] = KNOW.fogCol[i];
      }
      A.fog = KNOW.fog * (1 + 1.6 * rainK); // rain thickens the air
      A.exposure = KNOW.exp * (1 + 0.9 * boltFlash) * (1 - 0.1 * rainK);
      if (boltFlash > 0.02) for (let i = 0; i < 3; i++) { A.skyUp[i] += boltFlash * [0.1, 0.15, 0.36][i]; A.skyHor[i] += boltFlash * [0.1, 0.14, 0.32][i]; }
      A.moon = MOON;
      // the light comes from the sun until the sky is dark, then from the moon
      const mk = clamp((e - 0.3) / 0.6, 0, 1), el = mk * mk * (3 - 2 * mk);
      const dx = sx + (MOON[0] - sx) * el, dy = sy + (MOON[1] - sy) * el, dz = sz + (MOON[2] - sz) * el;
      const dl = Math.hypot(dx, dy, dz);
      A.sun = [dx / dl, dy / dl, dz / dl];
      renderer.lightDir = [A.sun[0], A.sun[1], A.sun[2]];
      // projected shadows point away from the light: long when the light is low (capped, the shadow map is finite)
      const ly = Math.max(A.sun[1], 0.3);
      renderer.shadowDir = [clamp(-A.sun[0] / ly, -1.9, 1.9), clamp(-A.sun[2] / ly, -1.9, 1.9)];
      if (Math.abs(e - lastGlowE) > 0.004) lastGlowE = e;
      else glowDone = true;
      for (const g of glowDone ? [] : GLOW_REG) {
        const boost = 1 + (Math.max(g.day[0], g.day[1], g.day[2]) > 0.3 ? 2.6 : 0.7) * e;
        g.m.emissive[0] = g.day[0] * boost;
        g.m.emissive[1] = g.day[1] * boost;
        g.m.emissive[2] = g.day[2] * boost;
      }
    }
    // headlamps ride on the (interpolated) car
    const k = e < 0.12 ? 0 : Math.min(1, (e - 0.12) / 0.5);
    A.hlK = k;
    if (k > 0) {
      const fx = Math.sin(state.h), fz = Math.cos(state.h), lx = Math.cos(state.h), lz = -Math.sin(state.h);
      const hy = state.y + state.heave + 0.78;
      A.hlP0 = [state.x + fx * 1.95 + lx * 0.72, hy, state.z + fz * 1.95 + lz * 0.72];
      A.hlP1 = [state.x + fx * 1.95 - lx * 0.72, hy, state.z + fz * 1.95 - lz * 0.72];
      const tilt = 0.1 - state.pitch * 0.6;
      const ct = Math.cos(tilt);
      A.hlDir = [fx * ct, -Math.sin(tilt), fz * ct];
    }
  };
  const drawNightGlows = () => {
    const e = nightApplied < 0 ? 0 : nightApplied;
    if (e < 0.02) return;
    const A = renderer.atmo;
    // lamp-posts and lanterns are props: the glow rides on the lantern, wherever it has been knocked to
    for (const t of toys) {
      if (t.glowY === undefined) continue;
      const p = t.p;
      const dx = p.x - camX, dz = p.z - camZ;
      if (dx * dx + dz * dz > 6400) continue;
      const d = t.glowY - t.pivotY;
      const gx = p.x + p.R[1] * d, gy = p.y + p.R[4] * d, gz = p.z + p.R[7] * d;
      const small = p.kind === "lantern";
      pushGlow(gx, gy, gz, [1, 0.8, 0.42], small ? 1.3 : 2.4, 0.95 * e);
      pushGlow(gx, gy, gz, [1, 0.7, 0.3], small ? 4.2 : 8, (small ? 0.16 : 0.22) * e);
    }
    for (const [lx, lz] of lampSpots) {
      const dx = lx - camX, dz = lz - camZ;
      if (dx * dx + dz * dz > 6400) continue;
      pushGlow(lx, 3.35, lz, [1, 0.84, 0.5], 2.6, 0.95 * e);
      pushGlow(lx, 3.35, lz, [1, 0.78, 0.38], 8, 0.2 * e);
    }
    // the car's headlamps
    if (A.hlK > 0.02) {
      pushGlow(A.hlP0[0], A.hlP0[1], A.hlP0[2], [1, 0.95, 0.78], 1.5, 0.95 * A.hlK);
      pushGlow(A.hlP1[0], A.hlP1[1], A.hlP1[2], [1, 0.95, 0.78], 1.5, 0.95 * A.hlK);
      const fx = Math.sin(state.h), fz = Math.cos(state.h), lx = Math.cos(state.h), lz = -Math.sin(state.h);
      for (const side of [-1, 1]) {
        pushGlow(state.x - fx * 2.2 + lx * 0.82 * side, state.y + state.heave + 1.12, state.z - fz * 2.2 + lz * 0.82 * side, [1, 0.2, 0.2], 0.9, 0.7 * A.hlK);
      }
    }
    // fireflies: each blinks on its own slow rhythm, with a bright core, a soft halo and a faint green wash on the grass
    if (!calm && rainK < 0.35) { // the fireflies shelter from the rain
      for (const f of fireflies) {
        if (!f.init || Math.hypot(f.x, f.z) > PLAY_R) continue;
        const ph = (time / f.per + f.ph) % 1;
        const on = ph < 0.55 ? Math.sin((ph / 0.55) * Math.PI) : 0;
        if (on < 0.03) continue;
        const py = f.y + 0.25 * Math.sin(time * 1.3 + f.ph);
        const col: Vec3 = [0.7 + 0.25 * f.hue, 1, 0.3 + 0.25 * f.hue];
        pushGlow(f.x, py, f.z, col, 0.3 + 0.1 * on, on * on * e);
        pushGlow(f.x, py, f.z, col, 1.5, 0.22 * on * e);
        if (!lite) pushGlow(f.x, 0.08, f.z, [0.3, 0.9, 0.3], 2.4, 0.1 * on * e);
      }
    }
  };

  const PSTEP = 1 / 120;
  // never spend more than this many physics steps on one frame: a slow phone then plays in slight slow motion instead of spiralling down
  const MAX_STEPS = lite ? 5 : 14;
  let acc = 0;
  const IFIELDS = ["x", "y", "z", "h", "pitch", "roll", "heave", "steer", "wheelF", "wheelR"] as const;
  const prevS: number[] = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  const curS: number[] = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  const prevWY = [0, 0, 0, 0], curWY = [0, 0, 0, 0];
  for (let k = 0; k < IFIELDS.length; k++) prevS[k] = state[IFIELDS[k]];
  let idle = false;
  let raf = 0;
  let last = performance.now();
  let lastRender = 0;
  let first = true;
  const frame = (now: number) => {
    if (disposed) return;
    raf = requestAnimationFrame(frame);
    if (renderer.lost) {
      disposed = true;
      cancelAnimationFrame(raf);
      opts.onFail?.();
      return;
    }
    // never render faster than 60 fps (120/144 Hz screens would do twice the work for nothing)
    if (now - lastRender < 15.2) return;
    lastRender = now - ((now - lastRender) % 16.667);
    if (lastRender > now) lastRender = now;
    // parked with nothing moving: 30 fps is plenty, and halves the work (battery, fans)
    if (idle && now - last < 30) return;
    let dt = (now - last) / 1000;
    last = now;
    dt = dt > 0.5 ? 0.016 : Math.max(0, Math.min(dt, 0.05));
    // frame-time controller: if the smoothed frame time stays above ~46 fps, shave the render scale (and every other time the meadow)
    // until it holds. Parked frames (30 fps by design) and hiccups (tab switches, shader compiles) do not count.
    if (!idle && dt < 0.2) {
      warm++;
      ema = ema ? ema + (dt - ema) * 0.08 : dt;
    }
    cool -= dt;
    if (warm > 45 && cool <= 0 && ema > 0.0215) {
      const f = Math.max(0.75, Math.min(0.93, 0.0175 / ema));
      downs++;
      if (resScale > MIN_SCALE) {
        resScale = Math.max(MIN_SCALE, resScale * f);
        renderer.setSize(lastW, lastH, effDpr());
        if (nature && downs % 3 === 0 && nature.grassDraw > grassFloor) nature.grassDraw--;
      } else if (nature && nature.grassDraw > grassFloor) nature.grassDraw--;
      cool = 1.2;
      ema = 0;
      warm = 30;
    }
    time += dt;
    // fixed 120 Hz physics: the result never depends on the frame rate (same grip, same jumps, no tunnelling)
    acc += dt;
    let nSteps = 0;
    while (acc >= PSTEP && nSteps < MAX_STEPS) {
      for (let k = 0; k < IFIELDS.length; k++) prevS[k] = state[IFIELDS[k]];
      for (let k = 0; k < 4; k++) prevWY[k] = state.wheelY[k];
      stepCarWorld(PSTEP);
      stepToys(PSTEP);
      acc -= PSTEP;
      nSteps++;
    }
    if (nSteps >= MAX_STEPS) acc = 0;
    updateZones(dt);
    stepBirds(calm || nightK > 0.6 ? 0 : dt);
    // chimney smoke: slow grey puffs that rise and drift on the wind (only for chimneys near the buggy)
    smokeT -= dt;
    if (smokeT <= 0 && !calm) {
      smokeT = 0.45;
      for (const c of chimneys) {
        if (Math.abs(c[0] - state.x) > 70 || Math.abs(c[2] - state.z) > 70) continue;
        emitSpark(c[0] + (Math.random() - 0.5) * 0.2, c[1] + 0.2, c[2] + (Math.random() - 0.5) * 0.2, (nature?.wind[0] ?? 0) * 0.5 + 0.15, 0.9 + Math.random() * 0.4, (nature?.wind[1] ?? 0) * 0.5, 0.7, [0.42, 0.42, 0.45], 3.4, -0.15, 2.2);
      }
    }
    if (hornHeld) {
      hornT -= dt;
      if (hornT < 0) {
        hornT = 0.12;
        const fx = Math.sin(state.h), fz = Math.cos(state.h);
        for (let i = 0; i < 3; i++) {
          emitSpark(state.x + fx * 2.4, 1.5, state.z + fz * 2.4, fx * 6 + (Math.random() - 0.5) * 4, 1 + Math.random() * 2, fz * 6 + (Math.random() - 0.5) * 4, 0.45, i % 2 ? [1, 0.88, 0.4] : [1, 0.6, 0.75], 0.55, 3);
        }
      }
    }
    audio.update(dt, {
      speed: state.speed, throttle: state.thr, boosting: state.boosting, airborne: !state.grounded, skid: state.skid,
      rpm: state.rpm, gear: state.gear, shifting: state.shiftT > 0, spin: state.spinSlip, lock: state.lockSlip,
      slipF: state.slipF, slipR: state.slipR, grass, handbrake: state.handbrake, reversing: state.reversing,
      heaveV: state.heaveV, steer: state.steer,
      night: nightApplied < 0 ? 0 : nightApplied,
      hour: (clock / T_CYCLE) * 24,
      wind: (nature ? Math.hypot(nature.wind[0], nature.wind[1]) : 0.7) * (1 + 0.5 * rainK),
      rain: rainK,
      water: wet, shore: clamp((Math.hypot(state.x, state.z) - 38) / 16, 0, 1),
    });
    // render between the last two physics states so motion is smooth at any refresh rate
    const alpha = acc / PSTEP;
    const lerpOk = Math.hypot(state.x - prevS[0], state.z - prevS[2]) < 3;
    if (lerpOk) {
      for (let k = 0; k < IFIELDS.length; k++) {
        curS[k] = state[IFIELDS[k]];
        if (Math.abs(curS[k] - prevS[k]) < 20) state[IFIELDS[k]] = prevS[k] + (curS[k] - prevS[k]) * alpha;
      }
      for (let k = 0; k < 4; k++) { curWY[k] = state.wheelY[k]; state.wheelY[k] = prevWY[k] + (curWY[k] - prevWY[k]) * alpha; }
    }
    stepFrogs(dt);
    stepStars(dt);
    dayNight(dt);
    stepRain(dt);
    if (renderer.trail) { renderer.trail.follow(state.x, state.z); renderer.trail.update(dt); }
    stepFireflies(dt);
    poseRobot(dt);
    draw(dt);
    if (lerpOk) {
      for (let k = 0; k < IFIELDS.length; k++) state[IFIELDS[k]] = curS[k];
      for (let k = 0; k < 4; k++) state.wheelY[k] = curWY[k];
    }
    idle =
      state.speed < 0.15 && Math.abs(axisT) < 0.01 && state.grounded && Math.abs(state.w) < 0.05 && Math.abs(state.heaveV) + Math.abs(state.pitchV) + Math.abs(state.rollV) < 0.05 &&
      !hornHeld && !hbKey && !hbTouch && !sparks.length && !dust.length && !marks.length && propList.every((p) => p.asleep);
    infoClock += dt;
    if (opts.onFrame && infoClock > 0.1) {
      infoClock = 0;
      let best = -1, bd = 1e9;
      zones.forEach((q, i) => {
        if (visited[i]) return;
        const d = Math.hypot(q.pos[0] - state.x, q.pos[1] - state.z);
        if (d < bd) { bd = d; best = i; }
      });
      opts.onFrame({
        speed: state.speed,
        arrow: best < 0 || bd < ZONE_R + 4 ? null : Math.atan2(zones[best].pos[0] - state.x, -(zones[best].pos[1] - state.z)),
        distance: best < 0 ? 0 : bd,
        night: nightApplied < 0 ? 0 : nightApplied,
        phase: phaseAt(clock / T_CYCLE),
        hour: (clock / T_CYCLE) * 24,
        stars: 0,
        starsTotal: 0,
        toast: toastText,
        toastSeq,
      });
    }
    if (first) {
      first = false;
      opts.onReady?.();
    }
  };
  raf = requestAnimationFrame(frame);

  return {
    setAxis(t, s) { axisT = clamp(t, -1, 1); axisS = clamp(s, -1, 1); },
    setBoost(on) { boost = on; },
    setHandbrake(on) { hbTouch = on; },
    jump: doJump,
    setClock: (c: number) => {
      clock = ((c % T_CYCLE) + T_CYCLE) % T_CYCLE;
    },
    respawn: reset,
    teleport(i) {
      const q = zones[i];
      if (!q) return;
      // the point on the main road about 12 units before the station
      const lp = ROADS[0].pts;
      let bi = 0, bd = 1e9;
      lp.forEach((p, k) => {
        const d = Math.hypot(p[0] - q.pos[0], p[1] - q.pos[1]);
        if (d < bd) { bd = d; bi = k; }
      });
      let k = bi;
      for (let n = 0; n < lp.length && Math.hypot(lp[k][0] - q.pos[0], lp[k][1] - q.pos[1]) < 12; n++) k = (k - 1 + lp.length) % lp.length;
      state.x = lp[k][0];
      state.z = lp[k][1];
      state.vx = state.vz = 0;
      state.w = 0;
      state.h = Math.atan2(q.pos[0] - state.x, q.pos[1] - state.z);
      camX = state.x; camZ = state.z;
    },
    getFeatures() {
      return { trees: mapTrees, houses: mapHouses, ponds: ponds.map((q) => ({ x: q.x, z: q.z, r: q.r })) };
    },
    getPose() {
      poseOut.x = state.x; poseOut.z = state.z; poseOut.h = state.h; poseOut.speed = state.speed;
      return poseOut;
    },
    horn(on) {
      hornHeld = on;
      audio.horn(on);
    },
    setMuted(m) { audio.setMuted(m); },
    unlockAudio,
    pickWork(x, y, open) {
      const sc = showcase;
      if (!sc) return -1;
      const facing = (camPos[0] - sc.bx) * Math.sin(sc.yaw) + (camPos[2] - sc.bz) * Math.cos(sc.yaw);
      let hit = -1;
      if (facing > 0.5) {
        for (let k = sc.hot.length - 1; k >= 0; k--) {
          const h = sc.hot[k];
          let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
          for (const [du, dv] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
            const p = renderer.project(sc.at(h.u + du * h.hw, h.v + dv * h.hh, 0.05));
            x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]);
          }
          if (x >= x0 - 4 && x <= x1 + 4 && y >= y0 - 4 && y <= y1 + 4) { hit = k; break; }
        }
      }
      const h = hit >= 0 ? sc.hot[hit] : null;
      if (!open) { sc.hover = h ? h.kind + h.i : ""; return hit; }
      if (!h) return -1;
      if (h.kind === "prev" || h.kind === "next") { audio.chime(h.kind === "next" ? 5 : 3); showStep(h.kind === "next" ? 1 : -1); }
      else if (h.kind === "thumb" && h.i !== sc.shown) { audio.chime(4); showSelect(h.i, true); }
      else openShown();
      return hit;
    },
    openNearWork() {
      if (!showcase || !nearWork) return false;
      openShown();
      return true;
    },
    setTheme(index) { theme = buildTheme(THEMES[((index % THEMES.length) + THEMES.length) % THEMES.length]); },
    dispose() {
      disposed = true;
      cancelAnimationFrame(raf);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
      canvas.removeEventListener("pointerdown", onPtrDown);
      canvas.removeEventListener("pointermove", onPtrMove);
      canvas.removeEventListener("pointerup", onPtrUp);
      canvas.removeEventListener("pointercancel", onPtrUp);
      canvas.removeEventListener("wheel", onWheel);
      canvas.removeEventListener("contextmenu", onCtx);
      window.removeEventListener("resize", resize);
      window.removeEventListener("pointerdown", unlockAudio);
      window.removeEventListener("keydown", unlockAudio);
      audio.dispose();
      for (const el of labelEls) el.remove();
      nature?.dispose();
      renderer.dispose();
    },
  };
}

// keep tree-shaking honest: these helpers are used by the scene builders above
void plane;
void transformMesh;
