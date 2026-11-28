#!/usr/bin/env python3
"""
Convert a (textured, PBR) glTF binary into SHOBOT's compact static-model format (.smdl):
  [u32 jsonLength][json][pad to 4][float32 positions][float32 normals][uint16/uint32 indices]
Geometry is baked into model space (node transforms applied) and grouped by (class, material), so the
engine can draw each group with one flat-coloured material. Textures are dropped (they are generic grunge maps);
colours = baseColorFactor * mean of the base colour texture.
usage: glb2smdl.py in.glb out.smdl --mode car|static [--tex-mean r,g,b]
"""
import json, struct, sys, math
import numpy as np

def load(p):
    d = open(p, 'rb').read()
    off = 12; js = None; binc = None
    while off < len(d):
        cl, ct = struct.unpack('<II', d[off:off+8]); ch = d[off+8:off+8+cl]; off += 8+cl
        if ct == 0x4E4F534A: js = json.loads(ch)
        elif ct == 0x004E4942: binc = ch
    return js, binc

CT = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
NC = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}

def acc(js, b, i):
    a = js['accessors'][i]; bv = js['bufferViews'][a['bufferView']]
    dt = np.dtype(CT[a['componentType']]); n = NC[a['type']]
    off = bv.get('byteOffset', 0) + a.get('byteOffset', 0)
    stride = bv.get('byteStride', 0)
    if stride and stride != dt.itemsize * n:
        arr = np.ndarray((a['count'], n), dtype=dt, buffer=b, offset=off, strides=(stride, dt.itemsize))
    else:
        arr = np.frombuffer(b, dtype=dt, count=a['count'] * n, offset=off).reshape(a['count'], n)
    return arr.copy()

def node_matrix(n):
    if 'matrix' in n:
        return np.array(n['matrix'], dtype=np.float64).reshape(4, 4).T  # column-major -> row-major
    T = np.eye(4); R = np.eye(4); S = np.eye(4)
    if 'translation' in n: T[:3, 3] = n['translation']
    if 'rotation' in n:
        x, y, z, w = n['rotation']
        R[:3, :3] = [[1-2*(y*y+z*z), 2*(x*y-z*w), 2*(x*z+y*w)], [2*(x*y+z*w), 1-2*(x*x+z*z), 2*(y*z-x*w)], [2*(x*z-y*w), 2*(y*z+x*w), 1-2*(x*x+y*y)]]
    if 'scale' in n: S[0, 0], S[1, 1], S[2, 2] = n['scale']
    return T @ R @ S

def lin2srgb(c):
    c = max(0.0, min(1.0, c))
    return 12.92*c if c <= 0.0031308 else 1.055*(c ** (1/2.4)) - 0.055

def srgb2lin(c):
    return c/12.92 if c <= 0.04045 else ((c+0.055)/1.055) ** 2.4

def main():
    src, dst = sys.argv[1], sys.argv[2]
    mode = sys.argv[sys.argv.index('--mode')+1] if '--mode' in sys.argv else 'static'
    tm = [float(x) for x in sys.argv[sys.argv.index('--tex-mean')+1].split(',')] if '--tex-mean' in sys.argv else None
    js, b = load(src)
    N = js['nodes']
    groups = {}  # key -> dict(pos, nor, idx, mat, cls)
    def mat_info(mi):
        m = js['materials'][mi]; pm = m.get('pbrMetallicRoughness', {})
        f = pm.get('baseColorFactor', [1, 1, 1, 1])
        lin = [f[0], f[1], f[2]]
        if 'baseColorTexture' in pm and tm is not None:
            lin = [lin[k] * srgb2lin(tm[k]/255.0) for k in range(3)]
        em = m.get('emissiveFactor', [0, 0, 0])
        es = m.get('extensions', {}).get('KHR_materials_emissive_strength', {}).get('emissiveStrength', 1.0)
        return {
            'name': m.get('name', 'mat%d' % mi),
            'color': [round(lin2srgb(x), 4) for x in lin],
            'metal': pm.get('metallicFactor', 0), 'rough': pm.get('roughnessFactor', 1),
            'emissive': round(max(em) * es, 3) if max(em) > 0 else 0,
            'emitColor': [round(lin2srgb(x), 3) for x in em],
            'alpha': f[3] if m.get('alphaMode') == 'BLEND' else 1.0,
        }
    minfo = {}
    wheel_roots = []
    def classify(path):
        names = [N[i].get('name') or '' for i in path]
        if mode == 'car':
            for k, i in enumerate(path):
                if (N[i].get('name') or '') == 'SubAssembly_wheels_tires' and k + 1 < len(path):
                    return 'wheel:%d' % path[k+1]
        for nm in names:
            if nm.startswith('SubAssembly_'): return nm[len('SubAssembly_'):]
        return 'main'
    def walk(i, M, path):
        n = N[i]; M2 = M @ node_matrix(n); path = path + [i]
        if 'mesh' in n:
            cls = classify(path)
            for pr in js['meshes'][n['mesh']]['primitives']:
                if pr.get('mode', 4) != 4: continue
                P = acc(js, b, pr['attributes']['POSITION']).astype(np.float64)
                Nn = acc(js, b, pr['attributes']['NORMAL']).astype(np.float64) if 'NORMAL' in pr['attributes'] else None
                I = acc(js, b, pr['indices']).reshape(-1).astype(np.int64) if 'indices' in pr else np.arange(len(P))
                Pw = (np.c_[P, np.ones(len(P))] @ M2.T)[:, :3]
                if Nn is None:
                    Nw = np.zeros_like(Pw); Nw[:, 1] = 1
                else:
                    Nw = Nn @ np.linalg.inv(M2[:3, :3])  # = (M^-T n) as row vectors
                    l = np.linalg.norm(Nw, axis=1, keepdims=True); Nw = Nw / np.where(l == 0, 1, l)
                # mirrored transforms flip winding
                if np.linalg.det(M2[:3, :3]) < 0:
                    I = I.reshape(-1, 3)[:, [0, 2, 1]].reshape(-1)
                mi = pr.get('material', 0)
                if mi not in minfo: minfo[mi] = mat_info(mi)
                key = (cls, mi)
                g = groups.setdefault(key, {'pos': [], 'nor': [], 'idx': [], 'n': 0, 'cls': cls, 'mat': mi})
                g['pos'].append(Pw); g['nor'].append(Nw); g['idx'].append(I + g['n']); g['n'] += len(Pw)
        for c in n.get('children', []): walk(c, M2, path)
    for r in js['scenes'][0]['nodes']: walk(r, np.eye(4), [])
    # wheel centres
    wheels = {}
    for (cls, mi), g in groups.items():
        if cls.startswith('wheel:'):
            P = np.concatenate(g['pos']); wheels.setdefault(cls, []).append(P)
    centres = {}
    for cls, Ps in wheels.items():
        P = np.concatenate(Ps); lo, hi = P.min(0), P.max(0); centres[cls] = ((lo+hi)/2, (hi-lo))
    wheel_centres = {}
    for cls, (c, sz) in centres.items():
        wheel_centres['w' + ('F' if c[2] > 0 else 'R') + ('L' if c[0] < 0 else 'R')] = [float(x) for x in c]
    out_groups = []; posb = []; norb = []; idxb = []; vo = 0; io = 0
    allP = []
    for key in sorted(groups, key=lambda k: (k[0], k[1])):
        g = groups[key]; P = np.concatenate(g['pos']); Nn = np.concatenate(g['nor']); I = np.concatenate(g['idx'])
        cls = g['cls']; centre = [0, 0, 0]
        if cls.startswith('wheel:'):
            c = centres[cls][0]; P = P - c; centre = [float(x) for x in c]
            wl = 'w' + ('F' if c[2] > 0 else 'R') + ('L' if c[0] < 0 else 'R')
            if wl != 'wFR': continue          # the four wheels are identical once centred: keep one, instance it four times
            cls = 'wheel'
        else:
            allP.append(P)
        m = minfo[g['mat']]
        out_groups.append({'cls': cls, 'centre': centre, **m, 'vOff': vo, 'vCount': len(P), 'iOff': io, 'iCount': len(I)})
        posb.append(P.astype(np.float32)); norb.append(Nn.astype(np.float32)); idxb.append(I.astype(np.uint32))
        vo += len(P); io += len(I)
    pos = np.concatenate(posb); nor = np.concatenate(norb); idx = np.concatenate(idxb)
    lo, hi = np.concatenate(allP).min(0), np.concatenate(allP).max(0)
    meta = {'groups': out_groups, 'vertices': int(vo), 'indices': int(io), 'bboxBody': [lo.tolist(), hi.tolist()]}
    if centres: meta['wheels'] = wheel_centres
    if centres: meta['wheelSize'] = {k: (v[1]).tolist() for k, v in centres.items()}
    hj = json.dumps(meta, separators=(',', ':')).encode()
    hj += b' ' * ((4 - len(hj) % 4) % 4)
    with open(dst, 'wb') as f:
        f.write(struct.pack('<I', len(hj))); f.write(hj)
        f.write(pos.tobytes()); f.write(nor.tobytes())
        f.write(idx.astype(np.uint32).tobytes())
    print(dst, 'groups', len(out_groups), 'verts', vo, 'tris', io // 3, 'bytes', 4 + len(hj) + pos.nbytes + nor.nbytes + idx.nbytes)
    print('body bbox', lo.round(2), hi.round(2))
    for k, (c, s) in centres.items(): print('wheel', k, c.round(2), s.round(2))
    for g in out_groups: print(' ', g['cls'], g['name'], g['color'], 'a=%s e=%s' % (g['alpha'], g['emissive']), g['vCount'])
main()
