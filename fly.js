/* ============================================================
   FRUIT FLY — 3D models, life-cycle stages and workflow drawings
   (loaded after sculpt.js and before app.js, which calls these; shared
   globals such as `orgGroup` and `mutantViewActive` live in app.js)

     buildFlyModel(group?)       whole adult female fly (3D Anatomy, Deep Zoom)
     buildFlyBrainModel(group?)  the brain on its own ("Go inside the brain")
     buildFlyLarva / buildFlyPupa / buildFlyEgg   for the time-lapse
     FlyDiagrams                 lab-method step drawings

   Meshes are named after the part ids in data/drosophila.json; the outer
   skin is 'body'. Each builder returns { id: Vector3 }.
   Axes for the whole fly: head at -x, back at +y, left/right on z.
   Axes for the brain: x = left/right, +y = top, +z = front.
   ============================================================ */
const flyV = (x, y, z) => new THREE.Vector3(x, y, z);
const FLY_MIRROR = typeof THREE === 'undefined' ? null : new THREE.Matrix4().makeScale(1, 1, -1);
const flyBoth = g => Sculpt.merge([{ g }, { g, m: FLY_MIRROR }]); // the same piece on both sides
const FLY_HEAD = [-1.22, 0.1, 0];
// Living tissue: soft, wet, with light bleeding through thin edges
const flyTissue = (o) => Sculpt.mat(Object.assign({ rough: 0.5, coat: 0.45, coatRough: 0.3, glow: 0.22, detail: { h: 'sF(p*26.)', amp: 0.012, tint: 0.14 } }, o));

// A jointed leg: joints = [[x,y,z], ...]. Femur swells, tibia widens toward
// the foot, and the foot is five beads ending in two claws.
function flyLegGeo(joints, k){
  const S = Sculpt, J = joints.map(p => flyV(p[0], p[1], p[2])), pts = [J[0]], keys = [[0, 0.07]];
  let len = 0;
  const R = [[0.075, 0.07, 0.05], [0.05, 0.068, 0.036], [0.033, 0.036, 0.04]];
  for(let i = 1; i < J.length; i++){
    const a = J[i - 1], b = J[i], L = a.distanceTo(b), d = b.clone().sub(a).normalize(), last = i === J.length - 1, e = Math.min(0.03, L * 0.2);
    pts.push(a.clone().addScaledVector(d, e), a.clone().lerp(b, 0.5), last ? b : b.clone().addScaledVector(d, -e));
    if(!last || i <= 3){ const r = R[Math.min(i - 1, 2)]; keys.push([len + L * 0.08, r[0]], [len + L * 0.42, r[1]], [len + L * 0.9, r[2]], [len + L, r[2] * 0.8]); }
    else { // tarsus: one long bead, then four short ones
      const cut = [0, 0.4, 0.58, 0.72, 0.85, 1]; for(let q = 0; q < 5; q++) keys.push([len + L * (cut[q] + 0.02), 0.016], [len + L * lerpN(cut[q], cut[q + 1], 0.75), 0.024], [len + L * (cut[q + 1] - 0.01), 0.02]);
    }
    len += L;
  }
  function lerpN(a, b, t){ return a + (b - a) * t; }
  const r = t => { const s = t * len; let i = 1; while(i < keys.length - 1 && keys[i][0] < s) i++; const [a, ra] = keys[i - 1], [b, rb] = keys[i]; return S.lerp(ra, rb, S.smooth(a, b, s)) * (k || 1); };
  const tan = S.hex(0x94602a), dark = S.hex(0x4a2c12);
  const leg = S.loft(pts, r, { seg: 150, radial: 12, color: t => S.mix(tan, dark, S.smooth(0.55, 1, t) * 0.75) });
  const end = J[J.length - 1], dir = end.clone().sub(J[J.length - 2]).normalize(), side = flyV(0, 1, 0).cross(dir).normalize(), claws = [];
  [1, -1].forEach(s => claws.push({ g: S.loft([end.clone().addScaledVector(dir, -0.01), end.clone().addScaledVector(dir, 0.035).addScaledVector(side, s * 0.022), end.clone().addScaledVector(dir, 0.06).addScaledVector(side, s * 0.03).add(flyV(0, -0.03, 0))], t => 0.008 * (1 - 0.8 * t), { seg: 8, radial: 5 }), c: 0x1a0d06 }));
  return S.merge([leg, ...claws]);
}

// Compound eye: ~750 separate lenses, each a small glassy dome on a
// six-sided base, laid out on an ellipsoid like the real thing.
function flyEyeGeo(){
  const base = new THREE.IcosahedronGeometry(1, 11), P = base.attributes.position, map = {}, vert = [], tri = [];
  for(let i = 0; i < P.count; i++){ const k = [P.getX(i), P.getY(i), P.getZ(i)].map(v => Math.round(v * 2000)).join(); if(map[k] === undefined){ map[k] = vert.length; vert.push({ p: flyV(P.getX(i), P.getY(i), P.getZ(i)), c: [] }); } tri.push(map[k]); }
  for(let i = 0; i < tri.length; i += 3){ const c = vert[tri[i]].p.clone().add(vert[tri[i + 1]].p).add(vert[tri[i + 2]].p).multiplyScalar(1 / 3); for(let j = 0; j < 3; j++) vert[tri[i + j]].c.push(c); }
  const pos = [], col = [], idx = [], R = flyV(0.215, 0.325, 0.2), lens = Sculpt.hex(0x9c1a10), edge = Sculpt.hex(0x2c0503), r = Sculpt.rng(8);
  vert.forEach(v => {
    if(v.p.z < -0.6) return;
    const n = v.p.clone().normalize(), u = v.c[0].clone().sub(v.p); u.addScaledVector(n, -u.dot(n)).normalize(); const w = flyV().crossVectors(n, u);
    const cs = v.c.map(c => ({ c, a: Math.atan2(c.clone().sub(v.p).dot(w), c.clone().sub(v.p).dot(u)) })).sort((a, b) => a.a - b.a), m = cs.length, v0 = pos.length / 3, sh = 0.88 + r() * 0.24;
    const put = (d, h, c) => { const q = d.clone().normalize().multiplyScalar(1 + h).multiply(R); pos.push(q.x, q.y, q.z); col.push(c[0] * sh, c[1] * sh, c[2] * sh); };
    put(v.p, 0.02, lens);
    [0.62, 1].forEach((f, k) => cs.forEach(o => put(v.p.clone().lerp(o.c, f), 0.02 * (1 - f * f) - (k === 1 ? 0.004 : 0), k === 1 ? edge : lens)));
    for(let j = 0; j < m; j++){ const q = (j + 1) % m; idx.push(v0, v0 + 1 + j, v0 + 1 + q); for(let k = 0; k < 1; k++){ const a = v0 + 1 + k * m; idx.push(a + j, a + m + j, a + q, a + q, a + m + j, a + m + q); } }
  });
  return Sculpt.geo(pos, null, col, idx);
}

// Wing outline (base at x = 0, tip near x = 2.15), with the gentle camber
// and pleats of a real wing; veins follow the same surface.
const FLY_WING = (() => {
  const bz = (p, t) => { const u = 1 - t; return [0, 1].map(i => u * u * u * p[0][i] + 3 * u * u * t * p[1][i] + 3 * u * t * t * p[2][i] + t * t * t * p[3][i]); };
  const line = segs => { const o = []; segs.forEach(s => { for(let i = 0; i <= 30; i++) o.push(bz(s, i / 30)); }); return o; };
  const front = line([[[0, 0.05], [0.35, 0.3], [0.95, 0.46], [1.45, 0.4]], [[1.45, 0.4], [1.85, 0.35], [2.15, 0.18], [2.16, -0.03]]]);
  const back = line([[[0, -0.05], [0.1, -0.12], [0.2, -0.16], [0.3, -0.24]], [[0.3, -0.24], [0.42, -0.34], [0.5, -0.5], [0.95, -0.52]], [[0.95, -0.52], [1.45, -0.56], [2.12, -0.36], [2.16, -0.03]]]);
  const yAt = (l, x) => { for(let i = 1; i < l.length; i++) if(l[i][0] >= x && l[i][0] > l[i - 1][0]) return l[i - 1][1] + (l[i][1] - l[i - 1][1]) * (x - l[i - 1][0]) / (l[i][0] - l[i - 1][0]); return l[l.length - 1][1]; };
  const z = (x, y) => 0.05 * Math.sin(Math.min(1, x / 2.16) * Math.PI) - 0.055 * x * x * 0.35 + 0.016 * Math.sin(y * 17 + 0.5) * Math.min(1, x) - 0.12 * y * y;
  return { front, back, yAt, z };
})();
function flyWingGeos(){
  const S = Sculpt, W = FLY_WING;
  const mem = S.sheet((u, v) => { const x = 2.16 * Math.sin(u * Math.PI / 2), y = S.lerp(W.yAt(W.back, x), W.yAt(W.front, x), v); return [x, y, W.z(x, y)]; }, 70, 30, (u, v) => S.mix(S.hex(0xc9b893), S.hex(0xe6ecec), S.smooth(0, 0.4, u)));
  const vein = (p, r) => S.loft(p.map(q => flyV(q[0], q[1], W.z(q[0], q[1]))), t => r * (1 - 0.45 * t), { seg: 34, radial: 6 });
  const veins = S.merge([
    vein(W.front.filter((_, i) => i % 6 === 0), 0.016),                      // costa (front edge)
    vein([[0.1, 0.06], [0.5, 0.24], [0.95, 0.4]], 0.011), vein([[0.2, 0.06], [0.8, 0.2], [1.4, 0.29], [1.88, 0.29]], 0.01), vein([[0.2, 0.04], [0.8, 0.1], [1.5, 0.13], [2.13, 0.07]], 0.01),
    vein([[0.1, 0], [0.8, -0.05], [1.5, -0.07], [2.12, -0.17]], 0.01), vein([[0.12, -0.03], [0.7, -0.17], [1.15, -0.34], [1.5, -0.51]], 0.01),
    vein([[0.98, 0.115], [0.99, -0.055]], 0.008), vein([[1.42, -0.065], [1.33, -0.42]], 0.008),
    vein(W.back.filter((_, i) => i % 9 === 0), 0.004),
    S.loft([flyV(-0.12, 0, 0), flyV(0.02, 0.02, 0.01), flyV(0.16, 0.05, 0.01)], t => 0.05 * (1 - 0.6 * t), { seg: 14, radial: 8 })]); // hinge
  return { mem, veins };
}

/* ============================================================
   WHOLE FLY
   ============================================================ */
const FLY_ABD = { x0: 0.02, len: 1.66, tilt: 0.13 };
// position along the abdomen (0 waist .. 1 tip) and height above its axis
const flyAbd = (x, y) => { const c = Math.cos(FLY_ABD.tilt), s = Math.sin(FLY_ABD.tilt), dx = x - FLY_ABD.x0, dy = y - 0.17; return [(dx * c - dy * s) / FLY_ABD.len, dx * s + dy * c]; };
function flyBodyShape(x, y, z){
  const S = Sculpt, az = Math.abs(z), H = FLY_HEAD;
  // thorax: high humped back, flatter flanks, keel below
  let t = S.smin(S.ell(x, y, z, -0.42, 0.2, 0, 0.58, 0.45, 0.42), S.ell(x, y, z, -0.52, 0.33, 0, 0.42, 0.34, 0.36), 0.12);
  t = S.smin(t, S.ell(x, y, z, -0.45, -0.04, 0, 0.44, 0.24, 0.27), 0.16);
  if(t < 0.08){ // seams between the plates of the exoskeleton
    if(y > 0.2) t += 0.013 * S.bell(x + 0.42 - az * 0.35, 0, 0.018) * S.smooth(0.1, 0.2, az);
    if(az > 0.2) t += 0.014 * (S.bell(x + 0.68 + 0.25 * (y - 0.1), 0, 0.018) + S.bell(x + 0.28 - 0.3 * (y - 0.1), 0, 0.018)) * S.smooth(0.42, 0.3, y) + 0.012 * S.bell(y - 0.3 - 0.12 * (x + 0.42), 0, 0.016);
  }
  let d = S.smin(t, S.ell(x, y, z, 0.17, 0.46, 0, 0.18, 0.085, 0.2), 0.03);                 // scutellum
  // abdomen: overlapping rings, widest a third of the way back, pointed tip
  const [u, h] = flyAbd(x, y), ax = u * FLY_ABD.len;
  let ab = S.smin(S.ell(ax, h, z, 0.76, 0, 0, 0.78, 0.4, 0.45), S.ell(ax, h, z, 1.42, -0.02, 0, 0.27, 0.15, 0.15), 0.22);
  if(ab < 0.1){ const f = (u * 7.2) % 1; ab -= 0.02 * f * S.smooth(1, 0.9, f) * S.smooth(0.05, 0.15, u) * S.smooth(-0.32, -0.12, h / 0.42 + 0.0) + 0.006 * S.bell(h, -0.24, 0.05); }
  d = S.smin(d, ab, 0.05);
  // head: wide, flat-backed; neck
  let hd = S.smax(S.ell(x, y, z, H[0], H[1], 0, 0.25, 0.36, 0.4), x - (H[0] + 0.17), 0.08);
  hd = S.smin(hd, S.ell(x, y, z, H[0] - 0.13, H[1] - 0.15, 0, 0.13, 0.17, 0.17), 0.07);       // face
  if(hd < 0.06) hd += 0.012 * S.bell(Math.hypot((y - H[1] - 0.02) / 1.4, z) - 0.15, 0, 0.014) * S.smooth(H[0] - 0.12, H[0] - 0.18, x); // seam round the face
  d = S.smin(d, hd, 0.02);
  d = S.smin(d, S.cone(x, y, az, [-1.08, 0.1, 0], [-0.86, 0.13, 0], 0.11, 0.14), 0.05);
  // leg sockets
  d = S.smin(d, S.cone(x, y, az, [-0.7, -0.06, 0.15], [-0.8, -0.26, 0.25], 0.12, 0.075), 0.05);
  d = S.smin(d, S.cone(x, y, az, [-0.42, -0.12, 0.17], [-0.42, -0.34, 0.3], 0.13, 0.075), 0.05);
  return S.smin(d, S.cone(x, y, az, [-0.15, -0.08, 0.16], [-0.1, -0.3, 0.29], 0.12, 0.072), 0.05);
}
function flyBodyColor(x, y, z, nx, ny){
  const S = Sculpt, az = Math.abs(z), tan = S.hex(0x8a5420), pale = S.hex(0xb98a4c), dark = S.hex(0x1d0f07), k = S.fbm(x * 7, y * 7, z * 7, 3), [u, h] = flyAbd(x, y);
  let c;
  if(x > 0.1 && u > 0.05 && !(y > 0.38 && x < 0.36)){
    const f = (u * 7.2) % 1, up = S.smooth(-0.2, 0.0, h / 0.42 + 0.1 * k);
    c = S.mix(S.hex(0xc4a066), S.hex(0x9a662a), up);
    const band = S.smooth(0.6 - u * 0.2 + 0.05 * k, 0.72 - u * 0.2, f) * S.smooth(0.04, 0.1, u);
    c = S.mix(c, dark, up * Math.min(1, band + S.smooth(0.86, 0.95, u) * 0.6) * 0.93);
  } else if(x < -1.0){
    c = S.mix(S.hex(0xb67d35), pale, S.smooth(H0 - 0.08, H0 - 0.2, x) * 0.7);
    c = S.mix(c, S.hex(0x5d3b1b), S.smooth(H0 + 0.05, H0 + 0.16, x) * 0.6);
  } else {
    c = S.mix(tan, pale, S.smooth(0.2, -0.25, y) * 0.35);
    const st = S.bell(z, 0, 0.035) + S.bell(az, 0.14, 0.03) * 0.8;           // faint dark stripes along the back
    c = S.mix(c, S.hex(0x5a3414), S.smooth(0.42, 0.56, y) * st * 0.5 * S.smooth(0.1, -0.1, x));
  }
  return S.shade(c, 1 + 0.22 * k);
}
const H0 = FLY_HEAD[0];

function buildFlyModel(targetGroup){
  let grp = targetGroup;
  if(!grp){ clearOrgGroup(); grp = orgGroup; }
  const S = Sculpt, H = FLY_HEAD, V = flyV;
  const chitin = o => S.mat(Object.assign({ rough: 0.42, coat: 0.5, coatRough: 0.35, glow: 0.1, detail: { h: 'sF(p*34.)*.6+sF(p*110.)*.4', amp: 0.003, tint: 0.22 } }, o));

  // --- skin ---
  const skin = S.cached('fly-body', () => S.surface(flyBodyShape, [[-1.56, -0.46, -0.54], [1.78, 0.76, 0.54]], 0.019, { color: flyBodyColor, ao: 0.14 }));
  S.add(grp, skin, chitin({}), 'body');
  const oc = S.cached('fly-ocelli', () => S.merge([[-0.07, 0], [0.02, 0.05], [0.02, -0.05]].map(([dx, z]) => ({ g: S.blob(0.021, 0, 1, 0, 10, 0x6b1408), m: S.place([H[0] + dx, H[1] + 0.352, z], 1) }))));
  S.add(grp, oc, S.mat({ rough: 0.15, coat: 1, coatRough: 0.05 }), 'body');

  // --- eyes ---
  const eye = S.cached('fly-eye', () => flyBoth(S.merge([{ g: flyEyeGeo(), m: S.place([H[0] + 0.01, H[1] + 0.05, 0.235], 1, [0.1, 0.16, 0]) }])));
  S.add(grp, eye, S.mat({ rough: 0.3, coat: 0.7, coatRough: 0.18, glow: 0.35 }), 'eye');

  // --- brain, between the eyes ---
  const brain = S.cached('fly-brain-mini', () => S.surface((x, y, z) => { const a = Math.abs(x); let d = S.smin(S.ell(a, y, z, 0.45, 0.1, 0, 0.55, 0.62, 0.42), S.ell(a, y, z, 1.38, 0.08, 0, 0.26, 0.66, 0.38), 0.2); d = S.smin(d, S.ell(a, y, z, 1.0, 0.08, 0, 0.24, 0.42, 0.3), 0.12); d = S.smin(d, S.ball(a, y, z, 0.24, -0.26, 0.32, 0.22), 0.06); return S.smin(d, S.ell(x, y, z, 0, -0.55, 0.05, 0.42, 0.3, 0.32), 0.1) + 0.02 * S.noise(x * 6, y * 6, z * 6); }, [[-1.8, -1, -0.6], [1.8, 0.9, 0.7]], 0.06, { color: () => S.hex(0xe0b0a6), ao: 0.4 }));
  const bm = S.add(grp, brain, flyTissue({ detail: { h: 'sC(p*13.)', amp: 0.02, tint: 0.2 } }), 'brain');
  bm.position.set(H[0] + 0.02, H[1] + 0.03, 0); bm.rotation.y = -Math.PI / 2; bm.scale.setScalar(0.172);

  // --- antennae (or, in the Antennapedia mutant, legs) ---
  const b = [H[0] - 0.235, H[1] + 0.1, 0.065];
  const ant = mutantViewActive
    ? S.cached('fly-antp', () => flyBoth(flyLegGeo([b, [b[0] - 0.13, b[1] + 0.05, 0.12], [b[0] - 0.42, b[1] + 0.3, 0.24], [b[0] - 0.66, b[1] - 0.02, 0.3], [b[0] - 0.93, b[1] - 0.31, 0.34]], 0.72)))
    : S.cached('fly-antenna', () => {
      const seg = S.surface((x, y, z) => { let d = S.smin(S.ball(x, y, z, b[0], b[1], b[2], 0.036), S.ell(x, y, z, b[0] - 0.045, b[1] - 0.015, b[2] + 0.012, 0.045, 0.048, 0.044), 0.012); return S.smin(d, S.smin(S.ell(x, y, z, b[0] - 0.07, b[1] - 0.09, b[2] + 0.02, 0.046, 0.06, 0.042), S.ell(x, y, z, b[0] - 0.075, b[1] - 0.145, b[2] + 0.022, 0.036, 0.055, 0.034), 0.04), 0.012); },
        [[b[0] - 0.15, b[1] - 0.24, b[2] - 0.07], [b[0] + 0.06, b[1] + 0.07, b[2] + 0.09]], 0.008, { color: (x, y) => S.mix(S.hex(0xb97c33), S.hex(0x8a5a2a), S.smooth(b[1] - 0.05, b[1] - 0.1, y)), ao: 0.04 });
      const cv = new THREE.CatmullRomCurve3([V(b[0] - 0.1, b[1] - 0.05, b[2] + 0.03), V(b[0] - 0.2, b[1] + 0.01, b[2] + 0.09), V(b[0] - 0.32, b[1] + 0.03, b[2] + 0.18)]), parts = [seg, { g: S.loft(cv, t => 0.0085 * (1 - 0.75 * t), { seg: 20, radial: 6 }), c: 0x3a2210 }];
      for(let i = 1; i < 9; i++){ const p = cv.getPoint(i / 9); [1, -1].forEach(u => { if(u < 0 && i > 6) return; const l = u > 0 ? 1 : 0.7; parts.push({ g: S.loft([p, V(p.x - 0.04 * l, p.y + u * 0.05 * l, p.z + 0.015), V(p.x - 0.075 * l, p.y + u * 0.11 * l, p.z + 0.04)], t => 0.0036 * (1 - 0.7 * t), { seg: 8, radial: 4 }), c: 0x3a2210 }); }); }
      return flyBoth(S.merge(parts));
    });
  S.add(grp, ant, chitin({ detail: { h: 'sF(p*160.)', amp: 0.004, tint: 0.25 } }), 'antenna');

  // --- proboscis: rostrum, haustellum, two grooved pads (labella), palps ---
  const px = H[0], py = H[1];
  S.add(grp, S.cached('fly-proboscis', () => S.surface((x, y, z) => { const a = Math.abs(z);
    let d = S.smin(S.cone(x, y, a, [px - 0.05, py - 0.24, 0], [px - 0.07, py - 0.41, 0], 0.115, 0.075), S.cone(x, y, a, [px - 0.075, py - 0.44, 0], [px - 0.12, py - 0.57, 0], 0.066, 0.05), 0.03);
    const l = S.ell(x, y, a, px - 0.145, py - 0.625, 0.04, 0.095, 0.05, 0.048) + (Math.abs(y - (py - 0.625)) < 0.09 ? 0.0035 * Math.sin(x * 260) : 0);
    d = S.smin(d, l, 0.02); return S.smin(d, S.cone(x, y, a, [px - 0.1, py - 0.33, 0.06], [px - 0.2, py - 0.41, 0.09], 0.014, 0.022), 0.02); },
    [[px - 0.27, py - 0.72, -0.15], [px + 0.09, py - 0.12, 0.15]], 0.011, { color: (x, y) => S.mix(S.hex(0xa8702f), S.hex(0xd9a878), S.smooth(py - 0.55, py - 0.6, y)), ao: 0.06 })), chitin({ glow: 0.25 }), 'proboscis');

  // --- wings: thin iridescent membrane on a frame of veins ---
  const W = S.cached('fly-wing-m', () => flyWingGeos().mem), Wv = S.cached('fly-wing-v', () => flyWingGeos().veins);
  [1, -1].forEach(s => {
    const w = new THREE.Group(), hold = new THREE.Group();
    const mem = S.add(w, W, S.mat({ rough: 0.18, iris: 1, opacity: 0.36, glass: 0.55, side: THREE.DoubleSide, depthWrite: false, env: 1.6, detail: { h: 'sF(p*vec3(50.,50.,50.))', amp: 0.004, tint: 0.1 } }), 'wing', 4); mem.castShadow = false;
    S.add(w, Wv, S.mat({ color: 0x4a2c12, rough: 0.4 }), 'wing', 3);
    w.rotation.set(-Math.PI / 2, 0, 0); if(s > 0) w.scale.y = -1;
    hold.add(w); hold.position.set(-0.34, 0.56, s * 0.3); hold.rotation.set(-s * 0.2, -s * 0.24, 0.03);
    grp.add(hold);
  });
  // --- halteres: the shrunken hind wings, tiny pale drumsticks ---
  S.add(grp, S.cached('fly-haltere', () => flyBoth(S.loft([V(0.0, 0.26, 0.33), V(0.05, 0.27, 0.42), V(0.11, 0.27, 0.51), V(0.155, 0.265, 0.585)], t => 0.022 - 0.01 * S.smooth(0, 0.3, t) + 0.04 * S.smooth(0.55, 0.78, t), { seg: 40, radial: 16, color: t => S.mix(S.hex(0xb58a4c), S.hex(0xf0e3b4), S.smooth(0.4, 0.6, t)) }))), chitin({ glow: 0.3 }), 'haltere');

  // --- legs ---
  const L = [ // hip, knee, ankle, toe; mirrored for the other side
    [[-0.79, -0.24, 0.24], [-0.9, -0.36, 0.33], [-1.12, 0.0, 0.62], [-1.32, -0.5, 0.78], [-1.58, -0.86, 0.86]],
    [[-0.42, -0.32, 0.29], [-0.42, -0.44, 0.38], [-0.38, 0.02, 0.84], [-0.4, -0.54, 1.08], [-0.44, -0.86, 1.36]],
    [[-0.1, -0.28, 0.28], [-0.05, -0.4, 0.36], [0.34, 0.04, 0.7], [0.68, -0.48, 0.92], [1.02, -0.86, 1.06]]];
  const legs = S.cached('fly-legs', () => flyBoth(S.merge(L.map(l => flyLegGeo(l))))); // coxa end, femur, tibia, foot
  S.add(grp, legs, chitin({}), 'leg');

  // --- organs ---
  const muscle = S.cached('fly-muscle', () => { const p = [], c = t => S.mix(S.hex(0xc9756a), S.hex(0x9c3a34), Math.sin(Math.PI * t));
    for(let i = 0; i < 6; i++){ const y = 0.55 - i * 0.092, w = 1 - i * 0.05; p.push(S.loft([V(-0.42 - 0.44 * w, y - 0.09, 0.09), V(-0.62, y - 0.01, 0.105), V(-0.3, y, 0.11), V(-0.42 + 0.47 * w, y - 0.06, 0.08)], (t, a) => (0.014 + 0.043 * Math.pow(Math.sin(Math.PI * (0.08 + 0.84 * t)), 0.6)) * (1 + 0.07 * Math.sin(a * 7)), { seg: 40, radial: 28, wide: 1.6, color: c })); } // long bundles, front to back
    for(let i = 0; i < 3; i++){ const x = -0.7 + i * 0.25; p.push(S.loft([V(x - 0.02, 0.5, 0.2), V(x, 0.24, 0.29), V(x + 0.03, -0.1, 0.2)], (t, a) => (0.016 + 0.05 * Math.pow(Math.sin(Math.PI * (0.08 + 0.84 * t)), 0.6)) * (1 + 0.07 * Math.sin(a * 7)), { seg: 34, radial: 28, wide: 1.5, color: c })); } // upright bundles
    return flyBoth(S.merge(p)); });
  const mm = S.add(grp, muscle, flyTissue({ detail: { h: 'sF(p*vec3(10.,120.,120.))*.6+sF(p*vec3(160.,20.,20.))*.4', amp: 0.004, tint: 0.3 } }), 'muscle');
  mm.scale.set(0.86, 0.84, 0.8); mm.position.set(-0.42 * 0.14, 0.036, 0); // inside the skin all round
  const vnc = S.cached('fly-vnc', () => { const cord = S.surface((x, y, z) => { const a = Math.abs(z);
      let d = S.cone(x, y, z, [H[0] + 0.06, H[1] - 0.1, 0], [-0.95, 0.02, 0], 0.04, 0.034); d = S.smin(d, S.cone(x, y, z, [-0.95, 0.02, 0], [-0.76, -0.11, 0], 0.034, 0.05), 0.04);
      [[-0.7, 0.085], [-0.5, 0.092], [-0.3, 0.082]].forEach(([q, r]) => { d = S.smin(d, S.ell(x, y, a, q, -0.14, 0.05, r * 1.15, r * 0.8, r * 0.95), 0.035); });
      d = S.smin(d, S.ell(x, y, z, -0.15, -0.13, 0, 0.08, 0.05, 0.055), 0.05); return S.smin(d, S.cone(x, y, z, [-0.1, -0.12, 0], [0.75, -0.1, 0], 0.03, 0.007), 0.04); },
      [[-1.26, -0.28, -0.2], [0.82, 0.1, 0.2]], 0.014, { color: () => S.hex(0xd9cbe6), ao: 0.06 });
    const n = []; [-0.7, -0.5, -0.3].forEach((q, i) => [[0.9, 0.5], [0.4, 1], [-0.3, 0.8]].forEach(([k, m]) => n.push({ g: S.loft([V(q, -0.15, 0.1), V(q + (i - 1) * 0.05 + k * 0.03, -0.17, 0.18), V(q + (i - 1) * 0.1 + k * 0.06, -0.17 - 0.09 * m, 0.26)], t => 0.012 * (1 - 0.6 * t), { seg: 14, radial: 7 }), c: 0xe6dcc8 })));
    return S.merge([cord, flyBoth(S.merge(n))]); });
  S.add(grp, vnc, flyTissue({}), 'vnc');
  const gut = S.cached('fly-gut', () => { const coil = [V(H[0] - 0.02, H[1] - 0.2, 0), V(-0.98, 0.1, 0), V(-0.6, 0.0, 0), V(-0.1, 0.02, 0), V(0.22, 0.14, 0)];
    for(let i = 0; i <= 30; i++){ const t = i / 30, a = t * Math.PI * 4.4; coil.push(V(0.34 + t * 0.76, 0.09 - t * 0.1 + Math.sin(a) * 0.13 * (1 - 0.2 * t), Math.cos(a) * 0.14 * (1 - 0.3 * t))); }
    coil.push(V(1.28, -0.05, 0), V(1.42, -0.06, 0), V(1.63, -0.07, 0));
    const p = [{ g: S.loft(coil, (t, a) => t < 0.24 ? 0.022 + 0.022 * S.bell(t, 0.215, 0.012) : t > 0.93 ? 0.036 + 0.018 * S.bell(t, 0.955, 0.012) : 0.042 * (1 + 0.1 * Math.sin(t * 330) + 0.05 * Math.sin(a * 5 + t * 90)), { seg: 460, radial: 14, color: t => S.mix(S.mix(S.hex(0xdcae78), S.hex(0xb06a34), S.smooth(0.24, 0.45, t)), S.hex(0x6f4726), S.smooth(0.7, 0.98, t) * 0.8) }) }];
    p.push({ g: S.blob(0.1, 0.22, 2.4, 3, 22, 0xd9b27a), m: S.place([0.4, -0.17, 0], [1.4, 0.75, 1]) });        // crop: the food pouch
    const r = S.rng(5); for(let k = 0; k < 4; k++){ const q = []; let x = 1.12; for(let i = 0; i < 12; i++){ const a = k * 1.6 + i * 0.55; q.push(V(x, -0.02 + Math.sin(a) * (0.1 + 0.08 * r()), Math.cos(a) * (0.12 + 0.1 * r()))); x += (k < 2 ? -0.07 : 0.03) * (0.6 + r()); } p.push({ g: S.loft(q, (t, a) => 0.0095 * (1 + 0.2 * Math.sin(t * 160)), { seg: 120, radial: 6 }), c: 0xc9a63a }); } // Malpighian tubules (kidneys)
    return S.merge(p); });
  S.add(grp, gut, flyTissue({}), 'gut');
  const ovary = S.cached('fly-ovary', () => { const p = []; // each ovary: a bunch of egg tubes, eggs growing toward the back
    for(let k = 0; k < 9; k++){ const a = -1.15 + k * 0.29, z = 0.2 + 0.1 * Math.cos(a), y = 0.05 + 0.18 * Math.sin(a), e = [0.05, 0.16, 0.29, 0.45, 0.66, 0.88];
      p.push(S.loft([V(0.42, 0.06 + 0.4 * (y - 0.06), 0.16), V(0.58, y, z), V(0.8, y * 0.92, z), V(1.04, y * 0.5 - 0.03, z * 0.62)], t => { let r = 0.006; e.forEach((c, i) => { const w = 0.05 + i * 0.016, q = 1 - ((t - c) / w) * ((t - c) / w); if(q > 0) r = Math.max(r, (0.018 + i * 0.0085) * Math.sqrt(q)); }); return r; }, { seg: 110, radial: 12, color: t => S.mix(S.hex(0xd9c3a0), S.hex(0xf4ead0), S.smooth(0.4, 0.8, t)) })); }
    return flyBoth(S.merge(p)); });
  S.add(grp, ovary, flyTissue({}), 'ovary');

  // --- hairs: rows of fine ones, a few big sensory bristles, leg spines ---
  const list = [], back = V(0.75, 0, 0), R = S.rng(9);
  S.scatter(skin, 620, 3, (p, n) => p.x > -0.95 && p.x < 0.3 ? p.y > 0.2 : p.x > 0.3 ? p.x < 1.5 : p.y > 0.2 && Math.abs(p.z) < 0.2).forEach(h => list.push({ p: h.p, d: h.n.clone().multiplyScalar(0.7).add(back), len: 0.05 + h.u * 0.03, r: 0.0032 }));
  const nearest = (x, z, top) => { const P = skin.attributes.position, N = skin.attributes.normal; let b = -1, bd = 1e9; for(let i = 0; i < P.count; i++){ if(N.getY(i) < 0.1) continue; const d = (P.getX(i) - x) ** 2 + (P.getZ(i) - z) ** 2 - P.getY(i) * 0.02; if(d < bd){ bd = d; b = i; } } return { p: V().fromBufferAttribute(P, b), n: V().fromBufferAttribute(N, b) }; };
  [[-0.55, 0.16], [-0.3, 0.17], [-0.1, 0.17], [-0.6, 0.32], [-0.35, 0.36], [-0.12, 0.33], [0.2, 0.15], [0.32, 0.07], [H[0] + 0.02, 0.1], [H[0] - 0.06, 0.09], [H[0] - 0.13, 0.08], [H[0] + 0.1, 0.06]].forEach(([x, z], i) => [1, -1].forEach(s => { const q = nearest(x, s * z), hd = i > 7; list.push({ p: q.p, d: q.n.clone().add(V(hd ? (i === 9 ? -0.7 : 0.4) : 1.1, 0.25, 0)), len: hd ? 0.17 : i === 6 || i === 7 ? 0.34 : 0.26, r: 0.0068 }); }));
  S.hairs(grp, list, 0x140a04, 'body');
  S.hairs(grp, S.scatter(legs, 700, 12).map(h => ({ p: h.p, d: h.n.clone().multiplyScalar(0.8).add(V(Math.sign(h.p.x + 0.42) * 0.2, -0.75, Math.sign(h.p.z) * 0.3)), len: 0.03 + 0.025 * h.u, r: 0.0026 })), 0x1c0f06, null);
  if(mutantViewActive) S.hairs(grp, S.scatter(ant, 160, 13).map(h => ({ p: h.p, d: h.n.clone().add(V(-0.4, -0.5, 0)), len: 0.035, r: 0.0024 })), 0x1c0f06, null);

  return { brain: V(H[0], H[1] + 0.05, 0), eye: V(H[0], H[1] + 0.05, 0.42), antenna: V(H[0] - 0.3, H[1] + 0.06, 0.1), proboscis: V(H[0] - 0.13, H[1] - 0.6, 0),
    wing: V(0.8, 0.62, 0.6), haltere: V(0.14, 0.27, 0.55), muscle: V(-0.42, 0.32, 0.12), vnc: V(-0.5, -0.15, 0), leg: V(-0.4, -0.25, 0.95), gut: V(0.7, 0.05, 0), ovary: V(0.8, 0.05, 0.22) };
}

/* ============================================================
   THE BRAIN ON ITS OWN
   Laid out from the standard adult brain atlas (JFRC2 / FAFB), front view:
   optic lobes at the sides, antennal lobes low at the front, mushroom
   bodies running back-to-front, central complex on the midline.
   ============================================================ */
function flyBrainGeos(){
  const S = Sculpt, V = flyV, H = S.hex, out = {};
  const MX = new THREE.Matrix4().makeScale(-1, 1, 1), two = g => S.merge([{ g }, { g, m: MX }]);
  const vary = (c, k, f) => (x, y, z) => S.shade(c, 1 + k * S.fbm(x * f, y * f, z * f, 3));
  const rough = (x, y, z, f, a) => a * S.noise(x * f, y * f, z * f);
  out.shell = S.surface((x, y, z) => { const a = Math.abs(x); let d = S.smin(S.ell(a, y, z, 0.46, 0.12, 0, 0.64, 0.74, 0.62), S.ell(a, y, z, 1.4, 0.08, 0, 0.5, 0.82, 0.54), 0.16); d = S.smin(d, S.ell(x, y, z, 0, -0.6, 0.04, 0.54, 0.36, 0.42), 0.16); return S.smin(d, S.ell(a, y, z, 0.27, -0.27, 0.42, 0.27, 0.26, 0.26), 0.08) + rough(x, y, z, 4, 0.02); }, [[-2, -1.05, -0.75], [2, 0.95, 0.78]], 0.045, { color: () => H(0xb9c4dc), ao: 0 });

  // medulla: a tall curved plate of ~750 columns in ten layers
  const plate = (bx, bend, t, h, w, cy) => (x, y, z) => { y -= cy; const o = x - bx - bend * (1 - 1.1 * y * y - 1.3 * z * z); return S.smax(S.ell(o, y, z, 0, 0, 0, t, h, w), Math.abs(o) - t * 0.72, 0.05); };
  const med = plate(1.42, 0.2, 0.17, 0.7, 0.44, 0.08), mc = [H(0x3b7fc9), H(0x79b0ea), H(0x2a5fa6)];
  out.medulla = two(S.surface((x, y, z) => med(x, y, z) + 0.006 * Math.sin(y * 62 + (Math.round(z * 20) % 2) * 1.5) * Math.sin(z * 62), [[1.05, -0.72, -0.5], [1.85, 0.88, 0.5]], 0.02, { color: (x, y, z) => { const Y = y - 0.08, o = x - 1.42 - 0.2 * (1 - 1.1 * Y * Y - 1.3 * z * z), k = Math.floor((o + 0.13) / 0.026); return S.shade(mc[((k % 3) + 3) % 3], 1 + 0.25 * S.fbm(x * 9, y * 9, z * 9, 2)); }, ao: 0.1 }));
  const lob = plate(1.12, 0.09, 0.15, 0.42, 0.25, 0.06), lop = plate(1.1, 0.05, 0.075, 0.42, 0.2, 0.06);
  out.lobula = two(S.surface((x, y, z) => Math.min(lob(x, y, z - 0.12), lop(x + (z + 0.27) * 0.45, y, z + 0.27)) + rough(x, y, z, 9, 0.012), [[0.82, -0.45, -0.55], [1.42, 0.55, 0.45]], 0.019, { color: (x, y, z) => S.shade(z > -0.1 ? H(0x2f9c93) : H(0x58c2a4), 1 + 0.3 * S.fbm(x * 8, y * 8, z * 8, 3)), ao: 0.1 }));

  // antennal lobe: ~50 glomeruli packed in a ball
  const r = S.rng(77), gl = []; for(let i = 0; i < 50; i++){ const u = 1 - 2 * (i + 0.5) / 50, a = i * 2.39996, q = Math.sqrt(1 - u * u), R = i % 5 === 0 ? 0.09 : 0.178 + r() * 0.02; gl.push([0.26 + Math.cos(a) * q * R, -0.26 + u * R, 0.42 + Math.sin(a) * q * R * 0.85, 0.043 + r() * 0.024, 0.8 + r() * 0.45, r()]); }
  const near = (x, y, z) => { let b = null, d = 9; gl.forEach(g => { const e = S.ball(x, y, z, g[0], g[1], g[2], g[3]); if(e < d){ d = e; b = g; } }); return b; };
  out.antennal = two(S.surface((x, y, z) => { let d = S.ball(x, y, z, 0.26, -0.26, 0.42, 0.15); for(const g of gl) d = S.smin(d, S.ball(x, y, z, g[0], g[1], g[2], g[3]), 0.014); return d; }, [[-0.02, -0.54, 0.16], [0.54, 0.02, 0.68]], 0.0145, { color: (x, y, z) => { const g = near(x, y, z); return S.shade(S.mix(H(0xd98a2e), H(0xf3c26a), g[5]), g[4]); }, ao: 0.07 }));

  // mushroom body: cup-shaped calyx -> peduncle -> vertical + medial lobes
  const P = [[0.52, 0.38, -0.42], [0.5, 0.24, -0.14], [0.47, 0.13, 0.14], [0.45, 0.09, 0.38]], A = [[0.45, 0.09, 0.38], [0.45, 0.32, 0.41], [0.43, 0.53, 0.38], [0.38, 0.7, 0.33]], Bt = [[0.45, 0.1, 0.38], [0.32, 0.11, 0.42], [0.18, 0.14, 0.42], [0.06, 0.15, 0.4]], G = [[0.47, 0.05, 0.42], [0.33, 0.03, 0.5], [0.18, 0.05, 0.51], [0.07, 0.07, 0.48]];
  const path = (l, ra, rb, x, y, z) => { let d = 9; for(let i = 0; i < 3; i++) d = S.smin(d, S.cone(x, y, z, l[i], l[i + 1], S.lerp(ra, rb, i / 3), S.lerp(ra, rb, (i + 1) / 3)), 0.05); return d; };
  const mb = S.surface((x, y, z) => { let c = S.ell(x, y, z, 0.52, 0.43, -0.47, 0.215, 0.135, 0.15); c = S.smax(c, -S.ell(x, y, z, 0.52, 0.56, -0.52, 0.12, 0.09, 0.08), 0.05) + rough(x, y, z, 22, 0.012);
      let d = S.smin(c, path(P, 0.055, 0.07, x, y, z), 0.06); d = S.smin(d, path(A, 0.07, 0.082, x, y, z), 0.05); d = S.smin(d, path(Bt, 0.062, 0.078, x, y, z), 0.04); return S.smin(d, path(G, 0.07, 0.078, x, y, z), 0.015); },
    [[-0.04, -0.08, -0.68], [0.78, 0.82, 0.62]], 0.017, { color: (x, y, z) => S.shade(path(G, 0.07, 0.078, x, y, z) < 0.01 ? H(0x8fd07a) : z < -0.3 ? H(0x3f9a4c) : H(0x57b659), 1 + 0.25 * S.fbm(x * 12, y * 12, z * 12, 2)), ao: 0.09 });
  const soma = []; for(let i = 0; i < 420; i++){ const a = r() * 6.283, d = Math.sqrt(r()); soma.push({ g: S.blob(0.0165 + r() * 0.004, 0.1, 2, i, 6), c: i % 3 ? 0x9bd68c : 0xc3ebb0, m: S.place([0.54 + Math.cos(a) * d * 0.27, 0.56 + Math.sin(a) * d * 0.13 + 0.05 * (1 - d), -0.57 - 0.08 * (1 - d) - r() * 0.05], 1) }); }
  out.mushroom = two(S.merge([mb, ...soma]));
  out.horn = two(S.surface((x, y, z) => S.smin(S.ell(x, y, z, 0.86, 0.36, -0.2, 0.14, 0.17, 0.17), S.ell(x, y, z, 0.78, 0.3, -0.12, 0.1, 0.09, 0.12), 0.08) + rough(x, y, z, 11, 0.025), [[0.62, 0.12, -0.44], [1.06, 0.6, 0.06]], 0.018, { color: vary(H(0xaebf4c), 0.35, 11), ao: 0.08 }));

  // central complex: ring, layered fan and the beaded bridge behind it
  out.ellipsoid = S.surface((x, y, z) => { const q = Math.hypot(x, y - 0.17), a = Math.atan2(y - 0.17, x); return Math.hypot(q - 0.107, (z - 0.2) * 0.95) - 0.052 - 0.0045 * Math.cos(a * 16) + rough(x, y, z, 30, 0.004); }, [[-0.19, -0.02, 0.1], [0.19, 0.36, 0.3]], 0.0105, { color: vary(H(0xd9505c), 0.35, 16), ao: 0.05 });
  out.fan = S.surface((x, y, z) => { const X = x / 1.14, Y = y - 0.02, q = Math.hypot(X, Y), a = Math.atan2(X, Y), w = 0.005 * Math.cos(a * 9 * 1.0) + 0.004 * Math.cos((q - 0.2) * 145), e = 0.95; const da = (Math.abs(a) - e) * q; return S.smax(S.smax(Math.abs(q - 0.3) - 0.118, da, 0.05), Math.abs(z - 0.02 + q * 0.12) - 0.075, 0.05) - w; }, [[-0.52, 0.06, -0.16], [0.52, 0.5, 0.14]], 0.0135, { color: (x, y, z) => { const q = Math.hypot(x / 1.14, y - 0.02), k = Math.floor((q - 0.18) / 0.043); return S.shade(k & 1 ? H(0xe39a52) : H(0xc8662c), 1 + 0.25 * S.fbm(x * 14, y * 14, z * 14, 2)); }, ao: 0.06 });
  const br = []; for(let i = 0; i < 18; i++){ const u = (i - 8.5) / 8.5, au = Math.abs(u); br.push([u * 0.4, 0.5 - 0.17 * au * au * au + 0.02 * Math.sin(au * 3), -0.4 + 0.06 * au]); }
  out.bridge = S.surface((x, y, z) => { let d = 9; for(const b of br) d = S.smin(d, S.ell(x, y, z, b[0], b[1], b[2], 0.032, 0.058, 0.046), 0.014); return d; }, [[-0.47, 0.24, -0.48], [0.47, 0.62, -0.24]], 0.0115, { color: vary(H(0xc65fae), 0.35, 14), ao: 0.05 });
  out.sez = S.surface((x, y, z) => { let d = S.smin(S.ell(Math.abs(x), y, z, 0.17, -0.6, 0.04, 0.22, 0.2, 0.27), S.ell(x, y, z, 0, -0.68, 0.0, 0.2, 0.17, 0.2), 0.08); return S.smax(d, -S.cone(x, y, z, [0, -0.42, -0.5], [0, -0.42, 0.5], 0.09, 0.09), 0.05) + rough(x, y, z, 7, 0.03); }, [[-0.48, -0.92, -0.32], [0.48, -0.3, 0.4]], 0.024, { color: vary(H(0x8f7cc9), 0.35, 8), ao: 0.12 });

  // nerve fibres crossing between the medulla and the lobula
  const fib = []; for(let i = 0; i < 90; i++){ const y = (r() - 0.5) * 0.8, z = (r() - 0.5) * 0.5; fib.push({ g: S.loft([V(1.5, 0.08 + y * 1.1, z), V(1.36, 0.07 + y * 0.8, -z * 0.2 + 0.02), V(1.2, 0.06 + y * 0.6, -z * 0.7 + (i % 2 ? 0.12 : -0.2))], 0.0035, { seg: 12, radial: 4 }), c: i % 2 ? 0x9fb4cc : 0x7f9fc4 }); }
  for(let i = 0; i < 70; i++){ const y = 0.25 * (r() - 0.5), z = 0.22 * (r() - 0.5); fib.push({ g: S.loft([V(0.98, 0.05 + y, z), V(0.75, 0.0 + y * 0.35, z * 0.4 - 0.05), V(0.5, 0.0 + y * 0.5, z * 0.6 - 0.05), V(0.16, -0.02 + y * 1.1, z)], 0.0026, { seg: 12, radial: 4 }), c: 0x93a3bd }); }
  out.fibres = two(S.merge(fib));
  return out;
}
function buildFlyBrainModel(targetGroup){
  let grp = targetGroup;
  if(!grp){ clearOrgGroup(); grp = orgGroup; }
  const S = Sculpt, V = flyV, rng = S.rng(41);
  let all = null; const g = k => S.cached('fly-br-' + k, () => (all = all || flyBrainGeos())[k]);

  // see-through surface, dusted with the cell bodies that form the brain's rind
  const shell = g('shell');
  const sh = S.add(grp, shell, S.mat({ color: 0xffffff, rough: 0.35, coat: 0.6, opacity: 0.5, glass: 0.1, depthWrite: false, detail: { h: 'sC(p*24.)', amp: 0.012, tint: 0.35 } }), 'body', 3); sh.castShadow = false;
  const tissue = { h: 'sF(p*30.)*.55+sC(p*60.)*.45', amp: 0.008, tint: 0.28 };
  ['medulla', 'lobula', 'antennal', 'mushroom', 'horn', 'ellipsoid', 'fan', 'bridge', 'sez'].forEach(k => S.add(grp, g(k), flyTissue({ rough: 0.55, coat: 0.35, glow: 0.3, detail: tissue }), k));
  S.add(grp, g('fibres'), S.mat({ rough: 0.4, glow: 0.2, opacity: 0.6 }), 'fibre');

  // one smell pathway: smell neuron -> projection neuron -> Kenyon cell
  const path = S.cached('fly-br-pathway', () => {
    const p = [], wire = (pts, rad, c) => p.push({ g: S.loft(pts.map(q => V(q[0], q[1], q[2])), t => rad * (0.85 + 0.15 * Math.sin(t * 60)), { seg: Math.max(14, pts.length * 9), radial: 7 }), c });
    const dot = (q, r, c) => p.push({ g: S.blob(r, 0.12, 2, p.length, 9), c, m: S.place(q, 1) });
    // a branching arbour with a swelling (synapse) at each tip
    const tree = (at, dir, n, len, c) => { for(let i = 0; i < n; i++){ const a = i / n * 6.283 + rng(), e = V(dir[0] + Math.cos(a) * 0.7, dir[1] + Math.sin(a) * 0.7, dir[2] + (rng() - 0.5)).multiplyScalar(len * (0.7 + rng() * 0.6)), k = V(...at).add(e.clone().multiplyScalar(0.55)).add(V((rng() - 0.5) * 0.03, (rng() - 0.5) * 0.03, 0.01)); wire([at, k.toArray(), V(...at).add(e).toArray()], 0.0055, c); dot(V(...at).add(e).toArray(), 0.0105, c);
      for(let j = 0; j < 2; j++){ const f = V(rng() - 0.5, rng() - 0.5, rng() - 0.5).normalize().multiplyScalar(len * 0.42).add(e.clone().multiplyScalar(0.3)).add(k); wire([k.toArray(), k.clone().lerp(f, 0.5).add(V(0.006, 0.006, 0)).toArray(), f.toArray()], 0.0036, c); dot(f.toArray(), 0.008, c); } } };
    const c1 = 0xffffff, c2 = 0xffdf8a, c3 = 0xa6f5bb;
    wire([[0.42, -0.62, 0.82], [0.38, -0.46, 0.72], [0.33, -0.33, 0.6]], 0.011, c1); tree([0.33, -0.33, 0.6], [0, 0, 0], 8, 0.055, c1);
    dot([0.46, -0.16, 0.58], 0.03, c2);                                                     // projection neuron cell body
    wire([[0.46, -0.16, 0.58], [0.38, -0.24, 0.6], [0.3, -0.24, 0.5], [0.24, -0.06, 0.28], [0.24, 0.16, 0.0], [0.32, 0.36, -0.28], [0.5, 0.5, -0.42], [0.68, 0.48, -0.36], [0.84, 0.4, -0.2]], 0.01, c2);
    tree([0.5, 0.5, -0.42], [0, 0, -0.4], 7, 0.09, c2); tree([0.84, 0.4, -0.2], [0.4, 0, 0], 9, 0.11, c2);
    dot([0.62, 0.66, -0.62], 0.028, c3);                                                    // Kenyon cell body
    wire([[0.62, 0.66, -0.62], [0.55, 0.5, -0.56], [0.53, 0.36, -0.4], [0.57, 0.24, -0.1], [0.55, 0.13, 0.2], [0.53, 0.12, 0.42], [0.54, 0.35, 0.47], [0.52, 0.55, 0.46], [0.45, 0.72, 0.4]], 0.0085, c3);
    wire([[0.53, 0.12, 0.42], [0.38, 0.17, 0.51], [0.2, 0.2, 0.52], [0.08, 0.21, 0.48]], 0.0085, c3); // it forks into both lobes
    return S.merge(p);
  });
  const pm = S.mat({ rough: 0.35, coat: 0.4, glow: 0.9 }); S.add(grp, path, pm, 'pathway');

  return { medulla: V(1.55, 0.1, 0), lobula: V(1.14, 0.06, 0.1), antennal: V(0.26, -0.26, 0.5), mushroom: V(0.45, 0.35, 0.38), ellipsoid: V(0, 0.17, 0.2),
    fan: V(0, 0.32, 0), bridge: V(0, 0.5, -0.4), horn: V(0.86, 0.36, -0.2), sez: V(0, -0.6, 0.1), pathway: V(0.3, 0.2, 0) };
}

/* ============================================================
   YOUNGER STAGES (time-lapse)
   ============================================================ */
function buildFlyEgg(){
  const S = Sculpt, V = flyV, g = new THREE.Group();
  S.add(g, S.cached('fly-egg', () => S.loft([V(-0.5, 0.0, 0), V(-0.2, 0.025, 0), V(0.2, 0.025, 0), V(0.5, 0, 0)], (t, a) => 0.19 * Math.pow(Math.sin(Math.PI * S.clamp(0.03 + t * 0.94, 0, 1)), 0.62) * (1 - 0.08 * Math.cos(a)), { seg: 60, radial: 32, color: 0xf0e9d2 })), S.mat({ rough: 0.45, coat: 0.35, glow: 0.25, detail: { h: 'sC(p*vec3(22.,30.,30.))', amp: 0.012, tint: 0.16 } }), 'egg');
  S.add(g, S.cached('fly-egg-app', () => flyBoth(S.loft([V(-0.4, 0.13, 0.04), V(-0.52, 0.25, 0.1), V(-0.64, 0.31, 0.16), V(-0.78, 0.34, 0.23)], t => 0.012 + 0.02 * S.smooth(0.4, 0.8, t), { seg: 30, radial: 10, wide: 1.7, color: 0xf6f1e0 }))), S.mat({ rough: 0.4, glow: 0.4 })); // the two breathing tubes
  return g;
}
function buildFlyLarva(){
  const S = Sculpt, V = flyV, g = new THREE.Group();
  const pts = []; for(let i = 0; i <= 20; i++){ const t = i / 20; pts.push(V((t - 0.5) * 2, 0.06 * Math.sin(t * Math.PI * 1.2), 0.1 * Math.sin(t * Math.PI * 1.6))); }
  const cv = new THREE.CatmullRomCurve3(pts), R = t => { const f = (t * 11) % 1; return 0.225 * Math.pow(Math.sin(Math.PI * S.clamp(0.035 + t * 0.91, 0, 1)), 0.6) * (0.6 + 0.52 * t) * (1 - 0.09 * Math.pow(Math.abs(f - 0.5) * 2, 7)); };
  const at = (t, y, z) => { const c = cv.getPointAt(t); return V(c.x, c.y + y, c.z + z); };
  const skin = S.cached('fly-larva-skin', () => S.loft(cv, (t, a) => R(t) * (1 + 0.012 * Math.sin(a * 9 + t * 40)), { seg: 220, radial: 36, up: V(0, 1, 0), color: 0xf1e2bd }));
  S.add(g, skin, S.mat({ rough: 0.3, coat: 0.8, coatRough: 0.18, opacity: 0.85, glass: 0.5, glow: 0.3, depthWrite: false, detail: { h: 'sF(p*vec3(60.,24.,24.))', amp: 0.008, tint: 0.12 } }), 'larva', 2);
  S.add(g, S.cached('fly-larva-in', () => {
    const p = [{ g: S.loft(Array.from({ length: 40 }, (_, i) => { const t = 0.12 + i * 0.0205; return at(t, -0.01 + 0.055 * Math.sin(i * 0.8), 0.065 * Math.cos(i * 0.8)); }), t => 0.03 * (1 + 0.12 * Math.sin(t * 240)), { seg: 260, radial: 10 }), c: 0xb98243 }]; // gut
    const half = [{ g: S.loft([at(0.04, 0.05, 0.05), at(0.3, 0.11, 0.1), at(0.6, 0.12, 0.11), at(0.965, 0.07, 0.05)], t => 0.0105 * (1 + 0.1 * Math.sin(t * 400)), { seg: 160, radial: 8 }), c: 0xffffff }]; // breathing trunks
    for(let k = 1; k < 9; k++) half.push({ g: S.loft([at(0.08 + k * 0.095, 0.115, 0.1), at(0.09 + k * 0.095, 0.05, 0.16), at(0.085 + k * 0.095, -0.05, 0.15)], t => 0.0045 * (1 - 0.6 * t), { seg: 14, radial: 5 }), c: 0xf4f4f0 });
    const e = cv.getPointAt(0.985); half.push({ g: S.loft([V(e.x - 0.03, e.y + 0.05, e.z + 0.04), V(e.x + 0.05, e.y + 0.07, e.z + 0.05)], 0.02, { seg: 10, radial: 10 }), c: 0x8a5a2a });
    half.push({ g: S.loft([at(0.12, -0.05, 0.05), at(0.2, -0.07, 0.08), at(0.34, -0.06, 0.09)], (t, a) => 0.03 * (1 + 0.12 * Math.sin(t * 50) * Math.sin(a * 3)), { seg: 50, radial: 16 }), c: 0xe3d3ae }); // salivary glands
    half.push({ g: S.loft([at(0.015, -0.03, 0.012), at(0.04, 0, 0.026), at(0.09, 0.012, 0.03)], t => 0.007 + 0.009 * t, { seg: 14, radial: 7 }), c: 0x120a05 }); // mouth hooks
    half.push({ g: S.blob(0.036, 0.08, 2, 1, 14, 0xe6b8ad), m: S.place(at(0.16, 0.02, 0.034).toArray(), 1) }); // brain lobes
    return S.merge([...p, S.merge(half), { g: S.merge(half), m: FLY_MIRROR }].map((q, i) => q)); }), flyTissue({}));
  const P = skin.attributes.position, belt = S.scatter(skin, 900, 6, (p, n) => n.y < -0.55 && ((p.x / 2 + 0.5) * 11) % 1 < 0.35);
  S.hairs(g, belt.map(h => ({ p: h.p, d: h.n.clone().add(V(0.7, 0, 0)), len: 0.016, r: 0.0028 })), 0x4a2c12); // belly bands of tiny hooks (denticle belts)
  return g;
}
function buildFlyPupa(){
  const S = Sculpt, V = flyV, g = new THREE.Group();
  const R = (t, a) => 0.33 * Math.pow(Math.sin(Math.PI * S.clamp(0.02 + t * 0.955, 0, 1)), 0.58) * (1 - 0.045 * Math.pow(Math.abs(((t * 10) % 1) - 0.5) * 2, 8)) * (1 + 0.008 * Math.sin(a * 13 + t * 30));
  S.add(g, S.cached('fly-pupa-case', () => S.loft([V(-1, 0, 0), V(-0.4, 0.02, 0), V(0.4, 0.02, 0), V(1, -0.01, 0)], R, { seg: 200, radial: 44, color: t => S.mix(S.hex(0xa9682a), S.hex(0x6e3a14), S.smooth(0.6, 1, t) * 0.7 + 0.3 * S.smooth(0.1, 0, t)) })), S.mat({ rough: 0.32, coat: 0.6, coatRough: 0.25, opacity: 0.94, glass: 0.52, glow: 0.35, depthWrite: false, detail: { h: 'sF(p*vec3(120.,14.,14.))', amp: 0.01, tint: 0.3 } }), 'pupa', 2);
  S.add(g, S.cached('fly-pupa-in', () => { // the adult taking shape inside
    const f = (x, y, z) => { const a = Math.abs(z); let d = S.smin(S.ell(x, y, z, -0.68, 0.02, 0, 0.17, 0.21, 0.23), S.ell(x, y, z, -0.27, 0.04, 0, 0.33, 0.25, 0.24), 0.05); d = S.smin(d, S.ell(x, y, z, 0.4, 0, 0, 0.5, 0.235, 0.235) - 0.008 * Math.sin(x * 48), 0.06); d = S.smin(d, S.ell(x, y, a, 0.0, -0.06, 0.2, 0.42, 0.12, 0.05), 0.012);
      [0, 1, 2].forEach(i => { d = S.smin(d, S.cone(x, y, a, [-0.4 + i * 0.05, -0.2, 0.045 + i * 0.05], [0.35 + i * 0.16, -0.235 + i * 0.01, 0.03 + i * 0.035], 0.028, 0.018), 0.012); }); return d; };
    return S.surface(f, [[-0.92, -0.31, -0.3], [0.96, 0.33, 0.3]], 0.019, { color: (x, y, z) => { const e = S.ell(x, y, Math.abs(z), -0.69, 0.05, 0.17, 0.12, 0.15, 0.1); if(e < 0.012) return S.hex(0x8e1d12); const w = S.ell(x, y, Math.abs(z), 0, -0.06, 0.2, 0.42, 0.12, 0.05); return w < 0.012 ? S.hex(0x4d4a4a) : S.hex(0xd9b27c); }, ao: 0.09 }); }), flyTissue({}));
  S.add(g, S.cached('fly-pupa-horn', () => flyBoth(S.merge([{ g: S.loft([V(-0.9, 0.1, 0.07), V(-1.05, 0.17, 0.12), V(-1.14, 0.2, 0.15)], t => 0.018 + 0.012 * t, { seg: 16, radial: 9 }), c: 0xd0a060 }, { g: S.blob(0.035, 0.1, 2, 2, 10), c: 0x4a2610, m: S.place([0.985, 0.04, 0.05], 1) }]))), S.mat({ rough: 0.45 }));
  return g;
}

// Each stage is its own model; they cross-fade at the stage boundaries.
// Sizes are to scale: 0.69 scene units = 1 mm (egg 0.5 mm, L3 larva ~4 mm).
function tlBuildFly(){
  const grp = new THREE.Group(), U = 0.69;
  const saved = mutantViewActive; mutantViewActive = false; // normal development only
  const adult = new THREE.Group(); buildFlyModel(adult); mutantViewActive = saved;
  const stage = (g, mm, unitLen) => { const h = new THREE.Group(); h.add(g); g.scale.setScalar(mm * U / unitLen); grp.add(h); return h; };
  const larva = [1, 2, 4.2].map(mm => stage(buildFlyLarva(), mm, 2));
  const objs = [stage(buildFlyEgg(), 0.5, 1), ...larva, stage(buildFlyPupa(), 3.2, 2), stage(adult, 3, 3.2)];
  const n = objs.length, f = 0.018;
  const parts = objs.map((obj, i) => ({
    obj, keepOpacity: true,
    grow: p => {
      const on = i === 0 ? 1 : tlSmoothstep(i / n - f, i / n + f, p), off = i === n - 1 ? 0 : tlSmoothstep((i + 1) / n - f, (i + 1) / n + f, p);
      const t = Math.max(0, Math.min(1, p * n - i)), big = i > 0 && i < 4 ? 0.8 + 0.2 * t : 1; // larvae grow within a stage
      return { scale: big, opacity: on * (1 - off) };
    }
  }));
  return { group: grp, parts, stageIds: ['egg', 'l1', 'l2', 'l3', 'pupa', 'adult'] };
}

/* ============================================================
   LAB-METHOD STEP DRAWINGS (Workflows tab)
   ============================================================ */
const FlyDiagrams = (() => {
  const bg = (c, w, h) => { c.fillStyle = '#1a1a2e'; c.fillRect(0, 0, w, h); c.lineWidth = 2; c.lineCap = 'round'; };
  const fly = (c, x, y, s, col, glow) => {
    c.save(); c.translate(x, y); c.scale(s, s);
    c.fillStyle = 'rgba(190,215,235,.45)'; [-1, 1].forEach(k => { c.beginPath(); c.ellipse(9, k * 5, 13, 4, k * 0.25, 0, 7); c.fill(); });
    c.fillStyle = col; c.beginPath(); c.ellipse(8, 0, 9, 4.6, 0, 0, 7); c.fill(); c.beginPath(); c.arc(-3, 0, 5, 0, 7); c.fill(); c.beginPath(); c.arc(-10, 0, 3.6, 0, 7); c.fill();
    c.fillStyle = '#c0281c'; [-1, 1].forEach(k => { c.beginPath(); c.arc(-10.5, k * 3.1, 2, 0, 7); c.fill(); });
    if(glow){ c.fillStyle = '#64ff96'; c.shadowColor = '#64ff96'; c.shadowBlur = 10; c.beginPath(); c.arc(-9, 0, 2, 0, 7); c.fill(); }
    c.restore();
  };
  const brain = (c, x, y, s, fill, stroke) => {
    c.save(); c.translate(x, y); c.scale(s, s); c.fillStyle = fill; c.strokeStyle = stroke; c.lineWidth = 1.5 / s;
    [[-9, 0, 11, 12], [9, 0, 11, 12], [-27, 0, 7, 13], [27, 0, 7, 13], [0, 11, 9, 6]].forEach(([a, b, d, e]) => { c.beginPath(); c.ellipse(a, b, d, e, 0, 0, 7); c.fill(); c.stroke(); }); c.restore();
  };
  const txt = (c, t, x, y, col, px) => { c.fillStyle = col || 'rgba(255,255,255,.75)'; c.font = `${px || 11}px sans-serif`; c.textAlign = 'center'; c.fillText(t, x, y); };
  return {
    flyvial(c, w, h, col){ bg(c, w, h); [-1, 0, 1].forEach(k => { const x = w / 2 + k * 52, y = h / 2 - 38; c.strokeStyle = 'rgba(200,225,255,.7)'; c.strokeRect(x - 17, y, 34, 78); c.fillStyle = '#efe9dc'; c.fillRect(x - 15, y - 7, 30, 12); c.fillStyle = '#c79a4e'; c.fillRect(x - 16, y + 55, 32, 22); fly(c, x + 2, y + 24, 0.7, col); fly(c, x - 2, y + 43, 0.7, col); }); },
    flycross(c, w, h, col){ bg(c, w, h); fly(c, w * 0.25, h * 0.32, 1.4, col); fly(c, w * 0.72, h * 0.32, 1.4, col); txt(c, 'GAL4', w * 0.25, h * 0.32 + 28); txt(c, 'UAS-GFP', w * 0.72, h * 0.32 + 28); txt(c, '×', w * 0.485, h * 0.32 + 7, '#fff', 20); c.strokeStyle = 'rgba(255,255,255,.5)'; c.beginPath(); c.moveTo(w * 0.485, h * 0.5); c.lineTo(w * 0.485, h * 0.64); c.stroke(); fly(c, w * 0.485, h * 0.78, 1.5, col, true); },
    flydissect(c, w, h, col){ bg(c, w, h); c.fillStyle = 'rgba(90,150,220,.22)'; c.beginPath(); c.ellipse(w / 2, h * 0.6, 86, 36, 0, 0, 7); c.fill(); brain(c, w / 2, h * 0.58, 1.3, '#d987b0', '#ffd0e6'); c.strokeStyle = '#cfd6df'; c.lineWidth = 3; [[-1, 0], [1, 0]].forEach(([k]) => { c.beginPath(); c.moveTo(w / 2 + k * 95, h * 0.1); c.lineTo(w / 2 + k * 44, h * 0.52); c.moveTo(w / 2 + k * 82, h * 0.08); c.lineTo(w / 2 + k * 44, h * 0.52); c.stroke(); }); },
    flyconfocal(c, w, h){ bg(c, w, h); c.fillStyle = '#5b6575'; c.fillRect(w / 2 - 17, 8, 34, 26); c.fillRect(w / 2 - 10, 34, 20, 12); const g = c.createLinearGradient(0, 46, 0, h * 0.6); g.addColorStop(0, 'rgba(90,160,255,.7)'); g.addColorStop(1, 'rgba(90,160,255,.15)'); c.fillStyle = g; c.beginPath(); c.moveTo(w / 2 - 9, 46); c.lineTo(w / 2 + 9, 46); c.lineTo(w / 2 + 2, h * 0.56); c.lineTo(w / 2 - 2, h * 0.56); c.fill(); [2, 1, 0].forEach(k => brain(c, w / 2, h * 0.6 + k * 13, 1.6, `rgba(190,60,170,${0.3 + (2 - k) * 0.18})`, '#ff8ae0')); c.fillStyle = '#64ff96'; [-1, 1].forEach(k => { c.fillRect(w / 2 + k * 15 - 2, h * 0.6 - 14, 4, 16); c.fillRect(w / 2 + (k > 0 ? 5 : -16), h * 0.6 - 1, 11, 4); }); },
    flyslice(c, w, h){ bg(c, w, h); for(let i = 0; i < 7; i++){ c.save(); c.translate(w / 2 - 66 + i * 22, h / 2 + 8 - i * 3); c.transform(0.42, 0.12, 0, 1, 0, 0); c.fillStyle = 'rgba(210,215,225,.2)'; c.strokeStyle = 'rgba(255,255,255,.55)'; c.fillRect(-46, -34, 92, 68); c.strokeRect(-46, -34, 92, 68); brain(c, 0, 0, 1.1, 'rgba(120,125,135,.85)', '#e6e8ee'); c.restore(); } txt(c, '~7,000 slices', w / 2, h - 10); },
    flyem(c, w, h){ bg(c, w, h); c.fillStyle = '#5b6575'; c.fillRect(w / 2 - 15, 8, 30, 78); [22, 42, 62].forEach(y => { c.fillStyle = '#8b97aa'; c.fillRect(w / 2 - 24, y, 48, 10); }); c.strokeStyle = '#8fd0ff'; c.beginPath(); c.moveTo(w / 2, 86); c.lineTo(w / 2, h - 44); c.stroke(); c.fillStyle = '#c9ccd2'; c.fillRect(w / 2 - 50, h - 44, 100, 34); c.strokeStyle = '#3b3f47'; c.lineWidth = 1.2; for(let i = 0; i < 15; i++){ c.beginPath(); c.ellipse(w / 2 - 44 + (i * 37) % 90, h - 38 + (i * 13) % 24, 4 + i % 4 * 1.6, 3 + i % 3, i, 0, 7); c.stroke(); } },
    flytrace(c, w, h){ bg(c, w, h); ['#ff7ad9', '#5be06a', '#4da3ff', '#ffb02e'].forEach((k, i) => { c.strokeStyle = k; c.fillStyle = k; const y = h * (0.2 + i * 0.2); c.beginPath(); c.arc(w * 0.16, y, 6, 0, 7); c.fill(); c.beginPath(); c.moveTo(w * 0.16, y); c.bezierCurveTo(w * 0.35, y - 22, w * 0.45, y + 26, w * 0.62, y); c.lineTo(w * 0.86, y - 13); c.moveTo(w * 0.62, y); c.lineTo(w * 0.84, y + 11); c.stroke(); }); },
    flygraph(c, w, h){ bg(c, w, h); const r = Sculpt.rng(9), P = Array.from({ length: 22 }, () => [w * (0.12 + r() * 0.76), h * (0.12 + r() * 0.76)]); c.lineWidth = 0.8; c.strokeStyle = 'rgba(170,190,255,.35)'; P.forEach((p, i) => { for(let k = 1; k < 4; k++){ const q = P[(i * 5 + k * 7) % 22]; c.beginPath(); c.moveTo(p[0], p[1]); c.lineTo(q[0], q[1]); c.stroke(); } }); P.forEach((p, i) => { c.fillStyle = ['#ff7ad9', '#5be06a', '#4da3ff', '#ffb02e'][i % 4]; c.beginPath(); c.arc(p[0], p[1], 3 + i % 3, 0, 7); c.fill(); }); }
  };
})();
