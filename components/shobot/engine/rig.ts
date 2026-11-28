/**
 * The rig turns the glTF node tree into a posable skeleton.
 *
 * The source model has no skin or animations and every node origin sits at its geometry centre, so we
 * pose it procedurally: each posable node gets a pivot (hip, shoulder, neck ...) expressed in the rest
 * pose, and pose rotations are applied as *pure world-space rotations* about that pivot. This avoids the
 * shearing you'd get from rotating nodes that live under non-uniformly scaled parents.
 */
import type { GltfData } from "./glb";
import {
  fromTRS, invert, mat3, mat4, mul3, multiply, rotEuler, transformPoint,
  type Mat3, type Mat4, type Vec3,
} from "./math";
import { C } from "./pose";
import type { GpuMesh, Renderer } from "./renderer";
import type { BuiltTheme, Group } from "./theme";

const SHADOW_SKIP = new Set<Group>(["eye", "cheek", "mouth", "sparkle"]);

interface Op {
  rot: number;
  scl: number;
  trn: number;
  /** pivot in the node's local (mesh) space */
  pivot: Vec3;
}

export interface RigNode {
  name: string;
  parent: number;
  restLocal: Mat4;
  restWorld: Mat4;
  mesh: GpuMesh | null;
  group: Group | null;
  op: Op | null;
  glow: "bulbR" | "bulbL" | null;
}

// ---- Pivots in rest-pose rig space (measured from the model's world-space bounds) -------------------------
const HIP: Vec3 = [0, 1.9, -0.05];
const HIP_L: Vec3 = [0.6, 1.72, 0];
const HIP_R: Vec3 = [-0.6, 1.72, 0];
const ANKLE_L: Vec3 = [0.7, 0.45, 0.1];
const ANKLE_R: Vec3 = [-0.7, 0.45, 0.1];
const NECK: Vec3 = [0, 3.55, 0];
const SHOULDER_L: Vec3 = [1.08, 2.4, -0.06];
const SHOULDER_R: Vec3 = [-1.08, 2.4, -0.06];
const WRIST_L: Vec3 = [2.12, 2.1, -0.06];
const WRIST_R: Vec3 = [-2.12, 2.1, -0.06];
const ANT_BASE_R: Vec3 = [-1.4, 5.1, 0.2];
const ANT_BASE_L: Vec3 = [1.45, 5.85, 0.2];
const EARS_C: Vec3 = [0, 4.87, 0.226];
const EYE_L: Vec3 = [0.735, 4.889, 1.101];
const EYE_R: Vec3 = [-0.732, 4.889, 1.101];

// ---- generated geometry -----------------------------------------------------------------------------------
function sphere(half: boolean, lat = 14, lon = 24) {
  const pos: number[] = [];
  const nor: number[] = [];
  const idx: number[] = [];
  const latMax = half ? Math.PI / 2 : Math.PI;
  // theta from 0 (top) .. latMax ; for half we stop at the equator and use the lower hemisphere
  for (let i = 0; i <= lat; i++) {
    const theta = half ? Math.PI / 2 + (i / lat) * (Math.PI / 2) : (i / lat) * latMax;
    const st = Math.sin(theta), ct = Math.cos(theta);
    for (let j = 0; j <= lon; j++) {
      const phi = (j / lon) * Math.PI * 2;
      const x = st * Math.cos(phi), y = ct, z = st * Math.sin(phi);
      pos.push(x, y, z);
      nor.push(x, y, z);
    }
  }
  for (let i = 0; i < lat; i++) {
    for (let j = 0; j < lon; j++) {
      const a = i * (lon + 1) + j;
      const b = a + lon + 1;
      idx.push(a, a + 1, b, b, a + 1, b + 1);
    }
  }
  if (half) {
    // flat cap on the equator (y = 0) facing up
    const base = pos.length / 3;
    pos.push(0, 0, 0);
    nor.push(0, 1, 0);
    for (let j = 0; j <= lon; j++) {
      const phi = (j / lon) * Math.PI * 2;
      pos.push(Math.cos(phi), 0, Math.sin(phi));
      nor.push(0, 1, 0);
    }
    for (let j = 0; j < lon; j++) idx.push(base, base + 2 + j, base + 1 + j);
  }
  return { positions: new Float32Array(pos), normals: new Float32Array(nor), indices: new Uint16Array(idx) };
}

/** Round tube along a polyline (used for the smile and the straight antenna). */
function tube(path: Vec3[], radius: (t: number) => number, sides = 10) {
  const n = path.length;
  const pos: number[] = [];
  const nor: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = path[Math.max(0, i - 1)];
    const b = path[Math.min(n - 1, i + 1)];
    let tx = b[0] - a[0], ty = b[1] - a[1], tz = b[2] - a[2];
    const tl = Math.hypot(tx, ty, tz) || 1;
    tx /= tl; ty /= tl; tz /= tl;
    let rx = 0, ry = 0, rz = 1;
    if (Math.abs(tz) > 0.9) { rx = 1; rz = 0; }
    let nx = ty * rz - tz * ry, ny = tz * rx - tx * rz, nz = tx * ry - ty * rx;
    const nl = Math.hypot(nx, ny, nz) || 1;
    nx /= nl; ny /= nl; nz /= nl;
    const bx = ty * nz - tz * ny, by = tz * nx - tx * nz, bz = tx * ny - ty * nx;
    const r = radius(i / (n - 1));
    for (let j = 0; j <= sides; j++) {
      const ang = (j / sides) * Math.PI * 2;
      const c = Math.cos(ang), sn = Math.sin(ang);
      const ex = c * nx + sn * bx, ey = c * ny + sn * by, ez = c * nz + sn * bz;
      pos.push(path[i][0] + ex * r, path[i][1] + ey * r, path[i][2] + ez * r);
      nor.push(ex, ey, ez);
    }
  }
  for (let i = 0; i < n - 1; i++) {
    for (let j = 0; j < sides; j++) {
      const a = i * (sides + 1) + j;
      const b = a + sides + 1;
      idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }
  return { positions: new Float32Array(pos), normals: new Float32Array(nor), indices: new Uint16Array(idx) };
}

function smilePath(): Vec3[] {
  const pts: Vec3[] = [];
  for (let i = 0; i <= 22; i++) {
    const phi = Math.PI * (0.13 + (0.74 * i) / 22);
    pts.push([0.36 * Math.cos(phi), -0.2 * Math.sin(phi) + 0.1, 0]);
  }
  return pts;
}

function stickPath(): Vec3[] {
  const a: Vec3 = [1.45, 5.85, 0.2];
  const b: Vec3 = [1.7, 7.02, 0.216];
  const pts: Vec3[] = [];
  for (let i = 0; i <= 6; i++) {
    const t = i / 6;
    pts.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]);
  }
  return pts;
}

interface Extra {
  name: string;
  parent: string; // xform name
  geom: "sphere" | "half" | "arc" | "stick";
  center: Vec3;
  size: Vec3;
  group: Group;
  op?: Partial<Op> & { pivot?: Vec3 };
  glow?: "bulbR" | "bulbL";
}

const EXTRAS: Extra[] = [
  // curved smile (visible while the mouth is closed) and an open "D" mouth (visible while talking)
  { name: "Smile", parent: "Head", geom: "arc", center: [0, 4.3, 1.065], size: [1, 1, 1], group: "mouth", op: { scl: C.smileS, pivot: [0, 0, 0] } },
  { name: "MouthOpen", parent: "Head", geom: "half", center: [0, 4.36, 1.03], size: [0.34, 0.27, 0.1], group: "mouth", op: { scl: C.openS, pivot: [0, 0, 0] } },
  // blush only shows when he is happy
  { name: "Cheek_L", parent: "Head", geom: "sphere", center: [1.08, 4.28, 1.03], size: [0.3, 0.17, 0.07], group: "cheek", op: { scl: C.cheekS, pivot: [0, 0, 0] } },
  { name: "Cheek_R", parent: "Head", geom: "sphere", center: [-1.08, 4.28, 1.03], size: [0.3, 0.17, 0.07], group: "cheek", op: { scl: C.cheekS, pivot: [0, 0, 0] } },
  // glossy eye highlights ride on the eye nodes so they blink with them
  { name: "Sparkle_R1", parent: "Eye_Right", geom: "sphere", center: [-0.5, 5.12, 1.2], size: [0.17, 0.17, 0.07], group: "sparkle" },
  { name: "Sparkle_R2", parent: "Eye_Right", geom: "sphere", center: [-0.93, 4.68, 1.2], size: [0.07, 0.07, 0.04], group: "sparkle" },
  { name: "Sparkle_L1", parent: "Eye_Left", geom: "sphere", center: [0.9, 5.08, 1.2], size: [0.13, 0.13, 0.06], group: "sparkle" },
  { name: "Sparkle_L2", parent: "Eye_Left", geom: "sphere", center: [0.6, 4.72, 1.2], size: [0.05, 0.05, 0.04], group: "sparkle" },
  // the model ships one zigzag antenna wire; the other side gets a simple straight stick (it carries the existing yellow tip)
  { name: "Antenna_Stick", parent: "Head", geom: "stick", center: [0, 0, 0], size: [1, 1, 1], group: "stick", op: { rot: C.antL, pivot: [1.45, 5.85, 0.2] } },
];

const GROUP_BY_MESH: Record<string, Group> = {
  Body: "body", Leg_Left: "leg", Leg_Right: "leg", Foot_Left: "foot", Foot_Right: "foot", Neck: "neck",
  Head: "head", Antenna_Right_Top: "bulbR", Antenna_Right: "antenna", Eye_Right: "eye", Eye_Left: "eye",
  Antenna_Left_Top: "bulbL", Ears: "ear", Pipes: "belly", Shoulders: "shoulders", Arm_Right: "arm",
  Hand_Right: "hand", Arm_Left: "arm", Hand_Left: "hand",
};

type OpSpec = { names: string[]; kind: "xf" | "mesh"; rot?: number; scl?: number; trn?: number; pivot: Vec3 };

const OP_SPECS: OpSpec[] = [
  { names: ["Leg_Left"], kind: "xf", rot: C.legL, pivot: HIP_L },
  { names: ["Leg_Right"], kind: "xf", rot: C.legR, pivot: HIP_R },
  { names: ["Foot_Left"], kind: "xf", rot: C.footL, pivot: ANKLE_L },
  { names: ["Foot_Right"], kind: "xf", rot: C.footR, pivot: ANKLE_R },
  { names: ["Neck", "Pipes", "Shoulders"], kind: "xf", rot: C.torsoR, trn: C.torsoT, pivot: HIP },
  { names: ["Body"], kind: "mesh", rot: C.torsoR, trn: C.torsoT, pivot: HIP },
  { names: ["Head"], kind: "xf", rot: C.head, pivot: NECK },
  { names: ["Arm_Left"], kind: "xf", rot: C.armL, pivot: SHOULDER_L },
  { names: ["Arm_Right"], kind: "xf", rot: C.armR, pivot: SHOULDER_R },
  { names: ["Hand_Left"], kind: "xf", rot: C.handL, pivot: WRIST_L },
  { names: ["Hand_Right"], kind: "xf", rot: C.handR, pivot: WRIST_R },
  { names: ["Antenna_Right", "Antenna_Right_Top"], kind: "xf", rot: C.antR, pivot: ANT_BASE_R },
  { names: ["Antenna_Left_Top"], kind: "xf", rot: C.antL, pivot: ANT_BASE_L },
  { names: ["Ears"], kind: "xf", rot: C.ears, pivot: EARS_C },
  // eyes: scale (blink / squint) + translation (gaze) about their own centre
  { names: ["Eye_Left"], kind: "xf", scl: C.eyeLS, trn: C.eyeLT, pivot: EYE_L },
  { names: ["Eye_Right"], kind: "xf", scl: C.eyeRS, trn: C.eyeRT, pivot: EYE_R },
];

/**
 * Vertex-clustering decimation: snaps vertices to a `grid`^3 lattice over the mesh bounds, averages the
 * positions / normals inside each cell and drops collapsed triangles. Used only for low-detail rigs
 * (e.g. the tiny driver in the About world), so the full model keeps its fidelity on the home page.
 */
function decimate(pos: Float32Array, nor: Float32Array, idx: Uint16Array | Uint32Array, grid: number) {
  const n = pos.length / 3;
  if (n < 400) return { positions: pos, normals: nor, indices: idx };
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  for (let i = 0; i < n; i++) {
    const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
    if (x < x0) x0 = x; if (x > x1) x1 = x;
    if (y < y0) y0 = y; if (y > y1) y1 = y;
    if (z < z0) z0 = z; if (z > z1) z1 = z;
  }
  const cell = Math.max(x1 - x0, y1 - y0, z1 - z0, 1e-6) / grid;
  const key = new Map<string, number>();
  const remap = new Uint32Array(n);
  const sp: number[] = [];
  const sn: number[] = [];
  const cnt: number[] = [];
  for (let i = 0; i < n; i++) {
    const k = `${Math.floor((pos[i * 3] - x0) / cell)},${Math.floor((pos[i * 3 + 1] - y0) / cell)},${Math.floor((pos[i * 3 + 2] - z0) / cell)}`;
    let id = key.get(k);
    if (id === undefined) {
      id = cnt.length;
      key.set(k, id);
      sp.push(0, 0, 0); sn.push(0, 0, 0); cnt.push(0);
    }
    remap[i] = id;
    for (let c = 0; c < 3; c++) { sp[id * 3 + c] += pos[i * 3 + c]; sn[id * 3 + c] += nor[i * 3 + c]; }
    cnt[id]++;
  }
  const m = cnt.length;
  const op = new Float32Array(m * 3);
  const on = new Float32Array(m * 3);
  for (let i = 0; i < m; i++) {
    const c = cnt[i];
    op[i * 3] = sp[i * 3] / c; op[i * 3 + 1] = sp[i * 3 + 1] / c; op[i * 3 + 2] = sp[i * 3 + 2] / c;
    const l = Math.hypot(sn[i * 3], sn[i * 3 + 1], sn[i * 3 + 2]) || 1;
    on[i * 3] = sn[i * 3] / l; on[i * 3 + 1] = sn[i * 3 + 1] / l; on[i * 3 + 2] = sn[i * 3 + 2] / l;
  }
  const out: number[] = [];
  for (let t = 0; t < idx.length; t += 3) {
    const a = remap[idx[t]], b = remap[idx[t + 1]], c = remap[idx[t + 2]];
    if (a !== b && b !== c && a !== c) out.push(a, b, c);
  }
  if (out.length < 12) return { positions: pos, normals: nor, indices: idx };
  return { positions: op, normals: on, indices: m > 65535 ? Uint32Array.from(out) : Uint16Array.from(out) };
}

const I3 = mat3();

export class Rig {
  readonly nodes: RigNode[] = [];
  /** rig-space world matrices, refreshed by update() */
  readonly world: Mat4[] = [];
  private acc: Mat3[] = [];
  private meshes: GpuMesh[] = [];
  private scratchRot = mat3();
  private scratchK = mat3();
  private scratchL = mat3();
  private scratchS = mat3();
  private scratchT = mat3();
  private tmpP: Vec3 = [0, 0, 0];
  private final = mat4();

  /** `lod`: optional lattice resolution for a low-detail rig (omit for the full-detail model). */
  constructor(data: GltfData, renderer: Renderer, lod?: number) {
    // 1. flatten the scene (skipping the exported "Sun" lights) parent-before-child
    const map = new Map<number, number>();
    const visit = (gi: number, parent: number) => {
      const g = data.nodes[gi];
      if (/^Sun/.test(g.name)) return;
      const idx = this.nodes.length;
      map.set(gi, idx);
      let mesh: GpuMesh | null = null;
      if (g.mesh >= 0) {
        const src = data.meshes[g.mesh];
        const d = lod ? decimate(src.positions, src.normals, src.indices, lod) : src;
        mesh = renderer.uploadMesh(d.positions, d.normals, d.indices);
      }
      const node: RigNode = {
        name: g.name,
        parent,
        restLocal: Float32Array.from(g.matrix),
        restWorld: mat4(),
        mesh,
        group: mesh ? (GROUP_BY_MESH[g.name] ?? "body") : null,
        op: null,
        glow: g.name === "Antenna_Right_Top" ? "bulbR" : g.name === "Antenna_Left_Top" ? "bulbL" : null,
      };
      if (mesh) this.meshes.push(mesh);
      this.nodes.push(node);
      if (parent >= 0) multiply(node.restWorld, this.nodes[parent].restWorld, node.restLocal);
      else node.restWorld.set(node.restLocal);
      for (const c of g.children) visit(c, idx);
    };
    for (const r of data.roots) visit(r, -1);

    // 2. extras (face parts etc.)
    const sph = sphere(false);
    const half = sphere(true);
    const sphMesh = renderer.uploadMesh(sph.positions, sph.normals, sph.indices);
    const halfMesh = renderer.uploadMesh(half.positions, half.normals, half.indices);
    const arc = tube(smilePath(), (t) => 0.062 * (0.5 + 0.5 * Math.sin(Math.PI * t) ** 0.35), 10);
    const arcMesh = renderer.uploadMesh(arc.positions, arc.normals, arc.indices);
    const stk = tube(stickPath(), () => 0.115, 10);
    const stickMesh = renderer.uploadMesh(stk.positions, stk.normals, stk.indices);
    for (const ex of EXTRAS) {
      const parentIdx = this.find(ex.parent, "xf");
      if (parentIdx < 0) continue;
      const rest = mat4();
      let mesh: GpuMesh | null;
      if (ex.geom === "arc") mesh = arcMesh;
      else if (ex.geom === "stick") mesh = stickMesh;
      else mesh = ex.geom === "half" ? halfMesh : sphMesh;
      fromTRS(rest, ex.center, null, ex.size);
      const inv = mat4();
      invert(inv, this.nodes[parentIdx].restWorld);
      const local = mat4();
      multiply(local, inv, rest);
      const node: RigNode = {
        name: ex.name,
        parent: parentIdx,
        restLocal: local,
        restWorld: rest,
        mesh,
        group: ex.group,
        op: ex.op ? { rot: ex.op.rot ?? -1, scl: ex.op.scl ?? -1, trn: ex.op.trn ?? -1, pivot: ex.op.pivot ?? [0, 0, 0] } : null,
        glow: ex.glow ?? null,
      };
      // keep parent-before-child ordering: parents always precede (extras are appended at the end)
      this.nodes.push(node);
    }

    // 3. pivots / operators for the original nodes
    for (const spec of OP_SPECS) {
      for (const name of spec.names) {
        const i = this.find(name, spec.kind);
        if (i < 0) continue;
        const inv = mat4();
        invert(inv, this.nodes[i].restWorld);
        this.nodes[i].op = {
          rot: spec.rot ?? -1,
          scl: spec.scl ?? -1,
          trn: spec.trn ?? -1,
          pivot: transformPoint(inv, spec.pivot),
        };
      }
    }
    for (let i = 0; i < this.nodes.length; i++) {
      this.world.push(mat4());
      this.acc.push(mat3());
    }
  }

  /** find a node by name: "xf" = transform node (no mesh), "mesh" = mesh leaf */
  find(name: string, kind: "xf" | "mesh"): number {
    for (let i = 0; i < this.nodes.length; i++) {
      const n = this.nodes[i];
      if (n.name === name && (kind === "mesh" ? n.mesh !== null : n.mesh === null)) return i;
    }
    // some exporters give the transform node the mesh directly
    for (let i = 0; i < this.nodes.length; i++) if (this.nodes[i].name === name) return i;
    return -1;
  }

  /** Compute all rig-space world matrices for the given pose. */
  update(pose: Float32Array) {
    const tmp = this.tmpP;
    for (let i = 0; i < this.nodes.length; i++) {
      const n = this.nodes[i];
      const w = this.world[i];
      const a = this.acc[i];
      if (n.parent >= 0) multiply(w, this.world[n.parent], n.restLocal);
      else w.set(n.restLocal);
      const F0 = n.parent >= 0 ? this.acc[n.parent] : I3;
      a.set(F0);
      const op = n.op;
      if (!op) continue;

      const hasRot = op.rot >= 0;
      const hasScl = op.scl >= 0;
      const hasTrn = op.trn >= 0;
      if (!hasRot && !hasScl && !hasTrn) continue;

      // L = Rm * (F0 * S * F0^T)
      const L = this.scratchL;
      if (hasScl) {
        const S = this.scratchS;
        S.fill(0);
        S[0] = Math.max(0.02, 1 + pose[op.scl]);
        S[4] = Math.max(0.02, 1 + pose[op.scl + 1]);
        S[8] = Math.max(0.02, 1 + pose[op.scl + 2]);
        const K = this.scratchK;
        const T = this.scratchT;
        mul3(T, F0, S);
        // K = T * F0^T
        for (let r = 0; r < 3; r++) {
          for (let c = 0; c < 3; c++) {
            K[r * 3 + c] = T[r * 3] * F0[c * 3] + T[r * 3 + 1] * F0[c * 3 + 1] + T[r * 3 + 2] * F0[c * 3 + 2];
          }
        }
        L.set(K);
      } else {
        L.set(I3);
      }
      if (hasRot) {
        const R = this.scratchRot;
        rotEuler(R, pose[op.rot], pose[op.rot + 1], pose[op.rot + 2]);
        mul3(L, R, L);
        mul3(a, R, F0);
      }

      // pivot in rig space (uses the *posed parent* chain)
      transformPoint(w, op.pivot, tmp);
      let tx = tmp[0] - (L[0] * tmp[0] + L[1] * tmp[1] + L[2] * tmp[2]);
      let ty = tmp[1] - (L[3] * tmp[0] + L[4] * tmp[1] + L[5] * tmp[2]);
      let tz = tmp[2] - (L[6] * tmp[0] + L[7] * tmp[1] + L[8] * tmp[2]);
      if (hasTrn) {
        const dx = pose[op.trn], dy = pose[op.trn + 1], dz = pose[op.trn + 2];
        tx += F0[0] * dx + F0[1] * dy + F0[2] * dz;
        ty += F0[3] * dx + F0[4] * dy + F0[5] * dz;
        tz += F0[6] * dx + F0[7] * dy + F0[8] * dz;
      }
      // w = [L | t] * w
      for (let c = 0; c < 4; c++) {
        const x = w[c * 4], y = w[c * 4 + 1], z = w[c * 4 + 2];
        const wc = c === 3 ? 1 : 0;
        w[c * 4] = L[0] * x + L[1] * y + L[2] * z + tx * wc;
        w[c * 4 + 1] = L[3] * x + L[4] * y + L[5] * z + ty * wc;
        w[c * 4 + 2] = L[6] * x + L[7] * y + L[8] * z + tz * wc;
      }
    }
  }

  /** Draw the posed rig. `root` is the outer transform (position/yaw/lean/squash). */
  draw(renderer: Renderer, root: Mat4, theme: BuiltTheme, glowScale: number, shadow?: { strength: number; contact: number }) {
    // 1) soft cast shadow on the floor (behind the robot)
    if (shadow && renderer.shadowOk) {
      renderer.beginShadow();
      this.castShadow(renderer, root);
      renderer.endShadow(shadow.strength, shadow.contact, theme.shadow);
    }
    // 2) the robot (+ a faint halo on the antenna bulbs)
    this.drawBody(renderer, root, theme, glowScale);
  }

  /** Submit every shadow-casting part to the renderer's shadow map (between beginShadow / endShadow). */
  castShadow(renderer: Renderer, root: Mat4) {
    const final = this.final;
    for (let i = 0; i < this.nodes.length; i++) {
      const n = this.nodes[i];
      if (!n.mesh || !n.group || SHADOW_SKIP.has(n.group)) continue;
      multiply(final, root, this.world[i]);
      renderer.shadowMesh(n.mesh, final);
    }
  }

  drawBody(renderer: Renderer, root: Mat4, theme: BuiltTheme, glowScale: number, sizeMul = 1) {
    const final = this.final;
    for (let i = 0; i < this.nodes.length; i++) {
      const n = this.nodes[i];
      if (!n.mesh || !n.group) continue;
      multiply(final, root, this.world[i]);
      renderer.draw(n.mesh, final, theme.materials[n.group]);
    }
    for (let i = 0; i < this.nodes.length; i++) {
      const n = this.nodes[i];
      if (!n.glow) continue;
      multiply(final, root, this.world[i]);
      renderer.drawGlow(final, n.glow === "bulbR" ? theme.bulbR : theme.bulbL, (0.9 + glowScale * 0.5) * sizeMul, 0.16 + glowScale * 0.2);
    }
  }

  /** world-space (rig) position of a node origin */
  nodePos(name: string, kind: "xf" | "mesh", out: Vec3): Vec3 {
    const i = this.find(name, kind);
    if (i < 0) return out;
    const w = this.world[i];
    out[0] = w[12]; out[1] = w[13]; out[2] = w[14];
    return out;
  }
}
