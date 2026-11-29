"use client";

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Sparkles, ArrowUpRight, House, Compass, Briefcase, FileText } from "lucide-react";
import { PERSONAL_INFO } from "@/data/portfolioData";

interface NavbarProps {
  currentChapterId?: string;
  onNavigateChapter?: (chapterId: string) => void;
  onOpenContactModal?: () => void;
  reducedMotion?: boolean;
}

const ITEMS = [
  { href: "/", label: "Home", Icon: House, accent: "#f59e0b" },
  { href: "/about", label: "Journey", Icon: Compass, accent: "#10b981" },
  { href: "/work", label: "Work", Icon: Briefcase, accent: "#8b5cf6" },
  { href: "/cv", label: "CV", Icon: FileText, accent: "#0ea5e9" },
] as const;

const CSS = `
.nv-dock{position:fixed;left:50%;bottom:max(1.5rem,env(safe-area-inset-bottom));transform:translateX(-50%);z-index:60;max-width:calc(100vw - 1rem);
  animation:nv-rise .9s cubic-bezier(.2,.9,.25,1.15) .15s both}
/* warm cream glass in the site's own palette, dense enough that nothing behind it shows through */
.nv-shell{position:relative;display:flex;align-items:center;gap:2px;padding:6px;border-radius:999px;isolation:isolate;
  background:linear-gradient(180deg,#fdfbf7,#eee6da);
  backdrop-filter:blur(26px) saturate(1.6);-webkit-backdrop-filter:blur(26px) saturate(1.6);
  box-shadow:0 24px 44px -16px rgba(44,38,32,.38),0 0 34px -12px var(--ac),0 1px 0 rgba(255,255,255,.95) inset,0 0 0 1px rgba(255,255,255,.7) inset;
  transition:box-shadow .6s ease,transform .5s cubic-bezier(.3,1.5,.5,1)}
.nv-shell[data-hover="1"]{transform:translateY(-2px)}
@media (pointer:coarse){.nv-shell,.nv-brand,.nv-cta{backdrop-filter:none!important;-webkit-backdrop-filter:none!important}.nv-shell::before{animation:none}}
/* a slowly travelling aurora hairline around the dock */
.nv-shell::before{content:"";position:absolute;inset:-1px;border-radius:inherit;padding:1.5px;z-index:-1;pointer-events:none;
  background:linear-gradient(100deg,#f59e0b,#fb7185,#a78bfa,#38bdf8,#34d399,#f59e0b);background-size:300% 100%;animation:nv-flow 6s linear infinite;
  -webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);-webkit-mask-composite:xor;mask-composite:exclude;opacity:.55}
/* top gloss */
.nv-shell::after{content:"";position:absolute;left:14%;right:14%;top:1px;height:42%;border-radius:999px;pointer-events:none;z-index:0;
  background:linear-gradient(180deg,rgba(255,255,255,.7),rgba(255,255,255,0));filter:blur(2px)}
/* a soft light that follows the pointer */
.nv-spot{position:absolute;inset:0;border-radius:inherit;pointer-events:none;z-index:0;opacity:0;transition:opacity .35s ease;
  background:radial-gradient(110px circle at var(--sx,50%) 50%,rgba(255,255,255,.95),rgba(255,255,255,0) 70%)}
.nv-shell[data-hover="1"] .nv-spot{opacity:1}
/* ghost highlight that glides to the item under the pointer */
.nv-hl{position:absolute;top:6px;bottom:6px;left:0;width:0;border-radius:999px;background:rgba(28,25,23,.07);z-index:1;pointer-events:none;opacity:0;
  transition:transform .35s cubic-bezier(.3,1.3,.5,1),width .35s cubic-bezier(.3,1.3,.5,1),opacity .25s ease}
.nv-hl[data-on="1"]{opacity:1}
/* the glowing pill behind the active page */
.nv-pill{position:absolute;top:6px;bottom:6px;left:0;width:0;border-radius:999px;z-index:1;pointer-events:none;opacity:0;
  background:linear-gradient(135deg,#2b2622,#1c1917);
  transition:transform .65s cubic-bezier(.34,1.45,.5,1),width .65s cubic-bezier(.34,1.45,.5,1),box-shadow .5s ease,opacity .3s ease;
  box-shadow:0 0 0 1.5px var(--ac),0 8px 18px -6px var(--ac),0 4px 10px -4px rgba(28,25,23,.5),0 1px 0 rgba(255,255,255,.18) inset}
.nv-pill[data-ready="1"]{opacity:1}
.nv-pill[data-go="1"]{animation:nv-squish .6s cubic-bezier(.3,1.4,.5,1)}
.nv-pill[data-go="2"]{animation:nv-squish2 .6s cubic-bezier(.3,1.4,.5,1)}
.nv-pill::after{content:"";position:absolute;inset:0;border-radius:inherit;background:linear-gradient(115deg,transparent 30%,rgba(255,255,255,.22) 50%,transparent 70%);background-size:250% 100%;animation:nv-sheen 3.2s ease-in-out infinite}
.nv-item{position:relative;z-index:2;display:flex;align-items:center;padding:10px 17px;border-radius:999px;font-size:12px;font-weight:700;letter-spacing:.09em;text-transform:uppercase;
  color:#57514b;text-decoration:none;white-space:nowrap;-webkit-tap-highlight-color:transparent;transition:color .35s ease,padding .45s cubic-bezier(.3,1.2,.5,1)}
.nv-item:hover{color:#0c0a09}
.nv-item:focus-visible{outline:2px solid #1c1917;outline-offset:2px}
.nv-item[aria-current=page]{color:#fafaf9}
.nv-item[aria-current=page] .nv-ic{color:var(--ac)}
.nv-in{display:flex;align-items:center;transition:transform .25s cubic-bezier(.3,1.6,.5,1);will-change:transform}
.nv-ic{width:15px;height:15px;flex:none;margin-right:7px;transition:transform .4s cubic-bezier(.3,1.7,.5,1),margin .45s cubic-bezier(.3,1.2,.5,1)}
.nv-lab{display:inline-block;overflow:hidden;max-width:96px;opacity:1;transition:max-width .45s cubic-bezier(.3,1.2,.5,1),opacity .3s ease}
.nv-item:hover .nv-ic{transform:translateY(-2px) scale(1.2)}
.nv-item[data-k=journey]:hover .nv-ic{transform:rotate(120deg) scale(1.2)}
.nv-item[data-k=work]:hover .nv-ic{animation:nv-wiggle .5s ease}
.nv-item[data-k=cv]:hover .nv-ic{transform:translateY(-2px) rotate(-8deg) scale(1.2)}
.nv-dot{width:5px;height:5px;margin-left:8px;border-radius:50%;background:var(--ac);box-shadow:0 0 8px var(--ac);display:none;animation:nv-blink 2s ease-in-out infinite}
.nv-item[aria-current=page] .nv-dot{display:block}
/* while the page scrolls down the dock tucks into icons, then opens again when you stop, hover or scroll back up */
.nv-shell[data-compact="1"] .nv-item:not([aria-current=page]){padding-left:13px;padding-right:13px}
.nv-shell[data-compact="1"] .nv-item:not([aria-current=page]) .nv-lab{max-width:0;opacity:0}
.nv-shell[data-compact="1"] .nv-item:not([aria-current=page]) .nv-ic{margin-right:0}
/* the header pills */
.nv-brand{animation:nv-drop .8s cubic-bezier(.2,.9,.25,1.1) .1s both}
.nv-cta{position:relative;overflow:hidden;animation:nv-drop .8s cubic-bezier(.2,.9,.25,1.1) .25s both}
.nv-cta::after{content:"";position:absolute;inset:0;background:linear-gradient(110deg,transparent 35%,rgba(251,191,36,.5) 50%,transparent 65%);transform:translateX(-120%);animation:nv-cta 4.5s ease-in-out 1.5s infinite;pointer-events:none}
.nv-badge{position:relative}
.nv-badge::after{content:"";position:absolute;inset:-3px;border-radius:50%;border:1.5px solid rgba(16,185,129,.55);animation:nv-ring 2.6s ease-out infinite;pointer-events:none}
@keyframes nv-rise{from{opacity:0;transform:translate(-50%,40px) scale(.9);filter:blur(8px)}to{opacity:1;transform:translate(-50%,0) scale(1);filter:blur(0)}}
@keyframes nv-drop{from{opacity:0;transform:translateY(-22px) scale(.94);filter:blur(6px)}to{opacity:1;transform:none;filter:blur(0)}}
@keyframes nv-flow{to{background-position:300% 0}}
@keyframes nv-sheen{0%,60%{background-position:150% 0}100%{background-position:-100% 0}}
@keyframes nv-squish{0%{scale:1 1}30%{scale:1.14 .8}60%{scale:.95 1.1}100%{scale:1 1}}
@keyframes nv-squish2{0%{scale:1 1}30%{scale:1.14 .8}60%{scale:.95 1.1}100%{scale:1 1}}
@keyframes nv-blink{0%,100%{opacity:1;transform:scale(1)}50%{opacity:.45;transform:scale(.7)}}
@keyframes nv-wiggle{0%,100%{transform:rotate(0)}25%{transform:rotate(-14deg) scale(1.15)}60%{transform:rotate(12deg) scale(1.15)}}
@keyframes nv-cta{0%,55%{transform:translateX(-120%)}100%{transform:translateX(120%)}}
@keyframes nv-ring{0%{transform:scale(.9);opacity:.9}100%{transform:scale(1.5);opacity:0}}
@media (max-width:420px){.nv-item{padding:10px 12px;letter-spacing:.06em}.nv-ic{display:none}.nv-shell[data-compact="1"] .nv-item:not([aria-current=page]){padding-left:12px;padding-right:12px}.nv-shell[data-compact="1"] .nv-item:not([aria-current=page]) .nv-lab{max-width:96px;opacity:1}}
@media (hover:none){.nv-spot,.nv-hl{display:none}}
@media (prefers-reduced-motion:reduce){.nv-dock,.nv-brand,.nv-cta{animation:none}.nv-shell::before,.nv-pill::after,.nv-cta::after,.nv-badge::after,.nv-dot,.nv-pill[data-go="1"],.nv-pill[data-go="2"]{animation:none}.nv-pill,.nv-hl,.nv-lab,.nv-item,.nv-ic{transition:none}}
`;

export const Navbar: React.FC<NavbarProps> = ({
  onNavigateChapter,
  onOpenContactModal,
}) => {
  const pathname = usePathname();
  const shellRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<(HTMLAnchorElement | null)[]>([]);
  const innerRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const [pill, setPill] = useState<{ x: number; w: number; ready: boolean }>({ x: 0, w: 0, ready: false });
  const [hover, setHover] = useState(false);
  const [compact, setCompact] = useState(false);
  const [hl, setHl] = useState<{ x: number; w: number; on: boolean }>({ x: 0, w: 0, on: false });
  const [go, setGo] = useState(0);
  const hoverRef = useRef(false);

  const active = ITEMS.findIndex((it) => (it.href === "/" ? pathname === "/" : pathname === it.href || pathname.startsWith(it.href + "/")));
  const accent = active >= 0 ? ITEMS[active].accent : ITEMS[0].accent;

  // the dark pill glides (with a little overshoot) to whichever page is open
  const place = useCallback(() => {
    const el = itemRefs.current[active];
    if (!el || active < 0) {
      setPill((p) => ({ ...p, ready: false }));
      return;
    }
    setPill({ x: el.offsetLeft, w: el.offsetWidth, ready: true });
  }, [active]);

  useLayoutEffect(() => {
    place();
    // a little squash-and-stretch every time the pill lands on a new page
    setGo((n) => n + 1);
  }, [place]);

  // widths animate when the dock compacts: keep the pill glued to its item while they do
  useEffect(() => {
    let raf = 0;
    const t0 = performance.now();
    const tick = () => {
      place();
      if (performance.now() - t0 < 700) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [compact, place]);

  // tuck in while scrolling down, open again on stop / scroll up / hover
  useEffect(() => {
    let lastY = window.scrollY;
    let idle = 0;
    const onScroll = () => {
      const y = window.scrollY;
      const dy = y - lastY;
      lastY = y;
      if (Math.abs(dy) < 3) return;
      if (dy > 0 && y > 80 && !hoverRef.current) setCompact(true);
      else if (dy < 0) setCompact(false);
      window.clearTimeout(idle);
      idle = window.setTimeout(() => setCompact(false), 900);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.clearTimeout(idle);
    };
  }, []);

  useEffect(() => {
    window.addEventListener("resize", place);
    // fonts and the first paint can change the widths a moment later
    const t = window.setTimeout(place, 400);
    return () => {
      window.removeEventListener("resize", place);
      window.clearTimeout(t);
    };
  }, [place]);

  // dock-style magnification: items near the pointer swell a little, their neighbours follow
  const onMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== "mouse") return;
    const shell = shellRef.current;
    if (!shell) return;
    const rect = shell.getBoundingClientRect();
    shell.style.setProperty("--sx", `${e.clientX - rect.left}px`);
    let near = -1;
    let best = 1e9;
    itemRefs.current.forEach((el, i) => {
      if (!el) return;
      const r = el.getBoundingClientRect();
      const d = Math.abs(e.clientX - (r.left + r.width / 2));
      if (d < best) { best = d; near = i; }
    });
    const nel = near >= 0 ? itemRefs.current[near] : null;
    if (nel && near !== active) setHl({ x: nel.offsetLeft, w: nel.offsetWidth, on: true });
    else setHl((h) => (h.on ? { ...h, on: false } : h));
    itemRefs.current.forEach((el, i) => {
      const inner = innerRefs.current[i];
      if (!el || !inner) return;
      const r = el.getBoundingClientRect();
      const d = e.clientX - (r.left + r.width / 2);
      const k = Math.exp(-(d * d) / (2 * 62 * 62));
      inner.style.transform = `translateY(${(-3 * k).toFixed(2)}px) scale(${(1 + 0.14 * k).toFixed(3)})`;
    });
  };
  const onLeave = () => {
    setHover(false);
    hoverRef.current = false;
    setHl((h) => ({ ...h, on: false }));
    innerRefs.current.forEach((inner) => {
      if (inner) inner.style.transform = "";
    });
  };

  return (
    <>
      <style>{CSS}</style>

      {/* Top Header Bar: Glass Brand Pill on Left, Glass CTA on Right */}
      <header className="fixed top-0 left-0 right-0 z-50 px-4 md:px-8 pb-4 pt-[max(1rem,env(safe-area-inset-top))] pointer-events-none">
        <div className="max-w-7xl mx-auto flex items-center justify-between">
          {/* Frosted Glass Brand Logo Pill (Left Side) */}
          <Link
            href="/"
            className="nv-brand pointer-events-auto flex items-center gap-3 cursor-pointer group glass-card bg-white/70 hover:bg-white/90 border border-white/80 shadow-lg hover:shadow-xl backdrop-blur-xl px-3.5 py-2 rounded-full transition-all duration-300 hover:-translate-y-0.5"
            aria-label="Home"
            onClick={() => {
              if (pathname === "/" && onNavigateChapter) {
                onNavigateChapter("hero");
              }
            }}
          >
            <div className="nv-badge w-8 h-8 rounded-full bg-stone-900 text-stone-100 flex items-center justify-center font-mono text-xs font-semibold tracking-wider group-hover:scale-110 group-hover:rotate-[-6deg] transition-transform duration-300 shadow-md">
              SH
            </div>
            <div className="flex flex-col">
              <span className="font-semibold text-xs tracking-widest uppercase text-stone-900 flex items-center gap-2">
                {PERSONAL_INFO.name}
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-600 animate-pulse" />
              </span>
              <span className="text-[10px] font-mono text-stone-600 tracking-wider hidden sm:inline">
                FULL-STACK DEV
              </span>
            </div>
          </Link>

          {/* Frosted Glass Action CTA with Pure Black Text (Right Side) */}
          <div className="pointer-events-auto flex items-center gap-2 md:gap-3">
            <button
              onClick={onOpenContactModal}
              className="nv-cta flex items-center gap-1.5 px-4 sm:px-5 py-2 sm:py-2.5 rounded-full glass-card bg-white/80 hover:bg-white text-stone-950 border border-white/90 text-xs font-bold tracking-wide transition-all duration-300 shadow-lg hover:shadow-xl hover:-translate-y-0.5 active:scale-95 backdrop-blur-xl cursor-pointer group"
            >
              <Sparkles className="w-3.5 h-3.5 text-amber-600 group-hover:rotate-12 group-hover:scale-125 transition-transform" />
              <span className="text-stone-950 font-bold">LET&apos;S TALK</span>
              <ArrowUpRight className="w-3.5 h-3.5 text-stone-950 opacity-70 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-transform" />
            </button>
          </div>
        </div>
      </header>

      {/* Page links: a floating dock at the bottom centre with a gliding active pill */}
      <nav aria-label="Page Navigation" className="nv-dock pointer-events-auto">
        <div
          ref={shellRef}
          className="nv-shell"
          data-hover={hover ? "1" : "0"}
          data-compact={compact && !hover ? "1" : "0"}
          style={{ "--ac": accent } as React.CSSProperties}
          onPointerEnter={(e) => {
            if (e.pointerType !== "mouse") return;
            hoverRef.current = true;
            setHover(true);
          }}
          onPointerMove={onMove}
          onPointerLeave={onLeave}
        >
          <span className="nv-spot" aria-hidden="true" />
          <span className="nv-hl" aria-hidden="true" data-on={hl.on ? "1" : "0"} style={{ transform: `translateX(${hl.x}px)`, width: hl.w }} />
          <span
            className="nv-pill"
            aria-hidden="true"
            data-go={go > 1 ? (go % 2 ? "1" : "2") : "0"}
            data-ready={pill.ready ? "1" : "0"}
            style={{ transform: `translateX(${pill.x}px)`, width: pill.w }}
          />
          {ITEMS.map(({ href, label, Icon }, i) => (
            <Link
              key={href}
              href={href}
              ref={(el) => {
                itemRefs.current[i] = el;
              }}
              data-k={label.toLowerCase()}
              aria-current={i === active ? "page" : undefined}
              className="nv-item"
              style={{ "--ac": ITEMS[i].accent } as React.CSSProperties}
            >
              <span
                className="nv-in"
                ref={(el) => {
                  innerRefs.current[i] = el;
                }}
              >
                <Icon className="nv-ic" aria-hidden="true" />
                <span className="nv-lab">{label}</span>
                <span className="nv-dot" aria-hidden="true" />
              </span>
            </Link>
          ))}
        </div>
      </nav>
    </>
  );
};
