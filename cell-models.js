/* ============================================================
   CELLS AND SMALLER — shapes for the Deep Zoom tab, built with sculpt.js
   (loaded before deepzoom.js, which places them, names them and adds the facts)

   Each function returns geometry from the shared cache, about 1-2 units wide.
   ============================================================ */
const CellShapes = (() => {
  if(typeof THREE === 'undefined') return {};
  const S = Sculpt, V = S.V, H = S.hex, GA = 2.39996;
  const once = (key, f) => () => S.cached('cell-' + key, f);
  const sphere = n => Array.from({ length: n }, (_, i) => { const y = 1 - 2 * (i + 0.5) / n, r = Math.sqrt(1 - y * y), a = i * GA; return [Math.cos(a) * r, y, Math.sin(a) * r]; }); // evenly spread directions
  const vary = (c, k, f) => (x, y, z) => S.shade(H(c), 1 + k * S.fbm(x * f, y * f, z * f, 3));

  /* ---- tissue: cells pressed against their neighbours ---- */
  function tissue(plant){
    const r = S.rng(plant ? 5 : 11), C = [], nx = plant ? 4 : 5, ny = plant ? 6 : 5;
    for(let j = 0; j < ny; j++) for(let i = 0; i < nx; i++){
      const off = j % 2 ? 0.25 : -0.25;
      C.push(plant ? [(i - (nx - 1) / 2 + off) * 0.56 + (r() - 0.5) * 0.08, (j - (ny - 1) / 2) * 0.31 + (r() - 0.5) * 0.03, 0]
                   : [(i - (nx - 1) / 2 + off) * 0.42 + (r() - 0.5) * 0.12, (j - (ny - 1) / 2) * 0.37 + (r() - 0.5) * 0.1, (r() - 0.5) * 0.12]);
    }
    const gap = plant ? 0.009 : 0.008, round = plant ? 0.035 : 0.07;
    const shape = (x, y, z) => { let b = 0, bd = 1e9; C.forEach((c, i) => { const d = (x - c[0]) ** 2 + (y - c[1]) ** 2 + (z - c[2]) ** 2; if(d < bd){ bd = d; b = i; } });
      const c = C[b]; let d = plant ? S.smax(S.smax(Math.abs(x - c[0]) - 0.32, Math.abs(y - c[1]) - 0.2, 0.04), Math.abs(z) - 0.17, 0.09) : S.ell(x, y, z, c[0], c[1], c[2], 0.36, 0.33, 0.24);
      for(let i = 0; i < C.length; i++){ if(i === b) continue; const e = C[i], X = e[0] - c[0], Y = e[1] - c[1], Z = e[2] - c[2], L = Math.sqrt(X * X + Y * Y + Z * Z); if(L > 0.75) continue; d = S.smax(d, ((x - (c[0] + e[0]) / 2) * X + (y - (c[1] + e[1]) / 2) * Y + (z - (c[2] + e[2]) / 2) * Z) / L + gap, round); }
      return d + (plant ? 0.004 : 0.012) * S.noise(x * 9, y * 9, z * 9); };
    const bx = plant ? 1.5 : 1.45;
    const cells = S.surface(shape, [[-bx, -1.12, -0.32], [bx, 1.12, 0.32]], 0.021, { ao: 0.05 });
    const nuclei = S.merge(C.flatMap((c, i) => { const p = plant ? [c[0] + 0.15 * (i % 2 ? 1 : -1), c[1] - 0.05, 0.03] : [c[0] + (r() - 0.5) * 0.08, c[1] + (r() - 0.5) * 0.08, c[2] + 0.02], R = plant ? 0.05 : 0.082; return [{ g: S.blob(R, 0.14, 2, i, 18), m: S.place(p, [1.1, 0.95, 0.95]) }]; }));
    const specks = []; C.forEach((c, i) => { for(let k = 0; k < (plant ? 13 : 26); k++){ const a = k * GA, q = 0.65 + 0.35 * r(); let p;
      if(plant){ const t = r() * 4, e = (r() - 0.5) * 2; p = t < 1 ? [0.23, e * 0.1] : t < 2 ? [-0.23, e * 0.1] : t < 3 ? [e * 0.2, 0.108] : [e * 0.2, -0.108]; specks.push({ g: S.blob(0.028, 0.12, 2, k, 9), m: S.place([c[0] + p[0], c[1] + p[1], (r() - 0.5) * 0.2], [1.2, 0.75, 1.1], [0, 0, r() * 3]) }); }
      else specks.push({ g: S.blob(0.011 + r() * 0.008, 0.15, 2, k, 6), c: [0xe0a34a, 0xc97b5a, 0xe6c98a][k % 3], m: S.place([c[0] + Math.cos(a) * 0.155 * q, c[1] + Math.sin(a) * 0.14 * q, c[2] + (r() - 0.5) * 0.18], [1.7, 1, 1], [0, 0, a * 2]) }); } });
    return { cells, nuclei, specks: S.merge(specks) };
  }
  const T = {}, tissuePart = (plant, part) => S.cached(`cell-tissue-${plant}-${part}`, () => (T[plant] = T[plant] || tissue(plant))[part]);

  /* ---- organelles ---- */
  const nucleus = once('nucleus', () => { const P = sphere(90); // pitted with ringed pores
    return S.surface((x, y, z) => { const l = Math.sqrt(x * x + y * y + z * z) || 1; let m = -1; for(const p of P){ const d = (x * p[0] + y * p[1] + z * p[2]) / l; if(d > m) m = d; } const a = Math.acos(Math.min(1, m)) * 0.5; return l - 0.5 - 0.02 * S.fbm(x * 5, y * 5, z * 5, 2) - 0.012 * S.bell(a, 0.03, 0.011) + 0.02 * S.bell(a, 0, 0.018); }, [[-0.56, -0.56, -0.56], [0.56, 0.56, 0.56]], 0.0165, { color: vary(0x8d7cc4, 0.3, 6), ao: 0.05 }); });
  const nucleolus = once('nucleolus', () => S.surface((x, y, z) => S.ball(x, y, z, 0, 0, 0, 0.27) - 0.075 * S.fbm(x * 7, y * 7, z * 7, 3) - 0.012 * S.noise(x * 34, y * 34, z * 34), [[-0.38, -0.38, -0.38], [0.38, 0.38, 0.38]], 0.0165, { color: vary(0xe0a63a, 0.5, 9), ao: 0.06 }));

  // mitochondrion: closed bean, and one cut open to show the folded inner membrane
  const bean = (x, y, z) => { const by = y - 0.05 * Math.cos(x * 5.5) + 0.03; return S.cone(x, by, z, [-0.17, 0, 0], [0.17, 0, 0], 0.092, 0.092) + 0.006 * S.noise(x * 14, y * 14, z * 14); };
  const mito = once('mito', () => S.surface(bean, [[-0.3, -0.16, -0.12], [0.3, 0.14, 0.12]], 0.013, { color: vary(0xc9763a, 0.35, 12), ao: 0.03 }));
  const mitoOpen = once('mito-open', () => S.surface((x, y, z) => { const d = bean(x, y, z), wave = x + 0.02 * Math.sin(y * 34 + x * 9), k = Math.round(wave / 0.043), side = k % 2 ? 1 : -1, yy = y - 0.05 * Math.cos(x * 5.5) + 0.03;
      const folds = S.smax(S.smax(Math.abs(wave - k * 0.043) - 0.0085, -side * yy - 0.052, 0.012), d + 0.012, 0.01), wall = Math.abs(d + 0.011) - 0.009;
      return S.smax(S.smin(wall, folds, 0.012), z - 0.022, 0.008); }, [[-0.3, -0.16, -0.12], [0.3, 0.14, 0.05]], 0.0068, { fine: true, color: (x, y, z) => S.shade(S.mix(H(0xc26a30), H(0xf0c07a), S.smooth(-0.012, -0.024, bean(x, y, z))), 1 + 0.25 * S.noise(x * 30, y * 30, z * 30)), ao: 0.035 }));

  // chloroplast: lens-shaped, with stacks of thylakoid discs (grana)
  const chloroplast = once('chloro', () => { const p = [{ g: S.surface((x, y, z) => S.smax(S.ell(x, y, z, 0, 0, 0, 0.21, 0.115, 0.14), z - 0.03, 0.012) + 0.0, [[-0.23, -0.13, -0.16], [0.23, 0.13, 0.05]], 0.012, { color: vary(0x4f8f35, 0.3, 14), ao: 0.02 }) }], r = S.rng(3);
    for(let i = 0; i < 11; i++){ const a = i * GA, q = Math.sqrt((i + 0.4) / 11), x = Math.cos(a) * q * 0.155, y = Math.sin(a) * q * 0.075; for(let k = 0; k < 4; k++) p.push({ g: S.blob(0.024, 0.06, 2, k, 9), c: k % 2 ? 0x1f5a1c : 0x35802a, m: S.place([x + (r() - 0.5) * 0.004, y - 0.018 + k * 0.012, 0.034], [1, 0.3, 0.8]) }); }
    return S.merge(p); });

  // rough ER: folded sheets wrapped round the nucleus (radius 0.5 at the origin)
  const erShape = (x, y, z) => { const l = Math.sqrt(x * x + y * y + z * z), w = 0.035 * S.noise(x * 5, y * 5, z * 5), q = l + w - 0.6, k = S.clamp(Math.round(q / 0.075), 0, 3), sheet = Math.abs(q - k * 0.075) - 0.015;
    const a = Math.atan2(y, x), end = 0.95 - k * 0.12 + 0.12 * Math.sin(k * 2.3 + z * 6), hole = 0.055 - Math.abs(S.noise(x * 7 + k * 5, y * 7, z * 7) - 0.75) * 0.5;
    const bridge = Math.max(Math.abs(q - 0.11) - 0.13, 0.028 - 0.06 * Math.max(0, S.noise(x * 6 + 9, y * 6, z * 6) - 0.45));
    return S.smax(S.smax(S.smin(S.smax(sheet, hole, 0.02), bridge, 0.02), (Math.abs(a + 0.15) - end) * l, 0.03), Math.abs(z) - 0.3 + 0.05 * k, 0.03); };
  const er = once('er', () => S.surface(erShape, [[0.05, -0.8, -0.36], [0.95, 0.72, 0.36]], 0.0155, { fine: true, color: vary(0xd08a5c, 0.35, 8), ao: 0.05 }));
  const ribosomes = once('ribo', () => S.merge(S.scatter(er(), 700, 6).map((h, i) => ({ g: S.blob(0.0095, 0.1, 2, i % 9, 5), m: S.place([h.p.x + h.n.x * 0.005, h.p.y + h.n.y * 0.005, h.p.z + h.n.z * 0.005], 1) }))));

  // Golgi: a stack of curved, flattened sacs with vesicles budding off the rims
  const golgi = once('golgi', () => { const r = S.rng(12), p = [S.surface((x, y, z) => { const R = Math.hypot(x, z * 1.35), h = y - 1.5 * R * R - 0.012 * S.noise(x * 9, y * 3, z * 9), k = S.clamp(Math.round(h / 0.047), -2, 3), ext = 0.25 - Math.abs(k) * 0.024 + 0.022 * S.noise(Math.atan2(z, x) * 1.6 + k * 3, k, 2); const d = R - ext; return S.smax(Math.abs(h - k * 0.047) - 0.0115 - 0.009 * S.smooth(-0.06, -0.012, d), d, 0.02); }, [[-0.32, -0.14, -0.25], [0.32, 0.34, 0.25]], 0.0098, { fine: true, color: (x, y, z) => S.shade(S.mix(H(0x3f9a7a), H(0x9adfb8), S.smooth(-0.1, 0.16, y - 1.5 * (x * x + z * z))), 1 + 0.2 * S.noise(x * 20, y * 20, z * 20)), ao: 0.035 })];
    for(let i = 0; i < 26; i++){ const a = i * GA, R = 0.27 + r() * 0.07; p.push({ g: S.blob(0.014 + r() * 0.014, 0.1, 2, i, 9), c: 0x7fcfa6, m: S.place([Math.cos(a) * R, 0.02 + r() * 0.2, Math.sin(a) * R * 0.75], 1) }); }
    return S.merge(p); });
  // loose vesicles, lysosomes and granules floating between the organelles
  const crowd = (key, n, keep, R) => S.cached('cell-crowd-' + key, () => { const r = S.rng(31), p = []; for(let t = 0; t < 9000 && p.length < n; t++){ const x = (r() * 2 - 1) * R[0], y = (r() * 2 - 1) * R[1], z = (r() * 2 - 1) * R[2]; if(!keep(x, y, z)) continue; p.push({ g: S.blob(0.006 + r() * r() * 0.024, 0.1, 2, p.length % 12, 7), c: [0xd9a7b0, 0x9fb7d9, 0xd8cfa0, 0xb39ad0][p.length % 4], m: S.place([x, y, z], 1) }); } return S.merge(p); });
  // cytoskeleton: thin fibres running out from the nucleus
  const fibres = once('fibres', () => { const r = S.rng(8); return S.merge(sphere(46).map(d => { const b = [d[1] * 0.12, -d[0] * 0.12, (r() - 0.5) * 0.1]; return S.loft([V(d[0] * 0.3, d[1] * 0.3, d[2] * 0.22), V(d[0] * 0.5 + b[0], d[1] * 0.5 + b[1], d[2] * 0.36), V(d[0] * 0.73, d[1] * 0.73, d[2] * 0.52)], 0.0028, { seg: 18, radial: 4 }); })); });

  /* ---- whole cells ---- */
  const animalShape = (x, y, z) => S.ell(x, y, z, 0, 0, 0, 0.86, 0.8, 0.64) - 0.11 * S.fbm(x * 1.9 + 3, y * 1.9, z * 1.9, 2) - 0.012 * S.noise(x * 11, y * 11, z * 11);
  const animalCell = once('animal', () => S.surface(animalShape, [[-1.05, -0.98, -0.8], [1.05, 0.98, 0.8]], 0.034, { ao: 0 }));
  const box = (x, y, z, a, b, c, k) => S.smax(S.smax(Math.abs(x) - a, Math.abs(y) - b, k), Math.abs(z) - c, k);
  const plantShape = (x, y, z) => box(x + 0.05 * y, y, z, 0.86 - 0.04 * y, 0.74 + 0.04 * x, 0.4, 0.13) + 0.02 * S.fbm(x * 3, y * 3, z * 3, 2);
  // a thick cellulose wall, front removed so the inside can be seen
  const plantWall = once('plantwall', () => S.surface((x, y, z) => { const d = plantShape(x, y, z); return S.smax(Math.abs(d + 0.03) - 0.034, z - 0.22 - 0.02 * S.noise(x * 6, y * 6, 1), 0.02); }, [[-1, -0.9, -0.5], [1, 0.9, 0.34]], 0.0215, { color: (x, y, z) => { const d = plantShape(x, y, z); return S.shade(S.mix(H(0x8fb04e), H(0xd3dfa0), S.smooth(-0.05, -0.01, d)), 1 + 0.25 * S.fbm(x * 9, y * 9, z * 9, 3)); }, ao: 0.1 }));
  const vacuole = once('vacuole', () => S.surface((x, y, z) => S.smax(plantShape(x, y, z) + 0.17, -S.ball(x, y, z, -0.52, -0.38, 0.05, 0.33), 0.12) + 0.03 * S.fbm(x * 3, y * 3, z * 3, 2), [[-0.8, -0.72, -0.35], [0.8, 0.72, 0.35]], 0.03, { ao: 0 }));

  /* ---- inside the nucleus ---- */
  const EYE = [0.45, 0.36, 0.815]; // the opening faces the starting camera
  const envelope = once('envelope', () => { const P = sphere(150); // two membranes joined at every pore
    return S.surface((x, y, z) => { const l = Math.sqrt(x * x + y * y + z * z) || 1; if(l < 0.55) return 0.7 - l; let m = -1; for(const p of P){ const d = (x * p[0] + y * p[1] + z * p[2]) / l; if(d > m) m = d; }
      const a = Math.acos(Math.min(1, m)) * 0.85, w = l + 0.012 * S.noise(x * 5, y * 5, z * 5); let d = S.smin(Math.abs(w - 0.86) - 0.012, Math.abs(w - 0.795) - 0.011, 0.012);
      d = S.smin(d, Math.max(Math.abs(w - 0.828) - 0.05, Math.abs(a - 0.05) - 0.013), 0.016); d = S.smax(d, 0.037 - a, 0.012);
      return S.smax(d, x * EYE[0] + y * EYE[1] + z * EYE[2] - 0.36 - 0.03 * S.noise(x * 7, y * 7, z * 7), 0.015); }, [[-0.92, -0.92, -0.92], [0.92, 0.92, 0.92]], 0.0165, { fine: true, color: (x, y, z) => S.shade(S.mix(H(0x5f78c9), H(0x93a8ea), S.smooth(0.8, 0.86, Math.hypot(x, y, z))), 1 + 0.25 * S.fbm(x * 7, y * 7, z * 7, 3)), ao: 0.06 }); });
  const chromatin = once('chromatin', () => { const r = S.rng(19), p = [], cols = [0xa78be0, 0xc79be6, 0x8fa0ea, 0xd6a4d8, 0x9a86d0, 0xb7b0f0, 0xcf8fc9, 0x8793dc]; // each chromosome keeps to its own patch
    cols.forEach((c, k) => { const d = sphere(8)[k], home = V(d[0] * 0.42, d[1] * 0.42, d[2] * 0.42), q = [home.clone()], dir = V(r() - 0.5, r() - 0.5, r() - 0.5).normalize();
      for(let i = 0; i < 64; i++){ const at = q[i]; dir.add(V(r() - 0.5, r() - 0.5, r() - 0.5).multiplyScalar(1.5)).addScaledVector(home.clone().sub(at), 2.2).normalize(); const n = at.clone().addScaledVector(dir, 0.085), nu = V(0.14, -0.12, 0.1), e = n.clone().sub(nu); if(e.length() < 0.35) n.copy(nu).addScaledVector(e.normalize(), 0.36); if(n.length() > 0.72) n.setLength(0.72); q.push(n); }
      p.push({ g: S.loft(q, t => 0.0105 + 0.0085 * Math.pow(Math.abs(Math.sin(t * 480)), 0.8), { fine: true, seg: 1000, radial: 5 }), c }); });
    return S.merge(p); });

  /* ---- a condensed chromosome: two chromatids of tightly looped fibre ---- */
  const chromatid = (x, y, z, s) => { const by = Math.abs(y), long = y > 0 ? 0.68 : 0.86, ax = s * (0.052 + 0.2 * Math.pow(S.clamp(by / 0.86, 0, 1), 1.25) + 0.02 * Math.sin(y * 5 + s)), t = Math.max(0, by - long + 0.12), R = 0.125 - 0.045 * S.bell(y, 0, 0.09); return Math.hypot(x - ax, t, (z - 0.03 * s * Math.sin(y * 3)) * 1.05) - R; };
  const chromosome = once('chromosome', () => S.surface((x, y, z) => { const d = S.smin(chromatid(x, y, z, 1), chromatid(x, y, z, -1), 0.025); if(d > 0.09) return d - 0.03; const a = Math.atan2(z, x - Math.sign(x) * (0.05 + 0.2 * Math.abs(y))); return d - 0.005 * Math.sin(y * 70 + a + 5 * S.noise(x * 6, y * 6, z * 6)) - 0.05 * S.fbm(x * 21, y * 21, z * 21, 2) - 0.012; }, [[-0.52, -1.02, -0.24], [0.52, 0.86, 0.24]], 0.0128, { color: (x, y, z) => { const b = Math.sin(y * 17 + 1.2) + 0.6 * Math.sin(y * 29 + 0.4) + 0.5 * S.noise(x * 10, y * 10, z * 10); return S.shade(S.mix(H(0xc79ad2), H(0x7a4590), S.smooth(-0.1, 0.5, b)), 1 + 0.35 * S.noise(x * 26, y * 26, z * 26)); }, ao: 0.055 }));
  const centromere = once('centromere', () => S.surface((x, y, z) => { const a = Math.abs(x); return S.smin(S.ell(a, y, z, 0.062, 0, 0, 0.085, 0.078, 0.098), S.ell(a, y, z, 0.145, 0, 0, 0.03, 0.05, 0.055), 0.03) - 0.03 * S.fbm(x * 16, y * 16, z * 16, 2) - 0.01 * Math.sin(y * 62); }, [[-0.24, -0.15, -0.16], [0.24, 0.15, 0.16]], 0.0095, { color: vary(0xe8799c, 0.5, 18), ao: 0.04 }));

  /* ---- DNA, atom by atom ----
     B-form helix: 10.5 base pairs a turn, 3.4 Å between pairs, 20 Å across,
     with a wide and a narrow groove. A = 1 ångström on screen. */
  const A = 0.034, N_BP = 27, SEQ = 'ATGCGTACCTGAAGTCTAGGCATTCGA';
  const PURINE = [[1.5, 0], [1.9, 1.3], [3.2, 1.6], [3.9, 0.4], [2.8, -0.5], [5.2, 0.5], [5.8, -0.7], [5, -1.8], [3.6, -1.7], [5.9, 1.6]], PYRIM = [[1.5, 0], [2.1, 1.2], [3.4, 1.3], [4.1, 0.1], [3.5, -1.1], [2.1, -1.1], [1.4, -2.1], [5.1, 0.4]];
  const BASE = { A: 0x35b765, T: 0xe04a4a, G: 0x3d86e6, C: 0xe6b52a }, PAIR = { A: 'T', T: 'A', G: 'C', C: 'G' };
  function dna(){
    const bases = [], rail = [], ball = [0, 1, 2].map(i => S.blob(1, 0.04, 2, i, 7));
    const atom = (list, p, r, c, k) => list.push({ g: ball[k % 3], c, m: S.place(p, r * A) });
    for(let i = 0; i < N_BP; i++){
      const th = i / 10.5 * Math.PI * 2, y = (i - (N_BP - 1) / 2) * 3.4, ph = 62.8 * Math.PI / 180;
      const pol = (R, a, dy) => [Math.cos(a) * R * A, (y + dy) * A, Math.sin(a) * R * A];
      [1, -1].forEach(s => { const b = s > 0 ? SEQ[i] : PAIR[SEQ[i]], a = th + s * ph, end = V(...pol(5.9, a, 0)), other = V(...pol(5.9, th - s * ph, 0)), u = other.clone().sub(end).normalize(), v = V(-Math.cos(th), 0, -Math.sin(th));
        (b === 'A' || b === 'G' ? PURINE : PYRIM).forEach((q, k) => { const p = end.clone().addScaledVector(u, q[0] * A).addScaledVector(v, q[1] * A); p.y += s * 0.25 * q[0] * A * 0.3; atom(bases, p.toArray(), 1.02, S.shade(H(BASE[b]), k % 3 === 0 ? 0.72 : 1), k); });
        // sugar ring, then the phosphate that links to the next letter
        [[5.9, 0, 0], [7.0, 0.1, 0.9], [7.5, -0.1, -0.7], [8.3, 0.02, 0.2], [8.9, 0.13, 1.1]].forEach((q, k) => atom(rail, pol(q[0], a + s * q[1], s * q[2]), 1.12, k === 1 ? 0xd9574a : 0x8b9dbd, k));
        const pa = a + s * 0.16, step = s * 0.3; atom(rail, pol(9.7, pa + step * 0.6, s * 2.0), 1.5, 0xe8913a, 1);
        atom(rail, pol(10.9, pa + step * 0.7, s * 2.6), 1.15, 0xd9574a, 0); atom(rail, pol(10.5, pa + step * 0.35, s * 1.1), 1.15, 0xd9574a, 2); atom(rail, pol(9.0, pa + step * 0.95, s * 2.9), 1.1, 0xd9574a, 1); });
      // hydrogen bonds: two between A and T, three between G and C
      const e1 = V(...pol(5.9, th + ph, 0)), e2 = V(...pol(5.9, th - ph, 0)), u = e2.clone().sub(e1).normalize(), v = V(-Math.cos(th), 0, -Math.sin(th)), pur = 'AG'.includes(SEQ[i]), n = 'GC'.includes(SEQ[i]) ? 3 : 2;
      for(let k = 0; k < n; k++) for(let j = 0; j < 2; j++){ const at = (pur ? 6.6 : 3.3) + j * 0.55, p = e1.clone().addScaledVector(u, at * A).addScaledVector(v, (1.3 - k * 1.5) * A); atom(bases, p.toArray(), 0.3, 0xf2f2f2, k); }
    }
    return { bases: S.merge(bases), rail: S.merge(rail) };
  }
  let D = null;
  const dnaPart = part => S.cached('cell-dna-' + part, () => (D = D || dna())[part]);

  return { tissuePart, nucleus, nucleolus, mito, mitoOpen, chloroplast, er, ribosomes, golgi, crowd, fibres, animalShape, animalCell, plantShape, plantWall, vacuole, envelope, chromatin, chromosome, centromere, dnaPart };
})();
