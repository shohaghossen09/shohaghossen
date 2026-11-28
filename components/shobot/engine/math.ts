/**
 * Tiny, dependency-free matrix helpers for SHOBOT.
 * Mat4 is column-major (WebGL / glTF layout). Mat3 helpers are row-major.
 */

export type Mat4 = Float32Array;
export type Mat3 = Float32Array; // row-major: [r0c0, r0c1, r0c2, r1c0, ...]
export type Vec3 = [number, number, number];

export const mat4 = (): Mat4 => identity(new Float32Array(16));
export const mat3 = (): Mat3 => {
  const m = new Float32Array(9);
  m[0] = m[4] = m[8] = 1;
  return m;
};

export function identity(o: Mat4): Mat4 {
  o.fill(0);
  o[0] = o[5] = o[10] = o[15] = 1;
  return o;
}

const tmp16 = new Float32Array(16);

/** o = a * b */
export function multiply(o: Mat4, a: Mat4, b: Mat4): Mat4 {
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
      tmp16[c * 4 + r] = s;
    }
  }
  o.set(tmp16);
  return o;
}

export function invert(o: Mat4, a: Mat4): Mat4 | null {
  const a00 = a[0], a01 = a[1], a02 = a[2], a03 = a[3];
  const a10 = a[4], a11 = a[5], a12 = a[6], a13 = a[7];
  const a20 = a[8], a21 = a[9], a22 = a[10], a23 = a[11];
  const a30 = a[12], a31 = a[13], a32 = a[14], a33 = a[15];
  const b00 = a00 * a11 - a01 * a10;
  const b01 = a00 * a12 - a02 * a10;
  const b02 = a00 * a13 - a03 * a10;
  const b03 = a01 * a12 - a02 * a11;
  const b04 = a01 * a13 - a03 * a11;
  const b05 = a02 * a13 - a03 * a12;
  const b06 = a20 * a31 - a21 * a30;
  const b07 = a20 * a32 - a22 * a30;
  const b08 = a20 * a33 - a23 * a30;
  const b09 = a21 * a32 - a22 * a31;
  const b10 = a21 * a33 - a23 * a31;
  const b11 = a22 * a33 - a23 * a32;
  let det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
  if (!det) return null;
  det = 1 / det;
  o[0] = (a11 * b11 - a12 * b10 + a13 * b09) * det;
  o[1] = (a02 * b10 - a01 * b11 - a03 * b09) * det;
  o[2] = (a31 * b05 - a32 * b04 + a33 * b03) * det;
  o[3] = (a22 * b04 - a21 * b05 - a23 * b03) * det;
  o[4] = (a12 * b08 - a10 * b11 - a13 * b07) * det;
  o[5] = (a00 * b11 - a02 * b08 + a03 * b07) * det;
  o[6] = (a32 * b02 - a30 * b05 - a33 * b01) * det;
  o[7] = (a20 * b05 - a22 * b02 + a23 * b01) * det;
  o[8] = (a10 * b10 - a11 * b08 + a13 * b06) * det;
  o[9] = (a01 * b08 - a00 * b10 - a03 * b06) * det;
  o[10] = (a30 * b04 - a31 * b02 + a33 * b00) * det;
  o[11] = (a21 * b02 - a20 * b04 - a23 * b00) * det;
  o[12] = (a11 * b07 - a10 * b09 - a12 * b06) * det;
  o[13] = (a00 * b09 - a01 * b07 + a02 * b06) * det;
  o[14] = (a31 * b01 - a30 * b03 - a32 * b00) * det;
  o[15] = (a20 * b03 - a21 * b01 + a22 * b00) * det;
  return o;
}

export function perspective(o: Mat4, fovy: number, aspect: number, near: number, far: number): Mat4 {
  const f = 1 / Math.tan(fovy / 2);
  o.fill(0);
  o[0] = f / aspect;
  o[5] = f;
  o[10] = (far + near) / (near - far);
  o[11] = -1;
  o[14] = (2 * far * near) / (near - far);
  return o;
}

export function lookAt(o: Mat4, eye: Vec3, target: Vec3, up: Vec3): Mat4 {
  let zx = eye[0] - target[0];
  let zy = eye[1] - target[1];
  let zz = eye[2] - target[2];
  let l = 1 / Math.hypot(zx, zy, zz);
  zx *= l; zy *= l; zz *= l;
  let xx = up[1] * zz - up[2] * zy;
  let xy = up[2] * zx - up[0] * zz;
  let xz = up[0] * zy - up[1] * zx;
  l = 1 / Math.hypot(xx, xy, xz);
  xx *= l; xy *= l; xz *= l;
  const yx = zy * xz - zz * xy;
  const yy = zz * xx - zx * xz;
  const yz = zx * xy - zy * xx;
  o[0] = xx; o[1] = yx; o[2] = zx; o[3] = 0;
  o[4] = xy; o[5] = yy; o[6] = zy; o[7] = 0;
  o[8] = xz; o[9] = yz; o[10] = zz; o[11] = 0;
  o[12] = -(xx * eye[0] + xy * eye[1] + xz * eye[2]);
  o[13] = -(yx * eye[0] + yy * eye[1] + yz * eye[2]);
  o[14] = -(zx * eye[0] + zy * eye[1] + zz * eye[2]);
  o[15] = 1;
  return o;
}

/** Compose translation * rotation(row-major 3x3) * scale into o. */
export function fromTRS(o: Mat4, t: Vec3, r: Mat3 | null, s: Vec3): Mat4 {
  for (let c = 0; c < 3; c++) {
    for (let rr = 0; rr < 3; rr++) {
      o[c * 4 + rr] = (r ? r[rr * 3 + c] : rr === c ? 1 : 0) * s[c];
    }
    o[c * 4 + 3] = 0;
  }
  o[12] = t[0]; o[13] = t[1]; o[14] = t[2]; o[15] = 1;
  return o;
}

/** Quaternion (x,y,z,w) -> row-major 3x3 */
export function quatToMat3(o: Mat3, x: number, y: number, z: number, w: number): Mat3 {
  const x2 = x + x, y2 = y + y, z2 = z + z;
  const xx = x * x2, xy = x * y2, xz = x * z2;
  const yy = y * y2, yz = y * z2, zz = z * z2;
  const wx = w * x2, wy = w * y2, wz = w * z2;
  o[0] = 1 - (yy + zz); o[1] = xy - wz;      o[2] = xz + wy;
  o[3] = xy + wz;       o[4] = 1 - (xx + zz); o[5] = yz - wx;
  o[6] = xz - wy;       o[7] = yz + wx;      o[8] = 1 - (xx + yy);
  return o;
}

export function transformPoint(m: Mat4, p: Vec3, out: Vec3 = [0, 0, 0]): Vec3 {
  const x = p[0], y = p[1], z = p[2];
  out[0] = m[0] * x + m[4] * y + m[8] * z + m[12];
  out[1] = m[1] * x + m[5] * y + m[9] * z + m[13];
  out[2] = m[2] * x + m[6] * y + m[10] * z + m[14];
  return out;
}

/** Inverse-transpose of the upper-left 3x3 of m, written column-major for WebGL. Returns det sign of m's 3x3. */
export function normalMatrix(o: Float32Array, m: Mat4): number {
  const a = m[0], b = m[4], c = m[8];
  const d = m[1], e = m[5], f = m[9];
  const g = m[2], h = m[6], i = m[10];
  const A = e * i - f * h, B = f * g - d * i, Cc = d * h - e * g;
  const det = a * A + b * B + c * Cc;
  const inv = det !== 0 ? 1 / det : 0;
  // The normal matrix is the inverse-transpose, i.e. cofactor(M) / det. Written below in column-major order.
  o[0] = A * inv;
  o[1] = (c * h - b * i) * inv;
  o[2] = (b * f - c * e) * inv;
  o[3] = B * inv;
  o[4] = (a * i - c * g) * inv;
  o[5] = (c * d - a * f) * inv;
  o[6] = Cc * inv;
  o[7] = (b * g - a * h) * inv;
  o[8] = (a * e - b * d) * inv;
  return det < 0 ? -1 : 1;
}

/** Row-major 3x3 rotation from Euler angles, applied as roll(z) first, then pitch(x), then yaw(y). */
export function rotEuler(o: Mat3, x: number, y: number, z: number): Mat3 {
  const cx = Math.cos(x), sx = Math.sin(x);
  const cy = Math.cos(y), sy = Math.sin(y);
  const cz = Math.cos(z), sz = Math.sin(z);
  // R = Ry * Rx * Rz
  o[0] = cy * cz + sy * sx * sz; o[1] = -cy * sz + sy * sx * cz; o[2] = sy * cx;
  o[3] = cx * sz;                o[4] = cx * cz;                 o[5] = -sx;
  o[6] = -sy * cz + cy * sx * sz; o[7] = sy * sz + cy * sx * cz; o[8] = cy * cx;
  return o;
}

/** o = a * b (row-major 3x3) */
export function mul3(o: Mat3, a: Mat3, b: Mat3): Mat3 {
  const t = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      t[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
    }
  }
  for (let i = 0; i < 9; i++) o[i] = t[i];
  return o;
}

export const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smooth = (t: number) => {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
};
export const damp = (current: number, target: number, rate: number, dt: number) =>
  lerp(current, target, 1 - Math.exp(-rate * dt));
