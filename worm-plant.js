/* ============================================================
   WORM AND PLANT — 3D models, built with sculpt.js
   (loaded before app.js; `orgGroup`, `clearOrgGroup`, `mutantViewActive`
   live there)

     buildWormModel(group?)    adult C. elegans hermaphrodite, lying on its side
     buildPlantModel(group?)   flowering Arabidopsis thaliana with its roots

   Meshes are named after the part ids in data/*.json; the worm's
   see-through skin is 'body'. Each builder returns { id: Vector3 }.
   ============================================================ */

/* ============================================================
   C. ELEGANS     head at -x, back (dorsal) at +y, belly at -y
   ============================================================ */
const WORM = (() => {
  if(typeof THREE === 'undefined') return null;
  const V = Sculpt.V, pts = [];
  for(let i = 0; i <= 40; i++){ const t = i / 40; pts.push(V((t - 0.5) * 4.0, Math.sin(t * Math.PI * 1.9) * 0.38 * (1 - t * 0.18), Math.sin(t * Math.PI * 2.3) * 0.07)); }
  const curve = new THREE.CatmullRomCurve3(pts), K = [[0, 0.03], [0.015, 0.05], [0.05, 0.079], [0.13, 0.112], [0.3, 0.132], [0.52, 0.142], [0.72, 0.13], [0.84, 0.1], [0.91, 0.064], [0.96, 0.028], [1, 0.004]];
  const keyed = (keys, t) => { let i = 1; while(i < keys.length - 1 && keys[i][0] < t) i++; const a = keys[i - 1], b = keys[i]; return Sculpt.lerp(a[1], b[1], Sculpt.clamp((t - a[0]) / (b[0] - a[0]), 0, 1)); };
  const radius = t => (keyed(K, t - 0.015) + keyed(K, t) * 2 + keyed(K, t + 0.015)) / 4;
  // a point inside the worm: t along the body, d toward the back, l to the side
  const frame = t => { t = Sculpt.clamp(t, 0, 1); const T = curve.getTangentAt(t), D = V(-T.y, T.x, 0).normalize(); return { C: curve.getPointAt(t), T, D, L: V().crossVectors(T, D).normalize() }; };
  const at = (t, d, l) => { const f = frame(t); return f.C.addScaledVector(f.D, d || 0).addScaledVector(f.L, l || 0); };
  const basis = (t, d, l) => { const f = frame(t); return new THREE.Matrix4().makeBasis(f.T, f.D, f.L).setPosition(at(t, d, l)); };
  return { curve, radius, at, basis, keyed };
})();

function buildWormModel(targetGroup){
  let grp = targetGroup;
  if(!grp){ clearOrgGroup(); grp = orgGroup; }
  const S = Sculpt, V = S.V, W = WORM, H = S.hex, VU = 0.52; // VU: where the vulva is
  const tissue = o => S.mat(Object.assign({ rough: 0.45, coat: 0.4, coatRough: 0.3, glow: 0.3, detail: { h: 'sF(p*46.)', amp: 0.006, tint: 0.2 } }, o));
  const angDist = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

  // skin: glassy cuticle with fine rings and a raised seam (alae) on each side
  const skin = S.cached('worm-skin', () => S.loft(W.curve, (t, a) => W.radius(t) * (1 + 0.009 * Math.sin(t * Math.PI * 2 * 190) * S.smooth(0.02, 0.06, t)) + 0.0045 * S.bell(angDist(a, Math.PI / 2) * angDist(a, -Math.PI / 2), 0, 0.12) * S.smooth(0.04, 0.1, t) * S.smooth(0.95, 0.85, t) + 0.01 * S.bell(t, VU, 0.012) * S.bell(angDist(a, Math.PI), 0, 0.5),
    { fine: true, seg: 720, radial: 26, up: V(0, 1, 0), color: (t, a) => S.mix(H(0xd9cf9c), H(0xb9ad6e), S.smooth(0.15, 0.4, t) * S.smooth(0.95, 0.75, t) * 0.7) }));
  const bm = S.add(grp, skin, S.mat({ rough: 0.24, coat: 0.9, coatRough: 0.14, opacity: 0.9, glass: 0.36, glow: 0.4, depthWrite: false, env: 1.1, detail: { h: 'sF(p*34.)', amp: 0.004, tint: 0.12 } }), 'body', 2); bm.castShadow = true;

  // pharynx: mouth, first bulb, thin isthmus, grinding bulb
  const ph = [[0, 0.012], [0.04, 0.02], [0.12, 0.03], [0.36, 0.034], [0.46, 0.054], [0.54, 0.054], [0.64, 0.024], [0.76, 0.021], [0.84, 0.058], [0.93, 0.062], [1, 0.03]];
  S.add(grp, S.cached('worm-pharynx', () => { const l = Array.from({ length: 14 }, (_, i) => W.at(0.006 + i / 13 * 0.166, 0.004, 0));
    const body = S.loft(l, (t, a) => (W.keyed(ph, t - 0.02) + W.keyed(ph, t) * 2 + W.keyed(ph, t + 0.02)) / 4 * (1 + 0.05 * Math.cos(a * 3)), { seg: 130, radial: 30, color: t => S.mix(H(0xd8b48a), H(0xc78a62), S.bell(t, 0.5, 0.08) + S.bell(t, 0.9, 0.08)) });
    return body; }), tissue({ detail: { h: 'sF(p*40.)', amp: 0.003, tint: 0.3 } }), 'pharynx');

  // nervous system: the ring round the isthmus, its cell bodies, and the cords
  S.add(grp, S.cached('worm-nerve', () => { const p = [], r = S.rng(21), c = 0xb7a6ee, T0 = 0.118;
    for(let k = 0; k < 7; k++){ const q = [], w = 0.05 + r() * 0.02, o = (r() - 0.5) * 0.008; for(let i = 0; i <= 26; i++){ const a = i / 25 * Math.PI * 2 + k; q.push(W.at(T0 + o + 0.006 * Math.cos(a) + 0.002 * Math.sin(a * 3 + k), Math.cos(a) * w, Math.sin(a) * w)); } p.push({ g: S.loft(q, 0.0075, { seg: 90, radial: 7, round: false }), c }); }
    for(let i = 0; i < 90; i++){ const a = r() * 6.283, f = r() < 0.4, t = f ? 0.072 + r() * 0.035 : 0.128 + r() * 0.05, R = W.radius(t) * 0.76; p.push({ g: S.blob(0.0105 + r() * 0.0045, 0.12, 2, i, 7), c: r() < 0.5 ? 0xa793ea : 0xc9bdf5, m: S.place(W.at(t, Math.cos(a) * R - 0.012, Math.sin(a) * R).toArray(), 1) }); }
    const cord = (s, r0) => S.loft(Array.from({ length: 40 }, (_, i) => { const t = 0.12 + i / 39 * 0.8; return W.at(t, s * W.radius(t) * 0.86, 0.012); }), r0, { seg: 260, radial: 7 });
    p.push({ g: cord(-1, 0.0075), c }, { g: cord(1, 0.005), c });
    for(let i = 0; i < 56; i++){ const t = 0.18 + i / 56 * 0.72; p.push({ g: S.blob(0.0105, 0.1, 2, i, 6), c: 0xa793ea, m: S.place(W.at(t, -W.radius(t) * 0.8, 0.012 + (r() - 0.5) * 0.02).toArray(), [1.4, 0.8, 1]) }); }
    return S.merge(p); }), tissue({ glow: 0.45 }), 'nerve');

  // intestine: twenty big granular cells in pairs, slowly twisting
  S.add(grp, S.cached('worm-gut', () => { const l = Array.from({ length: 50 }, (_, i) => { const t = 0.176 + i / 49 * 0.74, m = S.smooth(0.2, 0.3, t) * S.smooth(0.88, 0.76, t); return W.at(t, 0.03 * m + 0.012 * Math.sin(t * 22) * m, 0.042 * m); }), r = t => 0.047 * S.smooth(-0.04, 0.05, t) * (1 - 0.45 * S.smooth(0.82, 1, t));
    return S.loft(l, (t, a) => r(t) * (1 + 0.13 * Math.sqrt(Math.abs(Math.sin(t * Math.PI * 9.5))) - 0.06 - 0.09 * S.bell(angDist((a - t * 5) * 2, 0), 0, 0.22)) * (1 + 0.04 * S.noise(t * 90, Math.cos(a) * 3, Math.sin(a) * 3)), { seg: 420, radial: 34, color: (t, a, x, y, z) => { const k = S.noise(x * 60, y * 60, z * 60); return S.shade(S.mix(H(0xa9824a), H(0x6b4a22), S.clamp(0.5 + k * 0.9, 0, 1)), 1); } }); }), tissue({ glow: 0.2, detail: { h: 'sC(p*70.)', amp: 0.007, tint: 0.35 } }), 'intestine');

  // gonad: two U-shaped arms. Germ cells are born at the tip of each arm,
  // travel round the bend, and grow into a row of boxy eggs beside the uterus.
  S.add(grp, S.cached('worm-gonad', () => { const p = [];
    [1, -1].forEach(s => { const q = [], a = (u, d, l) => q.push(W.at(VU + s * u, d, l));
      a(0.055, 0.07, -0.05); a(0.1, 0.075, -0.052); a(0.16, 0.072, -0.052); a(0.21, 0.062, -0.05); a(0.242, 0.03, -0.045); a(0.245, -0.012, -0.042); a(0.222, -0.048, -0.042); a(0.17, -0.06, -0.042); a(0.12, -0.064, -0.04); a(0.075, -0.066, -0.035); a(0.045, -0.066, -0.025);
      p.push(S.loft(q, (t, an) => { const egg = S.smooth(0.56, 0.64, t), f = (t - 0.56) / 0.44 * 7, w = Math.abs(f % 1 - 0.5) * 2; return S.lerp(0.02 + 0.016 * S.smooth(0, 0.4, t), 0.032 + 0.014 * S.smooth(0.6, 0.95, t), egg) * (1 - egg * 0.24 * Math.pow(w, 5)) * (1 + (1 - egg) * 0.07 * Math.sin(t * 190) * Math.sin(an * 7 + Math.floor(t * 60) * 1.57)) * (1 - 0.55 * S.bell(t, 0.965, 0.018)); },
        { seg: 420, radial: 28, color: t => { const egg = S.smooth(0.56, 0.64, t), w = Math.abs(((t - 0.56) / 0.44 * 7) % 1 - 0.5) * 2; return S.mix(S.mix(H(0xb3a988), H(0xd0b578), egg), H(0xb08f58), egg * Math.pow(w, 6) * 0.8); } })); });
    [-0.034, -0.012, 0.01, 0.032].forEach((u, i) => p.push({ g: S.blob(1, 0.05, 2.5, i, 20, i % 2 ? 0xd9c690 : 0xcdb67c), m: W.basis(VU + u, -0.062 + (i % 2) * 0.03, -0.012 - (i % 2) * 0.03).multiply(new THREE.Matrix4().makeScale(0.05, 0.033, 0.033)) })); // embryos waiting in the uterus
    return S.merge(p); }), tissue({ glow: 0.35 }), 'gonad');

  // vulva: a slit between two soft lips on the belly
  const lips = S.cached('worm-vulva', () => S.surface((x, y, z) => { let d = S.smin(S.ell(Math.abs(x), y, z, 0.019, 0, 0, 0.021, 0.024, 0.036), S.ell(x, y, z, 0, 0.022, 0, 0.055, 0.022, 0.042), 0.02); return S.smax(d, -S.ell(x, y, z, 0, -0.028, 0, 0.0055, 0.024, 0.026), 0.008); }, [[-0.07, -0.04, -0.055], [0.07, 0.055, 0.055]], 0.0045, { color: (x, y) => S.mix(H(0xc98f6e), H(0x8e4f3a), S.smooth(0.012, 0, Math.abs(x)) * S.smooth(0.01, -0.01, y)), ao: 0.02 }));
  const put = (name, t, k, m) => { const o = S.add(grp, lips, m, name); W.basis(t, -W.radius(t) - 0.004, 0).decompose(o.position, o.quaternion, o.scale); o.scale.setScalar(k); };
  put('vulva', VU, 1, tissue({ detail: { h: 'sF(p*120.)', amp: 0.002, tint: 0.2 } }));
  // MUTANT: Multivulva (Muv), caused by hyperactive let-60/Ras. Extra
  // vulva-like bumps form along the belly.
  if(mutantViewActive) [0.37, 0.45, 0.6].forEach((t, i) => put('muv-bump', t, 1.05 + 0.12 * (i % 2), tissue({ color: 0xffd0c0 })));

  return { pharynx: W.at(0.09), nerve: W.at(0.118), gonad: W.at(0.42, -0.05, -0.05), vulva: W.at(VU, -W.radius(VU)), intestine: W.at(0.62, 0.03, 0.04) };
}

/* ============================================================
   ARABIDOPSIS     soil surface at y = -1.1
   ============================================================ */
const PLANT_SOIL = -1.1;
// A leaf: narrow stalk, spoon-shaped blade, branching veins, shallow teeth.
// Grows from the origin along +x. kind: 'rosette' | 'cauline' | 'cotyledon'
function plantLeafGeo(L, W, lift, seed, kind){
  const S = Sculpt, H = S.hex, st = kind === 'cauline' ? 0.02 : kind === 'cotyledon' ? 0.4 : 0.3, r = S.rng(seed), bend = (r() - 0.5) * 0.18, tw = (r() - 0.5) * 0.5, old = r();
  const width = u => { if(u < st) return 0.016 * (0.8 + 0.6 * u / st) + 0.0; const q = (u - st) / (1 - st); return 0.02 * (1 - q) + W * Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(q, kind === 'cauline' ? 0.62 : kind === 'cotyledon' ? 1.1 : 1.7))), kind === 'cauline' ? 0.78 : 0.56) * (kind === 'rosette' ? 1 + 0.05 * Math.sin(q * 34) * S.smooth(0.2, 0.4, q) : 1); };
  // vein pattern: midrib plus side veins that curve toward the tip
  const vein = (u, a) => { const q = (u - st) / (1 - st), side = Math.pow(Math.abs(Math.sin((q * 5.5 - a * 1.15 + (kind === 'cotyledon' ? 0.3 : 0)) * Math.PI)), 14) * S.smooth(0.05, 0.15, q) * S.smooth(0.98, 0.8, a) * S.smooth(1, 0.85, q); return Math.max(S.bell(a, 0, 0.045 + 0.05 * (1 - S.clamp(q, 0, 1))), side * 0.6); };
  return S.sheet((u, v) => { const a = v * 2 - 1, w = width(u), A = Math.abs(a), q = S.clamp((u - st) / (1 - st), 0, 1), x = L * u;
    const n = vein(u, A), puff = 0.02 * (1 - n) * S.smooth(0, 0.3, q) * (W / 0.17);
    return [x * (1 - 0.06 * u), lift * Math.sin(u * Math.PI * 0.72) * L - (kind === 'rosette' ? 0.05 : 0.12) * L * u * u * u + (A * A * w * (u < st ? 0.9 : 0.35)) + puff + 0.012 * S.noise(x * 9, a * 3, seed) * q + a * w * tw * u - 0.05 * L * q * A * A * 0.4, a * w + bend * u * u * L]; },
    54, 22, (u, v) => { const a = Math.abs(v * 2 - 1), q = S.clamp((u - st) / (1 - st), 0, 1), n = vein(u, a); let c = S.mix(H(0x44701f), H(0x2f5a17), S.smooth(0.1, 0.8, q)); c = S.mix(c, H(0x86a84a), Math.max(n * 0.6, u < st ? 0.55 : 0)); c = S.mix(c, H(0x7a5a3c), S.smooth(0.85, 1, Math.max(a, q)) * 0.3 * old); return S.shade(c, 1 + 0.25 * S.fbm(u * 9, v * 5, seed, 3)); });
}
function plantFlowerGeo(){ // 4 sepals, 4 petals in a cross, 6 stamens, 1 pistil
  const S = Sculpt, H = S.hex, V = S.V, p = [];
  for(let i = 0; i < 4; i++){ const a = i * Math.PI / 2;
    p.push({ g: S.sheet((u, v) => { const k = v * 2 - 1, w = 0.021 * Math.sin(Math.PI * Math.pow(u * 0.96 + 0.02, 0.8)), o = 0.012 + 0.03 * Math.sin(u * 1.9); return [o - k * k * 0.006, u * 0.062, k * w]; }, 14, 8, (u) => S.mix(H(0x6d9a3c), H(0x9dbb62), u)), m: S.place([0, 0, 0], 1, [0, a + Math.PI / 4, 0]) });
    p.push({ g: S.sheet((u, v) => { const k = v * 2 - 1, w = u < 0.35 ? 0.007 + 0.012 * u : 0.0112 + 0.034 * Math.pow(Math.sin(Math.PI * Math.min(1, (u - 0.35) / 0.65 * 0.86)), 0.7), b = S.smooth(0.3, 0.75, u); return [0.01 + 0.02 * u + 0.085 * Math.max(0, u - 0.3) * (0.35 + b), 0.07 * Math.min(1, u * 1.9) + 0.012 * u - 0.028 * Math.max(0, u - 0.6) * 2 + 0.006 * k * k * b, k * w]; }, 26, 14, (u) => S.mix(H(0xb9c78e), H(0xdcdcd4), S.smooth(0.15, 0.5, u))), m: S.place([0, 0, 0], 1, [0, a, 0]) }); }
  for(let i = 0; i < 6; i++){ const a = i * Math.PI / 3 + 0.3, h = i % 3 === 0 ? 0.07 : 0.086, x = Math.cos(a), z = Math.sin(a); p.push({ g: S.loft([V(x * 0.009, 0, z * 0.009), V(x * 0.017, h * 0.6, z * 0.017), V(x * 0.02, h, z * 0.02)], 0.0022, { seg: 12, radial: 6 }), c: 0xe9efd2 }, { g: S.blob(1, 0.15, 2, i, 9), c: 0xe6b91e, m: S.place([x * 0.021, h + 0.004, z * 0.021], [0.0062, 0.0105, 0.0062]) }); }
  p.push({ g: S.loft([V(0, -0.004, 0), V(0, 0.05, 0), V(0, 0.092, 0)], t => 0.0072 + 0.0025 * S.bell(t, 1, 0.1), { seg: 24, radial: 12 }), c: 0x9fbf62 }, { g: S.blob(0.0098, 0.3, 5, 3, 10), c: 0xe3e6b4, m: S.place([0, 0.093, 0], [1, 0.6, 1]) });
  return S.merge(p);
}

function buildPlantModel(targetGroup){
  let grp = targetGroup;
  if(!grp){ clearOrgGroup(); grp = orgGroup; }
  const S = Sculpt, V = S.V, H = S.hex, GA = 2.39996;
  const green = o => S.mat(Object.assign({ rough: 0.55, glow: 0.22, detail: { h: 'sF(p*vec3(90.,22.,90.))', amp: 0.0014, tint: 0.2 } }, o));

  // --- soil: crumbly clod with grit ---
  const clod = S.cached('plant-soil', () => S.surface((x, y, z) => S.smax(S.ell(x, y, z, 0, -1.2, 0, 0.92, 0.19, 0.88), y - PLANT_SOIL, 0.04) + 0.075 * S.fbm(x * 3.2, y * 3.2, z * 3.2, 3) + 0.04 * S.noise(x * 11, y * 11, z * 11) + 0.018 * S.noise(x * 25, y * 25, z * 25), [[-1.12, -1.5, -1.06], [1.12, -1.0, 1.06]], 0.024, { color: (x, y, z) => S.shade(S.mix(H(0x24180e), H(0x4b331e), S.clamp(0.5 + S.fbm(x * 8, y * 8, z * 8, 3), 0, 1)), 1), ao: 0.12 }));
  S.add(grp, clod, S.mat({ rough: 0.95, detail: { h: 'sF(p*38.)*.6+sC(p*60.)*.4', amp: 0.022, tint: 0.5 } }), null);
  S.add(grp, S.cached('plant-grit', () => S.merge(S.scatter(clod, 380, 5).map((h, i) => ({ g: S.blob(1, 0.45, 1.6, i * 3, 4), c: i % 41 === 0 ? 0xb8b0a0 : [0x3d2a19, 0x24180e, 0x5a4530, 0x4a3420, 0x33231a][i % 5], m: S.place(h.p.toArray(), 0.007 + 0.024 * h.u * h.u * h.u, [i, i * 2, i * 3]) })))), S.mat({ rough: 0.95, detail: { h: 'sF(p*60.)', amp: 0.01, tint: 0.3 } }), null);

  // --- roots. MUTANT: short-root (shr) loses a gene needed for the root's
  // tissue pattern and stem cells, so growth stops early.
  const rootsys = new THREE.Group(); rootsys.name = 'rootsys'; rootsys.position.y = PLANT_SOIL; grp.add(rootsys);
  const mut = mutantViewActive, root = S.cached(mut ? 'plant-root-shr' : 'plant-root', () => { const p = [], r = S.rng(33), cream = H(0xd8c49a), tip = H(0xf1ead2);
    const wander = (from, dir, len, n, w) => { const q = [from.clone()], d = dir.clone(); for(let i = 0; i < n; i++){ d.add(V((r() - 0.5) * w, -0.1 * w, (r() - 0.5) * w)).normalize(); q.push(q[i].clone().addScaledVector(d, len / n)); } return q; };
    const grow = (from, dir, len, rad, lev) => { const q = wander(from, dir, len, 9, lev ? 0.42 : 0.16), cv = new THREE.CatmullRomCurve3(q);
      p.push(S.loft(cv, t => rad * (1 - 0.72 * t) * (1 + 0.05 * Math.sin(t * 70)), { seg: Math.round(26 + len * 60), radial: lev > 1 ? 6 : 10, color: t => S.mix(cream, tip, S.smooth(0.6, 1, t)) }));
      if(lev > 1 || mut) return; const n = lev ? 4 : 17; for(let i = 0; i < n; i++){ const t = lev ? 0.25 + 0.6 * i / n : 0.1 + 0.8 * i / n, a = i * GA + r(), T = cv.getTangentAt(t); grow(cv.getPointAt(t), V(Math.cos(a), -0.42 - 0.3 * r(), Math.sin(a)).addScaledVector(T, 0.25).normalize(), (lev ? 0.2 : 0.62) * (1 - 0.55 * t) * (0.7 + 0.6 * r()), rad * (lev ? 0.55 : 0.42), lev + 1); } };
    grow(V(0, 0.03, 0), V(0, -1, 0), mut ? 0.36 : 1.3, mut ? 0.042 : 0.036, 0);
    if(mut) [0, 2.2, 4.1].forEach(a => { const q = [V(0, 0, 0), V(Math.cos(a) * 0.1, -0.1, Math.sin(a) * 0.1), V(Math.cos(a) * 0.17, -0.24, Math.sin(a) * 0.17)]; p.push(S.loft(q, t => 0.014 * (1 - 0.6 * t), { seg: 20, radial: 8, color: cream })); });
    return S.merge(p); });
  S.add(rootsys, root, S.mat({ rough: 0.6, glow: 0.3, detail: { h: 'sF(p*vec3(90.,24.,90.))', amp: 0.005, tint: 0.25 } }), 'root');
  S.hairs(rootsys, S.scatter(root, mut ? 200 : 900, 8, p => p.y < -0.16).map(h => ({ p: h.p, d: h.n.clone().add(V(0, -0.15, 0)), len: 0.022 + 0.022 * h.u, r: 0.0011 })), 0xeee4c8, null);

  // --- rosette: two seed leaves, then leaves in a spiral, oldest outside ---
  const leafMat = green({ side: THREE.DoubleSide, glow: 0.3, detail: { h: 'sC(p*70.)', amp: 0.0028, tint: 0.14 } });
  for(let i = 0; i < 16; i++){
    const cot = i < 2, k = i - 2, f = k / 13, L = cot ? 0.3 : 0.92 * (1 - 0.72 * f * f) * (0.9 + 0.1 * Math.sin(k * 5)), W = cot ? 0.075 : 0.165 * (1 - 0.6 * f * f), lift = cot ? 0.1 : 0.14 + 0.55 * f * f;
    const g = S.cached('plant-leaf-' + i, () => plantLeafGeo(L, W, lift, 40 + i, cot ? 'cotyledon' : 'rosette')), m = S.add(grp, g, leafMat, 'leaf');
    m.position.set(0, PLANT_SOIL + 0.06 + i * 0.005, 0); m.rotation.y = cot ? 0.6 + i * Math.PI : 1.1 + k * GA; m.rotation.z = cot ? 0.05 : 0.07 + 0.45 * f * f;
    if(!cot) S.hairs(m, S.scatter(g, 60, i, p => p.x > L * 0.35).map(h => ({ p: h.p, d: V(h.n.x * 0.2, 1, h.n.z * 0.2), len: 0.022 + 0.01 * h.u, r: 0.0011 })), 0xdfe8cf, null); // leaf hairs (trichomes)
  }

  // --- flowering stem, with two side branches in the axils of stem leaves ---
  const shoot = new THREE.Group(); shoot.name = 'shoot'; shoot.position.y = PLANT_SOIL; grp.add(shoot);
  const main = new THREE.CatmullRomCurve3([V(0, 0.02, 0), V(0.012, 0.6, 0.01), V(-0.015, 1.2, -0.012), V(0.012, 1.9, 0.01), V(0, 2.52, 0)]);
  const side = [[0.24, 0.7, 0.82], [0.36, 3.3, 0.66]].map(([t, a, l]) => { const o = main.getPointAt(t), x = Math.cos(a), z = Math.sin(a); return { t, a, c: new THREE.CatmullRomCurve3([o, V(o.x + x * 0.09, o.y + 0.14 * l, o.z + z * 0.09), V(o.x + x * 0.24, o.y + 0.55 * l, o.z + z * 0.24), V(o.x + x * 0.31, o.y + l, o.z + z * 0.31)]) }; });
  const flowers = [], pods = []; // { p, a, tilt, k } on their own little stalks
  const stalks = [], stalk = (c, t, a, len, up) => { const o = c.getPointAt(t), e = V(o.x + Math.cos(a) * len, o.y + len * up, o.z + Math.sin(a) * len); stalks.push({ g: S.loft([o, V(o.x + Math.cos(a) * len * 0.55, o.y + len * up * 0.4, o.z + Math.sin(a) * len * 0.55), e], t => 0.0058 - 0.0015 * t + 0.002 * S.smooth(0.9, 1, t), { seg: 14, radial: 7 }), c: 0x7da043 }); return e; };
  const raceme = (c, from, to, n, k, tip) => { for(let i = 0; i < n; i++){ const f = i / (n - 1), a = i * GA + from * 9; pods.push({ p: stalk(c, S.lerp(from, to, f), a, 0.1 * k * (1 - 0.35 * f), 0.75), a, k: k * (1 - 0.55 * f) }); }
    for(let i = 0; i < tip; i++){ const f = i / tip, a = i * GA + 1; flowers.push({ p: stalk(c, S.lerp(to + 0.02, 0.95, f), a, 0.105 * k * (1 - 0.35 * f), 0.8), a, k: k * (1.05 - 0.3 * f) }); } };
  raceme(main, 0.52, 0.8, 13, 1, 6); side.forEach(b => raceme(b.c, 0.42, 0.74, 6, 0.8, 4));
  const stemGeo = S.cached('plant-stem', () => { const col = t => S.mix(H(0x6d6a34), H(0x6f9a3a), S.smooth(0, 0.18, t)), p = [S.loft(main, (t, a) => (0.034 - 0.02 * t) * (1 + 0.05 * Math.cos(a * 5)), { seg: 160, radial: 20, color: col })];
    side.forEach(b => { p.push(S.loft(b.c, (t, a) => (0.018 - 0.009 * t) * (1 + 0.05 * Math.cos(a * 5)), { seg: 70, radial: 14, color: 0x6f9a3a })); const o = main.getPointAt(b.t); p.push({ g: plantLeafGeo(0.36, 0.062, 0.5, 90 + b.t * 10, 'cauline'), m: S.place([o.x + Math.cos(b.a) * 0.02, o.y - 0.01, o.z + Math.sin(b.a) * 0.02], 1, [0, -b.a, 0.3]) }); });
    return S.merge([...p, ...stalks]); });
  S.add(shoot, stemGeo, green({ side: THREE.DoubleSide }), 'stem');
  S.hairs(shoot, S.scatter(stemGeo, 200, 3, p => p.y < 0.8 && Math.hypot(p.x, p.z) < 0.05).map(h => ({ p: h.p, d: h.n, len: 0.03, r: 0.0012 })), 0xdfe8cf, null);

  // --- siliques: slim pods with a seam down each side and seeds showing ---
  const podGeo = S.cached('plant-pod', () => S.loft([V(0, 0, 0), V(0.006, 0.12, 0), V(0, 0.25, 0)], (t, a) => (0.0125 * Math.pow(Math.sin(Math.PI * S.clamp(0.06 + t * 0.9, 0, 1)), 0.35) * (1 + 0.1 * Math.abs(Math.sin(t * 60)) * Math.abs(Math.cos(a))) + 0.0016 * Math.pow(Math.abs(Math.sin(a)), 20)) * (t > 0.95 ? 0.7 : 1), { seg: 60, radial: 18, color: (t, a) => S.mix(S.mix(H(0x7ea548), H(0xa9bd62), t), H(0x5e8233), Math.pow(Math.abs(Math.sin(a)), 14) * 0.7) })), podMat = green({ glow: 0.28 });
  pods.forEach(o => { const m = S.add(shoot, podGeo, podMat, 'silique'); m.position.copy(o.p); m.scale.set(0.85 + 0.15 * o.k, 0.35 + 0.65 * o.k, 0.85 + 0.15 * o.k); m.rotation.set(0, -o.a, -0.42); });

  // --- flowers, buds, and the growing tip (shoot apical meristem) ---
  const fg = S.cached('plant-flower', plantFlowerGeo), fm = S.mat({ rough: 0.6, glow: 0.12, side: THREE.DoubleSide, detail: { h: 'sF(p*vec3(140.,60.,140.))', amp: 0.0015, tint: 0.08 } });
  flowers.forEach((o, i) => { const m = S.add(shoot, fg, fm, 'flower'); m.position.copy(o.p); m.scale.setScalar(1.05 * o.k); m.rotation.set(0, -o.a, -0.62 + 0.1 * (i % 3)); });
  const bud = S.cached('plant-bud', () => S.loft([V(0, 0, 0), V(0, 0.03, 0), V(0, 0.062, 0)], (t, a) => 0.021 * Math.pow(Math.sin(Math.PI * S.clamp(0.1 + 0.86 * t, 0, 1)), 0.7) * (1 - 0.12 * Math.pow(Math.abs(Math.sin(a * 2)), 12)), { seg: 26, radial: 28, color: (t, a) => S.mix(H(0x6c9438), H(0xc3d48c), S.smooth(0.75, 1, t) * 0.8) }));
  const budMat = green({}), top = main.getPointAt(1);
  const buds = (c, n, k) => { for(let i = 0; i < n; i++){ const a = i * GA, f = i / n, R = 0.058 * k * (1 - 0.45 * f), m = S.add(shoot, bud, budMat, 'flower'); m.position.set(c.x + Math.cos(a) * R, c.y - 0.05 + 0.045 * f, c.z + Math.sin(a) * R); m.scale.setScalar(k * (1 - 0.5 * f)); m.rotation.set(0, -a, -0.55 * (1 - f * 0.5)); } };
  buds(top, 11, 1); side.forEach(b => buds(b.c.getPointAt(1), 7, 0.75));
  const mer = S.add(shoot, S.cached('plant-meristem', () => S.surface((x, y, z) => { let d = S.smin(S.ell(x, y, z, 0, 0, 0, 0.026, 0.028, 0.026), S.cone(x, y, z, [0, -0.05, 0], [0, 0, 0], 0.013, 0.02), 0.02); for(let i = 0; i < 5; i++){ const a = i * GA; d = S.smin(d, S.ball(x, y, z, Math.cos(a) * 0.027, -0.012 - i * 0.002, Math.sin(a) * 0.027, 0.011 + i * 0.001), 0.008); } return d; }, [[-0.05, -0.07, -0.05], [0.05, 0.04, 0.05]], 0.0035, { color: (x, y) => S.mix(H(0x9cc25a), H(0xdcebaa), S.smooth(-0.02, 0.02, y)), ao: 0.02 })), green({ color: 0xb8c8a0, glow: 0.15, coat: 0.3, detail: { h: 'sC(p*260.)', amp: 0.0015, tint: 0.2 } }), 'meristem');
  mer.position.set(top.x, top.y + 0.035, top.z); mer.scale.setScalar(1.25);

  const w = p => V(p.x, p.y + PLANT_SOIL, p.z);
  return { root: V(0, mut ? -1.25 : -1.65, 0), leaf: V(-0.5, -1.0, 0.2), silique: w(pods[3].p), flower: w(flowers[1].p), meristem: w(mer.position) };
}
