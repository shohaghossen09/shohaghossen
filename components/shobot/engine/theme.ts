/**
 * SHOBOT colour themes. "Sage" is the default and follows the reference look (soft sage-green toy robot,
 * pink feet, orange-brown caps, black neck coil). Every material is derived from a handful of colours.
 */
import type { Material } from "./renderer";
import type { Vec3 } from "./math";

export type Group =
  | "head" | "body" | "belly" | "shoulders" | "neck" | "arm" | "hand" | "leg" | "foot"
  | "eye" | "ear" | "antenna" | "stick" | "bulbR" | "bulbL" | "cheek" | "mouth" | "sparkle";

export interface ThemeDef {
  id: string;
  label: string;
  /** face shell */
  head: string;
  /** torso */
  body: string;
  /** arms + legs */
  limb: string;
  /** feet + hands */
  foot: string;
  /** side caps and shoulder joints */
  trim: string;
  /** neck coil + belly loops */
  dark: string;
  /** straight antenna */
  stick: string;
  /** zigzag antenna wire */
  wire: string;
  /** antenna tips */
  bulb: string;
  /** cheeks */
  blush: string;
}

export const THEMES: ThemeDef[] = [
  { id: "sage", label: "Sage", head: "#7cba99", body: "#6daa8a", limb: "#76b293", foot: "#eaa8a1", trim: "#b87a36", dark: "#1f1d22", stick: "#e2703a", wire: "#c4553b", bulb: "#ffd84d", blush: "#f2a0a0" },
  { id: "candy", label: "Candy", head: "#fdeee6", body: "#ff93b3", limb: "#b7a6ff", foot: "#ffd36b", trim: "#8fd6ff", dark: "#3b2b4f", stick: "#ff7aa0", wire: "#c88bff", bulb: "#ffe27a", blush: "#ff7aa8" },
  { id: "mint", label: "Mint", head: "#effbf6", body: "#7be0c1", limb: "#8db9ff", foot: "#ffe38a", trim: "#ffb5c9", dark: "#2a3a4a", stick: "#ff8fa8", wire: "#6aa3ff", bulb: "#fff09a", blush: "#ff8fa8" },
  { id: "sunset", label: "Sunset", head: "#fff0dc", body: "#ff9d6c", limb: "#c9a0ff", foot: "#ffd86b", trim: "#7fd3c6", dark: "#4a2f3f", stick: "#ff6f91", wire: "#b07cff", bulb: "#ffe58a", blush: "#ff6f91" },
  { id: "berry", label: "Berry", head: "#f7ecff", body: "#b78cff", limb: "#7fe0d0", foot: "#ff9ec7", trim: "#ffd36b", dark: "#2f2147", stick: "#ff7fb0", wire: "#6fd6c8", bulb: "#ffe59a", blush: "#ff7fb0" },
];

export function hexToVec(hex: string): Vec3 {
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

const mix = (a: Vec3, b: Vec3, t: number): Vec3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
const PLUM: Vec3 = [0.3, 0.22, 0.45];
const SKY: Vec3 = [0.85, 0.92, 1];
const ZERO: Vec3 = [0, 0, 0];

function make(
  base: string,
  opts: { spec?: number; shine?: number; emissive?: Vec3; shadeAmt?: number } = {},
): Material {
  const b = hexToVec(base);
  return {
    base: b,
    // tint used for the soft "turned away from the light" side
    shade: scale(mix(b, PLUM, opts.shadeAmt ?? 0.4), 0.9),
    rim: mix(b, SKY, 0.6),
    emissive: opts.emissive ?? ZERO,
    spec: opts.spec ?? 0.4,
    shine: opts.shine ?? 50,
    outline: false,
  };
}

export interface BuiltTheme {
  materials: Record<Group, Material>;
  outline: Vec3;
  blush: Vec3;
  shadow: Vec3;
  bulbR: Vec3;
  bulbL: Vec3;
}

export function buildTheme(t: ThemeDef): BuiltTheme {
  const bulb = hexToVec(t.bulb);
  const glossy = { spec: 0.55, shine: 60 };
  const materials: Record<Group, Material> = {
    head: make(t.head, { ...glossy, shadeAmt: 0.35 }),
    body: make(t.body, { spec: 0.5, shine: 55 }),
    belly: make(t.dark, { spec: 0.7, shine: 70 }),
    shoulders: make(t.trim, { spec: 0.75, shine: 75 }),
    neck: make(t.dark, { spec: 0.7, shine: 70 }),
    arm: make(t.limb, { spec: 0.45, shine: 55 }),
    hand: make(t.foot, { spec: 0.4, shine: 45 }),
    leg: make(t.limb, { spec: 0.45, shine: 55 }),
    foot: make(t.foot, { spec: 0.45, shine: 45 }),
    eye: make("#0d0d12", { spec: 1.5, shine: 130, shadeAmt: 0.1 }),
    ear: make(t.trim, { spec: 0.75, shine: 75 }),
    antenna: make(t.wire, { spec: 0.5, shine: 60 }),
    stick: make(t.stick, { spec: 0.6, shine: 60 }),
    bulbR: make(t.bulb, { emissive: scale(bulb, 0.3), spec: 0.6, shine: 70 }),
    bulbL: make(t.bulb, { emissive: scale(bulb, 0.3), spec: 0.6, shine: 70 }),
    cheek: make(t.blush, { emissive: scale(hexToVec(t.blush), 0.12), spec: 0 }),
    mouth: make("#15101a", { spec: 0.4, shine: 70, shadeAmt: 0.1 }),
    sparkle: make("#ffffff", { emissive: [0.7, 0.7, 0.7], spec: 0 }),
  };
  // used by the (optional) outline pass and tinted shadow colour
  const outline = scale(mix(hexToVec(t.body), hexToVec("#241831"), 0.82), 1);
  const shadow = mix(hexToVec(t.dark), [0.08, 0.07, 0.06], 0.6);
  return { materials, outline, blush: hexToVec(t.blush), shadow, bulbR: bulb, bulbL: bulb };
}
