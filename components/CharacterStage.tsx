"use client";

import { isPortraitView } from "@/components/viewMode";
import React, { useEffect, useRef, useState, useCallback } from "react";

interface CharacterStageProps {
  scrollProgress: number; // 0.0 to 1.0
  onTimeUpdate?: (currentTime: number, duration: number) => void;
  reducedMotion?: boolean;
}

const TOTAL_FRAMES = 180;
const DURATION_SECONDS = 16.0;

// "Built to make an impact": the colourful card wall (WorkSection, z-20) slides round BEHIND him, so for those frames a transparent
// cut-out of the character is drawn on a second canvas above the cards, with exactly the same geometry as the picture beneath
const CUT_FIRST = 80;
const CUT_LAST = 124;
function formatCutUrl(index: number): string {
  return `/character_cutouts/frame_${String(index).padStart(3, "0")}.webp`;
}
/** 1 while the card wall can be on screen (the cut-out sits exactly on the picture beneath, so it is invisible without cards) */
function cutAlpha(p: number): number {
  return p >= 0.465 && p <= 0.69 ? 1 : 0;
}

function formatFrameUrl(index: number): string {
  const pad = String(index).padStart(3, "0");
  return `/character_frames/frame_${pad}.webp`;
}

interface Particle {
  x: number;
  y: number;
  size: number;
  speedY: number;
  speedX: number;
  alpha: number;
}

/** the plain studio wall around the character, sampled from a frame (top, and bottom, on the left edge where nobody stands): used to extend the picture on tall phone screens */
type Wall = [number, number, number, number, number, number];
let probe: CanvasRenderingContext2D | null = null;
function sampleWall(img: HTMLImageElement): Wall {
  if (!probe) {
    const c = document.createElement("canvas");
    c.width = 2;
    c.height = 1;
    probe = c.getContext("2d", { willReadFrequently: true });
  }
  const out: Wall = [170, 160, 150, 170, 160, 150];
  if (!probe) return out;
  const iw = img.naturalWidth, ih = img.naturalHeight;
  try {
    probe.clearRect(0, 0, 2, 1);
    probe.drawImage(img, 0, 0, iw * 0.16, ih * 0.1, 0, 0, 1, 1);
    probe.drawImage(img, 0, ih * 0.86, iw * 0.16, ih * 0.12, 1, 0, 1, 1);
    const d = probe.getImageData(0, 0, 2, 1).data;
    return [d[0], d[1], d[2], d[4], d[5], d[6]];
  } catch {
    return out;
  }
}

export const CharacterStage: React.FC<CharacterStageProps> = ({
  scrollProgress,
  onTimeUpdate,
  reducedMotion = false,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const cutCanvasRef = useRef<HTMLCanvasElement>(null);
  const cutsRef = useRef<(HTMLImageElement | null)[]>([]);
  const cutKeyRef = useRef<string>("");
  const imagesRef = useRef<(HTMLImageElement | null)[]>([]);
  const loadedMapRef = useRef<boolean[]>([]);
  const isMountedRef = useRef<boolean>(true);

  // Smooth lerp physics state
  const targetProgressRef = useRef<number>(0);
  const currentProgressRef = useRef<number>(0);
  const lastDrawnFrameRef = useRef<number>(-1);
  const rafIdRef = useRef<number | null>(null);

  const [isReady, setIsReady] = useState(false);
  const particlesRef = useRef<Particle[]>([]);
  const wallsRef = useRef<Map<HTMLImageElement, Wall>>(new Map());
  const smoothWallRef = useRef<Wall | null>(null);
  const sizeRef = useRef<[number, number] | null>(null);

  // Update target progress from scroll with bounds
  useEffect(() => {
    if (reducedMotion) {
      targetProgressRef.current = 0;
      return;
    }
    targetProgressRef.current = Math.max(0, Math.min(1, scrollProgress));
  }, [scrollProgress, reducedMotion]);

  // Draw a specific frame onto the GPU-accelerated canvas
  const drawFrame = useCallback((frameIdx: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) return;

    // Retrieve requested frame, or fallback to the nearest available loaded frame
    let img: HTMLImageElement | null = null;
    let shownIdx = frameIdx;
    if (loadedMapRef.current[frameIdx] && imagesRef.current[frameIdx]) {
      img = imagesRef.current[frameIdx];
    } else {
      // Find nearest loaded frame
      let minDiff = Infinity;
      let bestIdx = -1;
      for (let i = 0; i < TOTAL_FRAMES; i++) {
        if (loadedMapRef.current[i] && imagesRef.current[i]) {
          const diff = Math.abs(i - frameIdx);
          if (diff < minDiff) {
            minDiff = diff;
            bestIdx = i;
          }
        }
      }
      if (bestIdx >= 0) {
        img = imagesRef.current[bestIdx];
        shownIdx = bestIdx;
      }
    }

    if (!img || !img.complete || img.naturalWidth === 0) return;

    const cw = canvas.width;
    const ch = canvas.height;
    const iw = img.naturalWidth;
    const ih = img.naturalHeight;

    const portrait = isPortraitView(cw, ch);
    let gx = 0, gy = 0, gw = 0, gh = 0; // where the frame was drawn
    if (portrait) {
      // phones held upright: the frame is wide, so covering the screen would blow the character up and crop him. Instead the picture
      // is shown at a size where he fits, up in the top part of the screen (the headline sits under him), and the plain studio wall
      // is extended around it with soft fades, so there is no visible edge.
      let wall = wallsRef.current.get(img);
      if (!wall) {
        wall = sampleWall(img);
        wallsRef.current.set(img, wall);
      }
      // the studio light drifts a little from frame to frame: ease towards it so the extended wall never flickers
      const sm = smoothWallRef.current;
      if (!sm) smoothWallRef.current = [...wall] as Wall;
      else for (let i = 0; i < 6; i++) sm[i] += (wall[i] - sm[i]) * 0.1;
      const cur = smoothWallRef.current as Wall;
      const [tr, tg, tb, mr, mg, mb] = cur.map(Math.round);
      const s = Math.min(cw / (iw * 0.58), (ch * 0.6) / ih);
      const dw = iw * s;
      const dh = ih * s;
      const dx = (cw - dw) / 2;
      const dy = ch * 0.08;
      // the wall runs from its top colour down to the colour of the frame's own bottom edge, and carries on at that colour below it
      const bg = ctx.createLinearGradient(0, 0, 0, dy + dh);
      bg.addColorStop(0, `rgb(${tr},${tg},${tb})`);
      bg.addColorStop(1, `rgb(${mr},${mg},${mb})`);
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, cw, dy + dh);
      ctx.fillStyle = `rgb(${mr},${mg},${mb})`;
      ctx.fillRect(0, dy + dh - 1, cw, ch - dy - dh + 1);
      ctx.drawImage(img, dx, dy, dw, dh);
      gx = dx; gy = dy; gw = dw; gh = dh;
      const at = (y: number) => {
        const k = Math.max(0, Math.min(1, (y - 0) / (dy + dh)));
        return [tr + (mr - tr) * k, tg + (mg - tg) * k, tb + (mb - tb) * k].map(Math.round);
      };
      // soft top and bottom edges
      const [r1, g1, b1] = at(dy);
      const top = ctx.createLinearGradient(0, dy, 0, dy + dh * 0.12);
      top.addColorStop(0, `rgba(${r1},${g1},${b1},1)`);
      top.addColorStop(1, `rgba(${r1},${g1},${b1},0)`);
      ctx.fillStyle = top;
      ctx.fillRect(0, dy, cw, dh * 0.12);
      const [r2, g2, b2] = at(dy + dh);
      const bot = ctx.createLinearGradient(0, dy + dh * 0.74, 0, dy + dh);
      bot.addColorStop(0, `rgba(${r2},${g2},${b2},0)`);
      bot.addColorStop(1, `rgba(${r2},${g2},${b2},1)`);
      ctx.fillStyle = bot;
      ctx.fillRect(0, dy + dh * 0.74, cw, dh * 0.26 + 1);
    } else {
      // object-fit: cover scaling
      const scale = Math.max(cw / iw, ch / ih);
      const dw = iw * scale;
      const dh = ih * scale;
      const dx = (cw - dw) / 2;
      const dy = (ch - dh) / 2;
      // Draw background character frame
      ctx.drawImage(img, dx, dy, dw, dh);
      gx = dx; gy = dy; gw = dw; gh = dh;
    }

    // Draw integrated ambient dust particles in the same render pass
    const particles = particlesRef.current;
    if (particles.length > 0) {
      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        p.y -= p.speedY;
        p.x += p.speedX;
        if (p.y < -10) {
          p.y = ch + 10;
          p.x = Math.random() * cw;
        }
        if (p.x < -10) p.x = cw + 10;
        if (p.x > cw + 10) p.x = -10;

        ctx.fillStyle = `rgba(252, 249, 244, ${p.alpha})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // the cut-out of him, above the card wall
    const cc = cutCanvasRef.current;
    if (cc) {
      const a = cutAlpha(currentProgressRef.current);
      const cut = a > 0.01 && shownIdx >= CUT_FIRST && shownIdx <= CUT_LAST ? cutsRef.current[shownIdx] : null;
      const ok = !!cut && cut.complete && cut.naturalWidth > 0;
      const key = ok ? `${shownIdx}|${a.toFixed(3)}|${cw}x${ch}|${portrait ? 1 : 0}` : "";
      if (key !== cutKeyRef.current) {
        cutKeyRef.current = key;
        if (cc.width !== cw || cc.height !== ch) {
          cc.width = cw;
          cc.height = ch;
        }
        const c2 = cc.getContext("2d");
        if (c2) {
          c2.clearRect(0, 0, cc.width, cc.height);
          if (ok && cut) {
            c2.globalAlpha = Math.min(1, a);
            c2.drawImage(cut, gx, gy, gw, gh);
            c2.globalAlpha = 1;
          }
        }
      }
    }

    lastDrawnFrameRef.current = frameIdx;
  }, []);

  // Initialize canvas dimensions & high-DPI scaling
  const handleResize = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const dpr = Math.min(window.devicePixelRatio || 1, window.innerWidth < 768 ? 1.5 : 2);
    const displayWidth = window.innerWidth;
    const displayHeight = window.innerHeight;
    // phones: the address bar sliding away changes innerHeight by a few dozen pixels on every scroll; re-allocating the canvas for that
    // would stutter, so only a real change of size counts
    const last = sizeRef.current;
    if (last && last[0] === displayWidth && Math.abs(last[1] - displayHeight) < 140 && canvas.width > 0) return;
    sizeRef.current = [displayWidth, displayHeight];

    const targetWidth = Math.round(displayWidth * dpr);
    const targetHeight = Math.round(displayHeight * dpr);

    if (canvas.width !== targetWidth || canvas.height !== targetHeight) {
      canvas.width = targetWidth;
      canvas.height = targetHeight;
    }

    // Re-init particles on resize
    if (particlesRef.current.length === 0) {
      const count = 22;
      particlesRef.current = Array.from({ length: count }, () => ({
        x: Math.random() * targetWidth,
        y: Math.random() * targetHeight,
        size: (Math.random() * 1.8 + 0.6) * dpr,
        speedY: (Math.random() * 0.35 + 0.1) * dpr,
        speedX: (Math.random() - 0.5) * 0.18 * dpr,
        alpha: Math.random() * 0.35 + 0.12,
      }));
    }

    if (lastDrawnFrameRef.current >= 0) {
      drawFrame(lastDrawnFrameRef.current);
    }
  }, [drawFrame]);

  // Progressive Preloader:
  // 1. Load frame 0 immediately (instant display)
  // 2. Load first 30 frames with priority
  // 3. Batch load remaining frames in background chunks without network congestion
  useEffect(() => {
    isMountedRef.current = true;
    imagesRef.current = new Array(TOTAL_FRAMES).fill(null);
    loadedMapRef.current = new Array(TOTAL_FRAMES).fill(false);

    handleResize();
    window.addEventListener("resize", handleResize, { passive: true });

    // 1. Immediate Frame 0
    const frame0 = new Image();
    frame0.src = formatFrameUrl(0);
    frame0.onload = () => {
      if (!isMountedRef.current) return;
      imagesRef.current[0] = frame0;
      loadedMapRef.current[0] = true;
      setIsReady(true);
      drawFrame(0);
      onTimeUpdate?.(0, DURATION_SECONDS);
    };

    // Helper to load a single frame
    const loadFrame = (idx: number): Promise<void> => {
      return new Promise((resolve) => {
        if (!isMountedRef.current) return resolve();
        if (loadedMapRef.current[idx]) return resolve();

        const img = new Image();
        img.src = formatFrameUrl(idx);
        img.onload = () => {
          if (isMountedRef.current) {
            imagesRef.current[idx] = img;
            loadedMapRef.current[idx] = true;
          }
          resolve();
        };
        img.onerror = () => resolve();
      });
    };

    // the transparent cut-outs for the work section: small, fetched a moment after the page is up
    cutsRef.current = new Array(TOTAL_FRAMES).fill(null);
    const cutTimer = window.setTimeout(() => {
      for (let i = CUT_FIRST; i <= CUT_LAST; i++) {
        const im = new Image();
        im.decoding = "async";
        im.onload = () => {
          if (isMountedRef.current) {
            cutsRef.current[i] = im;
            cutKeyRef.current = "";
          }
        };
        im.src = formatCutUrl(i);
      }
    }, 1500);

    // 2. High-priority batch (Frames 1-30)
    const priorityIndices = Array.from({ length: 30 }, (_, i) => i + 1);
    Promise.all(priorityIndices.map(loadFrame)).then(() => {
      // 3. Background chunks of 15 frames each
      const remainingIndices: number[] = [];
      for (let i = 31; i < TOTAL_FRAMES; i++) {
        remainingIndices.push(i);
      }

      const chunkSize = 15;
      let chunkIdx = 0;

      const loadNextChunk = () => {
        if (!isMountedRef.current || chunkIdx * chunkSize >= remainingIndices.length) return;
        const currentBatch = remainingIndices.slice(
          chunkIdx * chunkSize,
          (chunkIdx + 1) * chunkSize
        );
        chunkIdx++;
        Promise.all(currentBatch.map(loadFrame)).then(() => {
          if (isMountedRef.current) {
            setTimeout(loadNextChunk, 20);
          }
        });
      };

      setTimeout(loadNextChunk, 20);
    });

    return () => {
      isMountedRef.current = false;
      window.clearTimeout(cutTimer);
      window.removeEventListener("resize", handleResize);
    };
  }, [drawFrame, handleResize, onTimeUpdate]);

  // Butter-Smooth 60–120 FPS Physics & Animation Loop
  useEffect(() => {
    let lastTime = performance.now();

    const loop = (time: number) => {
      const dt = Math.min((time - lastTime) / 1000, 0.1);
      lastTime = time;

      const target = targetProgressRef.current;
      const current = currentProgressRef.current;
      const delta = target - current;

      if (!reducedMotion) {
        // Dynamic adaptive lerp:
        // - Snappy response when user scrolls rapidly (0.35+)
        // - Silky smooth glide during fine micro-scrolling (0.22)
        const absDelta = Math.abs(delta);
        const factor = absDelta > 0.1 ? 0.38 : absDelta > 0.02 ? 0.28 : 0.20;
        
        currentProgressRef.current += delta * factor;
      } else {
        currentProgressRef.current = target;
      }

      // Convert current progress to precise frame index
      const frameIdx = Math.min(
        TOTAL_FRAMES - 1,
        Math.max(0, Math.round(currentProgressRef.current * (TOTAL_FRAMES - 1)))
      );

      // Render frame + particles
      drawFrame(frameIdx);

      rafIdRef.current = requestAnimationFrame(loop);
    };

    rafIdRef.current = requestAnimationFrame(loop);

    return () => {
      if (rafIdRef.current) {
        cancelAnimationFrame(rafIdRef.current);
      }
    };
  }, [drawFrame, reducedMotion]);

  return (
    <>
    <div
      className="fixed inset-0 w-screen overflow-hidden pointer-events-none select-none z-0"
      style={{
        height: "100dvh",
        background:
          "radial-gradient(ellipse at 50% 45%, #b8aca0 0%, #aa9e92 50%, #998e83 100%)",
      }}
      aria-hidden="true"
    >
      {/* Primary Hardware-Accelerated Canvas:
          - Ultra-low latency GPU drawImage (<0.2ms)
          - Zero video decoder stalls or seek queue locking
          - True 60 to 120+ FPS on any display
      */}
      <canvas
        ref={canvasRef}
        className={`w-full h-full object-cover transition-opacity duration-700 ease-out ${
          isReady ? "opacity-100" : "opacity-0"
        }`}
        style={{
          transform: "translate3d(0, 0, 0)",
          willChange: "contents",
        }}
      />

      {/* Subtle editorial film grain */}
      <div className="absolute inset-0 w-full h-full film-grain pointer-events-none opacity-40" />
    </div>
    {/* he steps in front of the card wall (above WorkSection's z-20); transparent everywhere else */}
    <canvas
      ref={cutCanvasRef}
      className="fixed inset-0 w-screen pointer-events-none select-none z-[21]"
      style={{ height: "100dvh" }}
      aria-hidden="true"
    />
    </>
  );
};
