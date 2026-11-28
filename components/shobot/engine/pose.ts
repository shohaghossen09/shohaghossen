/**
 * The pose is a flat Float32Array of animation channels. Animation clips write numbers into it,
 * the rig turns it into matrices. Because it is flat, cross-fading two poses is a single lerp loop.
 *
 * Conventions (rig space, Y up, robot faces +Z, robot's left is +X):
 *  - rotation channels are Euler [pitch(x), yaw(y), roll(z)] in radians, applied roll -> pitch -> yaw
 *  - arms hang down when roll = -/+ ARM_DOWN (left arm negative, right arm positive)
 *  - pitch of an arm/leg that hangs down: negative = swing forward (towards +Z)
 *  - scale channels are additive: 0 means "1.0"
 */

import { clamp, smooth } from "./math";

let size = 0;
const alloc = (n: number) => {
  const o = size;
  size += n;
  return o;
};

export const C = {
  // root transform (applied around the feet)
  rootY: alloc(1),
  rootYaw: alloc(1),
  rootPitch: alloc(1),
  rootRoll: alloc(1),
  rootScale: alloc(3),
  // upper body (body shell, neck, belly pipes, shoulders) pivoting around the hips
  torsoR: alloc(3),
  torsoT: alloc(3),
  head: alloc(3),
  armL: alloc(3),
  armR: alloc(3),
  handL: alloc(3),
  handR: alloc(3),
  legL: alloc(3),
  legR: alloc(3),
  footL: alloc(3),
  footR: alloc(3),
  antL: alloc(3),
  antR: alloc(3),
  ears: alloc(3),
  // face
  eyeLS: alloc(3),
  eyeRS: alloc(3),
  eyeLT: alloc(3),
  eyeRT: alloc(3),
  mouthS: alloc(3),
  cheekS: alloc(3),
  // derived from mouthS by deriveMouth(): the closed smile arc and the open "D" mouth
  smileS: alloc(3),
  openS: alloc(3),
  // misc
  glow: alloc(1),
} as const;

export const POSE_SIZE = size;
export type Pose = Float32Array;

export const newPose = (): Pose => new Float32Array(POSE_SIZE);

export const ARM_DOWN = 1.28; // radians from the T-pose to a relaxed hang

export function set3(p: Pose, ch: number, x: number, y: number, z: number) {
  p[ch] = x;
  p[ch + 1] = y;
  p[ch + 2] = z;
}

export function add3(p: Pose, ch: number, x: number, y: number, z: number) {
  p[ch] += x;
  p[ch + 1] += y;
  p[ch + 2] += z;
}

export function lerpPose(out: Pose, a: Pose, b: Pose, t: number) {
  for (let i = 0; i < out.length; i++) out[i] = a[i] + (b[i] - a[i]) * t;
}

/**
 * Clips only describe how open the mouth is (mouthS.y, about -0.5 closed .. +0.9 wide open).
 * Turn that into two scale channels: a thin curved smile when closed, a D-shaped mouth when open.
 */
export function deriveMouth(p: Pose) {
  const y = p[C.mouthS + 1];
  const o = clamp((y + 0.55) / 1.45, 0, 1);
  const smile = 1 - smooth((o - 0.1) / 0.25);
  const shown = smooth((o - 0.06) / 0.08);
  const sx = Math.max(0.02, 1 + p[C.mouthS]) * (0.7 + 0.3 * o);
  const sz = Math.max(0.02, 1 + p[C.mouthS + 2]);
  set3(p, C.smileS, smile - 1, smile - 1, smile - 1);
  set3(p, C.openS, sx - 1, Math.max(0.02, o * shown) - 1, sz - 1);
}
