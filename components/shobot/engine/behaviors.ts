/**
 * Procedural animation clips. A clip never moves anything directly; it only writes numbers into the Pose.
 * Every frame: pose = zero -> base layer (breathing, blink, gaze, antennas) -> clip for the current action.
 */
import { clamp, lerp, smooth } from "./math";
import { ARM_DOWN as A, C, set3, type Pose } from "./pose";

export type Action =
  | "idle" | "look" | "think" | "walk" | "run" | "talk" | "wave" | "cheer" | "jump" | "spin"
  | "dance" | "sit" | "sleep" | "wake" | "startle" | "bye";

export interface ClipCtx {
  /** seconds since this action started */
  t: number;
  /** global clock (seconds) */
  time: number;
  /** accumulated gait phase (radians) */
  phase: number;
  /** gaze target, -1..1 */
  gazeX: number;
  gazeY: number;
  /** 0..1, how much the head/eyes may follow the gaze (0 while profile-walking or asleep) */
  gazeW: number;
  /** 0..1 blink closure */
  blink: number;
  /** 0..1 smoothed happiness (cheeks, squint, smile) */
  happy: number;
}

export const CLIP_META: Record<Action, { yaw: number; gaze: number }> = {
  idle: { yaw: 0, gaze: 1 },
  look: { yaw: 0, gaze: 0 },
  think: { yaw: 0, gaze: 0 },
  walk: { yaw: 1.05, gaze: 0.15 },
  run: { yaw: 1.28, gaze: 0 },
  talk: { yaw: 0, gaze: 0.7 },
  wave: { yaw: 0, gaze: 0.6 },
  cheer: { yaw: 0, gaze: 0 },
  jump: { yaw: 0, gaze: 0 },
  spin: { yaw: 0, gaze: 0 },
  dance: { yaw: 0, gaze: 0 },
  sit: { yaw: 0.2, gaze: 1 },
  sleep: { yaw: 0.15, gaze: 0 },
  wake: { yaw: 0, gaze: 0 },
  startle: { yaw: 0, gaze: 0 },
  bye: { yaw: 0, gaze: 0.5 },
};

const TAU = Math.PI * 2;
const sin = Math.sin;
const cos = Math.cos;

function base(p: Pose, k: ClipCtx) {
  const b = sin(k.time * 1.9);
  p[C.rootScale + 1] += b * 0.012;
  p[C.rootScale] -= b * 0.006;
  p[C.rootScale + 2] -= b * 0.006;
  p[C.torsoT + 1] += b * 0.02;

  set3(p, C.armL, sin(k.time * 1.3) * 0.04, 0, -A + b * 0.02);
  set3(p, C.armR, sin(k.time * 1.3 + 1) * 0.04, 0, A - b * 0.02);
  set3(p, C.handL, 0, 0, 0.12);
  set3(p, C.handR, 0, 0, -0.12);

  const g = k.gazeW;
  set3(p, C.head, -k.gazeY * 0.32 * g + 0.02, k.gazeX * 0.6 * g, -k.gazeX * 0.07 * g + sin(k.time * 0.7) * 0.03);
  const ex = k.gazeX * 0.15 * g;
  const ey = k.gazeY * 0.11 * g;
  set3(p, C.eyeLT, ex, ey, 0);
  set3(p, C.eyeRT, ex, ey, 0);

  // blink + happy squint
  const closed = clamp(k.blink + k.happy * 0.28, 0, 0.96);
  set3(p, C.eyeLS, k.happy * 0.1, -closed, 0);
  set3(p, C.eyeRS, k.happy * 0.1, -closed, 0);

  // cheeks are hidden until he is happy (the reference face is clean: eyes + smile only)
  const bl = -0.98 + 1.1 * k.happy;
  set3(p, C.cheekS, bl, bl, 0);
  set3(p, C.mouthS, 0, -0.5 + k.happy * 0.45, 0);

  set3(p, C.antR, sin(k.time * 2.3) * 0.1, 0, sin(k.time * 1.7) * 0.12);
  set3(p, C.antL, sin(k.time * 2.1 + 1) * 0.1, 0, -sin(k.time * 1.9) * 0.12);
  p[C.glow] = 0.5 + 0.5 * sin(k.time * 2.4);
}

function sit(p: Pose, u: number, kick = 0, time = 0) {
  p[C.rootY] += -1.22 * u;
  const kl = kick * sin(time * 3.3) * 0.12 * u;
  const kr = kick * sin(time * 3.3 + Math.PI) * 0.12 * u;
  set3(p, C.legL, -1.5 * u + kl, 0.22 * u, 0);
  set3(p, C.legR, -1.5 * u + kr, -0.22 * u, 0);
  p[C.torsoR] += 0.1 * u;
  p[C.armL + 2] = lerp(p[C.armL + 2], -(A + 0.12), u);
  p[C.armR + 2] = lerp(p[C.armR + 2], A + 0.12, u);
  p[C.armL] -= 0.3 * u;
  p[C.armR] -= 0.3 * u;
}

function mouthTalk(p: Pose, t: number, amount = 1) {
  const syl = Math.abs(sin(t * 9 + sin(t * 2.3) * 2)) * (0.55 + 0.45 * sin(t * 3.7 + 1));
  const m = syl * amount;
  p[C.mouthS] = -m * 0.2;
  p[C.mouthS + 1] = -0.45 + m * 1.35;
  p[C.mouthS + 2] = m * 0.4;
}

function gait(p: Pose, k: ClipCtx, run: boolean) {
  const f = k.phase;
  const s = sin(f);
  const a = run ? 0.95 : 0.5;
  const aa = run ? 1.0 : 0.5;
  p[C.legL] = -s * a;
  p[C.legR] = s * a;
  p[C.footL] = -p[C.legL] * 0.6 - (s > 0 ? 0.25 * s : 0);
  p[C.footR] = -p[C.legR] * 0.6 - (s < 0 ? -0.25 * s : 0);
  if (run) {
    // elbows back, fists pumping
    set3(p, C.armL, s * aa, 0.2, -A * 0.78);
    set3(p, C.armR, -s * aa, -0.2, A * 0.78);
    p[C.rootPitch] = 0.2;
    p[C.rootY] = 0.5 * Math.abs(s) - 1.72 * (1 - cos(Math.abs(s) * a)) * 0.35;
    p[C.rootRoll] = s * 0.04;
    set3(p, C.torsoR, 0.05, -s * 0.16, s * 0.04);
    set3(p, C.head, -0.1 + 0.04 * cos(2 * f), 0, 0);
    set3(p, C.antR, 0.5, 0, 0.35 + sin(f * 2) * 0.15);
    set3(p, C.antL, 0.5, 0, -0.35 - sin(f * 2) * 0.15);
    set3(p, C.eyeLS, 0.1, -0.15, 0);
    set3(p, C.eyeRS, 0.1, -0.15, 0);
    set3(p, C.mouthS, 0.1, 0.5, 0.2);
  } else {
    set3(p, C.armL, s * aa, 0, -A);
    set3(p, C.armR, -s * aa, 0, A);
    // plant the lowest foot: body dips as legs spread (a cute waddle bounce)
    p[C.rootY] = -1.72 * (1 - cos(Math.abs(s) * a));
    p[C.rootRoll] = s * 0.07;
    p[C.rootPitch] = 0.05;
    set3(p, C.torsoR, 0, -s * 0.12, s * 0.05);
    set3(p, C.head, 0.03 * cos(2 * f), s * 0.05, s * 0.05);
    set3(p, C.antR, sin(f * 2 - 1) * 0.12, 0, sin(f * 2 - 1) * 0.3);
    set3(p, C.antL, sin(f * 2 - 1.4) * 0.12, 0, -sin(f * 2 - 1.4) * 0.3);
    p[C.mouthS + 1] = -0.1;
    p[C.cheekS] = -0.55;
    p[C.cheekS + 1] = -0.55;
  }
}

export function composePose(p: Pose, action: Action, k: ClipCtx) {
  p.fill(0);
  base(p, k);
  const t = k.t;

  switch (action) {
    case "idle":
      break;

    case "look": {
      p[C.head + 1] = sin(t * 1.1) * 0.75;
      p[C.head] = -0.05 + sin(t * 0.7) * 0.06;
      p[C.eyeLT] = p[C.eyeRT] = sin(t * 1.1) * 0.15;
      p[C.torsoR + 1] = sin(t * 1.1 - 0.4) * 0.18;
      break;
    }

    case "think": {
      p[C.head + 2] = 0.24;
      p[C.head] = -0.12;
      p[C.head + 1] = -0.2;
      p[C.eyeLT] = p[C.eyeRT] = -0.14;
      p[C.eyeLT + 1] = p[C.eyeRT + 1] = 0.12;
      p[C.antR + 2] += 0.2;
      set3(p, C.armR, -0.9, 0.2, A * 0.5);
      set3(p, C.handR, 0.8, 0, 0);
      p[C.mouthS + 1] = -0.7;
      p[C.mouthS] = -0.3;
      break;
    }

    case "walk":
      gait(p, k, false);
      break;

    case "run":
      gait(p, k, true);
      break;

    case "talk": {
      mouthTalk(p, t);
      p[C.head] += 0.08 * sin(t * 4.4) + 0.04;
      p[C.head + 2] += 0.05 * sin(t * 1.6);
      // right arm gestures
      const g = 0.5 + 0.5 * sin(t * 1.4);
      set3(p, C.armR, -0.7 + sin(t * 3.2) * 0.25, 0.25, A * (0.45 - 0.35 * g));
      set3(p, C.handR, 0, 0, -0.25 + sin(t * 6) * 0.2);
      p[C.armL + 2] = -A + 0.12 * sin(t * 2.1);
      p[C.rootY] += 0.05 * Math.abs(sin(t * 4.5));
      p[C.torsoR + 1] += sin(t * 1.3) * 0.09;
      p[C.antR + 2] += sin(t * 8) * 0.18;
      p[C.antL + 2] -= sin(t * 8 + 1) * 0.18;
      p[C.cheekS] += 0.12;
      p[C.cheekS + 1] += 0.12;
      p[C.eyeLS + 1] -= 0.04;
      p[C.eyeRS + 1] -= 0.04;
      break;
    }

    case "wave":
    case "bye": {
      const up = smooth(t / 0.25);
      p[C.armR + 2] = lerp(A, -1.5, up) + sin(t * 11) * 0.06 * up;
      p[C.armR] = 0;
      p[C.handR + 2] = sin(t * 11) * 0.6 * up;
      p[C.head + 2] += 0.12 * up;
      p[C.rootRoll] = -0.04 * up;
      p[C.torsoR + 2] -= 0.05 * up;
      p[C.mouthS + 1] = 0.5;
      p[C.cheekS] += 0.12;
      p[C.cheekS + 1] += 0.12;
      p[C.eyeLS + 1] -= 0.12 * up;
      p[C.eyeRS + 1] -= 0.12 * up;
      p[C.antR + 2] += sin(t * 11) * 0.2;
      p[C.antL + 2] -= sin(t * 11 + 1) * 0.2;
      break;
    }

    case "cheer": {
      const up = smooth(t / 0.2);
      p[C.armL + 2] = lerp(-A, 1.5, up) + sin(t * 12) * 0.08;
      p[C.armR + 2] = lerp(A, -1.5, up) - sin(t * 12) * 0.08;
      p[C.handL + 2] = sin(t * 12) * 0.4;
      p[C.handR + 2] = -sin(t * 12) * 0.4;
      p[C.rootY] += 0.55 * Math.abs(sin(t * 7)) * up;
      p[C.legL] = -0.35 * Math.abs(sin(t * 7)) * up;
      p[C.legR] = -0.35 * Math.abs(sin(t * 7 + 0.4)) * up;
      p[C.mouthS + 1] = 0.9;
      p[C.mouthS] = 0.1;
      p[C.cheekS] += 0.12;
      p[C.cheekS + 1] += 0.12;
      p[C.eyeLS + 1] -= 0.15;
      p[C.eyeRS + 1] -= 0.15;
      p[C.antR + 2] += sin(t * 14) * 0.25;
      p[C.antL + 2] -= sin(t * 14) * 0.25;
      break;
    }

    case "jump": {
      // 0.00-0.20 crouch, 0.20-0.80 flight, 0.80-1.00 land
      const dur = 1.0;
      const tt = clamp(t, 0, dur);
      let squash = 0;
      let y = 0;
      let air = 0;
      if (tt < 0.2) {
        squash = smooth(tt / 0.2);
      } else if (tt < 0.8) {
        const u = (tt - 0.2) / 0.6;
        y = 3.4 * 4 * u * (1 - u);
        air = 1;
        squash = -0.6 * (1 - Math.abs(2 * u - 1)) * 0.3;
      } else {
        squash = smooth(1 - (tt - 0.8) / 0.2) * 0.8;
      }
      p[C.rootY] += y - squash * 0.35;
      p[C.rootScale + 1] += -squash * 0.22;
      p[C.rootScale] += squash * 0.12;
      p[C.rootScale + 2] += squash * 0.12;
      if (squash > 0) {
        p[C.legL] = -0.5 * squash;
        p[C.legR] = -0.5 * squash;
        p[C.armL] = 0.5 * squash;
        p[C.armR] = 0.5 * squash;
      }
      if (air) {
        p[C.armL + 2] = 1.15;
        p[C.armR + 2] = -1.15;
        p[C.legL] = -0.55;
        p[C.legR] = 0.2;
        p[C.footL] = 0.5;
        p[C.footR] = 0.4;
        p[C.mouthS + 1] = 0.8;
        p[C.eyeLS + 1] -= 0.1;
        p[C.eyeRS + 1] -= 0.1;
        p[C.antR + 2] += 0.4;
        p[C.antL + 2] -= 0.4;
      }
      break;
    }

    case "spin": {
      const u = clamp(t / 0.9, 0, 1);
      p[C.rootYaw] = TAU * smooth(u);
      p[C.rootY] += 1.3 * 4 * u * (1 - u);
      p[C.armL + 2] = 0.9 * sin(u * Math.PI);
      p[C.armR + 2] = -0.9 * sin(u * Math.PI);
      p[C.legL] = -0.4 * sin(u * Math.PI);
      p[C.mouthS + 1] = 0.7;
      p[C.eyeLS + 1] -= 0.12;
      p[C.eyeRS + 1] -= 0.12;
      p[C.cheekS] += 0.12;
      p[C.cheekS + 1] += 0.12;
      break;
    }

    case "dance": {
      const ph = t * TAU * 1.1; // beat
      const b = sin(ph);
      p[C.rootY] += 0.34 * Math.abs(sin(ph));
      p[C.rootRoll] = b * 0.1;
      p[C.rootYaw] = sin(ph * 0.5) * 0.55;
      set3(p, C.torsoR, 0.04, sin(ph * 0.5) * 0.3, b * 0.12);
      p[C.legL] = -Math.max(0, b) * 0.6;
      p[C.legR] = -Math.max(0, -b) * 0.6;
      p[C.footL] = Math.max(0, b) * 0.4;
      p[C.footR] = Math.max(0, -b) * 0.4;
      p[C.armL + 2] = lerp(-A, 1.4, 0.5 + 0.5 * b);
      p[C.armR + 2] = lerp(A, -1.4, 0.5 - 0.5 * b);
      p[C.handL + 2] = sin(ph * 2) * 0.5;
      p[C.handR + 2] = -sin(ph * 2) * 0.5;
      p[C.head + 2] += sin(ph) * 0.18;
      p[C.head] += 0.06 * sin(ph * 2);
      p[C.antR + 2] += sin(ph * 2) * 0.35;
      p[C.antL + 2] -= sin(ph * 2 + 1) * 0.35;
      p[C.mouthS + 1] = 0.6;
      p[C.cheekS] += 0.12;
      p[C.cheekS + 1] += 0.12;
      p[C.eyeLS + 1] -= 0.15;
      p[C.eyeRS + 1] -= 0.15;
      p[C.ears + 2] = sin(ph * 2) * 0.07;
      break;
    }

    case "sit": {
      sit(p, smooth(t / 0.7), 1, k.time);
      p[C.eyeLS + 1] -= 0.1;
      p[C.eyeRS + 1] -= 0.1;
      break;
    }

    case "sleep": {
      const u = smooth(t / 1.0);
      sit(p, u);
      const br = sin(k.time * 1.3);
      // head droops and bobs
      p[C.head] = 0.5 * u + 0.07 * br * u;
      p[C.head + 1] = 0.15 * u;
      p[C.head + 2] = 0.12 * u;
      p[C.torsoR] += 0.14 * u + 0.02 * br;
      p[C.rootScale + 1] += 0.012 * br;
      // eyes close slowly
      const close = smooth((t - 0.2) / 0.8);
      p[C.eyeLS + 1] = -0.96 * close;
      p[C.eyeRS + 1] = -0.96 * close;
      p[C.eyeLT] = p[C.eyeRT] = 0;
      p[C.eyeLT + 1] = p[C.eyeRT + 1] = -0.06 * close;
      p[C.mouthS] = -0.35 * u;
      p[C.mouthS + 1] = -0.7 + 0.3 * (0.5 + 0.5 * br) * u;
      p[C.cheekS] += 0.25 * u;
      p[C.cheekS + 1] += 0.25 * u;
      p[C.antR + 2] = 0.55 * u + sin(k.time * 1.3) * 0.03;
      p[C.antL + 2] = -0.55 * u - sin(k.time * 1.3) * 0.03;
      p[C.antR] = 0.2 * u;
      p[C.antL] = 0.2 * u;
      p[C.glow] = 0.5 - 0.8 * u + 0.15 * br * u;
      p[C.armL + 2] = -(A + 0.2) * u + p[C.armL + 2] * (1 - u);
      p[C.armR + 2] = (A + 0.2) * u + p[C.armR + 2] * (1 - u);
      p[C.ears + 2] = 0.12 * u;
      break;
    }

    case "wake": {
      // stand up from the sit + big stretch + yawn
      const stand = 1 - smooth(t / 0.55);
      sit(p, stand);
      const s = smooth((t - 0.15) / 0.35) * (1 - smooth((t - 1.15) / 0.35));
      p[C.armL + 2] = lerp(p[C.armL + 2], 1.5, s);
      p[C.armR + 2] = lerp(p[C.armR + 2], -1.5, s);
      p[C.torsoR] += -0.18 * s;
      p[C.head] += -0.35 * s;
      p[C.mouthS] = 0.1 * s;
      p[C.mouthS + 1] = -0.4 + 1.5 * s;
      p[C.eyeLS + 1] = -0.8 * s;
      p[C.eyeRS + 1] = -0.8 * s;
      p[C.rootScale + 1] += 0.06 * s;
      p[C.antR + 2] += 0.3 * s;
      p[C.antL + 2] -= 0.3 * s;
      break;
    }

    case "startle": {
      const u = clamp(t / 0.5, 0, 1);
      p[C.rootY] += 1.4 * 4 * u * (1 - u);
      const open = 1 - smooth((t - 0.5) / 0.4);
      p[C.eyeLS] += 0.35 * open;
      p[C.eyeLS + 1] += 0.35 * open;
      p[C.eyeRS] += 0.35 * open;
      p[C.eyeRS + 1] += 0.35 * open;
      p[C.mouthS] = -0.2 * open;
      p[C.mouthS + 1] = 0.9 * open - 0.2;
      p[C.armL + 2] = lerp(-A, 1.1, open);
      p[C.armR + 2] = lerp(A, -1.1, open);
      p[C.antR + 2] += 0.6 * open + sin(t * 30) * 0.2 * open;
      p[C.antL + 2] -= 0.6 * open + sin(t * 30) * 0.2 * open;
      p[C.glow] = 1;
      p[C.legL] = -0.4 * open;
      p[C.legR] = -0.1 * open;
      break;
    }
  }
}
