/**
 * Page platforms: SHOBOT explores the whole website by standing on, and leaping between, the real things on
 * the page (headings, cards, images). This scans the DOM for such surfaces and merges them into a short
 * list of horizontal segments {l, r, h} (h = px above the viewport bottom).
 */

export interface Seg {
  l: number;
  r: number;
  h: number;
}

const SELECTOR =
  "h1,h2,h3,h4,img,article,figure,[class*='glass-card'],[class*='rounded-2xl'],[class*='rounded-3xl'],[class*='rounded-xl']";

const SKIP = "header,nav,footer,.shobot-root,.shobot-menu,.shobot-call,[role='dialog'],[aria-modal='true'],.aw-root";

type Vis = Element & { checkVisibility?: (o?: { checkOpacity?: boolean; checkVisibilityCSS?: boolean }) => boolean };

const visible = (el: Element): boolean => {
  const v = el as Vis;
  if (typeof v.checkVisibility === "function") return v.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
  const cs = getComputedStyle(el);
  return cs.visibility !== "hidden" && cs.display !== "none" && parseFloat(cs.opacity) > 0.35;
};

/** Collect surfaces SHOBOT can stand on right now. `scale` is his size (0.74 on phones). */
export function scanSegments(vw: number, vh: number, scale: number): Seg[] {
  // his head has to stay clear of the sticky header, and a platform has to be worth hopping onto
  const minTop = 84 + 236 * scale;
  const minH = 76;
  const minW = 110 * scale;
  const raw: Seg[] = [];
  let nodes: NodeListOf<Element>;
  try {
    nodes = document.querySelectorAll(SELECTOR);
  } catch {
    return [];
  }
  let seen = 0;
  for (let i = 0; i < nodes.length && seen < 260; i++) {
    const el = nodes[i];
    const r = el.getBoundingClientRect();
    if (r.width < minW || r.height < 14) continue;
    if (r.top < minTop || vh - r.top < minH) continue;
    if (r.right < 30 || r.left > vw - 30) continue;
    // page-sized wrappers are not surfaces
    if (r.height > vh * 0.72 || (r.width > vw * 0.97 && r.height > vh * 0.5)) continue;
    seen++;
    if (el.closest(SKIP)) continue;
    if (!visible(el)) continue;
    raw.push({ l: Math.max(0, r.left), r: Math.min(vw, r.right), h: Math.round(vh - r.top - 2) });
  }
  raw.sort((a, b) => a.l - b.l);
  const segs: Seg[] = [];
  for (const p of raw) {
    let merged = false;
    for (const s of segs) {
      if (Math.abs(s.h - p.h) <= 12 && p.l <= s.r + 28 && p.r >= s.l - 28) {
        s.l = Math.min(s.l, p.l);
        s.r = Math.max(s.r, p.r);
        s.h = Math.round((s.h + p.h) / 2);
        merged = true;
        break;
      }
    }
    if (!merged) segs.push({ l: p.l, r: p.r, h: p.h });
  }
  if (segs.length > 48) {
    segs.sort((a, b) => b.r - b.l - (a.r - a.l));
    segs.length = 48;
  }
  return segs;
}
