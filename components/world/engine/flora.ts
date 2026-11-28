/**
 * Procedural plants for the About world: real-looking trees (trunk with a root flare, branches, ragged leaf masses),
 * birch, spruce, poplar, blossom, palms, reeds, bushes, boulders and flowers. Pure geometry, no DOM.
 * Every builder returns `Part`s: a mesh plus a material *role*; world.ts maps roles to materials (and wind sway).
 */
import { cylinder, fixWinding, sphere, type MeshData } from "./geometry";

export type V3 = [number, number, number];
export interface Part {
  role: string;
  mesh: MeshData;
}
export type Rnd = () => number;

const empty = (): MeshData => ({ pos: [], nor: [], idx: [] });

export function merge(list: MeshData[]): MeshData {
  const o = empty();
  for (const m of list) {
    const base = o.pos.length / 3;
    for (const v of m.pos) o.pos.push(v);
    for (const v of m.nor) o.nor.push(v);
    for (const i of m.idx) o.idx.push(i + base);
  }
  return o;
}

export interface Xf {
  t?: V3;
  /** uniform number or per-axis scale */
  s?: number | V3;
  rx?: number;
  ry?: number;
  rz?: number;
}

/** scale, rotate (z, then x, then y) and move a mesh; normals follow */
export function xf(m: MeshData, o: Xf): MeshData {
  const s: V3 = typeof o.s === "number" ? [o.s, o.s, o.s] : o.s ?? [1, 1, 1];
  const t = o.t ?? [0, 0, 0];
  const cz = Math.cos(o.rz ?? 0), sz = Math.sin(o.rz ?? 0);
  const cx = Math.cos(o.rx ?? 0), sx = Math.sin(o.rx ?? 0);
  const cy = Math.cos(o.ry ?? 0), sy = Math.sin(o.ry ?? 0);
  const rot = (x: number, y: number, z: number): V3 => {
    let a = x * cz - y * sz, b = x * sz + y * cz, c = z;
    const b2 = b * cx - c * sx, c2 = b * sx + c * cx;
    b = b2;
    c = c2;
    const a2 = a * cy + c * sy, c3 = -a * sy + c * cy;
    a = a2;
    c = c3;
    return [a, b, c];
  };
  const pos: number[] = new Array(m.pos.length);
  const nor: number[] = new Array(m.nor.length);
  for (let i = 0; i < m.pos.length; i += 3) {
    const p = rot(m.pos[i] * s[0], m.pos[i + 1] * s[1], m.pos[i + 2] * s[2]);
    pos[i] = p[0] + t[0];
    pos[i + 1] = p[1] + t[1];
    pos[i + 2] = p[2] + t[2];
    const n = rot(m.nor[i] / s[0], m.nor[i + 1] / s[1], m.nor[i + 2] / s[2]);
    const l = Math.hypot(n[0], n[1], n[2]) || 1;
    nor[i] = n[0] / l;
    nor[i + 1] = n[1] / l;
    nor[i + 2] = n[2] / l;
  }
  return { pos, nor, idx: m.idx };
}

/** roughen a mesh around its own centre with smooth noise (organic leaf masses, rocks, bushes) */
export function lump(m: MeshData, amp: number, seed: number): MeshData {
  const pos = m.pos.slice();
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i], y = pos[i + 1], z = pos[i + 2];
    const l = Math.hypot(x, y, z) || 1;
    const n =
      Math.sin(x * 2.1 + seed) * Math.sin(y * 2.3 + seed * 1.3) * Math.sin(z * 1.9 + seed * 0.7) +
      0.55 * Math.sin(x * 4.7 + y * 3.9 + z * 5.3 + seed) +
      0.3 * Math.sin(x * 8.9 - y * 7.7 + z * 9.1 + seed * 2.1);
    const k = 1 + (amp * n) / l;
    pos[i] = x * k;
    pos[i + 1] = y * k;
    pos[i + 2] = z * k;
  }
  return { pos, nor: m.nor, idx: m.idx };
}

/** a ragged leaf mass: lumpy ellipsoid centred at (x, y, z) */
export function leafMass(rnd: Rnd, x: number, y: number, z: number, r: number, flat = 0.8, amp = 0.3): MeshData {
  const sd = rnd() * 100;
  return xf(lump(lump(sphere(1, 15, 10), amp, sd), amp * 0.55, sd + 17), { s: [r, r * flat, r], ry: rnd() * 6.28, t: [x, y, z] });
}

/** tapered tube along a path (trunks, branches); `radii` per path point */
export function tube(path: V3[], radii: number[], seg = 7): MeshData {
  const o = empty();
  const n = path.length;
  let nrm: V3 = [0, 0, 1];
  for (let i = 0; i < n; i++) {
    const a = path[Math.max(0, i - 1)];
    const b = path[Math.min(n - 1, i + 1)];
    let tx = b[0] - a[0], ty = b[1] - a[1], tz = b[2] - a[2];
    const tl = Math.hypot(tx, ty, tz) || 1;
    tx /= tl; ty /= tl; tz /= tl;
    // parallel-transport frame
    const d = nrm[0] * tx + nrm[1] * ty + nrm[2] * tz;
    let nx = nrm[0] - tx * d, ny = nrm[1] - ty * d, nz = nrm[2] - tz * d;
    let nl = Math.hypot(nx, ny, nz);
    if (nl < 1e-4) {
      nx = 1; ny = 0; nz = 0;
      const d2 = tx;
      nx -= tx * d2; ny -= ty * d2; nz -= tz * d2;
      nl = Math.hypot(nx, ny, nz) || 1;
    }
    nx /= nl; ny /= nl; nz /= nl;
    nrm = [nx, ny, nz];
    const bx = ty * nz - tz * ny, by = tz * nx - tx * nz, bz = tx * ny - ty * nx;
    for (let j = 0; j <= seg; j++) {
      const th = (j / seg) * Math.PI * 2;
      const c = Math.cos(th), s = Math.sin(th);
      const ox = nx * c + bx * s, oy = ny * c + by * s, oz = nz * c + bz * s;
      o.pos.push(path[i][0] + ox * radii[i], path[i][1] + oy * radii[i], path[i][2] + oz * radii[i]);
      o.nor.push(ox, oy, oz);
    }
  }
  for (let i = 0; i < n - 1; i++) {
    for (let j = 0; j < seg; j++) {
      const a = i * (seg + 1) + j;
      const b = a + seg + 1;
      o.idx.push(a, a + 1, b, a + 1, b + 1, b);
    }
  }
  fixWinding(o);
  return o;
}

const rr = (rnd: Rnd, a: number, b: number) => a + (b - a) * rnd();

export interface Tree {
  parts: Part[];
  /** trunk radius at the base and overall height (before scaling) */
  trunkR: number;
  height: number;
}

/** a branch from the trunk: returns its tip so leaf masses can sit there */
function branch(parts: MeshData[], from: V3, az: number, elev: number, len: number, r0: number, rnd: Rnd): { tip: V3; mid: V3 } {
  const path: V3[] = [];
  const dx = Math.cos(az) * Math.cos(elev), dy = Math.sin(elev), dz = Math.sin(az) * Math.cos(elev);
  for (let j = 0; j < 4; j++) {
    const t = j / 3;
    path.push([from[0] + dx * len * t + (rnd() - 0.5) * 0.08, from[1] + dy * len * t + 0.18 * len * t * t, from[2] + dz * len * t + (rnd() - 0.5) * 0.08]);
  }
  parts.push(tube(path, [r0, r0 * 0.7, r0 * 0.45, r0 * 0.2], 5));
  return { tip: path[3], mid: path[2] };
}

export function oak(rnd: Rnd, blossom = false, leafRoles?: [string, string, string]): Tree {
  const bark: MeshData[] = [];
  const leaves: Part[] = [];
  const trunk: V3[] = [];
  let x = 0, z = 0;
  const H = rr(rnd, 2.5, 3.1);
  for (let i = 0; i < 6; i++) {
    x += (rnd() - 0.5) * 0.14;
    z += (rnd() - 0.5) * 0.14;
    trunk.push([x, (i / 5) * H, z]);
  }
  const r0 = rr(rnd, 0.42, 0.52);
  bark.push(tube(trunk, [r0 * 1.55, r0 * 1.12, r0, r0 * 0.88, r0 * 0.72, r0 * 0.58], 9));
  const nb = 5 + Math.floor(rnd() * 3);
  const roles = leafRoles ?? (blossom ? ["blossom0", "blossom1", "blossom2"] : ["leaf0", "leaf1", "leaf2"]);
  const pick = (y: number) => roles[Math.min(2, Math.floor(rnd() * 2 + (y > H + 1 ? 1 : 0)))];
  const addMass = (px: number, py: number, pz: number, r: number) => leaves.push({ role: pick(py), mesh: leafMass(rnd, px, py, pz, r, 0.78, 0.3) });
  for (let k = 0; k < nb; k++) {
    const f = 0.42 + 0.52 * (k / nb);
    const idx = Math.min(5, Math.round(f * 5));
    const from = trunk[idx];
    const { tip, mid } = branch(bark, from, k * 2.4 + rnd() * 0.7, rr(rnd, 0.5, 0.95), rr(rnd, 1.6, 2.5), 0.17, rnd);
    addMass(tip[0], tip[1] + 0.2, tip[2], rr(rnd, 1.0, 1.35));
    addMass(mid[0] + (rnd() - 0.5) * 0.6, mid[1] + 0.35, mid[2] + (rnd() - 0.5) * 0.6, rr(rnd, 0.8, 1.05));
    // two thin side twigs, each with a small cluster, so the boughs read as boughs through the gaps in the canopy
    for (let t = 0; t < 2; t++) {
      const sub = branch(bark, mid, k * 2.4 + (t ? 1.7 : -1.7) + rnd() * 0.5, rr(rnd, 0.35, 0.8), rr(rnd, 0.7, 1.1), 0.06, rnd);
      addMass(sub.tip[0], sub.tip[1] + 0.12, sub.tip[2], rr(rnd, 0.55, 0.8));
    }
  }
  for (let k = 0; k < 3; k++) addMass(trunk[5][0] + (rnd() - 0.5) * 1.0, H + rr(rnd, 0.6, 1.2), trunk[5][2] + (rnd() - 0.5) * 1.0, rr(rnd, 1.1, 1.5));
  return { parts: [{ role: "bark", mesh: merge(bark) }, ...leaves], trunkR: r0 * 1.2, height: H + 2.3 };
}

export function birch(rnd: Rnd, leafRoles?: [string, string, string]): Tree {
  const bark: MeshData[] = [];
  const leaves: Part[] = [];
  const trunk: V3[] = [];
  const lx = (rnd() - 0.5) * 0.5, lz = (rnd() - 0.5) * 0.5;
  const H = rr(rnd, 4.0, 4.8);
  for (let i = 0; i < 7; i++) {
    const t = i / 6;
    trunk.push([lx * t * t + (rnd() - 0.5) * 0.05, t * H, lz * t * t + (rnd() - 0.5) * 0.05]);
  }
  bark.push(tube(trunk, [0.24, 0.18, 0.16, 0.14, 0.12, 0.09, 0.05], 7));
  const roles = leafRoles ?? ["leaf2", "leaf1", "leaf2"];
  for (let k = 0; k < 6; k++) {
    const idx = 2 + (k % 4);
    const { tip, mid } = branch(bark, trunk[idx], k * 2.2 + rnd(), rr(rnd, 0.9, 1.25), rr(rnd, 0.9, 1.5), 0.06, rnd);
    leaves.push({ role: roles[k % 3], mesh: leafMass(rnd, tip[0], tip[1] + 0.1, tip[2], rr(rnd, 0.6, 0.85), 1.05, 0.32) });
    leaves.push({ role: roles[(k + 1) % 3], mesh: leafMass(rnd, mid[0], mid[1], mid[2], rr(rnd, 0.5, 0.7), 1.1, 0.32) });
  }
  leaves.push({ role: roles[0], mesh: leafMass(rnd, trunk[6][0], H + 0.5, trunk[6][2], 0.8, 1.2, 0.3) });
  return { parts: [{ role: "birch", mesh: merge(bark) }, ...leaves], trunkR: 0.2, height: H + 1.2 };
}

export function spruce(rnd: Rnd): Tree {
  const parts: Part[] = [];
  const H = rr(rnd, 5.5, 6.5);
  parts.push({ role: "bark", mesh: tube([[0, 0, 0], [0, 0.6, 0], [0, 1.4, 0]], [0.34, 0.26, 0.2], 7) });
  const tiers = 9;
  const lo: MeshData[] = [], hi: MeshData[] = [];
  for (let k = 0; k < tiers; k++) {
    const f = k / (tiers - 1);
    const rad = 1.9 * Math.pow(1 - f, 0.95) + 0.22;
    const h = 1.25 - 0.3 * f;
    const y = 0.9 + f * (H - 1.6);
    const cone = xf(lump(cylinder(0.0, rad, h, 10), 0.16, rnd() * 50), { t: [0, y + h / 2, 0], ry: rnd() * 6 });
    (k < 5 ? lo : hi).push(cone);
    // a drooping skirt under every tier gives the layered fir silhouette
    if (k < 7) lo.push(xf(lump(cylinder(rad * 0.55, rad * 1.02, 0.36, 10, false), 0.14, rnd() * 50), { t: [0, y + 0.12, 0], ry: rnd() * 6 }));
  }
  parts.push({ role: "pine0", mesh: merge(lo) }, { role: "pine1", mesh: merge(hi) });
  return { parts, trunkR: 0.34, height: H };
}

export function poplar(rnd: Rnd): Tree {
  const parts: Part[] = [{ role: "bark", mesh: tube([[0, 0, 0], [0, 0.8, 0.02], [0, 1.6, 0]], [0.3, 0.22, 0.16], 7) }];
  const roles = ["leaf0", "leaf1", "leaf2"];
  const n = 8;
  for (let i = 0; i < n; i++) {
    const t = (i + 0.8) / (n + 0.4);
    const r = 0.38 + 0.62 * Math.sin(Math.PI * t);
    parts.push({ role: roles[(i + Math.floor(rnd() * 2)) % 3], mesh: leafMass(rnd, (rnd() - 0.5) * 0.3, 1.2 + i * 0.62, (rnd() - 0.5) * 0.3, r, 1.15, 0.28) });
  }
  return { parts, trunkR: 0.3, height: 6.4 };
}

export function palm(rnd: Rnd): Tree {
  const parts: Part[] = [];
  const H = rr(rnd, 4.6, 5.8);
  const bend = rr(rnd, 0.8, 1.6);
  const az = rnd() * 6.28;
  const trunk: V3[] = [];
  for (let i = 0; i < 8; i++) {
    const t = i / 7;
    trunk.push([Math.cos(az) * bend * t * t, t * H, Math.sin(az) * bend * t * t]);
  }
  parts.push({ role: "palmTrunk", mesh: tube(trunk, [0.34, 0.27, 0.24, 0.22, 0.2, 0.19, 0.18, 0.17], 8) });
  const top = trunk[7];
  const fr = empty();
  const nf = 10;
  for (let k = 0; k < nf; k++) {
    const phi = (k / nf) * Math.PI * 2 + rnd() * 0.3;
    const reach = rr(rnd, 2.3, 3.0);
    const lift = rr(rnd, 0.8, 1.3);
    const px = -Math.sin(phi), pz = Math.cos(phi);
    const base = fr.pos.length / 3;
    const rows = 8;
    for (let i = 0; i <= rows; i++) {
      const t = i / rows;
      const cx = top[0] + Math.cos(phi) * reach * t;
      const cy = top[1] + 0.25 + lift * t - 1.45 * t * t;
      const cz = top[2] + Math.sin(phi) * reach * t;
      const w = 0.5 * Math.sin(Math.PI * (0.12 + 0.88 * t)) * (1 - 0.25 * t);
      for (const sd of [-1, 0, 1]) {
        fr.pos.push(cx + px * w * sd, cy + (sd === 0 ? -0.06 : 0.1) * Math.min(1, w * 3), cz + pz * w * sd);
        const l = Math.hypot(px * sd * 0.5, 1, pz * sd * 0.5);
        fr.nor.push((px * sd * 0.5) / l, 1 / l, (pz * sd * 0.5) / l);
      }
    }
    for (let i = 0; i < rows; i++) {
      for (let j = 0; j < 2; j++) {
        const a = base + i * 3 + j;
        const b = a + 3;
        fr.idx.push(a, a + 1, b, a + 1, b + 1, b);
      }
    }
  }
  fixWinding(fr);
  parts.push({ role: "frond", mesh: fr });
  const cocos: MeshData[] = [];
  for (let k = 0; k < 3; k++) cocos.push(xf(sphere(1, 7, 5), { s: 0.2, t: [top[0] + Math.cos(k * 2.1) * 0.28, top[1] - 0.1, top[2] + Math.sin(k * 2.1) * 0.28] }));
  parts.push({ role: "coco", mesh: merge(cocos) });
  return { parts, trunkR: 0.3, height: H + 1.5 };
}

/** a clump of reeds (blades + the odd cattail) for pond banks and the shore */
export function reeds(rnd: Rnd, n = 14): Tree {
  const blades = empty();
  const tails: MeshData[] = [];
  for (let k = 0; k < n; k++) {
    const a = rnd() * 6.28;
    const d = Math.sqrt(rnd()) * 0.55;
    const bx = Math.cos(a) * d, bz = Math.sin(a) * d;
    const h = rr(rnd, 1.0, 1.9);
    const la = rnd() * 6.28;
    const lean = rr(rnd, 0.1, 0.45);
    const sx = Math.cos(la), sz = Math.sin(la);
    const px = -sz, pz = sx;
    const base = blades.pos.length / 3;
    const rows = [0, 0.45, 0.8, 1];
    rows.forEach((t, i) => {
      const w = 0.045 * (1 - t * 0.85);
      const cx = bx + sx * lean * t * t * h, cz = bz + sz * lean * t * t * h, cy = t * h * (1 - 0.12 * lean * t);
      if (i === rows.length - 1) {
        blades.pos.push(cx, cy, cz);
        blades.nor.push(px, 0.3, pz);
      } else {
        blades.pos.push(cx - px * w, cy, cz - pz * w, cx + px * w, cy, cz + pz * w);
        blades.nor.push(sx, 0.3, sz, sx, 0.3, sz);
      }
    });
    for (let i = 0; i < 2; i++) {
      const a0 = base + i * 2;
      blades.idx.push(a0, a0 + 1, a0 + 2, a0 + 1, a0 + 3, a0 + 2);
    }
    blades.idx.push(base + 4, base + 5, base + 6);
    if (rnd() < 0.3) tails.push(xf(cylinder(0.05, 0.05, 0.3, 6), { t: [bx + sx * lean * h * 0.9, h * 0.93, bz + sz * lean * h * 0.9], rx: 0.1 }));
  }
  fixWinding(blades);
  const parts: Part[] = [{ role: "reed", mesh: blades }];
  if (tails.length) parts.push({ role: "cattail", mesh: merge(tails) });
  return { parts, trunkR: 0, height: 1.9 };
}

export function bush(rnd: Rnd): Tree {
  const parts: Part[] = [];
  const roles = ["bush0", "bush1", "bush2"];
  const n = 4 + Math.floor(rnd() * 3);
  for (let k = 0; k < n; k++) {
    const a = rnd() * 6.28, d = rnd() * 0.7;
    const r = rr(rnd, 0.45, 0.8);
    parts.push({ role: roles[Math.floor(rnd() * 3)], mesh: leafMass(rnd, Math.cos(a) * d, r * 0.62, Math.sin(a) * d, r, 0.8, 0.3) });
  }
  return { parts, trunkR: 0.9, height: 1.2 };
}

/**
 * A real-looking rock: a low-poly lump with a few flat cuts (like a fractured boulder), flat-shaded so the facets catch the light.
 * The rock shader adds bedding planes, grain, cracks and moss on top of this.
 */
export function rockMesh(rnd: Rnd, r: number, flatten = 0.7): MeshData {
  const base = lump(sphere(1, 9, 7), 0.22, rnd() * 90);
  const pos = base.pos.slice();
  const cuts = 5 + Math.floor(rnd() * 3);
  for (let c = 0; c < cuts; c++) {
    let nx = rnd() * 2 - 1, ny = (rnd() * 2 - 1) * 0.8, nz = rnd() * 2 - 1;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l; ny /= l; nz /= l;
    const d = 0.62 + rnd() * 0.22;
    for (let i = 0; i < pos.length; i += 3) {
      const e = pos[i] * nx + pos[i + 1] * ny + pos[i + 2] * nz - d;
      if (e > 0) { pos[i] -= nx * e; pos[i + 1] -= ny * e; pos[i + 2] -= nz * e; }
    }
  }
  const sx = r * (0.9 + rnd() * 0.3), sy = r * flatten * (0.85 + rnd() * 0.3), sz = r * (0.9 + rnd() * 0.3);
  const yaw = rnd() * 6.28, cy = Math.cos(yaw), sn = Math.sin(yaw);
  // flat normals: un-index the triangles
  const o = empty();
  for (let t = 0; t < base.idx.length; t += 3) {
    const v: V3[] = [];
    for (let k = 0; k < 3; k++) {
      const i = base.idx[t + k] * 3;
      const x = pos[i] * sx, y = pos[i + 1] * sy, z = pos[i + 2] * sz;
      v.push([x * cy + z * sn, y, -x * sn + z * cy]);
    }
    const ux = v[1][0] - v[0][0], uy = v[1][1] - v[0][1], uz = v[1][2] - v[0][2];
    const wx = v[2][0] - v[0][0], wy = v[2][1] - v[0][1], wz = v[2][2] - v[0][2];
    let nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
    const l = Math.hypot(nx, ny, nz);
    if (l < 1e-9) continue;
    nx /= l; ny /= l; nz /= l;
    // keep the normal pointing away from the centre
    const cx = (v[0][0] + v[1][0] + v[2][0]) / 3, cyy = (v[0][1] + v[1][1] + v[2][1]) / 3, cz = (v[0][2] + v[1][2] + v[2][2]) / 3;
    const flip = nx * cx + ny * cyy + nz * cz < 0;
    const b = o.pos.length / 3;
    for (const q of flip ? [v[0], v[2], v[1]] : v) { o.pos.push(q[0], q[1], q[2]); o.nor.push(flip ? -nx : nx, flip ? -ny : ny, flip ? -nz : nz); }
    o.idx.push(b, b + 1, b + 2);
  }
  return o;
}

export function boulders(rnd: Rnd): Tree {
  const parts: Part[] = [];
  const n = 1 + Math.floor(rnd() * 3);
  for (let k = 0; k < n; k++) {
    const r = k === 0 ? rr(rnd, 0.75, 1.15) : rr(rnd, 0.3, 0.6);
    const a = rnd() * 6.28, d = k === 0 ? 0 : r + rr(rnd, 0.3, 0.9);
    parts.push({
      role: rnd() < 0.5 ? "rock0" : "rock1",
      mesh: xf(rockMesh(rnd, r, rr(rnd, 0.55, 0.85)), { t: [Math.cos(a) * d, r * 0.22, Math.sin(a) * d] }),
    });
  }
  return { parts, trunkR: 1.0, height: 1.4 };
}

/** a patch of wild flowers: stems with small heads of one colour role */
export function flowers(rnd: Rnd, role: string, n = 12, spread = 0.9): Tree {
  const heads: MeshData[] = [];
  const stems: MeshData[] = [];
  for (let k = 0; k < n; k++) {
    const a = rnd() * 6.28, d = Math.sqrt(rnd()) * spread;
    const h = rr(rnd, 0.35, 0.65);
    const x = Math.cos(a) * d, z = Math.sin(a) * d;
    stems.push(xf(cylinder(0.014, 0.02, h, 4, false), { t: [x, h / 2, z] }));
    const r = rr(rnd, 0.07, 0.13);
    heads.push(xf(sphere(1, 6, 4), { s: [r, r * 0.55, r], t: [x, h + 0.02, z] }));
  }
  return { parts: [{ role: "stem", mesh: merge(stems) }, { role, mesh: merge(heads) }], trunkR: 0, height: 0.7 };
}
