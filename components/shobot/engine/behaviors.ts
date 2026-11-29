/**
 * Procedural animation clips. A clip never moves anything directly; it only writes numbers into the Pose.
 * Every frame: pose = zero -> base layer (breathing, blink, gaze, antennas) -> clip for the current action.
 */
import { clamp, lerp, smooth } from "./math";
import { ARM_DOWN as A, C, set3, type Pose } from "./pose";

export type Action =
  | "idle" | "look" | "think" | "walk" | "run" | "talk" | "wave" | "cheer" | "jump" | "spin"
  | "dance" | "sit" | "sleep" | "wake" | "startle" | "bye"
  // the silly ones
  | "flex" | "robot" | "backflip" | "sneeze" | "salute" | "dizzy" | "kick" | "shimmy";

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
  flex: { yaw: 0, gaze: 0 },
  robot: { yaw: 0, gaze: 0 },
  backflip: { yaw: 0, gaze: 0 },
  sneeze: { yaw: 0, gaze: 0 },
  salute: { yaw: 0, gaze: 0 },
  dizzy: { yaw: 0, gaze: 0 },
  kick: { yaw: 0.9, gaze: 0 },
  shimmy: { yaw: 0, gaze: 0 },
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

    case "flex": {
      // arms out and up, little puff of chest, a smug grin and a wobbling glow: "look how strong I am"
      const up = smooth(t / 0.3);
      const pump = 0.5 + 0.5 * sin(t * 7);
      p[C.armL + 2] = lerp(-A, 0.15, up);
      p[C.armR + 2] = lerp(A, -0.15, up);
      p[C.armL] = -0.5 * up;
      p[C.armR] = -0.5 * up;
      p[C.handL + 2] = 0.9 * up + 0.25 * pump * up;
      p[C.handR + 2] = -0.9 * up - 0.25 * pump * up;
      p[C.rootScale] += 0.07 * up * pump;
      p[C.rootScale + 1] += 0.03 * up * pump;
      p[C.rootY] += 0.12 * up * pump;
      p[C.legL + 2] = 0.12 * up;
      p[C.legR + 2] = -0.12 * up;
      p[C.head] += -0.1 * up;
      p[C.head + 2] += 0.14 * sin(t * 3.5) * up;
      p[C.eyeLS + 1] -= 0.35 * up;
      p[C.eyeRS + 1] -= 0.35 * up;
      p[C.eyeLT + 1] += 0.1 * up;
      p[C.eyeRT + 1] += 0.1 * up;
      p[C.mouthS] = 0.2 * up;
      p[C.mouthS + 1] = 0.35 * up;
      p[C.cheekS] += 0.2;
      p[C.cheekS + 1] += 0.2;
      p[C.antR + 2] += 0.35 * up;
      p[C.antL + 2] -= 0.35 * up;
      p[C.glow] = 0.7 + 0.3 * sin(t * 9);
      break;
    }

    case "robot": {
      // the "robot dance": stiff snapped poses on a four-beat count, head clicking side to side
      const beat = t * 3.2;
      const step = Math.floor(beat);
      const e = smooth(((beat % 1) / 0.14));
      const A1 = [[-0.2, 1.2], [-1.45, 0.4], [-0.5, -0.9], [-1.3, 1.45]]; // [left, right] arm raise per step (right arm gets the mirrored sign)
      const cur = A1[step % 4], prev = A1[(step + 3) % 4];
      const l = lerp(prev[0], cur[0], e), r = lerp(prev[1], cur[1], e);
      p[C.armL + 2] = -A - l * 0.5;
      p[C.armR + 2] = A - r * 0.5;
      p[C.armL] = -0.35 + 0.3 * l;
      p[C.armR] = -0.35 + 0.3 * r;
      p[C.handL + 2] = 0.6 * (step % 2 ? 1 : -1);
      p[C.handR + 2] = -0.6 * (step % 2 ? 1 : -1);
      const sgn = step % 2 ? 1 : -1;
      const hs = lerp(-sgn, sgn, e);
      p[C.head + 1] = 0.55 * hs;
      p[C.head + 2] += 0.08 * hs;
      p[C.torsoR + 1] = 0.3 * hs * -1;
      p[C.rootY] += step % 2 ? 0.05 : 0;
      p[C.legL] = (step % 2 ? 1 : 0) * -0.25;
      p[C.legR] = (step % 2 ? 0 : 1) * -0.25;
      p[C.eyeLS + 1] -= 0.1;
      p[C.eyeRS + 1] -= 0.1;
      p[C.mouthS + 1] = -0.45;
      p[C.antR + 2] += (step % 2 ? 1 : -1) * 0.3;
      p[C.antL + 2] -= (step % 2 ? 1 : -1) * 0.3;
      p[C.glow] = step % 2 ? 1 : 0.35;
      break;
    }

    case "backflip": {
      // crouch, spring up and round in a full back-somersault, land with a squash
      const dur = 1.25;
      const tt = clamp(t, 0, dur);
      let y = 0, squash = 0, rot = 0;
      if (tt < 0.22) squash = smooth(tt / 0.22);
      else if (tt < 1.0) {
        const u = (tt - 0.22) / 0.78;
        y = 4.2 * 4 * u * (1 - u);
        rot = smooth(u);
        squash = -0.2 * (1 - Math.abs(2 * u - 1));
      } else squash = smooth(1 - (tt - 1.0) / 0.25) * 0.9;
      p[C.rootY] += y - squash * 0.35;
      p[C.rootPitch] += TAU * rot;
      p[C.rootScale + 1] += -squash * 0.22;
      p[C.rootScale] += squash * 0.12;
      p[C.rootScale + 2] += squash * 0.12;
      const tuck = Math.sin(Math.PI * clamp(rot, 0, 1));
      p[C.legL] = -0.5 * squash - 1.1 * tuck;
      p[C.legR] = -0.5 * squash - 1.1 * tuck;
      p[C.armL + 2] = lerp(-A, 0.4, Math.max(tuck, squash > 0 ? 0 : 0));
      p[C.armR + 2] = lerp(A, -0.4, tuck);
      p[C.armL] = 0.6 * squash - 1.2 * tuck;
      p[C.armR] = 0.6 * squash - 1.2 * tuck;
      p[C.mouthS + 1] = 0.8 * (tt > 0.22 ? 1 : 0);
      p[C.eyeLS + 1] -= 0.15;
      p[C.eyeRS + 1] -= 0.15;
      p[C.antR + 2] += 0.5 * tuck;
      p[C.antL + 2] -= 0.5 * tuck;
      break;
    }

    case "sneeze": {
      // ah... ah... AH-CHOO! the whole body folds forward, antennae fly, a little dizzy afterwards
      const wind = smooth(t / 1.1);
      const boom = clamp((t - 1.1) / 0.25, 0, 1);
      const after = smooth((t - 1.35) / 0.5);
      const sh = t < 1.1 ? sin(t * 22) * 0.015 * wind : 0;
      p[C.head] += -0.45 * wind * (1 - boom) + 0.55 * boom * (1 - after);
      p[C.torsoR] += -0.15 * wind * (1 - boom) + 0.35 * boom * (1 - after);
      p[C.rootScale + 1] += 0.05 * wind * (1 - boom) - 0.05 * boom * (1 - after);
      p[C.rootY] += sh * 10 + 0.5 * boom * (1 - boom) * 2;
      p[C.eyeLS + 1] = -0.9 * (wind * (1 - boom) + boom * (1 - after));
      p[C.eyeRS + 1] = -0.9 * (wind * (1 - boom) + boom * (1 - after));
      p[C.mouthS + 1] = -0.2 + 1.1 * wind * (1 - boom) + 0.9 * boom * (1 - after);
      p[C.armL + 2] = lerp(-A, -A + 0.5, boom * (1 - after));
      p[C.armR + 2] = lerp(A, A - 0.5, boom * (1 - after));
      p[C.antR + 2] += 0.5 * boom * (1 - after);
      p[C.antL + 2] -= 0.5 * boom * (1 - after);
      p[C.antR] += -0.6 * boom * (1 - after);
      p[C.antL] += -0.6 * boom * (1 - after);
      p[C.glow] = 1 - 0.7 * wind * (1 - boom);
      p[C.rootRoll] += sin(t * 9) * 0.05 * after * (1 - smooth((t - 2) / 0.6));
      break;
    }

    case "salute": {
      const up = smooth(t / 0.25);
      p[C.armR + 2] = lerp(A, -1.0, up);
      p[C.armR] = -0.9 * up;
      p[C.armR + 1] = 0.5 * up;
      p[C.handR + 2] = -0.5 * up;
      p[C.head] += -0.08 * up;
      p[C.rootScale + 1] += 0.03 * up;
      p[C.eyeLS + 1] -= 0.1 * up;
      p[C.eyeRS + 1] -= 0.1 * up;
      p[C.mouthS + 1] = -0.2 + 0.2 * up;
      p[C.antR + 2] += 0.2 * up;
      p[C.antL + 2] -= 0.2 * up;
      p[C.legL + 2] = 0.05 * up;
      p[C.legR + 2] = -0.05 * up;
      break;
    }

    case "dizzy": {
      // wobbly after too much spinning: swaying body, eyes rolling, tongue-out mouth
      const fade = 1 - smooth((t - 2.2) / 0.8);
      const w = sin(t * 5.5);
      p[C.rootRoll] += w * 0.16 * fade;
      p[C.rootYaw] = sin(t * 2.7) * 0.5 * fade;
      p[C.torsoR + 2] += w * 0.1 * fade;
      p[C.legL] = Math.max(0, w) * -0.25 * fade;
      p[C.legR] = Math.max(0, -w) * -0.25 * fade;
      p[C.head + 2] += -w * 0.28 * fade;
      p[C.head] += 0.08 * fade;
      p[C.eyeLT] = cos(t * 9) * 0.4 * fade;
      p[C.eyeRT] = cos(t * 9) * 0.4 * fade;
      p[C.eyeLT + 1] = sin(t * 9) * 0.4 * fade;
      p[C.eyeRT + 1] = sin(t * 9) * 0.4 * fade;
      p[C.eyeLS + 1] += 0.1 * fade;
      p[C.eyeRS + 1] += 0.1 * fade;
      p[C.armL + 2] = lerp(-A, -0.6 + w * 0.3, fade);
      p[C.armR + 2] = lerp(A, 0.6 + w * 0.3, fade);
      p[C.mouthS] = 0.25 * fade;
      p[C.mouthS + 1] = 0.3 * fade - 0.2;
      p[C.antR + 2] += sin(t * 7) * 0.4 * fade;
      p[C.antL + 2] -= sin(t * 7 + 2) * 0.4 * fade;
      p[C.glow] = 0.5 + 0.5 * sin(t * 14) * fade;
      break;
    }

    case "kick": {
      // a football kick: swing the leg back, then whip it through
      const a = smooth(t / 0.35);
      const b = clamp((t - 0.35) / 0.18, 0, 1);
      const rec = smooth((t - 0.8) / 0.4);
      const swing = (0.8 * a - 2.3 * smooth(b)) * (1 - rec);
      p[C.legR] = swing;
      p[C.footR] = -0.7 * smooth(b) * (1 - rec);
      p[C.legL] = 0.12 * a * (1 - rec);
      p[C.rootPitch] += -0.18 * smooth(b) * (1 - rec);
      p[C.rootRoll] += 0.07 * smooth(b) * (1 - rec);
      p[C.torsoR + 1] += 0.35 * smooth(b) * (1 - rec);
      p[C.armL + 2] = lerp(-A, -1.0, a * (1 - rec));
      p[C.armR + 2] = lerp(A, 1.0, a * (1 - rec));
      p[C.rootY] += 0.25 * smooth(b) * (1 - smooth((t - 0.6) / 0.3));
      p[C.mouthS + 1] = 0.5 * smooth(b) * (1 - rec);
      p[C.eyeLS + 1] -= 0.15 * smooth(b);
      p[C.eyeRS + 1] -= 0.15 * smooth(b);
      break;
    }

    case "shimmy": {
      // hips and shoulders in opposite directions: a goofy wiggle with arms out
      const ph = t * TAU * 1.9;
      p[C.rootRoll] = sin(ph) * 0.14;
      p[C.torsoR + 2] = -sin(ph) * 0.2;
      p[C.rootYaw] = sin(ph * 0.5) * 0.25;
      p[C.rootY] += 0.12 * Math.abs(sin(ph));
      p[C.armL + 2] = lerp(-A, -0.2, 0.6) + sin(ph) * 0.2;
      p[C.armR + 2] = lerp(A, 0.2, 0.6) + sin(ph) * 0.2;
      p[C.handL + 2] = sin(ph * 2) * 0.5;
      p[C.handR + 2] = -sin(ph * 2) * 0.5;
      p[C.head + 2] = -sin(ph) * 0.2;
      p[C.antR + 2] += sin(ph * 2) * 0.3;
      p[C.antL + 2] -= sin(ph * 2 + 1) * 0.3;
      p[C.eyeLS + 1] -= 0.25;
      p[C.eyeRS + 1] -= 0.25;
      p[C.mouthS + 1] = 0.6;
      p[C.cheekS] += 0.15;
      p[C.cheekS + 1] += 0.15;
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
