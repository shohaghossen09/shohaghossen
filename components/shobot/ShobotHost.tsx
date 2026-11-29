"use client";

/**
 * SHOBOT — the 3D robot host of the portfolio.
 *
 * A fixed, transparent overlay: a small WebGL canvas that walks, runs, talks, sleeps and reacts to the
 * visitor. Purely additive: it never touches the existing page markup, and it fails silently (renders
 * nothing) if WebGL or the model is unavailable.
 */

import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { ShobotInstance } from "./engine/shobot";
import { THEMES } from "./engine/theme";

const MODEL_URL = "/models/shobot.glb";
const LS_HIDDEN = "shobot:hidden";
const LS_THEME = "shobot:theme";

function readStore(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}
function writeStore(key: string, value: string | null) {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    /* storage can be blocked; the robot still works */
  }
}

export function ShobotHost() {
  const pathname = usePathname();

  const [ready, setReady] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [failed, setFailed] = useState(false);
  const [themeIndex, setThemeIndex] = useState(0);
  const [bubble, setBubble] = useState<string | null>(null);
  const [sleeping, setSleeping] = useState(false);
  // the About page's drive-around world seats SHOBOT in the buggy, so the overlay steps aside there
  const [suspended, setSuspended] = useState(false);

  const wrapperRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const shadowRef = useRef<HTMLDivElement>(null);
  const fxRef = useRef<HTMLDivElement>(null);
  const bubbleRef = useRef<HTMLDivElement>(null);
  const instRef = useRef<ShobotInstance | null>(null);
  const pathRef = useRef(pathname);
  const themeRef = useRef(themeIndex);

  useEffect(() => {
    pathRef.current = pathname;
    instRef.current?.setRoute(pathname);
  }, [pathname]);

  useEffect(() => {
    themeRef.current = themeIndex;
  }, [themeIndex]);

  // restore visitor preferences (client only, so server and first client render match)
  useEffect(() => {
    setHidden(readStore(LS_HIDDEN) === "1");
    const t = Number(readStore(LS_THEME));
    if (Number.isFinite(t) && t >= 0) setThemeIndex(t % THEMES.length);
    setSuspended(!!(window as Window & { __shobotSuspended?: boolean }).__shobotSuspended);
    const onSuspend = (e: Event) => setSuspended(!!(e as CustomEvent<boolean>).detail);
    window.addEventListener("shobot:suspend", onSuspend);
    setReady(true);
    return () => window.removeEventListener("shobot:suspend", onSuspend);
  }, []);

  // boot the 3D engine (lazy, after the page has settled)
  useEffect(() => {
    if (!ready || hidden || failed || suspended) return;
    let cancelled = false;
    let inst: ShobotInstance | null = null;

    const boot = async () => {
      const wrapper = wrapperRef.current;
      const canvas = canvasRef.current;
      const shadow = shadowRef.current;
      const fx = fxRef.current;
      const bubbleEl = bubbleRef.current;
      if (!wrapper || !canvas || !shadow || !fx || !bubbleEl) return;
      try {
        const { createShobot } = await import("./engine/shobot");
        const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        const created = await createShobot({
          modelUrl: MODEL_URL,
          wrapper,
          canvas,
          shadow,
          fxLayer: fx,
          anchors: [bubbleEl],
          reduced,
          themeIndex: themeRef.current,
          onSay: setBubble,
          onSleeping: setSleeping,
          onError: () => setFailed(true),
        });
        if (cancelled) {
          created.dispose();
          return;
        }
        inst = created;
        instRef.current = created;
        created.setRoute(pathRef.current);
      } catch {
        if (!cancelled) setFailed(true);
      }
    };

    const w = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    let handle: number;
    let usedIdle = false;
    if (w.requestIdleCallback) {
      usedIdle = true;
      handle = w.requestIdleCallback(() => void boot(), { timeout: 1800 });
    } else {
      handle = window.setTimeout(() => void boot(), 700);
    }

    return () => {
      cancelled = true;
      if (usedIdle) w.cancelIdleCallback?.(handle);
      else window.clearTimeout(handle);
      inst?.dispose();
      instRef.current = null;
      setBubble(null);
    };
  }, [ready, hidden, failed, suspended]);

  // a click is just a friendly poke: wake him if asleep, wave hello, or giggle when tickled
  const onRobotClick = () => {
    const inst = instRef.current;
    if (!inst) return;
    if (inst.brain.sleeping) {
      inst.brain.click();
      return;
    }
    if (inst.brain.click() === "tickle") return;
    // half the time a friendly hello, otherwise one of the silly routines (backflip, robot dance, sneeze...)
    if (Math.random() < 0.5) inst.brain.command("hello");
    else inst.brain.funny();
  };

  const show = () => {
    writeStore(LS_HIDDEN, null);
    setHidden(false);
  };

  if (!ready || failed || suspended) return null;

  return (
    <>
      <style>{CSS}</style>
      {hidden ? (
        <button type="button" className="shobot-call" onClick={show} aria-label="Call SHOBOT back">
          <span aria-hidden="true" className="shobot-call-dot" />
          Call SHOBOT
        </button>
      ) : (
        <div ref={wrapperRef} className="shobot-root" data-sleeping={sleeping ? "1" : "0"}>
          <div ref={shadowRef} className="shobot-shadow" aria-hidden="true" />
          <canvas ref={canvasRef} className="shobot-canvas" aria-hidden="true" />
          <div ref={fxRef} className="shobot-fxlayer" aria-hidden="true" />

          <div
            ref={bubbleRef}
            className="shobot-bubble"
            data-open={bubble ? "1" : "0"}
            role="status"
            aria-live="off"
          >
            <b>SHOBOT</b>
            <span>{bubble}</span>
          </div>

          <button
            type="button"
            className="shobot-hit"
            onClick={onRobotClick}
            aria-label={sleeping ? "SHOBOT is sleeping. Activate to wake up" : "SHOBOT, your site host. Activate to say hi"}
          />
        </div>
      )}
    </>
  );
}

const CSS = `
.shobot-root{position:fixed;left:0;bottom:0;z-index:40;pointer-events:none;will-change:transform;visibility:hidden;contain:layout style;transition:opacity .4s ease}
.shobot-root[data-away="1"]{opacity:0}
.shobot-root[data-away="1"] .shobot-hit{pointer-events:none}
.shobot-canvas{position:absolute;inset:0;width:100%;height:100%;display:block;pointer-events:none}
.shobot-shadow{position:absolute;left:50%;width:var(--sw,86px);height:calc(var(--sw,86px)*.3);border-radius:50%;background:radial-gradient(closest-side,rgba(55,30,70,.55),rgba(55,30,70,0));pointer-events:none}
.shobot-fxlayer{position:absolute;inset:0;pointer-events:none;overflow:visible}
.shobot-hit{position:absolute;left:50%;bottom:var(--foot,16px);width:calc(104px*var(--s,1));height:calc(158px*var(--s,1));z-index:1;transform:translateX(-50%);pointer-events:auto;background:transparent;border:0;padding:0;border-radius:42%;cursor:pointer;-webkit-tap-highlight-color:transparent}
.shobot-hit:focus-visible{outline:2px solid #fff;outline-offset:3px;box-shadow:0 0 0 5px rgba(255,122,168,.65)}

.shobot-bubble,.shobot-menu{position:absolute;z-index:2;left:50%;bottom:100%;translate:0 8px;scale:.94;opacity:0;pointer-events:none;transition:opacity .2s ease,translate .25s cubic-bezier(.2,1.2,.4,1),scale .25s cubic-bezier(.2,1.2,.4,1),bottom .18s ease-out;transform-origin:50% 100%;font-family:inherit;color:#3b2c33;background:rgba(255,251,246,.94);border-radius:18px;box-shadow:0 14px 34px -10px rgba(60,35,45,.45),0 0 0 1.5px rgba(255,255,255,.9) inset;backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px)}
.shobot-bubble[data-open="1"],.shobot-menu[data-open="1"]{opacity:1;translate:0 0;scale:1}
.shobot-menu[data-open="1"]{pointer-events:auto}
.shobot-bubble::after,.shobot-menu::after{content:"";position:absolute;top:calc(100% - 6px);left:calc(50% + var(--tail,0px));width:12px;height:12px;margin-left:-6px;background:inherit;border-radius:3px;transform:rotate(45deg);box-shadow:3px 3px 6px -3px rgba(60,35,45,.25)}
.shobot-bubble{width:max-content;max-width:min(236px,calc(100vw - 20px));padding:9px 14px 10px;font-size:13px;line-height:1.38;font-weight:600}
.shobot-bubble b,.shobot-menu>b{display:block;font-size:9.5px;letter-spacing:.16em;font-weight:800;color:#ff5c93;margin-bottom:2px}
.shobot-menu{width:min(236px,calc(100vw - 20px));padding:11px 12px 10px}
.shobot-grid{display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-top:6px}
.shobot-grid button{display:flex;align-items:center;justify-content:center;gap:6px;border:0;border-radius:12px;padding:8px 6px;font:700 12px/1 inherit;font-family:inherit;color:#3b2c33;background:linear-gradient(180deg,#fff,#fdeee6);box-shadow:0 1px 0 rgba(255,255,255,.9) inset,0 2px 6px rgba(80,45,50,.14);cursor:pointer;transition:transform .15s ease,background .15s ease}
.shobot-grid button:hover{transform:translateY(-1px);background:linear-gradient(180deg,#fff,#ffe1e9)}
.shobot-grid button:active{transform:translateY(1px) scale(.97)}
.shobot-grid button:focus-visible,.shobot-hide:focus-visible{outline:2px solid #ff5c93;outline-offset:1px}
.shobot-grid i{width:10px;height:10px;border-radius:50%;box-shadow:0 0 0 1.5px #fff,0 0 0 2.5px rgba(60,35,45,.25)}
.shobot-hide{display:block;margin:8px auto 0;border:0;background:none;font:600 11px/1 inherit;font-family:inherit;color:#8a7078;cursor:pointer;text-decoration:underline;text-underline-offset:2px}
.shobot-hide:hover{color:#3b2c33}

.shobot-fx{position:absolute;pointer-events:none;line-height:1;font-weight:800;font-size:calc(19px*var(--s,1));width:calc(18px*var(--s,1));text-align:center;transform:translate(-50%,-50%);animation:shobot-float 1.8s ease-out forwards;text-shadow:0 1px 0 rgba(255,255,255,.8)}
.shobot-fx-heart{height:calc(18px*var(--s,1))}
.shobot-fx-zzz{font-size:calc(22px*var(--s,1));animation:shobot-zzz 2.5s ease-out forwards;font-family:ui-rounded,system-ui,sans-serif}
@keyframes shobot-float{0%{opacity:0;transform:translate(-50%,-20%) scale(.4)}15%{opacity:1}100%{opacity:0;transform:translate(-50%,-300%) scale(1.15) rotate(14deg)}}
@keyframes shobot-zzz{0%{opacity:0;transform:translate(-50%,0) scale(.6)}20%{opacity:.95}100%{opacity:0;transform:translate(10px,-110px) scale(1.35) rotate(-12deg)}}

.shobot-call{position:fixed;left:14px;bottom:14px;z-index:40;display:flex;align-items:center;gap:8px;border:0;border-radius:999px;padding:9px 14px 9px 10px;font:800 10.5px/1 inherit;font-family:inherit;letter-spacing:.12em;text-transform:uppercase;color:#3b2c33;background:rgba(255,251,246,.9);box-shadow:0 10px 26px -10px rgba(60,35,45,.5),0 0 0 1.5px rgba(255,255,255,.9) inset;backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);cursor:pointer}
.shobot-call:hover{background:#fff}
.shobot-call-dot{width:14px;height:14px;border-radius:50%;background:radial-gradient(circle at 35% 30%,#fff 0 12%,#ff8fb1 14% 100%);box-shadow:0 0 0 2px #fff,0 0 10px 2px rgba(255,143,177,.7)}

@media (prefers-reduced-motion:reduce){
  .shobot-fx,.shobot-fx-zzz{animation-duration:1.2s}
  .shobot-bubble,.shobot-menu{transition:opacity .15s ease}
}
@media print{.shobot-root,.shobot-call{display:none!important}}
`;
