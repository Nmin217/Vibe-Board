/* ============================================================
   DEEPER ZOOM TIERS (v46) — realistic scenes from tissue down to DNA

   Each tier is shown the way scientists actually see that scale:
     • Tissue, Cell  — the same technique as the image the visitor
                       zoomed in from (DIC, fluorescence or TEM).
     • Organelle,
       Nucleus       — transmission electron microscopy: organelles are
                       too small for a light microscope to resolve.
     • Chromosome    — DAPI-stained chromosomes (fluorescence).
     • DNA           — atomic force microscopy, which "feels" single DNA
                       molecules and nucleosomes lying on a flat surface.

   Sizes are in real micrometres (µm) or nanometres (nm): each scene's
   frame says how many pixels one µm takes, so the scale bar is true.
   Uses the building blocks exported by microscopy.js.
   ============================================================ */
(function(){
'use strict';
if(typeof Microscopy === 'undefined') return;
const L = Microscopy._lib;
const { Specimen, makeRng, gaussBlur, lowFreq, clamp01, smooth, ell, ellS, poly, line, seg, blobPts,
  addPts, renderDIC, renderFluor, renderEM, drawMito, speckle, vignette, to255 } = L;
const TAU = Math.PI * 2;

// A frame that fits `minUm` micrometres across the viewer's shorter side.
const umFrame = minUm => (w, h) => ({ w, h, ppu: Math.min(w, h) / minUm });
const umPerPx = minUm => (W, H) => minUm / Math.min(W, H);
const at = (F, x, y, rxUm, ryUm) => ({ x: x / F.w, y: y / F.h, rx: rxUm * F.ppu / F.w, ry: ryUm * F.ppu / F.h });

/* ============================================================
   ANIMAL TISSUE: C. elegans intestinal epithelium
   Large polygonal cells, many with two nuclei (each with a big
   nucleolus), cytoplasm packed with refractile "gut granules".
   ============================================================ */
function animalLayout(F, cellUm, centered, key){
  const rng = makeRng(key), { w, h, ppu } = F, cs = cellUm * ppu, rowH = cs * 0.866;
  const ox = centered ? (w / 2) % cs - cs : -cs * 0.5, oy = centered ? (h / 2) % rowH - rowH : -rowH * 0.5;
  const nr = Math.ceil((h - oy) / rowH) + 2, nc = Math.ceil((w - ox) / cs) + 2;
  const grid = [], seeds = [];
  for(let r = 0; r < nr; r++){
    grid.push([]);
    for(let c = 0; c < nc; c++){
      const cx = ox + c * cs + (r % 2 ? cs / 2 : 0), cy = oy + r * rowH;
      const isCentre = centered && Math.abs(cx - w / 2) < 1 && Math.abs(cy - h / 2) < 1;
      const j = isCentre ? 0 : 0.24 * cs;
      const s = { x: cx + rng.range(-j, j), y: cy + rng.range(-j, j), i: seeds.length, tint: rng.range(-1, 1), centre: isCentre };
      grid[r].push(s); seeds.push(s);
    }
  }
  // nearest / second-nearest seed per pixel -> cell label + distance to the wall
  const lab = new Int32Array(w * h), wallD = new Float32Array(w * h);
  for(let y = 0; y < h; y++){
    const r0 = Math.round((y - oy) / rowH);
    for(let x = 0; x < w; x++){
      let d1 = 1e18, d2 = 1e18, s1 = null, s2 = null;
      for(let r = r0 - 1; r <= r0 + 1; r++){
        if(r < 0 || r >= nr) continue;
        const c0 = Math.round((x - ox - (r % 2 ? cs / 2 : 0)) / cs);
        for(let c = c0 - 1; c <= c0 + 1; c++){
          if(c < 0 || c >= nc) continue;
          const s = grid[r][c], dx = x - s.x, dy = y - s.y, d = dx * dx + dy * dy;
          if(d < d1){ d2 = d1; s2 = s1; d1 = d; s1 = s; } else if(d < d2){ d2 = d; s2 = s; }
        }
      }
      const i = y * w + x;
      lab[i] = s1 ? s1.i : -1;
      wallD[i] = s2 ? (d2 - d1) / (2 * Math.hypot(s2.x - s1.x, s2.y - s1.y)) : 1e6;
    }
  }
  const inCell = (x, y, idx) => { x |= 0; y |= 0; if(x < 0 || y < 0 || x >= w || y >= h) return true; return lab[y * w + x] === idx && wallD[y * w + x] > 0.8 * ppu; };
  // contents, in µm, placed only where they really fit inside their own cell
  seeds.forEach(s => {
    if(s.x < -cs || s.y < -cs || s.x > w + cs || s.y > h + cs){ s.skip = true; return; }
    const nN = rng() < 0.65 ? 2 : 1, nucR = rng.range(3.0, 3.6) * ppu, a = rng() * TAU;
    s.nuclei = [];
    for(let k = 0; k < nN; k++){
      const off = nN === 2 ? (k ? 1 : -1) * nucR * 1.15 : rng.range(-0.15, 0.15) * cs;
      const n = { x: s.x + Math.cos(a) * off, y: s.y + Math.sin(a) * off, r: nucR * rng.range(0.92, 1.06) };
      const na = rng() * TAU; n.nx = n.x + Math.cos(na) * n.r * 0.3; n.ny = n.y + Math.sin(na) * n.r * 0.3; n.nr = n.r * rng.range(0.34, 0.42);
      s.nuclei.push(n);
    }
    const inNuc = (x, y, pad) => s.nuclei.some(n => Math.hypot(x - n.x, y - n.y) < n.r + pad);
    const pick = (count, rLo, rHi, pad) => {
      const out = [];
      for(let t = 0; t < count * 4 && out.length < count; t++){
        const x = s.x + rng.range(-0.6, 0.6) * cs, y = s.y + rng.range(-0.6, 0.6) * cs, r = rng.range(rLo, rHi) * ppu;
        if(inCell(x, y, s.i) && !inNuc(x, y, r + pad * ppu)) out.push({ x, y, r, v: rng(), a: rng() * TAU, z: rng() });
      }
      return out;
    };
    const area = (cellUm * cellUm) / 900;
    s.granules = pick(Math.round(260 * area), 0.28, 0.62, 0.35);
    s.lipids = pick(Math.round(90 * area), 0.25, 0.65, 0.3);
    s.mitos = pick(Math.round(40 * area), 0.2, 0.2, 0.5);
  });
  return { seeds: seeds.filter(s => !s.skip), lab, wallD, ppu, cs };
}

function paintAnimal(S, F, A, mod){
  const { w, h, ppu } = F, sc = S.sc, n = w * h, { lab, wallD, seeds } = A;
  const tint = new Float32Array(seeds.length ? seeds[seeds.length - 1].i + 1 : 1);
  seeds.forEach(s => { tint[s.i] = s.tint; });
  const mem = (d, wUm) => 1 - smooth(0, wUm * ppu, d);            // 1 on the membrane, 0 inside
  if(mod === 'dic'){
    const R = S.raw('opd');
    for(let i = 0; i < n; i++){ const t = lab[i] >= 0 ? tint[lab[i]] || 0 : 0; R[i] = (0.11 + 0.025 * t) * (1 - mem(wallD[i], 0.5)) + 0.05 * mem(wallD[i], 0.35); }
    const o = S.ctx('opd');
    seeds.forEach(s => {
      s.granules.forEach(g => { ell(o, g.x, g.y, g.r, g.r * 0.9, g.a, 0.18 + 0.2 * g.v); ell(o, g.x - g.r * 0.2, g.y - g.r * 0.2, g.r * 0.45, g.r * 0.4, 0, 0.12); });
      s.nuclei.forEach(nu => { ellS(o, nu.x, nu.y, nu.r, nu.r * 0.96, 0, 0.06, 0.35 * ppu); ell(o, nu.nx, nu.ny, nu.nr, nu.nr, 0, 0.3); });
    });
    return;
  }
  if(mod === 'gfp'){ // elt-2::GFP is nuclear, in every intestinal cell
    const g = S.ctx('gfp'), au = S.ctx('auto'), R = S.raw('gfp');
    for(let i = 0; i < n; i++) R[i] = lab[i] >= 0 ? 0.025 * (1 + 0.4 * (tint[lab[i]] || 0)) * (1 - mem(wallD[i], 0.4)) : 0;
    seeds.forEach(s => {
      const lvl = 0.75 + 0.25 * s.tint;
      s.nuclei.forEach(nu => {
        g.globalAlpha = 0.62 * lvl; g.beginPath(); addPts(g, blobPts(makeRng(nu.x + ',' + nu.y), nu.x, nu.y, nu.r, nu.r * 0.95, 0, 0.04), true);
        addPts(g, blobPts(makeRng(nu.nx + ':' + nu.ny), nu.nx, nu.ny, nu.nr, nu.nr, 0, 0.08), true); g.fill('evenodd');
        ell(g, nu.nx, nu.ny, nu.nr * 0.9, nu.nr * 0.9, 0, 0.14 * lvl);   // nucleolus: dimmer
      });
      s.granules.forEach(gr => ell(au, gr.x, gr.y, gr.r, gr.r, 0, 0.18 * gr.v)); // gut-granule autofluorescence
    });
    return;
  }
  if(mod === 'bodipy'){
    const y = S.ctx('lipid'), yB = S.ctx('lipidBlur'), b = S.ctx('dapi'), au = S.ctx('auto'), rng = makeRng('animal-bodipy');
    seeds.forEach(s => {
      s.lipids.forEach(l => { if(l.z < 0.6){ ell(y, l.x, l.y, l.r, l.r, 0, 0.55 + 0.3 * l.v); ell(y, l.x - l.r * 0.2, l.y - l.r * 0.2, l.r * 0.5, l.r * 0.5, 0, 0.25); } else ell(yB, l.x, l.y, l.r * 1.4, l.r * 1.4, 0, 0.3); });
      s.nuclei.forEach(nu => {
        b.globalAlpha = 0.42; b.beginPath(); addPts(b, blobPts(rng, nu.x, nu.y, nu.r, nu.r * 0.95, 0, 0.04), true);
        addPts(b, blobPts(rng, nu.nx, nu.ny, nu.nr, nu.nr, 0, 0.08), true); b.fill('evenodd');
        for(let k = 0; k < 14; k++){ const a = rng() * TAU, d = rng() * nu.r * 0.8, x = nu.x + Math.cos(a) * d, yy = nu.y + Math.sin(a) * d; if(Math.hypot(x - nu.nx, yy - nu.ny) > nu.nr * 1.1) ell(b, x, yy, nu.r * 0.13, nu.r * 0.13, 0, 0.25); }
      });
    });
    const R = S.raw('auto');
    for(let i = 0; i < n; i++) R[i] = 0.03 * (1 - mem(wallD[i], 0.4));
    return;
  }
  // TEM
  const em = S.ctx('em'), luc = S.ctx('lucent'), R = S.raw('em'), rng = makeRng('animal-tem');
  for(let i = 0; i < n; i++) R[i] = 0.2 + 0.03 * (lab[i] >= 0 ? (tint[lab[i]] || 0) : 0) + 0.38 * mem(wallD[i], Math.max(0.06, 1.2 / ppu));
  seeds.forEach(s => {
    s.nuclei.forEach(nu => drawNucleusEM(S, rng, nu.x, nu.y, nu.r, F, { nucleolus: { x: nu.nx, y: nu.ny, r: nu.nr }, plant: false, detail: ppu > 30, noPores: ppu < 30 }));
    s.granules.forEach(g => { if(g.v < 0.7) ell(em, g.x, g.y, g.r, g.r * 0.9, g.a, 0.35 + 0.35 * g.v); else { ell(luc, g.x, g.y, g.r, g.r, 0, 0.8); ellS(em, g.x, g.y, g.r, g.r, 0, 0.35, Math.max(1, 0.04 * ppu)); } });
    s.lipids.slice(0, 6).forEach(l => ell(em, l.x, l.y, l.r * 1.2, l.r * 1.2, 0, 0.22));
    s.mitos.forEach(m => drawMito(S, rng, m.x, m.y, 0.75 * ppu, 0.24 * ppu, m.a));
  });
}

/* ============================================================
   PLANT TISSUE: Arabidopsis root cells in files (axis left-right)
   Thin cytoplasm pressed against the wall by a big vacuole, a
   nucleus held in cytoplasmic strands, small plastids.
   ============================================================ */
function plantLayout(F, fileUm, lenUm, centered, key){
  const rng = makeRng(key), { w, h, ppu } = F, fh = fileUm * ppu;
  const y0 = centered ? h / 2 - fh / 2 - Math.ceil((h / 2 - fh / 2) / fh) * fh : -rng() * fh;
  const cells = [];
  for(let y = y0, fi = 0; y < h; y += fh, fi++){
    const isMid = centered && Math.abs(y + fh / 2 - h / 2) < 1;
    const L0 = lenUm[0] * ppu, L1 = lenUm[1] * ppu;
    let x = isMid ? w / 2 - (L0 + L1) / 4 : -rng() * L1;
    if(isMid){ while(x > 0) x -= rng.range(L0, L1); }
    while(x < w){
      const len = isMid && x < w / 2 && x + (L0 + L1) / 2 > w / 2 - 1 ? (L0 + L1) / 2 : rng.range(L0, L1);
      const yy = y + rng.range(-0.04, 0.04) * fh;
      cells.push(plantCell(rng, ppu, x, yy, len, fh, Math.abs(x + len / 2 - w / 2) < 2 && isMid));
      x += len;
    }
  }
  return { cells, ppu };
}
function plantCell(rng, ppu, x, y, len, fh, centre){
  const c = { x0: x, y0: y, x1: x + len, y1: y + fh, centre, tint: rng.range(-1, 1) };
  const nr = rng.range(2.3, 2.8) * ppu;
  c.nuc = { x: x + len * rng.range(0.3, 0.7), y: y + fh * rng.range(0.35, 0.65), r: nr };
  c.nuc.nx = c.nuc.x + rng.range(-0.25, 0.25) * nr; c.nuc.ny = c.nuc.y + rng.range(-0.25, 0.25) * nr; c.nuc.nr = nr * 0.36;
  c.chromo = Array.from({ length: 8 + Math.floor(rng() * 3) }, () => { const a = rng() * TAU, d = rng.range(0.35, 0.8) * nr; return { x: c.nuc.x + Math.cos(a) * d, y: c.nuc.y + Math.sin(a) * d }; });
  // cytoplasmic strands from the nucleus to the cortex
  c.strands = Array.from({ length: 3 + Math.floor(rng() * 3) }, () => {
    const ex = rng() < 0.5 ? x + rng.range(0.05, 0.95) * len : (rng() < 0.5 ? x + 0.8 * ppu : x + len - 0.8 * ppu);
    const ey = ex === x + 0.8 * ppu || ex === x + len - 0.8 * ppu ? y + rng.range(0.1, 0.9) * fh : (rng() < 0.5 ? y + 0.8 * ppu : y + fh - 0.8 * ppu);
    const mx = (c.nuc.x + ex) / 2 + rng.range(-0.15, 0.15) * fh, my = (c.nuc.y + ey) / 2 + rng.range(-0.15, 0.15) * fh;
    return [{ x: c.nuc.x, y: c.nuc.y }, { x: mx, y: my }, { x: ex, y: ey }];
  });
  const corticalPt = () => {
    const per = 2 * (len + fh), t = rng() * per, inset = rng.range(0.4, 1.0) * ppu;
    if(t < len) return { x: x + t, y: y + inset };
    if(t < len + fh) return { x: x + len - inset, y: y + t - len };
    if(t < 2 * len + fh) return { x: x + (t - len - fh), y: y + fh - inset };
    return { x: x + inset, y: y + (t - 2 * len - fh) };
  };
  const nP = Math.round(len * fh / (ppu * ppu) / 12);
  c.plastids = Array.from({ length: nP }, () => ({ ...corticalPt(), r: rng.range(0.4, 0.8) * ppu, a: rng() * TAU }));
  c.puncta = Array.from({ length: nP * 3 }, () => ({ ...corticalPt(), r: rng.range(0.18, 0.35) * ppu, v: rng.range(0.4, 1), z: rng() }));
  c.lipids = Array.from({ length: Math.round(nP * 0.8) }, () => ({ ...corticalPt(), r: rng.range(0.2, 0.45) * ppu, z: rng() }));
  c.mitos = Array.from({ length: nP }, () => ({ ...corticalPt(), a: rng() < 0.5 ? 0 : Math.PI / 2 }));
  return c;
}
const rectPts = (x0, y0, x1, y1) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];

function paintPlant(S, F, A, mod){
  const { ppu } = F, sc = S.sc, rng = makeRng('plant-paint-' + mod);
  if(mod === 'dic'){
    const o = S.ctx('opd');
    A.cells.forEach(c => {
      const outer = rectPts(c.x0, c.y0, c.x1, c.y1), inset = 0.9 * ppu;
      poly(o, outer, 0.04 + 0.01 * c.tint);
      line(o, rectPts(c.x0 + inset, c.y0 + inset, c.x1 - inset, c.y1 - inset), 0.07, 1.4 * ppu, true); // cortical cytoplasm
      c.strands.forEach(st => line(o, st, 0.07, 0.55 * ppu));
      ellS(o, c.nuc.x, c.nuc.y, c.nuc.r, c.nuc.r * 0.92, 0, 0.08, 0.45 * ppu); ell(o, c.nuc.x, c.nuc.y, c.nuc.r, c.nuc.r * 0.92, 0, 0.06);
      ell(o, c.nuc.nx, c.nuc.ny, c.nuc.nr, c.nuc.nr, 0, 0.26);
      c.plastids.forEach(p => ell(o, p.x, p.y, p.r, p.r * 0.75, p.a, 0.16));
      c.puncta.forEach(p => ell(o, p.x, p.y, p.r, p.r, 0, 0.1 * p.v));
    });
    A.cells.forEach(c => line(o, rectPts(c.x0, c.y0, c.x1, c.y1), 0.2, 0.55 * ppu, true)); // cell walls
    return;
  }
  if(mod === 'gfp'){
    const pi = S.ctx('pi'), g = S.ctx('gfp'), gB = S.ctx('gfpBlur');
    A.cells.forEach(c => {
      const pts = rectPts(c.x0, c.y0, c.x1, c.y1), lvl = 0.75 + 0.3 * c.tint;
      for(let i = 0; i < 4; i++){ const a = pts[i], b = pts[(i + 1) % 4], k = 8; for(let j = 0; j < k; j++) seg(pi, a.x + (b.x - a.x) * j / k, a.y + (b.y - a.y) * j / k, a.x + (b.x - a.x) * (j + 1) / k, a.y + (b.y - a.y) * (j + 1) / k, rng.range(0.5, 0.8), 0.45 * ppu); }
      const inset = 0.9 * ppu;
      line(g, rectPts(c.x0 + inset, c.y0 + inset, c.x1 - inset, c.y1 - inset), 0.04 * lvl, 1.4 * ppu, true);
      c.strands.forEach(st => line(g, st, 0.05 * lvl, 0.5 * ppu));
      ellS(g, c.nuc.x, c.nuc.y, c.nuc.r + 0.4 * ppu, (c.nuc.r + 0.4 * ppu) * 0.92, 0, 0.09 * lvl, 0.8 * ppu); // cytoplasm cupping the (unlabelled, dark) nucleus
      c.puncta.forEach(p => { if(p.z < 0.65) ell(g, p.x, p.y, p.r, p.r, 0, 0.7 * p.v * lvl); else ell(gB, p.x, p.y, p.r * 1.6, p.r * 1.6, 0, 0.35 * p.v * lvl); });
    });
    return;
  }
  if(mod === 'bodipy'){
    const y = S.ctx('lipid'), yB = S.ctx('lipidBlur'), b = S.ctx('dapi'), wl = S.ctx('wall');
    A.cells.forEach(c => {
      line(wl, rectPts(c.x0, c.y0, c.x1, c.y1), 0.35, 0.45 * ppu, true);
      c.lipids.forEach(l => { if(l.z < 0.6){ ell(y, l.x, l.y, l.r, l.r, 0, 0.7); ell(y, l.x - l.r * 0.2, l.y - l.r * 0.2, l.r * 0.5, l.r * 0.5, 0, 0.3); } else ell(yB, l.x, l.y, l.r * 1.5, l.r * 1.5, 0, 0.35); });
      const nu = c.nuc;
      b.globalAlpha = 0.3; b.beginPath(); addPts(b, blobPts(rng, nu.x, nu.y, nu.r, nu.r * 0.92, 0, 0.04), true); addPts(b, blobPts(rng, nu.nx, nu.ny, nu.nr, nu.nr, 0, 0.08), true); b.fill('evenodd');
      c.chromo.forEach(ch => ell(b, ch.x, ch.y, 0.3 * ppu, 0.3 * ppu, 0, 0.7)); // chromocentres: bright DAPI spots typical of Arabidopsis
    });
    return;
  }
  // TEM
  const em = S.ctx('em'), luc = S.ctx('lucent');
  A.cells.forEach(c => {
    const inset = 0.25 * ppu, cyto = 0.9 * ppu;
    const vac = rectPts(c.x0 + inset + cyto, c.y0 + inset + cyto, c.x1 - inset - cyto, c.y1 - inset - cyto);
    em.globalAlpha = 0.2; em.beginPath(); addPts(em, rectPts(c.x0, c.y0, c.x1, c.y1), true); addPts(em, vac, true); em.fill('evenodd'); // cytoplasm: a thin layer around the vacuole
    poly(em, vac, 0.04);                                                // sparse vacuole contents
    luc.globalAlpha = 0.85; luc.beginPath(); addPts(luc, vac, true); luc.fill();
    line(em, vac, 0.3, Math.max(1, 0.012 * ppu), true);                 // tonoplast
    c.strands.forEach(st => line(em, st, 0.12, 0.5 * ppu));
    drawNucleusEM(S, rng, c.nuc.x, c.nuc.y, c.nuc.r, F, { nucleolus: { x: c.nuc.nx, y: c.nuc.ny, r: c.nuc.nr }, plant: true, chromo: c.chromo, detail: ppu > 30, noPores: ppu < 30 });
    c.plastids.forEach(p => { ell(em, p.x, p.y, p.r, p.r * 0.7, p.a, 0.16); ellS(em, p.x, p.y, p.r, p.r * 0.7, p.a, 0.25, Math.max(1, 0.02 * ppu)); ell(luc, p.x, p.y, p.r * 0.45, p.r * 0.35, p.a, 0.9); });
    c.mitos.filter((m, i) => i % 2 === 0).forEach(m => drawMito(S, rng, m.x, m.y, 0.5 * ppu, 0.2 * ppu, m.a));
  });
  A.cells.forEach(c => { line(em, rectPts(c.x0, c.y0, c.x1, c.y1), 0.24, 0.35 * ppu, true); line(em, rectPts(c.x0, c.y0, c.x1, c.y1), 0.25, Math.max(1, 0.05 * ppu), true); });
}

/* ---------------- a nucleus as seen by TEM ---------------- */
// opts: { nucleolus:{x,y,r}, plant, chromo:[{x,y}], detail, noPores }
function drawNucleusEM(S, rng, cx, cy, r, F, opts){
  const em = S.ctx('em'), ppu = F.ppu, sc = S.sc, o = opts || {};
  // nuclear pores: gaps in the double membrane, about every 0.35 µm; the
  // outline gets ~8 points per pore so a gap is a small notch, not the lot
  const per = TAU * r, nPores = o.noPores ? 0 : Math.max(6, Math.round(per / (0.35 * ppu)));
  const pts = blobPts(rng, cx, cy, r, r * 0.95, rng() * TAU, 0.03, Math.max(20, Math.ceil(nPores * 8 / 3)));
  poly(em, pts, 0.1);                                              // nucleoplasm (euchromatin)
  const mw = Math.max(1, 0.012 * ppu), gap = Math.max(1.5, 0.03 * ppu);
  const scale = (p, k) => ({ x: cx + (p.x - cx) * k, y: cy + (p.y - cy) * k });
  const inner = pts.map(p => scale(p, 1 - gap / r));
  const poreIdx = new Set();
  for(let k = 0; k < nPores; k++) poreIdx.add(Math.floor((k + rng.range(0.2, 0.8)) / nPores * pts.length));
  const runs = (P) => { // stroke the outline but leave out the pore positions
    let run = [];
    for(let i = 0; i <= P.length; i++){
      const j = i % P.length;
      if(poreIdx.has(j)){ if(run.length > 1) line(em, run, 0.42, mw); run = []; continue; }
      run.push(P[j]);
    }
    if(run.length > 1) line(em, run, 0.42, mw);
  };
  runs(pts); runs(inner);
  // heterochromatin: dark patches lining the envelope (not under pores) + clumps
  const rimW = (o.plant ? 0.08 : 0.18) * ppu;
  const poreList = [...poreIdx], step = Math.max(1, Math.round(inner.length / Math.max(30, per / (0.05 * ppu))));
  for(let i = 0; i < inner.length; i += step){
    if(poreList.some(pi => Math.abs(pi - i) < 2 || Math.abs(pi - i) > inner.length - 2)) continue; // pores stay clear of chromatin
    if(rng() < (o.plant ? 0.3 : 0.85)){ // a band of dark chromatin hugging the inner membrane, thickening in places
      const q = inner[(i + 1) % inner.length], ang = Math.atan2(q.y - inner[i].y, q.x - inner[i].x), th = rimW * (0.5 + 0.8 * Math.abs(Math.sin(i * 0.11 + 1.3) * Math.sin(i * 0.037)));
      const p = scale(inner[i], 1 - th / r * 0.6); ell(em, p.x, p.y, 0.07 * ppu, th * 0.6, ang, 0.2); }
  }
  if(o.plant && o.chromo) o.chromo.forEach(ch => ell(em, ch.x, ch.y, 0.32 * ppu, 0.28 * ppu, rng() * TAU, 0.38)); // chromocentres
  else for(let k = 0; k < 6; k++){ const a = rng() * TAU, d = rng() * 0.6 * r; ell(em, cx + Math.cos(a) * d, cy + Math.sin(a) * d, rng.range(0.1, 0.25) * ppu, rng.range(0.08, 0.18) * ppu, rng() * TAU, 0.22); }
  if(o.nucleolus){
    const nu = o.nucleolus;
    poly(em, blobPts(rng, nu.x, nu.y, nu.r, nu.r * 0.9, rng() * TAU, 0.12, 14), 0.42);
    if(o.detail){
      const g = Math.round(nu.r * nu.r / (0.025 * ppu * 0.025 * ppu) * 0.15);
      for(let k = 0; k < g; k++){ const a = rng() * TAU, d = Math.sqrt(rng()) * nu.r * 0.95; ell(em, nu.x + Math.cos(a) * d, nu.y + Math.sin(a) * d, 0.018 * ppu, 0.018 * ppu, 0, 0.2); } // granular component
      for(let k = 0; k < 3; k++){ const a = rng() * TAU, d = rng() * nu.r * 0.5; ell(S.ctx('lucent'), nu.x + Math.cos(a) * d, nu.y + Math.sin(a) * d, 0.12 * ppu, 0.1 * ppu, 0, 0.5); } // pale fibrillar centres
    }
  }
  return { pts, poreIdx: [...poreIdx] };
}

/* ---------------- tier scenes: tissue + cell ---------------- */
const FLUOR = {
  animal: {
    gfp: [{ name: 'gfp', color: [0.25, 1.0, 0.45], gain: 1.1, halo: 0.45, haloR: 7 }, { name: 'auto', color: [0.35, 0.45, 0.85], gain: 1, halo: 0.2 }],
    bodipy: [{ name: 'lipid', color: [0.72, 1.0, 0.3], gain: 1.2, halo: 0.4, haloR: 6 }, { name: 'lipidBlur', color: [0.72, 1.0, 0.3], gain: 1, sharp: 3.5, halo: 0.3, haloR: 9 },
      { name: 'dapi', color: [0.32, 0.5, 1.0], gain: 1.0, halo: 0.35, haloR: 7 }, { name: 'auto', color: [0.25, 0.3, 0.3], gain: 1, halo: 0.2 }]
  },
  plant: {
    gfp: [{ name: 'gfp', color: [0.25, 1.0, 0.45], gain: 1.2, halo: 0.5, haloR: 6 }, { name: 'gfpBlur', color: [0.25, 1.0, 0.45], gain: 1, sharp: 3, halo: 0.3, haloR: 8 },
      { name: 'pi', color: [0.95, 0.08, 0.4], gain: 0.55, halo: 0.25, haloR: 5 }],
    bodipy: [{ name: 'lipid', color: [0.72, 1.0, 0.3], gain: 1.2, halo: 0.4, haloR: 6 }, { name: 'lipidBlur', color: [0.72, 1.0, 0.3], gain: 1, sharp: 3.5, halo: 0.3, haloR: 9 },
      { name: 'dapi', color: [0.32, 0.5, 1.0], gain: 1.0, halo: 0.35, haloR: 7 }, { name: 'wall', color: [0.16, 0.18, 0.24], gain: 1, halo: 0.15 }]
  }
};
function renderMod(S, rng, kind, mod){
  if(mod === 'dic') return renderDIC(S, rng, { gain: 2.0 });
  if(mod === 'em') return renderEM(S, rng, { base: 0.8 });
  return renderFluor(S, rng, FLUOR[kind][mod] || FLUOR[kind].gfp);
}
['dic', 'gfp', 'bodipy', 'em'].forEach(mod => {
  [['tissue', 60, false], ['cell', 34, true]].forEach(([tier, minUm, centred]) => {
    Microscopy.registerTier(tier, 'worm', mod, {
      frame: umFrame(minUm), umPerPx: umPerPx(minUm),
      paint(S, F){ paintAnimal(S, F, animalLayout(F, 26, centred, 'worm-' + tier), mod); },
      render(S, rng){ return renderMod(S, rng, 'animal', mod); },
      anchors(F, w, h){
        const A = animalLayout(F, 26, centred, 'worm-' + tier);
        const s = A.seeds.reduce((b, c) => (Math.hypot(c.x - w * 0.45, c.y - h * 0.5) < Math.hypot(b.x - w * 0.45, b.y - h * 0.5) ? c : b));
        const nu = s.nuclei[0], g = s.granules.find(q => Math.hypot(q.x - s.x, q.y - s.y) > 6 * F.ppu) || s.granules[0];
        // a point on this cell's membrane: walk right from the seed until the wall
        let mx = s.x; while(mx < w - 2 && A.lab[(s.y | 0) * w + (mx | 0)] === s.i) mx++;
        const out = { 'Nucleus': at(F, nu.x, nu.y, nu.r / F.ppu * 1.1, nu.r / F.ppu * 1.1), 'Cell membrane': at(F, mx, s.y, 2.2, 2.2) };
        if(g && mod !== 'bodipy') out['Gut granules'] = at(F, g.x, g.y, 2, 2); // not stained by BODIPY/DAPI
        if(mod === 'bodipy' && s.lipids[0]) out['Lipid droplets'] = at(F, s.lipids[0].x, s.lipids[0].y, 2, 2);
        if(mod === 'gfp') out['elt-2::GFP'] = out['Nucleus'];
        return out;
      }
    });
    Microscopy.registerTier(tier, 'plant', mod, {
      frame: umFrame(centred ? 28 : 70), umPerPx: umPerPx(centred ? 28 : 70),
      paint(S, F){ paintPlant(S, F, plantLayout(F, 18, centred ? [34, 44] : [30, 70], centred, 'plant-' + tier), mod); },
      render(S, rng){ return renderMod(S, rng, 'plant', mod); },
      anchors(F, w, h){
        const A = plantLayout(F, 18, centred ? [34, 44] : [30, 70], centred, 'plant-' + tier);
        const c = A.cells.reduce((b, q) => { const d = (x) => Math.hypot((x.x0 + x.x1) / 2 - w / 2, (x.y0 + x.y1) / 2 - h / 2); return d(q) < d(b) ? q : b; });
        const out = { 'Nucleus': at(F, c.nuc.x, c.nuc.y, c.nuc.r / F.ppu * 1.15, c.nuc.r / F.ppu * 1.15), 'Cell wall': at(F, (c.x0 + c.x1) / 2, c.y0, 3, 1.4) };
        out['Vacuole'] = at(F, c.nuc.x < (c.x0 + c.x1) / 2 ? c.x0 + (c.x1 - c.x0) * 0.78 : c.x0 + (c.x1 - c.x0) * 0.22, (c.y0 + c.y1) / 2, 3, 3);
        if(mod === 'bodipy' && c.chromo[0]) out['Chromocenters'] = at(F, c.chromo[0].x, c.chromo[0].y, 0.8, 0.8);
        if(mod === 'gfp' && c.puncta[0]) out['GFP signal'] = at(F, c.puncta[0].x, c.puncta[0].y, 2, 2);
        return out;
      }
    });
  });
});

/* ============================================================
   ORGANELLE tier (TEM): a patch of cytoplasm beside the nucleus
   ============================================================ */
function organelleLayout(F, plant){
  const { w, h, ppu } = F;
  return {
    nuc: { x: 0.1 * w, y: 0.56 * h, r: 3.2 * ppu },
    er: { x: 0.52 * w, y: 0.74 * h, len: 3.6 * ppu, n: 4 },
    golgi: { x: 0.74 * w, y: 0.3 * h },
    mitos: [[0.4, 0.22, 0.3], [0.58, 0.45, -0.5], [0.88, 0.62, 1.3], [0.33, 0.88, 0.1], [0.94, 0.16, 0.7]].map(([u, v, a]) => ({ x: u * w, y: v * h, a })),
    plastid: plant ? { x: 0.86 * w, y: 0.86 * h } : null,
    lipid: plant ? null : { x: 0.86 * w, y: 0.84 * h, r: 0.55 * ppu },
    granule: plant ? null : { x: 0.62 * w, y: 0.12 * h, r: 0.4 * ppu },
    wall: plant ? { y: 0.035 * h } : null
  };
}
function drawER(S, rng, x, y, len, n, ppu){
  const em = S.ctx('em'), luc = S.ctx('lucent'), sc = S.sc;
  for(let k = 0; k < n; k++){
    const off = (k - (n - 1) / 2) * 0.28 * ppu, bend = rng.range(-0.12, 0.12);
    const curve = (d) => Array.from({ length: 30 }, (_, i) => { const u = i / 29 - 0.5; return { x: x + u * len, y: y + off + d + bend * len * (u * u - 0.25) }; });
    const a = curve(-0.03 * ppu), b = curve(0.03 * ppu);
    line(luc, curve(0), 0.25, 0.05 * ppu);
    line(em, a, 0.38, Math.max(1, 0.012 * ppu)); line(em, b, 0.38, Math.max(1, 0.012 * ppu));
    [a, b].forEach((c, side) => { // ribosomes stud the outer face: "rough" ER
      for(let i = 0; i < 70; i++){ const t = rng(), j = Math.min(28, Math.floor(t * 29)), p = c[j]; ell(em, p.x + rng.range(-0.01, 0.01) * ppu, p.y + (side ? 1 : -1) * 0.035 * ppu, 0.012 * ppu, 0.012 * ppu, 0, 0.45); }
    });
  }
}
function drawGolgi(S, rng, x, y, ppu){
  const em = S.ctx('em'), luc = S.ctx('lucent');
  for(let k = 0; k < 5; k++){
    const off = (k - 2) * 0.11 * ppu, half = (0.75 - Math.abs(k - 2) * 0.07) * ppu;
    const arc = (d) => Array.from({ length: 24 }, (_, i) => { const u = i / 23 * 2 - 1; return { x: x + u * half, y: y + off + d - 0.35 * ppu * (1 - u * u) }; });
    const top = arc(-0.022 * ppu), bot = arc(0.022 * ppu);
    em.globalAlpha = 0.2; em.beginPath(); addPts(em, top.concat(bot.slice().reverse()), true); em.fill();
    line(em, top, 0.36, Math.max(1, 0.012 * ppu)); line(em, bot, 0.36, Math.max(1, 0.012 * ppu));
    [top[0], top[23]].forEach(p => { ell(em, p.x, p.y + 0.02 * ppu, 0.05 * ppu, 0.045 * ppu, 0, 0.22); ellS(em, p.x, p.y + 0.02 * ppu, 0.05 * ppu, 0.045 * ppu, 0, 0.3, 1); }); // dilated rims
  }
  for(let k = 0; k < 14; k++){ const a = rng.range(-0.3, Math.PI + 0.3), d = rng.range(0.9, 1.25) * ppu; const vx = x + Math.cos(a) * d, vy = y - Math.sin(a) * d * 0.55; const r = rng.range(0.03, 0.05) * ppu; ell(luc, vx, vy, r, r, 0, 0.3); ellS(em, vx, vy, r, r, 0, 0.38, Math.max(1, 0.012 * ppu)); } // transport vesicles
}
function organelleScene(plant){
  return {
    technique: 'TEM',
    frame: umFrame(7), umPerPx: umPerPx(7),
    paint(S, F, rng){
      const { w, h, ppu } = F, O = organelleLayout(F, plant), em = S.ctx('em'), luc = S.ctx('lucent'), R = S.raw('em');
      for(let i = 0; i < w * h; i++) R[i] = 0.19;
      const nucInfo = drawNucleusEM(S, rng, O.nuc.x, O.nuc.y, O.nuc.r, F, { nucleolus: { x: O.nuc.x - 0.6 * ppu, y: O.nuc.y - 0.8 * ppu, r: 0.9 * ppu }, plant, chromo: plant ? Array.from({ length: 6 }, (_, k) => ({ x: O.nuc.x + Math.cos(k) * 2 * ppu, y: O.nuc.y + Math.sin(k * 1.7) * 2 * ppu })) : null, detail: true });
      const inNuc = (x, y) => Math.hypot(x - O.nuc.x, y - O.nuc.y) < O.nuc.r * 1.03;
      let vac = null;
      if(plant){
        vac = blobPts(rng, 0.62 * w, 1.05 * h, 2.2 * ppu, 1.3 * ppu, 0, 0.08, 16);
        luc.globalAlpha = 0.85; luc.beginPath(); addPts(luc, vac, true); luc.fill(); em.globalAlpha = 0.17; em.beginPath(); addPts(em, vac, true); em.fill();
        line(em, vac, 0.36, Math.max(1, 0.012 * ppu));
        em.globalAlpha = 0.26; em.fillRect(0, 0, w, O.wall.y); // cell wall
        for(let k = 0; k < 120; k++){ const x = rng() * w; seg(em, x, 0, x + rng.range(-0.3, 0.3) * ppu, O.wall.y, 0.05, 1); }
        seg(em, 0, O.wall.y + 0.02 * ppu, w, O.wall.y + 0.02 * ppu, 0.4, Math.max(1, 0.012 * ppu)); // plasma membrane
      }
      const inVac = (x, y) => { if(!vac) return false; let c = false; for(let i = 0, j = vac.length - 1; i < vac.length; j = i++){ const a = vac[i], b = vac[j]; if((a.y > y) !== (b.y > y) && x < (b.x - a.x) * (y - a.y) / (b.y - a.y) + a.x) c = !c; } return c; };
      speckle(S, rng, (x, y) => !inNuc(x, y) && !inVac(x, y) && (!O.wall || y > O.wall.y + 2), Math.round(w * h * 0.012 / (S.sc * S.sc)), 0, 0, w, h, 0.18, 0.4); // free ribosomes
      drawER(S, rng, O.er.x, O.er.y, O.er.len, O.er.n, ppu);
      drawGolgi(S, rng, O.golgi.x, O.golgi.y, ppu);
      O.mitos.forEach(m => drawMito(S, rng, m.x, m.y, 0.75 * ppu, 0.26 * ppu, m.a));
      if(O.lipid){ ell(em, O.lipid.x, O.lipid.y, O.lipid.r, O.lipid.r, 0, 0.2); }
      if(O.granule){ ell(em, O.granule.x, O.granule.y, O.granule.r, O.granule.r * 0.9, 0.4, 0.5); }
      if(O.plastid){ const p = O.plastid; ell(em, p.x, p.y, 0.9 * ppu, 0.6 * ppu, 0.3, 0.2); ellS(em, p.x, p.y, 0.9 * ppu, 0.6 * ppu, 0.3, 0.4, Math.max(1, 0.012 * ppu)); for(let k = 0; k < 3; k++) ell(luc, p.x + (k - 1) * 0.45 * ppu, p.y + (k - 1) * 0.13 * ppu, 0.22 * ppu, 0.28 * ppu, 0, 0.9); }
    },
    render(S, rng){ return renderEM(S, rng, { base: 0.82 }); },
    anchors(F){
      const O = organelleLayout(F, plant), ppu = F.ppu, m = O.mitos[1];
      const out = {
        'Nucleus': at(F, O.nuc.x + O.nuc.r * 0.45, O.nuc.y, 1.5, 1.5),
        'Endoplasmic reticulum': at(F, O.er.x, O.er.y, 1.9, 0.7),
        'Golgi apparatus': at(F, O.golgi.x, O.golgi.y - 0.2 * ppu, 0.95, 0.6),
        'Mitochondrion': at(F, m.x, m.y, 0.85, 0.5)
      };
      if(plant) out['Amyloplast'] = at(F, O.plastid.x, O.plastid.y, 1, 0.75);
      return out;
    }
  };
}
Microscopy.registerTier('organelle', 'worm', '*', organelleScene(false));
Microscopy.registerTier('organelle', 'plant', '*', organelleScene(true));
Microscopy.registerTier('organelle', 'fly', '*', organelleScene(false));

/* ============================================================
   NUCLEUS tier (TEM): one interphase nucleus
   ============================================================ */
function nucleusScene(plant){
  const layout = F => ({ x: F.w * 0.5, y: F.h * 0.5, r: 2.6 * F.ppu, nx: F.w * 0.5 - 0.7 * F.ppu, ny: F.h * 0.5 + 0.5 * F.ppu, nr: (plant ? 0.85 : 1.05) * F.ppu });
  return {
    technique: 'TEM',
    frame: umFrame(6.4), umPerPx: umPerPx(6.4),
    paint(S, F, rng){
      const { w, h, ppu } = F, N = layout(F), R = S.raw('em');
      for(let i = 0; i < w * h; i++) R[i] = 0.19;
      const chromo = plant ? Array.from({ length: 9 }, (_, k) => { const a = k / 9 * TAU + rng.range(-0.2, 0.2), d = rng.range(0.55, 0.85) * N.r; return { x: N.x + Math.cos(a) * d, y: N.y + Math.sin(a) * d }; }) : null;
      const info = drawNucleusEM(S, rng, N.x, N.y, N.r, F, { nucleolus: { x: N.nx, y: N.ny, r: N.nr }, plant, chromo, detail: true });
      this._pores = info;
      speckle(S, rng, (x, y) => Math.hypot(x - N.x, y - N.y) > N.r * 1.04, Math.round(w * h * 0.012 / (S.sc * S.sc)), 0, 0, w, h, 0.18, 0.4);
      // rough ER continuous with the outer nuclear membrane
      const em = S.ctx('em');
      for(let k = 0; k < 3; k++){
        const a0 = -0.5 + k * 0.25, pts = [];
        for(let i = 0; i < 26; i++){ const a = a0 + i * 0.03; const rr = N.r + (0.06 + i * 0.045) * ppu; pts.push({ x: N.x + Math.cos(a) * rr * 1.25, y: N.y + Math.sin(a) * rr }); }
        line(em, pts, 0.36, Math.max(1, 0.012 * ppu));
        pts.forEach((p, i) => { if(i % 2 === 0) ell(em, p.x + rng.range(-1, 1), p.y - 0.03 * ppu, 0.012 * ppu, 0.012 * ppu, 0, 0.45); });
      }
      drawMito(S, rng, 0.12 * w, 0.2 * h, 0.75 * ppu, 0.26 * ppu, 0.6);
      drawMito(S, rng, 0.88 * w, 0.82 * h, 0.7 * ppu, 0.25 * ppu, -0.4);
    },
    render(S, rng){ return renderEM(S, rng, { base: 0.82 }); },
    anchors(F){
      const N = layout(F), ppu = F.ppu;
      const pore = { x: N.x + Math.cos(-2.2) * N.r, y: N.y + Math.sin(-2.2) * N.r };
      const out = {
        'Nuclear envelope': at(F, N.x + N.r * 0.98, N.y + N.r * 0.15, 0.45, 0.9),
        'Nucleolus': at(F, N.nx, N.ny, N.nr / ppu * 1.1, N.nr / ppu * 1.05),
        'Nuclear pore': at(F, pore.x, pore.y, 0.35, 0.35)
      };
      out[plant ? 'Chromocenter' : 'Heterochromatin'] = plant ? at(F, N.x + Math.cos(TAU * 3 / 9) * 0.7 * N.r, N.y + Math.sin(TAU * 3 / 9) * 0.7 * N.r, 0.5, 0.5)
        : at(F, N.x - N.r * 0.9, N.y - N.r * 0.3, 0.45, 0.6);
      return out;
    }
  };
}
Microscopy.registerTier('nucleus', 'worm', '*', nucleusScene(false));
Microscopy.registerTier('nucleus', 'plant', '*', nucleusScene(true));
Microscopy.registerTier('nucleus', 'fly', '*', nucleusScene(false));

/* ============================================================
   CHROMOSOME tier (DAPI fluorescence)
   Worm: the 6 bivalents of a diakinesis oocyte (holocentric: no
   centromere constriction). Plant: a metaphase spread of all 10
   Arabidopsis chromosomes beside an interphase nucleus showing
   its bright chromocenters.
   ============================================================ */
const DAPI = [{ name: 'dapi', color: [0.45, 0.62, 1.0], gain: 1.05, sharp: 1.6, halo: 0.35, haloR: 6 }, { name: 'dapiBlur', color: [0.45, 0.62, 1.0], gain: 0.9, sharp: 3, halo: 0.3, haloR: 10 }];
// A chromatid as real DAPI shows it: slightly bent, fuzzy, unevenly bright
// (DNA packing varies along its length) -- a chain of overlapping blobs.
function chromatid(ctx, x0, y0, x1, y1, wid, v, rng, bend){
  const len = Math.hypot(x1 - x0, y1 - y0), n = Math.max(4, Math.round(len / (wid * 0.35)));
  const nx = -(y1 - y0) / (len || 1), ny = (x1 - x0) / (len || 1), b = (bend == null ? rng.range(-0.12, 0.12) : bend) * len;
  let ph = rng() * 6.28;
  for(let i = 0; i <= n; i++){
    const t = i / n, k = 4 * t * (1 - t) * b, end = Math.min(1, Math.min(t, 1 - t) * 6 + 0.55);
    const x = x0 + (x1 - x0) * t + nx * k, y = y0 + (y1 - y0) * t + ny * k;
    ell(ctx, x + rng.range(-0.06, 0.06) * wid, y + rng.range(-0.06, 0.06) * wid, wid * 0.5 * end * rng.range(0.85, 1.1), wid * 0.5 * end * rng.range(0.85, 1.1), 0, v * (0.55 + 0.25 * Math.sin(ph += rng.range(0.3, 0.9)) + 0.2 * rng()));
  }
}
function rod(ctx, x, y, len, wid, a, v, rng){ const c = Math.cos(a), s = Math.sin(a); chromatid(ctx, x - c * len / 2, y - s * len / 2, x + c * len / 2, y + s * len / 2, wid, v, rng); }
function wormBivalents(F){
  const { w, h, ppu } = F, rng = makeRng('worm-bivalents');
  return Array.from({ length: 6 }, (_, k) => {
    const a = k / 6 * TAU + 0.4, d = (k % 2 ? 1.6 : 2.4) * ppu;
    return { x: w / 2 + Math.cos(a) * d * 1.3, y: h / 2 + Math.sin(a) * d, len: rng.range(1.0, 1.5) * ppu, a: rng() * Math.PI, cross: rng() < 0.6, k };
  });
}
function interphaseNucleus(F){
  const { w, h, ppu } = F, rng = makeRng('ara-interphase'), x = 0.05 * w, y = 0.72 * h, r = 3.2 * ppu;
  const cc = [];
  while(cc.length < 10){ const a = rng() * TAU, d = Math.sqrt(rng()) * r * 0.78, c = { x: x + Math.cos(a) * d, y: y + Math.sin(a) * d };
    if(cc.every(q => Math.hypot(q.x - c.x, q.y - c.y) > 0.75 * ppu)) cc.push(c); } // chromocenters don't overlap
  return { x, y, r, cc };
}
function plantSpread(F){
  const { w, h, ppu } = F, rng = makeRng('ara-spread');
  // relative lengths of Arabidopsis chr 1-5; 2 and 4 are acrocentric (NOR on the short arm)
  const chr = [[1, 0.5], [0.72, 0.12], [0.85, 0.45], [0.68, 0.14], [0.9, 0.47]];
  const out = [];
  chr.forEach(([L, cen], i) => [0, 1].forEach(copy => {
    const k = i * 2 + copy, a = rng() * Math.PI;
    const gx = 0.32 + (k % 4) * 0.14, gy = 0.24 + Math.floor(k / 4) * 0.28;
    out.push({ x: gx * w + rng.range(-0.3, 0.3) * ppu, y: gy * h + rng.range(-0.3, 0.3) * ppu, len: L * 2.6 * ppu, cen, a, chr: i + 1 });
  }));
  return out;
}
Object.assign(L, { drawNucleusEM, chromatid, umFrame, umPerPx, at, DAPI }); // for microscopy-fly.js
Microscopy.registerTier('chromosome', 'worm', '*', {
  technique: 'DAPI fluorescence',
  frame: umFrame(8), umPerPx: umPerPx(8),
  paint(S, F){
    const { w, h, ppu } = F, b = S.ctx('dapi'), bB = S.ctx('dapiBlur'), rng = makeRng('worm-chr-paint');
    ell(bB, w / 2, h / 2, 4.4 * ppu, 3.6 * ppu, 0, 0.06);           // faint oocyte nucleoplasm
    wormBivalents(F).forEach(B => {
      const wid = 0.38 * ppu;
      // each bivalent = two homologous chromosomes joined by a crossover
      if(B.cross){ rod(b, B.x, B.y, B.len, wid, B.a, 0.42, rng); rod(b, B.x, B.y, B.len * 0.8, wid, B.a + Math.PI / 2 + rng.range(-0.3, 0.3), 0.42, rng); }
      else { const nx = -Math.sin(B.a) * wid * 0.55, ny = Math.cos(B.a) * wid * 0.55; rod(b, B.x + nx, B.y + ny, B.len, wid * 0.9, B.a, 0.4, rng); rod(b, B.x - nx, B.y - ny, B.len, wid * 0.9, B.a, 0.4, rng); }
      rod(bB, B.x, B.y, B.len, wid * 1.8, B.a, 0.12, rng);             // out-of-focus glow
    });
  },
  render(S, rng){ return renderFluor(S, rng, DAPI); },
  anchors(F){
    const B = wormBivalents(F);
    return { 'Bivalent': at(F, B[0].x, B[0].y, 1.0, 1.0), 'Holocentric chromosome': at(F, B[3].x, B[3].y, 1.0, 1.0) };
  }
});
Microscopy.registerTier('chromosome', 'plant', '*', {
  technique: 'DAPI fluorescence',
  frame: umFrame(9), umPerPx: umPerPx(9),
  paint(S, F){
    const { w, h, ppu } = F, b = S.ctx('dapi'), bB = S.ctx('dapiBlur'), rng = makeRng('ara-chr-paint');
    plantSpread(F).forEach(C => {
      const c = Math.cos(C.a), s = Math.sin(C.a), nx = -s * 0.17 * ppu, ny = c * 0.17 * ppu, wid = 0.3 * ppu;
      const p = t => ({ x: C.x + c * (t - 0.5) * C.len, y: C.y + s * (t - 0.5) * C.len });
      [1, -1].forEach(side => { // two sister chromatids, pinched together at the centromere
        const arm = (t0, t1) => { const a = p(t0), q = p(t1); if(t1 - t0 > 0.02) chromatid(b, a.x + side * nx, a.y + side * ny, q.x + side * nx, q.y + side * ny, wid, 0.38, rng, side * 0.04); };
        arm(0, C.cen - 0.05); arm(C.cen + 0.05, 1);
      });
      const cp = p(C.cen); ell(b, cp.x, cp.y, 0.38 * ppu, 0.3 * ppu, C.a, 0.45); // bright pericentromeric heterochromatin
      if(C.cen < 0.2){ const np = p(0.02); ell(bB, np.x, np.y, 0.25 * ppu, 0.25 * ppu, 0, 0.3); } // NOR / satellite on chr 2 and 4
    });
    // interphase nucleus at the edge with its chromocenters
    const N = interphaseNucleus(F);
    ell(bB, N.x, N.y, N.r, N.r * 0.9, 0, 0.16);
    N.cc.forEach(c => { ell(b, c.x, c.y, 0.32 * ppu, 0.3 * ppu, 0, 0.6); ell(bB, c.x, c.y, 0.4 * ppu, 0.4 * ppu, 0, 0.2); });
  },
  render(S, rng){ return renderFluor(S, rng, DAPI); },
  anchors(F){
    const C = plantSpread(F), a = C[0], c = Math.cos(a.a), s = Math.sin(a.a), b = C[4];
    return {
      'Centromere': at(F, a.x + c * (a.cen - 0.5) * a.len, a.y + s * (a.cen - 0.5) * a.len, 0.5, 0.5),
      'Sister chromatids': at(F, b.x, b.y, 1.3, 1.3),
      'Chromocenter': (() => { const N = interphaseNucleus(F), c = N.cc.reduce((best, q) => q.x > best.x ? q : best); return at(F, c.x, c.y, 0.55, 0.55); })()
    };
  }
});

/* ============================================================
   DNA tier (atomic force microscopy): chromatin "beads on a string"
   and bare DNA lying on flat mica, height shown with the classic
   dark-brown -> orange -> white AFM colour scale.
   ============================================================ */
function dnaPaths(F){
  const { w, h } = F, ppn = Math.min(w, h) / 300, rng = makeRng('afm-dna'); // px per nm, 300 nm across the short side
  const walk = (x, y, a, lenNm) => {
    const pts = [{ x, y }], step = 2 * ppn;
    for(let i = 0; i < lenNm / 2; i++){
      a += rng.gauss() * 0.28;                                        // worm-like chain, ~50 nm persistence length
      const cx = w / 2 - x, cy = h / 2 - y; if(x < 0.08 * w || x > 0.92 * w || y < 0.1 * h || y > 0.9 * h) a += 0.25 * Math.sin(Math.atan2(cy, cx) - a);
      x += Math.cos(a) * step; y += Math.sin(a) * step; pts.push({ x, y });
    }
    return pts;
  };
  const arrays = [walk(0.1 * w, 0.3 * h, 0.2, 900), walk(0.9 * w, 0.75 * h, Math.PI + 0.3, 800)];
  const beads = [];
  arrays.forEach((P, arr) => { let i = 12; while(i < P.length - 8){ beads.push({ ...P[i], i, arr }); i += Math.round(rng.range(11, 24)); } });
  const free = [walk(0.55 * w, 0.18 * h, 2.5, 260), walk(0.3 * w, 0.82 * h, -0.4, 200)];
  return { ppn, arrays, beads, free };
}
Microscopy.registerTier('dna', 'any', '*', {
  technique: 'AFM',
  frame: (w, h) => ({ w, h, ppu: Math.min(w, h) / 0.3 }),
  umPerPx: (W, H) => 0.3 / Math.min(W, H),
  paint(S, F){
    const D = dnaPaths(F), hgt = S.ctx('height'), ppn = D.ppn;
    D.arrays.concat(D.free).forEach(P => line(hgt, P, 0.32, 2.0 * ppn));   // DNA: ~2 nm tall
    D.beads.forEach(b => { ell(hgt, b.x, b.y, 5.5 * ppn, 5.5 * ppn, 0, 0.45); ell(hgt, b.x, b.y, 3.5 * ppn, 3.5 * ppn, 0, 0.25); }); // nucleosomes: ~11 nm wide
  },
  render(S, rng){
    const { w, h } = S, ppn = Math.min(w, h) / 300;
    const H = gaussBlur(S.field('height'), w, h, 1.6 * ppn);             // the AFM tip is blunt: everything looks wider
    const bg = lowFreq(w, h, rng, 4, 3, 0.015), img = new ImageData(w, h), p = img.data;
    let rowOff = 0;
    for(let y = 0, i = 0; y < h; y++){
      rowOff = rowOff * 0.9 + rng.gauss() * 0.004;                      // scan-line offsets
      for(let x = 0; x < w; x++, i++){
        const t = clamp01(0.16 + 1.25 * H[i] + bg[i] + rowOff + 0.012 * rng.gauss());
        p[i * 4] = to255(Math.min(1, t * 2.0)); p[i * 4 + 1] = to255(Math.min(1, Math.max(0, t * 2.0 - 0.55))); p[i * 4 + 2] = to255(Math.min(1, Math.max(0, t * 2.0 - 1.1)));
        p[i * 4 + 3] = 255;
      }
    }
    return img;
  },
  anchors(F){
    // nucleosome on the first array; linker DNA between two beads of the second
    const D = dnaPaths(F), b = D.beads[3], second = D.beads.filter(q => q.arr === 1), A = D.arrays[1];
    const j = Math.min(A.length - 1, Math.round((second[3].i + second[4].i) / 2)), f = D.free[0][Math.floor(D.free[0].length / 2)];
    return {
      'Nucleosome': at(F, b.x, b.y, 0.012, 0.012),
      'Linker DNA': at(F, A[j].x, A[j].y, 0.01, 0.01),
      'DNA double helix': at(F, f.x, f.y, 0.014, 0.014)
    };
  }
});
})();
