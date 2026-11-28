/**
 * Tiny procedural mesh kit for the About world: soft toy-like primitives (rounded boxes, spheres,
 * cylinders, cones, rings, tori) plus a MeshBuilder that bakes many placed parts into a few big meshes.
 * Everything is smooth-shaded and Y-up. No dependencies.
 */
import { multiply, type Mat4, type Vec3 } from "../../shobot/engine/math";

export interface MeshData {
  pos: number[];
  nor: number[];
  idx: number[];
}

const empty = (): MeshData => ({ pos: [], nor: [], idx: [] });

/** Box with rounded edges, centred on the origin. `sx, sy, sz` are full sizes, `r` the corner radius. */
export function roundedBox(sx: number, sy: number, sz: number, r: number, m = 3): MeshData {
  const h: Vec3 = [sx / 2, sy / 2, sz / 2];
  r = Math.min(r, h[0] - 0.001, h[1] - 0.001, h[2] - 0.001);
  const inner: Vec3 = [h[0] - r, h[1] - r, h[2] - r];
  const out = empty();
  // grid coordinates along one axis, as an offset relative to the half extent
  const coords = (hh: number, inn: number): number[] => {
    const c: number[] = [];
    for (let k = m; k >= 0; k--) c.push(-(inn + r * Math.tan(((k / m) * Math.PI) / 4)));
    for (let k = 0; k <= m; k++) c.push(inn + r * Math.tan(((k / m) * Math.PI) / 4));
    return c.map((v) => Math.max(-hh, Math.min(hh, v)));
  };
  const cx = coords(h[0], inner[0]);
  const cy = coords(h[1], inner[1]);
  const cz = coords(h[2], inner[2]);
  const faces: { ax: 0 | 1 | 2; sign: 1 | -1 }[] = [
    { ax: 0, sign: 1 }, { ax: 0, sign: -1 }, { ax: 1, sign: 1 }, { ax: 1, sign: -1 }, { ax: 2, sign: 1 }, { ax: 2, sign: -1 },
  ];
  const lists = [cx, cy, cz];
  for (const f of faces) {
    const a1 = ((f.ax + 1) % 3) as 0 | 1 | 2;
    const a2 = ((f.ax + 2) % 3) as 0 | 1 | 2;
    const l1 = lists[a1];
    const l2 = lists[a2];
    const base = out.pos.length / 3;
    for (let i = 0; i < l1.length; i++) {
      for (let j = 0; j < l2.length; j++) {
        const p: Vec3 = [0, 0, 0];
        p[f.ax] = f.sign * h[f.ax];
        p[a1] = l1[i];
        p[a2] = l2[j];
        const q: Vec3 = [
          Math.max(-inner[0], Math.min(inner[0], p[0])),
          Math.max(-inner[1], Math.min(inner[1], p[1])),
          Math.max(-inner[2], Math.min(inner[2], p[2])),
        ];
        let nx = p[0] - q[0];
        let ny = p[1] - q[1];
        let nz = p[2] - q[2];
        const len = Math.hypot(nx, ny, nz) || 1;
        nx /= len; ny /= len; nz /= len;
        out.pos.push(q[0] + nx * r, q[1] + ny * r, q[2] + nz * r);
        out.nor.push(nx, ny, nz);
      }
    }
    const w = l2.length;
    // winding so the face points outwards
    const flip = (f.sign > 0) !== (f.ax === 1);
    for (let i = 0; i < l1.length - 1; i++) {
      for (let j = 0; j < w - 1; j++) {
        const a = base + i * w + j;
        const b = a + 1;
        const c = a + w;
        const d = c + 1;
        if (flip) out.idx.push(a, c, b, b, c, d);
        else out.idx.push(a, b, c, b, d, c);
      }
    }
  }
  fixWinding(out);
  return out;
}

/** Make sure each triangle's winding matches its (averaged) vertex normals. */
export function fixWinding(m: MeshData) {
  const { pos, nor, idx } = m;
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
    const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
    const fx = uy * vz - uz * vy, fy = uz * vx - ux * vz, fz = ux * vy - uy * vx;
    const nx = nor[a] + nor[b] + nor[c], ny = nor[a + 1] + nor[b + 1] + nor[c + 1], nz = nor[a + 2] + nor[b + 2] + nor[c + 2];
    if (fx * nx + fy * ny + fz * nz < 0) {
      const tmp = idx[t + 1];
      idx[t + 1] = idx[t + 2];
      idx[t + 2] = tmp;
    }
  }
}

export function sphere(r: number, seg = 16, rings = 10): MeshData {
  const o = empty();
  for (let y = 0; y <= rings; y++) {
    const v = y / rings;
    const phi = v * Math.PI;
    for (let x = 0; x <= seg; x++) {
      const th = (x / seg) * Math.PI * 2;
      const nx = Math.sin(phi) * Math.cos(th);
      const ny = Math.cos(phi);
      const nz = Math.sin(phi) * Math.sin(th);
      o.pos.push(nx * r, ny * r, nz * r);
      o.nor.push(nx, ny, nz);
    }
  }
  for (let y = 0; y < rings; y++) {
    for (let x = 0; x < seg; x++) {
      const a = y * (seg + 1) + x;
      const b = a + seg + 1;
      o.idx.push(a, a + 1, b, a + 1, b + 1, b);
    }
  }
  fixWinding(o);
  return o;
}

/** Cylinder / cone centred on the origin along Y. rTop = 0 gives a cone. */
export function cylinder(rTop: number, rBot: number, h: number, seg = 18, caps = true): MeshData {
  const o = empty();
  const slope = (rBot - rTop) / h;
  const nl = Math.hypot(1, slope);
  for (let i = 0; i <= seg; i++) {
    const th = (i / seg) * Math.PI * 2;
    const c = Math.cos(th);
    const s = Math.sin(th);
    o.pos.push(c * rTop, h / 2, s * rTop, c * rBot, -h / 2, s * rBot);
    o.nor.push(c / nl, slope / nl, s / nl, c / nl, slope / nl, s / nl);
  }
  for (let i = 0; i < seg; i++) {
    const a = i * 2;
    o.idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  const cap = (y: number, r: number, ny: number) => {
    if (r <= 0) return;
    const base = o.pos.length / 3;
    o.pos.push(0, y, 0);
    o.nor.push(0, ny, 0);
    for (let i = 0; i <= seg; i++) {
      const th = (i / seg) * Math.PI * 2;
      o.pos.push(Math.cos(th) * r, y, Math.sin(th) * r);
      o.nor.push(0, ny, 0);
    }
    for (let i = 0; i < seg; i++) o.idx.push(base, base + 1 + i, base + 2 + i);
  };
  if (caps) {
    cap(h / 2, rTop, 1);
    cap(-h / 2, rBot, -1);
  }
  fixWinding(o);
  return o;
}

/** Flat annulus on y = 0 facing up. */
export function ring(rIn: number, rOut: number, seg = 64): MeshData {
  const o = empty();
  for (let i = 0; i <= seg; i++) {
    const th = (i / seg) * Math.PI * 2;
    const c = Math.cos(th);
    const s = Math.sin(th);
    o.pos.push(c * rIn, 0, s * rIn, c * rOut, 0, s * rOut);
    o.nor.push(0, 1, 0, 0, 1, 0);
  }
  for (let i = 0; i < seg; i++) {
    const a = i * 2;
    o.idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
  }
  fixWinding(o);
  return o;
}

/**
 * Surface of revolution around Y: `profile` is a list of (radius, height) points walking outwards.
 * Normals follow the profile slope, so beaches and seabeds shade smoothly.
 */
export function lathe(profile: [number, number][], seg = 96): MeshData {
  const o = empty();
  const n = profile.length;
  const nr: number[] = [];
  const ny: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = profile[Math.max(0, i - 1)];
    const b = profile[Math.min(n - 1, i + 1)];
    const tr = b[0] - a[0];
    const ty = b[1] - a[1];
    const l = Math.hypot(tr, ty) || 1;
    nr.push(-ty / l);
    ny.push(tr / l);
  }
  for (let j = 0; j <= seg; j++) {
    const th = (j / seg) * Math.PI * 2;
    const c = Math.cos(th);
    const s = Math.sin(th);
    for (let i = 0; i < n; i++) {
      o.pos.push(c * profile[i][0], profile[i][1], s * profile[i][0]);
      o.nor.push(c * nr[i], ny[i], s * nr[i]);
    }
  }
  for (let j = 0; j < seg; j++) {
    for (let i = 0; i < n - 1; i++) {
      const a = j * n + i;
      const b = a + n;
      o.idx.push(a, a + 1, b, a + 1, b + 1, b);
    }
  }
  fixWinding(o);
  return o;
}

export function disc(r: number, seg = 40): MeshData {
  return ring(0, r, seg);
}

export function torus(R: number, r: number, seg = 24, side = 10): MeshData {
  const o = empty();
  for (let i = 0; i <= seg; i++) {
    const u = (i / seg) * Math.PI * 2;
    for (let j = 0; j <= side; j++) {
      const v = (j / side) * Math.PI * 2;
      const nx = Math.cos(v) * Math.cos(u);
      const ny = Math.sin(v);
      const nz = Math.cos(v) * Math.sin(u);
      o.pos.push((R + Math.cos(v) * r) * Math.cos(u), Math.sin(v) * r, (R + Math.cos(v) * r) * Math.sin(u));
      o.nor.push(nx, ny, nz);
    }
  }
  for (let i = 0; i < seg; i++) {
    for (let j = 0; j < side; j++) {
      const a = i * (side + 1) + j;
      const b = a + side + 1;
      o.idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }
  fixWinding(o);
  return o;
}

/** A flat rounded "flag / pennant" quad is not needed; a double-sided plane facing +Z is. */
export function plane(w: number, h: number): MeshData {
  const x = w / 2, y = h / 2;
  return {
    pos: [-x, -y, 0, x, -y, 0, x, y, 0, -x, y, 0],
    nor: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1],
    idx: [0, 1, 2, 0, 2, 3],
  };
}

// -- builder ---------------------------------------------------------------------------------------------------

/** Apply a 4x4 (column-major) matrix to a mesh, producing a new one (normals use the rotation part). */
export function transformMesh(src: MeshData, m: Mat4): MeshData {
  const o: MeshData = { pos: [], nor: [], idx: src.idx.slice() };
  // inverse-transpose of the upper 3x3 for normals (handles non-uniform scale)
  const a = m[0], b = m[4], c = m[8], d = m[1], e = m[5], f = m[9], g = m[2], h = m[6], i = m[10];
  const A = e * i - f * h, B = f * g - d * i, Cc = d * h - e * g;
  const det = a * A + b * B + c * Cc || 1;
  const n00 = A / det, n01 = B / det, n02 = Cc / det;
  const n10 = (c * h - b * i) / det, n11 = (a * i - c * g) / det, n12 = (b * g - a * h) / det;
  const n20 = (b * f - c * e) / det, n21 = (c * d - a * f) / det, n22 = (a * e - b * d) / det;
  for (let k = 0; k < src.pos.length; k += 3) {
    const x = src.pos[k], y = src.pos[k + 1], z = src.pos[k + 2];
    o.pos.push(m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]);
    const nx = src.nor[k], ny = src.nor[k + 1], nz = src.nor[k + 2];
    // n' = inverse-transpose(M) * n
    let tx = n00 * nx + n01 * ny + n02 * nz;
    let ty = n10 * nx + n11 * ny + n12 * nz;
    let tz = n20 * nx + n21 * ny + n22 * nz;
    const len = Math.hypot(tx, ty, tz) || 1;
    tx /= len; ty /= len; tz /= len;
    o.nor.push(tx, ty, tz);
  }
  if (det < 0) {
    for (let t = 0; t < o.idx.length; t += 3) {
      const tmp = o.idx[t + 1];
      o.idx[t + 1] = o.idx[t + 2];
      o.idx[t + 2] = tmp;
    }
  }
  return o;
}

export class MeshBuilder {
  private cur: MeshData = empty();
  readonly chunks: MeshData[] = [];

  add(mesh: MeshData, m?: Mat4) {
    const part = m ? transformMesh(mesh, m) : mesh;
    if (this.cur.pos.length / 3 + part.pos.length / 3 > 60000) this.flush();
    const base = this.cur.pos.length / 3;
    for (let i = 0; i < part.pos.length; i++) this.cur.pos.push(part.pos[i]);
    for (let i = 0; i < part.nor.length; i++) this.cur.nor.push(part.nor[i]);
    for (let i = 0; i < part.idx.length; i++) this.cur.idx.push(part.idx[i] + base);
  }

  flush() {
    if (this.cur.pos.length) this.chunks.push(this.cur);
    this.cur = empty();
  }

  done(): MeshData[] {
    this.flush();
    return this.chunks;
  }
}

/** column-major TRS with yaw only (plus uniform/axis scale) - enough for placing props on the ground. */
export function place(out: Mat4, x: number, y: number, z: number, yaw = 0, sx = 1, sy = sx, sz = sx): Mat4 {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  out.fill(0);
  out[0] = c * sx; out[2] = -s * sx;
  out[5] = sy;
  out[8] = s * sz; out[10] = c * sz;
  out[12] = x; out[13] = y; out[14] = z; out[15] = 1;
  return out;
}

export { multiply };
