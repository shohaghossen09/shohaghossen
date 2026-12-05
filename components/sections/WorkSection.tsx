"use client";

import { isPortraitView } from "@/components/viewMode";
import React, { memo, useCallback, useEffect, useRef, useState } from "react";
import { ALL_PROJECTS } from "@/data/projectsData";
import { Project } from "@/types/portfolio";

interface WorkSectionProps {
  progress: number; // 0.0 to 1.0 overall progress
  /** kept for the page that mounts this section; a card now opens the project's live website directly */
  onSelectProject?: (project: Project) => void;
}

const N = ALL_PROJECTS.length;
const CARD_W = 340;
const CARD_H = 214;
const GAP = 16;
const PERSPECTIVE = 1100;
// the three rows of the wall slide sideways on their own, the middle one the other way, each at its own pace (degrees per second)
const ROW_SPEED: Record<number, number> = { [-1]: -8, 0: 6.5, 1: -9.5 };

/** a ring of K cards that just clear each other; K grows with the screen so the curved wall always reaches both edges */
function ringFor(wantRadius: number) {
  const k = Math.max(N, Math.round(Math.PI / Math.asin(Math.min(0.99, (CARD_W + 14) / (2 * wantRadius)))));
  return { K: k, STEP: 360 / k, R: Math.round((CARD_W + 14) / (2 * Math.sin(Math.PI / k))) };
}

// scroll progress of the section: the wall rises from the bottom (ENTER), stays, then leaves upwards (EXIT)
const ENTER: [number, number] = [0.475, 0.535];
const EXIT: [number, number] = [0.605, 0.665];
const ease = (t: number) => { const c = t < 0 ? 0 : t > 1 ? 1 : t; return c * c * (3 - 2 * c); };
let target = 0; // the latest scroll progress (the wall eases towards it by itself, so wheel steps never jerk it)

const clean = (t: string) => t.replace(/\s*⚡/, "");

// the wall remembers where it was when the visitor scrolls away and back
const saved: Record<number, number> = { [-1]: 0, 0: 0, 1: 0 };

export const WorkSection: React.FC<WorkSectionProps> = ({ progress }) => {
  target = progress;
  if (progress < 0.46 || progress > 0.7) return null;
  return (
    <section className="fixed inset-0 pointer-events-none z-20 overflow-hidden">
      {/* the colourful curved wall of project cards: rises from the bottom, slides sideways round the character (memoised: scrolling never re-renders it) */}
      <Wall initial={progress} />
    </section>
  );
};

/* ------------------------------------------------------------------------------------------------ the wall */

const openSite = (p: Project) => {
  if (p.liveUrl) window.open(p.liveUrl, "_blank", "noopener,noreferrer");
};

const Wall = memo(function Wall({ initial }: { initial: number }) {
  const ringRefs = useRef<(HTMLDivElement | null)[]>([null, null, null]);
  const liftRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const sp = useRef(initial);
  const st = useRef({ vel: 0, hover: false, drag: false, moved: 0, lastX: 0, idle: 0, speed: 0.6 });
  const [fit, setFit] = useState({ scale: 1, portrait: false, K: N, STEP: 360 / N, R: ringFor(1).R });

  // fit the wall to the screen: the rows fill the height and the ring is made wide enough for its curve to reach both edges
  useEffect(() => {
    const f = () => {
      const w = window.innerWidth, h = window.innerHeight;
      const p = isPortraitView(w, h);
      const scale = p ? Math.max(0.5, Math.min(0.9, w / 540)) : Math.max(0.5, Math.min(1.7, (h / 720) * 0.9));
      const ring = ringFor(p ? 1 : (w / scale / 2) * 1.04);
      setFit((o) => (o.scale === scale && o.portrait === p && o.K === ring.K ? o : { scale, portrait: p, ...ring }));
    };
    f();
    window.addEventListener("resize", f);
    return () => window.removeEventListener("resize", f);
  }, []);

  useEffect(() => {
    const s = st.current;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let raf = 0, last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      s.idle += dt;
      // the rise from the bottom and the leave upwards follow scroll, eased so it glides
      sp.current += (target - sp.current) * (1 - Math.exp(-dt * 7));
      const e = ease((sp.current - ENTER[0]) / (ENTER[1] - ENTER[0])), x = ease((sp.current - EXIT[0]) / (EXIT[1] - EXIT[0]));
      const H = window.innerHeight * 1.15;
      if (liftRef.current) {
        liftRef.current.style.transform = `translate3d(0, ${((1 - e) * H - x * H).toFixed(1)}px, 0)`;
        liftRef.current.style.visibility = e <= 0.001 || x >= 0.999 ? "hidden" : "visible";
      }
      if (titleRef.current) titleRef.current.style.opacity = String((Math.min(1, e * 1.6) * (1 - Math.min(1, x * 1.6))).toFixed(3));
      // ease the drift speed in and out (slow while the pointer rests on the wall, so a card is easy to click) instead of switching it
      const want = reduced || s.drag ? 0 : s.hover ? 0.3 : s.idle < 0.8 ? 0.15 : 1;
      s.speed += (want - s.speed) * Math.min(1, dt * 3);
      s.vel *= Math.exp(-3.2 * dt);
      for (let r = -1; r <= 1; r++) {
        const ring = ringRefs.current[r + 1];
        if (!ring) continue;
        saved[r] += (ROW_SPEED[r] * s.speed + s.vel) * dt;
        ring.style.transform = `rotateY(${saved[r].toFixed(2)}deg)`;
        // (no fading: the cards really pass behind him, he is drawn in front of them by CharacterStage)
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  const onDown = (e: React.PointerEvent) => {
    const s = st.current;
    s.drag = true; s.moved = 0; s.lastX = e.clientX; s.idle = 0;
  };
  const onMove = (e: React.PointerEvent) => {
    const s = st.current;
    if (!s.drag) return;
    const dx = e.clientX - s.lastX;
    s.lastX = e.clientX;
    s.moved += Math.abs(dx);
    for (let r = -1; r <= 1; r++) saved[r] += dx * 0.22;
    s.vel = dx * 0.22 * 40;
    s.idle = 0;
  };
  const onUp = () => { st.current.drag = false; st.current.idle = 0; };
  const open = useCallback((p: Project) => { if (st.current.moved < 6) openSite(p); }, []);

  const rows = fit.portrait ? [0, 1] : [-1, 0, 1];
  const { K, STEP, R } = fit;
  return (
    <div
      className="absolute inset-0 pointer-events-auto cursor-grab active:cursor-grabbing select-none touch-pan-y"
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
      onPointerLeave={() => { st.current.hover = false; onUp(); }}
      onPointerEnter={() => { st.current.hover = true; }}
    >
      {/* a warm studio glow so the wall reads as a colourful room round him */}
      <div
        className="absolute inset-0 pointer-events-none"
        style={{ background: "radial-gradient(ellipse 75% 62% at 50% 54%, rgba(255,128,32,0.26), rgba(255,176,64,0.10) 52%, transparent 78%)" }}
      />
      <div ref={liftRef} className="absolute inset-0" style={{ transform: `translate3d(0, ${window.innerHeight * 1.15}px, 0)`, visibility: "hidden", willChange: "transform" }}>
      <div className="absolute inset-0" style={{ transform: `scale(${fit.scale})`, transformOrigin: "50% 50%" }}>
        <div className="absolute inset-0" style={{ perspective: PERSPECTIVE, perspectiveOrigin: "50% 48%" }}>
          {rows.map((r) => (
            <div
              key={r}
              ref={(el) => { ringRefs.current[r + 1] = el; }}
              className="absolute left-1/2 top-[55%] w-0 h-0"
              style={{ transformStyle: "preserve-3d", willChange: "transform", transform: `rotateY(${saved[r]}deg)` }}
            >
              {Array.from({ length: K }, (_, k) => {
                const p = ALL_PROJECTS[(((k + r * 3) % N) + N) % N]; // the middle row is in project order, the others are shifted so neighbours differ
                const a = k * STEP + (r === 0 ? 0 : STEP / 2);
                return (
                  <div
                    key={k}
                    className="absolute"
                    style={{
                      width: CARD_W,
                      height: CARD_H,
                      left: -CARD_W / 2,
                      top: -CARD_H / 2 + r * (CARD_H + GAP),
                      transform: `rotateY(${a}deg) translateZ(${-R}px)`,
                      backfaceVisibility: "hidden",
                      WebkitBackfaceVisibility: "hidden",
                    }}
                  >
                    <Thumb project={p} variant={(k + r + 3) % 4} onOpen={open} />
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>
      </div>
      <h2
        ref={titleRef}
        style={{ opacity: 0 }}
        className="absolute left-4 sm:left-8 md:left-12 xl:left-16 top-20 sm:top-24 portrait:top-auto portrait:bottom-[12%] portrait:left-1/2 portrait:-translate-x-1/2 portrait:whitespace-nowrap px-4 py-2 rounded-full bg-white/70 backdrop-blur-sm text-xl sm:text-2xl lg:text-3xl font-extrabold tracking-tight text-stone-950 uppercase leading-none"
      >
        BUILT TO MAKE AN
        <span className="text-amber-800 italic font-serif lowercase ml-2 text-xl sm:text-3xl">impact.</span>
      </h2>
    </div>
  );
});

/* ------------------------------------------------------------------------------------------------ one card */

const Thumb = memo(function Thumb({ project, variant, onOpen }: { project: Project; variant: number; onOpen: (p: Project) => void }) {
  const c = project.color;
  const host = project.liveUrl ? project.liveUrl.replace(/^https?:\/\//, "").replace(/\/$/, "") : `${project.id}.app`;
  return (
    <button
      type="button"
      onClick={() => onOpen(project)}
      aria-label={`Open the ${clean(project.title)} website`}
      className="group relative block w-full h-full overflow-hidden rounded-2xl text-left text-white cursor-pointer transition-transform duration-300 hover:scale-[1.04] focus-visible:outline-2 focus-visible:outline-white"
      style={{
        background: `linear-gradient(135deg, color-mix(in srgb, ${c} 55%, #0b0b10) 0%, color-mix(in srgb, ${c} 88%, #0b0b10) 48%, color-mix(in srgb, ${c} 100%, #fff 12%) 100%)`,
        boxShadow: "0 10px 30px rgba(20,10,0,0.35), inset 0 0 0 1px rgba(255,255,255,0.22)",
        backfaceVisibility: "hidden",
      }}
    >
      {/* a pretend browser bar (pinned to the top: a <button> centres its in-flow content vertically, which had dropped it across the middle of every card) */}
      <div className="absolute inset-x-0 top-0 flex items-center gap-1.5 px-3 py-2 bg-black/20">
        <span className="w-1.5 h-1.5 rounded-full bg-white/70" />
        <span className="w-1.5 h-1.5 rounded-full bg-white/45" />
        <span className="w-1.5 h-1.5 rounded-full bg-white/25" />
        <span className="ml-2 text-[9px] font-mono text-white/70 truncate">{host}</span>
      </div>

      {/* the picture on the right: four looks so the wall is not a row of copies */}
      <div className="absolute right-3 top-10 bottom-3 w-[42%] pointer-events-none">
        {variant === 0 && (
          <>
            <div className="absolute right-1 top-2 w-24 h-24 rounded-full border-[7px] border-white/35" />
            <div className="absolute right-6 top-7 w-14 h-14 rounded-full border-[6px] border-white/55" />
            <div className="absolute right-[2.6rem] top-[2.6rem] w-5 h-5 rounded-full bg-white shadow-[0_0_22px_rgba(255,255,255,0.9)]" />
          </>
        )}
        {variant === 1 && (
          <div className="absolute inset-x-1 bottom-0 flex items-end gap-1.5 h-[88%]">
            {[44, 70, 52, 92, 64, 82].map((h, i) => (
              <div key={i} className="flex-1 rounded-t-md bg-white/55" style={{ height: `${h}%`, opacity: 0.45 + i * 0.09 }} />
            ))}
          </div>
        )}
        {variant === 2 && (
          <>
            <div className="absolute right-0 top-1 w-28 h-28 rounded-[2rem] rotate-12 bg-white/25" />
            <div className="absolute right-6 top-6 w-20 h-20 rounded-[1.4rem] -rotate-6 bg-white/45" />
            <div className="absolute right-3 bottom-4 w-9 h-9 rounded-full bg-white/80" />
          </>
        )}
        {variant === 3 && (
          <div className="absolute right-0 top-1 grid grid-cols-4 gap-1.5 w-[8.5rem]">
            {Array.from({ length: 16 }, (_, i) => (
              <div key={i} className="aspect-square rounded-md bg-white" style={{ opacity: 0.18 + ((i * 7) % 11) * 0.065 }} />
            ))}
          </div>
        )}
      </div>

      <div className="absolute left-4 top-11 w-[56%]">
        <div className="text-[9px] font-mono tracking-[0.16em] uppercase text-white/75 mb-1">{project.badge || project.category}</div>
        <div className="text-[21px] leading-[1.02] font-extrabold tracking-tight uppercase line-clamp-3">{clean(project.title)}</div>
        <div className="mt-1.5 text-[10px] leading-snug text-white/80 line-clamp-2">{project.tagline}</div>
      </div>

      <div className="absolute left-4 bottom-3 flex items-center gap-2">
        <span className="px-2.5 py-1 rounded-full bg-white text-stone-950 text-[9px] font-bold tracking-wider">VISIT WEBSITE ↗</span>
      </div>
      <div className="absolute right-3 bottom-3 text-right leading-none">
        <div className="text-[15px] font-extrabold">{project.metrics.value}</div>
        <div className="text-[8px] font-mono uppercase tracking-wider text-white/75 mt-0.5 max-w-[7rem] truncate">{project.metrics.label}</div>
      </div>

      {/* a soft glint on hover */}
      <span className="pointer-events-none absolute inset-0 opacity-0 group-hover:opacity-100 transition-opacity duration-300 bg-gradient-to-tr from-transparent via-white/15 to-transparent" />
    </button>
  );
});
