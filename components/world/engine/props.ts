/**
 * Static scenery objects for the About world, built from the mesh kit: fences, hay bales, benches, a barn, a lighthouse,
 * a pier and rowboat, tents, beach umbrellas, a campfire, barrels, logs, mushrooms and stone walls.
 * Each builder returns role-tagged parts in local space (origin on the ground); world.ts places and colours them.
 */
import { cylinder, fixWinding, roundedBox, sphere, torus, type MeshData } from "./geometry";
import { lump, merge, tube, xf, type Part, type Rnd, type V3 } from "./flora";

const rr = (rnd: Rnd, a: number, b: number) => a + (b - a) * rnd();
const box = (sx: number, sy: number, sz: number, r = 0.02) => roundedBox(sx, sy, sz, r, 1);

export interface Prop {
  parts: Part[];
  /** collision radius (0 = walk through) and height used for impact sounds */
  r: number;
  h: number;
}

export function fence(rnd: Rnd, len = 8): Prop {
  const wood: MeshData[] = [];
  const n = Math.max(1, Math.round(len / 2));
  const step = len / n;
  for (let i = 0; i <= n; i++) {
    const h = 1.05 + (rnd() - 0.5) * 0.12;
    wood.push(xf(box(0.16, h, 0.16, 0.04), { t: [i * step, h / 2, 0], rz: (rnd() - 0.5) * 0.05 }));
  }
  for (const y of [0.42, 0.82]) wood.push(xf(box(len, 0.11, 0.05, 0.02), { t: [len / 2, y + (rnd() - 0.5) * 0.02, 0.05] }));
  return { parts: [{ role: "wood", mesh: merge(wood) }], r: 0, h: 1 };
}

export function stoneWall(rnd: Rnd, len = 8): Prop {
  const stones: MeshData[] = [];
  let x = 0;
  while (x < len) {
    const w = rr(rnd, 0.5, 0.9);
    const h = rr(rnd, 0.35, 0.6);
    stones.push(xf(lump(box(w, h, 0.6, 0.12), 0.1, rnd() * 50), { t: [x + w / 2, h / 2, (rnd() - 0.5) * 0.06] }));
    if (rnd() < 0.7) stones.push(xf(lump(box(w * 0.8, h * 0.8, 0.5, 0.12), 0.1, rnd() * 50), { t: [x + w / 2 + (rnd() - 0.5) * 0.2, h + h * 0.4 - 0.02, 0] }));
    x += w;
  }
  return { parts: [{ role: "rock0", mesh: merge(stones) }], r: 0, h: 1 };
}

export function hayBale(rnd: Rnd): Prop {
  const body = xf(cylinder(0.58, 0.58, 0.95, 14), { rz: Math.PI / 2, ry: rnd() * 6, t: [0, 0.58, 0] });
  const bands = [-0.28, 0.28].map((o) => xf(cylinder(0.6, 0.6, 0.06, 14), { rz: Math.PI / 2, t: [o, 0.58, 0] }));
  return { parts: [{ role: "hay", mesh: body }, { role: "twine", mesh: merge(bands) }], r: 0.8, h: 2 };
}

export function barrel(): Prop {
  const body = cylinder(0.42, 0.42, 0.95, 12);
  const bulge = cylinder(0.47, 0.47, 0.5, 12, false);
  const rings = [-0.32, 0.32].map((y) => xf(cylinder(0.49, 0.49, 0.06, 12), { t: [0, y, 0] }));
  return {
    parts: [
      { role: "barrel", mesh: xf(merge([body, bulge]), { t: [0, 0.48, 0] }) },
      { role: "metal", mesh: xf(merge(rings), { t: [0, 0.48, 0] }) },
    ],
    r: 0.5,
    h: 3,
  };
}

export function bench(): Prop {
  // a park bench: slatted seat and back on cast-iron ends with arm rests (the slats are wood, the frame is dark iron)
  const wood: MeshData[] = [];
  for (let i = 0; i < 5; i++) wood.push(xf(box(1.9, 0.045, 0.085, 0.015), { t: [0, 0.5, -0.22 + i * 0.11] }));
  for (let i = 0; i < 3; i++) wood.push(xf(box(1.9, 0.11, 0.04, 0.015), { t: [0, 0.75 + i * 0.17, -0.285 - i * 0.025], rx: -0.14 }));
  const iron: MeshData[] = [];
  for (const x of [-0.84, 0.84]) {
    iron.push(xf(box(0.07, 0.5, 0.07, 0.02), { t: [x, 0.25, 0.22] }));
    iron.push(xf(box(0.07, 0.5, 0.07, 0.02), { t: [x, 0.25, -0.24] }));
    iron.push(xf(box(0.06, 0.62, 0.05, 0.015), { t: [x, 0.82, -0.31], rx: -0.14 }));
    iron.push(xf(box(0.06, 0.05, 0.6, 0.015), { t: [x, 0.64, -0.02] }));
    iron.push(xf(box(0.06, 0.05, 0.56, 0.015), { t: [x, 0.47, -0.01] }));
    iron.push(xf(box(0.06, 0.18, 0.05, 0.015), { t: [x, 0.55, 0.26] }));
  }
  iron.push(xf(box(1.7, 0.04, 0.04, 0.012), { t: [0, 0.12, 0.22] }));
  iron.push(xf(box(1.7, 0.04, 0.04, 0.012), { t: [0, 0.12, -0.24] }));
  return { parts: [{ role: "wood", mesh: merge(wood) }, { role: "lampIron", mesh: merge(iron) }], r: 1.0, h: 3 };
}

/** a fallen log seat: a rough bark cylinder with pale sawn ends, origin at its centre, length along x */
export function logSeat(len = 2.4, rad = 0.3): Prop {
  return {
    parts: [
      { role: "bark", mesh: xf(lump(cylinder(rad, rad * 1.07, len, 10), 0.03, 7), { rz: Math.PI / 2 }) },
      { role: "wood2", mesh: merge([-1, 1].map((sd) => xf(cylinder(rad * 0.93, rad * 0.93, 0.02, 10), { rz: Math.PI / 2, t: [sd * (len / 2 + 0.005), 0, 0] }))) },
    ],
    r: 0.5,
    h: 3,
  };
}

export function stump(rnd: Rnd): Prop {
  const s = rr(rnd, 0.8, 1.3);
  return {
    parts: [
      { role: "bark", mesh: xf(lump(cylinder(0.34, 0.44, 0.45, 10), 0.05, rnd() * 20), { s, t: [0, 0.22 * s, 0] }) },
      { role: "wood2", mesh: xf(cylinder(0.3, 0.3, 0.02, 10), { s, t: [0, 0.455 * s, 0] }) },
    ],
    r: 0.45 * s,
    h: 3,
  };
}

export function fallenLog(rnd: Rnd): Prop {
  const L = rr(rnd, 2.6, 4);
  return {
    parts: [
      { role: "bark", mesh: xf(lump(cylinder(0.3, 0.34, L, 9), 0.04, rnd() * 20), { rz: Math.PI / 2, ry: 0, t: [0, 0.32, 0] }) },
      { role: "wood2", mesh: xf(cylinder(0.27, 0.27, 0.02, 9), { rz: Math.PI / 2, t: [L / 2 + 0.01, 0.32, 0] }) },
    ],
    r: 0,
    h: 3,
  };
}

export function mushrooms(rnd: Rnd): Prop {
  const stems: MeshData[] = [];
  const caps: MeshData[] = [];
  for (let k = 0; k < 4; k++) {
    const a = rnd() * 6.28, d = rnd() * 0.5;
    const s = rr(rnd, 0.6, 1.2);
    const x = Math.cos(a) * d, z = Math.sin(a) * d;
    stems.push(xf(cylinder(0.05, 0.07, 0.22, 7), { s, t: [x, 0.11 * s, z] }));
    caps.push(xf(sphere(1, 9, 5), { s: [0.17 * s, 0.1 * s, 0.17 * s], t: [x, 0.24 * s, z] }));
  }
  return { parts: [{ role: "shroomStem", mesh: merge(stems) }, { role: "shroomCap", mesh: merge(caps) }], r: 0, h: 1 };
}

export function tent(rnd: Rnd): Prop {
  const body = xf(cylinder(0, 1.9, 2.0, 4), { ry: Math.PI / 4, t: [0, 1.0, 0] });
  const door = xf(box(0.7, 1.0, 0.05, 0.02), { t: [0, 0.5, 1.2], rx: -0.38 });
  const poles = xf(cylinder(0.04, 0.04, 0.5, 5), { t: [0, 2.2, 0] });
  void rnd;
  return { parts: [{ role: "tent", mesh: body }, { role: "tentDoor", mesh: door }, { role: "metal", mesh: poles }], r: 1.5, h: 3 };
}

export function umbrella(rnd: Rnd): Prop {
  const pole = xf(cylinder(0.04, 0.04, 2.3, 6), { t: [0, 1.15, 0], rz: 0.08 });
  const canopy = xf(cylinder(0.05, 1.45, 0.5, 10, false), { t: [0.1, 2.25, 0] });
  const alt = rnd() < 0.5 ? "umbrellaA" : "umbrellaB";
  return { parts: [{ role: "metal", mesh: pole }, { role: alt, mesh: canopy }], r: 0.2, h: 4 };
}

export function lounger(): Prop {
  const base = xf(box(0.75, 0.1, 1.6, 0.04), { t: [0, 0.3, 0] });
  const back = xf(box(0.75, 0.08, 0.8, 0.04), { t: [0, 0.65, -0.95], rx: 0.9 });
  const legs = [-0.3, 0.3].flatMap((x) => [-0.7, 0.7].map((z) => xf(box(0.06, 0.28, 0.06), { t: [x, 0.14, z] })));
  return { parts: [{ role: "towel", mesh: merge([base, back]) }, { role: "metal", mesh: merge(legs) }], r: 0, h: 3 };
}

export function campfire(rnd: Rnd): Prop {
  const rocks: MeshData[] = [];
  for (let k = 0; k < 9; k++) {
    const a = (k / 9) * 6.28;
    rocks.push(xf(lump(sphere(1, 7, 5), 0.25, rnd() * 50), { s: [0.24, 0.16, 0.2], t: [Math.cos(a) * 0.85, 0.1, Math.sin(a) * 0.85], ry: a }));
  }
  const logs: MeshData[] = [];
  for (let k = 0; k < 3; k++) logs.push(xf(cylinder(0.09, 0.1, 1.15, 7), { rz: Math.PI / 2 - 0.35, ry: (k / 3) * 3.14, t: [0, 0.2, 0] }));
  const ash = xf(cylinder(0.7, 0.7, 0.03, 12), { t: [0, 0.02, 0] });
  return { parts: [{ role: "rock1", mesh: merge(rocks) }, { role: "bark", mesh: merge(logs) }, { role: "ash", mesh: ash }], r: 0.9, h: 3 };
}

export function barn(): Prop {
  const W = 9, D = 6.4, Hh = 3.6;
  const body = xf(box(W, Hh, D, 0.04), { t: [0, Hh / 2, 0] });
  // gable ends
  const gable = { pos: [-W / 2, Hh, D / 2, W / 2, Hh, D / 2, 0, Hh + 2.2, D / 2, -W / 2, Hh, -D / 2, W / 2, Hh, -D / 2, 0, Hh + 2.2, -D / 2], nor: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, -1, 0, 0, -1], idx: [0, 1, 2, 3, 5, 4] };
  const slope = Math.atan2(2.2, W / 2);
  const roofLen = Math.hypot(W / 2, 2.2) + 0.5;
  const roofs = [1, -1].map((sd) => xf(box(roofLen, 0.18, D + 0.7, 0.03), { t: [sd * (W / 4 + 0.1), Hh + 1.18, 0], rz: -sd * slope }));
  const door = xf(box(2.6, 2.7, 0.08, 0.03), { t: [0, 1.35, D / 2 + 0.03] });
  const cross = [xf(box(0.14, 3.1, 0.06), { t: [0, 1.35, D / 2 + 0.09], rz: 0.65 }), xf(box(0.14, 3.1, 0.06), { t: [0, 1.35, D / 2 + 0.09], rz: -0.65 })];
  return {
    parts: [
      { role: "barnRed", mesh: merge([body, gable]) },
      { role: "barnRoof", mesh: merge(roofs) },
      { role: "barnTrim", mesh: merge([door, ...cross]) },
    ],
    r: 4.2,
    h: 8,
  };
}

export function lighthouse(): Prop {
  const parts: Part[] = [];
  const white: MeshData[] = [];
  const red: MeshData[] = [];
  const seg = [0, 3.2, 6.4, 9.6];
  seg.forEach((y, i) => {
    const r0 = 2.5 - (y / 13) * 0.95;
    const r1 = 2.5 - ((y + 3.2) / 13) * 0.95;
    (i % 2 ? red : white).push(xf(cylinder(r1, r0, 3.2, 20), { t: [0, y + 1.6, 0] }));
  });
  parts.push({ role: "white", mesh: merge(white) }, { role: "red", mesh: merge(red) });
  parts.push({ role: "dark", mesh: merge([xf(cylinder(2.1, 2.1, 0.35, 20), { t: [0, 12.95, 0] }), xf(cylinder(0.0, 1.35, 1.3, 16), { t: [0, 15.55, 0] }), xf(box(0.9, 1.8, 0.1), { t: [0, 1.0, 1.9] })]) });
  parts.push({ role: "lamp", mesh: xf(cylinder(1.0, 1.0, 1.5, 14), { t: [0, 13.9, 0] }) });
  return { parts, r: 2.7, h: 8 };
}

/** pier along +x from the origin: planks, rails and posts that reach down into the water */
export function pier(len = 22): Prop {
  const deck: MeshData[] = [];
  const posts: MeshData[] = [];
  const n = Math.floor(len / 0.5);
  for (let i = 0; i < n; i++) deck.push(xf(box(0.46, 0.1, 2.5, 0.02), { t: [i * 0.5 + 0.25, 0.3, 0] }));
  for (let x = 0.4; x < len; x += 3) {
    for (const z of [-1.2, 1.2]) {
      posts.push(xf(cylinder(0.16, 0.19, 6.2, 8), { t: [x, -2.6, z] }));
      posts.push(xf(cylinder(0.15, 0.15, 0.9, 8), { t: [x, 0.7, z] }));
    }
  }
  const rails: MeshData[] = [-1.2, 1.2].map((z) => xf(box(len, 0.07, 0.07), { t: [len / 2, 1.1, z] }));
  return { parts: [{ role: "wood", mesh: merge([...deck, ...rails]) }, { role: "bark", mesh: merge(posts) }], r: 0, h: 1 };
}

export function rowboat(): Prop {
  const hull = xf(sphere(1, 14, 8), { s: [1.9, 0.5, 0.8], t: [0, 0.05, 0] });
  const inside = xf(cylinder(1.0, 1.0, 0.03, 16), { s: [1.62, 1, 0.64], t: [0, 0.34, 0] });
  const seats = [-0.7, 0.5].map((x) => xf(box(0.22, 0.05, 1.25), { t: [x, 0.37, 0] }));
  const oars = [-1, 1].map((sd) => xf(cylinder(0.025, 0.025, 2.1, 5), { rx: Math.PI / 2 - 0.35 * sd, t: [0.1, 0.5, sd * 0.85], rz: 0 }));
  return { parts: [{ role: "boat", mesh: hull }, { role: "wood2", mesh: merge([inside, ...seats]) }, { role: "wood", mesh: merge(oars) }], r: 0, h: 3 };
}

/** lily pads for the ponds: flat discs with a notch and a flower or two */
export function lilies(rnd: Rnd, n = 8, spread = 1.6): Prop {
  const pads: MeshData[] = [];
  const flowers: MeshData[] = [];
  for (let k = 0; k < n; k++) {
    const a = rnd() * 6.28, d = Math.sqrt(rnd()) * spread;
    const r = rr(rnd, 0.22, 0.38);
    pads.push(xf(cylinder(r, r, 0.015, 9), { t: [Math.cos(a) * d, 0, Math.sin(a) * d] }));
    if (rnd() < 0.3) flowers.push(xf(sphere(1, 7, 4), { s: [0.1, 0.07, 0.1], t: [Math.cos(a) * d + 0.05, 0.05, Math.sin(a) * d] }));
  }
  const parts: Part[] = [{ role: "lily", mesh: merge(pads) }];
  if (flowers.length) parts.push({ role: "lilyFlower", mesh: merge(flowers) });
  return { parts, r: 0, h: 1 };
}

/** simple wooden signpost arrow used at junctions */
export function signpost(): Prop {
  const post = xf(cylinder(0.08, 0.1, 2.2, 6), { t: [0, 1.1, 0] });
  const b1 = xf(box(1.1, 0.28, 0.06, 0.03), { t: [0.45, 1.85, 0.08], ry: 0.2 });
  const b2 = xf(box(1.0, 0.26, 0.06, 0.03), { t: [-0.4, 1.45, -0.08], ry: -0.15 });
  return { parts: [{ role: "bark", mesh: post }, { role: "wood2", mesh: merge([b1, b2]) }], r: 0.2, h: 3 };
}


/**
 * A slim wrought-iron lamp-post with a small caged lantern (the style of the reference scene): round foot, thin pole,
 * collar rings, a little bracket and a square lantern with a pointed cap. Origin on the ground; the glow sits at y = LAMP_GLOW_Y.
 */
export const LAMP_H = 4.1;
export const LAMP_GLOW_Y = 3.62;
export function lampPost(): Prop {
  const iron: MeshData[] = [
    xf(cylinder(0.2, 0.27, 0.24, 10), { t: [0, 0.12, 0] }),
    xf(cylinder(0.12, 0.17, 0.3, 10), { t: [0, 0.38, 0] }),
    xf(cylinder(0.055, 0.085, 3.0, 8), { t: [0, 1.85, 0] }),
    xf(torus(0.1, 0.03, 12, 6), { rx: Math.PI / 2, t: [0, 0.95, 0] }),
    xf(torus(0.09, 0.03, 12, 6), { rx: Math.PI / 2, t: [0, 3.3, 0] }),
    // scroll bracket under the lantern
    xf(box(0.34, 0.05, 0.05, 0.02), { t: [0, 3.2, 0], rz: 0.5 }),
    xf(box(0.34, 0.05, 0.05, 0.02), { t: [0, 3.2, 0], rz: -0.5 }),
    // lantern: top and bottom plates, four corner posts, pointed cap, finial
    xf(box(0.5, 0.05, 0.5, 0.015), { t: [0, 3.36, 0] }),
    xf(box(0.54, 0.05, 0.54, 0.015), { t: [0, 3.9, 0] }),
    xf(cylinder(0.02, 0.42, 0.26, 4), { ry: Math.PI / 4, t: [0, 4.06, 0] }),
    xf(sphere(0.05, 8, 6), { t: [0, 4.22, 0] }),
  ];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) iron.push(xf(box(0.05, 0.56, 0.05, 0.015), { t: [sx * 0.22, 3.63, sz * 0.22] }));
  const glass = xf(box(0.38, 0.5, 0.38, 0.05), { t: [0, LAMP_GLOW_Y, 0] });
  return { parts: [{ role: "lampIron", mesh: merge(iron) }, { role: "lampGlass", mesh: glass }], r: 0.4, h: 4 };
}

/** a small square lantern (framed glowing panes, ring handle) like the ones that sit on the pale blocks; origin at its centre */
export function lanternBox(): Prop {
  const iron: MeshData[] = [
    xf(box(0.52, 0.06, 0.52, 0.02), { t: [0, -0.3, 0] }),
    xf(box(0.56, 0.06, 0.56, 0.02), { t: [0, 0.3, 0] }),
    xf(cylinder(0.02, 0.4, 0.2, 4), { ry: Math.PI / 4, t: [0, 0.43, 0] }),
    xf(torus(0.09, 0.025, 10, 6), { rx: Math.PI / 2, t: [0, 0.58, 0] }),
  ];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) iron.push(xf(box(0.06, 0.6, 0.06, 0.02), { t: [sx * 0.23, 0, sz * 0.23] }));
  iron.push(xf(box(0.5, 0.04, 0.5, 0.01), { t: [0, 0, 0] }));
  return { parts: [{ role: "lampIron", mesh: merge(iron) }, { role: "lampGlass", mesh: xf(box(0.4, 0.5, 0.4, 0.05), {}) }], r: 0.34, h: 1 };
}

/** a big pale block of stone, origin at its centre */
export function paleBlock(s = 1): Prop {
  return { parts: [{ role: "block", mesh: roundedBox(s, s, s, 0.09 * s, 2) }], r: 0.6 * s, h: 1 };
}

export { tube, fixWinding };
export type { V3 };
