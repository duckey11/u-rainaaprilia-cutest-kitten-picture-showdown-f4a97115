// Cutest Kitten Picture Showdown — procedural raster, zero dependencies.
// Orange kitten curled in a woven basket on a sunny windowsill, yarn ball beside it.
// Deterministic: mulberry32 seeded PRNG only. No Date / Math.random / env / network.
import { mkdirSync, writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";

const W = 768;
const H = 768;

// ---------- deterministic PRNG ----------
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rnd = mulberry32(20261202);

// ---------- canvas ----------
type RGB = [number, number, number];
const buf = Buffer.alloc(W * H * 4);
for (let i = 0; i < W * H; i++) { buf[i * 4 + 3] = 255; }

function clamp(v: number, lo: number, hi: number): number { return v < lo ? lo : v > hi ? hi : v; }
function lerp(a: number, b: number, t: number): number { return a + (b - a) * t; }
function mix(c1: RGB, c2: RGB, t: number): RGB {
  return [lerp(c1[0], c2[0], t), lerp(c1[1], c2[1], t), lerp(c1[2], c2[2], t)];
}
function px(x: number, y: number, c: RGB, a = 1): void {
  const ix = Math.round(x), iy = Math.round(y);
  if (ix < 0 || iy < 0 || ix >= W || iy >= H) return;
  const o = (iy * W + ix) * 4;
  const inv = 1 - a;
  buf[o] = clamp(Math.round(c[0] * a + buf[o] * inv), 0, 255);
  buf[o + 1] = clamp(Math.round(c[1] * a + buf[o + 1] * inv), 0, 255);
  buf[o + 2] = clamp(Math.round(c[2] * a + buf[o + 2] * inv), 0, 255);
}
function getPx(x: number, y: number): RGB {
  const ix = clamp(Math.round(x), 0, W - 1), iy = clamp(Math.round(y), 0, H - 1);
  const o = (iy * W + ix) * 4;
  return [buf[o], buf[o + 1], buf[o + 2]];
}
// soft filled ellipse (with optional edge feather)
function ellipse(cx: number, cy: number, rx: number, ry: number, c: RGB, a = 1, feather = 0): void {
  const x0 = Math.max(0, Math.floor(cx - rx - feather)), x1 = Math.min(W - 1, Math.ceil(cx + rx + feather));
  const y0 = Math.max(0, Math.floor(cy - ry - feather)), y1 = Math.min(H - 1, Math.ceil(cy + ry + feather));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const dx = (x - cx) / rx, dy = (y - cy) / ry;
      const d = dx * dx + dy * dy;
      if (d <= 1) {
        let alpha = a;
        if (feather > 0 && d > 0.86) alpha = a * clamp((1 - d) / 0.14, 0, 1);
        px(x, y, c, alpha);
      }
    }
  }
}
function circle(cx: number, cy: number, r: number, c: RGB, a = 1, feather = 0): void {
  ellipse(cx, cy, r, r, c, a, feather);
}
function rect(x0: number, y0: number, x1: number, y1: number, c: RGB, a = 1): void {
  for (let y = Math.max(0, Math.floor(y0)); y <= Math.min(H - 1, Math.ceil(y1)); y++)
    for (let x = Math.max(0, Math.floor(x0)); x <= Math.min(W - 1, Math.ceil(x1)); x++) px(x, y, c, a);
}
function roundRect(x0: number, y0: number, x1: number, y1: number, r: number, c: RGB, a = 1): void {
  rect(x0 + r, y0, x1 - r, y1, c, a);
  rect(x0, y0 + r, x1, y1 - r, c, a);
  circle(x0 + r, y0 + r, r, c, a); circle(x1 - r, y0 + r, r, c, a);
  circle(x0 + r, y1 - r, r, c, a); circle(x1 - r, y1 - r, r, c, a);
}
// polygon fill (scanline, even-odd via winding count)
function poly(points: [number, number][], c: RGB, a = 1): void {
  let minY = Infinity, maxY = -Infinity;
  for (const [, y] of points) { minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
  for (let y = Math.max(0, Math.floor(minY)); y <= Math.min(H - 1, Math.ceil(maxY)); y++) {
    const xs: number[] = [];
    for (let i = 0; i < points.length; i++) {
      const [x1, y1] = points[i], [x2, y2] = points[(i + 1) % points.length];
      if ((y1 <= y && y2 > y) || (y2 <= y && y1 > y)) {
        xs.push(x1 + ((y - y1) / (y2 - y1)) * (x2 - x1));
      }
    }
    xs.sort((p, q) => p - q);
    for (let k = 0; k + 1 < xs.length; k += 2)
      for (let x = Math.max(0, Math.ceil(xs[k])); x <= Math.min(W - 1, xs[k + 1]); x++) px(x, y, c, a);
  }
}
// quadratic bezier point
function qbez(p0: [number, number], p1: [number, number], p2: [number, number], t: number): [number, number] {
  const u = 1 - t;
  return [u * u * p0[0] + 2 * u * t * p1[0] + t * t * p2[0], u * u * p0[1] + 2 * u * t * p1[1] + t * t * p2[1]];
}
// thick smooth line along bezier (sampled circles)
function bezierStroke(p0: [number, number], p1: [number, number], p2: [number, number], w: number, c: RGB, a = 1): void {
  const steps = 60;
  for (let i = 0; i <= steps; i++) {
    const [x, y] = qbez(p0, p1, p2, i / steps);
    circle(x, y, w / 2, c, a);
  }
}
function line(x0: number, y0: number, x1: number, y1: number, w: number, c: RGB, a = 1): void {
  const d = Math.hypot(x1 - x0, y1 - y0);
  const steps = Math.max(2, Math.ceil(d));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    circle(lerp(x0, x1, t), lerp(y0, y1, t), w / 2, c, a);
  }
}
// vertical gradient fill over whole canvas
function vgrad(top: RGB, mid: RGB, bot: RGB): void {
  for (let y = 0; y < H; y++) {
    const t = y / (H - 1);
    const c = t < 0.55 ? mix(top, mid, t / 0.55) : mix(mid, bot, (t - 0.55) / 0.45);
    for (let x = 0; x < W; x++) px(x, y, c, 1);
  }
}
// soft radial glow
function glow(cx: number, cy: number, r: number, c: RGB, strength: number): void {
  const x0 = Math.max(0, Math.floor(cx - r)), x1 = Math.min(W - 1, Math.ceil(cx + r));
  const y0 = Math.max(0, Math.floor(cy - r)), y1 = Math.min(H - 1, Math.ceil(cy + r));
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const d = Math.hypot(x - cx, y - cy) / r;
    if (d < 1) px(x, y, c, strength * (1 - d) * (1 - d));
  }
}

// ---------- palette ----------
const SKY_TOP: RGB = [255, 196, 130];
const SKY_MID: RGB = [255, 214, 168];
const SKY_BOT: RGB = [244, 178, 150];
const WALL: RGB = [233, 178, 138];
const FRAME: RGB = [122, 74, 44];
const FRAME_LT: RGB = [150, 96, 58];
const SILL: RGB = [196, 134, 84];
const SILL_DK: RGB = [160, 102, 58];
const FUR: RGB = [232, 146, 58];
const FUR_DK: RGB = [198, 108, 28];
const FUR_LT: RGB = [248, 184, 96];
const CREAM: RGB = [255, 240, 214];
const PINK: RGB = [244, 150, 158];
const PINK_DK: RGB = [226, 110, 122];
const BASKET: RGB = [176, 118, 58];
const BASKET_DK: RGB = [138, 86, 36];
const BASKET_LT: RGB = [208, 152, 84];
const YARN: RGB = [214, 92, 110];
const YARN_DK: RGB = [178, 62, 80];
const YARN_LT: RGB = [240, 130, 145];

// ---------- 1. warm sky background ----------
vgrad(SKY_TOP, SKY_MID, SKY_BOT);
// sun glow upper-left, warm light washing the scene
glow(180, 150, 340, [255, 232, 170], 0.55);
glow(590, 210, 260, [255, 200, 140], 0.30);
circle(168, 138, 62, [255, 238, 190], 0.95);
circle(168, 138, 46, [255, 246, 214], 1);

// bokeh: soft out-of-focus light circles
for (let i = 0; i < 26; i++) {
  const bx = 20 + rnd() * 728, by = 20 + rnd() * 300;
  const br = 8 + rnd() * 26;
  const warm: RGB = rnd() > 0.5 ? [255, 226, 170] : [255, 200, 150];
  circle(bx, by, br, warm, 0.10 + rnd() * 0.14);
  circle(bx, by, br * 0.45, [255, 244, 210], 0.12 + rnd() * 0.10);
}
// distant soft hills / garden blur at bottom of sky
ellipse(120, 640, 260, 90, [214, 158, 110], 0.5);
ellipse(660, 620, 280, 100, [206, 148, 104], 0.5);

// ---------- 2. window frame ----------
roundRect(52, 44, 716, 620, 26, FRAME, 1);
roundRect(66, 58, 702, 606, 18, [255, 222, 178], 1); // inner light pane
// pane sky (slightly lighter than wall sky)
for (let y = 58; y <= 606; y++) {
  const t = (y - 58) / 548;
  const c = mix([255, 214, 158], [255, 190, 150], t);
  for (let x = 66; x <= 702; x++) px(x, y, c, 1);
}
glow(180, 140, 300, [255, 236, 180], 0.5);
circle(168, 138, 54, [255, 240, 196], 0.9);
// window cross bars
rect(374, 58, 394, 606, FRAME, 1);
rect(66, 320, 702, 340, FRAME, 1);
rect(374, 58, 382, 606, FRAME_LT, 1);
rect(66, 320, 702, 328, FRAME_LT, 1);
// bokeh inside pane
for (let i = 0; i < 14; i++) {
  const bx = 90 + rnd() * 580, by = 80 + rnd() * 210;
  circle(bx, by, 6 + rnd() * 18, [255, 232, 180], 0.12 + rnd() * 0.12);
}
// soft green blur bottom of pane (garden)
ellipse(200, 600, 300, 70, [168, 178, 110], 0.45);
ellipse(560, 600, 300, 70, [150, 168, 100], 0.4);

// ---------- 3. windowsill ----------
rect(28, 606, 740, 768, SILL, 1);
rect(28, 606, 740, 622, SILL_DK, 1);
rect(28, 622, 740, 632, [214, 152, 98], 1);
// wood grain lines
for (let i = 0; i < 9; i++) {
  const gy = 640 + rnd() * 110;
  for (let x = 28; x < 740; x += 4) {
    const wob = Math.sin(x * 0.02 + i * 2.1) * 2;
    px(x, gy + wob, SILL_DK, 0.25);
  }
}
// warm sunlight pool on the sill
glow(384, 660, 330, [255, 214, 140], 0.35);

// ---------- 4. basket (back rim behind kitten) ----------
const BX = 384, BY = 640; // basket centre
ellipse(BX, BY - 18, 218, 74, BASKET_DK, 1); // inner shadow of basket opening
ellipse(BX, BY - 22, 200, 62, [96, 58, 26], 1);

// ---------- 5. kitten tail (curled, behind body) ----------
bezierStroke([560, 660], [640, 640], [636, 560], 34, FUR, 1);
bezierStroke([560, 660], [640, 640], [636, 560], 22, FUR_LT, 0.6);
bezierStroke([618, 596], [636, 566], [632, 540], 30, FUR, 1);
circle(630, 538, 17, FUR_LT, 1);
// tail stripes
for (const [tx, ty, tr] of [[600, 648, 15], [626, 612, 14], [632, 572, 13]] as const) {
  ellipse(tx, ty, tr, 7, FUR_DK, 0.55);
}

// ---------- 6. kitten body (sitting, curled) ----------
ellipse(BX, 600, 168, 118, FUR, 1);            // haunch / torso
ellipse(BX, 622, 150, 96, FUR_LT, 0.35);       // warm belly light
ellipse(BX, 640, 108, 66, CREAM, 1);           // cream chest patch
ellipse(BX, 668, 74, 40, [255, 246, 226], 1);  // fluffy chest
// back stripes
for (let i = 0; i < 4; i++) {
  const sx = BX - 96 + i * 52;
  ellipse(sx, 540 + (i % 2) * 14, 13, 30, FUR_DK, 0.5);
}
// front paws tucked at the front, resting on basket rim
ellipse(BX - 62, 668, 44, 26, FUR, 1);
ellipse(BX + 62, 668, 44, 26, FUR, 1);
ellipse(BX - 62, 674, 30, 15, CREAM, 0.9);
ellipse(BX + 62, 674, 30, 15, CREAM, 0.9);
// toe lines
for (const px0 of [-78, -62, -46, 46, 62, 78]) line(px0, 668, px0, 684, 2, FUR_DK, 0.6);

// ---------- 7. head ----------
const HX = 384, HY = 452;
const HEAD_R = 138;
// ears first (behind head circle)
poly([[HX - 118, HY - 78], [HX - 128, HY - 196], [HX - 30, HY - 118]], FUR, 1);
poly([[HX + 118, HY - 78], [HX + 128, HY - 196], [HX + 30, HY - 118]], FUR, 1);
poly([[HX - 100, HY - 88], [HX - 106, HY - 168], [HX - 48, HY - 112]], PINK, 1);
poly([[HX + 100, HY - 88], [HX + 106, HY - 168], [HX + 48, HY - 112]], PINK, 1);
// ear tufts
for (let i = 0; i < 6; i++) {
  line(HX - 128 + i * 5, HY - 196 + i * 3, HX - 118 + i * 6, HY - 178 + i * 3, 2, FUR_DK, 0.5);
  line(HX + 128 - i * 5, HY - 196 + i * 3, HX + 118 - i * 6, HY - 178 + i * 3, 2, FUR_DK, 0.5);
}
// head
ellipse(HX, HY, HEAD_R, 126, FUR, 1);
ellipse(HX, HY + 18, 118, 104, FUR_LT, 0.3);
// cheek fluff
ellipse(HX - 108, HY + 52, 52, 40, FUR_LT, 0.55);
ellipse(HX + 108, HY + 52, 52, 40, FUR_LT, 0.55);
// forehead stripes (tabby M)
ellipse(HX - 52, HY - 96, 10, 26, FUR_DK, 0.55);
ellipse(HX, HY - 102, 10, 28, FUR_DK, 0.55);
ellipse(HX + 52, HY - 96, 10, 26, FUR_DK, 0.55);
ellipse(HX - 96, HY - 62, 22, 9, FUR_DK, 0.4);
ellipse(HX + 96, HY - 62, 22, 9, FUR_DK, 0.4);
// white muzzle
ellipse(HX, HY + 62, 74, 46, CREAM, 1);
ellipse(HX, HY + 78, 52, 30, [255, 248, 232], 1);

// ---------- 8. eyes — big, glossy, melting ----------
function eye(cx: number, cy: number): void {
  // eye shape: big round amber-green eye
  ellipse(cx, cy, 34, 38, [255, 250, 235], 1);           // white rim
  circle(cx, cy, 27, [146, 122, 34], 1);                  // olive-amber iris
  circle(cx, cy, 22, [178, 152, 44], 1);
  // radial iris streaks
  for (let i = 0; i < 14; i++) {
    const ang = (i / 14) * Math.PI * 2;
    line(cx + Math.cos(ang) * 8, cy + Math.sin(ang) * 8, cx + Math.cos(ang) * 21, cy + Math.sin(ang) * 21, 2, [120, 96, 24], 0.5);
  }
  ellipse(cx, cy, 12, 17, [30, 22, 16], 1);               // tall pupil
  circle(cx - 9, cy - 12, 8, [255, 255, 255], 0.95);      // big sparkle
  circle(cx + 8, cy + 9, 4, [255, 255, 255], 0.8);        // small sparkle
  circle(cx + 12, cy - 16, 3, [255, 255, 255], 0.9);       // tiny upper glint
  ellipse(cx, cy - 23, 15, 5, [255, 226, 150], 0.4);       // warm rim light on iris top
  // upper lash line
  bezierStroke([cx - 34, cy - 20], [cx, cy - 42], [cx + 34, cy - 20], 5, FUR_DK, 0.9);
}
eye(HX - 56, HY - 6);
eye(HX + 56, HY - 6);
// happy lower lids (soft crescent under eyes)
bezierStroke([HX - 88, HY + 26], [HX - 56, HY + 40], [HX - 24, HY + 26], 4, FUR_DK, 0.35);
bezierStroke([HX + 24, HY + 26], [HX + 56, HY + 40], [HX + 88, HY + 26], 4, FUR_DK, 0.35);

// ---------- 9. nose, mouth, whiskers ----------
// nose: soft pink triangle-heart
poly([[HX - 20, HY + 40], [HX + 20, HY + 40], [HX, HY + 62]], PINK_DK, 1);
ellipse(HX, HY + 44, 19, 9, PINK, 1);
circle(HX - 6, HY + 42, 3, [255, 255, 255], 0.6);
// mouth: tiny "w" / cat smile
bezierStroke([HX, HY + 62], [HX - 8, HY + 76], [HX - 26, HY + 70], 4, [120, 70, 50], 0.85);
bezierStroke([HX, HY + 62], [HX + 8, HY + 76], [HX + 26, HY + 70], 4, [120, 70, 50], 0.85);
// blush
ellipse(HX - 92, HY + 44, 22, 12, [244, 140, 130], 0.4);
ellipse(HX + 92, HY + 44, 22, 12, [244, 140, 130], 0.4);
// whiskers
for (const s of [-1, 1]) {
  line(HX + s * 62, HY + 52, HX + s * 148, HY + 34, 2, [255, 246, 230], 0.85);
  line(HX + s * 62, HY + 60, HX + s * 150, HY + 58, 2, [255, 246, 230], 0.85);
  line(HX + s * 62, HY + 68, HX + s * 146, HY + 84, 2, [255, 246, 230], 0.85);
}

// ---------- 10. fur texture (seeded speckles + strokes) ----------
// fine speckle over head + body
for (let i = 0; i < 2600; i++) {
  const a = rnd() * Math.PI * 2, r = Math.sqrt(rnd());
  const x = HX + Math.cos(a) * r * 132, y = HY + Math.sin(a) * r * 120;
  const c = rnd() > 0.5 ? FUR_LT : FUR_DK;
  px(x, y, c, 0.10 + rnd() * 0.12);
}
for (let i = 0; i < 1600; i++) {
  const a = rnd() * Math.PI * 2, r = Math.sqrt(rnd());
  const x = BX + Math.cos(a) * r * 164, y = 600 + Math.sin(a) * r * 112;
  const c = rnd() > 0.5 ? FUR_LT : FUR_DK;
  px(x, y, c, 0.08 + rnd() * 0.10);
}
// short fur strokes along head outline
for (let i = 0; i < 90; i++) {
  const a = rnd() * Math.PI * 2;
  const x = HX + Math.cos(a) * 132, y = HY + Math.sin(a) * 120;
  line(x, y, x + Math.cos(a) * 7, y + Math.sin(a) * 7, 2, rnd() > 0.5 ? FUR_LT : FUR_DK, 0.35);
}

// ---------- 11. basket front (kitten sits inside it) ----------
// dark interior first, then the front wall overlaps its lower half,
// leaving only a thin crescent of opening visible behind the kitten.
ellipse(BX, BY - 20, 202, 26, [110, 70, 32], 1);
ellipse(BX, BY - 20, 196, 22, [88, 54, 24], 1);
// rim (back edge of the opening)
ellipse(BX, BY - 16, 222, 40, BASKET_LT, 1);
ellipse(BX, BY - 18, 222, 34, BASKET, 1);
// front wall of the basket, below the rim
ellipse(BX, BY + 26, 218, 104, BASKET, 1);
ellipse(BX, BY + 26, 218, 104, BASKET_LT, 0.18);
// woven horizontal bands
for (let i = 0; i < 4; i++) {
  const wy = BY + 2 + i * 26;
  const halfW = 218 * Math.sqrt(Math.max(0, 1 - ((wy - (BY + 26)) / 104) ** 2));
  for (let x = BX - halfW; x <= BX + halfW; x += 14) {
    const seg = Math.floor((x - BX) / 14) % 2 === 0;
    ellipse(x + 7, wy, 9, 10, seg ? BASKET_DK : BASKET_LT, 0.55);
  }
  line(BX - halfW, wy + 11, BX + halfW, wy + 11, 3, BASKET_DK, 0.5);
}
// rim weave ticks along the top edge
for (let i = 0; i < 40; i++) {
  const a = (i / 40) * Math.PI * 2;
  const x = BX + Math.cos(a) * 210, y = BY - 18 + Math.sin(a) * 30;
  if (y < BY - 8) ellipse(x, y, 6, 4, i % 2 ? BASKET_DK : BASKET_LT, 0.7);
}
// basket shadow on sill
ellipse(BX, 736, 230, 18, [120, 70, 36], 0.35);

// little paws draped over the basket's front edge
ellipse(BX - 72, 636, 34, 20, FUR, 1);
ellipse(BX + 72, 636, 34, 20, FUR, 1);
ellipse(BX - 72, 642, 22, 11, CREAM, 0.9);
ellipse(BX + 72, 642, 22, 11, CREAM, 0.9);
for (const px0 of [-84, -72, -60, 60, 72, 84]) line(px0, 634, px0, 648, 2, FUR_DK, 0.6);

// ---------- 12. yarn ball (right of basket) ----------
const YX = 636, YY = 700;
circle(YX, YY, 52, YARN, 1);
circle(YX, YY, 52, YARN_LT, 0.25);
// yarn wraps: arcs across the ball
for (let i = 0; i < 7; i++) {
  const wy = YY - 40 + i * 13;
  const half = Math.sqrt(Math.max(0, 52 * 52 - (wy - YY) ** 2));
  bezierStroke([YX - half * 0.9, wy], [YX, wy - 10], [YX + half * 0.9, wy + 4], 4, i % 2 ? YARN_DK : YARN_LT, 0.8);
}
// loose thread curling from ball toward the basket
bezierStroke([YX - 44, YY + 18], [560, 726], [520, 700], 4, YARN, 1);
bezierStroke([520, 700], [492, 676], [470, 692], 4, YARN, 1);
bezierStroke([470, 692], [452, 708], [438, 694], 4, YARN, 1);
circle(YX, YY, 52, [255, 255, 255], 0.05);
ellipse(YX - 18, YY - 20, 16, 10, [255, 255, 255], 0.35); // yarn highlight
ellipse(YX, YY + 56, 56, 10, [120, 70, 36], 0.3);          // yarn shadow

// small fallen leaf / flower accent on the sill (left)
ellipse(120, 716, 26, 10, [168, 178, 110], 0.9);
ellipse(132, 706, 20, 8, [150, 164, 96], 0.9);
circle(108, 706, 5, [255, 190, 120], 0.9);

// ---------- 13. warm light + vignette ----------
// sunlight wash from upper left
glow(200, 160, 420, [255, 220, 150], 0.18);
glow(384, 384, 560, [255, 200, 130], 0.08);
// gentle vignette
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  const dx = (x - W / 2) / (W / 2), dy = (y - H / 2) / (H / 2);
  const d = dx * dx + dy * dy;
  if (d > 0.72) px(x, y, [90, 50, 30], clamp((d - 0.72) * 0.22, 0, 0.16));
}

// ---------- PNG encoder ----------
const CRC_TABLE = new Int32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[n] = c;
}
function crc32(b: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = CRC_TABLE[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Buffer): Buffer {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "ascii");
  data.copy(out, 8);
  out.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type, "ascii"), data])), 8 + data.length);
  return out;
}
function encodePNG(): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0; // 8-bit RGBA
  const raw = Buffer.alloc(H * (1 + W * 4));
  for (let y = 0; y < H; y++) {
    raw[y * (1 + W * 4)] = 0; // filter none
    buf.copy(raw, y * (1 + W * 4) + 1, y * W * 4, (y + 1) * W * 4);
  }
  const idat = deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", idat),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

mkdirSync("/output", { recursive: true });
writeFileSync("/output/entry.png", encodePNG());
