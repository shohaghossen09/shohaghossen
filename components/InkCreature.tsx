"use client";

import React, { useEffect, useId, useRef, useState } from "react";
import { usePathname } from "next/navigation";

/**
 * A liquid ink creature that swims after the cursor, over the whole site (everything except the /about game).
 *
 * Wherever its body passes, the page underneath is turned to negative: text goes white, cards go dark, the 3D character on the home page
 * turns into a grey x-ray "skeleton", and the ground becomes flowing coloured water. All of it is real page content, not a copy: a fixed
 * box follows the creature, and inside it
 *   - layer A has `backdrop-filter: invert(1) grayscale() contrast()` (that negative + x-ray look of whatever is behind it), plus the eye;
 *   - layer B is a small canvas of rolling water bands, composited with `mix-blend-mode: screen`, so dark pixels fill with colour while the
 *     white text and the skeleton stay bright.
 * Both layers are clipped by the same SVG clip-path: a chain of circles (follow-the-leader body with a travelling swimming wave), three
 * drops that trail it, and a wake of puddles that swell and sink behind the head like ripples. Only a few attribute writes and one small
 * canvas per frame; the box is ~900x700, not the whole viewport, so the backdrop filter stays cheap.
 *
 * Everything is pointer-events: none. Off for prefers-reduced-motion, for print, on /about, and where backdrop-filter does not exist.
 */

const SEG = 12; // joints in the body
const SUB = 3; // circles drawn between two joints (smooths the outline)
const NCIRC = (SEG - 1) * SUB + 1;
const DROPS = 3;
const PUD = 9; // wake puddles
const TOTAL = NCIRC + DROPS + PUD;
const BW = 900; // size of the box that follows the creature
const BH = 700;
const CW = 225; // water canvas resolution (shown at BW x BH, blurred)
const CH = 175;

const smooth = (x: number) => {
  const t = Math.max(0, Math.min(1, x));
  return t * t * (3 - 2 * t);
};

export const InkCreature: React.FC = () => {
  const path = usePathname();
  const rawId = useId();
  const id = "ink" + rawId.replace(/[^a-zA-Z0-9]/g, "");
  const [enabled, setEnabled] = useState(false);
  const boxA = useRef<HTMLDivElement | null>(null);
  const boxB = useRef<HTMLDivElement | null>(null);
  const waterRef = useRef<HTMLCanvasElement | null>(null);
  const eyeRef = useRef<HTMLDivElement | null>(null);
  const circRef = useRef<(SVGCircleElement | null)[]>([]);

  const onGame = !!path && path.startsWith("/about");

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const supported = typeof CSS !== "undefined" && !!CSS.supports && (CSS.supports("backdrop-filter", "invert(1)") || CSS.supports("-webkit-backdrop-filter", "invert(1)"));
    const upd = () => setEnabled(supported && !mq.matches);
    upd();
    mq.addEventListener?.("change", upd);
    return () => mq.removeEventListener?.("change", upd);
  }, []);

  const active = enabled && !onGame;

  useEffect(() => {
    if (!active) return;
    const A = boxA.current, B = boxB.current;
    if (!A || !B) return;
    const water = waterRef.current;
    const wctx = water ? water.getContext("2d") : null;
    if (water) { water.width = CW; water.height = CH; }

    const vw = () => window.innerWidth, vh = () => window.innerHeight;
    // body joints, the pointer, the drops and the puddles
    const px = new Float32Array(SEG), py = new Float32Array(SEG);
    const jx = new Float32Array(SEG), jy = new Float32Array(SEG), radii = new Float32Array(SEG);
    const dx = new Float32Array(DROPS), dy = new Float32Array(DROPS);
    const pX = new Float32Array(PUD), pY = new Float32Array(PUD), pVx = new Float32Array(PUD), pVy = new Float32Array(PUD);
    const pAge = new Float32Array(PUD).fill(9), pLife = new Float32Array(PUD).fill(1), pR = new Float32Array(PUD);
    const ptr = { x: vw() * 0.4, y: vh() * 0.45, last: -10, has: false };
    for (let i = 0; i < SEG; i++) { px[i] = ptr.x - i * 14; py[i] = ptr.y; }
    for (let j = 0; j < DROPS; j++) { dx[j] = ptr.x - 60 - j * 30; dy[j] = ptr.y; }
    let hx = ptr.x, hy = ptr.y, hvx = 0, hvy = 0, heading = 0;
    let t = 0, last = performance.now(), raf = 0, visible = true, spawn = 0, pi = 0;

    const onMove = (e: PointerEvent) => { ptr.x = e.clientX; ptr.y = e.clientY; ptr.last = t; ptr.has = true; };
    const onVis = () => { visible = !document.hidden; last = performance.now(); };
    window.addEventListener("pointermove", onMove, { passive: true });
    document.addEventListener("visibilitychange", onVis);

    const circles = circRef.current;
    const setC = (n: number, x: number, y: number, r: number) => {
      const c = circles[n];
      if (c) { c.setAttribute("cx", x.toFixed(1)); c.setAttribute("cy", y.toFixed(1)); c.setAttribute("r", Math.max(0, r).toFixed(1)); }
    };

    // water: rolling bands of colour with dark troughs (that is where the ink still shows), plus a few drifting light pools
    const COLS: [number, number, number][] = [[255, 90, 40], [255, 30, 120], [60, 110, 255], [255, 190, 50], [150, 60, 255], [30, 200, 255], [40, 230, 150]];
    const drawWater = (tt: number, rich: number, ox: number, oy: number) => {
      if (!wctx) return;
      wctx.globalCompositeOperation = "source-over";
      wctx.fillStyle = "#000";
      wctx.fillRect(0, 0, CW, CH);
      wctx.globalCompositeOperation = "lighter";
      // the bands are anchored to the page (ox, oy = box origin), so the colour flows past the creature instead of riding with it
      const wx = ox / 4, wy = oy / 4;
      for (let b = 0; b < 8; b++) {
        const c = COLS[b % COLS.length];
        const base = ((b * 24 + wy * 0.6) % (CH + 60) + (CH + 60)) % (CH + 60) - 30;
        const amp = 10 + 6 * Math.sin(tt * 0.5 + b);
        const k1 = 0.045 + b * 0.004, k2 = 0.11 + b * 0.006;
        wctx.beginPath();
        wctx.moveTo(0, CH);
        for (let x = 0; x <= CW; x += 5) {
          const y = base + amp * Math.sin((x + wx) * k1 + tt * (0.9 + b * 0.11)) + amp * 0.45 * Math.sin((x + wx) * k2 - tt * (1.6 + b * 0.13) + b);
          wctx.lineTo(x, y);
        }
        wctx.lineTo(CW, CH);
        wctx.closePath();
        const g = wctx.createLinearGradient(0, base - amp, 0, base + 70);
        g.addColorStop(0, `rgba(${c[0]},${c[1]},${c[2]},${(1.0 * rich).toFixed(3)})`);
        g.addColorStop(1, `rgba(${c[0]},${c[1]},${c[2]},0)`);
        wctx.fillStyle = g;
        wctx.fill();
      }
      for (let i = 0; i < 6; i++) {
        const c = COLS[(i * 2 + 1) % COLS.length];
        const x = CW * (0.5 + 0.5 * Math.sin(tt * (0.23 + i * 0.05) + i * 2.1) * Math.cos(tt * 0.11 + i));
        const y = CH * (0.5 + 0.5 * Math.cos(tt * (0.19 + i * 0.04) + i * 1.3));
        const r = 40 + 18 * Math.sin(tt * 0.6 + i);
        const g = wctx.createRadialGradient(x, y, 0, x, y, r);
        g.addColorStop(0, `rgba(${c[0]},${c[1]},${c[2]},${(0.9 * rich).toFixed(3)})`);
        g.addColorStop(1, `rgba(${c[0]},${c[1]},${c[2]},0)`);
        wctx.fillStyle = g;
        wctx.fillRect(x - r, y - r, r * 2, r * 2);
      }
    };

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      if (!visible) return;
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      t += dt;
      const W = vw(), H = vh();
      const size = Math.max(0.7, Math.min(1.35, W / 1440));

      // where it is heading: the pointer, or a lazy figure of eight when nobody is steering
      let tx = ptr.x, ty = ptr.y;
      if (!ptr.has || t - ptr.last > 3.2) {
        tx = W * (0.5 + 0.3 * Math.sin(t * 0.35));
        ty = H * (0.45 + 0.2 * Math.sin(t * 0.7 + 1));
      }
      // the head is a spring on the target: it overshoots a little and settles, which reads as swimming
      const k = 38, damp = 9;
      hvx += ((tx - hx) * k - hvx * damp) * dt;
      hvy += ((ty - hy) * k - hvy * damp) * dt;
      const maxV = 2600 * size;
      const sp = Math.hypot(hvx, hvy);
      if (sp > maxV) { hvx *= maxV / sp; hvy *= maxV / sp; }
      hx += hvx * dt; hy += hvy * dt;
      const speed = Math.hypot(hvx, hvy);
      if (speed > 25) heading += Math.atan2(Math.sin(Math.atan2(hvy, hvx) - heading), Math.cos(Math.atan2(hvy, hvx) - heading)) * Math.min(1, dt * 10);

      // the body follows the head joint by joint
      const spacing = 15 * size;
      px[0] = hx; py[0] = hy;
      for (let i = 1; i < SEG; i++) {
        const ex = px[i - 1] - px[i], ey = py[i - 1] - py[i];
        const l = Math.hypot(ex, ey) || 1;
        const f = l - spacing;
        px[i] += (ex / l) * f; py[i] += (ey / l) * f;
      }

      // the box follows the middle of the creature (head to last drop), snapped to whole pixels
      const mx = (hx + dx[DROPS - 1]) / 2, my = (hy + dy[DROPS - 1]) / 2;
      const ox = Math.round(mx - BW / 2), oy = Math.round(my - BH / 2);
      const tr = `translate3d(${ox}px, ${oy}px, 0)`;
      A.style.transform = tr; B.style.transform = tr;

      // joints with a travelling water wave added to the sideways position and to the thickness
      const sway = Math.min(1, speed / 700) * 10 * size + 3 * size;
      for (let i = 0; i < SEG; i++) {
        const a = i === 0 ? Math.atan2(py[0] - py[1], px[0] - px[1]) : Math.atan2(py[i - 1] - py[i], px[i - 1] - px[i]);
        const w = Math.sin(t * 6.5 - i * 0.75) * sway * (i / (SEG - 1)) * (0.4 + 0.6 * Math.min(1, i / 3));
        jx[i] = px[i] - ox + Math.cos(a + Math.PI / 2) * w;
        jy[i] = py[i] - oy + Math.sin(a + Math.PI / 2) * w;
        const u = i / (SEG - 1);
        // tadpole: a big head, a thick chest, then a tail that thins to a thread; the swell rolls down it like a wave
        const swell = 1 + 0.11 * Math.sin(t * 4.2 - i * 0.9) * (0.4 + u);
        radii[i] = size * (30 * Math.pow(1 - u, 0.9) * (0.78 + 0.22 * Math.sin(u * 3.1)) + 3.2) * (1 + 0.1 * Math.min(1, speed / 900)) * swell;
      }
      // circles along a Catmull-Rom curve through the joints
      let n = 0;
      for (let i = 0; i < SEG - 1; i++) {
        const i0 = Math.max(0, i - 1), i3 = Math.min(SEG - 1, i + 2);
        for (let s = 0; s < SUB; s++) {
          const u = s / SUB, u2 = u * u, u3 = u2 * u;
          const cx = 0.5 * (2 * jx[i] + (-jx[i0] + jx[i + 1]) * u + (2 * jx[i0] - 5 * jx[i] + 4 * jx[i + 1] - jx[i3]) * u2 + (-jx[i0] + 3 * jx[i] - 3 * jx[i + 1] + jx[i3]) * u3);
          const cy = 0.5 * (2 * jy[i] + (-jy[i0] + jy[i + 1]) * u + (2 * jy[i0] - 5 * jy[i] + 4 * jy[i + 1] - jy[i3]) * u2 + (-jy[i0] + 3 * jy[i] - 3 * jy[i + 1] + jy[i3]) * u3);
          setC(n++, cx, cy, radii[i] + (radii[i + 1] - radii[i]) * u);
        }
      }
      setC(n++, jx[SEG - 1], jy[SEG - 1], radii[SEG - 1]);

      // drops: flicked off the tail, they drift after it on soft springs and bob
      const tailX = jx[SEG - 1] + ox, tailY = jy[SEG - 1] + oy;
      for (let j = 0; j < DROPS; j++) {
        const lag = 1.6 + j * 1.1;
        dx[j] += (tailX - Math.cos(heading) * (46 + j * 40) * size - dx[j]) * (1 - Math.exp(-dt * lag));
        dy[j] += (tailY - Math.sin(heading) * (46 + j * 40) * size + Math.sin(t * 2.3 + j * 2) * 12 * size - dy[j]) * (1 - Math.exp(-dt * lag));
        setC(NCIRC + j, dx[j] - ox, dy[j] - oy, (7 - j * 2) * size * (0.9 + 0.2 * Math.sin(t * 3 + j)));
      }

      // wake: while it swims, puddles are left behind the head; each swells and then sinks back like a ripple
      spawn -= dt;
      if (speed > 140 && spawn <= 0) {
        spawn = 0.09;
        const q = pi++ % PUD;
        const sx = (Math.random() - 0.5) * 2;
        pX[q] = px[1]; pY[q] = py[1];
        pVx[q] = -Math.cos(heading) * 18 + sx * 22; pVy[q] = -Math.sin(heading) * 18 + (Math.random() - 0.5) * 44;
        pAge[q] = 0; pLife[q] = 1.1 + Math.random() * 0.7; pR[q] = (11 + Math.random() * 12) * size;
      }
      for (let q = 0; q < PUD; q++) {
        pAge[q] += dt;
        const u = pAge[q] / pLife[q];
        pX[q] += pVx[q] * dt; pY[q] += pVy[q] * dt;
        pVx[q] *= 1 - dt * 1.5; pVy[q] *= 1 - dt * 1.5;
        const r = u >= 1 ? 0 : pR[q] * Math.pow(Math.sin(Math.PI * Math.pow(u, 0.7)), 0.8) * (1 + 0.12 * Math.sin(t * 9 + q));
        setC(NCIRC + DROPS + q, pX[q] - ox, pY[q] - oy, r);
      }

      // the eye sits on the head, on the side it is looking
      const eye = eyeRef.current;
      if (eye) {
        const er = radii[0];
        const ex = jx[0] + Math.cos(heading) * er * 0.32 - Math.sin(heading) * er * 0.34 - 6 * size;
        const ey = jy[0] + Math.sin(heading) * er * 0.32 + Math.cos(heading) * er * 0.34 - 6 * size;
        eye.style.transform = `translate3d(${ex.toFixed(1)}px, ${ey.toFixed(1)}px, 0) scale(${size.toFixed(2)})`;
      }

      // colour: deep ink with a few colour veins, breathing into full colour and back (about every 20 s)
      const cyc = t % 20;
      const rich = 0.8 + 0.2 * (smooth((cyc - 4) / 3) * (1 - smooth((cyc - 13) / 3)));
      drawWater(t, rich, ox, oy);
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("pointermove", onMove);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [active]);

  if (!active) return null;
  const clip = `url(#${id})`;
  const box: React.CSSProperties = { position: "fixed", left: 0, top: 0, width: BW, height: BH, pointerEvents: "none", clipPath: clip, WebkitClipPath: clip, willChange: "transform" };
  return (
    <>
      <svg aria-hidden="true" width="0" height="0" style={{ position: "absolute", width: 0, height: 0 }}>
        <defs>
          <clipPath id={id} clipPathUnits="userSpaceOnUse">
            {Array.from({ length: TOTAL }, (_, i) => (
              <circle key={i} ref={(el) => { circRef.current[i] = el; }} cx="-500" cy="-500" r="0" />
            ))}
          </clipPath>
        </defs>
      </svg>
      {/* layer A: the negative / x-ray of whatever is behind the creature, and its eye */}
      <div
        ref={boxA}
        aria-hidden="true"
        className="ink-root"
        style={{ ...box, zIndex: 2147483000, backdropFilter: "invert(1) grayscale(0.8) brightness(0.72) contrast(1.5)", WebkitBackdropFilter: "invert(1) grayscale(0.8) brightness(0.72) contrast(1.5)" }}
      >
        <div ref={eyeRef} className="absolute left-0 top-0 rounded-full bg-white" style={{ width: 12, height: 12, willChange: "transform", boxShadow: "0 0 0 1px rgba(0,0,0,.5)" }}>
          <div className="absolute rounded-full bg-black" style={{ width: 5, height: 5, left: 4, top: 4 }} />
        </div>
      </div>
      {/* layer B: flowing coloured water, screened over it so only the dark parts take colour */}
      <div ref={boxB} aria-hidden="true" className="ink-root" style={{ ...box, zIndex: 2147483001, mixBlendMode: "screen" }}>
        <canvas ref={waterRef} style={{ width: BW, height: BH, display: "block", filter: "blur(8px) saturate(1.5)" }} />
      </div>
    </>
  );
};
