/**
 * createShobot(): wires GLB -> Rig -> Renderer -> Brain to real DOM elements and the page.
 * Everything per-frame is written straight to the DOM (no React state in the animation loop).
 */
import { CHAPTERS } from "@/data/portfolioData";
import { Brain, type BrainEnv, type FxKind } from "./brain";
import { scanSegments, type Seg } from "./platforms";
import { parseGLB } from "./glb";
import { clamp, fromTRS, mat3, mat4, rotEuler, transformPoint, type Vec3 } from "./math";
import { C, deriveMouth } from "./pose";
import { Renderer } from "./renderer";
import { Rig } from "./rig";
import { THEMES, buildTheme, type BuiltTheme } from "./theme";

export interface ShobotOptions {
  modelUrl: string;
  /** fixed-position box that gets moved around */
  wrapper: HTMLElement;
  canvas: HTMLCanvasElement;
  shadow: HTMLElement;
  fxLayer: HTMLElement;
  /** elements (speech bubble, menu) that float above the head; only processed while data-open="1" */
  anchors: HTMLElement[];
  reduced: boolean;
  themeIndex: number;
  onSay(text: string | null): void;
  onSleeping(sleeping: boolean): void;
  onError(err: unknown): void;
}

export interface ShobotInstance {
  brain: Brain;
  setTheme(index: number): void;
  setRoute(path: string): void;
  dispose(): void;
}

const BASE_W = 250;
const BASE_H = 290;
const FOOT_MARGIN = 30;
const HEART_SVG =
  '<svg viewBox="0 0 24 24" width="100%" height="100%" aria-hidden="true"><path fill="currentColor" d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg>';

export async function createShobot(opts: ShobotOptions): Promise<ShobotInstance> {
  const { wrapper, canvas, shadow, fxLayer, anchors } = opts;

  const res = await fetch(opts.modelUrl);
  if (!res.ok) throw new Error("SHOBOT: model download failed (" + res.status + ")");
  const data = parseGLB(await res.arrayBuffer());

  const renderer = new Renderer(canvas);
  const rig = new Rig(data, renderer);
  let theme: BuiltTheme = buildTheme(THEMES[opts.themeIndex % THEMES.length]);
  renderer.outlineColor = theme.outline;

  let disposed = false;
  let route = "/";
  let activeChapter = "hero";
  let chapterTimer = 0;

  // ---- brain ------------------------------------------------------------------------------------------
  const brain = new Brain(
    {
      say: (t) => opts.onSay(t),
      fx: (k) => spawnFx(k),
      sleeping: (s) => {
        wrapper.dataset.sleeping = s ? "1" : "0";
        opts.onSleeping(s);
      },
    },
    opts.reduced,
  );

  // ---- layout -----------------------------------------------------------------------------------------
  let vw = window.innerWidth;
  let vh = window.innerHeight;
  let scale = 1;
  let W = BASE_W;
  let H = BASE_H;
  let footY = H - FOOT_MARGIN;
  let dpr = Math.min(window.devicePixelRatio || 1, 2);

  const layout = () => {
    vw = window.innerWidth;
    vh = window.innerHeight;
    scale = vw < 400 ? 0.58 : vw < 640 ? 0.64 : 1;
    W = Math.round(BASE_W * scale);
    H = Math.round(BASE_H * scale);
    const foot = FOOT_MARGIN * scale;
    footY = H - foot;
    wrapper.style.width = W + "px";
    wrapper.style.height = H + "px";
    wrapper.style.setProperty("--s", String(scale));
    wrapper.style.setProperty("--foot", foot + "px");
    renderer.setSize(W, H, dpr);

    // solve the camera height so the feet land exactly on footY (bisection)
    let lo = 0;
    let hi = 9;
    for (let i = 0; i < 22; i++) {
      const ty = (lo + hi) / 2;
      renderer.setCamera([0, ty + 5.4, 22], [0, ty, 0], 28);
      const y = renderer.project([0, 0, 0])[1];
      // larger target height -> feet move down the screen
      if (y < footY) lo = ty;
      else hi = ty;
    }
    // after bisection `lo` puts the feet at footY
    renderer.setCamera([0, lo + 5.4, 22], [0, lo, 0], 28);
    shadow.style.top = footY + "px";
    shadow.style.setProperty("--sw", Math.round(86 * scale) + "px");
    // the real soft shadow is drawn by the renderer; the CSS blob is only a fallback when it is unavailable
    shadow.style.display = renderer.shadowOk ? "none" : "";
  };
  layout();

  // ---- page awareness ---------------------------------------------------------------------------------
  let navRect: DOMRect | null = null;
  const refreshNav = () => {
    const nav = document.querySelector('nav[aria-label="Page Navigation"]');
    const r = nav?.getBoundingClientRect();
    navRect = r && r.width > 40 && r.height > 20 && r.top > vh * 0.5 ? r : null;
  };
  refreshNav();
  const navTimer = window.setInterval(refreshNav, 600);

  // the page footer (a fixed glass card at the very end of the home page): SHOBOT sits on top of it
  let footRect: DOMRect | null = null;
  let perched = false;
  const refreshFooter = () => {
    if (route === "/about" || route.startsWith("/about/") || calmRoute()) {
      footRect = null;
    } else {
      const f = document.querySelector("footer");
      const card = f?.firstElementChild as HTMLElement | null | undefined;
      const r = card?.getBoundingClientRect();
      const op = f ? parseFloat(getComputedStyle(f).opacity) : 0;
      footRect = f && r && op > 0.55 && r.width > 200 && r.height > 40 && r.top > 120 && r.top < vh - 40 ? r : null;
    }
    if (!!footRect !== perched && started) {
      perched = !!footRect;
      if (footRect) {
        const x = Math.min(footRect.right - 130, Math.max(footRect.left + 130, footRect.left + footRect.width * 0.8));
        brain.perch(true, x);
      } else {
        brain.perch(false);
      }
    }
  };
  const footTimer = window.setInterval(refreshFooter, 180);

  // surfaces on the page he can explore (headings, cards, images): refreshed on scroll and on a timer
  let segs: Seg[] = [];
  let segsDirty = true;
  let lastScan = 0;
  const rescan = () => {
    segs = scanSegments(vw, vh, scale);
    lastScan = performance.now();
    segsDirty = false;
  };
  const segTimer = window.setInterval(() => {
    if (!document.hidden && !brain.sleeping) rescan();
  }, 380);

  // ---- calm mode -------------------------------------------------------------------------------------
  // On content pages (CV, work, ...) he must never walk over text, cards or the nav. He measures what is on
  // screen in the strip he occupies along the bottom edge and keeps to the widest clear gap beside it.
  const calmRoute = () => route !== "/" && route !== "/about" && !route.startsWith("/about/");
  let lane: { l: number; r: number } | null = null;
  const LANE_SEL = "h1,h2,h3,h4,h5,h6,p,li,a,button,input,textarea,label,img,svg,video,figure,article,section>div,[class*='rounded']";
  const LANE_SKIP = ".shobot-root,.shobot-menu,.shobot-call,.aw-root";
  const refreshLane = () => {
    let next: { l: number; r: number } | null = null;
    let away = false;
    if (calmRoute()) {
      const bandTop = vh - (H + 24 * scale);
      const occ: [number, number][] = [];
      const add = (l: number, r: number) => occ.push([Math.max(0, l), Math.min(vw, r)]);
      if (navRect) add(navRect.left - 22, navRect.right + 22);
      let nodes: NodeListOf<Element> | null = null;
      try {
        nodes = document.querySelectorAll(LANE_SEL);
      } catch {
        nodes = null;
      }
      let n = 0;
      if (nodes) {
        for (let i = 0; i < nodes.length && n < 400; i++) {
          const el = nodes[i];
          const r = el.getBoundingClientRect();
          if (r.width < 8 || r.height < 8 || r.bottom < bandTop || r.top > vh) continue;
          if (r.width > vw * 0.92 && r.height > vh * 0.45) continue; // page-sized wrapper
          n++;
          if (el.closest(LANE_SKIP) || el.closest("nav")) continue;
          const cs = getComputedStyle(el);
          if (cs.visibility === "hidden" || cs.display === "none" || parseFloat(cs.opacity) < 0.3) continue;
          // an empty decorative box (no text, no image) does not block him
          const dec = !(el.textContent || "").trim() && !/^(IMG|SVG|VIDEO|INPUT|TEXTAREA)$/i.test(el.tagName);
          if (dec) continue;
          add(r.left - 10, r.right + 10);
        }
      }
      occ.sort((a, b) => a[0] - b[0]);
      const gaps: { l: number; r: number }[] = [];
      let x = 0;
      for (const [l, r] of occ) {
        if (l > x) gaps.push({ l: x, r: l });
        if (r > x) x = r;
      }
      if (x < vw) gaps.push({ l: x, r: vw });
      const need = 120 * scale;
      let best: { l: number; r: number } | null = null;
      for (const g of gaps) if (g.r - g.l >= need && (!best || g.r - g.l > best.r - best.l)) best = g;
      if (best) {
        const pad = 52 * scale;
        next = { l: best.l + Math.min(pad, (best.r - best.l) / 2 - 10), r: best.r - Math.min(pad, (best.r - best.l) / 2 - 10) };
        if (next.r < next.l) next = { l: (best.l + best.r) / 2, r: (best.l + best.r) / 2 };
      } else if (navRect) {
        // no clear gap anywhere (phones): he steps out of the way instead of standing in front of the page
        next = { l: navRect.left + 52 * scale, r: Math.max(navRect.left + 52 * scale, navRect.right - 52 * scale) };
        away = true;
      } else {
        next = { l: 52 * scale, r: Math.max(52 * scale, 52 * scale + 40) };
        away = true;
      }
    }
    wrapper.dataset.away = away ? "1" : "0";
    const same = (!lane && !next) || (lane && next && Math.abs(lane.l - next.l) < 6 && Math.abs(lane.r - next.r) < 6);
    lane = next;
    if (!same && started) brain.laneChanged(env);
  };
  const laneTimer = window.setInterval(() => {
    if (!document.hidden) refreshLane();
  }, 420);

  const groundAt = (cx: number, reach: number) => {
    const base = 30;
    if (footRect && cx > footRect.left + 30 && cx < footRect.right - 30) {
      return Math.max(base, vh - footRect.top - 2);
    }
    let best = base;
    if (navRect && cx > navRect.left + 18 && cx < navRect.right - 18) {
      best = Math.max(best, vh - navRect.top - 3);
    }
    if (lane && !(navRect && cx > navRect.left + 18 && cx < navRect.right - 18)) return best;
    for (const s of segs) {
      if (cx >= s.l && cx <= s.r && s.h <= reach && s.h > best) best = s.h;
    }
    return best;
  };

  const ptr = { x: -999, y: -999, last: -1e9 };
  const onPointerMove = (e: PointerEvent) => {
    if (e.pointerType === "touch") return;
    ptr.x = e.clientX;
    ptr.y = e.clientY;
    ptr.last = performance.now();
    brain.activity("pointer");
  };
  const onPointerDown = () => brain.activity("key");
  const onKey = () => brain.activity("key");

  let lastScrollY = window.scrollY;
  let lastScrollT = performance.now();
  let fastFor = 0;
  const onScroll = () => {
    const now = performance.now();
    const y = window.scrollY;
    const dtS = Math.max(0.001, (now - lastScrollT) / 1000);
    const v = Math.abs(y - lastScrollY) / dtS;
    lastScrollY = y;
    lastScrollT = now;
    segsDirty = true;
    brain.activity("scroll");
    fastFor = v > 2600 ? fastFor + dtS : Math.max(0, fastFor - dtS * 2);
    if (fastFor > 0.35) {
      fastFor = 0;
      brain.onFastScroll();
    }
    if (route !== "/") return;
    const max = document.documentElement.scrollHeight - window.innerHeight;
    const progress = max > 0 ? clamp(y / max, 0, 1) : 0;
    const chapter = CHAPTERS.find((c) => progress >= c.range[0] && progress < c.range[1]) ?? CHAPTERS[CHAPTERS.length - 1];
    if (chapter.id !== activeChapter) {
      activeChapter = chapter.id;
      window.clearTimeout(chapterTimer);
      chapterTimer = window.setTimeout(() => brain.onChapter(chapter.id), 650);
    }
  };

  const onResize = () => {
    layout();
    refreshNav();
  };

  window.addEventListener("pointermove", onPointerMove, { passive: true });
  window.addEventListener("pointerdown", onPointerDown, { passive: true });
  window.addEventListener("keydown", onKey, { passive: true });
  window.addEventListener("scroll", onScroll, { passive: true });
  window.addEventListener("resize", onResize);

  // ---- FX particles -----------------------------------------------------------------------------------
  const anchorY = new Map<HTMLElement, number>();
  let headTop: [number, number] = [W / 2, H * 0.3];
  let headC: [number, number] = [W / 2, H * 0.4];
  const spawnFx = (kind: FxKind) => {
    if (disposed || fxLayer.childElementCount > 10) return;
    const el = document.createElement("span");
    el.className = "shobot-fx shobot-fx-" + kind;
    const jitter = (Math.random() - 0.5) * 36 * scale;
    el.style.left = headTop[0] + (kind === "zzz" ? 22 * scale : jitter) + "px";
    el.style.top = headTop[1] + (kind === "zzz" ? 6 : 0) + "px";
    if (kind === "heart") {
      el.innerHTML = HEART_SVG;
      el.style.color = "#ff7aa8";
    } else if (kind === "spark") {
      el.textContent = "✦";
      el.style.color = "#ffd166";
    } else if (kind === "note") {
      el.textContent = Math.random() < 0.5 ? "♪" : "♫";
      el.style.color = "#8f7bff";
    } else {
      el.textContent = Math.random() < 0.5 ? "z" : "Z";
      el.style.color = "#6f7fb8";
    }
    fxLayer.appendChild(el);
    window.setTimeout(() => el.remove(), 1900);
  };

  // ---- frame loop -------------------------------------------------------------------------------------
  const G = mat4();
  const rot = mat3();
  const tmpV: Vec3 = [0, 0, 0];
  const headLocal: Vec3 = [0, 4.8, 0];
  const topLocal: Vec3 = [0, 6.4, 0];
  let started = false;
  let raf = 0;
  let last = performance.now();
  let slow = 0;
  let fast = 0;
  let skip = false;

  const env: BrainEnv = {
    vw, scale,
    groundAt,
    segs: () => (calmRoute() ? [] : segs),
    lane: () => lane,
    pointerX: 0, pointerY: 0, pointerFresh: false,
    headX: 0, headY: 0,
  };

  const frame = (now: number) => {
    if (disposed) return;
    raf = requestAnimationFrame(frame);
    if (renderer.lost) {
      opts.onError(new Error("WebGL context lost"));
      return;
    }
    if (document.hidden) {
      last = now;
      return;
    }
    const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000));
    last = now;

    env.vw = vw;
    env.scale = scale;
    env.pointerX = ptr.x;
    env.pointerY = ptr.y;
    env.pointerFresh = now - ptr.last < 5000;
    const left = brain.cx - W / 2;
    env.headX = left + headC[0];
    env.headY = vh - H + (FOOT_MARGIN * scale - brain.ground) + headC[1];

    if (!started) {
      started = true;
      refreshLane();
      brain.start(env);
      wrapper.style.visibility = "visible";
      brain.onRoute(route);
      if (route === "/") onScroll();
    }
    if (segsDirty && now - lastScan > 70 && !brain.sleeping) rescan();
    brain.update(dt, env);

    // sleepy robots only need 30fps
    if (brain.sleeping) {
      skip = !skip;
      if (skip) {
        place(left);
        return;
      }
    }

    const pose = brain.pose;
    deriveMouth(pose);
    rig.update(pose);

    // root transform: hop, yaw (facing + spin), lean, roll, squash/stretch about the feet
    rotEuler(rot, pose[C.rootPitch], brain.yaw + pose[C.rootYaw], pose[C.rootRoll]);
    fromTRS(G, [0, pose[C.rootY], 0], rot, [
      Math.max(0.2, 1 + pose[C.rootScale]),
      Math.max(0.2, 1 + pose[C.rootScale + 1]),
      Math.max(0.2, 1 + pose[C.rootScale + 2]),
    ]);

    const glow = clamp(0.5 + pose[C.glow] * 0.5, 0, 1);
    const pulse = 0.78 + 0.22 * Math.sin(now / 420);
    theme.materials.bulbR.emissive = scaleVec(theme.bulbR, 0.1 + 0.2 * glow * pulse);
    theme.materials.bulbL.emissive = scaleVec(theme.bulbL, 0.1 + 0.2 * glow * pulse);

    renderer.begin();
    const air = Math.max(0, pose[C.rootY]);
    const fade = 1 / (1 + air * 0.35);
    rig.draw(renderer, G, theme, glow * pulse, { strength: 0.5 * fade, contact: 0.3 * fade });

    // anchors (bubble / menu), shadow, head position for FX + gaze
    transformPoint(G, topLocal, tmpV);
    const top = renderer.project(tmpV);
    headTop = [top[0], top[1]];
    transformPoint(G, headLocal, tmpV);
    const hc = renderer.project(tmpV);
    headC = [hc[0], hc[1]];
    place(left);
    for (const a of anchors) {
      if (a.dataset.open !== "1") {
        anchorY.delete(a);
        continue;
      }
      // hysteresis: ignore small head bobs so bubble/menu stay steady under the cursor, follow real moves
      const want = H - top[1] + 12 * scale;
      const prev = anchorY.get(a);
      if (prev === undefined || Math.abs(want - prev) > 4) {
        anchorY.set(a, want);
        a.style.bottom = want.toFixed(0) + "px";
      }
      const bw = a.offsetWidth || 220;
      const lo = 10 + bw / 2;
      const hi = vw - 10 - bw / 2;
      const center = lo > hi ? vw / 2 : clamp(brain.cx, lo, hi);
      const shift = center - brain.cx;
      a.style.transform = `translateX(calc(-50% + ${shift.toFixed(1)}px))`;
      a.style.setProperty("--tail", (-shift).toFixed(1) + "px");
    }

    // adaptive quality: step down if the device struggles
    if (dt > 1 / 26) {
      slow++;
      fast = 0;
    } else {
      fast++;
      if (fast > 30) slow = Math.max(0, slow - 1);
    }
    if (slow > 70) {
      slow = 0;
      if (dpr > 1) {
        dpr = 1;
        layout();
      }
    }
  };

  const place = (left: number) => {
    const ty = FOOT_MARGIN * scale - brain.ground;
    wrapper.style.transform = `translate3d(${left.toFixed(1)}px, ${ty.toFixed(1)}px, 0)`;
    const air = Math.max(0, brain.pose[C.rootY]);
    const s = 1 / (1 + air * 0.28);
    shadow.style.transform = `translate(-50%, -50%) scale(${s.toFixed(3)})`;
    shadow.style.opacity = (0.34 * s).toFixed(3);
  };

  wrapper.style.visibility = "hidden";
  raf = requestAnimationFrame(frame);

  // debugging hook for visual tests: ?shobot-debug in the URL
  if (typeof location !== "undefined" && location.search.includes("shobot-debug")) {
    (window as unknown as Record<string, unknown>).__shobot = { brain, rig, renderer };
  }

  return {
    brain,
    setTheme(i: number) {
      theme = buildTheme(THEMES[((i % THEMES.length) + THEMES.length) % THEMES.length]);
      renderer.outlineColor = theme.outline;
    },
    setRoute(path: string) {
      route = path;
      refreshLane();
      if (!started) return;
      if (path === "/") onScroll();
      brain.onRoute(path);
    },
    dispose() {
      disposed = true;
      cancelAnimationFrame(raf);
      window.clearInterval(navTimer);
      window.clearInterval(footTimer);
      window.clearInterval(segTimer);
      window.clearInterval(laneTimer);
      window.clearTimeout(chapterTimer);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onResize);
      fxLayer.replaceChildren();
      renderer.dispose();
    },
  };
}

function scaleVec(v: Vec3, s: number): Vec3 {
  return [v[0] * s, v[1] * s, v[2] * s];
}
