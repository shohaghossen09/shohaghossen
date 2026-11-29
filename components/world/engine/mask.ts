/**
 * The painted island map. One small 2D canvas, painted once at start-up, answers two questions for the whole world:
 *   R  = may grass grow here?   (0 on roads, station pads, ramps, ponds, beach)
 *   G  = how many wild flowers? (soft meadow patches)
 * The GPU reads it to place the grass blades, and the physics reads the same pixels to know how slippery the ground is.
 */
import { ISLAND_R, ROADS, ZONE_R, roadClearance, type V2 } from "./layout";

export const MASK_SIZE = 1024;
export const MASK_HALF = ISLAND_R + 6;

export interface MaskSpec {
  zones: V2[];
  /** closed outlines of the pond banks (already inflated) */
  pondShapes: V2[][];
  ramps: { x: number; z: number; yaw: number }[];
  /** flower meadows */
  patches: { x: number; z: number; r: number }[];
  /** paved plazas (no grass) */
  plazas?: { x: number; z: number; r: number }[];
  /** rivers: a centre line and a width (no grass in the water) */
  rivers?: { pts: V2[]; w: number; ws?: number[]; /** width of the dug-out channel (the ground is cut away there: blue channel) */ hole?: number[] }[];
}

export interface IslandMask {
  /** RGBA bytes for the GPU, or null when no 2D canvas exists (then only the physics side works) */
  data: Uint8Array | null;
  /** 0..1: how grassy the ground is at (x, z) */
  grassAt(x: number, z: number): number;
}

function blur(d: Uint8Array, size: number, rad: number) {
  const tmp = new Float32Array(size * size);
  const w = rad * 2 + 1;
  for (const ch of [0, 1]) {
    // horizontal
    for (let y = 0; y < size; y++) {
      let sum = 0;
      for (let k = -rad; k <= rad; k++) sum += d[(y * size + Math.min(size - 1, Math.max(0, k))) * 4 + ch];
      for (let x = 0; x < size; x++) {
        tmp[y * size + x] = sum / w;
        const add = Math.min(size - 1, x + rad + 1);
        const sub = Math.max(0, x - rad);
        sum += d[(y * size + add) * 4 + ch] - d[(y * size + sub) * 4 + ch];
      }
    }
    // vertical
    for (let x = 0; x < size; x++) {
      let sum = 0;
      for (let k = -rad; k <= rad; k++) sum += tmp[Math.min(size - 1, Math.max(0, k)) * size + x];
      for (let y = 0; y < size; y++) {
        d[(y * size + x) * 4 + ch] = Math.round(sum / w);
        const add = Math.min(size - 1, y + rad + 1);
        const sub = Math.max(0, y - rad);
        sum += tmp[add * size + x] - tmp[sub * size + x];
      }
    }
  }
}

export function paintMask(spec: MaskSpec): IslandMask {
  const S = MASK_SIZE / (MASK_HALF * 2);
  const turfR = ISLAND_R - 3.4;
  const analytic = (x: number, z: number) => (Math.hypot(x, z) > turfR - 1.4 ? 0 : roadClearance(x, z) > 0.6 ? 1 : 0);
  if (typeof document === "undefined") return { data: null, grassAt: analytic };
  const cv = document.createElement("canvas");
  cv.width = cv.height = MASK_SIZE;
  const g = cv.getContext("2d");
  if (!g) return { data: null, grassAt: analytic };
  g.setTransform(S, 0, 0, S, MASK_HALF * S, MASK_HALF * S);
  g.fillStyle = "rgb(255,0,0)";
  g.fillRect(-MASK_HALF, -MASK_HALF, MASK_HALF * 2, MASK_HALF * 2);
  // wild-flower meadows
  for (const p of spec.patches) {
    const gr = g.createRadialGradient(p.x, p.z, 0, p.x, p.z, p.r);
    gr.addColorStop(0, "rgba(255,255,0,0.95)");
    gr.addColorStop(0.6, "rgba(255,255,0,0.55)");
    gr.addColorStop(1, "rgba(255,255,0,0)");
    g.fillStyle = gr;
    g.beginPath();
    g.arc(p.x, p.z, p.r, 0, Math.PI * 2);
    g.fill();
  }
  // everything below is bare ground
  g.fillStyle = "rgb(0,0,0)";
  g.strokeStyle = "rgb(0,0,0)";
  g.lineCap = "round";
  g.lineJoin = "round";
  for (const r of ROADS) {
    g.lineWidth = r.width + 1.5;
    g.beginPath();
    r.pts.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])));
    if (r.closed) g.closePath();
    g.stroke();
  }
  const disc = (x: number, z: number, r: number) => {
    g.beginPath();
    g.arc(x, z, r, 0, Math.PI * 2);
    g.fill();
  };
  disc(0, 0, 7);
  for (const q of spec.plazas ?? []) disc(q.x, q.z, q.r);
  for (const rv of spec.rivers ?? []) {
    if (rv.ws) {
      // a width for every point: the river widens towards the sea
      g.lineCap = "round";
      g.lineJoin = "round";
      for (let i = 0; i < rv.pts.length - 1; i++) {
        g.lineWidth = Math.max(rv.ws[i], rv.ws[i + 1]);
        g.beginPath();
        g.moveTo(rv.pts[i][0], rv.pts[i][1]);
        g.lineTo(rv.pts[i + 1][0], rv.pts[i + 1][1]);
        g.stroke();
      }
      continue;
    }
    g.lineWidth = rv.w;
    g.beginPath();
    rv.pts.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])));
    g.stroke();
  }
  // the dug channel: the blue channel marks where the ground is cut away (the turf shader discards there)
  g.strokeStyle = "rgb(0,0,255)";
  for (const rv of spec.rivers ?? []) {
    if (!rv.hole) continue;
    g.lineCap = "butt";
    for (let i = 0; i < rv.pts.length - 1; i++) {
      const w = Math.min(rv.hole[i], rv.hole[i + 1]);
      if (w < 0.1) continue;
      g.lineWidth = w;
      g.beginPath();
      g.moveTo(rv.pts[i][0], rv.pts[i][1]);
      g.lineTo(rv.pts[i + 1][0], rv.pts[i + 1][1]);
      g.stroke();
    }
    // round the joints without growing the channel
    g.fillStyle = "rgb(0,0,255)";
    for (let i = 1; i < rv.pts.length - 1; i++) {
      const w = Math.min(rv.hole[i], rv.hole[i + 1], rv.hole[i - 1]);
      if (w < 0.1) continue;
      g.beginPath();
      g.arc(rv.pts[i][0], rv.pts[i][1], w / 2, 0, Math.PI * 2);
      g.fill();
    }
  }
  g.strokeStyle = "rgb(0,0,0)";
  g.fillStyle = "rgb(0,0,0)";
  for (const z of spec.zones) disc(z[0], z[1], ZONE_R + 0.6);
  for (const q of spec.ramps) {
    g.save();
    g.transform(Math.cos(q.yaw), -Math.sin(q.yaw), Math.sin(q.yaw), Math.cos(q.yaw), q.x, q.z);
    g.fillRect(-3.1, -3.7, 6.2, 7.4);
    g.restore();
  }
  for (const poly of spec.pondShapes) {
    g.beginPath();
    poly.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])));
    g.closePath();
    g.fill();
  }
  // outside the turf
  g.beginPath();
  g.rect(-MASK_HALF - 1, -MASK_HALF - 1, MASK_HALF * 2 + 2, MASK_HALF * 2 + 2);
  g.arc(0, 0, turfR - 1.4, 0, Math.PI * 2, true);
  g.fill("evenodd");
  g.setTransform(1, 0, 0, 1, 0, 0);
  const img = g.getImageData(0, 0, MASK_SIZE, MASK_SIZE);
  const data = new Uint8Array(img.data.buffer.slice(0));
  blur(data, MASK_SIZE, 2);
  return {
    data,
    grassAt: (x, z) => {
      const ix = Math.floor((x + MASK_HALF) * S);
      const iy = Math.floor((z + MASK_HALF) * S);
      if (ix < 0 || iy < 0 || ix >= MASK_SIZE || iy >= MASK_SIZE) return 0;
      return data[(iy * MASK_SIZE + ix) * 4] / 255;
    },
  };
}
