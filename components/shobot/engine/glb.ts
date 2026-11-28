/**
 * Minimal GLB (glTF 2.0 binary) reader: node hierarchy + indexed triangle meshes
 * with POSITION / NORMAL. Everything SHOBOT needs, nothing more, zero dependencies.
 */
import { fromTRS, mat3, quatToMat3, type Mat4, type Vec3 } from "./math";

export interface GltfNode {
  name: string;
  children: number[];
  /** local matrix (column-major) */
  matrix: Mat4;
  /** index into GltfData.meshes or -1 */
  mesh: number;
}

export interface GltfMesh {
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint16Array | Uint32Array;
}

export interface GltfData {
  nodes: GltfNode[];
  meshes: GltfMesh[];
  roots: number[];
}

interface Accessor {
  bufferView: number;
  byteOffset?: number;
  componentType: number;
  count: number;
  type: string;
}

interface GltfJson {
  scene?: number;
  scenes?: { nodes?: number[] }[];
  nodes: {
    name?: string;
    children?: number[];
    matrix?: number[];
    translation?: number[];
    rotation?: number[];
    scale?: number[];
    mesh?: number;
  }[];
  meshes: { primitives: { attributes: Record<string, number>; indices?: number; mode?: number }[] }[];
  accessors: Accessor[];
  bufferViews: { byteOffset?: number; byteLength: number; byteStride?: number }[];
}

const COMPONENTS: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
const BYTES: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };

export function parseGLB(buffer: ArrayBuffer): GltfData {
  const view = new DataView(buffer);
  if (view.getUint32(0, true) !== 0x46546c67) throw new Error("SHOBOT: not a GLB file");

  let offset = 12;
  let json: GltfJson | null = null;
  let binStart = 0;
  while (offset + 8 <= buffer.byteLength) {
    const len = view.getUint32(offset, true);
    const type = view.getUint32(offset + 4, true);
    const start = offset + 8;
    if (type === 0x4e4f534a) {
      json = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, start, len))) as GltfJson;
    } else if (type === 0x004e4942) {
      binStart = start;
    }
    offset = start + len;
  }
  if (!json) throw new Error("SHOBOT: GLB has no JSON chunk");
  const gltf = json;

  const readAccessor = (index: number): { data: ArrayLike<number>; count: number; comps: number } => {
    const acc = gltf.accessors[index];
    const bv = gltf.bufferViews[acc.bufferView];
    const comps = COMPONENTS[acc.type];
    const bytes = BYTES[acc.componentType];
    const base = binStart + (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
    const stride = bv.byteStride && bv.byteStride !== comps * bytes ? bv.byteStride : comps * bytes;
    const total = acc.count * comps;

    const make = (): Float32Array | Uint32Array | Uint16Array | Uint8Array => {
      switch (acc.componentType) {
        case 5126: return new Float32Array(total);
        case 5125: return new Uint32Array(total);
        case 5123: return new Uint16Array(total);
        case 5121: return new Uint8Array(total);
        default: throw new Error("SHOBOT: unsupported accessor type " + acc.componentType);
      }
    };

    // Fast path: tightly packed + aligned
    if (stride === comps * bytes && base % bytes === 0) {
      switch (acc.componentType) {
        case 5126: return { data: new Float32Array(buffer, base, total), count: acc.count, comps };
        case 5125: return { data: new Uint32Array(buffer, base, total), count: acc.count, comps };
        case 5123: return { data: new Uint16Array(buffer, base, total), count: acc.count, comps };
        case 5121: return { data: new Uint8Array(buffer, base, total), count: acc.count, comps };
      }
    }
    const out = make();
    for (let i = 0; i < acc.count; i++) {
      for (let c = 0; c < comps; c++) {
        const p = base + i * stride + c * bytes;
        out[i * comps + c] =
          acc.componentType === 5126 ? view.getFloat32(p, true)
          : acc.componentType === 5125 ? view.getUint32(p, true)
          : acc.componentType === 5123 ? view.getUint16(p, true)
          : view.getUint8(p);
      }
    }
    return { data: out, count: acc.count, comps };
  };

  const meshes: GltfMesh[] = gltf.meshes.map((m) => {
    const prim = m.primitives[0];
    if (prim.mode !== undefined && prim.mode !== 4) throw new Error("SHOBOT: only triangle meshes are supported");
    const pos = readAccessor(prim.attributes.POSITION);
    const positions = Float32Array.from(pos.data as ArrayLike<number>);
    let normals: Float32Array;
    if (prim.attributes.NORMAL !== undefined) {
      normals = Float32Array.from(readAccessor(prim.attributes.NORMAL).data as ArrayLike<number>);
    } else {
      normals = new Float32Array(positions.length);
      for (let i = 0; i < positions.length; i += 3) {
        const l = Math.hypot(positions[i], positions[i + 1], positions[i + 2]) || 1;
        normals[i] = positions[i] / l; normals[i + 1] = positions[i + 1] / l; normals[i + 2] = positions[i + 2] / l;
      }
    }
    let indices: Uint16Array | Uint32Array;
    if (prim.indices !== undefined) {
      const raw = readAccessor(prim.indices).data as ArrayLike<number>;
      let max = 0;
      for (let i = 0; i < raw.length; i++) if (raw[i] > max) max = raw[i];
      indices = max < 65536 ? Uint16Array.from(raw) : Uint32Array.from(raw);
    } else {
      const n = positions.length / 3;
      indices = n < 65536 ? new Uint16Array(n) : new Uint32Array(n);
      for (let i = 0; i < n; i++) indices[i] = i;
    }
    return { positions, normals, indices };
  });

  const q = mat3();
  const nodes: GltfNode[] = gltf.nodes.map((n) => {
    let matrix: Mat4;
    if (n.matrix) {
      matrix = Float32Array.from(n.matrix);
    } else {
      const t = (n.translation ?? [0, 0, 0]) as Vec3;
      const s = (n.scale ?? [1, 1, 1]) as Vec3;
      const r = n.rotation;
      matrix = new Float32Array(16);
      fromTRS(matrix, t, r ? quatToMat3(q, r[0], r[1], r[2], r[3]) : null, s);
    }
    return { name: n.name ?? "", children: n.children ?? [], matrix, mesh: n.mesh ?? -1 };
  });

  const sceneIndex = gltf.scene ?? 0;
  const roots = gltf.scenes?.[sceneIndex]?.nodes ?? [0];
  return { nodes, meshes, roots };
}
