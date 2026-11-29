/**
 * SHOBOT's brain: a tiny task-queue state machine that decides what the robot does, where it walks,
 * what it says, when it gets sleepy, and how it reacts to the visitor. It outputs a Pose + position.
 */
import type { Seg } from "./platforms";
import {
  BACK_LINE, BYE_LINE, CHAPTER_LINES, CLICK_LINES, EXPLORE_LINES, FAST_SCROLL_LINES, FOOTER_LINES, HELLO_LINES, INTRO_FOLLOWUP,
  INTRO_LINES, NAP_LINE, DIZZY_LINES, TAP_LINES, FLEX_LINES, ROBOT_LINES, FLIP_LINES, SNEEZE_LINES, SALUTE_LINES, KICK_LINES, SHIMMY_LINES, ROUTE_LINES, TICKLE_LINES, TIPS, WAKE_LINES, pick,
} from "../dialogue";
import { CLIP_META, composePose, type Action, type ClipCtx } from "./behaviors";
import { clamp, damp, smooth } from "./math";
import { C, lerpPose, newPose, type Pose } from "./pose";

export type FxKind = "heart" | "spark" | "zzz" | "note";

export interface BrainEvents {
  say(text: string | null): void;
  fx(kind: FxKind): void;
  sleeping(sleeping: boolean): void;
}

export interface BrainEnv {
  vw: number;
  /** 1 on desktop, smaller on phones */
  scale: number;
  /** ground height in px above the viewport bottom for a robot centred at cx, among surfaces up to `reach` px high */
  groundAt(cx: number, reach: number): number;
  /** page surfaces he can explore right now (headings, cards, images) */
  segs(): readonly Seg[];
  /** calm mode (content pages): the only stretch of the bottom edge he may use, clear of text, cards and the nav; null = free roam */
  lane(): { l: number; r: number } | null;
  pointerX: number;
  pointerY: number;
  /** pointer moved recently */
  pointerFresh: boolean;
  /** client-space centre of the robot's head */
  headX: number;
  headY: number;
}

type Task =
  | { k: "goto"; x: number; run?: boolean }
  | { k: "act"; a: Action; dur: number; fx?: FxKind }
  | { k: "say"; text: string; dur?: number; a?: Action }
  | { k: "sleep" }
  | { k: "perch" }
  | { k: "leap"; x: number; h: number }
  | { k: "wait"; dur: number; a?: Action };

const WALK_SPEED = 92;
const RUN_SPEED = 250;
const WALK_RATE = 8;
const RUN_RATE = 13;
const SLEEP_AFTER = 42; // seconds without any visitor activity
const FADE = 0.28;

const STATIONS: Record<string, number> = {
  hero: 0.08, about: 0.92, services: 0.08, work: 0.92, process: 0.08, value: 0.92, contact: 0.08,
};

const FAST_ACTIONS: Action[] = ["run", "jump", "spin", "dance", "cheer", "backflip", "robot", "flex", "shimmy", "kick", "dizzy", "sneeze"];

export class Brain {
  // outputs --------------------------------------------------------------------------------------------------
  cx = -120;
  /** smoothed ground height in px */
  ground = 0;
  yaw = 0;
  action: Action = "idle";
  readonly pose: Pose = newPose();
  sleeping = false;
  speaking = false;
  /** 0..1, how happy right now (hover / chatting) */
  happy = 0;

  // internals ------------------------------------------------------------------------------------------------
  private queue: Task[] = [];
  private cur: Task | null = null;
  private taskT = 0;
  private actionT = 0;
  private time = 0;
  private phase = 0;
  private facing: 1 | -1 = 1;
  private target = newPose();
  private from = newPose();
  private blend = 1;
  private nextBlink = 2;
  private blinkU = -1;
  private gx = 0;
  private gy = 0;
  private gazeW = 1;
  private idleFor = 0;
  private attending = false;
  private introDone = false;
  private introFollow = 0;
  private pendingChapter: string | null = null;
  private lastChapter = "hero";
  private lastRoute: string | null = null;
  private hopT = 1;
  private lastGroundTarget = 0;
  private nearCooldown = 0;
  private fastCooldown = 12;
  private tipCooldown = 70;
  private fxTimer = 0;
  private clicks: number[] = [];
  private placed = false;
  private leap: { t: number; dur: number; x0: number; g0: number; x1: number; g1: number } | null = null;
  private perched = false;
  private env: BrainEnv | null = null;
  /** test hook */
  debug: { action: Action; t: number } | null = null;

  constructor(private events: BrainEvents, private reduced: boolean) {}

  // -- public API ------------------------------------------------------------------------------------------
  start(env: BrainEnv) {
    this.env = env;
    if (this.reduced) {
      this.cx = this.station(0.08, env);
      this.placed = true;
      this.push([{ k: "act", a: "wave", dur: 1.6 }, { k: "say", text: INTRO_LINES[0] }]);
    } else {
      this.cx = -90 * env.scale;
      this.push([
        { k: "goto", x: this.station(0.12, env), run: true },
        { k: "act", a: "jump", dur: 1.0, fx: "spark" },
        { k: "say", text: pick(INTRO_LINES), a: "wave" },
      ]);
    }
    this.introFollow = 9;
    this.ground = env.groundAt(this.cx, 40);
    this.lastGroundTarget = this.ground;
  }

  activity(kind: "scroll" | "key" | "click" | "pointer-near" | "pointer") {
    this.idleFor = 0;
    if (this.sleeping && kind !== "pointer") this.wakeUp(kind === "click");
  }

  /** returns true when the click was a "tickle" burst */
  click(): "tickle" | "normal" {
    const now = this.time;
    this.clicks = this.clicks.filter((t) => now - t < 1.6);
    this.clicks.push(now);
    if (this.sleeping) {
      this.wakeUp(true);
      return "normal";
    }
    if (this.clicks.length >= 3) {
      this.clicks = [];
      this.attending = false;
      this.interrupt();
      this.push([
        { k: "act", a: "spin", dur: 1.0, fx: "heart" },
        { k: "say", text: pick(TICKLE_LINES), a: "cheer", dur: 2.2 },
        { k: "act", a: "dizzy", dur: 2.6 },
      ]);
      return "tickle";
    }
    return "normal";
  }

  /** a poke from the visitor: answer with one of the silly routines (the host decides how often) */
  funny() {
    if (this.sleeping) return;
    this.attending = false;
    this.interrupt();
    const t: Task[] = [];
    if (Math.random() < 0.4) t.push({ k: "say", text: pick(TAP_LINES), dur: 2.4, a: "talk" });
    this.silly(t);
    this.push(t);
  }

  setAttending(on: boolean) {
    if (on === this.attending) return;
    this.attending = on;
    if (on) {
      this.interrupt();
      this.push([
        { k: "act", a: "wave", dur: 1.3, fx: "heart" },
        { k: "say", text: pick(CLICK_LINES), dur: 3.6 },
      ]);
    }
  }

  hover() {
    if (this.sleeping || this.attending || this.nearCooldown > 0 || this.speaking) return;
    this.nearCooldown = 14;
    this.events.fx("heart");
    if (!this.cur && this.queue.length === 0) this.push([{ k: "act", a: "wave", dur: 1.4 }]);
  }

  onChapter(id: string) {
    if (id === this.lastChapter) return;
    if (this.perched) {
      this.lastChapter = id;
      return;
    }
    this.lastChapter = id;
    if (!this.introDone) {
      this.pendingChapter = id;
      return;
    }
    this.talkAt(id);
  }

  onRoute(path: string) {
    if (this.lastRoute === path) return;
    const first = this.lastRoute === null;
    this.lastRoute = path;
    const line = ROUTE_LINES[path];
    if (!line) return;
    if (first) {
      // first paint on a sub page: the intro still plays, just with a page-specific line
      this.pendingChapter = null;
      this.queueReplaceIntroLine(line);
      return;
    }
    if (this.sleeping) this.wakeUp(false);
    this.interrupt();
    this.attending = false;
    this.push([{ k: "act", a: "wave", dur: 1.2 }, { k: "say", text: line }]);
  }

  /** Sit on top of an element (the footer) until told to get up. */
  perch(on: boolean, x?: number) {
    if (!this.env) return;
    if (on === this.perched) return;
    this.perched = on;
    const env = this.env;
    if (this.sleeping) this.wakeUp(false);
    this.interrupt();
    this.attending = false;
    if (on) {
      const to = x ?? this.cx;
      const tasks: Task[] = this.reduced ? [] : [{ k: "goto", x: to, run: true }];
      if (this.reduced) this.cx = clamp(to, 52 * env.scale, env.vw - 52 * env.scale);
      tasks.push({ k: "say", text: pick(FOOTER_LINES), dur: 3.4, a: "wave" }, { k: "perch" });
      this.push(tasks);
    } else {
      this.push([{ k: "act", a: "jump", dur: 0.9, fx: "spark" }]);
    }
  }

  onFastScroll() {
    if (this.perched || this.fastCooldown > 0 || this.sleeping || this.attending || this.speaking || this.reduced || !this.env) return;
    this.fastCooldown = 28;
    this.interrupt();
    const env = this.env;
    const far = this.cx > env.vw / 2 ? this.station(0.08, env) : this.station(0.92, env);
    this.push([
      { k: "goto", x: far, run: true },
      { k: "say", text: pick(FAST_SCROLL_LINES), a: "cheer", dur: 2.2 },
    ]);
  }

  command(name: "hello" | "dance" | "nap" | "jump" | "bye" | "back" | "wake") {
    if (!this.env) return;
    const env = this.env;
    this.attending = false;
    if (name === "wake") {
      this.wakeUp(false);
      return;
    }
    if (this.sleeping) this.wakeUp(false);
    this.interrupt();
    switch (name) {
      case "hello":
        this.push([{ k: "act", a: "wave", dur: 1.8, fx: "heart" }, { k: "say", text: pick(HELLO_LINES), dur: 2.2 }]);
        break;
      case "dance":
        this.push([{ k: "act", a: "dance", dur: 6, fx: "note" }, { k: "act", a: "cheer", dur: 1.2, fx: "spark" }]);
        break;
      case "jump":
        this.push([{ k: "act", a: "jump", dur: 1.0, fx: "spark" }]);
        break;
      case "nap": {
        const x = this.cx > env.vw / 2 ? this.station(0.92, env) : this.station(0.08, env);
        this.push([{ k: "say", text: NAP_LINE, dur: 2.4 }, { k: "goto", x }, { k: "sleep" }]);
        break;
      }
      case "bye":
        this.push([{ k: "act", a: "bye", dur: 1.5 }, { k: "say", text: BYE_LINE, a: "bye", dur: 1.4 }]);
        break;
      case "back":
        this.push([{ k: "act", a: "jump", dur: 1.0, fx: "spark" }, { k: "say", text: BACK_LINE, a: "wave", dur: 2.4 }]);
        break;
    }
  }

  /** Called once per animation frame. */
  update(dt: number, env: BrainEnv) {
    this.env = env;
    this.time += dt;
    this.idleFor += dt;
    this.nearCooldown = Math.max(0, this.nearCooldown - dt);
    this.fastCooldown = Math.max(0, this.fastCooldown - dt);

    // intro follow-up tip
    if (this.introDone && this.introFollow > 0) {
      this.introFollow -= dt;
      if (this.introFollow <= 0 && !this.sleeping && !this.attending && this.idleFor > 6) {
        this.push([{ k: "say", text: INTRO_FOLLOWUP, dur: 3.4 }]);
      }
    }

    this.runTasks(dt, env);
    this.movement(dt, env);
    this.senses(dt, env);
    this.composeFrame(dt, env);
  }

  // -- internals -------------------------------------------------------------------------------------------
  private station(frac: number, env: BrainEnv) {
    const ln = env.lane();
    if (ln) return ln.l + clamp(frac, 0, 1) * Math.max(0, ln.r - ln.l);
    const half = 52 * env.scale;
    return half + frac * (env.vw - 2 * half);
  }

  /** The lane changed (page scrolled / resized / new route): if he is standing outside it, walk back in. */
  laneChanged(env: BrainEnv) {
    const ln = env.lane();
    if (!ln || this.leap || !this.placed || !this.introDone) return;
    if (this.cx >= ln.l - 6 && this.cx <= ln.r + 6) return;
    const x = clamp(this.cx, ln.l, ln.r);
    if (this.reduced) {
      this.cx = x;
      return;
    }
    if (this.sleeping) this.wakeUp(false);
    this.interrupt();
    this.attending = false;
    this.push([{ k: "goto", x, run: true }]);
  }

  private push(tasks: Task[]) {
    this.queue.push(...tasks);
  }

  private queueReplaceIntroLine(line: string) {
    for (const t of this.queue) if (t.k === "say") t.text = line;
  }

  private interrupt() {
    this.queue.length = 0;
    this.cur = null;
    this.stopSpeech();
  }

  private stopSpeech() {
    if (this.speaking) {
      this.speaking = false;
      this.events.say(null);
    }
  }

  private talkAt(id: string) {
    const env = this.env;
    if (!env) return;
    const lines = CHAPTER_LINES[id];
    if (!lines) return;
    if (this.sleeping) this.wakeUp(false);
    this.attending = false;
    this.interrupt();
    const x = this.station(STATIONS[id] ?? 0.5, env);
    this.push([
      { k: "goto", x },
      { k: "say", text: pick(lines), a: "talk" },
      { k: "act", a: "wave", dur: 1.1 },
    ]);
  }

  private wakeUp(startled: boolean) {
    if (!this.sleeping) return;
    this.sleeping = false;
    this.events.sleeping(false);
    this.interrupt();
    if (startled) {
      this.push([{ k: "act", a: "startle", dur: 0.9, fx: "spark" }, { k: "say", text: pick(WAKE_LINES), a: "talk", dur: 2.6 }]);
    } else {
      this.push([{ k: "act", a: "wake", dur: 1.7 }, { k: "say", text: pick(WAKE_LINES), a: "talk", dur: 2.6 }]);
    }
  }

  private begin(task: Task, env: BrainEnv) {
    this.cur = task;
    this.taskT = 0;
    switch (task.k) {
      case "goto": {
        const half = 52 * env.scale;
        const ln = env.lane();
        task.x = ln ? clamp(task.x, ln.l, ln.r) : clamp(task.x, half, env.vw - half);
        if (this.reduced) {
          this.cx = task.x;
          this.placed = true;
          this.cur = null;
          return;
        }
        if (Math.abs(task.x - this.cx) < 6) {
          this.cur = null;
          return;
        }
        this.facing = task.x > this.cx ? 1 : -1;
        this.setAction(task.run ? "run" : "walk");
        break;
      }
      case "act": {
        let a = task.a;
        if (this.reduced && FAST_ACTIONS.includes(a)) {
          a = "wave";
          task.dur = Math.min(task.dur, 1.4);
        }
        this.setAction(a, true);
        if (task.fx) this.events.fx(task.fx);
        break;
      }
      case "say": {
        this.setAction(task.a ?? "talk", true);
        task.dur = task.dur ?? clamp(1.8 + task.text.length * 0.05, 2.6, 7.5);
        this.speaking = true;
        this.events.say(task.text);
        break;
      }
      case "perch":
        this.setAction("sit", true);
        break;
      case "leap": {
        const dur = clamp(0.55 + Math.abs(task.h - this.ground) / 1100 + Math.abs(task.x - this.cx) / 1500, 0.6, 1.0);
        if (Math.abs(task.x - this.cx) > 6) this.facing = task.x > this.cx ? 1 : -1;
        this.leap = { t: 0, dur, x0: this.cx, g0: this.ground, x1: task.x, g1: task.h };
        this.setAction("jump", true);
        break;
      }
      case "sleep":
        this.sleeping = true;
        this.events.sleeping(true);
        this.fxTimer = 1.2;
        this.setAction("sleep", true);
        break;
      case "wait":
        this.setAction(task.a ?? "idle", true);
        break;
    }
  }

  private finish() {
    const t = this.cur;
    if (t?.k === "say") this.stopSpeech();
    this.cur = null;
    if (t?.k === "say" && !this.introDone && this.queue.length === 0) this.finishIntro();
  }

  private finishIntro() {
    this.introDone = true;
    if (this.pendingChapter && this.pendingChapter !== "hero") {
      const id = this.pendingChapter;
      this.pendingChapter = null;
      this.talkAt(id);
    }
  }

  private setAction(a: Action, restart = false) {
    if (a !== this.action) {
      this.from.set(this.pose);
      this.blend = 0;
      this.action = a;
      this.actionT = 0;
    } else if (restart) {
      this.actionT = 0;
    }
  }

  private runTasks(dt: number, env: BrainEnv) {
    this.taskT += dt;
    if (!this.cur) {
      const next = this.queue.shift();
      if (next) this.begin(next, env);
    }
    const t = this.cur;
    if (!t) {
      if (this.sleeping) return;
      if (this.attending) {
        this.setAction("idle");
        return;
      }
      if (this.queue.length === 0) this.scheduleIdle(env);
      if (!this.cur) this.setAction("idle");
      return;
    }

    switch (t.k) {
      case "goto": {
        const dx = t.x - this.cx;
        if (Math.abs(dx) < 4) {
          this.cx = t.x;
          this.finish();
        }
        break;
      }
      case "act":
        if (this.taskT >= t.dur) this.finish();
        break;
      case "say":
        if (this.taskT >= (t.dur ?? 3)) {
          this.finish();
          if (!this.introDone) this.finishIntro();
        }
        break;
      case "wait":
        if (this.taskT >= t.dur) this.finish();
        break;
      case "leap":
        if (!this.leap) this.finish();
        break;
      case "perch":
        // sits until `perch(false)`; a visitor click still gets his attention via the normal reactions
        break;
      case "sleep":
        // sleeps until woken
        this.fxTimer -= dt;
        if (this.fxTimer <= 0) {
          this.fxTimer = 1.7;
          this.events.fx("zzz");
        }
        break;
    }
  }

  private scheduleIdle(env: BrainEnv) {
    if (!this.introDone) return;
    if (this.perched) {
      this.push([{ k: "perch" }]);
      return;
    }
    // sleepy after a long time with no visitor input
    if (this.idleFor > SLEEP_AFTER) {
      const x = this.cx > env.vw / 2 ? this.station(0.92, env) : this.station(0.08, env);
      this.push(this.reduced ? [{ k: "sleep" }] : [{ k: "goto", x }, { k: "sleep" }]);
      return;
    }
    this.tipCooldown -= 1;
    const wait: Task = { k: "wait", dur: 2.6 + Math.random() * 3.8, a: Math.random() < 0.3 ? "look" : "idle" };
    if (this.reduced) {
      this.push([wait]);
      return;
    }
    const r = Math.random();
    const tasks: Task[] = [wait];
    if (this.tipCooldown <= 0 && r < 0.2) {
      this.tipCooldown = 24;
      tasks.push({ k: "say", text: pick(TIPS), dur: 4 });
    } else if (r < 0.5 && this.explore(env, tasks)) {
      // explore the page: hop onto a heading / card / image somewhere else on screen
    } else if (r < 0.64) {
      let x = env.vw / 2;
      const cur = this.supportSeg(env);
      for (let i = 0; i < 6; i++) {
        if (cur && cur.r - cur.l > 150 * env.scale && Math.random() < 0.8) {
          x = cur.l + 36 * env.scale + Math.random() * (cur.r - cur.l - 72 * env.scale);
        } else {
          x = this.station(Math.random(), env);
        }
        if (Math.abs(x - this.cx) > 120 * env.scale) break;
      }
      tasks.push({ k: "goto", x, run: Math.random() < 0.18 });
    } else if (r < 0.68) {
      tasks.push({ k: "act", a: "wave", dur: 1.6 });
    } else if (r < 0.72) {
      tasks.push({ k: "act", a: "jump", dur: 1.0, fx: "spark" });
    } else if (r < 0.75) {
      tasks.push({ k: "act", a: "dance", dur: 4.6, fx: "note" });
    } else if (r < 0.78) {
      tasks.push({ k: "act", a: "spin", dur: 1.0 }, { k: "act", a: "dizzy", dur: 3.0 }, { k: "say", text: pick(DIZZY_LINES), dur: 2.6 });
    } else if (r < 0.81) {
      tasks.push({ k: "act", a: "sit", dur: 5 + Math.random() * 3 });
    } else if (r < 0.83) {
      tasks.push({ k: "act", a: "think", dur: 3 });
    } else if (r < 0.85) {
      tasks.push({ k: "act", a: "look", dur: 3.4 });
    } else {
      // the silly repertoire: each one a little scene with a line
      this.silly(tasks);
    }
    this.push(tasks);
  }

  /** one of the funny little routines (flex, robot dance, backflip, sneeze, salute, kick, shimmy) with a quip */
  private silly(tasks: Task[]) {
    const r = (Math.random() * 7) | 0;
    switch (r) {
      case 0:
        tasks.push({ k: "act", a: "flex", dur: 2.6, fx: "spark" }, { k: "say", text: pick(FLEX_LINES), dur: 2.8, a: "talk" });
        break;
      case 1:
        tasks.push({ k: "say", text: pick(ROBOT_LINES), dur: 1.8, a: "talk" }, { k: "act", a: "robot", dur: 5.2, fx: "note" });
        break;
      case 2:
        tasks.push({ k: "act", a: "backflip", dur: 1.25, fx: "spark" }, { k: "act", a: "cheer", dur: 1.3 }, { k: "say", text: pick(FLIP_LINES), dur: 2.6 });
        break;
      case 3:
        tasks.push({ k: "act", a: "sneeze", dur: 2.7, fx: "spark" }, { k: "say", text: pick(SNEEZE_LINES), dur: 2.6 });
        break;
      case 4:
        tasks.push({ k: "act", a: "salute", dur: 2.0 }, { k: "say", text: pick(SALUTE_LINES), dur: 2.6, a: "salute" });
        break;
      case 5:
        tasks.push({ k: "say", text: pick(KICK_LINES), dur: 1.8, a: "talk" }, { k: "act", a: "kick", dur: 1.5, fx: "spark" });
        break;
      default:
        tasks.push({ k: "act", a: "shimmy", dur: 4.2, fx: "note" }, { k: "say", text: pick(SHIMMY_LINES), dur: 2.6 });
    }
  }

  /** the page surface he is currently standing on, if any */
  private supportSeg(env: BrainEnv): Seg | null {
    for (const s of env.segs()) {
      if (Math.abs(s.h - this.ground) < 16 * env.scale + 6 && this.cx >= s.l - 6 && this.cx <= s.r + 6) return s;
    }
    return null;
  }

  /**
   * Pick another surface on the page (higher, lower, or across a gap), walk to a launch point, leap onto it,
   * then do something there. Pushes tasks and returns true when a sensible target exists.
   */
  private explore(env: BrainEnv, tasks: Task[]): boolean {
    if (this.reduced) return false;
    const segs = env.segs();
    const s = env.scale;
    const cur = this.supportSeg(env);
    const lo = 60 * s;
    const hi = env.vw - 60 * s;
    const src = cur
      ? { l: Math.max(lo, cur.l + 22 * s), r: Math.min(hi, cur.r - 22 * s) }
      : { l: lo, r: hi };
    if (src.r < src.l) return false;
    const opts: { x0: number; x1: number; h: number }[] = [];
    for (const t of segs) {
      if (cur && Math.abs(t.h - cur.h) < 3 && t.l === cur.l && t.r === cur.r) continue;
      const dh = t.h - this.ground;
      if (dh > 360 * s || dh < -820 || Math.abs(dh) < 22 * s) continue;
      const tl = Math.max(lo, t.l + 28 * s);
      const tr = Math.min(hi, t.r - 28 * s);
      if (tr - tl < 16) continue;
      const gap = tl > src.r ? tl - src.r : src.l > tr ? src.l - tr : 0;
      if (gap > 330 * s) continue;
      const x0 = clamp((tl + tr) / 2, src.l, src.r);
      const x1 = clamp(x0 + (Math.random() - 0.5) * 140 * s, tl, tr);
      if (Math.abs(x1 - x0) > 350 * s) continue;
      opts.push({ x0, x1, h: t.h });
    }
    if (!opts.length) {
      // nothing to jump to: stroll off the current ledge instead
      if (!cur) return false;
      const goLeft = cur.l - 40 * s > lo || cur.r + 40 * s > hi;
      const x = goLeft ? Math.max(lo, cur.l - 34 * s) : Math.min(hi, cur.r + 34 * s);
      tasks.push({ k: "goto", x });
      return true;
    }
    const o = opts[(Math.random() * opts.length) | 0];
    if (Math.abs(o.x0 - this.cx) > 8) tasks.push({ k: "goto", x: o.x0, run: Math.random() < 0.3 });
    tasks.push({ k: "leap", x: o.x1, h: o.h });
    const r = Math.random();
    if (r < 0.3) tasks.push({ k: "say", text: pick(EXPLORE_LINES), a: "talk", dur: 3.2 });
    else if (r < 0.5) tasks.push({ k: "act", a: "wave", dur: 1.5 });
    else if (r < 0.68) tasks.push({ k: "act", a: "sit", dur: 4 + Math.random() * 3 });
    else if (r < 0.8) tasks.push({ k: "act", a: "dance", dur: 3.6, fx: "note" });
    else if (r < 0.9) tasks.push({ k: "act", a: "look", dur: 3 });
    else tasks.push({ k: "act", a: "cheer", dur: 1.4, fx: "spark" });
    return true;
  }

  private movement(dt: number, env: BrainEnv) {
    const t = this.cur;
    let rate = 0;
    if (t && t.k === "goto") {
      const speed = (t.run ? RUN_SPEED : WALK_SPEED) * env.scale;
      const dx = t.x - this.cx;
      const step = Math.min(Math.abs(dx), speed * dt);
      this.cx += Math.sign(dx) * step;
      rate = t.run ? RUN_RATE : WALK_RATE;
    }
    this.phase += rate * dt;

    // a leap between page surfaces drives position and height itself
    if (this.leap) {
      const L = this.leap;
      L.t += dt;
      const u = clamp(L.t / L.dur, 0, 1);
      const e = u * u * (3 - 2 * u);
      this.cx = L.x0 + (L.x1 - L.x0) * e;
      const rise = L.g1 - L.g0;
      const arc = (60 + Math.max(0, rise) * 0.22) * Math.sin(Math.PI * u) * env.scale;
      this.ground = L.g0 + rise * (1 - Math.pow(1 - u, 2.2)) + arc;
      this.lastGroundTarget = L.g1;
      this.placed = true;
      if (u >= 1) {
        this.cx = L.x1;
        this.ground = L.g1;
        this.hopT = 0.55;
        this.leap = null;
      }
      this.phase += 0;
      const metaL = CLIP_META[this.debug?.action ?? this.action];
      this.yaw = damp(this.yaw, metaL.yaw * this.facing, 10, dt);
      return;
    }

    // ground height (nav pill is a platform) + hop when the platform changes
    const gt = env.groundAt(this.cx, this.ground + 64 * env.scale);
    if (Math.abs(gt - this.lastGroundTarget) > 8) {
      this.hopT = 0;
      this.lastGroundTarget = gt;
    } else {
      this.lastGroundTarget = gt;
    }
    this.ground = this.placed || this.time > 0.05 ? damp(this.ground, gt, gt < this.ground ? 12 : 20, dt) : gt;
    this.placed = true;
    this.hopT = Math.min(1, this.hopT + dt / 0.42);

    // facing: profile while travelling, camera otherwise
    const meta = CLIP_META[this.debug?.action ?? this.action];
    const yawTarget = meta.yaw * this.facing;
    this.yaw = damp(this.yaw, yawTarget, 10, dt);
  }

  private senses(dt: number, env: BrainEnv) {
    // blink
    this.nextBlink -= dt;
    if (this.nextBlink <= 0 && this.blinkU < 0) {
      this.blinkU = 0;
      this.nextBlink = 1.8 + Math.random() * 3.6;
      if (Math.random() < 0.2) this.nextBlink = 0.35;
    }
    if (this.blinkU >= 0) {
      this.blinkU += dt / 0.17;
      if (this.blinkU >= 1) this.blinkU = -1;
    }

    // gaze target
    let tx: number;
    let ty: number;
    let dist = 9999;
    if (env.pointerFresh) {
      const dx = env.pointerX - env.headX;
      const dy = env.headY - env.pointerY;
      dist = Math.hypot(dx, dy);
      tx = clamp(dx / (240 * env.scale), -1, 1);
      ty = clamp(dy / (200 * env.scale), -1, 1);
    } else {
      tx = Math.sin(this.time * 0.37) * 0.55 + Math.sin(this.time * 0.9) * 0.2;
      ty = Math.sin(this.time * 0.53) * 0.25;
    }
    this.gx = damp(this.gx, tx, 7, dt);
    this.gy = damp(this.gy, ty, 7, dt);

    const near = env.pointerFresh && dist < 120 * env.scale && !this.sleeping;
    if (near) this.hover();

    let happyTarget = near ? 0.75 : 0;
    if (this.speaking || this.action === "wave" || this.action === "dance" || this.action === "cheer") happyTarget = 1;
    if (this.action === "sleep") happyTarget = 0.2;
    this.happy = damp(this.happy, happyTarget, 5, dt);

    const meta = CLIP_META[this.action];
    this.gazeW = damp(this.gazeW, meta.gaze, 8, dt);
  }

  private composeFrame(dt: number, env: BrainEnv) {
    this.actionT += dt;
    const blink = this.blinkU >= 0 ? Math.sin(this.blinkU * Math.PI) : 0;
    const dbg = this.debug;
    const ctx: ClipCtx = {
      t: dbg ? dbg.t : this.actionT,
      time: this.time,
      phase: dbg ? dbg.t * 8 : this.phase,
      gazeX: this.gx,
      gazeY: this.gy,
      gazeW: this.gazeW,
      blink,
      happy: this.happy,
    };
    composePose(this.target, dbg ? dbg.action : this.action, ctx);

    if (this.blend < 1 && !dbg) {
      this.blend = Math.min(1, this.blend + dt / FADE);
      lerpPose(this.pose, this.from, this.target, smooth(this.blend));
    } else {
      this.pose.set(this.target);
    }

    // hop on platform changes
    if (this.hopT < 1) {
      const u = this.hopT;
      this.pose[C.rootY] += 1.1 * 4 * u * (1 - u);
    }
    void env;
  }
}
