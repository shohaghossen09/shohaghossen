/**
 * Paints the lettering for the station signs onto a canvas (transparent background: the cream panel of the sign shows through).
 * The canvas is 1024 x 512 (power of two, so it can be mip-mapped); the picture uses the top 379 rows, which match the
 * 2.7 : 1 shape of the sign panel.
 */
export interface BoardContent {
  kicker: string;
  title: string;
  subtitle?: string;
  /** big numbers: value over label */
  stats?: { value: string; label: string }[];
  /** rows laid out in one or two columns: bold head, grey sub line, optional small tag on the left */
  items?: { head: string; sub?: string; tag?: string }[];
  chips?: string[];
  footer?: string;
}

export const BOARD_W = 1024;
export const BOARD_H = 512;
export const BOARD_PIC_H = 379;

const INK = "#1d2437";
const GREY = "#556078";
const FONT = '"Inter", "Helvetica Neue", Helvetica, Arial, sans-serif';

const darken = (hex: string, k: number) => {
  const n = parseInt(hex.slice(1), 16);
  const c = (v: number) => Math.round(Math.max(0, Math.min(255, v * k)));
  return `rgb(${c((n >> 16) & 255)},${c((n >> 8) & 255)},${c(n & 255)})`;
};

/** shrink the font until the text fits `max` px wide; returns the size used */
const fit = (g: CanvasRenderingContext2D, text: string, weight: string, size: number, max: number, min = 12) => {
  let s = size;
  for (;;) {
    g.font = `${weight} ${s}px ${FONT}`;
    if (g.measureText(text).width <= max || s <= min) return s;
    s -= 1;
  }
};

/** cut text with an ellipsis so it fits */
const clip = (g: CanvasRenderingContext2D, text: string, max: number) => {
  if (g.measureText(text).width <= max) return text;
  let t = text;
  while (t.length > 1 && g.measureText(t + "…").width > max) t = t.slice(0, -1);
  return t + "…";
};

export function paintBoard(c: BoardContent, accent: string): HTMLCanvasElement {
  const cv = document.createElement("canvas");
  cv.width = BOARD_W;
  cv.height = BOARD_H;
  const g = cv.getContext("2d");
  if (!g) return cv;
  const dark = darken(accent, 0.62);
  const PAD = 34;
  const W = BOARD_W - PAD * 2;
  g.textBaseline = "alphabetic";
  let y = 42;

  // kicker line with the station colour as a dot and a rule
  g.fillStyle = accent;
  g.beginPath();
  g.arc(PAD + 8, y - 6, 8, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = dark;
  g.font = `700 22px ${FONT}`;
  (g as unknown as { letterSpacing?: string }).letterSpacing = "3px";
  g.fillText(c.kicker.toUpperCase(), PAD + 26, y);
  (g as unknown as { letterSpacing?: string }).letterSpacing = "0px";
  g.fillStyle = accent;
  g.globalAlpha = 0.5;
  g.fillRect(PAD, y + 12, W, 3);
  g.globalAlpha = 1;
  y += 70;

  // title
  g.fillStyle = INK;
  const ts = fit(g, c.title, "800", 68, W);
  g.font = `800 ${ts}px ${FONT}`;
  g.fillText(c.title, PAD, y);
  y += 10;

  if (c.subtitle) {
    y += 36;
    g.fillStyle = GREY;
    g.font = `500 ${fit(g, c.subtitle, "500", 30, W)}px ${FONT}`;
    g.fillText(clip(g, c.subtitle, W), PAD, y);
  }
  y += 22;

  // big numbers
  if (c.stats?.length) {
    const n = c.stats.length;
    const colW = W / n;
    c.stats.forEach((s, i) => {
      const x = PAD + i * colW;
      g.fillStyle = dark;
      g.font = `800 ${fit(g, s.value, "800", 72, colW - 14)}px ${FONT}`;
      g.fillText(s.value, x, y + 60);
      g.fillStyle = GREY;
      g.font = `700 17px ${FONT}`;
      (g as unknown as { letterSpacing?: string }).letterSpacing = "1px";
      g.fillText(clip(g, s.label.toUpperCase(), colW - 14), x, y + 88);
      (g as unknown as { letterSpacing?: string }).letterSpacing = "0px";
    });
    y += 112;
  }

  // item rows
  if (c.items?.length) {
    const cols = c.items.length > 3 ? 2 : 1;
    const per = Math.ceil(c.items.length / cols);
    const colW = (W - (cols - 1) * 26) / cols;
    const avail = BOARD_PIC_H - y - (c.footer ? 52 : 14);
    const rowH = Math.min(88, avail / per);
    const hs = Math.max(20, Math.min(32, rowH * 0.4));
    const ss = Math.round(hs * 0.74);
    c.items.forEach((it, i) => {
      const col = Math.floor(i / per), row = i % per;
      const x = PAD + col * (colW + 26);
      const ry = y + row * rowH;
      g.fillStyle = accent;
      g.fillRect(x, ry + 4, 6, rowH - 14);
      let tx = x + 18;
      if (it.tag) {
        g.fillStyle = dark;
        g.font = `800 ${Math.round(hs)}px ${FONT}`;
        g.fillText(it.tag, tx, ry + hs + 2);
        tx += g.measureText(it.tag).width + 12;
      }
      const room = colW - (tx - x);
      g.fillStyle = INK;
      g.font = `700 ${fit(g, it.head, "700", Math.round(hs), room, 15)}px ${FONT}`;
      g.fillText(clip(g, it.head, room), tx, ry + hs + 2);
      if (it.sub) {
        g.fillStyle = GREY;
        g.font = `500 ${ss}px ${FONT}`;
        g.fillText(clip(g, it.sub, room), tx, ry + hs + 2 + ss + 6);
      }
    });
    y += per * rowH;
  }

  // chips (wrapping pills)
  if (c.chips?.length) {
    let x = PAD;
    const h = 42;
    g.font = `600 23px ${FONT}`;
    for (const ch of c.chips) {
      const w = g.measureText(ch).width + 30;
      if (x + w > PAD + W) {
        x = PAD;
        y += h + 9;
      }
      if (y + h > BOARD_PIC_H - 8) break;
      g.strokeStyle = accent;
      g.lineWidth = 2.5;
      g.fillStyle = "rgba(255,255,255,.55)";
      const r = h / 2;
      g.beginPath();
      g.moveTo(x + r, y);
      g.arcTo(x + w, y, x + w, y + h, r);
      g.arcTo(x + w, y + h, x, y + h, r);
      g.arcTo(x, y + h, x, y, r);
      g.arcTo(x, y, x + w, y, r);
      g.closePath();
      g.fill();
      g.stroke();
      g.fillStyle = INK;
      g.fillText(ch, x + 15, y + 29);
      x += w + 10;
    }
    y += h + 8;
  }

  if (c.footer) {
    g.fillStyle = dark;
    g.font = `600 ${fit(g, c.footer, "600", 25, W, 14)}px ${FONT}`;
    g.fillText(clip(g, c.footer, W), PAD, BOARD_PIC_H - 22);
  }
  return cv;
}
