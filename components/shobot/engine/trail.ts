/**
 * Tyre tracks. A small wrap-around map of the ground around the car that remembers where the wheels have been.
 *
 *   L channel  how hard the ground was pressed / scuffed (0..255): grass lies down, soil shows, sand gets grooves, tyres skid
 *   A channel  how wet the print is (0..255): tyres that leave a pond carry water onto the ground and the print slowly dries
 *
 * The map covers N x N texels of SIZE world units each and wraps (a toroidal buffer): when the car moves, whole blocks of
 * the far side are cleared as they come around again, so only the area near the car is ever kept. The shaders read it with
 * REPEAT addressing (uv = world / span) and fade it out well inside the part that is kept.
 */
export class TrailMap {
  static readonly N = 1024;
  /** metres per texel */
  static readonly S = 0.1;
  static readonly BLOCK = 64;
  /** metres from the car out to where the shaders fade the map away (the buffer itself reaches further) */
  static readonly RADIUS = 38;

  readonly tex: WebGLTexture;
  private data = new Uint8Array(TrailMap.N * TrailMap.N * 2);
  private lo = 1e9;
  private hi = -1;
  private full = false;
  private bx = 0;
  private bz = 0;
  private haveB = false;
  private sweep = 0;
  /** where the shaders centre the fade */
  cx = 0;
  cz = 0;

  constructor(private gl: WebGLRenderingContext) {
    const t = gl.createTexture();
    if (!t) throw new Error("trail: no texture");
    this.tex = t;
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE_ALPHA, TrailMap.N, TrailMap.N, 0, gl.LUMINANCE_ALPHA, gl.UNSIGNED_BYTE, this.data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    gl.activeTexture(gl.TEXTURE0);
  }

  /** world length of one texture repeat, as 1 / span (what the shaders multiply world xz by) */
  static get INV_SPAN() {
    return 1 / (TrailMap.N * TrailMap.S);
  }

  private mark(row: number) {
    if (row < this.lo) this.lo = row;
    if (row > this.hi) this.hi = row;
  }

  /** a soft round dab: pressure (L) and wetness (A) only ever grow here, they fade with time */
  stamp(x: number, z: number, radius: number, press: number, wet: number) {
    const N = TrailMap.N, S = TrailMap.S;
    const fx = x / S, fz = z / S;
    const r = radius / S;
    const x0 = Math.floor(fx - r - 1), x1 = Math.ceil(fx + r + 1);
    const z0 = Math.floor(fz - r - 1), z1 = Math.ceil(fz + r + 1);
    const P = press * 255, W = wet * 255;
    const d = this.data;
    for (let tz = z0; tz <= z1; tz++) {
      const row = ((tz % N) + N) % N;
      const dz = tz + 0.5 - fz;
      for (let tx = x0; tx <= x1; tx++) {
        const dx = tx + 0.5 - fx;
        const q = Math.sqrt(dx * dx + dz * dz) / r;
        if (q >= 1) continue;
        // flat in the middle, soft at the very edge: a crisp tyre print
        const k = q < 0.55 ? 1 : 1 - (q - 0.55) / 0.45;
        const i = (row * N + (((tx % N) + N) % N)) * 2;
        const p = P * k, w = W * k;
        if (p > d[i]) d[i] = p;
        if (w > d[i + 1]) d[i + 1] = w;
      }
      this.mark(row);
    }
    if (z1 - z0 >= N - 2) this.full = true;
  }

  /** a line of dabs between two world points */
  line(x0: number, z0: number, x1: number, z1: number, radius: number, press: number, wet: number) {
    const dx = x1 - x0, dz = z1 - z0;
    const len = Math.hypot(dx, dz);
    const n = Math.max(1, Math.ceil(len / (TrailMap.S * 0.8)));
    for (let i = 1; i <= n; i++) this.stamp(x0 + (dx * i) / n, z0 + (dz * i) / n, radius, press, wet);
  }

  /** keep the buffer centred on the car: clear the blocks that wrap round to the far side */
  follow(x: number, z: number) {
    this.cx = x;
    this.cz = z;
    const N = TrailMap.N, B = TrailMap.BLOCK, S = TrailMap.S;
    const nb = N / B;
    const bx = Math.floor(x / S / B), bz = Math.floor(z / S / B);
    if (!this.haveB) {
      this.bx = bx; this.bz = bz; this.haveB = true;
      return;
    }
    const clearCols = (blk: number) => {
      const c0 = ((blk % nb) + nb) % nb * B;
      for (let row = 0; row < N; row++) this.data.fill(0, (row * N + c0) * 2, (row * N + c0 + B) * 2);
      this.full = true;
    };
    const clearRows = (blk: number) => {
      const r0 = ((blk % nb) + nb) % nb * B;
      this.data.fill(0, r0 * N * 2, (r0 + B) * N * 2);
      this.mark(r0);
      this.mark(r0 + B - 1);
    };
    let guard = 0;
    while (this.bx !== bx && guard++ < 40) {
      const dir = bx > this.bx ? 1 : -1;
      this.bx += dir;
      clearCols(dir > 0 ? this.bx + nb / 2 - 1 : this.bx - nb / 2);
    }
    guard = 0;
    while (this.bz !== bz && guard++ < 40) {
      const dir = bz > this.bz ? 1 : -1;
      this.bz += dir;
      clearRows(dir > 0 ? this.bz + nb / 2 - 1 : this.bz - nb / 2);
    }
    if (guard >= 40) {
      // teleported: start from a clean map
      this.data.fill(0);
      this.full = true;
      this.bx = bx; this.bz = bz;
    }
  }

  /** send changes to the GPU only every n-th frame (1 = every frame) */
  uploadEvery = 1;
  private tick = 0;

  /** prints dry out and the ground slowly recovers; sends whatever changed to the GPU */
  update(dt: number) {
    const N = TrailMap.N;
    const d = this.data;
    // a sweep over the whole map every ~2.5 s
    const rows = Math.max(1, Math.ceil((N * dt) / 2.5));
    for (let k = 0; k < rows; k++) {
      const row = this.sweep;
      this.sweep = (this.sweep + 1) % N;
      let touched = false;
      const base = row * N * 2;
      for (let i = base; i < base + N * 2; i += 2) {
        const p = d[i], w = d[i + 1];
        if (p === 0 && w === 0) continue;
        d[i] = p > 3 ? p - 3 : 0;
        d[i + 1] = w > 14 ? w - 14 : 0;
        touched = true;
      }
      if (touched) this.mark(row);
    }
    if (!this.full && this.hi < 0) return;
    // phones: the map is 2 MB, so send the changes every few frames instead of every frame (the prints are slow-moving, nobody can tell)
    if (this.uploadEvery > 1 && !this.full && ++this.tick % this.uploadEvery !== 0) return;
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    if (this.full || this.hi - this.lo > N * 0.6) {
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, N, N, gl.LUMINANCE_ALPHA, gl.UNSIGNED_BYTE, d);
    } else {
      const n = this.hi - this.lo + 1;
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, this.lo, N, n, gl.LUMINANCE_ALPHA, gl.UNSIGNED_BYTE, d.subarray(this.lo * N * 2, (this.hi + 1) * N * 2));
    }
    gl.activeTexture(gl.TEXTURE0);
    this.full = false;
    this.lo = 1e9;
    this.hi = -1;
  }

  clear() {
    this.data.fill(0);
    this.full = true;
  }
}
