/**
 * Paints the pictures for the works showcase board on the stage: the big screen (title banner, address pill, a little dashboard picture),
 * the small thumbnails of the list beside it, and the round arrow buttons. All canvases are power-of-two, with the picture in the top rows.
 */
export interface WorkInfo {
  title: string;
  color: string;
  tagline: string;
  url: string;
  metric: { label: string; value: string };
  tech: string[];
  badge?: string;
  year?: string;
}

export const SCREEN_TEX = 1024;
export const SCREEN_W = 1024;
export const SCREEN_H = 597; // 1024 : 597 is the shape of the screen on the board
export const THUMB_TEX = 256;
export const THUMB_H = 192; // 4 : 3

const FONT = '"Inter", "Helvetica Neue", Helvetica, Arial, sans-serif';
const MONO = '"JetBrains Mono", "SFMono-Regular", Menlo, Consolas, monospace';

const rgb = (hex: string): [number, number, number] => {
  const n = parseInt(hex.replace("#", "").slice(0, 6), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const shade = (hex: string, k: number, a = 1) => {
  const [r, g, b] = rgb(hex);
  const c = (v: number) => Math.round(Math.max(0, Math.min(255, v * k)));
  return `rgba(${c(r)},${c(g)},${c(b)},${a})`;
};
const mix = (hex: string, to: number, k: number, a = 1) => {
  const [r, g, b] = rgb(hex);
  const c = (v: number) => Math.round(v + (to - v) * k);
  return `rgba(${c(r)},${c(g)},${c(b)},${a})`;
};
const hash = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };
const rnd = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

const rrect = (g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) => {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
};

const fitFont = (g: CanvasRenderingContext2D, text: string, weight: string, size: number, max: number, min: number, family = FONT) => {
  let s = size;
  for (;;) {
    g.font = `${weight} ${s}px ${family}`;
    if (g.measureText(text).width <= max || s <= min) return s;
    s -= 1;
  }
};

const wrap = (g: CanvasRenderingContext2D, text: string, max: number, lines: number): string[] => {
  const out: string[] = [];
  let cur = "";
  for (const w of text.split(/\s+/)) {
    const t = cur ? cur + " " + w : w;
    if (g.measureText(t).width > max && cur) { out.push(cur); cur = w; if (out.length === lines) break; } else cur = t;
  }
  if (out.length < lines && cur) out.push(cur);
  if (out.length === lines && out.join(" ").length < text.length - 1) {
    let l = out[lines - 1];
    while (l.length > 1 && g.measureText(l + "…").width > max) l = l.slice(0, -1);
    out[lines - 1] = l + "…";
  }
  return out;
};

const host = (u: string) => u.replace(/^https?:\/\//, "").replace(/\/$/, "");

/** the little dashboard picture used on both the screen and the thumbnail */
function art(g: CanvasRenderingContext2D, w: WorkInfo, x: number, y: number, W: number, H: number, big: boolean) {
  const r = rnd(hash(w.title));
  const acc = w.color;
  // window
  rrect(g, x, y, W, H, big ? 18 : 8);
  g.fillStyle = shade(acc, 0.2);
  g.fill();
  g.save();
  rrect(g, x, y, W, H, big ? 18 : 8);
  g.clip();
  // sidebar
  const sb = W * 0.17;
  g.fillStyle = shade(acc, 0.3);
  g.fillRect(x, y, sb, H);
  for (let i = 0; i < 5; i++) {
    g.fillStyle = i === 1 ? mix(acc, 255, 0.35, 0.9) : "rgba(255,255,255,.16)";
    rrect(g, x + sb * 0.18, y + H * (0.16 + i * 0.13), sb * 0.64, H * 0.06, 4);
    g.fill();
  }
  // top bar
  g.fillStyle = "rgba(255,255,255,.07)";
  g.fillRect(x + sb, y, W - sb, H * 0.11);
  // big metric card
  const cx = x + sb + W * 0.04, cy = y + H * 0.2, cw = (W - sb) * 0.44, ch = H * 0.36;
  rrect(g, cx, cy, cw, ch, big ? 12 : 6);
  g.fillStyle = shade(acc, 0.42);
  g.fill();
  g.fillStyle = mix(acc, 255, 0.5);
  g.textBaseline = "alphabetic";
  const vs = fitFont(g, w.metric.value, "800", big ? 64 : 30, cw * 0.84, 14);
  g.fillText(w.metric.value, cx + cw * 0.08, cy + ch * 0.58);
  g.fillStyle = "rgba(255,255,255,.7)";
  g.font = `600 ${Math.round(vs * 0.32)}px ${FONT}`;
  g.fillText(w.metric.label.toUpperCase(), cx + cw * 0.08, cy + ch * 0.58 + vs * 0.5);
  // line chart
  const lx = cx + cw + W * 0.03, lw = x + W - lx - W * 0.04;
  rrect(g, lx, cy, lw, ch, big ? 12 : 6);
  g.fillStyle = shade(acc, 0.42);
  g.fill();
  g.beginPath();
  let v = 0.5;
  for (let i = 0; i <= 10; i++) {
    v = Math.max(0.15, Math.min(0.9, v + (r() - 0.42) * 0.3));
    const px = lx + lw * 0.07 + (lw * 0.86 * i) / 10, py = cy + ch * (0.9 - v * 0.75);
    if (i === 0) g.moveTo(px, py); else g.lineTo(px, py);
  }
  g.strokeStyle = mix(acc, 255, 0.55);
  g.lineWidth = big ? 4 : 2;
  g.lineJoin = "round";
  g.stroke();
  // bars
  const by = cy + ch + H * 0.07, bh = y + H - by - H * 0.08, n = 12, bw = ((W - sb) * 0.92) / n;
  for (let i = 0; i < n; i++) {
    const hh = bh * (0.25 + r() * 0.75);
    g.fillStyle = i % 4 === 1 ? mix(acc, 255, 0.45, 0.95) : mix(acc, 255, 0.12, 0.65);
    rrect(g, x + sb + W * 0.04 + i * bw, by + bh - hh, bw * 0.68, hh, big ? 5 : 2);
    g.fill();
  }
  g.restore();
}

export function paintWorkScreen(w: WorkInfo, idx: number, total: number): HTMLCanvasElement {
  const cv = document.createElement("canvas");
  cv.width = SCREEN_TEX;
  cv.height = SCREEN_TEX;
  const g = cv.getContext("2d");
  if (!g) return cv;
  const acc = w.color;
  const bg = g.createLinearGradient(0, 0, 0, SCREEN_H);
  bg.addColorStop(0, shade(acc, 0.34));
  bg.addColorStop(1, shade(acc, 0.14));
  g.fillStyle = bg;
  g.fillRect(0, 0, SCREEN_W, SCREEN_H);
  // soft glow
  const gl = g.createRadialGradient(SCREEN_W * 0.78, SCREEN_H * 0.62, 10, SCREEN_W * 0.78, SCREEN_H * 0.62, 460);
  gl.addColorStop(0, mix(acc, 255, 0.1, 0.38));
  gl.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = gl;
  g.fillRect(0, 0, SCREEN_W, SCREEN_H);

  // wooden title banner
  const wood = g.createLinearGradient(0, 0, 0, 104);
  wood.addColorStop(0, "#a8693f");
  wood.addColorStop(1, "#7d4a2b");
  g.fillStyle = wood;
  g.fillRect(0, 0, SCREEN_W, 104);
  g.strokeStyle = "rgba(60,30,12,.28)";
  g.lineWidth = 2;
  for (let i = 0; i < 6; i++) { g.beginPath(); g.moveTo(0, 14 + i * 16); g.bezierCurveTo(300, 8 + i * 16, 600, 24 + i * 16, SCREEN_W, 12 + i * 16); g.stroke(); }
  g.fillStyle = "rgba(0,0,0,.28)";
  g.fillRect(0, 100, SCREEN_W, 4);
  g.textBaseline = "alphabetic";
  const title = w.title.toUpperCase();
  fitFont(g, title, "800", 62, SCREEN_W - 190, 26);
  g.fillStyle = "rgba(40,18,6,.55)";
  g.fillText(title, 43, 76 + 3);
  g.fillStyle = "#ffe8c4";
  g.fillText(title, 40, 76);
  // counter
  g.font = `700 24px ${MONO}`;
  g.textAlign = "right";
  g.fillStyle = "rgba(255,232,196,.85)";
  g.fillText(`${String(idx + 1).padStart(2, "0")} / ${String(total).padStart(2, "0")}`, SCREEN_W - 30, 66);
  g.textAlign = "left";

  // address pill
  const hostText = host(w.url).toUpperCase();
  g.font = `700 23px ${MONO}`;
  const pw = Math.min(SCREEN_W - 80, g.measureText(hostText).width + 44);
  rrect(g, 40, 120, pw, 38, 8);
  g.fillStyle = mix(acc, 255, 0.08);
  g.fill();
  g.fillStyle = "#fff";
  g.fillText(hostText, 62, 147);
  if (w.badge) {
    g.font = `700 17px ${FONT}`;
    const bt = w.badge.toUpperCase();
    const bw = g.measureText(bt).width + 30;
    rrect(g, 40 + pw + 14, 123, bw, 32, 16);
    g.fillStyle = "rgba(255,255,255,.14)";
    g.fill();
    g.fillStyle = "rgba(255,255,255,.92)";
    g.fillText(bt, 55 + pw + 14, 145);
  }

  // dashboard picture and tagline
  art(g, w, 40, 176, 560, 380, true);
  g.fillStyle = "#fff";
  g.font = `700 30px ${FONT}`;
  const lines = wrap(g, w.tagline, 350, 6);
  g.fillText("About this build", 630, 214);
  g.fillStyle = "rgba(255,255,255,.84)";
  g.font = `500 22px ${FONT}`;
  lines.forEach((l, i) => g.fillText(l, 630, 252 + i * 31));
  // tech chips
  let tx = 630, ty = 470;
  g.font = `700 17px ${FONT}`;
  for (const t of w.tech.slice(0, 6)) {
    const cw = g.measureText(t).width + 26;
    if (tx + cw > SCREEN_W - 28) { tx = 630; ty += 40; }
    if (ty > 520) break;
    rrect(g, tx, ty, cw, 30, 15);
    g.fillStyle = "rgba(255,255,255,.13)";
    g.fill();
    g.fillStyle = "rgba(255,255,255,.92)";
    g.fillText(t, tx + 13, ty + 21);
    tx += cw + 8;
  }
  // open hint
  g.font = `800 19px ${FONT}`;
  const hint = "CLICK TO OPEN  ↗";
  const hw = g.measureText(hint).width + 36;
  rrect(g, SCREEN_W - hw - 28, SCREEN_H - 58, hw, 38, 19);
  g.fillStyle = mix(acc, 255, 0.92);
  g.fill();
  g.fillStyle = shade(acc, 0.35);
  g.fillText(hint, SCREEN_W - hw - 10, SCREEN_H - 32);
  return cv;
}

export function paintWorkThumb(w: WorkInfo): HTMLCanvasElement {
  const cv = document.createElement("canvas");
  cv.width = THUMB_TEX;
  cv.height = THUMB_TEX;
  const g = cv.getContext("2d");
  if (!g) return cv;
  const acc = w.color;
  const bg = g.createLinearGradient(0, 0, 0, THUMB_H);
  bg.addColorStop(0, shade(acc, 0.4));
  bg.addColorStop(1, shade(acc, 0.16));
  g.fillStyle = bg;
  g.fillRect(0, 0, THUMB_TEX, THUMB_H);
  art(g, w, 14, 12, THUMB_TEX - 28, THUMB_H - 56, false);
  // orange name ribbon like a shop sign
  g.fillStyle = "#c9822f";
  g.fillRect(0, THUMB_H - 42, THUMB_TEX, 42);
  g.fillStyle = "#ffd58a";
  g.fillRect(0, THUMB_H - 42, THUMB_TEX, 3);
  g.textBaseline = "alphabetic";
  const t = w.title.toUpperCase();
  fitFont(g, t, "800", 22, THUMB_TEX - 24, 11);
  g.textAlign = "center";
  g.fillStyle = "rgba(60,28,6,.5)";
  g.fillText(t, THUMB_TEX / 2 + 1, THUMB_H - 14 + 1);
  g.fillStyle = "#fff4dc";
  g.fillText(t, THUMB_TEX / 2, THUMB_H - 14);
  g.textAlign = "left";
  // thin frame
  g.strokeStyle = "rgba(255,255,255,.35)";
  g.lineWidth = 3;
  g.strokeRect(1.5, 1.5, THUMB_TEX - 3, THUMB_H - 3);
  return cv;
}

export function paintArrow(dir: 1 | -1): HTMLCanvasElement {
  const cv = document.createElement("canvas");
  cv.width = 128;
  cv.height = 128;
  const g = cv.getContext("2d");
  if (!g) return cv;
  const gr = g.createLinearGradient(0, 0, 0, 128);
  gr.addColorStop(0, "#b45cf0");
  gr.addColorStop(1, "#8a35cf");
  rrect(g, 6, 6, 116, 116, 22);
  g.fillStyle = gr;
  g.fill();
  g.lineWidth = 5;
  g.strokeStyle = "rgba(255,255,255,.35)";
  g.stroke();
  g.fillStyle = "#fff";
  g.beginPath();
  const c = 64, d = dir;
  g.moveTo(c + d * 40, c);
  g.lineTo(c + d * 4, c - 34);
  g.lineTo(c + d * 4, c - 15);
  g.lineTo(c - d * 38, c - 15);
  g.lineTo(c - d * 38, c + 15);
  g.lineTo(c + d * 4, c + 15);
  g.lineTo(c + d * 4, c + 34);
  g.closePath();
  g.fill();
  return cv;
}

/** the sign over the whole showcase (the canvas is 8 : 1, the beam is 10 : 1, so the lettering is squeezed to look right) */
export function paintWorkBeam(count: number): HTMLCanvasElement {
  const cv = document.createElement("canvas");
  cv.width = 1024;
  cv.height = 128;
  const g = cv.getContext("2d");
  if (!g) return cv;
  const wood = g.createLinearGradient(0, 0, 0, 128);
  wood.addColorStop(0, "#9a5f38");
  wood.addColorStop(1, "#7a4a2b");
  g.fillStyle = wood;
  g.fillRect(0, 0, 1024, 128);
  g.strokeStyle = "rgba(50,24,8,.25)";
  g.lineWidth = 2;
  for (let i = 0; i < 5; i++) { g.beginPath(); g.moveTo(0, 14 + i * 24); g.bezierCurveTo(300, 6 + i * 24, 700, 28 + i * 24, 1024, 12 + i * 24); g.stroke(); }
  g.save();
  g.scale(0.8, 1);
  g.textBaseline = "alphabetic";
  g.font = `800 76px ${FONT}`;
  g.fillStyle = "rgba(40,18,6,.5)";
  g.fillText("MY WORKS", 48 + 3, 92 + 3);
  g.fillStyle = "#ffe8c4";
  g.fillText("MY WORKS", 48, 92);
  g.font = `700 30px ${FONT}`;
  g.textAlign = "right";
  g.fillStyle = "rgba(255,232,196,.9)";
  g.fillText(`${count} PROJECTS · CLICK ONE TO OPEN`, 1280 - 40, 80);
  g.restore();
  return cv;
}

/** the gold outline round the chosen thumbnail */
export function paintThumbRing(): HTMLCanvasElement {
  const cv = document.createElement("canvas");
  cv.width = THUMB_TEX;
  cv.height = THUMB_TEX;
  const g = cv.getContext("2d");
  if (!g) return cv;
  g.lineWidth = 10;
  g.strokeStyle = "#ffcf6a";
  g.shadowColor = "rgba(255,190,80,.9)";
  g.shadowBlur = 14;
  g.strokeRect(6, 6, THUMB_TEX - 12, THUMB_H - 12);
  return cv;
}
