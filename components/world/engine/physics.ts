/**
 * Physics for SHOBOT's About world (no dependencies, pure functions + plain objects so it can be unit-tested).
 *
 *  - Terrain: ramps (wedge kickers) the buggy and the props can drive / roll over.
 *  - Car: a dynamic "bicycle" vehicle model. Tyres produce saturating lateral force from their slip angle, a friction
 *    circle couples grip between braking / driving and cornering, load transfers front/rear under acceleration
 *    (so lifting off or braking makes the tail step out), the handbrake unloads the rear grip, there is a 4-speed gearbox
 *    with a rev limiter and shift cuts, wheel-spin, body pitch / roll / heave springs and ballistic flight off ramps.
 *    Hits resolve as impulses at the contact point, so clipping a corner spins the car round.
 *  - Props: small rigid bodies with a full orientation. Crates, cones, pins tip over, tumble, bounce, slide with
 *    Coulomb friction, stack on each other and fall when their support is knocked away; balls really roll.
 *
 * Conventions: Y up, ground plane x/z. Car heading h: forward = (sin h, cos h), "left" l = (cos h, -sin h); a positive
 * yaw rate turns the nose towards l. Pitch is negative when the nose is up (the render code expects that).
 */

export const GRAV = 24;
const TAU = Math.PI * 2;
export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const damp = (cur: number, target: number, rate: number, dt: number) => target + (cur - target) * Math.exp(-rate * dt);

// =============================================================================================== terrain
export interface Ramp {
  x: number;
  z: number;
  /** direction of travel up the ramp: (sin yaw, cos yaw) */
  yaw: number;
  width: number;
  len: number;
  height: number;
}

/** a bridge: a level deck between two smooth S-shaped approaches (no kink, so the buggy never kicks off the crest) */
export interface Bridge {
  x: number;
  z: number;
  /** direction of travel: (sin yaw, cos yaw) */
  yaw: number;
  /** drivable width (rail to rail) */
  width: number;
  /** length of the level deck */
  span: number;
  /** length of each approach */
  ramp: number;
  height: number;
}
/** height of a bridge at distance a (>= 0) from its middle along the road */
export const bridgeProfile = (b: { span: number; ramp: number; height: number }, a: number): number => {
  const e = a - b.span / 2;
  if (e <= 0) return b.height;
  if (e >= b.ramp) return 0;
  return b.height * 0.5 * (1 + Math.cos((Math.PI * e) / b.ramp));
};

/** a body this far below a deck's top is under it, not on it */
export const UNDER_MARGIN = 0.5;
/** headroom the buggy needs under a bridge (underside of the deck = top - 0.42) */
export const UNDER_CLEAR = 1.35;

/** a pond basin: the ground dips below the meadow inside an irregular outline */
export interface Basin { x: number; z: number; r: number; a: number; b: number; d: number }
/** outline radius of a pond in direction th (the same formula the mesh and the turf cut-out use) */
export const basinR = (q: { r: number; a: number; b: number }, th: number) => q.r * (1 + 0.07 * Math.sin(3 * th + q.a) + 0.05 * Math.sin(5 * th + q.b));
/** 0 at the rim .. 1 at the middle of the basin, from f = distance / outline radius */
export const basinFrac = (f: number) => {
  const t = clamp((1.12 - f) / 0.78, 0, 1);
  return t * t * (3 - 2 * t);
};

/**
 * The dug river channel. `gap` is the distance to the middle line minus the half width (negative = between the banks); the bed is a
 * smooth bowl whose depth grows from the waterline towards the middle and fades out towards the sea (so it meets the beach).
 */
export interface RiverPt { x: number; z: number; hw: number }
export const RIVER_DEPTH = 1.05;
/** where (as distance outside the waterline) the bank starts to fall away, and how far inside the full depth is reached */
export const BANK_OUT = 0.8;
export const BANK_IN = 3.0;
export const bankProfile = (g: number) => {
  const u = clamp((BANK_OUT - g) / (BANK_OUT + BANK_IN), 0, 1);
  return u * u * (3 - 2 * u);
};
export class RiverChannel {
  readonly cell = 8;
  private grid = new Map<number, number[]>();
  constructor(readonly pts: RiverPt[], private fadeFrom: number, private fadeTo: number) {
    let maxHw = 0;
    for (const p of pts) maxHw = Math.max(maxHw, p.hw);
    const pad = maxHw + BANK_OUT + 1;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1];
      const x0 = Math.floor((Math.min(a.x, b.x) - pad) / this.cell), x1 = Math.floor((Math.max(a.x, b.x) + pad) / this.cell);
      const z0 = Math.floor((Math.min(a.z, b.z) - pad) / this.cell), z1 = Math.floor((Math.max(a.z, b.z) + pad) / this.cell);
      for (let cx = x0; cx <= x1; cx++) for (let cz = z0; cz <= z1; cz++) {
        const k = cx * 4096 + cz;
        const l = this.grid.get(k);
        if (l) l.push(i);
        else this.grid.set(k, [i]);
      }
    }
  }
  /** channel depth scale at a distance r from the island centre: 1 inland, 0 on the beach */
  fade(r: number) {
    const t = clamp((r - this.fadeFrom) / (this.fadeTo - this.fadeFrom), 0, 1);
    return 1 - t * t * (3 - 2 * t);
  }
  /** signed gap to the water's edge and the nearest point's index/fraction, or gap = 1e9 when nowhere near */
  gap(x: number, z: number): number {
    const l = this.grid.get(Math.floor(x / this.cell) * 4096 + Math.floor(z / this.cell));
    if (!l) return 1e9;
    let best = 1e9;
    const p = this.pts;
    for (const i of l) {
      const a = p[i], b = p[i + 1];
      const dx = b.x - a.x, dz = b.z - a.z;
      let t = ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1);
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const d = Math.hypot(a.x + dx * t - x, a.z + dz * t - z) - (a.hw + (b.hw - a.hw) * t);
      if (d < best) best = d;
    }
    return best;
  }
  /** how far below the meadow the bed is at (x, z): 0 outside the channel */
  depth(x: number, z: number): number {
    const g = this.gap(x, z);
    if (g > BANK_OUT) return 0;
    return RIVER_DEPTH * bankProfile(g) * this.fade(Math.hypot(x, z));
  }
}

export class Terrain {
  channel: RiverChannel | null = null;
  ramps: Ramp[] = [];
  bridges: Bridge[] = [];
  basins: Basin[] = [];
  /** true when (x, z) lies under a bridge deck and a body at height `y` is below it (so the deck is a roof, not a floor) */
  under(x: number, z: number, y: number): boolean {
    for (const b of this.bridges) {
      const dx = x - b.x, dz = z - b.z;
      if (Math.abs(dx) > b.span / 2 + b.ramp + b.width || Math.abs(dz) > b.span / 2 + b.ramp + b.width) continue;
      const s = Math.sin(b.yaw), c = Math.cos(b.yaw);
      const u = dx * s + dz * c, v = dx * c - dz * s;
      const edge = clamp((b.width / 2 + 0.5 - Math.abs(v)) / 0.5, 0, 1);
      if (edge <= 0) continue;
      if (y < bridgeProfile(b, Math.abs(u)) * edge - UNDER_MARGIN) return true;
    }
    return false;
  }
  /**
   * Ground height at (x, z). With `ref` (the height of something that is moving about, e.g. the buggy's body) a bridge deck whose top is more than
   * half a metre above it is not ground: the thing is underneath (in the river, under the planks), so the bed of the river is returned instead.
   */
  at(x: number, z: number, ref?: number): number {
    let best = 0;
    for (const b of this.bridges) {
      const dx = x - b.x, dz = z - b.z;
      if (Math.abs(dx) > b.span / 2 + b.ramp + b.width || Math.abs(dz) > b.span / 2 + b.ramp + b.width) continue;
      const s = Math.sin(b.yaw), c = Math.cos(b.yaw);
      const u = dx * s + dz * c;
      const v = dx * c - dz * s;
      const edge = clamp((b.width / 2 + 0.5 - Math.abs(v)) / 0.5, 0, 1);
      if (edge <= 0) continue;
      const h = bridgeProfile(b, Math.abs(u)) * edge;
      if (ref !== undefined && ref < h - UNDER_MARGIN) continue;
      if (h > best) best = h;
    }
    for (const r of this.ramps) {
      const dx = x - r.x, dz = z - r.z;
      const s = Math.sin(r.yaw), c = Math.cos(r.yaw);
      const u = dx * s + dz * c;
      const v = dx * c - dz * s;
      if (u < -r.len / 2 || u > r.len / 2) continue;
      const edge = clamp((r.width / 2 + 0.7 - Math.abs(v)) / 0.7, 0, 1);
      if (edge <= 0) continue;
      const h = r.height * ((u + r.len / 2) / r.len) * edge;
      if (h > best) best = h;
    }
    if (best > 0) return best;
    if (this.channel) {
      const d = this.channel.depth(x, z);
      if (d > 0) return -d;
    }
    for (const q of this.basins) {
      const dx = x - q.x, dz = z - q.z;
      const d2 = dx * dx + dz * dz;
      if (d2 > q.r * q.r * 1.7) continue;
      const R = basinR(q, Math.atan2(dz, dx));
      const f = Math.sqrt(d2) / R;
      if (f < 1.12) return -q.d * basinFrac(f);
    }
    return 0;
  }
}

// =============================================================================================== car
export const CAR = {
  /** centre of gravity to axles */
  LF: 1.42,
  LR: 1.42,
  /** yaw inertia per unit mass */
  IZ: 2.3,
  /** CG height (load transfer) */
  H: 0.7,
  /** car mass relative to a crate (for collisions with props) */
  MASS: 5,
  RADIUS: 1.12,
  OFFS: [-1.4, 0, 1.4] as number[],
};

export interface CarState {
  x: number; z: number; h: number;
  y: number; vy: number;
  /** world-frame ground velocity */
  vx: number; vz: number;
  /** yaw rate */
  w: number;
  /** actual front wheel angle (rad) */
  steer: number;
  pitch: number; pitchV: number;
  roll: number; rollV: number;
  heave: number; heaveV: number;
  /** filtered body accelerations (long / lat) */
  ax: number; ay: number;
  gear: number; rpm: number; shiftT: number;
  reversing: boolean;
  grounded: boolean;
  /** 0..1 */
  slipF: number; slipR: number; spinSlip: number; lockSlip: number;
  wheelF: number; wheelR: number;
  /** wheel suspension offset (local y, relative to ride height) FL FR RL RR */
  wheelY: number[];
  speed: number;
  /** 0..1 combined tyre slip (marks / squeal) */
  skid: number;
  thr: number; brake: boolean; boosting: boolean; handbrake: boolean;
  /** set by stepCar when it lands: impact strength (consumed by the caller) */
  landed: number;
  /** vertical speed of the body's ground contact (used for suspension kicks) */
  gy: number;
}

export function newCar(x: number, z: number, h: number): CarState {
  return {
    x, z, h, y: 0, vy: 0, vx: 0, vz: 0, w: 0, steer: 0, pitch: 0, pitchV: 0, roll: 0, rollV: 0, heave: 0, heaveV: 0,
    ax: 0, ay: 0, gear: 0, rpm: 0.12, shiftT: 0, reversing: false, grounded: true,
    slipF: 0, slipR: 0, spinSlip: 0, lockSlip: 0, wheelF: 0, wheelR: 0, wheelY: [0, 0, 0, 0],
    speed: 0, skid: 0, thr: 0, brake: false, boosting: false, handbrake: false, landed: 0, gy: 0,
  };
}

export interface CarInput {
  throttle: number;
  steer: number;
  boost: boolean;
  handbrake: boolean;
}

// top speed of each gear (units/s) and the acceleration it can ask for
const GEAR_TOP = [6.5, 10.8, 14.8, 18.6];
const GEAR_ACC = [21, 17.5, 14.5, 12];
const BRAKE = 31;
const WHEEL_R = 0.5;

/** advance the car by dt. `grip` scales tyre friction (road = 1, grass < 1). */
export function stepCar(c: CarState, inp: CarInput, dt: number, T: Terrain, grip: number) {
  const { LF, LR, IZ, H } = CAR;
  const L = LF + LR;
  const thr = inp.throttle;
  const boost = inp.boost && thr > 0;
  c.thr = thr;
  c.boosting = boost;
  c.handbrake = inp.handbrake;
  c.landed = 0;

  let fx = Math.sin(c.h), fz = Math.cos(c.h);
  let lx = Math.cos(c.h), lz = -Math.sin(c.h);
  let vf = c.vx * fx + c.vz * fz;
  let vl = c.vx * lx + c.vz * lz;
  const sp0 = Math.abs(vf);
  const air = !c.grounded;

  // ---- direction / gearbox ---------------------------------------------------------------------------------
  if (thr < -0.02 && vf < 0.8) c.reversing = true;
  else if (thr > 0.02 && vf > -0.8) c.reversing = false;
  const topMul = boost ? 1.45 : 1;
  c.shiftT = Math.max(0, c.shiftT - dt);
  const wheelV = Math.abs(vf) + c.spinSlip * 5; // driven wheels turn a little faster than the ground when spinning
  if (!c.reversing) {
    let rpm = wheelV / (GEAR_TOP[c.gear] * topMul);
    if (c.shiftT <= 0) {
      if (rpm > 0.96 && c.gear < 3 && thr > 0.05) { c.gear++; c.shiftT = 0.15; }
      else if (rpm < 0.4 && c.gear > 0) c.gear--;
    }
    rpm = wheelV / (GEAR_TOP[c.gear] * topMul);
    const target = c.shiftT > 0 ? Math.max(0.2, rpm - 0.35) : Math.max(0.14, rpm);
    c.rpm = damp(c.rpm, target + (thr > 0 ? 0.05 : 0), 14, dt);
  } else {
    c.gear = 0;
    c.rpm = damp(c.rpm, Math.max(0.14, wheelV / 9), 14, dt);
  }

  // ---- steering ----------------------------------------------------------------------------------------------
  let dMax = 0.55 / (1 + (sp0 / 10) * (sp0 / 10)) + 0.1;
  let target = inp.steer * dMax;
  if (!air && vf > 2) {
    const assist = Math.abs(inp.steer) < 0.2 ? 0.7 : 0.22;
    target += clamp(Math.atan2(vl, vf) * assist, -0.35, 0.35);
  }
  target = clamp(target, -0.7, 0.7);
  c.steer = damp(c.steer, target, Math.abs(target) > Math.abs(c.steer) ? 13 : 18, dt);

  // ---- forces (sub-stepped: the tyre model is stiff) ---------------------------------------------------------
  const sub = 4;
  const sdt = dt / sub;
  let axSum = 0, aySum = 0;
  let slipF = 0, slipR = 0, spin = 0, lock = 0, braking = 0;
  let drive = 0;
  if (!air) {
    if (!c.reversing) {
      if (thr > 0.02) {
        const rpm = c.rpm;
        let a = thr * GEAR_ACC[c.gear] * (1.1 - 0.5 * rpm * rpm) * (boost ? 1.5 : 1);
        if (c.shiftT > 0) a *= 0.1;
        if (rpm > 1) a *= Math.max(0, 1 - (rpm - 1) * 9);
        drive = a;
      } else if (thr < -0.02 && vf > 0.8) braking = -thr * BRAKE;
      else drive = -(vf >= 0 ? 1 : -1) * (0.9 + 3.2 * c.rpm); // engine braking: always against the direction of travel (it used to push a car that had been knocked backwards on, away from the wall)
    } else {
      if (thr < -0.02) drive = thr * 13 * Math.max(0, 1 - (-vf / 9) ** 2);
      else if (thr > 0.02 && vf < -0.8) braking = thr * BRAKE;
      else drive = -(vf >= 0 ? 1 : -1) * (0.9 + 3.2 * c.rpm);
    }
  }
  const dirV = vf >= 0 ? 1 : -1;
  for (let k = 0; k < sub; k++) {
    fx = Math.sin(c.h); fz = Math.cos(c.h);
    if (air) {
      vf -= 0.006 * vf * Math.abs(vf) * sdt;
      c.w *= Math.exp(-0.4 * sdt);
      c.h += c.w * sdt;
      continue;
    }
    const sh = clamp((c.ax * H) / L, -0.3 * GRAV, 0.3 * GRAV);
    const NF = GRAV * (LR / L) - sh;
    const NR = GRAV - NF;
    const muF = 1.25 * grip;
    let muR = 1.2 * grip;
    let muRLat = muR;
    const hb = inp.handbrake;
    if (hb) { muR *= 0.8; muRLat = muR * 0.62; }
    const capF = muF * NF;
    const capR = muR * NR;
    // rear axle (driven): drive force minus brakes
    let fxr = drive;
    if (braking > 0) fxr -= dirV * braking * 0.38;
    if (hb && Math.abs(vf) > 0.3) fxr -= dirV * 7;
    // engine braking / rolling resistance may not push the car through zero speed
    const maxStop = Math.abs(vf) / sdt;
    if (braking <= 0 && Math.abs(thr) <= 0.02 && !hb) fxr = clamp(fxr, -maxStop, maxStop);
    let fxrC = clamp(fxr, -capR, capR);
    if (Math.abs(fxr) > capR && drive * fxr > 0 && braking <= 0 && !hb) spin = Math.max(spin, clamp((Math.abs(fxr) - capR) / capR, 0, 1));
    if (Math.abs(fxr) > capR && (braking > 0 || hb) && Math.abs(vf) > 1) lock = Math.max(lock, hb ? 1 : clamp((Math.abs(fxr) - capR) / capR + 0.35, 0, 1));
    // front axle: brakes only
    let fxf = braking > 0 ? -dirV * braking * 0.62 : 0;
    const fxfC = clamp(fxf, -capF, capF);
    if (Math.abs(fxf) > capF && Math.abs(vf) > 1) lock = Math.max(lock, 0.5);
    if (lock > 0.5 && braking > 0) muRLat *= 0.8;
    fxf = fxfC;
    fxr = fxrC;
    // slip angles
    const spd = Math.max(Math.abs(vf), 1.6);
    const af = (vl + LF * c.w) / spd - c.steer * dirV;
    const ar = (vl - LR * c.w) / spd;
    const budgetF = capF * Math.sqrt(Math.max(0.05, 1 - 0.55 * (fxf / capF) ** 2 || 0));
    const budgetR = muRLat * NR * Math.sqrt(Math.max(0.05, 1 - 0.55 * (fxr / Math.max(capR, 1e-3)) ** 2));
    const sat = (a: number) => Math.sin(1.5 * Math.atan(7.5 * a));
    // tyres only grip once the car is rolling: at a standstill steering must not push the car around
    const kv = clamp((Math.abs(vf) + Math.abs(vl) * 0.5 - 0.15) / 1.8, 0, 1);
    const fyf = -budgetF * sat(af) * kv;
    const fyr = -budgetR * sat(ar) * kv;
    if (kv < 1) {
      vl *= Math.exp(-7 * (1 - kv) * sdt);
      c.w *= Math.exp(-7 * (1 - kv) * sdt);
    }
    slipF = Math.max(slipF, Math.abs(af));
    slipR = Math.max(slipR, Math.abs(ar));
    const cd = Math.cos(c.steer), sd = Math.sin(c.steer);
    const ax = fxr + fxf * cd - fyf * sd - 0.0105 * vf * Math.abs(vf) - 0.35 * Math.sign(vf);
    const ay = fyr + fyf * cd + fxf * sd;
    const dvf = ax + c.w * vl;
    const dvl = ay - c.w * vf;
    const dw = (LF * (fyf * cd + fxf * sd) - LR * fyr) / IZ - 0.35 * c.w - 0.22 * c.w * Math.abs(c.w);
    // rolling resistance must not reverse the sign
    const nvf = vf + dvf * sdt;
    vf = vf !== 0 && Math.sign(nvf) !== Math.sign(vf) && braking <= 0 && Math.abs(thr) <= 0.02 && !hb ? 0 : nvf;
    vl += dvl * sdt;
    c.w += dw * sdt;
    c.h += c.w * sdt;
    axSum += ax;
    aySum += ay;
  }
  if (!air) {
    c.ax = damp(c.ax, axSum / sub, 9, dt);
    c.ay = damp(c.ay, aySum / sub, 9, dt);
  } else {
    c.ax = damp(c.ax, 0, 6, dt);
    c.ay = damp(c.ay, 0, 6, dt);
  }
  c.slipF = clamp((slipF - 0.12) / 0.3, 0, 1) * (Math.abs(vf) > 2.5 ? 1 : 0);
  c.slipR = clamp((slipR - 0.12) / 0.3, 0, 1) * (Math.abs(vf) > 2.5 ? 1 : 0);
  c.spinSlip = damp(c.spinSlip, spin, 12, dt);
  c.lockSlip = damp(c.lockSlip, lock, 14, dt);
  c.brake = braking > 0 || inp.handbrake;

  // back to world space with the new heading
  fx = Math.sin(c.h); fz = Math.cos(c.h);
  lx = Math.cos(c.h); lz = -Math.sin(c.h);
  c.vx = fx * vf + lx * vl;
  c.vz = fz * vf + lz * vl;
  c.x += c.vx * dt;
  c.z += c.vz * dt;
  c.speed = Math.hypot(c.vx, c.vz);

  // ---- vertical: ride the terrain, leave it at the end of a ramp --------------------------------------------
  const sinH = Math.sin(c.h), cosH = Math.cos(c.h);
  const gFront = T.at(c.x + sinH * LF, c.z + cosH * LF, c.y);
  const gRear = T.at(c.x - sinH * LR, c.z - cosH * LR, c.y);
  const gLeft = T.at(c.x + cosH * 1.2, c.z - sinH * 1.2, c.y);
  const gRight = T.at(c.x - cosH * 1.2, c.z + sinH * 1.2, c.y);
  const gy = (gFront + gRear) / 2;
  const prevGy = c.gy;
  c.gy = gy;
  const wasAir = !c.grounded;
  c.vy -= GRAV * dt;
  c.y += c.vy * dt;
  if (c.y <= gy) {
    const impact = -c.vy;
    c.y = gy;
    if (wasAir && impact > 3.5) {
      c.landed = impact;
      c.heaveV -= impact * 0.5;
      c.pitchV += (c.pitch < 0 ? 1 : -1) * impact * 0.05;
    }
    // (the launch speed is what the slope under the wheels gives, never more: a sudden step in the ground, a respawn or a frame hiccup must not fire the buggy into the sky)
    c.vy = clamp((gy - prevGy) / Math.max(dt, 1e-3), 0, 2 + 0.95 * c.speed);
    c.grounded = true;
  } else if (c.y > gy + 0.06) c.grounded = false;
  // ground following: when the ground drops away faster than gravity pulls, the car comes off the ramp
  if (c.grounded && c.y > gy + 0.02) c.grounded = false;
  // a sturdy ride: a bank, a slope or the end of a bridge ramp does not throw the buggy into the air. Only a real jump (Space, or a steep
  // crest taken fast) leaves the ground; otherwise the wheels follow the terrain down and the car stays planted.
  if (!c.grounded && c.vy < 0.9 && c.y < gy + 0.32 + 0.022 * c.speed) {
    c.y = gy;
    c.vy = clamp((gy - prevGy) / Math.max(dt, 1e-3), -1, 1.5);
    c.grounded = true;
  }
  // a pond basin is a smooth dip, not a ledge: the wheels follow it down and back up
  if ((gy < -0.01 || prevGy < -0.01) && c.y < gy + 0.45 && c.vy < 0.6) {
    c.vy = 0;
    c.y = gy;
    c.grounded = true;
  }

  // a safety net: whatever happens (a respawn, a bad frame), the buggy never ends up far above the ground, below it, or with broken numbers
  if (!Number.isFinite(c.x + c.z + c.y + c.vy + c.vx + c.vz + c.h)) {
    c.x = 0; c.z = 0; c.y = T.at(0, 0); c.vx = c.vz = c.vy = c.w = 0; c.pitch = c.roll = c.pitchV = c.rollV = 0;
  }
  if (c.y > gy + 26) { c.y = gy + 26; if (c.vy > 0) c.vy = 0; }
  if (c.y < gy - 0.2 && c.vy < 0) { c.y = gy; c.vy = 0; }

  // ---- suspension / body attitude -----------------------------------------------------------------------------
  let pitchT: number, rollT: number;
  if (c.grounded) {
    pitchT = -Math.atan2(gFront - gRear, L) - c.ax * 0.0031;
    rollT = Math.atan2(gLeft - gRight, 2.4) + c.ay * 0.0038; // (the body leans WITH the ground: the side on higher ground rides higher)
  } else {
    const sp = Math.max(8, Math.abs(vf));
    pitchT = -clamp(c.vy / sp, -0.9, 0.9) * 0.45;
    rollT = 0;
  }
  c.pitchV += (-95 * (c.pitch - pitchT) - 11 * c.pitchV) * dt;
  c.pitch += c.pitchV * dt;
  c.rollV += (-110 * (c.roll - rollT) - 12 * c.rollV) * dt;
  c.roll += c.rollV * dt;
  c.heaveV += (-150 * c.heave - 13 * c.heaveV) * dt;
  c.heave += c.heaveV * dt;
  c.heave = clamp(c.heave, -0.35, 0.2);
  // wheel travel: each wheel stays on the road while the body moves around it (and hangs when airborne)
  const wz = [LF, LF, -LR, -LR];
  const wx = [-1.18, 1.18, -1.18, 1.18];
  for (let i = 0; i < 4; i++) {
    if (c.grounded) c.wheelY[i] = clamp(-(c.heave - c.pitch * wz[i] + c.roll * wx[i]), -0.17, 0.17);
    else c.wheelY[i] = damp(c.wheelY[i], -0.16, 9, dt);
  }

  // ---- wheel rotation ----------------------------------------------------------------------------------------
  c.wheelF += (vf / WHEEL_R) * dt;
  const locked = c.handbrake || c.lockSlip > 0.8;
  const rearV = locked ? 0 : vf + Math.sign(drive || 1) * c.spinSlip * 9 * (thr > 0.02 ? 1 : 0);
  c.wheelR += (rearV / WHEEL_R) * dt;
  c.wheelF = c.wheelF % (TAU * 100);
  c.wheelR = c.wheelR % (TAU * 100);
}

// =============================================================================================== impulses on the car
export interface Hit {
  /** impact speed along the normal */
  speed: number;
}

/** car circle centre i in world space */
export function carCircle(c: CarState, i: number, out: [number, number]) {
  const off = CAR.OFFS[i];
  out[0] = c.x + Math.sin(c.h) * off;
  out[1] = c.z + Math.cos(c.h) * off;
}

/**
 * Impulse of size jj (velocity change of the car, i.e. J / carMass) along world normal n applied at lever arm r from the
 * centre of gravity: changes the linear velocity and the yaw rate.
 */
export function carImpulse(c: CarState, nx: number, nz: number, rx: number, rz: number, jj: number) {
  c.vx += nx * jj;
  c.vz += nz * jj;
  // perp(r) = (rz, -rx)
  c.w += ((rz * nx - rx * nz) * jj) / CAR.IZ;
  c.w = clamp(c.w, -6, 6);
}

/** effective inverse mass (per unit car mass) of the car for an impulse along n at lever arm r */
export function carInvMass(nx: number, nz: number, rx: number, rz: number) {
  const pn = rz * nx - rx * nz;
  return 1 + (pn * pn) / CAR.IZ;
}

/** velocity of the car's contact point along n */
export function carPointVel(c: CarState, nx: number, nz: number, rx: number, rz: number) {
  return (c.vx + c.w * rz) * nx + (c.vz - c.w * rx) * nz;
}

// =============================================================================================== props
export type PropKind = "crate" | "cone" | "ball" | "pin" | "letter" | "lamp" | "bench" | "block" | "lantern" | "log";

export interface PropDef {
  kind: PropKind;
  r: number;
  half: [number, number, number];
  mass: number;
  restitution: number;
  mu: number;
  /** weight of the +Y face when picking which face the prop wants to rest on (lower = tips over easier) */
  upW: number;
  /** how high the bumper hits relative to the centre of mass (tipping lever) */
  arm: number;
  /** extra pop when hit */
  lift: number;
}

export const PROP_DEFS: Record<PropKind, PropDef> = {
  crate: { kind: "crate", r: 0.78, half: [0.675, 0.675, 0.675], mass: 2.0, restitution: 0.3, mu: 0.55, upW: 1, arm: 0.5, lift: 0.1 },
  cone: { kind: "cone", r: 0.5, half: [0.5, 0.5, 0.5], mass: 0.5, restitution: 0.35, mu: 0.5, upW: 0.82, arm: 0.9, lift: 0.28 },
  ball: { kind: "ball", r: 0.85, half: [0.85, 0.85, 0.85], mass: 0.8, restitution: 0.62, mu: 0.0, upW: 1, arm: 0, lift: 0.18 },
  pin: { kind: "pin", r: 0.46, half: [0.44, 1.1, 0.44], mass: 0.5, restitution: 0.4, mu: 0.45, upW: 0.55, arm: 1.2, lift: 0.3 },
  /** a big standing letter: a tall slab that tips over and lies on its flat face */
  letter: { kind: "letter", r: 0.9, half: [0.75, 1.15, 0.55], mass: 3.6, restitution: 0.12, mu: 0.9, upW: 0.82, arm: 2.4, lift: 0.16 },
  /** a slim iron lamp-post: topples over like a skittle and lies on its side */
  lamp: { kind: "lamp", r: 0.42, half: [0.25, 2.05, 0.25], mass: 3.0, restitution: 0.2, mu: 0.6, upW: 0.5, arm: 1.8, lift: 0.14 },
  /** a park bench: sits on its feet, can be shoved about and flipped */
  bench: { kind: "bench", r: 1.0, half: [0.97, 0.55, 0.32], mass: 3.5, restitution: 0.15, mu: 0.8, upW: 1, arm: 0.9, lift: 0.08 },
  /** a heavy pale stone block (stacks like a crate) */
  block: { kind: "block", r: 0.62, half: [0.5, 0.5, 0.5], mass: 3.2, restitution: 0.12, mu: 0.9, upW: 1, arm: 0.6, lift: 0.06 },
  /** a log seat: a heavy cylinder (it can lie any way round about its own axis) */
  log: { kind: "log", r: 0.8, half: [1.2, 0.3, 0.3], mass: 3.0, restitution: 0.1, mu: 0.95, upW: 1, arm: 0.5, lift: 0.06 },
  /** a small lantern that sits on top of the blocks */
  lantern: { kind: "lantern", r: 0.34, half: [0.27, 0.34, 0.27], mass: 0.35, restitution: 0.3, mu: 0.6, upW: 0.9, arm: 0.5, lift: 0.2 },
};

export interface Prop {
  def: PropDef;
  kind: PropKind;
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  /** orientation, row-major 3x3 (rows = world axes, columns = body axes) */
  R: number[];
  wx: number; wy: number; wz: number;
  sx: number; sy: number; sz: number; syaw: number;
  grounded: boolean;
  /** world-half-height of the current orientation */
  hyW: number;
  /** time since the last impact sound */
  hitT: number;
  /** true while sleeping (no motion): skipped by the solver */
  asleep: boolean;
  still: number;
}

const rotY = (a: number): number[] => {
  const c = Math.cos(a), s = Math.sin(a);
  return [c, 0, s, 0, 1, 0, -s, 0, c];
};

function halfHeight(p: Prop): number {
  const R = p.R;
  const h = p.def.half;
  if (p.kind === "ball") return h[1];
  return h[0] * Math.abs(R[3]) + h[1] * Math.abs(R[4]) + h[2] * Math.abs(R[5]);
}

export function newProp(kind: PropKind, x: number, z: number, yaw: number, y0 = 0): Prop {
  const def = PROP_DEFS[kind];
  const p: Prop = {
    def, kind, x, y: 0, z, vx: 0, vy: 0, vz: 0, R: rotY(yaw), wx: 0, wy: 0, wz: 0,
    sx: x, sy: y0, sz: z, syaw: yaw, grounded: true, hyW: 0, hitT: 1, asleep: false, still: 0,
  };
  p.hyW = halfHeight(p);
  p.y = y0 + p.hyW;
  return p;
}

export function resetProp(p: Prop) {
  p.x = p.sx; p.z = p.sz; p.vx = p.vy = p.vz = 0; p.wx = p.wy = p.wz = 0;
  p.R = rotY(p.syaw);
  p.hyW = halfHeight(p);
  p.y = p.sy + p.hyW;
  p.asleep = false; p.still = 0; p.grounded = true;
}

function orthonormalize(R: number[]) {
  // columns are body axes
  let a0 = R[0], a1 = R[3], a2 = R[6];
  let l = Math.hypot(a0, a1, a2) || 1; a0 /= l; a1 /= l; a2 /= l;
  let b0 = R[1], b1 = R[4], b2 = R[7];
  const d = a0 * b0 + a1 * b1 + a2 * b2;
  b0 -= a0 * d; b1 -= a1 * d; b2 -= a2 * d;
  l = Math.hypot(b0, b1, b2) || 1; b0 /= l; b1 /= l; b2 /= l;
  const c0 = a1 * b2 - a2 * b1, c1 = a2 * b0 - a0 * b2, c2 = a0 * b1 - a1 * b0;
  R[0] = a0; R[3] = a1; R[6] = a2;
  R[1] = b0; R[4] = b1; R[7] = b2;
  R[2] = c0; R[5] = c1; R[8] = c2;
}

function rotate(R: number[], wx: number, wy: number, wz: number, dt: number) {
  const th = Math.hypot(wx, wy, wz) * dt;
  if (th < 1e-6) return;
  const ax = (wx * dt) / th, ay = (wy * dt) / th, az = (wz * dt) / th;
  const c = Math.cos(th), s = Math.sin(th), t = 1 - c;
  // rotation matrix about axis a by th
  const m = [
    t * ax * ax + c, t * ax * ay - s * az, t * ax * az + s * ay,
    t * ax * ay + s * az, t * ay * ay + c, t * ay * az - s * ax,
    t * ax * az - s * ay, t * ay * az + s * ax, t * az * az + c,
  ];
  const o = R.slice();
  for (let r = 0; r < 3; r++) {
    for (let k = 0; k < 3; k++) R[r * 3 + k] = m[r * 3] * o[k] + m[r * 3 + 1] * o[3 + k] + m[r * 3 + 2] * o[6 + k];
  }
}

/** tip a prop: a push of `dv` along horizontal direction (nx, nz) at lever `arm` rotates its top that way */
export function kickProp(p: Prop, nx: number, nz: number, dv: number) {
  if (p.kind === "ball") return;
  const k = (dv * p.def.arm * 1.9) / 0.62;
  p.wx += nz * k;
  p.wz -= nx * k;
  p.asleep = false;
}

/** an explosion at (bx, bz): shoves a prop away and up with a spin, the more so the closer and lighter it is; returns how hard it was hit (0 = out of range) */
export function blastProp(p: Prop, bx: number, bz: number, power: number, radius = 9): number {
  const dx = p.x - bx, dz = p.z - bz;
  const d = Math.hypot(dx, dz) || 0.01;
  if (d > radius) return 0;
  const f = 1 - d / radius;
  const k = (f * f * power) / (0.6 + p.def.mass * 0.45);
  const nx = dx / d, nz = dz / d;
  p.vx += nx * k * 9;
  p.vz += nz * k * 9;
  p.vy += (2 + k * 9) * (p.kind === "ball" ? 0.6 : 1);
  p.wx += (nz * 6 + (Math.random() - 0.5) * 5) * k;
  p.wz += (-nx * 6 + (Math.random() - 0.5) * 5) * k;
  p.wy += (Math.random() - 0.5) * 6 * k;
  p.grounded = false;
  p.asleep = false;
  return k;
}

const WEIGHT_SIDE = 1;
function restingAxis(p: Prop): [number, number, number] {
  // returns the body axis (as a world vector) that should point up
  const R = p.R;
  let best = -1e9;
  let out: [number, number, number] = [0, 1, 0];
  for (let i = 0; i < 3; i++) {
    for (const s of [1, -1]) {
      let w = WEIGHT_SIDE;
      if (p.kind === "cone" || p.kind === "pin" || p.kind === "lamp") {
        if (i === 1) w = s > 0 ? p.def.upW : 0.05;
      }
      if (p.kind === "log" && i === 0) w = 0.15;
      if (p.kind === "bench") {
        // on its feet, or on its back / front; an end-on bench is unlikely
        if (i === 1) w = s > 0 ? 1 : 0.05;
        else if (i === 0) w = 0.3;
        else w = 0.6;
      }
      if (p.kind === "letter") {
        // upright on its feet, or flat on its back or front; never balanced on a side edge or upside down
        if (i === 1) w = s > 0 ? p.def.upW : 0.05;
        else if (i === 0) w = 0.62;
      }
      const comp = R[3 + i] * s * w;
      if (comp > best) {
        best = comp;
        out = [R[i] * s, R[3 + i] * s, R[6 + i] * s];
      }
    }
  }
  return out;
}

export interface PropEvent {
  kind: PropKind | "wall";
  strength: number;
  x: number;
  z: number;
}

/**
 * Move one prop (gravity, bounce, tipping, friction). `support` is the height of whatever it stands on:
 * the terrain or the top of a crate underneath.
 */
export function stepProp(p: Prop, dt: number, support: number, events: PropEvent[]) {
  p.hitT += dt;
  const def = p.def;
  p.hyW = halfHeight(p);
  const bottom = p.y - p.hyW;
  const speedH = Math.hypot(p.vx, p.vz);
  const spinMag = Math.hypot(p.wx, p.wy, p.wz);
  if (p.asleep) {
    if (bottom > support + 0.05) p.asleep = false; // lost its support
    else return;
  }
  // gravity + ground contact
  p.vy -= GRAV * dt;
  p.y += p.vy * dt;
  const floor = support + p.hyW;
  p.grounded = false;
  if (p.y <= floor) {
    p.y = floor;
    if (p.vy < -1.4) {
      const strength = -p.vy;
      if (strength > 2.4 && p.hitT > 0.12) {
        events.push({ kind: p.kind, strength: strength * 0.8, x: p.x, z: p.z });
        p.hitT = 0;
      }
      p.vy = -p.vy * def.restitution;
      // a landing on an edge or corner makes it tumble
      if (p.kind !== "ball") {
        const tilt = Math.sqrt(Math.max(0, 1 - p.R[4] * p.R[4]));
        if (tilt > 0.05) {
          const hx = p.R[5] - 0; void hx;
        }
        p.wx += (Math.random() - 0.5) * strength * 0.35;
        p.wz += (Math.random() - 0.5) * strength * 0.35;
      }
    } else p.vy = 0;
    p.grounded = true;
  }
  if (p.grounded) {
    if (p.kind === "ball") {
      // rolling: spin follows the ground velocity; tiny rolling resistance
      const k = Math.exp(-0.42 * dt);
      p.vx *= k; p.vz *= k;
      p.wx = p.vz / def.r;
      p.wz = -p.vx / def.r;
      p.wy *= Math.exp(-3 * dt);
    } else {
      // Coulomb friction (pins and cones also lose energy tumbling)
      const sp = Math.hypot(p.vx, p.vz);
      if (sp > 1e-4) {
        const dec = Math.min(sp, def.mu * GRAV * dt * (spinMag > 1.5 ? 0.6 : 1));
        p.vx -= (p.vx / sp) * dec;
        p.vz -= (p.vz / sp) * dec;
        // friction at the base tips fast-sliding props over in their direction of travel
        if (sp > 3) {
          const k = (p.hyW * def.mu * GRAV * 0.5) / 0.62 * dt;
          p.wx += (p.vz / sp) * k;
          p.wz -= (p.vx / sp) * k;
        }
      }
      // restoring torque: spring towards the nearest resting face
      const a = restingAxis(p);
      const K = 62;
      p.wx += -a[2] * K * dt;
      p.wz += a[0] * K * dt;
      const dmp = Math.exp(-3.2 * dt);
      p.wx *= dmp;
      p.wz *= dmp;
      p.wy *= Math.exp(-2.4 * dt);
    }
  } else {
    // air drag on spin so nothing whirls forever
    const k = Math.exp(-0.15 * dt);
    p.wx *= k; p.wy *= k; p.wz *= k;
  }
  p.x += p.vx * dt;
  p.z += p.vz * dt;
  rotate(p.R, p.wx, p.wy, p.wz, dt);
  orthonormalize(p.R);
  p.hyW = halfHeight(p);
  // sleep when settled
  const e = Math.abs(p.vx) + Math.abs(p.vz) + Math.abs(p.vy) + Math.abs(p.wx) + Math.abs(p.wy) + Math.abs(p.wz);
  if (p.grounded && e < 0.07) {
    p.still += dt;
    if (p.still > 0.4) { p.asleep = true; p.vx = p.vz = p.vy = p.wx = p.wy = p.wz = 0; }
  } else p.still = 0;
  void speedH;
}

/** the height a prop stands on: terrain or the top of a crate it overlaps */
export function supportFor(p: Prop, props: Prop[], T: Terrain): number {
  let s = T.at(p.x, p.z);
  const bottom = p.y - p.hyW;
  for (const q of props) {
    if (q === p || (q.kind !== "crate" && q.kind !== "block")) continue;
    const dx = p.x - q.x, dz = p.z - q.z;
    if (dx * dx + dz * dz > 0.95) continue;
    const top = q.y + q.hyW;
    if (bottom >= top - 0.4 && top > s) s = top;
  }
  return s;
}

/** prop vs prop (circles in plan, only when they overlap vertically) */
export function propPair(a: Prop, b: Prop, events: PropEvent[]) {
  const dy = Math.abs(a.y - b.y);
  if (dy > (a.hyW + b.hyW) * 0.78) return;
  const dx = a.x - b.x, dz = a.z - b.z;
  const d = Math.hypot(dx, dz);
  const pen = a.def.r + b.def.r - d;
  if (pen <= 0 || d < 1e-4) return;
  const nx = dx / d, nz = dz / d;
  const ma = a.def.mass, mb = b.def.mass;
  const mt = ma + mb;
  a.x += nx * pen * (mb / mt); a.z += nz * pen * (mb / mt);
  b.x -= nx * pen * (ma / mt); b.z -= nz * pen * (ma / mt);
  const rv = (a.vx - b.vx) * nx + (a.vz - b.vz) * nz;
  if (rv >= 0) return;
  const e = (a.def.restitution + b.def.restitution) / 2;
  const j = (-(1 + e) * rv) / (1 / ma + 1 / mb);
  a.vx += (nx * j) / ma; a.vz += (nz * j) / ma;
  b.vx -= (nx * j) / mb; b.vz -= (nz * j) / mb;
  a.asleep = b.asleep = false;
  kickProp(a, nx, nz, (j / ma) * 0.45);
  kickProp(b, -nx, -nz, (j / mb) * 0.45);
  a.vy += (j / ma) * a.def.lift * 0.5;
  b.vy += (j / mb) * b.def.lift * 0.5;
  if (-rv > 1.4 && a.hitT > 0.09) {
    events.push({ kind: Math.abs(a.def.mass - 0.5) < 0.01 ? a.kind : b.kind, strength: -rv, x: a.x, z: a.z });
    a.hitT = 0;
  }
}

/** prop vs a static circle (tree, rock, wall of a house...). h = height of the obstacle. */
export function propVsCircle(p: Prop, cx: number, cz: number, cr: number, ch: number, events: PropEvent[]) {
  if (p.y - p.hyW > ch) return;
  const dx = p.x - cx, dz = p.z - cz;
  const d = Math.hypot(dx, dz);
  const pen = p.def.r + cr - d;
  if (pen <= 0 || d < 1e-4) return;
  const nx = dx / d, nz = dz / d;
  p.x += nx * pen; p.z += nz * pen;
  const vn = p.vx * nx + p.vz * nz;
  if (vn < 0) {
    if (-vn > 2.2 && p.hitT > 0.09) {
      events.push({ kind: "wall", strength: -vn * 0.8, x: p.x, z: p.z });
      p.hitT = 0;
    }
    const e = 0.35 + p.def.restitution * 0.4;
    p.vx -= nx * vn * (1 + e);
    p.vz -= nz * vn * (1 + e);
    kickProp(p, -nx, -nz, -vn * 0.2);
    p.asleep = false;
  }
}

/**
 * The car against one prop. Returns the impact speed (0 when there is no contact) so the caller can play a sound.
 * The prop is pushed out and receives an impulse (with a pop and a tipping kick); the car loses momentum and may be
 * turned by an off-centre hit.
 */
export function carVsProp(c: CarState, p: Prop, floorUnderCar: number): number {
  // vertical overlap: car body spans [y, y+1.5]
  const carBottom = c.y + 0.15 - 0.0;
  const carTop = c.y + 1.5;
  if (p.y + p.hyW < carBottom || p.y - p.hyW > carTop) return 0;
  void floorUnderCar;
  let hitSpeed = 0;
  for (let i = 0; i < CAR.OFFS.length; i++) {
    const cx = c.x + Math.sin(c.h) * CAR.OFFS[i];
    const cz = c.z + Math.cos(c.h) * CAR.OFFS[i];
    const dx = p.x - cx, dz = p.z - cz;
    const d = Math.hypot(dx, dz);
    const pen = p.def.r + CAR.RADIUS - d;
    if (pen <= 0 || d < 1e-4) continue;
    const nx = dx / d, nz = dz / d; // from car to prop
    // contact point and lever arm on the car
    const rx = cx - c.x + nx * CAR.RADIUS;
    const rz = cz - c.z + nz * CAR.RADIUS;
    const vcx = c.vx + c.w * rz, vcz = c.vz - c.w * rx; // car velocity at the contact point
    const rv = (p.vx - vcx) * nx + (p.vz - vcz) * nz; // relative velocity of prop w.r.t. car along n
    // separate (the prop gets most of the correction)
    const share = p.def.mass / (p.def.mass + CAR.MASS);
    p.x += nx * pen * (1 - share);
    p.z += nz * pen * (1 - share);
    c.x -= nx * pen * share;
    c.z -= nz * pen * share;
    if (rv >= 0) continue;
    const e = 0.35;
    const invC = carInvMass(nx, nz, rx, rz) / CAR.MASS;
    const j = (-(1 + e) * rv) / (invC + 1 / p.def.mass); // impulse magnitude (mass units)
    p.vx += (nx * j) / p.def.mass;
    p.vz += (nz * j) / p.def.mass;
    p.vy += (j / p.def.mass) * p.def.lift * 0.35;
    kickProp(p, nx, nz, (j / p.def.mass) * 0.4);
    // spin up balls / crates a bit about the vertical
    p.wy += (rx * nz - rz * nx) * 0.15 * (j / p.def.mass);
    p.asleep = false;
    carImpulse(c, -nx, -nz, rx, rz, j / CAR.MASS);
    hitSpeed = Math.max(hitSpeed, -rv);
  }
  return hitSpeed;
}

const MU_WALL = 0.25;
/** m/s: the fastest a static obstacle may push the car away along its normal */
const MAX_SEPARATION = 0.4;
/** rad/s: the fastest a collision may spin the car */
const MAX_SPIN = 3.2;

/** the car against a static circle obstacle. Returns the impact speed (0 when nothing was hit). */
export function carVsCircle(c: CarState, sx: number, sz: number, sr: number, sh: number, bounce = 0.06): number {
  if (c.y > sh - 0.15) return 0;
  let hit = 0;
  for (let i = 0; i < CAR.OFFS.length; i++) {
    const cx = c.x + Math.sin(c.h) * CAR.OFFS[i];
    const cz = c.z + Math.cos(c.h) * CAR.OFFS[i];
    if (Math.abs(sx - cx) > 4 || Math.abs(sz - cz) > 4) continue;
    const dx = cx - sx, dz = cz - sz;
    const d = Math.hypot(dx, dz);
    const pen = CAR.RADIUS + sr - d;
    if (pen <= 0) continue;
    const nx = d < 1e-4 ? 1 : dx / d, nz = d < 1e-4 ? 0 : dz / d; // from obstacle to car
    c.x += nx * pen;
    c.z += nz * pen;
    const rx = cx - c.x - nx * CAR.RADIUS;
    const rz = cz - c.z - nz * CAR.RADIUS;
    const vn = carPointVel(c, nx, nz, rx, rz);
    if (vn >= 0) continue;
    // a solid object does not throw the buggy back: the hit is (almost) perfectly inelastic, only a faint give remains
    const e = bounce * clamp((-vn - 3) / 14, 0, 1);
    const jj = (-(1 + e) * vn) / carInvMass(nx, nz, rx, rz);
    carImpulse(c, nx, nz, rx, rz, jj);
    // however many contacts stack up (a row of rail posts, a cluster of trunks), never leave faster than a gentle roll-off
    const vAfter = carPointVel(c, nx, nz, rx, rz);
    if (vAfter > MAX_SEPARATION) carImpulse(c, nx, nz, rx, rz, -(vAfter - MAX_SEPARATION) / carInvMass(nx, nz, rx, rz));
    c.w = clamp(c.w, -MAX_SPIN, MAX_SPIN);
    // Coulomb friction along the surface: a glancing hit scrubs speed and drags the nose round, like a real scrape
    const tx = -nz, tz = nx;
    const vt = c.vx * tx + c.vz * tz;
    const jt = clamp(-vt, -MU_WALL * jj, MU_WALL * jj);
    c.vx += tx * jt;
    c.vz += tz * jt;
    // the body reacts: nose dips, chassis rocks on its springs
    const kick = Math.min(-vn, 14);
    c.heaveV -= kick * 0.09;
    c.pitchV += (rx * nx + rz * nz > 0 ? -1 : 1) * kick * 0.012;
    c.rollV += (rz * nx - rx * nz) * kick * 0.01;
    // crumple: part of the forward momentum is lost in the structure
    const loss = clamp(kick * 0.012, 0, 0.16);
    c.vx -= c.vx * loss * Math.abs(nx);
    c.vz -= c.vz * loss * Math.abs(nz);
    hit = Math.max(hit, -vn);
  }
  return hit;
}
