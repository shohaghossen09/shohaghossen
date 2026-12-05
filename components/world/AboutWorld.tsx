"use client";

import { buildBoards } from "./boardContent";
import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, Mail } from "lucide-react";
import { ArrowUp, Close, MapPin, Moon, Phone, RotateCcw, Sun, Volume, VolumeX } from "./icons";
import { MapView } from "./MapView";
import { Navbar } from "@/components/Navbar";
import { ContactModal } from "@/components/modals/ContactModal";
import { ProjectModal } from "@/components/modals/ProjectModal";
import { ALL_PROJECTS } from "@/data/projectsData";
import { PERSONAL_INFO, PROCESS_STEPS, PROJECTS, SERVICES } from "@/data/portfolioData";
import type { WorldFrameInfo, WorldInstance } from "./engine/world";

const MODEL_URL = "/models/shobot.glb";
const LS_THEME = "shobot:theme";
const LS_MUTE = "about:muted";

// mirrors ZONES in engine/world.ts (kept here so the UI does not pull the engine into the first bundle)
const ZONE_UI = [
  { id: "origin", name: "Origin & Vision", color: "#f2a07a" },
  { id: "craft", name: "What I Craft", color: "#9a8cf0" },
  { id: "stack", name: "Tech Garage", color: "#4fb3a0" },
  { id: "work", name: "Featured Work", color: "#f0c14b" },
  { id: "process", name: "How I Work", color: "#e47a9b" },
  { id: "contact", name: "Say Hello", color: "#6cb8e8" },
];

const TECH = Array.from(new Set(PROJECTS.flatMap((p) => p.tech)));

function Panel({ index, onTalk }: { index: number; onTalk: () => void }) {
  const z = ZONE_UI[index];
  const kicker = (
    <div className="aw-kicker">
      <span className="aw-dot" style={{ background: z.color }} />
      STATION {index + 1} / {ZONE_UI.length}
    </div>
  );
  switch (z.id) {
    case "origin":
      return (
        <>
          {kicker}
          <h2 className="aw-h">{PERSONAL_INFO.aboutHeadline}</h2>
          <p className="aw-p">{PERSONAL_INFO.aboutBio}</p>
          <div className="aw-chips">
            <span>{PERSONAL_INFO.experienceYears}</span>
            <span>{PERSONAL_INFO.projectsShipped}</span>
            <span>{PERSONAL_INFO.role}</span>
          </div>
          <div className="aw-meta">
            <MapPin size={13} /> {PERSONAL_INFO.location}
          </div>
          <div className="aw-meta aw-ok">
            <span className="aw-pulse" /> {PERSONAL_INFO.status}
          </div>
        </>
      );
    case "craft":
      return (
        <>
          {kicker}
          <h2 className="aw-h">WHAT I CRAFT</h2>
          <ul className="aw-list">
            {SERVICES.map((s) => (
              <li key={s.id}>
                <b>
                  {s.number} · {s.title}
                </b>
                <span>{s.shortDesc}</span>
                <em>{s.badge}</em>
              </li>
            ))}
          </ul>
        </>
      );
    case "stack":
      return (
        <>
          {kicker}
          <h2 className="aw-h">FULL-STACK TECH GARAGE</h2>
          <p className="aw-p">{PERSONAL_INFO.heroSubtitle}</p>
          <div className="aw-chips">
            {TECH.map((t) => (
              <span key={t}>{t}</span>
            ))}
          </div>
        </>
      );
    case "work":
      return (
        <>
          {kicker}
          <h2 className="aw-h">FEATURED WORK</h2>
          <ul className="aw-list">
            {PROJECTS.map((p) => (
              <li key={p.id}>
                <b style={{ color: p.color }}>
                  {p.title} <small>{p.year}</small>
                </b>
                <span>{p.tagline}</span>
                <em>
                  {p.metrics.value} · {p.metrics.label}
                </em>
              </li>
            ))}
          </ul>
          <Link href="/work" className="aw-link">
            SEE ALL WORK <ArrowUpRight size={14} />
          </Link>
        </>
      );
    case "process":
      return (
        <>
          {kicker}
          <h2 className="aw-h">HOW I WORK</h2>
          <ul className="aw-list">
            {PROCESS_STEPS.map((s) => (
              <li key={s.number}>
                <b>
                  {s.number} · {s.title} <small>{s.phase}</small>
                </b>
                <span>{s.description}</span>
              </li>
            ))}
          </ul>
        </>
      );
    default:
      return (
        <>
          {kicker}
          <h2 className="aw-h">PARKING BAY: SAY HELLO</h2>
          <p className="aw-p">You made it to the end of the road. Tell me about your project, I reply fast.</p>
          <a className="aw-meta aw-a" href={`mailto:${PERSONAL_INFO.email}`}>
            <Mail size={13} /> {PERSONAL_INFO.email}
          </a>
          <a className="aw-meta aw-a" href={`tel:${PERSONAL_INFO.phone.replace(/\s/g, "")}`}>
            <Phone size={13} /> {PERSONAL_INFO.phone}
          </a>
          <div className="aw-chips">
            {PERSONAL_INFO.socials
              .filter((s) => s.label !== "Email")
              .map((s) => (
                <a key={s.label} href={s.url} target="_blank" rel="noopener noreferrer">
                  {s.label}
                </a>
              ))}
          </div>
          <button type="button" className="aw-cta" onClick={onTalk}>
            LET&apos;S TALK <ArrowUpRight size={14} />
          </button>
        </>
      );
  }
}

export function AboutWorld({ onFail }: { onFail: (reason?: string) => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const labelsRef = useRef<HTMLDivElement>(null);
  const instRef = useRef<WorldInstance | null>(null);
  const stickRef = useRef<HTMLDivElement>(null);
  const knobRef = useRef<HTMLDivElement>(null);
  const arrowRef = useRef<HTMLSpanElement>(null);
  const distRef = useRef<HTMLSpanElement>(null);
  const failRef = useRef(onFail);
  failRef.current = onFail;

  const [loading, setLoading] = useState(true);
  const [zone, setZone] = useState<number | null>(null);
  const [shown, setShown] = useState(0);
  const [visited, setVisited] = useState<boolean[]>(() => ZONE_UI.map(() => false));
  const [hasTarget, setHasTarget] = useState(false);
  const [intro, setIntro] = useState(true);
  const [touch, setTouch] = useState(false);
  const [contactOpen, setContactOpen] = useState(false);
  const [workIdx, setWorkIdx] = useState<number | null>(null);
  const [keysGone, setKeysGone] = useState(false);
  // the key card is only a first-visit hint: it fades away a few seconds after the visitor starts driving
  useEffect(() => {
    let t = 0;
    const go = (e: KeyboardEvent) => {
      if (!/^(w|a|s|d|arrowup|arrowdown|arrowleft|arrowright)$/i.test(e.key)) return;
      window.removeEventListener("keydown", go);
      t = window.setTimeout(() => setKeysGone(true), 5000);
    };
    window.addEventListener("keydown", go);
    return () => { window.removeEventListener("keydown", go); window.clearTimeout(t); };
  }, []);
  const [muted, setMuted] = useState(false);
  const [soundHint, setSoundHint] = useState(true);
  const [mapOpen, setMapOpen] = useState(false);
  const getPose = useCallback(() => instRef.current?.getPose() ?? null, []);
  const getFeatures = useCallback(() => instRef.current?.getFeatures() ?? null, []);
  const closeMap = useCallback(() => setMapOpen(false), []);
  const openMap = useCallback(() => setMapOpen(true), []);
  const goStation = useCallback((i: number) => instRef.current?.teleport(i), []);
  const mutedRef = useRef(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const vigRef = useRef<HTMLDivElement>(null);
  const clockRef = useRef<HTMLDivElement>(null);
  const clockTxtRef = useRef<HTMLSpanElement>(null);
  const toastRef = useRef<HTMLDivElement>(null);
  const toastSeqRef = useRef(0);

  const applyMuted = useCallback((m: boolean) => {
    mutedRef.current = m;
    setMuted(m);
    instRef.current?.setMuted(m);
    try {
      window.localStorage.setItem(LS_MUTE, m ? "1" : "0");
    } catch {
      /* private mode: just don't remember */
    }
  }, []);

  // remembered sound choice, and the M key
  useEffect(() => {
    try {
      const m = window.localStorage.getItem(LS_MUTE) === "1";
      mutedRef.current = m;
      setMuted(m);
    } catch {
      /* ignore */
    }
    const onKey = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if (k === "enter" && !e.repeat) {
        const t = e.target as HTMLElement | null;
        if (!t || (t.tagName !== "BUTTON" && t.tagName !== "A" && t.tagName !== "INPUT" && t.tagName !== "TEXTAREA")) instRef.current?.openNearWork();
        return;
      }
      if ((k !== "m" && k !== "n") || e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable)) return;
      if (k === "m") setMapOpen((o) => !o);
      else applyMuted(!mutedRef.current);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [applyMuted]);

  // browsers only start audio after a gesture: hide the hint once the visitor does anything
  useEffect(() => {
    if (!soundHint) return;
    const done = () => setSoundHint(false);
    window.addEventListener("keydown", done, { once: true });
    window.addEventListener("pointerdown", done, { once: true });
    return () => {
      window.removeEventListener("keydown", done);
      window.removeEventListener("pointerdown", done);
    };
  }, [soundHint]);

  useEffect(() => {
    setTouch(window.matchMedia("(pointer: coarse)").matches);
  }, []);

  // the world is a fixed full-screen scene: lock the page behind it
  useEffect(() => {
    const prev = document.documentElement.style.overflow;
    const prevBody = document.body.style.overflow;
    document.documentElement.style.overflow = "hidden";
    document.body.style.overflow = "hidden";
    return () => {
      document.documentElement.style.overflow = prev;
      document.body.style.overflow = prevBody;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    let inst: WorldInstance | null = null;
    const boot = async () => {
      const canvas = canvasRef.current;
      const labels = labelsRef.current;
      if (!canvas || !labels) return;
      try {
        const { createWorld } = await import("./engine/world");
        // React Strict Mode (npm run dev) mounts, unmounts and re-mounts this component. The first mount's
        // cleanup has already run by now, so it must not build a world: tearing one down would release the
        // WebGL context of the canvas that the second mount is using, and the page would fall back to Classic.
        if (cancelled) return;
        let theme = 0;
        try {
          const t = Number(window.localStorage.getItem(LS_THEME));
          if (Number.isFinite(t) && t >= 0) theme = t;
        } catch {
          /* ignore */
        }
        const created = await createWorld({
          canvas,
          labels,
          modelUrl: MODEL_URL,
          boards: buildBoards(),
          works: ALL_PROJECTS.map((p) => ({
            title: p.title.replace(/\s*⚡/, ""),
            color: p.color,
            tagline: p.tagline,
            url: p.liveUrl ?? p.demoUrl ?? "shohaghossen.com",
            metric: p.metrics,
            tech: p.tech,
            badge: p.badge,
            year: p.year,
          })),
          onWork: (i: number | null) => setWorkIdx(i),
          themeIndex: theme,
          reducedMotion: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
          muted: mutedRef.current,
          onZone: (i) => {
            setZone(i);
            if (i !== null) setShown(i);
            if (i !== null) setIntro(false);
          },
          onVisited: setVisited,
          onFrame: (info: WorldFrameInfo) => {
            const has = info.arrow !== null;
            setHasTarget((p) => (p === has ? p : has));
            if (info.arrow !== null && arrowRef.current) arrowRef.current.style.transform = `rotate(${info.arrow}rad)`;
            if (distRef.current) distRef.current.textContent = Math.round(info.distance) + " m";
            // the world runs its own day / night clock; the HUD just follows it
            if (vigRef.current) vigRef.current.style.setProperty("--n", info.night.toFixed(3));
            if (rootRef.current) rootRef.current.dataset.dark = info.night > 0.5 ? "1" : "0";
            if (toastRef.current && info.toastSeq !== toastSeqRef.current) {
              toastSeqRef.current = info.toastSeq;
              const el = toastRef.current;
              el.textContent = info.toast;
              el.classList.remove("on");
              void el.offsetWidth;
              el.classList.add("on");
            }
            if (clockRef.current) {
              if (clockRef.current.dataset.phase !== info.phase) clockRef.current.dataset.phase = info.phase;
              const mins = Math.floor(info.hour * 60);
              if (clockTxtRef.current && clockTxtRef.current.dataset.m !== String(mins)) {
                clockTxtRef.current.dataset.m = String(mins);
                const hh = Math.floor(mins / 60) % 24, mm = mins % 60;
                clockTxtRef.current.textContent = `${info.phase.toUpperCase()} ${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
              }
            }
          },
          onReady: () => !cancelled && setLoading(false),
          onFail: () => failRef.current("The graphics context was lost."),
        });
        if (cancelled) {
          created.dispose();
          return;
        }
        inst = created;
        instRef.current = created;
      } catch (err) {
        console.error("[About world] could not start:", err);
        if (!cancelled) failRef.current(err instanceof Error ? err.message : String(err));
      }
    };
    void boot();
    return () => {
      cancelled = true;
      inst?.dispose();
      instRef.current = null;
    };
  }, []);

  // any key press dismisses the welcome card
  useEffect(() => {
    if (!intro) return;
    const hide = () => setIntro(false);
    const t = window.setTimeout(hide, 14000);
    window.addEventListener("keydown", hide, { once: true });
    window.addEventListener("pointerdown", hide, { once: true });
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("keydown", hide);
      window.removeEventListener("pointerdown", hide);
    };
  }, [intro]);

  // ---- touch joystick -------------------------------------------------------------------------------------
  const dragging = useRef<number | null>(null);
  const moveStick = useCallback((e: React.PointerEvent) => {
    const el = stickRef.current;
    const knob = knobRef.current;
    if (!el || !knob) return;
    const r = el.getBoundingClientRect();
    let dx = e.clientX - (r.left + r.width / 2);
    let dy = e.clientY - (r.top + r.height / 2);
    const max = r.width * 0.36;
    const len = Math.hypot(dx, dy);
    if (len > max) {
      dx = (dx / len) * max;
      dy = (dy / len) * max;
    }
    knob.style.transform = `translate(${dx}px, ${dy}px)`;
    instRef.current?.setAxis(-dy / max, -dx / max);
  }, []);
  const stopStick = useCallback(() => {
    dragging.current = null;
    if (knobRef.current) knobRef.current.style.transform = "translate(0,0)";
    instRef.current?.setAxis(0, 0);
  }, []);

  const panelOpen = zone !== null;

  return (
    <div className="aw-root" ref={rootRef} data-dark="0">
      <style>{CSS}</style>
      <Navbar onOpenContactModal={() => setContactOpen(true)} />

      {/* plain text for screen readers / crawlers; the visual story is the world */}
      <div className="aw-sr">
        <h1>{PERSONAL_INFO.aboutHeadline}</h1>
        <p>{PERSONAL_INFO.aboutBio}</p>
      </div>

      <canvas
        ref={canvasRef}
        className="aw-canvas"
        onPointerMove={(e: React.PointerEvent<HTMLCanvasElement>) => {
          if (e.pointerType !== "mouse") return;
          const r = e.currentTarget.getBoundingClientRect();
          const i = instRef.current?.pickWork(e.clientX - r.left, e.clientY - r.top) ?? -1;
          e.currentTarget.style.cursor = i >= 0 ? "pointer" : "";
        }}
        onClick={(e: React.MouseEvent<HTMLCanvasElement>) => {
          const r = e.currentTarget.getBoundingClientRect();
          instRef.current?.pickWork(e.clientX - r.left, e.clientY - r.top, true);
        }}
        aria-label="Interactive 3D world: drive SHOBOT's buggy around the stations" role="img" />
      <div ref={labelsRef} className="aw-labels" aria-hidden="true" />
      <div ref={vigRef} className="aw-vig" aria-hidden="true" />

      {loading && (
        <div className="aw-loading" role="status">
          <div className="aw-spin" />
          <span>Warming up SHOBOT&apos;s buggy…</span>
        </div>
      )}

      {!loading && intro && !panelOpen && (
        <div className="aw-intro">
          <b>Hi, I&apos;m SHOBOT!</b>
          <span>
            {touch ? "Use the stick to drive" : "Drive with W A S D or the arrow keys"} and park on a glowing station to learn about Shohag.
          </span>
          {soundHint && !muted && <span className="aw-sound">♪ Sound on: press any key or tap to start the music (N to mute)</span>}
        </div>
      )}

      {/* station card */}
      <aside className={"aw-panel" + (panelOpen ? " is-open" : "")} aria-hidden={!panelOpen} aria-live="polite">
        <button type="button" className="aw-x" onClick={() => setZone(null)} aria-label="Close station card" tabIndex={panelOpen ? 0 : -1}>
          <Close size={15} />
        </button>
        <div className="aw-panel-body" style={{ ["--c" as string]: ZONE_UI[shown].color }}>
          <Panel index={shown} onTalk={() => setContactOpen(true)} />
        </div>
      </aside>

      {/* HUD */}
      <div className="aw-top">
        <div className="aw-progress" role="group" aria-label="Stations">
          {ZONE_UI.map((z, i) => (
            <button
              key={z.id}
              type="button"
              className={"aw-pip" + (visited[i] ? " is-done" : "") + (zone === i ? " is-here" : "")}
              style={{ ["--c" as string]: z.color }}
              onClick={() => instRef.current?.teleport(i)}
              aria-label={"Drive to " + z.name}
              title={z.name}
            />
          ))}
          <span className="aw-count">
            {visited.filter(Boolean).length}/{ZONE_UI.length}
          </span>
        </div>
      </div>

      {hasTarget && !panelOpen && (
        <div className="aw-compass" aria-hidden="true">
          <span ref={arrowRef} className="aw-arrow">
            <ArrowUp size={16} />
          </span>
          <span ref={distRef} />
        </div>
      )}

      <div ref={toastRef} className="aw-toast" aria-live="polite" />

      <div className="aw-actions">
        <button type="button" onClick={() => applyMuted(!muted)} title={muted ? "Turn sound on (N)" : "Mute (N)"} aria-pressed={muted}>
          {muted ? <VolumeX size={14} /> : <Volume size={14} />} {muted ? "SOUND OFF" : "SOUND ON"}
        </button>
        <div ref={clockRef} className="aw-clock" data-phase="morning" role="status" aria-label="Time of day">
          <span className="aw-clock-sun"><Sun size={14} /></span>
          <span className="aw-clock-moon"><Moon size={14} /></span>
          <span ref={clockTxtRef}>MORNING</span>
        </div>
        <button type="button" onClick={() => instRef.current?.respawn()} title="Reset (R)">
          <RotateCcw size={14} /> RESET
        </button>
        <button type="button" onClick={() => (mapOpen ? closeMap() : openMap())} title="Map (M)">
          <MapPin size={14} /> MAP
        </button>
      </div>

      {!touch && (
        <div className={"aw-keys" + (keysGone ? " is-gone" : "")} aria-hidden="true">
          <span><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> drive</span>
          <span><kbd>Space</kbd> jump</span>
          <span><kbd>Shift</kbd> boost</span>
          <span><kbd>B</kbd> handbrake</span>
          <span><kbd>H</kbd> horn</span>
          <span><kbd>M</kbd> map</span>
          <span><kbd>N</kbd> sound</span>
          <span><kbd>R</kbd> reset</span>
        </div>
      )}

      {touch && (
        <>
          <div
            ref={stickRef}
            className="aw-stick"
            onPointerDown={(e: React.PointerEvent<HTMLDivElement>) => {
              dragging.current = e.pointerId;
              try {
                (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
              } catch {
                /* capture is only a nicety */
              }
              moveStick(e);
            }}
            onPointerMove={(e: React.PointerEvent<HTMLDivElement>) => dragging.current === e.pointerId && moveStick(e)}
            onPointerUp={stopStick}
            onPointerCancel={stopStick}
          >
            <div ref={knobRef} className="aw-knob" />
          </div>
          <div className="aw-btns">
            <button type="button" onPointerDown={() => instRef.current?.jump()}>
              JUMP
            </button>
            <button
              type="button"
              onPointerDown={() => instRef.current?.horn(true)}
              onPointerUp={() => instRef.current?.horn(false)}
              onPointerCancel={() => instRef.current?.horn(false)}
              onPointerLeave={() => instRef.current?.horn(false)}
            >
              HORN
            </button>
            <button
              type="button"
              onPointerDown={() => instRef.current?.setBoost(true)}
              onPointerUp={() => instRef.current?.setBoost(false)}
              onPointerCancel={() => instRef.current?.setBoost(false)}
              onPointerLeave={() => instRef.current?.setBoost(false)}
            >
              BOOST
            </button>
            <button
              type="button"
              onPointerDown={() => instRef.current?.setHandbrake(true)}
              onPointerUp={() => instRef.current?.setHandbrake(false)}
              onPointerCancel={() => instRef.current?.setHandbrake(false)}
              onPointerLeave={() => instRef.current?.setHandbrake(false)}
            >
              DRIFT
            </button>
          </div>
        </>
      )}

      <MapView getPose={getPose} visited={visited} zone={zone} open={mapOpen} onOpen={openMap} onClose={closeMap} onGo={goStation} getFeatures={getFeatures} />

      <ContactModal isOpen={contactOpen} onClose={() => setContactOpen(false)} />
      <ProjectModal project={workIdx !== null ? ALL_PROJECTS[workIdx] ?? null : null} onClose={() => setWorkIdx(null)} />
    </div>
  );
}

const CSS = `
.aw-root{position:fixed;inset:0;height:100dvh;z-index:30;overflow:hidden;--sat:env(safe-area-inset-top,0px);--sab:env(safe-area-inset-bottom,0px);--sal:env(safe-area-inset-left,0px);--sar:env(safe-area-inset-right,0px);background:linear-gradient(180deg,#cfe5f1 0%,#e9eadf 46%,#f7e3cc 100%);touch-action:none;user-select:none;-webkit-user-select:none}
.aw-root::before{content:"";position:absolute;inset:0;background:radial-gradient(60% 45% at 50% 0%,rgba(255,255,255,.7),transparent 70%);pointer-events:none}
.aw-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.aw-canvas{position:absolute;inset:0;width:100%;height:100%;display:block;outline:none}
.aw-labels{position:absolute;inset:0;pointer-events:none;overflow:hidden}
.aw-vig{--n:0;position:absolute;inset:0;z-index:2;pointer-events:none;background:radial-gradient(125% 95% at 50% 46%,transparent 52%,rgba(6,9,28,calc(.24 + var(--n) * .4)) 100%),linear-gradient(180deg,rgba(255,236,200,calc(.07 * (1 - var(--n)))),transparent 35%)}
.aw-vig::after{content:"";position:absolute;inset:0;opacity:.09;mix-blend-mode:overlay;background-image:url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='160' height='160'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='.9' numOctaves='2' stitchTiles='stitch'/><feColorMatrix values='0 0 0 0 .5 0 0 0 0 .5 0 0 0 0 .5 0 0 0 1 0'/></filter><rect width='160' height='160' filter='url(%23n)'/></svg>")}
.aw-label{position:absolute;left:0;top:0;display:flex;align-items:center;gap:7px;padding:5px 11px 5px 6px;border-radius:999px;background:rgba(255,255,255,.88);border:1px solid rgba(255,255,255,.95);box-shadow:0 6px 18px rgba(60,40,20,.18);font:700 11px/1 ui-monospace,SFMono-Regular,Menlo,monospace;letter-spacing:.06em;text-transform:uppercase;color:#1c1917;white-space:nowrap;will-change:transform}
.aw-label::before{content:attr(data-index);display:grid;place-items:center;width:18px;height:18px;border-radius:50%;background:var(--c,#444);color:#fff;font-size:10px}
.aw-label.is-visited::after{content:"✓";color:#2f9e63;font-size:12px;margin-left:2px}
.aw-label-tag{background:#fff7e6;border-color:#ffd9a0;padding:5px 11px;color:#7a3f12;letter-spacing:.08em;animation:aw-bob 2.6s ease-in-out infinite}
.aw-label-tag::before{display:none}
.aw-label-work{--c:#6366f1;padding:5px 11px 5px 6px;max-width:190px;white-space:nowrap}
.aw-label-work::before{content:"";width:9px;height:9px;margin-left:3px;background:var(--c)}
.aw-label-work.is-near{background:#1c1917;color:#fff;border-color:#1c1917}
.aw-label-work.is-near::after{content:"Enter ⏎";margin-left:6px;padding:1px 6px;border-radius:999px;background:var(--c);color:#fff;font-size:10px}
@keyframes aw-bob{0%,100%{margin-top:0}50%{margin-top:-4px}}
.aw-label-start{background:#1c1917;color:#fff;border-color:#1c1917;padding:5px 11px}
.aw-label-start::before{display:none}
.aw-loading{position:absolute;inset:0;z-index:5;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;background:linear-gradient(180deg,#cfe5f1,#f7e3cc);font:700 12px ui-monospace,Menlo,monospace;letter-spacing:.12em;text-transform:uppercase;color:#44403c}
.aw-spin{width:34px;height:34px;border-radius:50%;border:3px solid rgba(60,40,20,.15);border-top-color:#6daa8a;animation:aw-r .8s linear infinite}
@keyframes aw-r{to{transform:rotate(360deg)}}
.aw-intro{position:absolute;left:50%;bottom:calc(140px + var(--sab));transform:translateX(-50%);z-index:4;display:flex;flex-direction:column;gap:3px;max-width:min(92vw,420px);padding:12px 18px;border-radius:18px;background:rgba(255,255,255,.9);border:1px solid #fff;box-shadow:0 10px 30px rgba(60,40,20,.2);font:500 13px/1.4 ui-sans-serif,system-ui,sans-serif;color:#292524;text-align:center;animation:aw-in .5s ease both}
.aw-intro b{font-size:14px;color:#1c1917}
.aw-sound{margin-top:2px;font:700 10.5px ui-monospace,Menlo,monospace;letter-spacing:.04em;color:#a16207}
@keyframes aw-in{from{opacity:0;transform:translate(-50%,10px)}to{opacity:1;transform:translate(-50%,0)}}
.aw-top{position:absolute;top:84px;left:50%;transform:translateX(-50%);z-index:3;pointer-events:none}
.aw-progress{pointer-events:auto;display:flex;align-items:center;gap:8px;padding:8px 14px;border-radius:999px;background:rgba(255,255,255,.82);border:1px solid #fff;box-shadow:0 6px 18px rgba(60,40,20,.14);backdrop-filter:blur(10px)}
.aw-pip{width:16px;height:16px;border-radius:50%;border:2px solid var(--c);background:transparent;cursor:pointer;padding:0;transition:transform .2s,background .2s}
.aw-pip{position:relative}
.aw-pip::after{content:"";position:absolute;inset:-9px}
.aw-pip:hover{transform:scale(1.2)}
.aw-pip.is-done{background:var(--c)}
.aw-pip.is-here{box-shadow:0 0 0 4px color-mix(in srgb,var(--c) 30%,transparent)}
.aw-count{margin-left:4px;font:700 11px ui-monospace,Menlo,monospace;color:#57534e;letter-spacing:.06em}
.aw-compass{position:absolute;left:50%;bottom:calc(84px + var(--sab));transform:translateX(-50%);z-index:3;display:flex;align-items:center;gap:8px;padding:6px 12px 6px 8px;border-radius:999px;background:rgba(255,255,255,.85);border:1px solid #fff;box-shadow:0 6px 18px rgba(60,40,20,.14);font:700 11px ui-monospace,Menlo,monospace;color:#44403c}
.aw-arrow{display:grid;place-items:center;width:24px;height:24px;border-radius:50%;background:#1c1917;color:#fff;transition:transform .1s linear}
.aw-actions{position:absolute;top:84px;right:16px;z-index:3;display:flex;flex-direction:column;gap:8px;align-items:flex-end}
.aw-actions button{display:flex;align-items:center;gap:6px;padding:8px 13px;border-radius:999px;background:rgba(255,255,255,.85);border:1px solid #fff;box-shadow:0 6px 18px rgba(60,40,20,.14);font:700 11px ui-monospace,Menlo,monospace;letter-spacing:.06em;color:#1c1917;cursor:pointer;backdrop-filter:blur(10px)}
.aw-actions button:hover{background:#fff}
.aw-clock{display:flex;align-items:center;gap:6px;padding:8px 13px;border-radius:999px;background:rgba(255,255,255,.85);border:1px solid #fff;box-shadow:0 6px 18px rgba(60,40,20,.14);font:700 11px ui-monospace,Menlo,monospace;letter-spacing:.06em;color:#1c1917;backdrop-filter:blur(10px)}
.aw-stars{display:flex;align-items:center;gap:6px;padding:8px 13px;border-radius:999px;background:rgba(255,255,255,.85);border:1px solid #fff;box-shadow:0 6px 18px rgba(60,40,20,.14);font:700 11px ui-monospace,Menlo,monospace;letter-spacing:.06em;color:#1c1917;backdrop-filter:blur(10px)}
.aw-stars svg{color:#f59e0b;fill:#fbbf24}
.aw-toast{position:absolute;left:50%;top:84px;transform:translate(-50%,-8px) scale(.94);padding:9px 18px;border-radius:999px;background:rgba(28,25,23,.86);color:#fff;font:800 13px ui-sans-serif,system-ui,sans-serif;letter-spacing:.02em;opacity:0;pointer-events:none;z-index:70;white-space:nowrap;box-shadow:0 10px 28px rgba(0,0,0,.28)}
.aw-toast:empty{display:none}
.aw-toast.on{animation:aw-toast 2.4s ease both}
@keyframes aw-toast{0%{opacity:0;transform:translate(-50%,-8px) scale(.94)}10%{opacity:1;transform:translate(-50%,0) scale(1.04)}18%{transform:translate(-50%,0) scale(1)}80%{opacity:1;transform:translate(-50%,0) scale(1)}100%{opacity:0;transform:translate(-50%,-6px) scale(.98)}}
.aw-clock span{display:inline-flex}
.aw-clock-moon{display:none!important}
.aw-clock[data-phase=night] .aw-clock-sun{display:none!important}
.aw-clock[data-phase=night] .aw-clock-moon{display:inline-flex!important}
.aw-clock-sun{color:#f59e0b}
.aw-clock[data-phase=morning] .aw-clock-sun{color:#fbbf24}
.aw-clock[data-phase=afternoon] .aw-clock-sun{color:#f59e0b}
.aw-clock[data-phase=evening] .aw-clock-sun{color:#ea580c}
.aw-clock[data-phase=night] .aw-clock-moon{color:#c7d2fe}
.aw-clock span:last-child{min-width:12ch;font-variant-numeric:tabular-nums}
.aw-root[data-dark="1"] .aw-progress,.aw-root[data-dark="1"] .aw-actions button,.aw-root[data-dark="1"] .aw-clock,.aw-root[data-dark="1"] .aw-stars,.aw-root[data-dark="1"] .aw-compass,.aw-root[data-dark="1"] .aw-keys,.aw-root[data-dark="1"] .aw-intro{background:rgba(18,22,44,.72);border-color:rgba(160,180,255,.25);color:#e5e9ff;box-shadow:0 6px 18px rgba(0,0,10,.4)}
.aw-root[data-dark="1"] .aw-count,.aw-root[data-dark="1"] .aw-intro b{color:#e5e9ff}
.aw-root[data-dark="1"] .aw-intro{color:#c7cdf5}
.aw-root[data-dark="1"] .aw-keys{transition:opacity .8s ease,transform .8s ease}
.aw-keys.is-gone{opacity:0;transform:translateY(12px);pointer-events:none}
.aw-keys kbd{background:#242a52;border-color:#3a4280;color:#e5e9ff}
.aw-mini{position:absolute;left:16px;top:84px;z-index:3;width:168px;height:168px;padding:0;border:3px solid #fff;border-radius:22px;overflow:hidden;background:#bfe8f7;box-shadow:0 10px 28px rgba(60,40,20,.28);cursor:pointer;transition:transform .2s}
.aw-mini[hidden]{display:none}
.aw-mini:hover{transform:scale(1.04)}
.aw-mini canvas{display:block;width:100%;height:100%}
.aw-mini-tag{position:absolute;left:6px;bottom:6px;padding:3px 8px;border-radius:999px;background:rgba(255,255,255,.9);font:800 9px ui-monospace,Menlo,monospace;letter-spacing:.08em;color:#1c1917}
.aw-map{position:absolute;inset:0;z-index:60;display:grid;place-items:center;padding:14px;background:rgba(40,30,20,.45);backdrop-filter:blur(4px);animation:aw-fade .2s ease both}
@keyframes aw-fade{from{opacity:0}to{opacity:1}}
.aw-map-card{display:flex;flex-direction:column;gap:10px;width:min(94vw,calc(100dvh - 150px),720px);padding:14px;border-radius:26px;background:rgba(255,255,255,.95);border:1px solid #fff;box-shadow:0 30px 80px rgba(40,30,20,.4)}
.aw-map-head{position:relative;display:flex;align-items:center;min-height:30px;gap:12px;padding-right:38px;font:700 11px ui-monospace,Menlo,monospace;letter-spacing:.1em;color:#57534e}
.aw-map-head b{font-size:13px;color:#1c1917}
.aw-map-x{top:0;right:0}
.aw-map-canvas{display:block;width:100%;aspect-ratio:1;border-radius:18px;touch-action:manipulation}
.aw-map-legend{display:flex;flex-wrap:wrap;gap:6px}
.aw-map-legend button{display:flex;align-items:center;gap:6px;padding:5px 11px 5px 5px;border-radius:999px;background:#f5f5f4;border:1px solid #e7e5e4;font:700 10.5px ui-monospace,Menlo,monospace;letter-spacing:.04em;color:#292524;cursor:pointer}
.aw-map-legend button:hover{background:#fff;border-color:var(--c)}
.aw-map-legend i{display:grid;place-items:center;width:18px;height:18px;border-radius:50%;background:var(--c);color:#fff;font-style:normal;font-size:10px}
.aw-map-legend em{color:#2f9e63;font-style:normal}
.aw-keys{position:absolute;left:18px;bottom:18px;z-index:3;display:flex;flex-direction:column;gap:6px;padding:10px 14px;border-radius:16px;background:rgba(255,255,255,.78);border:1px solid #fff;font:600 11px ui-monospace,Menlo,monospace;color:#57534e;backdrop-filter:blur(10px)}
.aw-keys kbd{display:inline-block;min-width:20px;padding:2px 5px;margin-right:3px;border-radius:6px;background:#fff;border:1px solid #d6d3d1;border-bottom-width:2px;text-align:center;font:700 10px ui-monospace,Menlo,monospace;color:#1c1917}
.aw-panel{position:absolute;z-index:60;right:18px;top:50%;width:min(380px,calc(100vw - 36px));max-height:calc(100dvh - 190px);transform:translate(24px,-46%);opacity:0;pointer-events:none;transition:transform .35s cubic-bezier(.2,.8,.2,1),opacity .25s;border-radius:24px;background:rgba(255,255,255,.93);border:1px solid #fff;box-shadow:0 24px 60px rgba(60,40,20,.28);backdrop-filter:blur(14px);overflow:hidden;display:flex;flex-direction:column}
.aw-panel.is-open{transform:translate(0,-46%);opacity:1;pointer-events:auto}
.aw-panel-body{overflow:auto;padding:22px 22px 24px;border-top:5px solid var(--c);-webkit-overflow-scrolling:touch}
.aw-x{position:absolute;right:12px;top:14px;z-index:2;display:grid;place-items:center;width:28px;height:28px;border-radius:50%;background:#f5f5f4;border:0;cursor:pointer;color:#292524}
.aw-kicker{display:flex;align-items:center;gap:8px;font:700 10px ui-monospace,Menlo,monospace;letter-spacing:.14em;color:#78716c;margin-bottom:10px}
.aw-dot{width:9px;height:9px;border-radius:50%}
.aw-h{font:800 19px/1.2 ui-sans-serif,system-ui,sans-serif;letter-spacing:-.01em;color:#1c1917;margin:0 0 10px;padding-right:26px}
.aw-p{font:400 13.5px/1.6 ui-sans-serif,system-ui,sans-serif;color:#44403c;margin:0 0 12px}
.aw-chips{display:flex;flex-wrap:wrap;gap:6px;margin:4px 0 12px}
.aw-chips span,.aw-chips a{padding:5px 10px;border-radius:999px;background:#f5f5f4;border:1px solid #e7e5e4;font:600 11px ui-monospace,Menlo,monospace;color:#292524;text-decoration:none}
.aw-chips a:hover{background:#1c1917;color:#fff}
.aw-meta{display:flex;align-items:center;gap:7px;font:500 12px ui-monospace,Menlo,monospace;color:#57534e;margin:6px 0}
.aw-a{text-decoration:underline;text-decoration-color:#d97706;text-underline-offset:3px;color:#1c1917}
.aw-ok{color:#15803d}
.aw-pulse{width:8px;height:8px;border-radius:50%;background:#22c55e;animation:aw-p 1.6s ease-in-out infinite}
@keyframes aw-p{50%{opacity:.35;transform:scale(1.4)}}
.aw-list{list-style:none;margin:0 0 12px;padding:0;display:flex;flex-direction:column;gap:12px}
.aw-list li{display:flex;flex-direction:column;gap:3px;padding-bottom:12px;border-bottom:1px dashed #e7e5e4}
.aw-list li:last-child{border-bottom:0;padding-bottom:0}
.aw-list b{font:800 12.5px/1.3 ui-sans-serif,system-ui,sans-serif;letter-spacing:.02em;color:#1c1917}
.aw-list small{font:600 10px ui-monospace,Menlo,monospace;color:#78716c;margin-left:6px}
.aw-list span{font:400 12.5px/1.5 ui-sans-serif,system-ui,sans-serif;color:#57534e}
.aw-list em{font:600 10.5px ui-monospace,Menlo,monospace;color:#a16207;font-style:normal}
.aw-link,.aw-cta{display:inline-flex;align-items:center;gap:6px;padding:10px 16px;border-radius:999px;background:#1c1917;color:#fff;border:0;font:800 11px ui-monospace,Menlo,monospace;letter-spacing:.08em;text-decoration:none;cursor:pointer}
.aw-link:hover,.aw-cta:hover{background:#44403c}
.aw-stick{position:absolute;left:22px;bottom:26px;z-index:3;width:132px;height:132px;border-radius:50%;background:rgba(255,255,255,.55);border:2px solid rgba(255,255,255,.9);box-shadow:0 8px 24px rgba(60,40,20,.18);display:grid;place-items:center;touch-action:none}
.aw-knob{width:56px;height:56px;border-radius:50%;background:#1c1917;box-shadow:0 4px 12px rgba(0,0,0,.35);pointer-events:none}
.aw-btns{position:absolute;right:20px;bottom:30px;z-index:3;display:flex;flex-direction:column;gap:10px}
.aw-btns button{width:64px;height:64px;border-radius:50%;background:rgba(255,255,255,.8);border:2px solid #fff;box-shadow:0 8px 20px rgba(60,40,20,.2);font:800 11px ui-monospace,Menlo,monospace;letter-spacing:.06em;color:#1c1917;touch-action:none}
.aw-btns button:active{background:#1c1917;color:#fff}
@media (max-width:700px){
  .aw-panel{right:0;left:0;top:auto;bottom:0;width:100%;max-height:56dvh;border-radius:24px 24px 0 0;transform:translateY(105%);padding-bottom:var(--sab)}
  .aw-panel.is-open{transform:translateY(0)}
  .aw-panel-body{padding:20px 18px 22px}
  .aw-actions{top:calc(76px + var(--sat));right:calc(10px + var(--sar));gap:6px}
  .aw-actions button,.aw-clock,.aw-stars{padding:7px 11px;font-size:10.5px}
  .aw-mini{left:auto;right:calc(10px + var(--sar));top:calc(176px + var(--sat));width:112px;height:112px;border-radius:18px}
  .aw-map-head span{display:none}
  .aw-top{top:calc(76px + var(--sat));left:calc(10px + var(--sal));transform:none}
  .aw-progress{gap:7px;padding:7px 11px}
  .aw-compass{bottom:auto;top:calc(124px + var(--sat));left:calc(10px + var(--sal));transform:none}
  .aw-intro{bottom:calc(300px + var(--sab));font-size:12.5px;padding:10px 14px}
  /* the page-nav pill sits at the bottom centre, so the controls ride above it */
  .aw-stick{left:calc(18px + var(--sal));bottom:calc(86px + var(--sab));width:120px;height:120px}
  .aw-knob{width:50px;height:50px}
  .aw-btns{right:calc(14px + var(--sar));bottom:calc(86px + var(--sab));display:grid;grid-template-columns:repeat(2,58px);gap:8px}
  .aw-btns button{width:58px;height:58px;font-size:10px}
  .aw-map{padding:10px}
  .aw-map-card{width:min(96vw,calc(100dvh - 120px));padding:10px;border-radius:22px}
  .aw-label{font-size:10px;padding:4px 9px 4px 5px}
}
/* phones on their side: little height to play with, so everything tightens up and the card slides in from the right */
@media (max-height:520px) and (orientation:landscape){
  .aw-actions{top:calc(66px + var(--sat));right:calc(10px + var(--sar));flex-direction:row;flex-wrap:wrap;justify-content:flex-end;max-width:60vw}
  .aw-top{top:calc(66px + var(--sat));left:calc(116px + var(--sal));transform:none}
  .aw-mini{top:calc(66px + var(--sat));left:calc(10px + var(--sal));right:auto;width:96px;height:96px;border-radius:16px}
  .aw-compass{bottom:auto;top:calc(108px + var(--sat));left:calc(116px + var(--sal));transform:none}
  .aw-intro{bottom:calc(84px + var(--sab));max-width:min(60vw,400px)}
  .aw-stick{left:calc(22px + var(--sal));bottom:calc(18px + var(--sab));width:112px;height:112px}
  .aw-btns{right:calc(18px + var(--sar));bottom:calc(18px + var(--sab));display:grid;grid-template-columns:repeat(2,56px);gap:8px}
  .aw-btns button{width:56px;height:56px;font-size:10px}
  .aw-panel{left:auto;right:calc(10px + var(--sar));top:calc(60px + var(--sat));bottom:calc(10px + var(--sab));width:min(340px,46vw);max-height:none;transform:translate(24px,0);border-radius:20px}
  .aw-panel.is-open{transform:translate(0,0)}
  .aw-map-card{width:min(94vw,calc(100dvh - 20px))}
  .aw-map-legend{display:none}
}
@media (hover:none){.aw-mini:hover{transform:none}.aw-pip:hover{transform:none}}
/* phones: a blur filter over a canvas that redraws 60 times a second is re-computed every frame, which is what makes the game stutter. Plain, slightly denser glass looks the same and costs nothing */
@media (pointer:coarse),(max-width:820px){
.aw-progress,.aw-actions button,.aw-clock,.aw-stars,.aw-keys,.aw-panel,.aw-map,.nv-shell,.nv-brand,.nv-cta,.shobot-bubble,.shobot-menu,.shobot-call{backdrop-filter:none!important;-webkit-backdrop-filter:none!important}
.aw-progress,.aw-actions button,.aw-clock,.aw-stars{background:rgba(255,255,255,.94)}
.aw-map{background:rgba(40,30,20,.72)}
.nv-shell::before{animation:none}
}
@media (prefers-reduced-motion:reduce){.aw-panel{transition:opacity .2s}.aw-spin{animation-duration:2s}}
`;
