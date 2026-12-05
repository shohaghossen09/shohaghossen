"use client";

import React, { useEffect, useRef, useState } from "react";

interface FxLayerProps {
  scrollProgress: number;
  reducedMotion: boolean;
}

/** ambient motion for the whole page: a progress line, drifting light dust, a soft light that follows the pointer, a scroll hint */
export const FxLayer: React.FC<FxLayerProps> = ({ scrollProgress, reducedMotion }) => {
  const glowRef = useRef<HTMLDivElement>(null);
  const [mounted, setMounted] = useState(false);

  useEffect(() => setMounted(true), []);

  // the pointer light eases after the mouse (fine pointers only)
  useEffect(() => {
    if (reducedMotion || typeof window === "undefined") return;
    if (!window.matchMedia("(pointer: fine)").matches) return;
    const el = glowRef.current;
    if (!el) return;
    let tx = window.innerWidth / 2, ty = window.innerHeight / 2, x = tx, y = ty, raf = 0, alive = true;
    const move = (e: PointerEvent) => { tx = e.clientX; ty = e.clientY; el.style.opacity = "1"; };
    const leave = () => { el.style.opacity = "0"; };
    const tick = () => {
      if (!alive) return;
      x += (tx - x) * 0.12;
      y += (ty - y) * 0.12;
      el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
      raf = requestAnimationFrame(tick);
    };
    window.addEventListener("pointermove", move, { passive: true });
    document.documentElement.addEventListener("pointerleave", leave);
    raf = requestAnimationFrame(tick);
    return () => {
      alive = false;
      cancelAnimationFrame(raf);
      window.removeEventListener("pointermove", move);
      document.documentElement.removeEventListener("pointerleave", leave);
    };
  }, [reducedMotion]);

  const motes = React.useMemo(
    () =>
      Array.from({ length: 16 }, (_, i) => {
        const r = (n: number) => { const v = Math.sin(i * 12.9898 + n * 78.233) * 43758.5453; return v - Math.floor(v); };
        return { left: `${(r(1) * 100).toFixed(1)}%`, t: `${(13 + r(2) * 14).toFixed(1)}s`, d: `${(-r(3) * 24).toFixed(1)}s`, s: (0.6 + r(4) * 1.4).toFixed(2), o: (0.3 + r(5) * 0.45).toFixed(2), dx: `${((r(6) - 0.5) * 120).toFixed(0)}px` };
      }),
    [],
  );

  return (
    <>
      <div className="fx-progress" style={{ transform: `scaleX(${scrollProgress})` }} aria-hidden="true" />
      {mounted && !reducedMotion && (
        <>
          <div ref={glowRef} className="fx-glow" aria-hidden="true" />
          {motes.map((m, i) => (
            <span key={i} className="fx-mote" aria-hidden="true" style={{ left: m.left, ["--t" as string]: m.t, ["--d" as string]: m.d, ["--s" as string]: m.s, ["--o" as string]: m.o, ["--dx" as string]: m.dx } as React.CSSProperties} />
          ))}
        </>
      )}
      <div className="fx-hint" aria-hidden="true" style={{ opacity: scrollProgress < 0.025 ? 1 : 0 }}>
        <i />
        <span>Scroll</span>
      </div>
    </>
  );
};
