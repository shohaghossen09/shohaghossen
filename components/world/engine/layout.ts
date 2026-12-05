/** Shared layout of SHOBOT's island: used by the 3D scene and by the 2D map (kept tiny so the map costs nothing to load). */

export interface ZoneDef {
  id: string;
  name: string;
  color: string;
  /** direction from the island centre in degrees (0 = east, -90 = north / away from the camera) */
  angle: number;
  /** distance from the centre: stations sit at different distances so the road has to wind between them */
  dist: number;
}

export const ZONES: ZoneDef[] = [
  { id: "origin", name: "Origin & Vision", color: "#f2a07a", angle: -90, dist: 70 },
  { id: "craft", name: "What I Craft", color: "#9a8cf0", angle: -30, dist: 82 },
  { id: "stack", name: "Tech Garage", color: "#4fb3a0", angle: 30, dist: 68 },
  { id: "work", name: "Featured Work", color: "#f0c14b", angle: 90, dist: 84 },
  { id: "process", name: "How I Work", color: "#e47a9b", angle: 150, dist: 74 },
  { id: "contact", name: "Say Hello", color: "#6cb8e8", angle: 210, dist: 82 },
];

/** radius of the turf is ISLAND_R - 3.4; beach and sea start behind it */
export const ISLAND_R = 112;
/** the buggy cannot leave this circle */
export const PLAY_R = 106;
export const ZONE_R = 6.3;
/** nominal radius of the road loop (it wanders +-10 around this) */
export const RING_R = 76;

export const zonePos = (z: ZoneDef): [number, number] => [
  Math.cos((z.angle * Math.PI) / 180) * z.dist,
  Math.sin((z.angle * Math.PI) / 180) * z.dist,
];

// ----------------------------------------------------------------------------------------------------- roads
export type V2 = [number, number];

export interface Road {
  /** centre line, evenly spaced points */
  pts: V2[];
  width: number;
  closed: boolean;
}

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Catmull-Rom through `ctrl`, resampled to even spacing */
function spline(ctrl: V2[], closed: boolean, step: number): V2[] {
  const n = ctrl.length;
  const at = (i: number): V2 => (closed ? ctrl[((i % n) + n) % n] : ctrl[Math.max(0, Math.min(n - 1, i))]);
  const dense: V2[] = [];
  const segs = closed ? n : n - 1;
  for (let i = 0; i < segs; i++) {
    const p0 = at(i - 1), p1 = at(i), p2 = at(i + 1), p3 = at(i + 2);
    for (let k = 0; k < 24; k++) {
      const t = k / 24;
      const t2 = t * t, t3 = t2 * t;
      dense.push([
        0.5 * (2 * p1[0] + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
        0.5 * (2 * p1[1] + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3),
      ]);
    }
  }
  if (!closed) dense.push(ctrl[n - 1]);
  // even arc-length resampling
  const out: V2[] = [dense[0]];
  let acc = 0;
  for (let i = 1; i < dense.length + (closed ? 1 : 0); i++) {
    const a = dense[i - 1];
    const b = dense[i % dense.length];
    let d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    let from = a;
    while (acc + d >= step) {
      const t = (step - acc) / d;
      const p: V2 = [from[0] + (b[0] - from[0]) * t, from[1] + (b[1] - from[1]) * t];
      out.push(p);
      from = p;
      d = Math.hypot(b[0] - p[0], b[1] - p[1]);
      acc = 0;
    }
    acc += d;
  }
  if (closed && Math.hypot(out[out.length - 1][0] - out[0][0], out[out.length - 1][1] - out[0][1]) < step * 0.5) out.pop();
  return out;
}

function buildRoads(): Road[] {
  const r = rng(20260);
  const ctrl: V2[] = [];
  const P = (ang: number, d: number): V2 => [Math.cos((ang * Math.PI) / 180) * d, Math.sin((ang * Math.PI) / 180) * d];
  // the main road visits the six stations in order and swings in and out between them, like a real country road
  ZONES.forEach((z, i) => {
    const nx = ZONES[(i + 1) % ZONES.length];
    ctrl.push(P(z.angle, z.dist));
    const gap = (((nx.angle - z.angle) % 360) + 360) % 360 || 60;
    const sgn = i % 2 === 0 ? 1 : -1;
    const o1 = sgn * (5 + r() * 3);
    const o2 = -sgn * (5 + r() * 3);
    ctrl.push(P(z.angle + gap * 0.3 + (r() - 0.5) * 4, z.dist + (nx.dist - z.dist) * 0.3 + o1));
    ctrl.push(P(z.angle + gap * 0.68 + (r() - 0.5) * 4, z.dist + (nx.dist - z.dist) * 0.68 + o2));
  });
  const loop = spline(ctrl, true, 1.5);
  const roads: Road[] = [{ pts: loop, width: 6, closed: true }];
  // three winding lanes from the start pad out to the main road
  for (const b of [-60, 60, 180]) {
    const rad = (b * Math.PI) / 180;
    let best = loop[0];
    let bd = 9;
    for (const p of loop) {
      let da = Math.abs(Math.atan2(p[1], p[0]) - rad);
      da = Math.min(da, Math.PI * 2 - da);
      if (da < bd) {
        bd = da;
        best = p;
      }
    }
    const a: V2 = [Math.cos(rad) * 6.5, Math.sin(rad) * 6.5];
    const len = Math.hypot(best[0] - a[0], best[1] - a[1]);
    const ux = (best[0] - a[0]) / len, uz = (best[1] - a[1]) / len;
    const nx = -uz, nz = ux;
    const c: V2[] = [a];
    const sg = r() < 0.5 ? 1 : -1;
    for (let k = 1; k <= 2; k++) {
      const f = k / 3;
      const off = sg * (k % 2 ? 1 : -1) * (5 + r() * 3);
      c.push([a[0] + ux * len * f + nx * off, a[1] + uz * len * f + nz * off]);
    }
    c.push(best);
    const pts = spline(c, false, 1.5);
    // run each lane in under the start pad, so no wedge of grass shows where its square end meets the round pad
    pts.unshift([Math.cos(rad) * 2.6, Math.sin(rad) * 2.6]);
    roads.push({ pts, width: 5, closed: false });
  }
  return roads;
}

export const ROADS: Road[] = buildRoads();

// roadClearance is asked tens of thousands of times while the island is being built: a coarse grid of road segments makes each question
// look at a handful of segments instead of all ~1000 (the answer is identical; far-away points fall back to the full scan).
const GRID_CELL = 8;
const GRID_NEAR = 12;
let segData: { ax: number; az: number; bx: number; bz: number; hw: number }[] | null = null;
let segGrid: Map<number, number[]> | null = null;
const cellKey = (cx: number, cz: number) => (cx + 512) * 1024 + (cz + 512);

function buildSegGrid() {
  const segs: { ax: number; az: number; bx: number; bz: number; hw: number }[] = [];
  for (const rd of ROADS) {
    const p = rd.pts;
    const n = p.length;
    const lim = rd.closed ? n : n - 1;
    for (let i = 0; i < lim; i++) {
      const a = p[i], b = p[(i + 1) % n];
      segs.push({ ax: a[0], az: a[1], bx: b[0], bz: b[1], hw: rd.width / 2 });
    }
  }
  const grid = new Map<number, number[]>();
  segs.forEach((sg, i) => {
    const m = GRID_NEAR + sg.hw + 0.5;
    const x0 = Math.floor((Math.min(sg.ax, sg.bx) - m) / GRID_CELL), x1 = Math.floor((Math.max(sg.ax, sg.bx) + m) / GRID_CELL);
    const z0 = Math.floor((Math.min(sg.az, sg.bz) - m) / GRID_CELL), z1 = Math.floor((Math.max(sg.az, sg.bz) + m) / GRID_CELL);
    for (let cx = x0; cx <= x1; cx++) {
      for (let cz = z0; cz <= z1; cz++) {
        const k = cellKey(cx, cz);
        const l = grid.get(k);
        if (l) l.push(i);
        else grid.set(k, [i]);
      }
    }
  });
  segData = segs;
  segGrid = grid;
}

function segDist(sg: { ax: number; az: number; bx: number; bz: number; hw: number }, x: number, z: number): number {
  const dx = sg.bx - sg.ax, dz = sg.bz - sg.az;
  const l2 = dx * dx + dz * dz || 1;
  let t = ((x - sg.ax) * dx + (z - sg.az) * dz) / l2;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const ex = sg.ax + dx * t - x, ez = sg.az + dz * t - z;
  return Math.hypot(ex, ez) - sg.hw;
}

/**
 * Make every road run dead straight through a bridge: points of a road within `flat` metres (measured along the road) of the
 * bridge centre are pulled onto the axis (tangent (tx, tz)); beyond that the road leaves on a smooth Hermite curve that ends on its old path with its
 * old heading `fade` metres further on, and any road that starts or ends on the moved stretch (a junction) follows it.
 * The centre point itself stays where it is (the deck is built on it).
 */
export function straightenRoads(cx: number, cz: number, tx: number, tz: number, flat: number, fade: number): void {
  // find the one road (and the vertex on it) that carries this bridge; only the stretch of THAT road, measured along the road itself, is touched,
  // so another part of the road that happens to pass close by (a hairpin, a loop) is never dragged
  let best: Road | null = null, bi = -1, bd = 1e9;
  for (const rd of ROADS) {
    for (let i = 0; i < rd.pts.length; i++) {
      const d = Math.hypot(rd.pts[i][0] - cx, rd.pts[i][1] - cz);
      if (d < bd) { bd = d; best = rd; bi = i; }
    }
  }
  if (!best || bd > 4) return;
  const pts = best.pts, n = pts.length;
  const orig = pts.map((p) => [p[0], p[1]] as V2);
  for (const dir of [1, -1]) {
    let arc = 0;
    const chain: { i: number; arc: number }[] = [];
    for (let k = dir === 1 ? 0 : 1; k < n; k++) {
      let i = bi + dir * k;
      if (best.closed) i = ((i % n) + n) % n; else if (i < 0 || i >= n) break;
      if (k > 0) {
        const j = best.closed ? (((bi + dir * (k - 1)) % n) + n) % n : bi + dir * (k - 1);
        arc += Math.hypot(orig[i][0] - orig[j][0], orig[i][1] - orig[j][1]);
      }
      if (arc > flat + fade + 3) break;
      chain.push({ i, arc });
      if (arc > flat) continue;
      // dead straight over the deck, the ramps and a little beyond
      const dx = orig[i][0] - cx, dz = orig[i][1] - cz;
      pts[i][0] = cx + tx * (dx * tx + dz * tz);
      pts[i][1] = cz + tz * (dx * tx + dz * tz);
    }
    // from the end of the straight part the road leaves on a smooth curve (a cubic Hermite spline: it starts along the bridge axis and
    // arrives at the old road with the old road's own heading), so there is no kink where the straight and the bent road meet
    let m0 = -1, m1 = -1;
    chain.forEach((c, m) => { if (c.arc <= flat) m0 = m; if (c.arc <= flat + fade) m1 = m; });
    if (m0 < 0 || m1 - m0 < 3 || m1 + 1 >= chain.length) continue;
    const P0 = pts[chain[m0].i], P1 = orig[chain[m1].i];
    const rx = orig[chain[m0 + 1].i][0] - orig[chain[m0].i][0], rz = orig[chain[m0 + 1].i][1] - orig[chain[m0].i][1];
    const sg = rx * tx + rz * tz >= 0 ? 1 : -1;
    const T0 = [tx * sg, tz * sg];
    let t1x = orig[chain[m1 + 1].i][0] - orig[chain[m1 - 1].i][0], t1z = orig[chain[m1 + 1].i][1] - orig[chain[m1 - 1].i][1];
    const tl = Math.hypot(t1x, t1z) || 1;
    t1x /= tl; t1z /= tl;
    const L = Math.hypot(P1[0] - P0[0], P1[1] - P0[1]);
    const span = chain[m1].arc - chain[m0].arc || 1;
    for (let m = m0 + 1; m < m1; m++) {
      const u = (chain[m].arc - chain[m0].arc) / span;
      const u2 = u * u, u3 = u2 * u;
      const h00 = 2 * u3 - 3 * u2 + 1, h10 = u3 - 2 * u2 + u, h01 = -2 * u3 + 3 * u2, h11 = u3 - u2;
      const q = pts[chain[m].i];
      q[0] = h00 * P0[0] + h10 * L * T0[0] + h01 * P1[0] + h11 * L * t1x;
      q[1] = h00 * P0[1] + h10 * L * T0[1] + h01 * P1[1] + h11 * L * t1z;
    }
  }
  // roads that begin or end on the stretch just moved (a junction, a spur's end) follow it, so no stub or gap is left behind
  for (const rd of ROADS) {
    if (rd === best || rd.closed || rd.pts.length < 3) continue;
    for (const end of [0, 1]) {
      const m = rd.pts.length;
      const e = end === 0 ? 0 : m - 1;
      let bj = -1, bdd = 3.5;
      for (let j = 0; j < n; j++) {
        const dd = Math.hypot(orig[j][0] - rd.pts[e][0], orig[j][1] - rd.pts[e][1]);
        if (dd < bdd) { bdd = dd; bj = j; }
      }
      if (bj < 0) continue;
      const dx = pts[bj][0] - orig[bj][0], dz = pts[bj][1] - orig[bj][1];
      if (Math.hypot(dx, dz) < 0.02) continue;
      const snap = rd.pts.map((p) => [p[0], p[1]] as V2);
      let arc = 0;
      for (let k = 0; k < m; k++) {
        const i = end === 0 ? k : m - 1 - k;
        if (k > 0) { const j = end === 0 ? k - 1 : m - k; arc += Math.hypot(snap[i][0] - snap[j][0], snap[i][1] - snap[j][1]); }
        if (arc > 14) break;
        const k2 = 1 - arc / 14;
        const w = k2 * k2 * (3 - 2 * k2);
        rd.pts[i][0] = snap[i][0] + dx * w;
        rd.pts[i][1] = snap[i][1] + dz * w;
      }
    }
  }
  segGrid = null;
  segData = null;
}

/** shortest distance from (x, z) to the edge of any road (negative inside the road surface) */
export function roadClearance(x: number, z: number): number {
  if (!segGrid || !segData) buildSegGrid();
  const segs = segData!;
  let best = 1e9;
  const list = segGrid!.get(cellKey(Math.floor(x / GRID_CELL), Math.floor(z / GRID_CELL)));
  if (list) {
    for (let k = 0; k < list.length; k++) {
      const d = segDist(segs[list[k]], x, z);
      if (d < best) best = d;
    }
    if (best <= GRID_NEAR) return best;
  }
  best = 1e9;
  for (let i = 0; i < segs.length; i++) {
    const d = segDist(segs[i], x, z);
    if (d < best) best = d;
  }
  return best;
}

/** the nearest road edge to (x, z) with that road's direction of travel and width (used to find where the river crosses a road) */
export function roadNearest(x: number, z: number): { d: number; tx: number; tz: number; w: number; px: number; pz: number } {
  if (!segGrid || !segData) buildSegGrid();
  const segs = segData!;
  let best = 1e9, bi = 0;
  for (let i = 0; i < segs.length; i++) {
    const d = segDist(segs[i], x, z);
    if (d < best) { best = d; bi = i; }
  }
  const sg = segs[bi];
  const l = Math.hypot(sg.bx - sg.ax, sg.bz - sg.az) || 1;
  const dx = sg.bx - sg.ax, dz = sg.bz - sg.az;
  let t = ((x - sg.ax) * dx + (z - sg.az) * dz) / (dx * dx + dz * dz || 1);
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return { d: best, tx: dx / l, tz: dz / l, w: sg.hw * 2, px: sg.ax + dx * t, pz: sg.az + dz * t };
}

/** where the buggy is: x / z on the island (north = -z) and heading h (radians; forward = (sin h, cos h)) */
export interface WorldPose {
  x: number;
  z: number;
  h: number;
  speed: number;
}
