/**
 * Loader for SHOBOT's compact static models (.smdl, made by tools/glb2smdl.py from a textured glTF):
 * geometry already baked into model space and grouped by material, plus the wheel centres of a car.
 */
export interface SmdlGroup {
  /** part class: "wheel", "body_shell", "woodshed_props", ... */
  cls: string;
  name: string;
  /** sRGB 0..1 */
  color: [number, number, number];
  metal: number;
  rough: number;
  emissive: number;
  emitColor: [number, number, number];
  alpha: number;
  centre: [number, number, number];
  pos: Float32Array;
  nor: Float32Array;
  idx: Uint16Array;
}

export interface Smdl {
  groups: SmdlGroup[];
  /** wheel centres by position: wFL, wFR, wRL, wRR (cars only) */
  wheels: Record<string, [number, number, number]>;
  bboxBody: [[number, number, number], [number, number, number]];
}

export async function loadSmdl(url: string): Promise<Smdl> {
  const res = await fetch(url);
  if (!res.ok) throw new Error("smdl: download failed " + url);
  const buf = await res.arrayBuffer();
  const hl = new DataView(buf).getUint32(0, true);
  const meta = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, hl)));
  const base = 4 + hl;
  const nv: number = meta.vertices;
  const ni: number = meta.indices;
  const pos = new Float32Array(buf, base, nv * 3);
  const nor = new Float32Array(buf, base + nv * 12, nv * 3);
  const idx = new Uint32Array(buf, base + nv * 24, ni);
  const groups: SmdlGroup[] = meta.groups.map((g: Record<string, unknown> & { vOff: number; vCount: number; iOff: number; iCount: number }) => {
    const i16 = new Uint16Array(g.iCount);
    for (let k = 0; k < g.iCount; k++) i16[k] = idx[g.iOff + k]; // indices are already local to the group
    return {
      cls: g.cls as string,
      name: g.name as string,
      color: g.color as [number, number, number],
      metal: g.metal as number,
      rough: g.rough as number,
      emissive: g.emissive as number,
      emitColor: g.emitColor as [number, number, number],
      alpha: g.alpha as number,
      centre: g.centre as [number, number, number],
      pos: pos.slice(g.vOff * 3, (g.vOff + g.vCount) * 3),
      nor: nor.slice(g.vOff * 3, (g.vOff + g.vCount) * 3),
      idx: i16,
    };
  });
  return { groups, wheels: meta.wheels ?? {}, bboxBody: meta.bboxBody };
}
