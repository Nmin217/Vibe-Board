/* ============================================================
   FRUIT FLY MICROSCOPY — four images and their zoom levels

     brain   confocal: neuropil (magenta), mushroom bodies (green), nuclei (blue)
     sem     scanning electron microscopy of the head and compound eye
     embryo  Even-skipped stripes (red) over all nuclei (blue)
     em      transmission electron microscopy of a brain section

   Same approach as microscopy.js: build a specimen, then image it the way
   the instrument would. All sizes are in real µm, so the scale bar is true.
   Organelle / nucleus / DNA levels reuse the shared animal scenes.
   ============================================================ */
(function(){
'use strict';
if(typeof Microscopy === 'undefined') return;
const { makeRng, gaussBlur, lowFreq, clamp01, smooth, ell, ellS, poly, line, seg, blobPts,
  renderFluor, renderEM, drawMito, speckle, vignette, to255, drawNucleusEM, chromatid, umFrame, umPerPx, at, DAPI } = Microscopy._lib;
const TAU = Math.PI * 2;

// Frame that fits a wide x tall µm area inside the viewer, centred
const fitFrame = (wUm, hUm) => (w, h) => ({ w, h, ppu: Math.min(w / wUm, h / hUm) });
const fitUmPerPx = (wUm, hUm) => (W, H) => 1 / Math.min(W / wUm, H / hUm);
const P = (F, x, y) => ({ x: F.w / 2 + x * F.ppu, y: F.h / 2 + y * F.ppu }); // µm from the centre
const anchor = (F, x, y, rx, ry) => { const p = P(F, x, y); return at(F, p.x, p.y, rx, ry); };

// Jittered-grid cell map: which cell each pixel is in, and how far (px) from its edge
function cellMap(w, h, cs, rng, jit){
  const rh = cs * 0.866, nr = Math.ceil(h / rh) + 4, nc = Math.ceil(w / cs) + 4, sx = new Float32Array(nr * nc), sy = new Float32Array(nr * nc);
  for(let r = 0; r < nr; r++) for(let c = 0; c < nc; c++){ const i = r * nc + c; sx[i] = (c - 1.5 + (r & 1 ? 0.5 : 0)) * cs + rng.range(-jit, jit) * cs; sy[i] = (r - 1.5) * rh + rng.range(-jit, jit) * cs; }
  const lab = new Int32Array(w * h), edge = new Float32Array(w * h);
  for(let y = 0; y < h; y++){
    const r0 = Math.round(y / rh + 1.5);
    for(let x = 0; x < w; x++){
      let d1 = 1e18, d2 = 1e18, a = 0, b = 0;
      for(let r = Math.max(0, r0 - 2); r <= Math.min(nr - 1, r0 + 2); r++){
        const c0 = Math.round(x / cs + 1.5 - (r & 1 ? 0.5 : 0));
        for(let c = Math.max(0, c0 - 1); c <= Math.min(nc - 1, c0 + 1); c++){
          const i = r * nc + c, dx = x - sx[i], dy = y - sy[i], d = dx * dx + dy * dy;
          if(d < d1){ d2 = d1; b = a; d1 = d; a = i; } else if(d < d2){ d2 = d; b = i; }
        }
      }
      const k = y * w + x; lab[k] = a; edge[k] = (d2 - d1) / (2 * Math.hypot(sx[b] - sx[a], sy[b] - sy[a]) + 1e-6);
    }
  }
  return { lab, edge, sx, sy, n: nr * nc };
}
function noiseField(w, h, rng, sigma){
  const f = new Float32Array(w * h); for(let i = 0; i < f.length; i++) f[i] = rng.gauss();
  const b = gaussBlur(f, w, h, sigma); let s = 0; for(let i = 0; i < b.length; i += 7) s += b[i] * b[i];
  const k = 1 / Math.sqrt(s / (b.length / 7) + 1e-12); for(let i = 0; i < b.length; i++) b[i] *= k; // unit variance
  return b;
}

/* ============================================================
   BRAIN OUTLINE shared by the confocal and TEM overviews (front view, µm)
   ============================================================ */
function drawBrainShapes(x, F, S, v){ // neuropil areas
  const rng = makeRng('fly-brain-outline'), k = F.ppu;
  const b = (cx, cy, rx, ry, rot, wob, val) => { const p = P(F, cx, cy); poly(x, blobPts(rng, p.x, p.y, rx * k, ry * k, rot || 0, wob == null ? 0.03 : wob, 20), val || v); };
  [1, -1].forEach(s => {
    b(s * 62, -28, 82, 82, 0, 0.04);                    // central brain, one half
    b(s * 112, -4, 44, 58, s * 0.2);                    // side of the protocerebrum
    b(s * 44, 48, 34, 31, 0, 0.03);                     // antennal lobe
    b(s * 34, 92, 48, 27, s * 0.12);                    // subesophageal zone
    // lobula complex and medulla: crescents wrapping round it
    const arc = (r0, r1, a0, a1, cx, cy, sy) => { const pts = []; for(let i = 0; i <= 40; i++){ const a = a0 + (a1 - a0) * i / 40; pts.push(P(F, s * (cx + Math.cos(a) * r1), cy + Math.sin(a) * r1 * sy)); } for(let i = 40; i >= 0; i--){ const a = a0 + (a1 - a0) * i / 40; pts.push(P(F, s * (cx + Math.cos(a) * r0), cy + Math.sin(a) * r0 * sy)); } poly(x, pts, v); };
    arc(22, 56, -1.35, 1.35, 144, -6, 1.45);            // lobula + lobula plate
    arc(68, 116, -1.12, 1.12, 142, -6, 1.12);           // medulla
  });
}
function brainGaps(x, F){ // food-pipe hole, midline and the tracts between areas
  const k = F.ppu, p = (a, b) => P(F, a, b);
  const o = p(0, 58); ell(x, o.x, o.y, 11 * k, 17 * k, 0, 1);
  line(x, [p(0, -112), p(0, -84), p(0, -66)], 0.9, 5 * k);
  [1, -1].forEach(s => {
    line(x, Array.from({ length: 24 }, (_, i) => { const a = i / 23 * TAU; return p(s * 44 + Math.cos(a) * 36, 48 + Math.sin(a) * 33); }), 0.55, 3 * k, true); // round the antennal lobe
    line(x, [p(s * 8, 74), p(s * 44, 80), p(s * 86, 72)], 0.6, 3.5 * k);
    line(x, [p(s * 58, 10), p(s * 60, -22)], 0.35, 4 * k);
    line(x, [p(s * 20, 8), p(s * 60, 14), p(s * 110, 26)], 0.35, 3 * k);
    line(x, [p(s * 96, -70), p(s * 104, -30), p(s * 98, 30)], 0.4, 3 * k);
  });
}
// Cell bodies: a rind hugging the neuropil. Returns [{x, y, r}] in px.
function cortexCells(S, F, mask, spacingUm, rUm){
  const { w, h, ppu } = F, rng = makeRng('fly-cortex');
  const near = gaussBlur(mask, w, h, 7.5 * ppu), out = [];
  const st = spacingUm * ppu;
  for(let y = 0; y < h; y += st) for(let x = 0; x < w; x += st){
    const px = x + rng.range(-0.45, 0.45) * st, py = y + rng.range(-0.45, 0.45) * st, i = (Math.min(h - 1, Math.max(0, py | 0))) * w + Math.min(w - 1, Math.max(0, px | 0));
    if(mask[i] < 0.06 && near[i] > 0.05 + 0.03 * rng()) out.push({ x: px, y: py, r: rUm * ppu * rng.range(0.8, 1.15), v: rng() });
  }
  return out;
}
const brainFrame = fitFrame(590, 312), brainUm = fitUmPerPx(590, 312);

/* ---------------- 1. confocal: whole brain ---------------- */
function mushroomShapes(F){
  const p = (s, a, b) => P(F, s * a, b);
  return [1, -1].map(s => ({
    vert: [p(s, 58, 2), p(s, 60, -28), p(s, 58, -62), p(s, 51, -94)],
    beta: [p(s, 58, -1), p(s, 40, -4), p(s, 22, -5), p(s, 7, -4)],
    gamma: [p(s, 62, 8), p(s, 44, 9), p(s, 26, 6), p(s, 12, 5)],
    heel: p(s, 64, 2)
  }));
}
Microscopy.registerScene('fly', 'brain', {
  frame: brainFrame, umPerPx: brainUm,
  lobes(S, F, rng){
    const { ppu } = F;
    // mushroom bodies in green
    const g = S.ctx('gfp'), gb = S.ctx('gfpBlur');
    mushroomShapes(F).forEach(B => {
      const wide = (pts, ws, v) => { const cv = []; for(let i = 0; i < pts.length - 1; i++) for(let t = 0; t < 1; t += 0.04) cv.push({ x: pts[i].x + (pts[i + 1].x - pts[i].x) * t, y: pts[i].y + (pts[i + 1].y - pts[i].y) * t }); cv.forEach((q, i) => { const u = i / cv.length; ell(g, q.x, q.y, ws(u) * ppu, ws(u) * ppu, 0, v); }); };
      wide(B.vert, u => 7 + 3.5 * Math.sin(Math.PI * Math.min(1, u * 0.95 + 0.1)), 0.02); wide(B.beta, u => 5 + 2 * u, 0.022); wide(B.gamma, u => 6.5 + 1.2 * Math.sin(u * 14), 0.012);
      for(let k = 0; k < 260; k++){ const L = [B.vert, B.beta, B.gamma][k % 3], t = rng() * (L.length - 1), i = Math.floor(t), a = L[i], b = L[i + 1], f = t - i; ell(g, a.x + (b.x - a.x) * f + rng.gauss() * 4 * ppu, a.y + (b.y - a.y) * f + rng.gauss() * 4 * ppu, 0.9 * ppu, 0.9 * ppu, 0, 0.09); }
      ell(gb, B.heel.x, B.heel.y, 11 * ppu, 10 * ppu, 0, 0.3); // the stalk, running away behind it
    });
  },
  paint(S, F, rng){
    const { w, h, ppu } = F, n = w * h, R = S.raw('nc82');
    drawBrainShapes(S.ctx('shape'), F, S, 0.5); brainGaps(S.ctx('gap'), F);
    const m0 = S.field('shape'), M = new Float32Array(n); for(let i = 0; i < n; i++) M[i] = m0[i] > 0.25 ? 1 : 0;
    const mask = gaussBlur(M, w, h, 1.6 * ppu), gap = gaussBlur(S.field('gap'), w, h, 2 * ppu);
    const t1 = noiseField(w, h, rng, 1.1 * ppu), t2 = noiseField(w, h, rng, 5 * ppu), t3 = noiseField(w, h, rng, 16 * ppu);
    this.lobes(S, F, rng); const lobe = gaussBlur(S.field('gfp'), w, h, 1.5 * ppu);
    for(let i = 0; i < n; i++) R[i] = Math.max(0, mask[i] * (1 - 0.85 * clamp01(lobe[i] * 3)) * (0.27 + 0.045 * t1[i] + 0.05 * t2[i] + 0.04 * t3[i]) * (1 - 0.85 * clamp01(gap[i])));
    const y = S.ctx('nc82');
    [1, -1].forEach(s => {
      // medulla layers + columns
      for(let j = 0; j < 8; j++){ const r = 71 + j * 6; line(y, Array.from({ length: 50 }, (_, i) => { const a = -1.06 + i * 2.12 / 49; return P(F, s * (142 + Math.cos(a) * r), -6 + Math.sin(a) * r * 1.12); }), j % 3 === 1 ? 0.2 : 0.08, 2.6 * ppu); }
      for(let i = 0; i < 46; i++){ const a = -1.06 + i * 2.12 / 45, c = Math.cos(a), q = Math.sin(a) * 1.12, u = P(F, s * (142 + c * 70), -6 + q * 70), v = P(F, s * (142 + c * 114), -6 + q * 114); seg(y, u.x, u.y, v.x, v.y, 0.06, 1.3 * ppu); }
      // glomeruli of the antennal lobe
      for(let i = 0; i < 34; i++){ const d = Math.sqrt((i + 0.5) / 34) * 27, a = i * 2.39996, q = P(F, s * 44 + Math.cos(a) * d, 48 + Math.sin(a) * d * 0.93), r = rng.range(3.6, 5.4) * ppu; ell(y, q.x, q.y, r, r * 0.92, a, rng.range(0.16, 0.34)); }
    });
    // central complex
    const e = P(F, 0, -30); ellS(y, e.x, e.y, 15 * ppu, 13 * ppu, 0, 0.42, 9 * ppu);
    line(y, Array.from({ length: 26 }, (_, i) => { const a = Math.PI * (1.12 + 0.76 * i / 25); return P(F, Math.cos(a) * 36, -30 + Math.sin(a) * 31); }), 0.26, 10 * ppu);
    // nuclei of the cell-body rind
    const d = S.ctx('dapi');
    cortexCells(S, F, mask, 4.2, 1.5).forEach(c => ell(d, c.x, c.y, c.r, c.r * 0.92, 0, 0.28 + 0.5 * c.v));
  },
  render(S, rng){ return renderFluor(S, rng, [
    { name: 'nc82', color: [0.95, 0.16, 0.78], gain: 0.95, halo: 0.18, haloR: 8 },
    { name: 'gfp', color: [0.08, 0.95, 0.24], gain: 1.1, halo: 0.25, haloR: 8 }, { name: 'gfpBlur', color: [0.22, 1.0, 0.38], gain: 0.8, sharp: 6, halo: 0.2, haloR: 16 },
    { name: 'dapi', color: [0.25, 0.42, 1.0], gain: 0.8, halo: 0.22, haloR: 6 }]); },
  anchors(F){ return { 'Mushroom body': anchor(F, 56, -48, 15, 56), 'Antennal lobe': anchor(F, -44, 48, 34, 31), 'Optic lobe': anchor(F, -222, -6, 50, 118), 'Ellipsoid body': anchor(F, 0, -30, 21, 19) }; }
});

/* tissue + cell: the calyx, with the Kenyon cell bodies packed above it */
function kenyonLayout(F, cellUm, key, split){
  const rng = makeRng(key), M = cellMap(F.w, F.h, cellUm * F.ppu, rng, 0.17);
  const surf = x => F.h * split + 0.035 * F.h * Math.sin(x / F.w * 5 + 0.6);
  const cells = []; for(let i = 0; i < M.n; i++) if(M.sy[i] < surf(M.sx[i]) - 0.55 * cellUm * F.ppu && M.sx[i] > -cellUm * F.ppu * 2) cells.push({ i, x: M.sx[i], y: M.sy[i], g: rng() < 0.86, v: rng(), r: cellUm * F.ppu * rng.range(0.33, 0.37) });
  return { M, surf, cells, cs: cellUm, isCell: new Set(cells.map(c => c.i)) };
}
function microglomeruli(F, L, stepUm){
  const rng = makeRng('fly-calyx'), out = [], st = stepUm * F.ppu;
  for(let y = 0; y < F.h + st; y += st * 0.9) for(let x = 0; x < F.w + st; x += st){ const q = { x: x + rng.range(-0.35, 0.35) * st, y: y + rng.range(-0.35, 0.35) * st, r: rng.range(1.0, 1.7) * F.ppu, z: rng() }; if(q.y > L.surf(q.x) + 2.6 * F.ppu) out.push(q); }
  return out;
}
function paintKenyon(S, F, L, stepUm){
  const { w, h, ppu } = F, g = S.ctx('gfp'), gb = S.ctx('gfpBlur'), d = S.ctx('dapi'), y = S.ctx('nc82'), G = S.raw('gfp'), Y = S.raw('nc82'), rng = makeRng('fly-kenyon-paint');
  const green = new Set(L.cells.filter(c => c.g).map(c => c.i)), t1 = noiseField(w, h, rng, 0.35 * ppu), t2 = noiseField(w, h, rng, 1.4 * ppu);
  for(let j = 0, i = 0; j < h; j++) for(let x = 0; x < w; x++, i++){
    const s = L.surf(x), e = L.M.edge[i] / ppu;
    if(L.isCell.has(L.M.lab[i])){ if(green.has(L.M.lab[i])) {
        const q = L.M.lab[i], cs = L.cs, dc = Math.hypot(x - L.M.sx[q], j - L.M.sy[q]) / ppu, m = Math.min(e - 0.05, 0.55 * cs - dc + 0.12 * t2[i]); // distance in from the (rounded) membrane
        G[i] = (0.42 * smooth(0, 0.1, m) * smooth(0.5, 0.16, m) + 0.07 * smooth(0, 0.2, m) * smooth(0.33 * cs, 0.39 * cs, dc)) * (1 + 0.1 * t1[i]);
      } }
    else if(j > s){ const k = smooth(0, 3 * ppu, j - s); Y[i] = k * Math.max(0, 0.1 + 0.025 * t1[i] + 0.02 * t2[i]); G[i] = k * Math.max(0, 0.07 + 0.04 * t1[i] + 0.03 * t2[i]); }
  }
  // the nucleus fills most of the cell; GFP stays in the thin shell round it
  L.cells.forEach(c => {
    poly(d, blobPts(rng, c.x, c.y, c.r, c.r * 0.93, rng() * 3, 0.04), 0.3);
    for(let k = 0; k < 9; k++){ const a = rng() * TAU, q = Math.sqrt(rng()) * c.r * 0.75; ell(d, c.x + Math.cos(a) * q, c.y + Math.sin(a) * q, c.r * rng.range(0.12, 0.26), c.r * rng.range(0.1, 0.2), a, 0.2); }
  });
  // one fibre from each cell runs down into the calyx
  L.cells.forEach((c, k) => { if(!c.g || k % 3 || c.y < L.surf(c.x) - 3.2 * L.cs * ppu) return; const ex = c.x + (w * 0.5 - c.x) * 0.25 + rng.range(-3, 3) * ppu, ey = L.surf(ex) + rng.range(4, 14) * ppu, pts = []; for(let i = 0; i <= 14; i++){ const t = i / 14; pts.push({ x: c.x + (ex - c.x) * t * t + Math.sin(t * 7 + k) * 0.4 * ppu, y: c.y + c.r + (ey - c.y - c.r) * t }); } line(k % 2 ? g : gb, pts, 0.24, 0.32 * ppu); });
  microglomeruli(F, L, stepUm).forEach(q => {
    const f = q.z < 0.65; poly(y, blobPts(rng, q.x, q.y, q.r, q.r * 0.88, rng() * 3, 0.12), f ? 0.42 : 0.16);
    for(let k = 0; k < 11; k++){ const a = rng() * TAU, r = q.r * rng.range(1.02, 1.25); ell(f ? g : gb, q.x + Math.cos(a) * r, q.y + Math.sin(a) * r, 0.34 * ppu, 0.24 * ppu, a + 1.57, 0.5); } // claws round it
  });
}
const KFL = [{ name: 'nc82', color: [0.95, 0.16, 0.78], gain: 1.0, halo: 0.22, haloR: 8 }, { name: 'gfp', color: [0.22, 1.0, 0.38], gain: 1.25, halo: 0.22, haloR: 7 }, { name: 'gfpBlur', color: [0.22, 1.0, 0.38], gain: 1, sharp: 3, halo: 0.2, haloR: 10 }, { name: 'dapi', color: [0.3, 0.47, 1.0], gain: 0.95, halo: 0.2, haloR: 6 }];
[['tissue', 60, 4.6, 0.5], ['cell', 17, 4.9, 0.78]].forEach(([tier, minUm, cs, split]) => {
  const lay = F => kenyonLayout(F, cs, 'fly-kc-' + tier, split);
  Microscopy.registerTier(tier, 'fly', 'brain', {
    frame: umFrame(minUm), umPerPx: umPerPx(minUm),
    paint(S, F){ paintKenyon(S, F, lay(F), tier === 'cell' ? 4.4 : 4.2); },
    render(S, rng){ return renderFluor(S, rng, KFL); },
    anchors(F){
      const L = lay(F), { w, h, ppu } = F;
      if(tier === 'tissue') return { 'Kenyon cell bodies': at(F, w * 0.42, h * 0.24, 9, 9), 'Calyx': at(F, w * 0.55, h * 0.78, 10, 8) };
      const near = (x, y, ok) => L.cells.filter(ok || (() => true)).reduce((b, c) => Math.hypot(c.x - x, c.y - y) < Math.hypot(b.x - x, b.y - y) ? c : b);
      const a = near(w * 0.36, h * 0.35), b = near(w * 0.62, h * 0.4, c => c.g && c !== a);
      return { 'Nucleus': at(F, a.x, a.y, a.r / ppu * 1.05, a.r / ppu * 1.05), 'Kenyon cell': at(F, b.x, b.y, 2.4, 2.4) };
    }
  });
});

/* ============================================================
   2. SCANNING ELECTRON MICROSCOPE: a height map, lit like SEM
   (steep surfaces and edges give off more electrons, so they look bright)
   ============================================================ */
function renderSEM(S, rng, o){
  const { w, h, sc } = S, Hf = gaussBlur(S.raw('height'), w, h, o.soft == null ? 0.6 * sc : o.soft), bri = S.has('hair') ? gaussBlur(S.field('hair'), w, h, 0.5 * sc) : null;
  const shade = S.has('shade') ? gaussBlur(S.field('shade'), w, h, 1.2 * sc) : null, solid = S.raws.solid;
  const wide = gaussBlur(Hf, w, h, o.aoR), img = new ImageData(w, h), p = img.data, cx = w / 2, cy = h / 2, inv = 1 / Math.hypot(cx, cy);
  for(let y = 0, i = 0; y < h; y++) for(let x = 0; x < w; x++, i++){
    const gx = Hf[y * w + Math.min(w - 1, x + 1)] - Hf[y * w + Math.max(0, x - 1)], gy = Hf[Math.min(h - 1, y + 1) * w + x] - Hf[Math.max(0, y - 1) * w + x];
    const s2 = (gx * gx + gy * gy) * 0.25, nz = 1 / Math.sqrt(1 + s2);
    let v = 0.3 + 0.42 * (1 - nz) + 0.24 * (-gx * 0.55 - gy * 0.8) * 0.5 * nz + (o.ao || 0) * Math.max(-1, Math.min(1, (Hf[i] - wide[i]) / o.aoR));
    if(shade) v *= 1 - 0.6 * clamp01(shade[i]);
    if(solid) v = v * solid[i] + 0.035 * (1 - solid[i]);
    if(bri) v = v * (1 - 0.75 * clamp01(bri[i] * 1.5)) + bri[i] * 0.85;
    v = (v + 0.022 * rng.gauss()) * vignette(x, y, cx, cy, inv, 0.2);
    p[i * 4] = p[i * 4 + 1] = p[i * 4 + 2] = to255(v); p[i * 4 + 3] = 255;
  }
  return img;
}
// Nearest hexagon centre (rows offset) and distance to the hexagon's edge
function hexAt(u, v, a){
  const rh = a * 0.8660254, r0 = Math.round(v / rh); let b = 1e18, bx = 0, by = 0;
  for(let r = r0 - 1; r <= r0 + 1; r++){ const off = (r & 1) ? a / 2 : 0, cx = Math.round((u - off) / a) * a + off, cy = r * rh, d = (u - cx) * (u - cx) + (v - cy) * (v - cy); if(d < b){ b = d; bx = cx; by = cy; } }
  const dx = Math.abs(u - bx), dy = Math.abs(v - by);
  return { cx: bx, cy: by, d2: b, edge: a / 2 - Math.max(dx, dx * 0.5 + dy * 0.8660254) };
}
const FACET = 16.5; // µm across one lens
// each lens is a cap of a sphere; neighbouring caps meet in a hexagon
const dome = (q, a) => { const R = a * 0.66; return Math.sqrt(Math.max(0, R * R - q.d2)) - R * 0.5; };
// A tapering hair drawn as a lit cylinder, with its shadow
function hair(S, x0, y0, x1, y1, bend, w0, v){
  const b = S.ctx('hair'), sh = S.ctx('shade'), n = 16; b.lineCap = sh.lineCap = 'butt'; const nx = -(y1 - y0), ny = x1 - x0, p = t => ({ x: x0 + (x1 - x0) * t + nx * bend * 4 * t * (1 - t) * 0.5, y: y0 + (y1 - y0) * t + ny * bend * 4 * t * (1 - t) * 0.5 });
  for(let i = 0; i < n; i++){ const a = p(i / n), c = p((i + 1) / n), q = w0 * (1 - 0.85 * i / n); seg(sh, a.x + w0 * 0.9, a.y + w0 * 0.9, c.x + w0 * 0.9, c.y + w0 * 0.9, 0.35, q * 1.5); seg(b, a.x, a.y, c.x, c.y, v * 0.5, q); seg(b, a.x - q * 0.15, a.y - q * 0.15, c.x - q * 0.15, c.y - q * 0.15, v * 0.35, q * 0.4); }
}
const EYE = { x: 60, y: -6, rx: 172, ry: 212, rz: 130 }, HEAD = { x: -70, y: 0, rx: 205, ry: 236, rz: 150 };
Microscopy.registerScene('fly', 'sem', {
  frame: fitFrame(660, 500), umPerPx: fitUmPerPx(660, 500),
  paint(S, F, rng){
    const { w, h, ppu } = F, Hf = S.raw('height'), sol = S.raw('solid'), rough = noiseField(w, h, rng, 1.3 * ppu), mid = noiseField(w, h, rng, 9 * ppu);
    const lumps = [ // antenna segments, face, thorax edge behind: [x, y, rx, ry, rz, lift]
      [-196, -34, 24, 22, 26, 95], [-212, 14, 26, 44, 30, 90], [-150, 205, 58, 62, 46, 40], [255, 190, 170, 150, 120, -60]];
    for(let j = 0, i = 0; j < h; j++) for(let k = 0; k < w; k++, i++){
      const X = (k - w / 2) / ppu, Y = (j - h / 2) / ppu; let z = -1e9;
      const a = (X - HEAD.x) / HEAD.rx, b = (Y - HEAD.y) / HEAD.ry, q = a * a + b * b; if(q < 1) z = HEAD.rz * Math.sqrt(1 - q) + 0.8 * rough[i] + 1.6 * mid[i];
      lumps.forEach(l => { const u = (X - l[0]) / l[2], v = (Y - l[1]) / l[3], t = u * u + v * v; if(t < 1) z = Math.max(z, l[5] + l[4] * Math.sqrt(1 - t) + 0.8 * rough[i]); });
      const eu = (X - EYE.x) / EYE.rx, ev = (Y - EYE.y) / EYE.ry, e = eu * eu + ev * ev;
      if(e < 1){ // facets laid out on the curved surface, so they narrow toward the rim
        const f = Math.sqrt(1 - e), rr = Math.sqrt(e), st = rr > 1e-4 ? Math.asin(rr) / rr : 1, H = hexAt(eu * st * 178, ev * st * 214, FACET);
        z = Math.max(z, 62 + EYE.rz * f + dome(H, FACET) * (0.35 + 0.65 * f));
      } else if(e < 1.09) z -= 14 * smooth(1.09, 1.0, e);
      Hf[i] = z > -1e8 ? z * ppu : -30 * ppu; sol[i] = z > -1e8 ? 1 : 0;
    }
    const soft = gaussBlur(sol, w, h, 0.8 * S.sc); sol.set(soft);
    const put = (x, y, ang, len, wd, v) => { const p = P(F, x, y); hair(S, p.x, p.y, p.x + Math.cos(ang) * len * ppu, p.y + Math.sin(ang) * len * ppu, rng.range(-0.12, 0.12), wd * ppu, v); };
    // a hair at every second corner between lenses
    const rh = FACET * 0.8660254;
    for(let r = -22; r <= 22; r++) for(let c = -16; c <= 16; c++){
      const u = c * FACET + (r & 1 ? FACET / 2 : 0), v = r * rh + FACET * 0.577, U = u / 178, V = v / 214, L = Math.hypot(U, V); if(L > 1.3) continue;
      const m = L > 1e-4 ? Math.sin(L) / L : 1, x = EYE.x + U * m * EYE.rx, y = EYE.y + V * m * EYE.ry; put(x, y, Math.atan2(V, U + 0.25) + rng.range(-0.15, 0.15), 11 * Math.min(1, 0.35 + L), 1.7, 0.8);
    }
    for(let i = 0; i < 900; i++){ const a = rng() * TAU, d = Math.sqrt(rng()), x = HEAD.x + Math.cos(a) * d * HEAD.rx, y = HEAD.y + Math.sin(a) * d * HEAD.ry; if(Math.pow((x - EYE.x) / EYE.rx, 2) + Math.pow((y - EYE.y) / EYE.ry, 2) > 1.08) put(x, y, 1.2 + rng.range(-0.4, 0.4), 9, 1.1, 0.4); } // fine downy hairs
    lumps.slice(0, 2).forEach(l => { for(let i = 0; i < 160; i++){ const a = rng() * TAU, d = Math.sqrt(rng()); put(l[0] + Math.cos(a) * d * l[2], l[1] + Math.sin(a) * d * l[3], a, 6, 0.9, 0.4); } });
    [[-150, -165, -2.0, 95], [-120, -196, -1.7, 110], [-92, -214, -1.4, 120], [-172, -120, -2.3, 80], [-60, -222, -1.2, 90], [-178, 120, 2.6, 80], [-168, 152, 2.4, 95], [-120, 190, 2.0, 70], [-182, 60, 2.9, 50]].forEach(([x, y, a, l]) => put(x, y, a, l, 5, 0.95)); // the big bristles
    let q = { x: -226, y: -6 }; for(let i = 0; i < 9; i++){ const n = { x: q.x - 8.5, y: q.y - 7 + i * 0.5 }, a = P(F, q.x, q.y), b = P(F, n.x, n.y); seg(S.ctx('hair'), a.x, a.y, b.x, b.y, 0.8, 3 * ppu); if(i){ put(q.x, q.y, -1.9, 34 - i * 2, 1.7, 0.8); if(i % 2) put(q.x, q.y, 2.7, 26 - i * 2, 1.7, 0.8); } q = n; } // feathery arista
  },
  render(S, rng){ return renderSEM(S, rng, { aoR: 7 * S.w / 660, ao: 0.32 }); },
  anchors(F){ return { 'Compound eye': anchor(F, EYE.x, EYE.y, EYE.rx, EYE.ry), 'Antenna': anchor(F, -210, 2, 34, 60), 'Head bristles': anchor(F, -122, -200, 46, 30) }; }
});
function eyePatch(minUm, cell){
  const frame = umFrame(minUm);
  return {
    frame, umPerPx: umPerPx(minUm),
    paint(S, F, rng){
      const { w, h, ppu } = F, Hf = S.raw('height'), rough = noiseField(w, h, rng, 0.12 * ppu + 0.6), ox = w / 2, oy = h / 2, a = FACET;
      const nip = 0.23; // corneal nipples ~0.23 µm apart; only drawn when they can be resolved
      for(let j = 0, i = 0; j < h; j++) for(let k = 0; k < w; k++, i++){
        const u = (k - ox) / ppu, v = (j - oy) / ppu, q = hexAt(u, v, a); let z = dome(q, a) + 0.012 * rough[i];
        if(cell && ppu * nip > 3){ const m = hexAt(u, v, nip); z += 0.045 * smooth(0, nip * 0.4, m.edge) * smooth(0.2, 1.2, q.edge); }
        const rh = a * 0.8660254, r = Math.round((v - a * 0.577) / rh), off = (r & 1) ? a / 2 : 0, cx = Math.round((u - off) / a) * a + off, d = Math.hypot(u - cx, v - r * rh - a * 0.577); // sockets
        if(d < 2.1) z = Math.max(z, 2.4 * Math.sqrt(Math.max(0, 1 - Math.pow((d - 1.15) / 0.95, 2))) + 0.6);
        Hf[i] = z * ppu;
      }
      const rh = a * 0.8660254;
      for(let r = -8; r <= 8; r++) for(let c = -12; c <= 12; c++){ const x = ox + (c * a + (r & 1 ? a / 2 : 0)) * ppu, y = oy + (r * rh + a * 0.577) * ppu; if(x < -80 || y < -80 || x > w + 80 || y > h + 80) continue; const g = -0.75 + rng.range(-0.18, 0.18), L = rng.range(13, 16) * ppu; hair(S, x, y, x + Math.cos(g) * L, y + Math.sin(g) * L, rng.range(-0.1, 0.1), 1.5 * ppu, 0.8); }
    },
    render(S, rng){ return renderSEM(S, rng, { aoR: (cell ? 1.6 : 2.2) * Math.min(S.w, S.h) / minUm, ao: 0.4, soft: cell ? 0.5 : 0.7 }); },
    anchors(F){ const s = FACET * 0.577; return cell ? { 'Corneal lens': at(F, F.w / 2, F.h / 2, 8.2, 8.2), 'Corneal nipples': at(F, F.w / 2 - 3.2 * F.ppu, F.h / 2 - 2.2 * F.ppu, 1.8, 1.8), 'Bristle socket': at(F, F.w / 2, F.h / 2 + s * F.ppu, 2.4, 2.4) }
      : { 'Ommatidium lens': at(F, F.w / 2, F.h / 2, 8.2, 8.2), 'Eye bristle': at(F, F.w / 2 + 5 * F.ppu + FACET * F.ppu, F.h / 2 + (s - 5) * F.ppu, 7, 7) }; }
  };
}
Microscopy.registerTier('tissue', 'fly', 'sem', eyePatch(76, false));
Microscopy.registerTier('cell', 'fly', 'sem', eyePatch(24, true));

/* ============================================================
   3. EMBRYO: Even-skipped stripes
   ============================================================ */
const STRIPE0 = -78, STRIPE = 36; // µm from the middle of stripe 1, and between stripes
const eveAt = x => { const k = Math.round((x - STRIPE0) / STRIPE); if(k < 0 || k > 6) return 0; const d = Math.abs(x - STRIPE0 - k * STRIPE); return smooth(12.5, 7.5, d) * (k === 0 ? 1 : 0.88); };
Microscopy.registerScene('fly', 'embryo', {
  frame: fitFrame(590, 250), umPerPx: fitUmPerPx(590, 250),
  paint(S, F, rng){
    const { ppu } = F, d = S.ctx('dapi'), e = S.ctx('eve'), au = S.ctx('auto'), A = 250, B = 88, sp = 5.6;
    const halfW = x => B * Math.sqrt(Math.max(0, 1 - Math.pow(Math.abs(x) / A, 2.3)));
    const out = []; for(let i = 0; i <= 80; i++){ const x = -A + 2 * A * i / 80; out.push(P(F, x, -halfW(x))); } for(let i = 80; i >= 0; i--){ const x = -A + 2 * A * i / 80; out.push(P(F, x, halfW(x) * 1.03)); }
    poly(au, out, 0.05); line(S.ctx('dapi'), out, 0.12, 3.2 * ppu, true);
    for(let x = -A + 3, c = 0; x < A - 2; x += sp * 0.866, c++){
      const R = halfW(x), n = Math.floor(Math.PI * R / sp);
      for(let i = 0; i <= n; i++){
        const th = (i + (c & 1 ? 0.5 : 0)) / Math.max(1, n) * Math.PI - Math.PI / 2; if(Math.abs(th) > 1.55) continue;
        const f = Math.cos(th), px = x + rng.range(-0.7, 0.7), p = P(F, px, Math.sin(th) * R + rng.range(-0.6, 0.6)), r = 2.0 * ppu * rng.range(0.9, 1.1), v = 0.4 + 0.25 * f + 0.12 * rng();
        const ev = eveAt(px - 5 * Math.pow(Math.sin(th), 2));
        ell(d, p.x, p.y, r, Math.max(r * 0.35, r * f), 0, v * 0.75 * (1 - 0.72 * ev)); if(ev > 0.04) ell(e, p.x, p.y, r * 1.05, Math.max(r * 0.38, r * 1.05 * f), 0, ev * rng.range(0.6, 0.95));
      }
    }
for(let i = 0; i < 34; i++){ const y = -4 + rng.range(-1, 1) * 40, k = rng() < 0.62 ? 0 : 1, x = A * Math.pow(Math.max(0, 1 - Math.pow(Math.abs(y) / B, 2)), 1 / 2.3) + 3.5 + k * 6.5 * (1 - Math.abs(y + 4) / 44), p = P(F, x, y), r = rng.range(2.5, 3.1) * ppu; ellS(d, p.x, p.y, r * 1.55, r * 1.55, 0, 0.08, ppu); ell(d, p.x, p.y, r, r, 0, 0.62); } // pole cells
  },
  render(S, rng){ return renderFluor(S, rng, [{ name: 'dapi', color: [0.2, 0.36, 1.0], gain: 0.75, halo: 0.2, haloR: 7 }, { name: 'eve', color: [1.0, 0.11, 0.05], gain: 1.1, halo: 0.25, haloR: 8 }, { name: 'auto', color: [0.2, 0.3, 0.45], gain: 1, sharp: 3, halo: 0.2 }]); },
  anchors(F){ return { 'Eve stripe': anchor(F, STRIPE0 + STRIPE * 2, 0, 12, 82), 'Nuclei (DAPI)': anchor(F, -160, 8, 32, 40), 'Pole cells': anchor(F, 247, -4, 16, 46) }; }
});
function blastoderm(minUm, cell){
  const sp = 6.2, lay = F => { const rng = makeRng('fly-blasto-' + minUm), M = cellMap(F.w, F.h, sp * F.ppu, rng, 0.1), cells = []; for(let i = 0; i < M.n; i++) cells.push({ x: M.sx[i], y: M.sy[i], r: 2.1 * F.ppu * rng.range(0.94, 1.06), e: eveAt(((M.sx[i] - F.w / 2) / F.ppu) + STRIPE0 + (cell ? 9 : 14)) * rng.range(0.75, 1), a: rng() * 3 }); return { M, cells }; };
  return {
    frame: umFrame(minUm), umPerPx: umPerPx(minUm),
    paint(S, F, rng){
      const { ppu } = F, L = lay(F), d = S.ctx('dapi'), e = S.ctx('eve'), m = S.raw('mem'), n = F.w * F.h, t = noiseField(F.w, F.h, rng, 0.3 * ppu);
      for(let i = 0; i < n; i++) m[i] = 0.5 * (1 - smooth(0.06, 0.32, L.M.edge[i] / ppu)) * (1 + 0.15 * t[i]) + 0.02;
      L.cells.forEach(c => {
        const pts = blobPts(rng, c.x, c.y, c.r, c.r * 0.95, c.a, 0.03); const dl = 1 - 0.75 * c.e; poly(d, pts, 0.3 * dl); if(c.e > 0.03) poly(e, pts, 0.42 * c.e);
        const na = rng() * TAU, nx = c.x + Math.cos(na) * c.r * 0.35, ny = c.y + Math.sin(na) * c.r * 0.35;
        for(let k = 0; k < 16; k++){ const a = rng() * TAU, q = Math.sqrt(rng()) * c.r * 0.82, x = c.x + Math.cos(a) * q, y = c.y + Math.sin(a) * q; if(Math.hypot(x - nx, y - ny) < c.r * 0.3) continue; ell(d, x, y, c.r * rng.range(0.07, 0.16), c.r * rng.range(0.07, 0.13), a, 0.17 * dl); if(c.e > 0.03) ell(e, x, y, c.r * 0.1, c.r * 0.1, 0, 0.16 * c.e); }
      });
    },
    render(S, rng){ return renderFluor(S, rng, [{ name: 'dapi', color: [0.24, 0.42, 1.0], gain: 0.9, halo: 0.2, haloR: 7 }, { name: 'eve', color: [1.0, 0.12, 0.05], gain: 1.2, halo: 0.25, haloR: 8 }, { name: 'mem', color: [0.42, 0.48, 0.5], gain: 0.55, halo: 0.1 }]); },
    anchors(F){
      const L = lay(F).cells.filter(c => c.x > F.w * 0.1 && c.x < F.w * 0.9 && c.y > F.h * 0.2 && c.y < F.h * 0.8), by = (x, y, ok) => { const l = L.filter(ok); return l.length ? l.reduce((b, c) => Math.hypot(c.x - x, c.y - y) < Math.hypot(b.x - x, b.y - y) ? c : b) : null; };
      const on = by(F.w * 0.4, F.h * 0.45, c => c.e > 0.6), off = by(F.w * 0.65, F.h * 0.55, c => c.e < 0.02), out = {}, z = cell ? 2.4 : 9;
      if(on) out[cell ? 'Eve-positive nucleus' : 'Eve stripe'] = at(F, on.x, on.y, z, z); if(off) out[cell ? 'Nucleus' : 'Nuclei (DAPI)'] = at(F, off.x, off.y, cell ? 2.4 : 7, cell ? 2.4 : 7); return out;
    }
  };
}
Microscopy.registerTier('tissue', 'fly', 'embryo', blastoderm(66, false));
Microscopy.registerTier('cell', 'fly', 'embryo', blastoderm(21, true));

/* ============================================================
   4. BRAIN SECTION (TEM)
   ============================================================ */
const TRACHEA = [[96, -52, 9, 6], [-88, -40, 7, 9], [-26, -58, 5, 4], [30, 22, 6, 5], [-196, 40, 6, 9], [204, -52, 7, 5], [-74, 84, 6, 5], [150, 52, 5, 7]];
Microscopy.registerScene('fly', 'em', {
  frame: brainFrame, umPerPx: brainUm,
  paint(S, F, rng){
    const { w, h, ppu } = F, n = w * h, sc = S.sc, em = S.ctx('em'), luc = S.ctx('lucent'), R = S.raw('em');
    drawBrainShapes(S.ctx('shape'), F, S, 0.5); brainGaps(S.ctx('gap'), F);
    const m0 = S.field('shape'), M = new Float32Array(n); for(let i = 0; i < n; i++) M[i] = m0[i] > 0.25 ? 1 : 0;
    const mask = gaussBlur(M, w, h, 0.9 * ppu), gap = gaussBlur(S.field('gap'), w, h, 1.6 * ppu), near = gaussBlur(M, w, h, 7.5 * ppu);
    const t0 = noiseField(w, h, rng, 0.45 * ppu + 0.4), t1 = noiseField(w, h, rng, 1.6 * ppu), t2 = noiseField(w, h, rng, 9 * ppu), glia = gaussBlur(M, w, h, 0.9 * ppu);
    for(let i = 0; i < n; i++){
      const rind = smooth(0.03, 0.07, near[i]), g = clamp01(gap[i]);
      R[i] = mask[i] * (0.36 + 0.06 * t0[i] + 0.04 * t1[i] + 0.035 * t2[i]) * (1 - 0.45 * g) + (1 - mask[i]) * rind * 0.4 + 0.28 * smooth(0.2, 0.5, glia[i]) * smooth(0.8, 0.5, glia[i]) + 0.35 * smooth(0.03, 0.05, near[i]) * smooth(0.075, 0.055, near[i]);
    }
    cortexCells(S, F, mask, 4.6, 1.95).forEach(c => { ell(luc, c.x, c.y, c.r, c.r * 0.9, c.v * 3, 0.95); ell(luc, c.x, c.y, c.r * 0.9, c.r * 0.8, c.v * 3, 0.95); ell(em, c.x + c.r * 0.2, c.y, c.r * 0.35, c.r * 0.35, 0, 0.45); }); // pale nuclei, dark nucleoli
    [1, -1].forEach(s => { // fibre tracts and medulla layers
      for(let j = 0; j < 9; j++) line(em, Array.from({ length: 40 }, (_, i) => { const a = -1.05 + i * 2.1 / 39; return P(F, s * (142 + Math.cos(a) * (71 + j * 5.2)), -6 + Math.sin(a) * (71 + j * 5.2) * 1.12); }), j % 3 ? 0.05 : 0.13, 1.4 * ppu);
      for(let i = 0; i < 26; i++){ const d = Math.sqrt((i + 0.5) / 26) * 27, a = i * 2.39996, q = P(F, s * 44 + Math.cos(a) * d, 48 + Math.sin(a) * d * 0.93); ellS(em, q.x, q.y, 4.8 * ppu, 4.4 * ppu, 0, 0.13, 1.1 * ppu); }
    });
    const e = P(F, 0, -30); ellS(em, e.x, e.y, 15 * ppu, 13 * ppu, 0, 0.12, 9 * ppu); ellS(em, e.x, e.y, 21 * ppu, 19 * ppu, 0, 0.18, 1.2 * ppu);
    TRACHEA.forEach(([x, y, a, b]) => { const q = P(F, x, y); for(let k = 0; k < 4; k++) ell(luc, q.x, q.y, a * ppu, b * ppu, 0.4, 1); ellS(em, q.x, q.y, a * ppu, b * ppu, 0.4, 0.8, 1.3 * sc); }); // air tubes: empty, so white
  },
  render(S, rng){
    const img = renderEM(S, rng, { base: 0.86, contrast: 1.05 }), L = S.field('lucent'), p = img.data; // pale contents mask the grey behind them
    for(let i = 0; i < L.length; i++) if(L[i] > 0.5){ const k = L[i] > 0.97 ? 0.62 : 0.5; for(let c = 0; c < 3; c++) p[i * 4 + c] += (222 - p[i * 4 + c]) * k * 0.8; }
    return img;
  },
  anchors(F){ return { 'Cell body rind': anchor(F, 60, -118, 46, 15), 'Neuropil': anchor(F, -100, 0, 34, 34), 'Trachea': anchor(F, 96, -52, 13, 11) }; }
});

// Close-ups: neuron cell bodies above, a felt of cut nerve fibres below
function neuropilLayout(F, cell){
  const { w, h, ppu } = F, rng = makeRng('fly-em-' + cell), surf = x => h * (cell ? 0.5 : 0.52) + 0.03 * h * Math.sin(x / w * 6 + 1);
  const somaUm = 5.4, A = cellMap(w, h, somaUm * ppu, rng, 0.16), cells = [];
  for(let i = 0; i < A.n; i++) if(A.sy[i] < surf(A.sx[i]) - somaUm * 0.42 * ppu) cells.push({ i, x: A.sx[i], y: A.sy[i], r: rng.range(1.75, 2.0) * ppu, t: rng.range(-1, 1) });
  return { surf, A, cells, set: new Set(cells.map(c => c.i)) };
}
function synapses(F, L){
  const rng = makeRng('fly-tbar'), out = [], st = 2.1 * F.ppu;
  for(let y = 0; y < F.h; y += st) for(let x = 0; x < F.w; x += st){ const q = { x: x + rng.range(-0.3, 0.3) * st, y: y + rng.range(-0.3, 0.3) * st, a: rng() * TAU, r: rng.range(0.42, 0.62) * F.ppu }; if(q.y > L.surf(q.x) + 1.3 * F.ppu) out.push(q); }
  return out;
}
function neuropilScene(minUm, cell){
  return {
    frame: umFrame(minUm), umPerPx: umPerPx(minUm),
    paint(S, F, rng){
      const { w, h, ppu } = F, sc = S.sc, em = S.ctx('em'), luc = S.ctx('lucent'), R = S.raw('em'), L = neuropilLayout(F, cell);
      const big = cellMap(w, h, 0.95 * ppu, rng, 0.42), fine = cellMap(w, h, 0.42 * ppu, rng, 0.42), warp = noiseField(w, h, rng, 0.5 * ppu), wx = noiseField(w, h, rng, 0.16 * ppu), wy = noiseField(w, h, rng, 0.16 * ppu), Wx = noiseField(w, h, rng, 0.9 * ppu), Wy = noiseField(w, h, rng, 0.9 * ppu);
      const shift = (i, x, j, a, u, v) => Math.max(0, Math.min(h - 1, Math.round(j + v[i] * a * ppu))) * w + Math.max(0, Math.min(w - 1, Math.round(x + u[i] * a * ppu)));
      const mem = Math.max(1.0 * sc, 0.014 * ppu), pick = new Float32Array(big.n), tb = new Float32Array(big.n), tf = new Float32Array(fine.n);
      for(let i = 0; i < big.n; i++){ pick[i] = rng(); tb[i] = rng.gauss(); } for(let i = 0; i < fine.n; i++) tf[i] = rng.gauss();
      const tone = new Map(L.cells.map(c => [c.i, c.t]));
      for(let j = 0, i = 0; j < h; j++) for(let x = 0; x < w; x++, i++){
        const s = L.surf(x) + warp[i] * 0.12 * ppu, si = shift(i, x, j, 0.22, Wx, Wy), a = L.A.lab[si];
        if(L.set.has(a)){ const e = L.A.edge[si] / ppu; R[i] = 0.24 + 0.03 * tone.get(a) + 0.4 * (1 - smooth(0, 0.05, Math.abs(e - 0.09))) + 0.12 * (1 - smooth(0.02, 0.1, e)); } // cell bodies in thin glial wraps
        else if(j < s) R[i] = 0.36;                                                       // glia between bodies and neuropil
        else { const k = shift(i, x, j, 0.075, wx, wy), b = big.lab[k], useBig = pick[b] < 0.42, E = useBig ? big.edge[k] : Math.min(fine.edge[k], big.edge[k]); R[i] = 0.13 + 0.035 * (useBig ? tb[b] : tf[fine.lab[k]]) + 0.42 * (1 - smooth(mem * 0.5, mem * 1.5, E)); }
        const gl = Math.abs(j - s) / ppu; if(gl < 0.35) R[i] += 0.22 * (1 - smooth(0.15, 0.35, gl));
      }
      L.cells.forEach(c => {
        const a = rng() * TAU; drawNucleusEM(S, rng, c.x, c.y, c.r, F, { nucleolus: { x: c.x + Math.cos(a) * c.r * 0.35, y: c.y + Math.sin(a) * c.r * 0.35, r: c.r * 0.27 }, detail: cell, noPores: true });
        for(let k = 0; k < 3; k++){ const b = rng() * TAU; drawMito(S, rng, c.x + Math.cos(b) * (c.r + 0.33 * ppu), c.y + Math.sin(b) * (c.r + 0.33 * ppu), 0.3 * ppu, 0.13 * ppu, b + 1.57); }
      });
      const below = (x, y) => y > L.surf(x) + 0.5 * ppu;
      speckle(S, rng, (x, y) => !below(x, y), Math.round(w * h * 0.01 / (sc * sc)), 0, 0, w, h * 0.6, 0.12, 0.28);
      const syn = synapses(F, L);
      for(let k = 0; k < w * h / (ppu * ppu) * 0.16; k++){ const x = rng() * w, y = rng() * h; if(below(x, y) && syn.every(q => Math.hypot(q.x - x, q.y - y) > q.r * 1.5)) drawMito(S, rng, x, y, rng.range(0.28, 0.5) * ppu, rng.range(0.13, 0.19) * ppu, rng() * 3.14); }
      syn.forEach(q => { // a nerve ending full of vesicles, with its T-bar facing the partners
        const pts = blobPts(rng, q.x, q.y, q.r, q.r * 0.8, q.a, 0.08, 14); poly(luc, pts, 0.3); poly(em, pts, 0.1); line(em, pts, 0.42, mem, true);
        for(let k = 0; k < 34; k++){ const a = rng() * TAU, d = Math.sqrt(rng()) * 0.72 * q.r; ellS(em, q.x + Math.cos(a) * d, q.y + Math.sin(a) * d * 0.8, 0.02 * ppu, 0.02 * ppu, 0, 0.32, Math.max(0.7, 0.008 * ppu)); }
        const c = Math.cos(q.a), s = Math.sin(q.a), ex = q.x + c * q.r * 0.97, ey = q.y + s * q.r * 0.97, l = 0.085 * ppu, hw = 0.075 * ppu;
        seg(em, ex, ey, ex - c * l, ey - s * l, 0.95, 0.045 * ppu); seg(em, ex - c * l + s * hw, ey - s * l - c * hw, ex - c * l - s * hw, ey - s * l + c * hw, 0.95, 0.032 * ppu); // stem + platform
        seg(em, ex - s * 0.13 * ppu, ey + c * 0.13 * ppu, ex + s * 0.13 * ppu, ey - c * 0.13 * ppu, 0.6, 0.035 * ppu); // dense membrane across the gap
      });
    },
    render(S, rng){ return renderEM(S, rng, { base: 0.86 }); },
    anchors(F){
      const L = neuropilLayout(F, cell), { w, h, ppu } = F, near = (l, x, y) => l.reduce((b, c) => Math.hypot(c.x - x, c.y - y) < Math.hypot(b.x - x, b.y - y) ? c : b), c = near(L.cells, w * 0.4, h * 0.25);
      if(!cell) return { 'Cell body rind': at(F, c.x, c.y, 6, 6), 'Neuropil': at(F, w * 0.6, h * 0.78, 7, 6) };
      const q = near(synapses(F, L), w * 0.58, h * 0.76); return { 'Nucleus': at(F, c.x, c.y, c.r / ppu * 1.05, c.r / ppu * 1.05), 'Synapse (T-bar)': at(F, q.x + Math.cos(q.a) * q.r * 0.9, q.y + Math.sin(q.a) * q.r * 0.9, 0.3, 0.3) };
    }
  };
}
Microscopy.registerTier('tissue', 'fly', 'em', neuropilScene(32, false));
Microscopy.registerTier('cell', 'fly', 'em', neuropilScene(12, true));

/* ============================================================
   5. CHROMOSOME level: a giant polytene chromosome from a larval salivary
   gland beside a normal set of 8 from a dividing brain cell, same scale
   ============================================================ */
function polytenePath(F){ // centre line, left to right across the upper half
  return Array.from({ length: 260 }, (_, i) => { const t = i / 259; return { x: (-0.03 + 1.06 * t) * F.w, y: F.h * (0.3 + 0.07 * Math.sin(t * 5.2 + 0.5)) }; });
}
const PUFF = 0.62;
function brainSet(F){ // metaphase set, female: X X, 2 2, 3 3, 4 4 (homologues lie together in flies)
  const c = { x: 0.52 * F.w, y: 0.78 * F.h }, k = F.ppu;
  return { c, arms: [ // [x, y, angle 1, angle 2 or null, arm length] in µm
    [-1.5, -0.3, 2.5, 4.0, 1.5], [-1.95, 0.45, 2.2, 3.6, 1.5], [1.5, -0.3, -0.85, 0.65, 1.7], [1.8, 0.5, -0.45, 1.0, 1.7],
    [-0.35, 1.0, 1.75, null, 1.8], [0.35, 1.0, 1.4, null, 1.8]].map(a => ({ x: c.x + a[0] * k, y: c.y + a[1] * k, a1: a[2], a2: a[3], len: a[4] * k })), dots: [[-0.14, -0.1], [0.2, 0.06]].map(d => ({ x: c.x + d[0] * k, y: c.y + d[1] * k })) };
}
Microscopy.registerTier('chromosome', 'fly', '*', {
  technique: 'DAPI fluorescence', frame: umFrame(15), umPerPx: umPerPx(15),
  paint(S, F, rng){
    const { ppu } = F, b = S.ctx('dapi'), bb = S.ctx('dapiBlur'), pts = polytenePath(F), step = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
    const total = step * pts.length, half = t => (1.75 + 0.12 * Math.sin(t * 40)) * ppu * (1 + 0.55 * Math.exp(-Math.pow((t - PUFF) / 0.035, 2)));
    const where = d => { const f = Math.max(0, Math.min(pts.length - 2, d / step)), i = Math.floor(f), a = pts[i], c = pts[i + 1], u = f - i; return { x: a.x + (c.x - a.x) * u, y: a.y + (c.y - a.y) * u, nx: -(c.y - a.y) / step, ny: (c.x - a.x) / step }; };
    for(let d = 0; d < total; ){ // bands: stacks of the same spot on ~1,000 strands, so each crosses the full width
      const wd = (rng() < 0.3 ? rng.range(0.22, 0.42) : rng.range(0.07, 0.16)) * ppu, t = d / total, puff = Math.exp(-Math.pow((t - PUFF) / 0.035, 2)), v = rng.range(0.28, 0.85) * (1 - 0.82 * puff), H = half(t), n = 26, bow = rng.range(-0.1, 0.1) * ppu;
      for(let i = 0; i < n; i++){ const u = (i + 0.5) / n * 2 - 1, p = where(d + bow * (1 - u * u) + rng.range(-0.025, 0.025) * ppu); ell(b, p.x + p.nx * u * H, p.y + p.ny * u * H, wd * 0.55, H / n * 1.35, Math.atan2(p.ny, p.nx) - Math.PI / 2, v * rng.range(0.6, 1) * (Math.abs(u) > 0.9 ? 0.6 : 1)); }
      d += wd + rng.range(0.06, 0.26) * ppu;
    }
    for(let i = 0; i < pts.length; i += 2){ const p = where(i * step), H = half(i / pts.length); ell(bb, p.x, p.y, step * 2, H * 0.95, Math.atan2(p.ny, p.nx) - Math.PI / 2, 0.055); }
    const B = brainSet(F), wid = 0.52 * ppu;
    B.arms.forEach(a => [a.a1, a.a2].forEach(g => { if(g == null) return; [1, -1].forEach(s => { const ox = -Math.sin(g) * s * 0.17 * ppu, oy = Math.cos(g) * s * 0.17 * ppu; chromatid(b, a.x + ox * 0.5, a.y + oy * 0.5, a.x + ox * 1.3 + Math.cos(g) * a.len, a.y + oy * 1.3 + Math.sin(g) * a.len, wid * 0.62, 0.34, rng, s * 0.04); }); ell(b, a.x + Math.cos(g) * 0.15 * ppu, a.y + Math.sin(g) * 0.15 * ppu, wid * 0.45, wid * 0.45, 0, 0.35); }));
    B.dots.forEach(d => ell(b, d.x, d.y, 0.19 * ppu, 0.17 * ppu, 0, 0.9));
  },
  render(S, rng){ return renderFluor(S, rng, DAPI); },
  anchors(F){ const p = polytenePath(F), a = p[75], u = p[Math.round(PUFF * 259)], B = brainSet(F); return { 'Polytene chromosome': at(F, a.x, a.y, 2.4, 2.2), 'Puff': at(F, u.x, u.y, 1.2, 2.9), 'Metaphase set': at(F, B.c.x, B.c.y + 0.4 * F.ppu, 3.6, 2.7) }; }
});
})();
