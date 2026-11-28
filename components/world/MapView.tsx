"use client";

import React, { useEffect, useRef } from "react";
import { ISLAND_R, ROADS, ZONES, ZONE_R, zonePos, type WorldPose } from "./engine/layout";
import { Close } from "./icons";

/**
 * Minimap + full map (PUBG style). The small map follows the buggy (north is up); clicking it, or pressing M, opens
 * the whole island with every station. Clicking a station on the full map drives you there.
 * Everything is plain 2D canvas: the island is painted once into an off-screen bitmap and just blitted each frame.
 */

const WORLD_HALF = 126; // world units covered by the base bitmap on each side of the centre
const BASE_PX = 1600;
const MINI_SPAN = 74; // world units visible in the minimap
const STATIONS = ZONES.map((z) => ({ z, pos: zonePos(z) }));

export interface MapFeatures {
  trees: [number, number, number, number][];
  houses: [number, number, number][];
  ponds: { x: number; z: number; r: number }[];
}

let baseCache: HTMLCanvasElement | null = null;
let baseHasFeatures = false;

const rng = (seed: number) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

const buildBase = (feat: MapFeatures | null): HTMLCanvasElement => {
  if (baseCache && (baseHasFeatures || !feat)) return baseCache;
  const c = baseCache ?? document.createElement("canvas");
  c.width = c.height = BASE_PX;
  const g = c.getContext("2d");
  if (!g) return c;
  g.clearRect(0, 0, BASE_PX, BASE_PX);
  const s = BASE_PX / (WORLD_HALF * 2);
  const X = (x: number) => (x + WORLD_HALF) * s;
  const disc = (x: number, z: number, r: number, fill: string | CanvasGradient) => {
    g.beginPath();
    g.arc(X(x), X(z), r * s, 0, Math.PI * 2);
    g.fillStyle = fill;
    g.fill();
  };
  const C = BASE_PX / 2;
  // open sea: deep blue-teal fading to bright shallows around the island
  const sea = g.createRadialGradient(C, C, ISLAND_R * s * 0.9, C, C, BASE_PX * 0.74);
  sea.addColorStop(0, "#5fc3d6");
  sea.addColorStop(0.35, "#3d9fc4");
  sea.addColorStop(1, "#1f6f9e");
  g.fillStyle = sea;
  g.fillRect(0, 0, BASE_PX, BASE_PX);
  // gentle swell lines
  const rs = rng(7);
  g.strokeStyle = "rgba(255,255,255,.10)";
  g.lineWidth = 1.4;
  for (let i = 0; i < 260; i++) {
    const a = rs() * 6.283, d = (ISLAND_R + 8 + rs() * 40) * s, l = (2 + rs() * 5) * s;
    const x = C + Math.cos(a) * d, y = C + Math.sin(a) * d;
    g.beginPath();
    g.moveTo(x - l, y);
    g.quadraticCurveTo(x, y - l * 0.35, x + l, y);
    g.stroke();
  }
  // shallow water halo, sand, foam line
  const halo = g.createRadialGradient(C, C, (ISLAND_R - 2) * s, C, C, (ISLAND_R + 17) * s);
  halo.addColorStop(0, "rgba(160,235,230,.95)");
  halo.addColorStop(1, "rgba(160,235,230,0)");
  disc(0, 0, ISLAND_R + 17, halo);
  disc(0, 0, ISLAND_R + 6.4, "rgba(255,255,255,.7)");
  const sand = g.createRadialGradient(C, C, (ISLAND_R - 12) * s, C, C, (ISLAND_R + 5.4) * s);
  sand.addColorStop(0, "#d9c690");
  sand.addColorStop(0.6, "#ecdcae");
  sand.addColorStop(1, "#f6ecc9");
  disc(0, 0, ISLAND_R + 5.4, sand);
  // grass: base tone, then lots of soft mottling so it reads like a meadow from above
  disc(0, 0, ISLAND_R - 5.5, "#7fae5a");
  g.save();
  g.beginPath();
  g.arc(C, C, (ISLAND_R - 5.5) * s, 0, Math.PI * 2);
  g.clip();
  const rg = rng(11);
  for (let i = 0; i < 1500; i++) {
    const a = rg() * 6.283, d = Math.sqrt(rg()) * ISLAND_R;
    const x = Math.cos(a) * d, z = Math.sin(a) * d;
    const r = (2 + rg() * 7) * s;
    const t = rg();
    g.fillStyle = t < 0.4 ? "rgba(52,110,48,.10)" : t < 0.75 ? "rgba(170,210,110,.11)" : "rgba(210,200,110,.07)";
    g.beginPath();
    g.ellipse(X(x), X(z), r, r * (0.6 + rg() * 0.5), rg() * 3, 0, 6.283);
    g.fill();
  }
  // flower speckle
  for (let i = 0; i < 700; i++) {
    const a = rg() * 6.283, d = Math.sqrt(rg()) * (ISLAND_R - 8);
    g.fillStyle = ["rgba(255,236,120,.7)", "rgba(255,255,255,.65)", "rgba(240,150,190,.6)"][i % 3];
    g.fillRect(X(Math.cos(a) * d), X(Math.sin(a) * d), 1.6, 1.6);
  }
  g.restore();
  // ponds and the lake: muddy bank, then clear water with a lighter shallows ring
  for (const q of feat?.ponds ?? []) {
    disc(q.x, q.z, q.r * 1.12, "rgba(120,96,62,.75)");
    const wg = g.createRadialGradient(X(q.x), X(q.z), 0, X(q.x), X(q.z), q.r * s);
    wg.addColorStop(0, "#2f86b3");
    wg.addColorStop(0.7, "#4aa7c9");
    wg.addColorStop(1, "#8fd3d8");
    disc(q.x, q.z, q.r, wg);
  }
  // the winding roads: soft shadow, dark kerb, asphalt, then the dashed centre line
  g.lineCap = "round";
  g.lineJoin = "round";
  const trace = (pts: [number, number][], closed: boolean) => {
    g.beginPath();
    pts.forEach((p, i) => (i ? g.lineTo(X(p[0]), X(p[1])) : g.moveTo(X(p[0]), X(p[1]))));
    if (closed) g.closePath();
  };
  const pass = (w: number, col: string, dx = 0) => {
    g.strokeStyle = col;
    for (const r of ROADS) {
      g.lineWidth = (r.width + w) * s;
      g.save();
      g.translate(dx * s, dx * s);
      trace(r.pts, r.closed);
      g.stroke();
      g.restore();
    }
  };
  pass(1.8, "rgba(40,50,30,.28)", 0.5);
  pass(1.2, "#d9ceb4");
  pass(0.35, "#4d4b55");
  pass(-0.2, "#6b6872");
  g.setLineDash([1.8 * s, 1.8 * s]);
  g.strokeStyle = "#fff6e2";
  g.lineWidth = 0.28 * s;
  g.lineCap = "butt";
  for (const r of ROADS) {
    trace(r.pts, r.closed);
    g.stroke();
  }
  g.setLineDash([]);
  // trees: shadow first, then a lit canopy
  if (feat) {
    const cols: [string, string][] = [["#3e7a35", "#6aa84f"], ["#235a3a", "#3c8156"], ["#e08fb0", "#f6c3d6"], ["#5f9a3c", "#97c862"]];
    for (const t of feat.trees) {
      disc(t[0] + 0.8, t[1] + 0.9, t[2] * 0.95, "rgba(20,40,20,.30)");
    }
    for (const t of feat.trees) {
      const [dark, light] = cols[t[3]] ?? cols[0];
      disc(t[0], t[1], t[2] * 0.9, dark);
      disc(t[0] - t[2] * 0.2, t[1] - t[2] * 0.22, t[2] * 0.58, light);
    }
    // cottages: shadow, thatch roof with a ridge line
    for (const h of feat.houses) {
      g.save();
      g.translate(X(h[0]), X(h[1]));
      g.rotate(-h[2]);
      g.fillStyle = "rgba(20,30,10,.3)";
      g.fillRect(-3.3 * s + 0.6 * s, -2.4 * s + 0.7 * s, 6.6 * s, 4.8 * s);
      g.fillStyle = "#e9ddc2";
      g.fillRect(-3.3 * s, -2.4 * s, 6.6 * s, 4.8 * s);
      g.fillStyle = "#8c9a4e";
      g.fillRect(-3.1 * s, -2.2 * s, 6.2 * s, 4.4 * s);
      g.fillStyle = "#b9c077";
      g.fillRect(-3.1 * s, -2.2 * s, 6.2 * s, 1.6 * s);
      g.strokeStyle = "rgba(60,50,20,.55)";
      g.lineWidth = 0.25 * s;
      g.beginPath();
      g.moveTo(-3.1 * s, 0);
      g.lineTo(3.1 * s, 0);
      g.stroke();
      g.fillStyle = "#9a5a3c";
      g.fillRect(1.7 * s, -1.5 * s, 0.9 * s, 0.9 * s);
      g.restore();
    }
  }
  // start pad + station pads
  disc(0, 0, 6.5, "rgba(40,40,30,.2)");
  disc(0, 0, 6.2, "#ffe7b0");
  g.strokeStyle = "#fff8e6";
  g.lineWidth = 0.8 * s;
  g.beginPath();
  g.arc(X(0), X(0), 5.8 * s, 0, Math.PI * 2);
  g.stroke();
  for (const q of STATIONS) {
    disc(q.pos[0], q.pos[1], ZONE_R + 0.5, "rgba(40,40,30,.2)");
    disc(q.pos[0], q.pos[1], ZONE_R + 0.15, "#fff8ea");
    disc(q.pos[0], q.pos[1], ZONE_R - 0.4, q.z.color);
  }
  baseCache = c;
  baseHasFeatures = !!feat;
  return c;
};

/** the buggy seen from above (forward = up): olive body, roll cage, dark glass, four wheels, a soft headlight cone */
const drawCarIcon = (g: CanvasRenderingContext2D, r: number, dpr: number) => {
  const w = r * 0.78, l = r * 1.5;
  const rr = (x: number, y: number, ww: number, hh: number, rad: number) => {
    g.beginPath();
    g.moveTo(x + rad, y);
    g.arcTo(x + ww, y, x + ww, y + hh, rad);
    g.arcTo(x + ww, y + hh, x, y + hh, rad);
    g.arcTo(x, y + hh, x, y, rad);
    g.arcTo(x, y, x + ww, y, rad);
    g.closePath();
  };
  // headlight cone
  const cone = g.createLinearGradient(0, -l * 0.5, 0, -l * 2.1);
  cone.addColorStop(0, "rgba(255,240,170,.55)");
  cone.addColorStop(1, "rgba(255,240,170,0)");
  g.fillStyle = cone;
  g.beginPath();
  g.moveTo(-w * 0.5, -l * 0.5);
  g.lineTo(-w * 1.5, -l * 2.1);
  g.lineTo(w * 1.5, -l * 2.1);
  g.lineTo(w * 0.5, -l * 0.5);
  g.closePath();
  g.fill();
  // ground shadow + white halo so it pops on any terrain
  g.shadowColor = "rgba(0,0,0,.45)";
  g.shadowBlur = 5 * dpr;
  g.shadowOffsetY = 1.5 * dpr;
  g.fillStyle = "#fff";
  rr(-w * 0.5 - 2.2 * dpr, -l * 0.5 - 2.2 * dpr, w + 4.4 * dpr, l + 4.4 * dpr, w * 0.3);
  g.fill();
  g.shadowColor = "transparent";
  // wheels
  g.fillStyle = "#2b2824";
  for (const sx of [-1, 1]) for (const fz of [-0.3, 0.3]) {
    rr(sx * w * 0.46 - w * 0.13, fz * l - l * 0.12, w * 0.26, l * 0.24, w * 0.08);
    g.fill();
  }
  // body
  const body = g.createLinearGradient(-w / 2, 0, w / 2, 0);
  body.addColorStop(0, "#6f8a4c");
  body.addColorStop(0.5, "#9ab56b");
  body.addColorStop(1, "#6f8a4c");
  g.fillStyle = body;
  rr(-w * 0.42, -l * 0.5, w * 0.84, l, w * 0.26);
  g.fill();
  // rusty rear bumper and front bull bar
  g.fillStyle = "#b5693a";
  rr(-w * 0.42, l * 0.4, w * 0.84, l * 0.1, w * 0.05);
  g.fill();
  rr(-w * 0.45, -l * 0.5, w * 0.9, l * 0.08, w * 0.05);
  g.fill();
  // bonnet louvre + windscreen + cockpit (SHOBOT's teal head)
  g.fillStyle = "#5d7a3f";
  rr(-w * 0.18, -l * 0.4, w * 0.36, l * 0.2, w * 0.05);
  g.fill();
  g.fillStyle = "#26343a";
  rr(-w * 0.32, -l * 0.17, w * 0.64, l * 0.14, w * 0.06);
  g.fill();
  g.fillStyle = "#7fd0c0";
  rr(-w * 0.2, l * 0.0, w * 0.4, l * 0.2, w * 0.1);
  g.fill();
  // roll cage
  g.strokeStyle = "#c58a52";
  g.lineWidth = Math.max(1, 1.4 * dpr);
  g.beginPath();
  g.moveTo(-w * 0.36, -l * 0.15);
  g.lineTo(-w * 0.36, l * 0.3);
  g.moveTo(w * 0.36, -l * 0.15);
  g.lineTo(w * 0.36, l * 0.3);
  g.stroke();
  // headlights
  g.fillStyle = "#fff3b0";
  for (const sx of [-1, 1]) {
    g.beginPath();
    g.arc(sx * w * 0.28, -l * 0.46, w * 0.07, 0, 6.283);
    g.fill();
  }
  // taillights
  g.fillStyle = "#e0453a";
  for (const sx of [-1, 1]) g.fillRect(sx * w * 0.3 - w * 0.07, l * 0.46, w * 0.14, l * 0.04);
};

interface DrawOpts {
  size: number; // css px
  dpr: number;
  /** world units visible across the canvas */
  span: number;
  centre: { x: number; z: number };
  full: boolean;
  visited: boolean[];
  zone: number | null;
  time: number;
  hover: number;
}

function drawMap(g: CanvasRenderingContext2D, base: HTMLCanvasElement, pose: WorldPose, o: DrawOpts) {
  const px = o.size * o.dpr;
  const ppu = px / o.span; // canvas px per world unit
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.fillStyle = "#bfe8f7";
  g.fillRect(0, 0, px, px);
  // blit the visible window of the base bitmap
  const bs = BASE_PX / (WORLD_HALF * 2);
  const half = o.span / 2;
  const sx = (o.centre.x - half + WORLD_HALF) * bs;
  const sy = (o.centre.z - half + WORLD_HALF) * bs;
  g.imageSmoothingEnabled = true;
  g.drawImage(base, sx, sy, o.span * bs, o.span * bs, 0, 0, px, px);

  const toX = (x: number) => (x - o.centre.x + half) * ppu;
  const toY = (z: number) => (z - o.centre.z + half) * ppu;
  g.textAlign = "center";
  g.textBaseline = "middle";

  // stations
  const R = (o.full ? 15 : 8.5) * o.dpr;
  STATIONS.forEach((q, i) => {
    const x = toX(q.pos[0]);
    const y = toY(q.pos[1]);
    if (x < -R * 2 || y < -R * 2 || x > px + R * 2 || y > px + R * 2) return;
    if (o.zone === i || o.hover === i) {
      const pulse = 1 + 0.25 * Math.sin(o.time * 5);
      g.beginPath();
      g.arc(x, y, R * 1.55 * pulse, 0, Math.PI * 2);
      g.fillStyle = "rgba(255,255,255,.55)";
      g.fill();
    }
    g.beginPath();
    g.arc(x, y, R, 0, Math.PI * 2);
    g.fillStyle = q.z.color;
    g.fill();
    g.lineWidth = 2.4 * o.dpr;
    g.strokeStyle = "#fff";
    g.stroke();
    g.fillStyle = "#fff";
    g.font = `800 ${(o.full ? 14 : 10) * o.dpr}px ui-monospace, Menlo, monospace`;
    g.fillText(String(i + 1), x, y + 0.5 * o.dpr);
    if (o.visited[i]) {
      const bx = x + R * 0.78;
      const by = y - R * 0.78;
      g.beginPath();
      g.arc(bx, by, R * 0.46, 0, Math.PI * 2);
      g.fillStyle = "#2f9e63";
      g.fill();
      g.lineWidth = 1.5 * o.dpr;
      g.strokeStyle = "#fff";
      g.stroke();
      g.beginPath();
      g.moveTo(bx - R * 0.2, by);
      g.lineTo(bx - R * 0.04, by + R * 0.17);
      g.lineTo(bx + R * 0.22, by - R * 0.15);
      g.strokeStyle = "#fff";
      g.lineWidth = 1.6 * o.dpr;
      g.stroke();
    }
    if (o.full) {
      g.font = `700 ${11.5 * o.dpr}px ui-monospace, Menlo, monospace`;
      const label = q.z.name.toUpperCase();
      const w = g.measureText(label).width + 12 * o.dpr;
      const ly = y + R + 12 * o.dpr;
      g.fillStyle = "rgba(255,255,255,.9)";
      g.beginPath();
      g.roundRect?.(x - w / 2, ly - 9 * o.dpr, w, 18 * o.dpr, 9 * o.dpr);
      if (!g.roundRect) g.rect(x - w / 2, ly - 9 * o.dpr, w, 18 * o.dpr);
      g.fill();
      g.fillStyle = "#1c1917";
      g.fillText(label, x, ly + 0.5 * o.dpr);
    }
  });

  // start marker
  {
    const x = toX(0);
    const y = toY(0);
    if (x > -40 && y > -40 && x < px + 40 && y < px + 40) {
      g.font = `800 ${(o.full ? 11 : 8) * o.dpr}px ui-monospace, Menlo, monospace`;
      g.fillStyle = "#1c1917";
      const w = (o.full ? 46 : 32) * o.dpr;
      const h = (o.full ? 20 : 14) * o.dpr;
      g.beginPath();
      g.roundRect?.(x - w / 2, y - h / 2, w, h, h / 2);
      if (!g.roundRect) g.rect(x - w / 2, y - h / 2, w, h);
      g.fill();
      g.fillStyle = "#fff";
      g.fillText("START", x, y + 0.5 * o.dpr);
    }
  }

  // the buggy itself (heading h: forward = (sin h, cos h) with north = -z, so rotate by PI - h)
  {
    const x = toX(pose.x);
    const y = toY(pose.z);
    const r = (o.full ? 17 : 12) * o.dpr;
    g.save();
    g.translate(x, y);
    g.beginPath();
    g.arc(0, 0, r * 1.5 * (1 + 0.06 * Math.sin(o.time * 4)), 0, Math.PI * 2);
    g.fillStyle = "rgba(255,120,60,.2)";
    g.fill();
    g.rotate(Math.PI - pose.h);
    drawCarIcon(g, r, o.dpr);
    g.restore();
  }

  // north tag
  g.font = `800 ${(o.full ? 12 : 9) * o.dpr}px ui-monospace, Menlo, monospace`;
  g.fillStyle = "rgba(28,25,23,.7)";
  g.fillText("N", px / 2, (o.full ? 16 : 11) * o.dpr);
}

interface Props {
  getPose: () => WorldPose | null;
  visited: boolean[];
  zone: number | null;
  open: boolean;
  onOpen: () => void;
  onClose: () => void;
  onGo: (i: number) => void;
  getFeatures?: () => MapFeatures | null;
}

export function MapView({ getPose, visited, zone, open, onOpen, onClose, onGo, getFeatures }: Props) {
  const miniRef = useRef<HTMLCanvasElement>(null);
  const fullRef = useRef<HTMLCanvasElement>(null);
  const live = useRef({ visited, zone, open, hover: -1 });
  live.current.visited = visited;
  live.current.zone = zone;
  live.current.open = open;
  const getPoseRef = useRef(getPose);
  getPoseRef.current = getPose;
  const getFeaturesRef = useRef(getFeatures);
  getFeaturesRef.current = getFeatures;

  // one light loop (about 30 fps) draws whichever map is showing
  useEffect(() => {
    let raf = 0;
    let last = 0;
    let base = buildBase(null);
    const loop = (t: number) => {
      raf = requestAnimationFrame(loop);
      if (t - last < 33) return;
      last = t;
      const pose = getPoseRef.current();
      if (!pose) return;
      if (!baseHasFeatures) {
        const f = getFeaturesRef.current?.() ?? null;
        if (f) base = buildBase(f);
      }
      const L = live.current;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const mini = miniRef.current;
      if (mini && !L.open) {
        const css = mini.clientWidth || 160;
        const px = Math.round(css * dpr);
        if (mini.width !== px) mini.width = mini.height = px;
        const g = mini.getContext("2d");
        if (g) {
          // keep the view inside the island so the sea never fills the map
          const lim = WORLD_HALF - MINI_SPAN / 2;
          drawMap(g, base, pose, {
            size: css, dpr, span: MINI_SPAN,
            centre: { x: Math.max(-lim, Math.min(lim, pose.x)), z: Math.max(-lim, Math.min(lim, pose.z)) },
            full: false, visited: L.visited, zone: L.zone, time: t / 1000, hover: -1,
          });
        }
      }
      const full = fullRef.current;
      if (full && L.open) {
        const css = full.clientWidth || 600;
        const px = Math.round(css * dpr);
        if (full.width !== px) full.width = full.height = px;
        const g = full.getContext("2d");
        if (g) {
          drawMap(g, base, pose, {
            size: css, dpr, span: WORLD_HALF * 2 * 0.98,
            centre: { x: 0, z: 0 }, full: true, visited: L.visited, zone: L.zone, time: t / 1000, hover: L.hover,
          });
        }
      }
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  // Esc closes the full map
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const hit = (e: React.PointerEvent<HTMLCanvasElement>): number => {
    const el = e.currentTarget;
    const r = el.getBoundingClientRect();
    const span = WORLD_HALF * 2 * 0.98;
    const wx = ((e.clientX - r.left) / r.width - 0.5) * span;
    const wz = ((e.clientY - r.top) / r.height - 0.5) * span;
    let best = -1;
    let bd = (20 / r.width) * span; // 20 css px
    STATIONS.forEach((q, i) => {
      const d = Math.hypot(q.pos[0] - wx, q.pos[1] - wz);
      if (d < bd) {
        bd = d;
        best = i;
      }
    });
    return best;
  };

  return (
    <>
      <button type="button" className="aw-mini" onClick={onOpen} aria-label="Open the full map (M)" title="Full map (M)" hidden={open}>
        <canvas ref={miniRef} />
        <span className="aw-mini-tag">MAP · M</span>
      </button>

      {open && (
        <div className="aw-map" role="dialog" aria-label="Island map" onPointerDown={(e: React.PointerEvent<HTMLDivElement>) => e.target === e.currentTarget && onClose()}>
          <div className="aw-map-card">
            <div className="aw-map-head">
              <b>ISLAND MAP</b>
              <span>Click a station to drive there</span>
              <button type="button" className="aw-x aw-map-x" onClick={onClose} aria-label="Close map (M or Esc)">
                <Close size={15} />
              </button>
            </div>
            <canvas
              ref={fullRef}
              className="aw-map-canvas"
              onPointerMove={(e: React.PointerEvent<HTMLCanvasElement>) => {
                const i = hit(e);
                live.current.hover = i;
                e.currentTarget.style.cursor = i >= 0 ? "pointer" : "default";
              }}
              onPointerLeave={() => (live.current.hover = -1)}
              onPointerDown={(e: React.PointerEvent<HTMLCanvasElement>) => {
                const i = hit(e);
                if (i >= 0) {
                  onGo(i);
                  onClose();
                }
              }}
            />
            <div className="aw-map-legend">
              {ZONES.map((z, i) => (
                <button
                  key={z.id}
                  type="button"
                  onClick={() => {
                    onGo(i);
                    onClose();
                  }}
                  style={{ ["--c" as string]: z.color }}
                >
                  <i>{i + 1}</i>
                  {z.name}
                  {visited[i] && <em>✓</em>}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
