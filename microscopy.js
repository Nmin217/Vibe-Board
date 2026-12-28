/* ============================================================
   MICROSCOPY RENDERER (v45) — the Imagery tab's whole-organism images

   How it works, in one paragraph: each scene first builds a *specimen*
   — a few grayscale layers describing the sample itself (optical
   thickness for DIC, one layer per fluorescent dye, electron density
   for TEM) — by drawing anatomy into offscreen canvases. Then a
   per-pixel "microscope" turns those layers into an image the way the
   real instrument would:
     • DIC      — brightness follows the *slope* of optical thickness
                  along one shear direction, which is what gives real DIC
                  its embossed, lit-from-one-side relief.
     • Fluor.   — each dye glows in its own colour, with a sharp in-focus
                  core plus a soft out-of-focus halo, then camera noise.
     • TEM      — dense (stained) structures are dark on a pale field,
                  with the heavy grain every electron micrograph has.

   Everything random comes from a seeded generator keyed on the scene,
   so an image is identical every time it's drawn (resizing or switching
   organisms no longer reshuffles it), and the worm's DIC / GFP / BODIPY
   views all show the *same* worm. Each scene also reports where its
   labelled structures ended up (`anchors`), so hotspots always land on
   the thing they name, at any screen size.

   These are simulations, not photographs — the UI labels them as such.
   Any imagery entry can still point `image` at a real photo URL instead.
   ============================================================ */
(function(){
'use strict';

/* ---------------- seeded randomness ---------------- */
function hashStr(s){
  let h = 2166136261 >>> 0;
  for(let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}
function makeRng(key){
  let a = hashStr(String(key));
  const r = function(){
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  r.range = (lo, hi) => lo + (hi - lo) * r();
  r.gauss = () => (r() + r() + r() + r() - 2) * 1.732; // ~N(0,1), cheap
  return r;
}

/* ---------------- float-field helpers ---------------- */
const clamp01 = v => v < 0 ? 0 : (v > 1 ? 1 : v);
const smooth = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };

function boxPass(src, dst, w, h, r, horizontal){
  const k = 1 / (2 * r + 1);
  if(horizontal){
    for(let y = 0; y < h; y++){
      const row = y * w; let acc = 0;
      for(let x = -r; x <= r; x++) acc += src[row + (x < 0 ? 0 : (x >= w ? w - 1 : x))];
      for(let x = 0; x < w; x++){
        dst[row + x] = acc * k;
        const xa = x + r + 1, xb = x - r;
        acc += src[row + (xa >= w ? w - 1 : xa)] - src[row + (xb < 0 ? 0 : xb)];
      }
    }
  } else {
    for(let x = 0; x < w; x++){
      let acc = 0;
      for(let y = -r; y <= r; y++) acc += src[(y < 0 ? 0 : (y >= h ? h - 1 : y)) * w + x];
      for(let y = 0; y < h; y++){
        dst[y * w + x] = acc * k;
        const ya = y + r + 1, yb = y - r;
        acc += src[(ya >= h ? h - 1 : ya) * w + x] - src[(yb < 0 ? 0 : yb) * w + x];
      }
    }
  }
}
// Gaussian approximated by three box blurs (variance of 3 passes = r(r+1)).
function gaussBlur(f, w, h, sigma){
  const out = new Float32Array(f);
  if(sigma < 0.7) return out;
  const r = Math.max(1, Math.round((Math.sqrt(1 + 4 * sigma * sigma) - 1) / 2));
  const tmp = new Float32Array(f.length);
  for(let p = 0; p < 3; p++){ boxPass(out, tmp, w, h, r, true); boxPass(tmp, out, w, h, r, false); }
  return out;
}
// Smooth large-scale unevenness (uneven illumination / stain), amplitude ±amp.
function lowFreq(w, h, rng, gx, gy, amp){
  const g = [];
  for(let j = 0; j <= gy; j++){ g.push([]); for(let i = 0; i <= gx; i++) g[j].push(rng.gauss() * amp); }
  const out = new Float32Array(w * h);
  for(let y = 0; y < h; y++){
    const fy = y / (h - 1) * gy, j = Math.min(gy - 1, Math.floor(fy)), ty = fy - j, sy = ty * ty * (3 - 2 * ty);
    for(let x = 0; x < w; x++){
      const fx = x / (w - 1) * gx, i = Math.min(gx - 1, Math.floor(fx)), tx = fx - i, sx = tx * tx * (3 - 2 * tx);
      const a = g[j][i] + (g[j][i + 1] - g[j][i]) * sx;
      const b = g[j + 1][i] + (g[j + 1][i + 1] - g[j + 1][i]) * sx;
      out[y * w + x] = a + (b - a) * sy;
    }
  }
  return out;
}

/* ---------------- specimen: named additive grayscale layers ---------------- */
function Specimen(w, h, sc){ this.w = w; this.h = h; this.sc = sc; this.layers = {}; }
Specimen.prototype.ctx = function(name){
  let L = this.layers[name];
  if(!L){
    const c = document.createElement('canvas'); c.width = this.w; c.height = this.h;
    const x = c.getContext('2d', { willReadFrequently: true });
    x.fillStyle = '#000'; x.fillRect(0, 0, this.w, this.h);
    x.globalCompositeOperation = 'lighter'; // overlapping structures add up, like real thickness/dye
    x.fillStyle = '#fff'; x.strokeStyle = '#fff'; x.lineCap = 'round'; x.lineJoin = 'round';
    L = this.layers[name] = { c, x };
  }
  return L.x;
};
// Per-pixel layer for things easier to compute than to draw (e.g. a Voronoi
// cell map); added on top of the canvas layer of the same name.
Specimen.prototype.raw = function(name){
  this.raws = this.raws || {};
  return this.raws[name] || (this.raws[name] = new Float32Array(this.w * this.h));
};
Specimen.prototype.has = function(name){ return !!this.layers[name] || !!(this.raws && this.raws[name]); };
Specimen.prototype.field = function(name){
  const f = new Float32Array(this.w * this.h);
  const L = this.layers[name];
  if(L){
    const d = L.x.getImageData(0, 0, this.w, this.h).data;
    for(let i = 0, j = 0; i < f.length; i++, j += 4) f[i] = d[j] / 255;
  }
  const R = this.raws && this.raws[name];
  if(R) for(let i = 0; i < f.length; i++) f[i] += R[i];
  return f;
};

/* ---------------- drawing primitives (value = how much to add) ---------------- */
function ell(x, cx, cy, rx, ry, rot, v){
  if(v <= 0) return;
  x.globalAlpha = Math.min(1, v); x.beginPath();
  x.ellipse(cx, cy, Math.max(0.35, rx), Math.max(0.35, ry), rot || 0, 0, Math.PI * 2); x.fill();
}
function ellS(x, cx, cy, rx, ry, rot, v, lw){
  if(v <= 0) return;
  x.globalAlpha = Math.min(1, v); x.lineWidth = lw; x.beginPath();
  x.ellipse(cx, cy, Math.max(0.35, rx), Math.max(0.35, ry), rot || 0, 0, Math.PI * 2); x.stroke();
}
function tracePts(x, pts, closed){ x.beginPath(); addPts(x, pts, closed); }
// Adds a sub-path without clearing the current path (for even-odd holes)
function addPts(x, pts, closed){
  x.moveTo(pts[0].x, pts[0].y);
  for(let i = 1; i < pts.length; i++) x.lineTo(pts[i].x, pts[i].y);
  if(closed) x.closePath();
}
function poly(x, pts, v){ if(v <= 0 || pts.length < 3) return; x.globalAlpha = Math.min(1, v); tracePts(x, pts, true); x.fill(); }
function line(x, pts, v, lw, closed){ if(v <= 0 || pts.length < 2) return; x.globalAlpha = Math.min(1, v); x.lineWidth = lw; tracePts(x, pts, closed); x.stroke(); }
function seg(x, ax, ay, bx, by, v, lw){ line(x, [{ x: ax, y: ay }, { x: bx, y: by }], v, lw); }
// Organic wobbly outline (cells, nuclei are never perfect ellipses)
function blobPts(rng, cx, cy, rx, ry, rot, wob, n){
  n = n || 12; const pts = [], c = Math.cos(rot || 0), s = Math.sin(rot || 0);
  const ph = rng() * 6.28, ph2 = rng() * 6.28;
  for(let i = 0; i < n * 3; i++){
    const a = i / (n * 3) * Math.PI * 2;
    const m = 1 + wob * (Math.sin(a * 2 + ph) * 0.6 + Math.sin(a * 3 + ph2) * 0.4);
    const ex = Math.cos(a) * rx * m, ey = Math.sin(a) * ry * m;
    pts.push({ x: cx + ex * c - ey * s, y: cy + ex * s + ey * c });
  }
  return pts;
}

/* ---------------- the "microscopes" ---------------- */
function dicIntensity(S, rng, o){
  const { w, h, sc } = S;
  const H = gaussBlur(S.field('opd'), w, h, 0.9 * sc);
  const A = S.has('abs') ? gaussBlur(S.field('abs'), w, h, 0.8 * sc) : null;
  const bg = lowFreq(w, h, rng, 5, 3, 0.03);
  const d = Math.max(1, Math.round(1.5 * sc));
  const gain = o.gain || 1.8, base = o.base == null ? 0.6 : o.base;
  const out = new Float32Array(w * h);
  for(let y = 0; y < h; y++){
    const ya = Math.min(h - 1, y + d) * w, yb = Math.max(0, y - d) * w;
    for(let x = 0; x < w; x++){
      const i = y * w + x;
      // shear along the diagonal: bright where thickness rises toward the
      // lower-right, dark where it falls -- the classic DIC "emboss"
      const g = H[ya + Math.min(w - 1, x + d)] - H[yb + Math.max(0, x - d)];
      let v = base + gain * g - 0.07 * H[i] + bg[i];
      if(A) v -= 0.55 * A[i];
      out[i] = v;
    }
  }
  return out;
}
function vignette(x, y, cx, cy, inv, amt){ const r = Math.hypot(x - cx, y - cy) * inv; return 1 - amt * r * r; }
function to255(v){ v = v * 255; return v < 0 ? 0 : (v > 255 ? 255 : v); }

function renderDIC(S, rng, o){
  o = o || {};
  const { w, h } = S, I = dicIntensity(S, rng, o);
  const img = new ImageData(w, h), p = img.data, t = o.tint || [1.0, 0.972, 0.925];
  const cx = w / 2, cy = h / 2, inv = 1 / Math.hypot(cx, cy);
  for(let y = 0, i = 0; y < h; y++) for(let x = 0; x < w; x++, i++){
    const v = (I[i] + 0.015 * rng.gauss()) * vignette(x, y, cx, cy, inv, 0.24);
    p[i * 4] = to255(v * t[0]); p[i * 4 + 1] = to255(v * t[1]); p[i * 4 + 2] = to255(v * t[2]); p[i * 4 + 3] = 255;
  }
  return img;
}

// chans: [{ name, color:[r,g,b], gain, halo, haloR, sharp }]
function renderFluor(S, rng, chans, o){
  o = o || {};
  const { w, h, sc } = S, n = w * h;
  const R = new Float32Array(n), G = new Float32Array(n), B = new Float32Array(n);
  chans.forEach(ch => {
    if(!S.has(ch.name)) return;
    const F = S.field(ch.name);
    const core = gaussBlur(F, w, h, (ch.sharp == null ? 0.9 : ch.sharp) * sc);
    const halo = gaussBlur(F, w, h, (ch.haloR || 7) * sc);
    const gain = ch.gain || 1, hg = ch.halo == null ? 0.55 : ch.halo, c = ch.color;
    for(let i = 0; i < n; i++){
      const m = 1 - Math.exp(-2.3 * (core[i] * gain + halo[i] * hg)); // soft saturation, like a real sensor
      R[i] += c[0] * m; G[i] += c[1] * m; B[i] += c[2] * m;
    }
  });
  const under = o.dicUnderlay ? dicIntensity(S, rng, { gain: 1.6, base: 0.5 }) : null;
  const img = new ImageData(w, h), p = img.data;
  const cx = w / 2, cy = h / 2, inv = 1 / Math.hypot(cx, cy);
  for(let y = 0, i = 0; y < h; y++) for(let x = 0; x < w; x++, i++){
    let r = R[i], g = G[i], b = B[i];
    if(under){ const u = under[i] * o.dicUnderlay; r += u; g += u; b += u; }
    const lum = (r + g + b) / 3;
    const nz = 0.008 * rng.gauss() + 0.05 * Math.sqrt(lum) * rng.gauss(); // dark + shot noise
    const vg = vignette(x, y, cx, cy, inv, 0.3);
    p[i * 4] = to255(Math.pow(Math.max(0, r + nz), 0.9) * vg);
    p[i * 4 + 1] = to255(Math.pow(Math.max(0, g + nz), 0.9) * vg);
    p[i * 4 + 2] = to255(Math.pow(Math.max(0, b + nz), 0.9) * vg);
    p[i * 4 + 3] = 255;
  }
  return img;
}

function renderEM(S, rng, o){
  o = o || {};
  const { w, h, sc } = S, n = w * h;
  const D = gaussBlur(S.field('em'), w, h, 0.7 * sc);
  const L = S.has('lucent') ? gaussBlur(S.field('lucent'), w, h, 0.9 * sc) : null;
  const nz = new Float32Array(n);
  for(let i = 0; i < n; i++) nz[i] = rng.gauss();
  const grain = gaussBlur(nz, w, h, 1.0 * sc);
  const bg = lowFreq(w, h, rng, 4, 3, 0.03);
  const base = o.base || 0.8;
  const img = new ImageData(w, h), p = img.data;
  const cx = w / 2, cy = h / 2, inv = 1 / Math.hypot(cx, cy);
  for(let y = 0, i = 0; y < h; y++) for(let x = 0; x < w; x++, i++){
    // soft-clip density (like film/sensor response) so stacked structures
    // deepen gradually instead of slamming into flat black
    const dens = 1 - Math.exp(-1.7 * D[i]);
    let v = base - 0.95 * (o.contrast || 1) * dens + bg[i] + 0.11 * grain[i] + 0.035 * nz[i];
    if(L) v += 0.16 * L[i];
    v *= vignette(x, y, cx, cy, inv, 0.18);
    const g = to255(v);
    p[i * 4] = g; p[i * 4 + 1] = g; p[i * 4 + 2] = to255(v * 1.015); p[i * 4 + 3] = 255;
  }
  return img;
}

/* ============================================================
   C. ELEGANS — lateral view geometry (world units: worm length = 1)
   +s is the ventral side (drawn toward the bottom of the screen).
   ============================================================ */
const WORM = { A: 0.045, rMax: 0.036 };
function wormC(t){ return { x: t, y: WORM.A * Math.sin(Math.PI * (1.5 * t - 0.25)) }; }
function wormD(t){ return { x: 1, y: WORM.A * Math.PI * 1.5 * Math.cos(Math.PI * (1.5 * t - 0.25)) }; }
function wormF(t){ // body radius profile (fraction of max)
  if(t < 0.014){ const u = t / 0.014; return 0.42 * Math.sqrt(Math.max(0, 1 - (1 - u) * (1 - u))); } // rounded nose
  if(t < 0.16) return 0.42 + 0.4 * smooth(0.014, 0.16, t);
  if(t < 0.36) return 0.82 + 0.18 * smooth(0.16, 0.36, t);
  if(t < 0.86) return 1;
  if(t < 0.925) return 1 - 0.27 * smooth(0.86, 0.925, t);
  return 0.73 * Math.pow(Math.max(0, 1 - (t - 0.925) / 0.075), 1.5) + 0.004; // whip-like tail
}
function wormR(t){ return WORM.rMax * wormF(t); }
function wormP(t, s){
  const c = wormC(t), d = wormD(t), l = Math.hypot(d.x, d.y), r = wormR(t) * s;
  return { x: c.x - d.y / l * r, y: c.y + d.x / l * r };
}
function wormAngle(t){ const d = wormD(t); return Math.atan2(d.y, d.x); }
// Pharynx half-width as a fraction of local body radius: corpus, metacorpus
// bulb, thin isthmus, terminal bulb with grinder, valve.
function pharynxW(t){
  return 0.18 + 0.12 * (1 - smooth(0.038, 0.062, t))
    + 0.33 * Math.exp(-Math.pow((t - 0.05) / 0.0105, 2))
    + 0.44 * Math.exp(-Math.pow((t - 0.106) / 0.0115, 2));
}
const PHARYNX = [0.006, 0.122];

function makeFrame(w, h, wcx, wcy, k, rot){
  const c = Math.cos(rot || 0), s = Math.sin(rot || 0);
  return { w, h, k, rot: rot || 0,
    map(p){ const x = (p.x - wcx) * k, y = (p.y - wcy) * k; return { x: w / 2 + x * c - y * s, y: h / 2 + x * s + y * c }; } };
}
function wormFrame(w, h, view){
  if(view === 'closeup'){ // BODIPY 60x: posterior intestine fills the frame
    const k = Math.min(w / 0.3, 0.62 * h / (2 * WORM.rMax));
    const c = wormC(0.75);
    return makeFrame(w, h, c.x, c.y, k, -wormAngle(0.75) * 0.6);
  }
  const k = Math.min(0.9 * w, 5 * h);
  return makeFrame(w, h, 0.5, 0, k, 0);
}

// Anatomy is generated once in (t, s) body coordinates, so every modality and
// every screen size draws exactly the same animal.
let _wormAnatomy = null;
function wormAnatomy(){
  if(_wormAnatomy) return _wormAnatomy;
  const rng = makeRng('worm-anatomy-v1');
  const A = { intNuclei: [], granules: [], germ: [], oocytes: [], embryos: [], droplets: [], hypNuclei: [] };
  // Intestine: 20 cells in 9 rings; nuclei roughly paired, ~32 visible
  for(let i = 0; i < 16; i++){
    const t = 0.16 + i * (0.74 / 15) + rng.range(-0.008, 0.008);
    A.intNuclei.push({ t, s: rng.range(-0.48, -0.36), r: 0.0042 });
    A.intNuclei.push({ t: t + rng.range(-0.01, 0.01), s: rng.range(-0.1, 0.02), r: 0.004 });
  }
  const inNuc = (t, s) => A.intNuclei.some(n => Math.abs(n.t - t) < n.r * 1.2 && Math.abs(n.s - s) * wormR(t) < n.r * 1.2);
  // Refractile gut granules
  for(let i = 0; i < 3200; i++){
    const t = rng.range(0.13, 0.915), s = rng.range(-0.74, 0.42);
    if(Math.abs(s + 0.15) < 0.05 || inNuc(t, s)) continue; // keep the lumen & nuclei clear
    A.granules.push({ t, s, r: rng.range(0.0005, 0.0013), v: rng.range(0.07, 0.2) });
  }
  // Lipid droplets (for BODIPY) -- intestine mostly, some hypodermal
  for(let i = 0; i < 2000; i++){
    const t = rng.range(0.13, 0.915), s = rng.range(-0.72, 0.4);
    if(Math.abs(s + 0.15) < 0.06 || inNuc(t, s)) continue;
    const big = rng() < 0.15, u = rng();
    A.droplets.push({ t, s, r: big ? rng.range(0.0013, 0.0022) : 0.0004 + 0.0009 * u * u, v: rng.range(0.4, 1) });
  }
  for(let i = 0; i < 700; i++){
    const t = rng.range(0.05, 0.93), s = (rng() < 0.5 ? -1 : 1) * rng.range(0.82, 0.95);
    A.droplets.push({ t, s, r: rng.range(0.0004, 0.0009), v: rng.range(0.3, 0.7) });
  }
  // Hypodermal / seam nuclei along the body (DAPI)
  for(let i = 0; i < 70; i++){
    const t = rng.range(0.03, 0.95), s = (rng() < 0.5 ? -1 : 1) * rng.range(0.6, 0.86);
    A.hypNuclei.push({ t, s, r: 0.0022 });
  }
  // Gonad: two U-shaped arms. Distal (dorsal) arms hold packed germline
  // nuclei; proximal (ventral) arms hold a row of growing oocytes.
  A.gonadPaths = [
    [[0.452, -0.6], [0.36, -0.62], [0.29, -0.58], [0.258, -0.25], [0.29, 0.38], [0.34, 0.45], [0.395, 0.45]],
    [[0.548, -0.6], [0.64, -0.62], [0.71, -0.58], [0.742, -0.25], [0.71, 0.38], [0.66, 0.45], [0.605, 0.45]]
  ];
  [[0.452, 0.29, -1], [0.548, 0.71, 1]].forEach(([tStart, tEnd]) => {
    for(let i = 0; i < 70; i++){
      const t = tStart + (tEnd - tStart) * rng(), s = -0.6 + rng.range(-0.15, 0.15);
      A.germ.push({ t, s, r: 0.0016 });
    }
  });
  // Oocytes: grow larger toward the spermatheca
  [[0.29, 0.392], [0.71, 0.608]].forEach(([a, b]) => {
    let t = a; const dir = Math.sign(b - a); let size = 0.012;
    while((b - t) * dir > 0.004){
      const t1 = t + dir * size;
      A.oocytes.push({ t0: t, t1, nuc: { t: (t + t1) / 2 + dir * size * 0.12, s: 0.4 + rng.range(-0.05, 0.05), r: 0.0042 } });
      t = t1; size = Math.min(0.03, size * 1.22);
    }
  });
  // Uterus: fertilized embryos in their eggshells, at a range of stages
  // Eggs are ~50 x 30 um -- most of the body width -- so in the uterus they
  // sit tilted, one after another, rather than lying end to end.
  const embryoTs = [0.418, 0.452, 0.486, 0.514, 0.548, 0.582];
  embryoTs.forEach((t, i) => {
    const ncell = [1, 2, 4, 8, 16, 30][(i * 5 + 2) % 6];
    const cells = [];
    // pack cells by rejection so they tile the egg instead of piling up
    const cr = 0.6 / Math.sqrt(ncell);
    for(let tries = 0; cells.length < ncell && tries < 2000; tries++){
      const x = rng.range(-0.8, 0.8), y = rng.range(-0.8, 0.8);
      if(x * x + y * y > 0.62 || cells.some(c => Math.hypot(c.x - x, c.y - y) < cr * 1.55)) continue;
      cells.push({ x, y, r: cr * rng.range(0.92, 1.08) });
    }
    if(ncell === 1) cells[0] = { x: 0, y: 0, r: 0.72 };
    A.embryos.push({ t, s: i % 2 ? 0.3 : 0.4, len: 0.0245, wid: 0.0155, rot: (i % 2 ? 1 : -1) * rng.range(1.05, 1.3), cells });
  });
  _wormAnatomy = A;
  return A;
}

function wormBodyPts(F){
  const top = [], bot = [];
  for(let i = 0; i <= 300; i++){ const t = i / 300; top.push(F.map(wormP(t, -1))); bot.push(F.map(wormP(t, 1))); }
  return top.concat(bot.reverse());
}
function bandPts(F, t0, t1, sFn, n){ // closed band between s=lo(t) and s=hi(t)
  const a = [], b = [];
  for(let i = 0; i <= n; i++){ const t = t0 + (t1 - t0) * i / n, [lo, hi] = sFn(t); a.push(F.map(wormP(t, lo))); b.push(F.map(wormP(t, hi))); }
  return a.concat(b.reverse());
}
function pathPts(F, nodes, steps){ // smooth (Catmull-Rom) path through (t,s) nodes
  const out = [];
  for(let i = 0; i < nodes.length - 1; i++){
    const p0 = nodes[Math.max(0, i - 1)], p1 = nodes[i], p2 = nodes[i + 1], p3 = nodes[Math.min(nodes.length - 1, i + 2)];
    for(let j = 0; j < steps; j++){
      const u = j / steps, u2 = u * u, u3 = u2 * u;
      const f = (a, b, c, d) => 0.5 * ((2 * b) + (-a + c) * u + (2 * a - 5 * b + 4 * c - d) * u2 + (-a + 3 * b - 3 * c + d) * u3);
      out.push(F.map(wormP(f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1]))));
    }
  }
  const last = nodes[nodes.length - 1]; out.push(F.map(wormP(last[0], last[1])));
  return out;
}

// Paints the worm's optical thickness ('opd') — used by DIC and as the faint
// DIC underlay in the GFP overlay.
function paintWormOPD(S, F){
  const A = wormAnatomy(), x = S.ctx('opd'), k = F.k, sc = S.sc;
  const P = (t, s) => F.map(wormP(t, s));
  const body = wormBodyPts(F);
  poly(x, body, 0.25);
  line(x, body, 0.1, 1.3 * sc, true);                                            // cuticle rim
  line(x, Array.from({ length: 80 }, (_, i) => P(0.05 + i * 0.0108, -0.02)), 0.05, 1.1 * sc); // lateral alae
  [-0.84, 0.84].forEach(s => line(x, Array.from({ length: 80 }, (_, i) => P(0.03 + i * 0.0115, s)), 0.035, 2 * sc)); // muscle quadrants
  // Pharynx
  poly(x, bandPts(F, PHARYNX[0], PHARYNX[1], t => [-pharynxW(t), pharynxW(t)], 90), 0.13);
  line(x, Array.from({ length: 50 }, (_, i) => P(PHARYNX[0] + i * (PHARYNX[1] - PHARYNX[0]) / 49, 0)), 0.3, 1.3 * sc); // lumen
  const gp = P(0.106, 0), ga = wormAngle(0.106) + F.rot;
  for(let i = -1; i <= 1; i++) ell(x, gp.x + Math.cos(ga) * i * 0.0022 * k, gp.y + Math.sin(ga) * i * 0.0022 * k, 0.0016 * k, 0.0045 * k, ga, 0.32); // grinder
  // Nerve ring (neuropil band around the isthmus)
  const nr = P(0.083, 0);
  ell(x, nr.x, nr.y, 0.0055 * k, wormR(0.083) * 0.86 * k, wormAngle(0.083) + F.rot, 0.05);
  // Intestine: tissue, lumen, nuclei, refractile granules
  poly(x, bandPts(F, 0.125, 0.92, t => [-0.74, 0.42], 120), 0.045);
  line(x, Array.from({ length: 300 }, (_, i) => { const t = 0.125 + i * 0.795 / 299; return P(t, -0.15 + 0.045 * Math.sin(t * 260)); }), 0.17, 1.4 * sc);
  A.intNuclei.forEach(n => {
    const p = P(n.t, n.s);
    ell(x, p.x, p.y, n.r * k, n.r * k, 0, 0.03);
    ellS(x, p.x, p.y, n.r * k, n.r * k, 0, 0.11, 1.1 * sc);
    ell(x, p.x + n.r * 0.2 * k, p.y - n.r * 0.15 * k, n.r * 0.32 * k, n.r * 0.32 * k, 0, 0.36);
  });
  A.granules.forEach(g => { const p = P(g.t, g.s); ell(x, p.x, p.y, g.r * k, g.r * k, 0, g.v); });
  // Gonad arms (a single wide stroke per arm = clean tube outline)
  const tubeW = 0.36 * WORM.rMax * k;
  A.gonadPaths.forEach(nodes => line(x, pathPts(F, nodes, 10), 0.07, tubeW));
  A.germ.forEach(g => { const p = P(g.t, g.s); ellS(x, p.x, p.y, g.r * k, g.r * k, 0, 0.09, 0.9 * sc); ell(x, p.x, p.y, g.r * 0.35 * k, g.r * 0.35 * k, 0, 0.2); });
  A.oocytes.forEach(o => {
    const a = P(o.t1, 0.24), b = P(o.t1, 0.6);
    seg(x, a.x, a.y, b.x, b.y, 0.17, 1.3 * sc);
    for(let i = 0; i < 40; i++){ const q = P(o.t0 + (o.t1 - o.t0) * ((i * 0.618) % 1), 0.27 + 0.3 * ((i * 0.377) % 1)); ell(x, q.x, q.y, 0.0005 * k, 0.0005 * k, 0, 0.1); } // yolk
    const n = P(o.nuc.t, o.nuc.s);
    ellS(x, n.x, n.y, o.nuc.r * k, o.nuc.r * k, 0, 0.12, 1.1 * sc);
    ell(x, n.x, n.y, o.nuc.r * 0.35 * k, o.nuc.r * 0.35 * k, 0, 0.34);
  });
  [0.4, 0.6].forEach(t => { const p = P(t, 0.45); ell(x, p.x, p.y, 0.008 * k, 0.15 * WORM.rMax * k, wormAngle(t) + F.rot, 0.07); }); // spermathecae
  // Embryos in the uterus
  A.embryos.forEach(e => {
    const p = P(e.t, e.s), rot = wormAngle(e.t) + F.rot + e.rot, c = Math.cos(rot), s = Math.sin(rot);
    ell(x, p.x, p.y, e.len * k, e.wid * k, rot, 0.05);
    ellS(x, p.x, p.y, e.len * k, e.wid * k, rot, 0.3, 1.6 * sc);                 // eggshell
    e.cells.forEach(cl => {
      const lx = cl.x * e.len * k, ly = cl.y * e.wid * k, cr = cl.r * e.wid * k;
      const cx = p.x + lx * c - ly * s, cy = p.y + lx * s + ly * c;
      ell(x, cx, cy, cr, cr * 0.92, rot, 0.07);                                  // blastomere
      ellS(x, cx, cy, cr, cr * 0.92, rot, 0.13, 1 * sc);
      ell(x, cx, cy, cr * 0.32, cr * 0.32, 0, 0.12);                             // its nucleus
    });
  });
  // Vulva: a small invagination on the ventral midline
  const v0 = P(0.5, 0.72), v1 = P(0.5, 1.02);
  ell(x, (v0.x + v1.x) / 2, (v0.y + v1.y) / 2, 0.006 * k, 0.17 * WORM.rMax * k, wormAngle(0.5) + F.rot, 0.2);
  seg(x, v0.x, v0.y, v1.x, v1.y, 0.22, 1.3 * sc);
  // Rectum + anus
  line(x, [P(0.912, -0.15), P(0.922, 0.4), P(0.928, 0.98)], 0.15, 1.4 * sc);
}

function wormAnchorsLateral(F, w, h, labels){
  const P = (t, s) => F.map(wormP(t, s)), k = F.k, out = {};
  const ph = P(0.064, 0), gut = P(0.8, -0.16), vul = P(0.5, 0.88);
  const pharynx = { x: ph.x / w, y: ph.y / h, rx: 0.062 * k / w, ry: 0.55 * WORM.rMax * k / h };
  const intestine = { x: gut.x / w, y: gut.y / h, rx: 0.09 * k / w, ry: 0.5 * WORM.rMax * k / h };
  const vulva = { x: vul.x / w, y: vul.y / h, rx: 0.009 * k / w, ry: 0.22 * WORM.rMax * k / h };
  out[labels.pharynx] = pharynx; out[labels.intestine] = intestine;
  if(labels.vulva) out[labels.vulva] = vulva;
  return out;
}

const WormDIC = {
  umPerUnit: 1000,
  frame: (w, h) => wormFrame(w, h, 'whole'),
  paint(S, F){ paintWormOPD(S, F); },
  render(S, rng){ return renderDIC(S, rng, { gain: 1.9 }); },
  anchors: (F, w, h) => wormAnchorsLateral(F, w, h, { pharynx: 'Pharynx', intestine: 'Intestine', vulva: 'Vulva' })
};

const WormGFP = {
  umPerUnit: 1000,
  frame: (w, h) => wormFrame(w, h, 'whole'),
  paint(S, F){
    const A = wormAnatomy(), k = F.k, P = (t, s) => F.map(wormP(t, s));
    paintWormOPD(S, F); // faint DIC underlay, as in a real merged image
    const g = S.ctx('gfp'), r = S.ctx('mch');
    // myo-2::mCherry -- pharyngeal muscle (the whole pharynx glows red)
    poly(r, bandPts(F, PHARYNX[0], PHARYNX[1], t => [-pharynxW(t), pharynxW(t)], 90), 0.5);
    [[0.05, 0.0105], [0.106, 0.0115]].forEach(([t, l]) => { const p = P(t, 0); ell(r, p.x, p.y, l * k, pharynxW(t) * wormR(t) * k * 0.9, wormAngle(t) + F.rot, 0.25); });
    // elt-2::GFP -- a nuclear-localised reporter in every intestinal cell
    poly(g, bandPts(F, 0.125, 0.92, t => [-0.7, 0.38], 120), 0.035);
    A.intNuclei.forEach(n => { const p = P(n.t, n.s); ell(g, p.x, p.y, n.r * k, n.r * k, 0, 0.95); });
    poly(S.ctx('auto'), wormBodyPts(F), 0.025);
  },
  render(S, rng){
    return renderFluor(S, rng, [
      { name: 'gfp', color: [0.2, 1.0, 0.42], gain: 1.3, halo: 0.6, haloR: 9 },
      { name: 'mch', color: [1.0, 0.16, 0.4], gain: 1.4, halo: 0.5, haloR: 10 },
      { name: 'auto', color: [0.2, 0.32, 0.25], gain: 1, halo: 0.2 }
    ], { dicUnderlay: 0.16 });
  },
  anchors: (F, w, h) => wormAnchorsLateral(F, w, h, { pharynx: 'myo-2::mCherry', intestine: 'elt-2::GFP' })
};

const WormBODIPY = {
  umPerUnit: 1000,
  frame: (w, h) => wormFrame(w, h, 'closeup'),
  paint(S, F){
    const A = wormAnatomy(), k = F.k, P = (t, s) => F.map(wormP(t, s));
    const y = S.ctx('lipid'), yB = S.ctx('lipidBlur'), b = S.ctx('dapi'), bB = S.ctx('dapiBlur');
    const rng = makeRng('bodipy-focus');
    poly(S.ctx('auto'), wormBodyPts(F), 0.05);
    // A 60x objective has a thin focal plane: droplets above/below it are
    // soft and dim (drawn into the *Blur layers, which get a wide blur).
    A.droplets.forEach(d => {
      const p = P(d.t, d.s), r = d.r * k, z = rng();
      if(z < 0.55){ ell(y, p.x, p.y, r, r, 0, d.v * 0.75); ell(y, p.x - r * 0.15, p.y - r * 0.15, r * 0.55, r * 0.55, 0, d.v * 0.35); } // in focus: sphere-like
      else ell(yB, p.x, p.y, r * 1.5, r * 1.5, 0, d.v * (z < 0.8 ? 0.45 : 0.25));
    });
    const dapiNucleus = (ctx, p, r, v, rot, sq) => {
      ell(ctx, p.x, p.y, r, r * (sq || 1), rot || 0, v * 0.6);
      for(let i = 0; i < 7; i++){ const a = rng() * 6.283, dd = rng() * 0.7 * r; ell(ctx, p.x + Math.cos(a) * dd, p.y + Math.sin(a) * dd, r * 0.18, r * 0.18, 0, v * 0.35); } // chromatin
    };
    A.intNuclei.forEach(n => { const p = P(n.t, n.s); dapiNucleus(rng() < 0.7 ? b : bB, p, n.r * k, 0.75); });
    A.germ.forEach(n => { const p = P(n.t, n.s); dapiNucleus(rng() < 0.6 ? b : bB, p, n.r * k, 0.95); });
    A.hypNuclei.forEach(n => { const p = P(n.t, n.s); dapiNucleus(b, p, n.r * k, 0.9, wormAngle(n.t) + F.rot, 0.75); });
  },
  render(S, rng){
    return renderFluor(S, rng, [
      { name: 'lipid', color: [0.72, 1.0, 0.3], gain: 1.3, halo: 0.4, haloR: 6 },
      { name: 'lipidBlur', color: [0.72, 1.0, 0.3], gain: 1.1, sharp: 3.5, halo: 0.3, haloR: 9 },
      { name: 'dapi', color: [0.32, 0.5, 1.0], gain: 1.1, halo: 0.4, haloR: 7 },
      { name: 'dapiBlur', color: [0.32, 0.5, 1.0], gain: 1.0, sharp: 3.5, halo: 0.3, haloR: 9 },
      { name: 'auto', color: [0.25, 0.3, 0.3], gain: 1, halo: 0.2 }
    ]);
  },
  anchors(F, w, h){
    const k = F.k, l = F.map(wormP(0.83, -0.2)), n = F.map(wormP(0.64, -0.6));
    return {
      'Lipid droplets': { x: l.x / w, y: l.y / h, rx: 0.035 * k / w, ry: 0.45 * WORM.rMax * k / h },
      'Nuclei (DAPI)': { x: n.x / w, y: n.y / h, rx: 0.03 * k / w, ry: 0.18 * WORM.rMax * k / h }
    };
  }
};

/* C. elegans TEM: a true transverse section through the mid-body intestine */
function wormTEMLayout(w, h){
  const R = 0.46 * Math.min(h, 0.56 * w);
  return { cx: w / 2, cy: h / 2, R, ix: w / 2 + 0.06 * R, iy: h / 2 - 0.1 * R, iR: 0.44 * R, lR: 0.16 * R,
    mito: { x: w / 2 - 0.2 * R, y: h / 2 + 0.06 * R } };
}
function annularSector(cx, cy, r0, r1, a0, a1, n){
  const pts = [];
  for(let i = 0; i <= n; i++){ const a = a0 + (a1 - a0) * i / n; pts.push({ x: cx + Math.cos(a) * r1, y: cy + Math.sin(a) * r1 }); }
  for(let i = n; i >= 0; i--){ const a = a0 + (a1 - a0) * i / n; pts.push({ x: cx + Math.cos(a) * r0, y: cy + Math.sin(a) * r0 }); }
  return pts;
}
function drawMito(S, rng, x, y, len, wid, rot){
  const em = S.ctx('em'), sc = S.sc, c = Math.cos(rot), s = Math.sin(rot);
  ell(em, x, y, len, wid, rot, 0.16);
  ellS(em, x, y, len, wid, rot, 0.3, 1.2 * sc);
  ellS(em, x, y, len - 1.6 * sc, wid - 1.6 * sc, rot, 0.12, 0.9 * sc);
  const nC = Math.max(2, Math.round(len / (3.2 * sc)));
  for(let i = 0; i < nC; i++){ // cristae: folds across the short axis
    const u = (i + 0.5) / nC * 2 - 1, lx = u * len * 0.82, reach = wid * Math.sqrt(Math.max(0, 1 - u * u)) * rng.range(0.5, 0.85);
    const side = rng() < 0.5 ? -1 : 1;
    seg(em, x + lx * c, y + lx * s, x + lx * c - side * reach * s, y + lx * s + side * reach * c, 0.24, 1.1 * sc);
  }
}
function speckle(S, rng, inside, count, x0, y0, x1, y1, vLo, vHi){
  const em = S.ctx('em'), sc = S.sc;
  for(let i = 0; i < count; i++){
    const x = rng.range(x0, x1), y = rng.range(y0, y1);
    if(inside && !inside(x, y)) continue;
    ell(em, x, y, rng.range(0.45, 0.95) * sc, rng.range(0.45, 0.95) * sc, 0, rng.range(vLo, vHi));
  }
}
const WormTEM = {
  frame: (w, h) => ({ w, h, k: 1, rot: 0 }),
  umPerPx(w, h){ return 50 / (2 * wormTEMLayout(w, h).R); }, // mid-body is ~50 µm across
  paint(S, F, rng){
    const { w, h } = F, L = wormTEMLayout(w, h), em = S.ctx('em'), luc = S.ctx('lucent'), sc = S.sc;
    const { cx, cy, R } = L;
    ell(em, cx, cy, R * 0.97, R * 0.97, 0, 0.15);                                          // pseudocoelom
    for(let i = 0; i < 500; i++){ const a = rng() * 6.283, d = Math.sqrt(rng()) * 0.7 * R; ell(em, cx + Math.cos(a) * d, cy + Math.sin(a) * d, rng.range(1, 3) * sc, rng.range(0.6, 1.5) * sc, rng() * 3, 0.07); } // flocculent fluid
    ellS(em, cx, cy, R * 0.978, R * 0.978, 0, 0.4, 0.034 * R);                              // cuticle
    ellS(em, cx, cy, R * 0.996, R * 0.996, 0, 0.5, 1.4 * sc);
    ellS(em, cx, cy, R * 0.962, R * 0.962, 0, 0.42, 1.2 * sc);
    for(let i = 0; i < 260; i++){ const a = i / 260 * Math.PI * 2; seg(em, cx + Math.cos(a) * R * 0.966, cy + Math.sin(a) * R * 0.966, cx + Math.cos(a) * R * 0.99, cy + Math.sin(a) * R * 0.99, 0.08, 0.8 * sc); }
    ellS(em, cx, cy, R * 0.94, R * 0.94, 0, 0.16, 0.035 * R);                               // hypodermis
    [0, Math.PI].forEach(a => {                                                             // lateral ridges + seam cells, alae
      const px = cx + Math.cos(a) * R * 0.87, py = cy + Math.sin(a) * R * 0.87;
      ell(em, px, py, 0.08 * R, 0.13 * R, 0, 0.17);
      ellS(em, px, py, 0.045 * R, 0.05 * R, 0, 0.4, 1.2 * sc); ell(em, px, py, 0.014 * R, 0.014 * R, 0, 0.5);
      for(let j = -1; j <= 1; j += 2) ell(em, cx + Math.cos(a) * R * 1.0, cy + j * 0.018 * R, 0.012 * R, 0.006 * R, 0, 0.4);
    });
    [[-Math.PI / 2, 10], [Math.PI / 2, 26]].forEach(([a, nAx]) => {                         // dorsal / ventral nerve cords
      const px = cx + Math.cos(a) * R * 0.86, py = cy + Math.sin(a) * R * 0.86;
      ell(em, px, py, 0.1 * R, 0.07 * R, 0, 0.12);
      for(let i = 0; i < nAx; i++){
        const ar = rng.range(0.008, 0.02) * R, ox = rng.gauss() * 0.04 * R, oy = rng.gauss() * 0.025 * R;
        ellS(em, px + ox, py + oy, ar, ar, 0, 0.38, 1.0 * sc);
      }
    });
    [Math.PI / 4, 3 * Math.PI / 4, -Math.PI / 4, -3 * Math.PI / 4].forEach(a => {           // body-wall muscle quadrants
      poly(em, annularSector(cx, cy, 0.72 * R, 0.92 * R, a - 0.37, a + 0.37, 40), 0.2);
      for(let i = 0; i < 90; i++){                                                          // obliquely striated myofilaments
        const aa = a - 0.34 + 0.68 * i / 89, r0 = 0.83 * R, r1 = 0.915 * R;
        seg(em, cx + Math.cos(aa) * r0, cy + Math.sin(aa) * r0, cx + Math.cos(aa + 0.02) * r1, cy + Math.sin(aa + 0.02) * r1, i % 3 === 0 ? 0.32 : 0.16, 1.1 * sc);
      }
      for(let i = 0; i < 5; i++){ const aa = a + rng.range(-0.3, 0.3), rr = rng.range(0.75, 0.8) * R; drawMito(S, rng, cx + Math.cos(aa) * rr, cy + Math.sin(aa) * rr, 0.035 * R, 0.014 * R, aa + Math.PI / 2); }
    });
    // Intestine: two cells around a central lumen lined with microvilli
    const { ix, iy, iR, lR } = L;
    const inInt = (x, y) => { const d = Math.hypot(x - ix, y - iy); return d < iR * 0.97 && d > lR + 0.07 * R; };
    const gut = blobPts(rng, ix, iy, iR, iR * 0.9, 0.3, 0.06, 16);
    poly(em, gut, 0.24);
    line(em, gut, 0.32, 1.6 * sc, true);                                                    // basal lamina
    seg(em, ix, iy - lR - 0.06 * R, ix + 0.02 * R, iy - iR, 0.34, 1.3 * sc);               // cell-cell boundary
    seg(em, ix, iy + lR + 0.06 * R, ix - 0.02 * R, iy + iR * 0.96, 0.34, 1.3 * sc);
    speckle(S, rng, inInt, Math.round(iR * iR * 1.4 / (sc * sc)), ix - iR, iy - iR, ix + iR, iy + iR, 0.14, 0.3); // ribosomes
    for(let i = 0; i < 18; i++){                                                            // gut granules (dense)
      const a = rng() * 6.283, d = rng.range(lR + 0.12 * R, iR * 0.88), gr = rng.range(0.012, 0.024) * R;
      ell(em, ix + Math.cos(a) * d, iy + Math.sin(a) * d, gr, gr * rng.range(0.8, 1), a, rng.range(0.4, 0.6));
    }
    for(let i = 0; i < 16; i++){                                                            // lipid droplets (pale)
      const a = rng() * 6.283, d = rng.range(lR + 0.12 * R, iR * 0.9), gr = rng.range(0.02, 0.038) * R;
      ell(luc, ix + Math.cos(a) * d, iy + Math.sin(a) * d, gr, gr, 0, 0.8);
      ellS(em, ix + Math.cos(a) * d, iy + Math.sin(a) * d, gr, gr, 0, 0.15, 1 * sc);
    }
    for(let i = 0; i < 26; i++){                                                            // mitochondria
      const a = rng() * 6.283, d = rng.range(lR + 0.14 * R, iR * 0.88);
      drawMito(S, rng, ix + Math.cos(a) * d, iy + Math.sin(a) * d, rng.range(0.035, 0.06) * R, rng.range(0.014, 0.02) * R, rng() * 3.14);
    }
    const M = L.mito;                                                                       // the labelled cluster
    drawMito(S, rng, M.x, M.y, 0.062 * R, 0.022 * R, 0.5);
    drawMito(S, rng, M.x + 0.05 * R, M.y + 0.05 * R, 0.05 * R, 0.019 * R, -0.3);
    drawMito(S, rng, M.x - 0.055 * R, M.y + 0.035 * R, 0.045 * R, 0.018 * R, 1.3);
    const nx = ix + 0.22 * R, ny = iy + 0.1 * R;                                            // nucleus
    ell(luc, nx, ny, 0.11 * R, 0.095 * R, 0.3, 0.5);
    ellS(em, nx, ny, 0.11 * R, 0.095 * R, 0.3, 0.45, 1.3 * sc);
    ellS(em, nx, ny, 0.11 * R - 2.2 * sc, 0.095 * R - 2.2 * sc, 0.3, 0.35, 1 * sc);
    for(let i = 0; i < 14; i++){ const a = rng() * 6.283, d = rng.range(0.3, 0.85); ell(em, nx + Math.cos(a) * d * 0.1 * R, ny + Math.sin(a) * d * 0.085 * R, rng.range(0.008, 0.018) * R, rng.range(0.006, 0.012) * R, a, 0.3); }
    ell(em, nx - 0.02 * R, ny - 0.01 * R, 0.03 * R, 0.027 * R, 0, 0.7);                     // nucleolus
    // Lumen: terminal web, then the dense brush border of microvilli
    ellS(em, ix, iy, lR + 0.03 * R, lR + 0.03 * R, 0, 0.14, 0.03 * R);                    // terminal web
    ellS(em, ix, iy, lR + 0.008 * R, lR + 0.008 * R, 0, 0.3, 1.3 * sc);                   // apical membrane
    ell(luc, ix, iy, lR, lR, 0, 0.55);
    const nV = Math.round(2 * Math.PI * lR / (5 * sc));                                      // one finger every ~5 px
    for(let i = 0; i < nV; i++){
      const a = i / nV * Math.PI * 2 + rng.range(-0.015, 0.015), r0 = lR + 0.004 * R, r1 = lR - rng.range(0.055, 0.08) * R;
      seg(em, ix + Math.cos(a) * r0, iy + Math.sin(a) * r0, ix + Math.cos(a) * r1, iy + Math.sin(a) * r1, 0.32, 1.5 * sc);
    }
    for(let i = 0; i < 60; i++){ const a = rng() * 6.283, d = rng.range(0, lR - 0.08 * R); ell(em, ix + Math.cos(a) * d, iy + Math.sin(a) * d, 0.8 * sc, 0.8 * sc, 0, 0.1); } // glycocalyx fuzz
    // Gonad arms: proximal (oocyte, ventral) and distal (germ nuclei, dorsal)
    const gx = cx - 0.12 * R, gy = cy + 0.5 * R, gR = 0.2 * R;
    poly(em, blobPts(rng, gx, gy, gR * 1.25, gR * 0.85, 0.15, 0.05, 12), 0.22);
    line(em, blobPts(rng, gx, gy, gR * 1.25, gR * 0.85, 0.15, 0.05, 12), 0.32, 1.3 * sc, true);
    speckle(S, rng, (x, y) => Math.hypot((x - gx) / 1.25, y - gy) < gR * 0.8, Math.round(gR * gR * 1.5 / (sc * sc)), gx - gR * 1.3, gy - gR, gx + gR * 1.3, gy + gR, 0.12, 0.26);
    for(let i = 0; i < 70; i++){ const a = rng() * 6.283, d = rng.range(0, gR * 0.85); ell(em, gx + Math.cos(a) * d, gy + Math.sin(a) * d, 0.008 * R, 0.008 * R, 0, 0.42); } // yolk platelets
    ell(luc, gx + 0.03 * R, gy - 0.02 * R, 0.06 * R, 0.055 * R, 0, 0.5); ellS(em, gx + 0.03 * R, gy - 0.02 * R, 0.06 * R, 0.055 * R, 0, 0.42, 1.2 * sc);
    ell(em, gx + 0.04 * R, gy - 0.025 * R, 0.017 * R, 0.017 * R, 0, 0.6);
    const dx = cx - 0.56 * R, dy = cy, dR = 0.15 * R;
    poly(em, blobPts(rng, dx, dy, dR, dR * 0.9, -0.3, 0.05, 10), 0.16);
    line(em, blobPts(rng, dx, dy, dR, dR * 0.9, -0.3, 0.05, 10), 0.3, 1.1 * sc, true);
    speckle(S, rng, (x, y) => Math.hypot(x - dx, y - dy) < dR * 0.9, Math.round(dR * dR * 1.2 / (sc * sc)), dx - dR, dy - dR, dx + dR, dy + dR, 0.12, 0.26);
    for(let i = 0; i < 9; i++){ const a = i / 9 * 6.283 + 0.3, rr = (i % 3 === 0 ? 0.2 : 0.62) * dR, px = dx + Math.cos(a) * rr, py = dy + Math.sin(a) * rr; ell(luc, px, py, 0.034 * R, 0.031 * R, a, 0.35); ellS(em, px, py, 0.034 * R, 0.031 * R, a, 0.42, 1.2 * sc); ell(em, px + 0.006 * R, py, 0.011 * R, 0.011 * R, 0, 0.55); } // germline nuclei
  },
  render(S, rng){ return renderEM(S, rng, { base: 0.86, contrast: 1.25 }); },
  anchors(F, w, h){
    const L = wormTEMLayout(w, h);
    return {
      'Microvilli': { x: L.ix / w, y: L.iy / h, rx: (L.lR + 0.03 * L.R) / w, ry: (L.lR + 0.03 * L.R) / h },
      'Mitochondria': { x: L.mito.x / w, y: (L.mito.y + 0.03 * L.R) / h, rx: 0.1 * L.R / w, ry: 0.08 * L.R / h }
    };
  }
};

/* ============================================================
   ARABIDOPSIS ROOT — longitudinal section, tip pointing right.
   Distances along the root (d) and across it (rho) are in units of the
   root radius R. Tissue layers follow the real single-layered
   Arabidopsis pattern: epidermis, cortex, endodermis, pericycle, stele.
   ============================================================ */
function rootOuter(d){ return d < 1.45 ? Math.sqrt(Math.max(0, 1 - Math.pow(1 - d / 1.45, 2))) : 1; }
function rootLRC(d){ return d < 1.3 ? 0 : 0.14 * (1 - smooth(1.3, 4.6, d)); } // lateral root cap thickness
function rootTissue(d){ return rootOuter(d) - rootLRC(d); }
const ROOT_BANDS = [0.07, 0.2, 0.34, 0.42, 0.56, 0.8, 1.0];
const ROOT_FILES = [ // [inner, outer, type, meristem cell length, final cell length]
  [0, 0.07, 'xylem', 0.3, 3.4], [0.07, 0.2, 'stele', 0.28, 3.0], [0.2, 0.34, 'stele', 0.26, 2.8],
  [0.34, 0.42, 'pericycle', 0.24, 1.7], [0.42, 0.56, 'endodermis', 0.22, 1.9],
  [0.56, 0.8, 'cortex', 0.24, 2.3], [0.8, 1.0, 'epidermis', 0.22, 2.7]
];
let _rootAnatomy = null;
function rootAnatomy(){
  if(_rootAnatomy) return _rootAnatomy;
  const rng = makeRng('root-anatomy-v1');
  const files = [];
  ROOT_FILES.forEach(([b0, b1, type, m, fin]) => {
    [-1, 1].forEach(side => {
      if(type === 'xylem' && side === -1) return; // centre file is shared
      const cells = []; let d = 1.42 + rng.range(0, m);
      let idx = 0;
      while(d < 26){
        const L = (d < 5.5 ? m : (d < 10.5 ? m * Math.pow(fin / m, (d - 5.5) / 5) : fin)) * rng.range(0.78, 1.22);
        cells.push({ d0: d, d1: d + L, hair: type === 'epidermis' && idx % 2 === 0 });
        d += L; idx++;
      }
      files.push({ b0: type === 'xylem' ? -b1 : side * b0, b1: side * b1, type, side, cells });
    });
  });
  // Columella: tiers of cells beneath the quiescent centre, each with
  // starch-filled amyloplasts (statoliths) settled on the lower side --
  // these are how the root senses gravity.
  const columella = [], tiers = [0.14, 0.38, 0.62, 0.86, 1.1, 1.3];
  for(let i = 0; i < tiers.length - 1; i++){
    const n = 4, cells = [];
    for(let j = 0; j < n; j++){
      const stat = [];
      for(let s = 0; s < 7; s++) stat.push({ u: rng.range(0.15, 0.85), v: rng.range(0.55, 0.92), r: rng.range(0.022, 0.034) });
      cells.push({ j, stat, drops: Array.from({ length: 4 + Math.floor(rng() * 5) }, () => ({ u: rng(), v: rng(), r: rng.range(0.018, 0.04) })) });
    }
    columella.push({ d0: tiers[i], d1: tiers[i + 1], cells });
  }
  const lrc = []; let d = 0.25;
  while(d < 4.8){ const L = rng.range(0.32, 0.46); lrc.push({ d0: d, d1: d + L, drops: Array.from({ length: 3 + Math.floor(rng() * 4) }, () => ({ u: rng(), r: rng.range(0.018, 0.035) })) }); d += L; }
  // Root hairs: tip-growing outgrowths of hair cells (trichoblasts) in the
  // maturation zone. Seen in one optical section they emerge every few tens
  // of µm along each flank, getting longer the further they are from the tip.
  const hairs = [];
  [-1, 1].forEach(side => {
    for(let d = 10.6 + rng.range(0, 0.4); d < 26; d += rng.range(0.32, 0.62)){
      hairs.push({ d, side, len: Math.min(5.4, (d - 10.5) * 0.85) * rng.range(0.55, 1.1), lean: rng.range(-0.3, 0.1), bend: rng.range(-0.18, 0.18), focus: rng() });
    }
  });
  _rootAnatomy = { files, columella, lrc, hairs };
  return _rootAnatomy;
}
function rootFrame(w, h, view){
  if(view === 'tip'){ const R = Math.min(0.3 * h, 0.14 * w); return { w, h, R, tx: 0.93 * w, ty: 0.5 * h }; }
  const R = Math.min(0.115 * h, 0.05 * w); return { w, h, R, tx: 0.955 * w, ty: 0.5 * h };
}
const rootPos = (F, d, rho) => ({ x: F.tx - d * F.R, y: F.ty + rho * F.R });
function rootOutlinePts(F){
  const top = [], bot = [], dMax = F.tx / F.R + 1;
  for(let i = 0; i <= 200; i++){ const d = dMax * Math.pow(i / 200, 1.6); top.push(rootPos(F, d, -rootOuter(d))); bot.push(rootPos(F, d, rootOuter(d))); }
  return top.concat(bot.reverse());
}
function rootCellQuad(F, f, c){ // a cell's outline, following the tapering tissue
  const pts = [], n = 6;
  for(let i = 0; i <= n; i++){ const d = c.d0 + (c.d1 - c.d0) * i / n; pts.push(rootPos(F, d, f.b0 * rootTissue(d))); }
  for(let i = n; i >= 0; i--){ const d = c.d0 + (c.d1 - c.d0) * i / n; pts.push(rootPos(F, d, f.b1 * rootTissue(d))); }
  return pts;
}
function rootVisible(F, d){ return F.tx - d * F.R > -F.R * 3; }

// Optical thickness for DIC; also returns each cell's nucleus for reuse.
function paintRootOPD(S, F, rng){
  const A = rootAnatomy(), x = S.ctx('opd'), R = F.R, sc = S.sc, dMax = F.tx / R + 3;
  const outline = rootOutlinePts(F);
  poly(x, outline, 0.16);
  line(x, outline, 0.12, 1.4 * sc, true);
  // Root hairs: long tubular outgrowths of epidermal cells in the maturation zone
  A.hairs.forEach(hr => {
    if(hr.d > dMax) return;
    const pts = [], n = 14;
    for(let i = 0; i <= n; i++){
      const u = i / n, along = hr.d + (hr.lean * u + hr.bend * u * u) * hr.len, out = 0.95 + u * hr.len;
      pts.push(rootPos(F, along, hr.side * out));
    }
    const k = hr.focus < 0.35 ? 0.45 : 1;              // some hairs lie above/below the focal plane
    line(x, pts, 0.16 * k, 0.08 * R);
    line(x, pts.slice(n - 3), 0.08 * k, 0.055 * R); // cytoplasm-rich growing tip
  });
  // Files of cells
  A.files.forEach(f => f.cells.forEach(c => {
    if(c.d0 > dMax) return;
    const dm = (c.d0 + c.d1) / 2, meri = 1 - smooth(4.5, 8.5, dm);
    const q = rootCellQuad(F, f, c);
    poly(x, q, 0.05 + 0.08 * meri);                  // dense cytoplasm near the tip, vacuolated further back
    line(x, q, 0.13, 1.15 * sc, true);               // cell walls
    if(dm < 12){
      const tw = (f.b1 - f.b0) * rootTissue(dm) * R, nr = Math.min(0.42 * Math.abs(tw), 0.075 * R) * (0.6 + 0.4 * meri);
      const p = rootPos(F, dm, (f.b0 + f.b1) / 2 * rootTissue(dm));
      ellS(x, p.x, p.y, nr, nr * 0.9, 0, 0.12, 1 * sc);
      ell(x, p.x, p.y, nr * 0.33, nr * 0.33, 0, 0.32);
    }
    if(f.type === 'xylem' && dm > 10.5){              // protoxylem: helical wall thickenings
      for(let d = c.d0 + 0.03; d < c.d1; d += 0.07){
        const a = rootPos(F, d, f.b0 * rootTissue(d)), b = rootPos(F, d + 0.05, f.b1 * rootTissue(d));
        seg(x, a.x, a.y, b.x, b.y, 0.22, 1.1 * sc);
      }
    }
  }));
  // Root cap: lateral root cap layer + columella with statoliths
  A.lrc.forEach(c => [-1, 1].forEach(side => {
    const pts = [];
    for(let i = 0; i <= 6; i++){ const d = c.d0 + (c.d1 - c.d0) * i / 6; pts.push(rootPos(F, d, side * rootOuter(d))); }
    for(let i = 6; i >= 0; i--){ const d = c.d0 + (c.d1 - c.d0) * i / 6; pts.push(rootPos(F, d, side * (d < 1.3 ? 0.62 * rootOuter(d) : rootTissue(d)))); }
    poly(x, pts, 0.05); line(x, pts, 0.12, 1.1 * sc, true);
  }));
  A.columella.forEach(t => t.cells.forEach(cell => {
    const w0 = -0.62 + cell.j * 0.31, w1 = w0 + 0.31;
    const pts = [];
    for(let i = 0; i <= 4; i++){ const d = t.d0 + (t.d1 - t.d0) * i / 4; pts.push(rootPos(F, d, w0 * rootOuter(d))); }
    for(let i = 4; i >= 0; i--){ const d = t.d0 + (t.d1 - t.d0) * i / 4; pts.push(rootPos(F, d, w1 * rootOuter(d))); }
    poly(x, pts, 0.05); line(x, pts, 0.12, 1.1 * sc, true);
    cell.stat.forEach(s => { const d = t.d0 + (t.d1 - t.d0) * s.u, p = rootPos(F, d, (w0 + (w1 - w0) * s.v) * rootOuter(d)); ell(x, p.x, p.y, s.r * R, s.r * R, 0, 0.3); });
  }));
  // Quiescent centre: a few small, rarely dividing cells
  for(let j = -1; j <= 1; j += 2){ const p = rootPos(F, 1.36, j * 0.05); ellS(x, p.x, p.y, 0.06 * R, 0.05 * R, 0, 0.14, 1 * sc); }
}

const RootDIC = {
  umPerR: 65, // Arabidopsis primary root is ~130 µm across
  frame: (w, h) => rootFrame(w, h, 'whole'),
  paint(S, F, rng){ paintRootOPD(S, F, rng); },
  render(S, rng){ return renderDIC(S, rng, { gain: 2.0 }); },
  anchors(F, w, h){
    const R = F.R, A = (d, rho, rd, rr) => { const p = rootPos(F, d, rho); return { x: p.x / w, y: p.y / h, rx: rd * R / w, ry: rr * R / h }; };
    return {
      'Root cap': A(0.65, 0, 0.75, 0.75),
      'Meristem': A(3.2, 0, 1.8, 0.95),
      'Elongation': A(8.2, 0, 2.2, 1),
      'Maturation': A(15.5, -2.2, 3, 1.5),
      'Vascular': A(13.5, 0, 2.8, 0.32)
    };
  }
};

const RootBODIPY = {
  umPerR: 65,
  frame: (w, h) => rootFrame(w, h, 'tip'),
  paint(S, F){
    const A = rootAnatomy(), R = F.R, sc = S.sc, dMax = F.tx / R + 3, rng = makeRng('root-bodipy-focus');
    const y = S.ctx('lipid'), yB = S.ctx('lipidBlur'), b = S.ctx('dapi'), bB = S.ctx('dapiBlur'), wl = S.ctx('wall');
    // Confocal-style optical section: only part of the tissue is in focus.
    const drop = (q, r, v) => { const z = rng(); if(z < 0.55){ ell(y, q.x, q.y, r, r, 0, v * 0.7); ell(y, q.x - r * 0.15, q.y - r * 0.15, r * 0.5, r * 0.5, 0, v * 0.3); } else ell(yB, q.x, q.y, r * 1.5, r * 1.5, 0, v * (z < 0.8 ? 0.4 : 0.22)); };
    const nucleus = (p, r, sq, v) => {
      const ctx = rng() < 0.72 ? b : bB;
      ell(ctx, p.x, p.y, r, r * sq, 0, v * 0.5);
      for(let i = 0; i < 6; i++){ const a = rng() * 6.283, dd = rng() * 0.65 * r; ell(ctx, p.x + Math.cos(a) * dd, p.y + Math.sin(a) * dd * sq, r * 0.2, r * 0.2, 0, v * 0.3); } // chromatin
    };
    line(wl, rootOutlinePts(F), 0.5, 1.4 * sc, true);
    A.files.forEach(f => f.cells.forEach(c => {
      if(c.d0 > dMax) return;
      line(wl, rootCellQuad(F, f, c), 0.35, 1.1 * sc, true);
      const dm = (c.d0 + c.d1) / 2, tw = (f.b1 - f.b0) * rootTissue(dm) * R;
      const nr = Math.min(0.4 * Math.abs(tw), 0.075 * R) * rng.range(0.82, 1.08), p = rootPos(F, dm + rng.range(-0.04, 0.04), (f.b0 + f.b1) / 2 * rootTissue(dm));
      nucleus(p, nr, rng.range(0.8, 0.95), rng.range(0.7, 1.05));
      if(rng() < 0.3){ const q = rootPos(F, c.d0 + (c.d1 - c.d0) * rng(), (f.b0 + (f.b1 - f.b0) * rng()) * rootTissue(dm)); drop(q, 0.02 * R, 0.6); }
    }));
    // Root-cap cells are rich in lipid droplets
    A.lrc.forEach(c => [-1, 1].forEach(side => {
      const dm = (c.d0 + c.d1) / 2, inner = dm < 1.3 ? 0.62 * rootOuter(dm) : rootTissue(dm), mid = (inner + rootOuter(dm)) / 2;
      nucleus(rootPos(F, dm, side * mid), 0.05 * R, 0.7, 0.8);
      c.drops.forEach(dp => drop(rootPos(F, c.d0 + (c.d1 - c.d0) * dp.u, side * (inner + (rootOuter(dm) - inner) * (0.2 + 0.6 * rng()))), dp.r * R, 0.8));
    }));
    A.columella.forEach(t => t.cells.forEach(cell => {
      const w0 = -0.62 + cell.j * 0.31;
      cell.drops.forEach(dp => { const d = t.d0 + (t.d1 - t.d0) * dp.u; drop(rootPos(F, d, (w0 + 0.31 * dp.v) * rootOuter(d)), dp.r * R, 0.75); });
      const dm = (t.d0 + t.d1) / 2; nucleus(rootPos(F, dm, (w0 + 0.155) * rootOuter(dm)), 0.05 * R, 0.9, 0.85);
    }));
  },
  render(S, rng){
    return renderFluor(S, rng, [
      { name: 'lipid', color: [0.72, 1.0, 0.3], gain: 1.2, halo: 0.4, haloR: 6 },
      { name: 'lipidBlur', color: [0.72, 1.0, 0.3], gain: 1.0, sharp: 3.5, halo: 0.3, haloR: 9 },
      { name: 'dapi', color: [0.32, 0.5, 1.0], gain: 1.0, halo: 0.35, haloR: 7 },
      { name: 'dapiBlur', color: [0.32, 0.5, 1.0], gain: 0.9, sharp: 3.5, halo: 0.3, haloR: 9 },
      { name: 'wall', color: [0.16, 0.18, 0.24], gain: 1, halo: 0.15 }
    ]);
  },
  anchors(F, w, h){
    const R = F.R, l = rootPos(F, 0.8, 0), n = rootPos(F, 3.4, 0.3);
    return {
      'Lipid droplets': { x: l.x / w, y: l.y / h, rx: 0.8 * R / w, ry: 0.75 * R / h },
      'Nuclei': { x: n.x / w, y: n.y / h, rx: 1.2 * R / w, ry: 0.5 * R / h }
    };
  }
};

/* Root GFP, 63x: a surface view of epidermal cells. Propidium iodide (red)
   outlines every cell wall; a GFP-tagged protein shows as bright puncta. */
let _epiLayout = null;
function epidermisLayout(){
  if(_epiLayout) return _epiLayout;
  const rng = makeRng('root-epidermis-v1'), files = [];
  let y = -0.06;
  while(y < 1.06){
    const fh = rng.range(0.16, 0.21), cells = [];
    let x = -rng.range(0, 0.3);
    while(x < 1.05){
      const L = rng.range(0.22, 0.38);
      const nP = rng.range(14, 28) | 0, puncta = [];
      for(let i = 0; i < nP; i++) puncta.push({ u: rng.range(0.04, 0.96), v: rng.range(0.1, 0.9), r: rng.range(0.0018, 0.0042), b: rng.range(0.5, 1) });
      cells.push({ x0: x, x1: x + L, puncta });
      x += L;
    }
    files.push({ y0: y, y1: y + fh, cells });
    y += fh;
  }
  // The labelled cell gets a dense burst of signal
  const hero = files[2].cells.find(c => c.x0 > 0.3 && c.x1 < 0.8) || files[2].cells[1];
  for(let i = 0; i < 40; i++) hero.puncta.push({ u: 0.15 + 0.7 * rng(), v: 0.15 + 0.7 * rng(), r: rng.range(0.002, 0.0045), b: rng.range(0.7, 1) });
  _epiLayout = { files, hero, plain: files[4] ? files[4].cells.find(c => c.x0 > 0.45 && c.x1 < 0.95) || files[4].cells[1] : files[1].cells[1], heroFile: 2 };
  return _epiLayout;
}
const bendY = (x, y) => y + 0.04 * Math.sin(x * 3.1 + 0.6); // the root curves gently across the field
const RootGFP = {
  frame: (w, h) => ({ w, h, k: 1, rot: 0 }),
  umPerPx(w, h){ return 20 / (0.185 * h); }, // an epidermal cell file is ~20 µm wide
  paint(S, F, rng){
    const { w, h } = F, L = epidermisLayout(), pi = S.ctx('pi'), g = S.ctx('gfp'), sc = S.sc;
    const P = (x, y) => ({ x: x * w, y: bendY(x, y) * h });
    L.files.forEach(f => f.cells.forEach(c => {
      const pts = [];
      for(let i = 0; i <= 8; i++) pts.push(P(c.x0 + (c.x1 - c.x0) * i / 8, f.y0));
      for(let i = 8; i >= 0; i--) pts.push(P(c.x0 + (c.x1 - c.x0) * i / 8, f.y1));
      // Propidium iodide stains walls unevenly; draw the outline in short runs
      for(let i = 0; i + 1 < pts.length; i++) seg(pi, pts[i].x, pts[i].y, pts[i + 1].x, pts[i + 1].y, rng.range(0.55, 0.85), 1.7 * sc);
      // Transgene expression varies from cell to cell (a real mosaic look)
      const lvl = rng.range(0.45, 1.15);
      poly(g, pts, 0.025 * lvl);                                  // diffuse cytosolic GFP
      line(g, pts, 0.045 * lvl, 7 * sc, true);                    // thin cortical cytoplasm along the walls
      c.puncta.forEach(p => {
        const q = P(c.x0 + (c.x1 - c.x0) * p.u, f.y0 + (f.y1 - f.y0) * p.v), r = p.r * Math.min(w, h * 1.6), z = rng();
        if(z < 0.65) ell(g, q.x, q.y, r, r, 0, p.b * lvl);
        else ell(S.ctx('gfpBlur'), q.x, q.y, r * 1.6, r * 1.6, 0, p.b * lvl * 0.5); // slightly out of the focal plane
      });
    }));
  },
  render(S, rng){
    return renderFluor(S, rng, [
      { name: 'gfp', color: [0.25, 1.0, 0.45], gain: 1.2, halo: 0.5, haloR: 6 },
      { name: 'gfpBlur', color: [0.25, 1.0, 0.45], gain: 1.0, sharp: 3, halo: 0.3, haloR: 8 },
      { name: 'pi', color: [0.95, 0.08, 0.4], gain: 0.55, halo: 0.25, haloR: 5 }
    ]);
  },
  anchors(F, w, h){
    const L = epidermisLayout(), f = L.files[L.heroFile], c = L.hero, f4 = L.files[4] || L.files[1], p = L.plain;
    const cx = (c.x0 + c.x1) / 2, cy = bendY(cx, (f.y0 + f.y1) / 2);
    const px = (p.x0 + p.x1) / 2, py = bendY(px, (f4.y0 + f4.y1) / 2);
    return {
      'GFP signal': { x: cx, y: cy, rx: (c.x1 - c.x0) * 0.45, ry: (f.y1 - f.y0) * 0.45 },
      'Root cells': { x: px, y: py, rx: (p.x1 - p.x0) * 0.5, ry: (f4.y1 - f4.y0) * 0.5 }
    };
  }
};

/* Root TEM: one cortical cell -- walls, a huge pale central vacuole, a thin
   layer of cytoplasm with mitochondria, amyloplasts and the nucleus. */
function superPts(cx, cy, ax, ay, n, rng, wob){
  const pts = [], ph = rng ? rng() * 6.28 : 0;
  for(let i = 0; i < 160; i++){
    const a = i / 160 * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
    const m = 1 + (wob || 0) * Math.sin(a * 3 + ph);
    pts.push({ x: cx + Math.sign(c) * Math.pow(Math.abs(c), 2 / n) * ax * m, y: cy + Math.sign(s) * Math.pow(Math.abs(s), 2 / n) * ay * m });
  }
  return pts;
}
function rootTEMLayout(w, h){
  const m = Math.min(w, h);
  return { cx: 0.5 * w, cy: 0.5 * h, ax: 0.42 * w, ay: 0.4 * h, tw: 0.022 * m, cyto: 0.068 * m,
    nuc: { x: 0.24 * w, y: 0.6 * h, rx: 0.1 * w, ry: 0.15 * h }, mito: { x: 0.72 * w, y: 0.845 * h } };
}
const RootTEM = {
  frame: (w, h) => ({ w, h, k: 1, rot: 0 }),
  umPerPx(w, h){ return 22 / (0.84 * w); }, // a cortical cell ~22 µm across
  paint(S, F, rng){
    const { w, h } = F, L = rootTEMLayout(w, h), em = S.ctx('em'), luc = S.ctx('lucent'), sc = S.sc;
    const { cx, cy, ax, ay, tw, cyto } = L;
    // neighbouring cells: their cytoplasm along the walls, then their vacuoles
    em.globalAlpha = 0.18; em.fillRect(0, 0, w, h);
    luc.globalAlpha = 0.85; luc.beginPath(); luc.rect(0, 0, w, h);
    addPts(luc, superPts(cx, cy, ax + tw + cyto * 0.9, ay + tw + cyto * 0.9, 7), true); luc.fill('evenodd');
    [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([sx, sy]) => { // walls continuing to neighbours
      const p = { x: cx + sx * ax * 0.93, y: cy + sy * ay * 0.93 };
      seg(em, p.x, p.y, p.x + sx * w * 0.2, p.y + sy * h * 0.12, 0.26, tw);
    });
    const wall = superPts(cx, cy, ax, ay, 7);
    line(em, wall, 0.24, tw, true);                                        // primary cell wall
    line(em, wall, 0.3, 1.4 * sc, true);                                   // middle lamella
    for(let i = 0; i < 22; i++){                                           // plasmodesmata crossing the wall
      const p = wall[(i * 7 + 3) % wall.length], nx = p.x - cx, ny = p.y - cy, l = Math.hypot(nx, ny);
      seg(em, p.x - nx / l * tw * 0.6, p.y - ny / l * tw * 0.6, p.x + nx / l * tw * 0.6, p.y + ny / l * tw * 0.6, 0.35, 1.2 * sc);
    }
    const pm = superPts(cx, cy, ax - tw * 0.62, ay - tw * 0.62, 7);
    line(em, pm, 0.42, 1.2 * sc, true);                                    // plasma membrane
    // cytoplasm: everything inside the membrane, minus the vacuole
    const inner = superPts(cx + 0.02 * w, cy - 0.01 * h, ax - tw - cyto, ay - tw - cyto, 5, rng, 0.03);
    em.globalAlpha = 0.2; em.beginPath(); addPts(em, pm, true); addPts(em, inner, true); em.fill('evenodd');
    const N = L.nuc;
    const inPocket = (x, y) => Math.pow((x - N.x) / (N.rx * 1.25), 2) + Math.pow((y - N.y) / (N.ry * 1.25), 2) < 1;
    const inCyto = (x, y) => {
      if(inPocket(x, y)) return true;
      const ex = Math.abs(x - cx) / (ax - tw * 0.7), ey = Math.abs(y - cy) / (ay - tw * 0.7);
      const ix = Math.abs(x - cx - 0.02 * w) / (ax - tw - cyto), iy = Math.abs(y - cy + 0.01 * h) / (ay - tw - cyto);
      return Math.pow(ex, 7) + Math.pow(ey, 7) < 1 && Math.pow(ix, 5) + Math.pow(iy, 5) > 1;
    };
    speckle(S, rng, inCyto, Math.round(w * h * 0.06 / (sc * sc)), 0, 0, w, h, 0.12, 0.26); // ribosomes
    // vacuole (electron-lucent) bounded by the tonoplast, minus the pocket
    // of cytoplasm that holds the nucleus
    const pocket = blobPts(rng, N.x, N.y, N.rx * 1.25, N.ry * 1.25, 0.2, 0.02, 14);
    luc.globalAlpha = 0.75; luc.beginPath(); addPts(luc, inner, true); addPts(luc, pocket, true); luc.fill('evenodd');
    em.globalAlpha = 0.2; em.beginPath(); tracePts(em, pocket, true); em.fill();
    line(em, inner, 0.36, 1.3 * sc, true);
    line(em, pocket, 0.3, 1.2 * sc, true);
    for(let i = 0; i < 18; i++) ell(em, rng.range(cx - ax * 0.5, cx + ax * 0.6), rng.range(cy - ay * 0.5, cy + ay * 0.5), rng.range(2, 6) * sc, rng.range(1, 3) * sc, rng() * 3, 0.06); // faint flocculent contents
    // nucleus pushed against one side, bulging into the vacuole
    ell(em, N.x, N.y, N.rx, N.ry, 0.2, 0.14);
    ellS(em, N.x, N.y, N.rx, N.ry, 0.2, 0.42, 1.3 * sc);
    ellS(em, N.x, N.y, N.rx - 2.4 * sc, N.ry - 2.4 * sc, 0.2, 0.34, 1.1 * sc);
    for(let i = 0; i < 26; i++){ const a = rng() * 6.283, d = rng() < 0.6 ? rng.range(0.82, 0.95) : rng.range(0.1, 0.8); ell(em, N.x + Math.cos(a) * d * N.rx, N.y + Math.sin(a) * d * N.ry, rng.range(0.012, 0.03) * w, rng.range(0.008, 0.02) * h, a, 0.22); } // heterochromatin
    ell(em, N.x + 0.02 * w, N.y - 0.02 * h, 0.035 * w, 0.045 * h, 0, 0.62); // nucleolus
    // ER and a Golgi stack near the nucleus
    for(let i = 0; i < 4; i++) line(em, Array.from({ length: 12 }, (_, j) => ({ x: N.x + N.rx * 1.05 + j * 0.008 * w, y: N.y - N.ry * 0.6 + i * 0.022 * h + Math.sin(j * 0.8 + i) * 0.006 * h })), 0.3, 1.2 * sc);
    for(let i = 0; i < 5; i++){ const gy = N.y + N.ry * 1.15 + i * 0.012 * h; line(em, Array.from({ length: 9 }, (_, j) => ({ x: N.x - 0.04 * w + j * 0.011 * w, y: gy + Math.pow(j - 4, 2) * 0.0012 * h })), 0.34, 1.6 * sc); }
    // amyloplasts with pale starch grains
    // (all organelles sit in the thin band of cytoplasm around the vacuole)
    [[0.62, 0.148, 0.05], [0.36, 0.145, -0.04], [0.89, 0.62, 1.52]].forEach(([u, v, rot]) => {
      const px = u * w, py = v * h, rx = 0.03 * w, ry = 0.022 * h;
      ell(em, px, py, rx, ry, rot, 0.3); ellS(em, px, py, rx, ry, rot, 0.4, 1.2 * sc);
      for(let k = 0; k < 3; k++){ const o = (k - 1) * 0.6 * rx; ell(luc, px + Math.cos(rot) * o, py + Math.sin(rot) * o, 0.3 * rx, 0.55 * ry, rot, 0.9); }
    });
    // mitochondria in the cytoplasm, with the labelled group in one corner
    const M = L.mito, mm = Math.min(w, h);
    drawMito(S, rng, M.x, M.y, 0.045 * mm, 0.02 * mm, 0.1);
    drawMito(S, rng, M.x + 0.075 * w, M.y + 0.004 * h, 0.04 * mm, 0.019 * mm, -0.08);
    drawMito(S, rng, M.x - 0.075 * w, M.y + 0.006 * h, 0.036 * mm, 0.018 * mm, 0.06);
    [[0.11, 0.3, 1.5], [0.5, 0.15, 0.05], [0.89, 0.4, 1.6], [0.42, 0.85, -0.05]].forEach(([u, v, r]) => drawMito(S, rng, u * w, v * h, 0.035 * mm, 0.017 * mm, r));
  },
  render(S, rng){ return renderEM(S, rng, { base: 0.8 }); },
  anchors(F, w, h){
    const L = rootTEMLayout(w, h);
    return {
      'Cell wall': { x: 0.5, y: (L.cy - L.ay) / h, rx: 0.12, ry: L.tw * 1.6 / h },
      'Vacuole': { x: 0.6, y: 0.45, rx: 0.2, ry: 0.22 },
      'Mitochondria': { x: (L.mito.x + 0.0 * w) / w, y: (L.mito.y - 0.015 * h) / h, rx: 0.08, ry: 0.07 }
    };
  }
};

/* ============================================================
   PUBLIC API
   ============================================================ */
const SCENES = {
  worm: { dic: WormDIC, gfp: WormGFP, bodipy: WormBODIPY, em: WormTEM },
  plant: { dic: RootDIC, gfp: RootGFP, bodipy: RootBODIPY, em: RootTEM }
};
function sceneFor(orgType, mod){ return (SCENES[orgType] || {})[mod] || null; }
function umPerPx(scene, F, w, h){
  if(scene.umPerPx) return scene.umPerPx(w, h);
  if(scene.umPerUnit) return scene.umPerUnit / F.k;
  if(scene.umPerR) return scene.umPerR / F.R;
  return null;
}

// Deeper zoom tiers (tissue -> DNA) register their scenes from
// microscopy-tiers.js: TIERS[tierId][orgType][mod], where orgType may be
// 'any' and mod may be '*' (a tier imaged by one fixed technique).
const TIERS = {};
function tierScene(orgType, mod, tierId){
  const t = TIERS[tierId]; if(!t) return null;
  const o = t[orgType] || t.any; if(!o) return null;
  return o[mod] || o['*'] || null;
}
function renderScene(ctx, W, H, scene, key){
  const s = Math.min(1, 1600 / W), w = Math.max(32, Math.round(W * s)), h = Math.max(24, Math.round(H * s));
  const S = new Specimen(w, h, Math.max(0.5, w / 1400));
  const F = scene.frame(w, h);
  scene.paint(S, F, makeRng('paint:' + key));
  const img = scene.render(S, makeRng('noise:' + key));
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  c.getContext('2d').putImageData(img, 0, 0);
  ctx.save(); ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(c, 0, 0, W, H); ctx.restore();
}

window.Microscopy = {
  has(orgType, mod){ return !!sceneFor(orgType, mod); },
  // Draws the scene into ctx at W x H. Internally rendered at most ~1600 px
  // wide (then smoothly upscaled) so it stays fast on large or hi-dpi screens.
  render(ctx, W, H, orgType, mod){
    const scene = sceneFor(orgType, mod); if(!scene) return false;
    renderScene(ctx, W, H, scene, orgType + ':' + mod);
    return true;
  },
  // Whole-organism scenes defined in another file (see microscopy-fly.js)
  registerScene(orgType, mod, scene){ (SCENES[orgType] = SCENES[orgType] || {})[mod] = scene; },
  registerTier(tierId, orgType, mod, scene){
    ((TIERS[tierId] = TIERS[tierId] || {})[orgType] = TIERS[tierId][orgType] || {})[mod] = scene;
  },
  renderTier(ctx, W, H, orgType, mod, tierId){
    const scene = tierScene(orgType, mod, tierId); if(!scene) return false;
    renderScene(ctx, W, H, scene, tierId + ':' + orgType + ':' + mod);
    return true;
  },
  tierAnchors(orgType, mod, tierId, W, H){
    const scene = tierScene(orgType, mod, tierId); if(!scene || !scene.anchors) return null;
    return scene.anchors(scene.frame(W, H), W, H);
  },
  tierUmPerPx(orgType, mod, tierId, W, H){
    const scene = tierScene(orgType, mod, tierId); if(!scene || !scene.umPerPx) return null;
    return scene.umPerPx(W, H);
  },
  // Name of the technique a tier is always shown with (null = same as the image)
  tierTechnique(orgType, mod, tierId){
    const scene = tierScene(orgType, mod, tierId); return scene ? (scene.technique || null) : null;
  },
  // Building blocks shared with microscopy-tiers.js
  _lib: { Specimen, makeRng, gaussBlur, lowFreq, clamp01, smooth, ell, ellS, poly, line, seg, blobPts,
    tracePts, addPts, renderDIC, dicIntensity, renderFluor, renderEM, drawMito, speckle, vignette, to255 },
  // Where each labelled structure is, as fractions of the image (x, y, rx, ry).
  anchors(orgType, mod, W, H){
    const scene = sceneFor(orgType, mod); if(!scene || !scene.anchors) return null;
    return scene.anchors(scene.frame(W, H), W, H);
  },
  // Micrometres per (CSS) pixel at 100% zoom, for the scale bar.
  umPerPx(orgType, mod, W, H){
    const scene = sceneFor(orgType, mod); if(!scene) return null;
    return umPerPx(scene, scene.frame(W, H), W, H);
  },
  makeRng
};
})();
