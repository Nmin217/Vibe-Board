/* ============================================================
   SCULPT — toolkit behind every 3D model in the app
   (loaded before the model files; needs only three.min.js)

   Instead of sticking spheres and cylinders together, a model is made by
     Sculpt.surface(f, ...)  describing a shape as a distance function whose
                             parts melt into each other, then skinning it
     Sculpt.loft(points,...) sweeping a changing cross-section along a curve
     Sculpt.sheet(f, ...)    a thin curved sheet (leaf, petal, wing)
   and shaded with
     Sculpt.mat(...)         physically based material plus fine 3D surface
                             texture, soft edge glow and glass-like edges
     Sculpt.studio(...)      soft-box reflections, tone mapping, backdrop

   Shapes are slow to compute, so finished geometry is cached by name and
   shared between the 3D Anatomy, Life Cycle and Deep Zoom tabs.
   ============================================================ */
const Sculpt = (() => {
'use strict';
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const bell = (x, c, w) => Math.exp(-((x - c) / w) * ((x - c) / w));

// Seeded random numbers, so a model is identical each time it is built
function rng(seed){
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
// Smooth 3D noise, about -1..1
const PERM = (() => { const r = rng(1234), p = Array.from({ length: 256 }, (_, i) => i); for(let i = 255; i > 0; i--){ const j = Math.floor(r() * (i + 1)); [p[i], p[j]] = [p[j], p[i]]; } return new Uint8Array(p.concat(p)); })();
function noise(x, y, z){
  const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z);
  x -= X; y -= Y; z -= Z;
  const u = x * x * (3 - 2 * x), v = y * y * (3 - 2 * y), w = z * z * (3 - 2 * z), a = X & 255, b = Y & 255, c = Z & 255;
  const h = (i, j, k) => PERM[PERM[PERM[(a + i) & 255] + ((b + j) & 255)] + ((c + k) & 255)] / 127.5 - 1;
  const e = (j, k) => { const p = h(0, j, k); return p + (h(1, j, k) - p) * u; };
  const f0 = e(0, 0), f1 = e(0, 1), g0 = f0 + (e(1, 0) - f0) * v, g1 = f1 + (e(1, 1) - f1) * v;
  return g0 + (g1 - g0) * w;
}
const fbm = (x, y, z, o) => { let s = 0, a = 0.5; for(let i = 0; i < (o || 3); i++){ s += a * noise(x, y, z); x = x * 2.03 + 7.1; y = y * 2.03 + 3.7; z = z * 2.03 + 1.9; a *= 0.5; } return s; };

/* ---------- distance functions (negative = inside) ---------- */
const smin = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * 0.25; }; // union that melts together
const smax = (a, b, k) => -smin(-a, -b, k);
const ball = (x, y, z, cx, cy, cz, r) => Math.sqrt((x - cx) * (x - cx) + (y - cy) * (y - cy) + (z - cz) * (z - cz)) - r;
function ell(x, y, z, cx, cy, cz, rx, ry, rz){
  x = (x - cx) / rx; y = (y - cy) / ry; z = (z - cz) / rz;
  const k0 = Math.sqrt(x * x + y * y + z * z); if(k0 < 1e-6) return -Math.min(rx, ry, rz);
  const k1 = Math.sqrt(x * x / (rx * rx) + y * y / (ry * ry) + z * z / (rz * rz));
  return k0 * (k0 - 1) / k1;
}
// limb from a to b whose radius goes from ra to rb
function cone(x, y, z, a, b, ra, rb){
  const bx = b[0] - a[0], by = b[1] - a[1], bz = b[2] - a[2], px = x - a[0], py = y - a[1], pz = z - a[2];
  const t = clamp((px * bx + py * by + pz * bz) / (bx * bx + by * by + bz * bz), 0, 1), dx = px - bx * t, dy = py - by * t, dz = pz - bz * t;
  return Math.sqrt(dx * dx + dy * dy + dz * dz) - (ra + (rb - ra) * t);
}

/* ---------- distance function -> skin (naive surface nets) ----------
   f(x,y,z)  distance       box [[min],[max]]       step  grid size
   opts.color(x,y,z,nx,ny,nz) -> THREE.Color or [r,g,b] (linear)
   opts.ao   how far to look for nearby surfaces when darkening creases */
function surface(f, box, step, opts){
  opts = opts || {};
  if(!opts.fine) step *= 1.22; // `fine`: thin walls that a coarser grid would tear
  const [lo, hi] = box, B = 4;
  const n = [0, 1, 2].map(i => Math.ceil((hi[i] - lo[i]) / step / B) * B + 1), [nx, ny, nz] = n, val = new Float32Array(nx * ny * nz);
  const reach = step * B * 0.87 * 1.7; // half-diagonal of a block, with a margin for inexact distances
  for(let k = 0; k < nz; k += B) for(let j = 0; j < ny; j += B) for(let i = 0; i < nx; i += B){
    const c = f(lo[0] + (i + B / 2) * step, lo[1] + (j + B / 2) * step, lo[2] + (k + B / 2) * step), near = Math.abs(c) < reach;
    for(let kk = k; kk < Math.min(nz, k + B); kk++) for(let jj = j; jj < Math.min(ny, j + B); jj++) for(let ii = i; ii < Math.min(nx, i + B); ii++)
      val[(kk * ny + jj) * nx + ii] = near ? f(lo[0] + ii * step, lo[1] + jj * step, lo[2] + kk * step) : c;
  }
  const id = new Int32Array(nx * ny * nz).fill(-1), pos = [], idx = [];
  const at = (i, j, k) => (k * ny + j) * nx + i;
  const E = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]], v = new Float32Array(8);
  for(let k = 0; k < nz - 1; k++) for(let j = 0; j < ny - 1; j++) for(let i = 0; i < nx - 1; i++){
    const a = at(i, j, k); let m = 0;
    for(let q = 0; q < 8; q++){ v[q] = val[a + (q & 1) + (q & 2 ? nx : 0) + (q & 4 ? nx * ny : 0)]; if(v[q] < 0) m++; }
    if(m === 0 || m === 8) continue;
    let sx = 0, sy = 0, sz = 0, c = 0;
    for(const [p, q] of E) if((v[p] < 0) !== (v[q] < 0)){ const t = v[p] / (v[p] - v[q]); sx += (p & 1) + ((q & 1) - (p & 1)) * t; sy += ((p >> 1) & 1) + (((q >> 1) & 1) - ((p >> 1) & 1)) * t; sz += (p >> 2) + ((q >> 2) - (p >> 2)) * t; c++; }
    id[a] = pos.length / 3; pos.push(lo[0] + (i + sx / c) * step, lo[1] + (j + sy / c) * step, lo[2] + (k + sz / c) * step);
  }
  const quad = (a, b, c, d, flip) => { if(a < 0 || b < 0 || c < 0 || d < 0) return; if(flip) idx.push(a, c, b, a, d, c); else idx.push(a, b, c, a, c, d); };
  for(let k = 1; k < nz - 1; k++) for(let j = 1; j < ny - 1; j++) for(let i = 1; i < nx - 1; i++){
    const a = at(i, j, k), s = val[a] < 0;
    if(s !== (val[a + 1] < 0)) quad(id[a], id[a - nx], id[a - nx - nx * ny], id[a - nx * ny], !s);
    if(s !== (val[a + nx] < 0)) quad(id[a], id[a - nx * ny], id[a - 1 - nx * ny], id[a - 1], !s);
    if(s !== (val[a + nx * ny] < 0)) quad(id[a], id[a - 1], id[a - 1 - nx], id[a - nx], !s);
  }
  // exact position, normal, crease shading and colour for every point
  const N = pos.length / 3, nor = new Float32Array(N * 3), col = new Float32Array(N * 3), e = step * 0.6, ao = opts.ao === undefined ? step * 7 : opts.ao;
  for(let i = 0; i < N; i++){
    let x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
    let gx, gy, gz, l;
    for(let pass = 0; pass < 2; pass++){
      gx = f(x + e, y, z) - f(x - e, y, z); gy = f(x, y + e, z) - f(x, y - e, z); gz = f(x, y, z + e) - f(x, y, z - e); l = Math.sqrt(gx * gx + gy * gy + gz * gz) || 1;
      if(pass === 0){ const d = clamp(f(x, y, z) * 2 * e / l, -step, step); x -= gx / l * d; y -= gy / l * d; z -= gz / l * d; }
    }
    gx /= l; gy /= l; gz /= l;
    let o = 1;
    if(ao) for(let q = 1; q <= 3; q++){ const h = ao * q / 3; o -= Math.max(0, h - f(x + gx * h, y + gy * h, z + gz * h)) / h * 0.3; }
    o = clamp(o, 0.18, 1);
    pos[i * 3] = x; pos[i * 3 + 1] = y; pos[i * 3 + 2] = z; nor[i * 3] = gx; nor[i * 3 + 1] = gy; nor[i * 3 + 2] = gz;
    const c = opts.color ? opts.color(x, y, z, gx, gy, gz) : null;
    col[i * 3] = (c ? (c.isColor ? c.r : c[0]) : 1) * o; col[i * 3 + 1] = (c ? (c.isColor ? c.g : c[1]) : 1) * o; col[i * 3 + 2] = (c ? (c.isColor ? c.b : c[2]) : 1) * o;
  }
  return geo(pos, nor, col, idx);
}
function geo(pos, nor, col, idx){
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos instanceof Float32Array ? pos : new Float32Array(pos), 3));
  if(nor) g.setAttribute('normal', new THREE.BufferAttribute(nor instanceof Float32Array ? nor : new Float32Array(nor), 3));
  g.setAttribute('color', new THREE.BufferAttribute(col instanceof Float32Array ? col : new Float32Array(col), 3));
  g.setIndex(new THREE.BufferAttribute(pos.length / 3 > 65535 ? new Uint32Array(idx) : new Uint16Array(idx), 1));
  if(!nor) g.computeVertexNormals();
  return g;
}
const colOf = c => Array.isArray(c) ? c : c && c.isColor ? [c.r, c.g, c.b] : hex(c === undefined ? 0xffffff : c);
const _hex = {};
const hex = c => _hex[c] || (_hex[c] = (q => [q.r, q.g, q.b])(new THREE.Color(c)));       // linear rgb
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const shade = (c, k) => [c[0] * k, c[1] * k, c[2] * k];

/* ---------- a cross-section swept along a curve ----------
   r(t, a)  radius at position t (0..1) and angle a       o.seg, o.radial
   o.color(t, a) or a fixed colour    o.up  keeps angle 0 pointing that way
   o.offset(t,a) -> Vector3 (optional extra displacement)   o.round  soft ends */
function loft(pts, r, o){
  o = o || {};
  const cv = pts.getPointAt ? pts : new THREE.CatmullRomCurve3(pts, false, o.type || 'centripetal'), lite = o.fine ? 1 : 0.7, n = o.seg > 50 ? Math.round(o.seg * lite) : o.seg || 40, k = o.radial > 9 ? Math.max(8, Math.round(o.radial * lite)) : o.radial || 12, len = cv.getLength();
  const R = typeof r === 'function' ? r : () => r, pos = [], col = [], idx = [];
  let N0 = null, tPrev = null;
  for(let i = 0; i <= n; i++){
    // rings bunch up near the ends so rounding is smooth
    const s = i / n, t = o.round === false ? s : s - 0.12 * Math.sin(s * Math.PI * 2) / Math.PI, c = cv.getPointAt(clamp(t, 0, 1)), T = cv.getTangentAt(clamp(t, 0, 1));
    if(o.up){ N0 = o.up.clone().addScaledVector(T, -o.up.dot(T)).normalize(); }
    else if(!N0){ N0 = Math.abs(T.y) < 0.9 ? V(0, 1, 0) : V(1, 0, 0); N0.addScaledVector(T, -N0.dot(T)).normalize(); }
    else { const q = new THREE.Quaternion().setFromUnitVectors(tPrev, T); N0.applyQuaternion(q).addScaledVector(T, -N0.dot(T)).normalize(); }
    tPrev = T.clone();
    const Bn = V().crossVectors(T, N0);
    for(let j = 0; j < k; j++){
      const a = j / k * Math.PI * 2; let q = R(t, a);
      if(o.round !== false){ const e = Math.min(t, 1 - t) * len, m = R(clamp(t, 0.02, 0.98), a); if(e < m) q *= Math.sqrt(Math.max(0, 1 - (1 - e / m) * (1 - e / m))); }
      const ca = Math.cos(a) * q * (o.flat ? 1 : 1), sa = Math.sin(a) * q * (o.wide || 1);
      let px = c.x + N0.x * ca + Bn.x * sa, py = c.y + N0.y * ca + Bn.y * sa, pz = c.z + N0.z * ca + Bn.z * sa;
      pos.push(px, py, pz);
      const cc = colOf(typeof o.color === 'function' ? o.color(t, a, px, py, pz) : o.color); col.push(cc[0], cc[1], cc[2]);
      if(i < n){ const p = i * k + j, p2 = i * k + (j + 1) % k; idx.push(p, p2, p + k, p2, p2 + k, p + k); }
    }
  }
  return geo(pos, null, col, idx);
}

/* ---------- thin curved sheet: f(u,v) -> [x,y,z], both 0..1 ---------- */
function sheet(f, nu, nv, color){
  const pos = [], col = [], idx = [];
  for(let i = 0; i <= nu; i++) for(let j = 0; j <= nv; j++){
    const u = i / nu, v = j / nv, p = f(u, v), c = colOf(typeof color === 'function' ? color(u, v, p) : color);
    pos.push(p[0], p[1], p[2]); col.push(c[0], c[1], c[2]);
    if(i < nu && j < nv){ const a = i * (nv + 1) + j; idx.push(a, a + 1, a + nv + 1, a + 1, a + nv + 2, a + nv + 1); }
  }
  return geo(pos, null, col, idx);
}

// Many pieces -> one geometry. Each piece: geometry, or { g, m: Matrix4, c: colour }
function merge(list){
  let nv = 0, ni = 0;
  list = list.map(p => p.isBufferGeometry ? { g: p } : p);
  list.forEach(p => { nv += p.g.attributes.position.count; ni += p.g.index ? p.g.index.count : p.g.attributes.position.count; });
  const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), col = new Float32Array(nv * 3).fill(1), idx = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
  let v0 = 0, i0 = 0; const q = V(), nm = new THREE.Matrix3();
  list.forEach(({ g, m, c }) => {
    const P = g.attributes.position, N = g.attributes.normal, C = g.attributes.color, cc = c !== undefined ? colOf(c) : null;
    if(m) nm.getNormalMatrix(m);
    for(let i = 0; i < P.count; i++){
      q.fromBufferAttribute(P, i); if(m) q.applyMatrix4(m); q.toArray(pos, (v0 + i) * 3);
      q.fromBufferAttribute(N, i); if(m) q.applyMatrix3(nm).normalize(); q.toArray(nor, (v0 + i) * 3);
      for(let k = 0; k < 3; k++) col[(v0 + i) * 3 + k] = (C ? C.array[i * 3 + k] : 1) * (cc ? cc[k] : 1);
    }
    const flip = m && m.determinant() < 0, n = g.index ? g.index.count : P.count;
    for(let i = 0; i < n; i++){ const j = flip ? i - i % 3 + [0, 2, 1][i % 3] : i; idx[i0 + i] = v0 + (g.index ? g.index.array[j] : j); }
    v0 += P.count; i0 += n;
  });
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3)); out.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); out.setAttribute('color', new THREE.BufferAttribute(col, 3)); out.setIndex(new THREE.BufferAttribute(idx, 1));
  return out;
}
const place = (p, s, r) => new THREE.Matrix4().compose(V(p[0], p[1], p[2]), new THREE.Quaternion().setFromEuler(new THREE.Euler(...(r || [0, 0, 0]))), Array.isArray(s) ? V(s[0], s[1], s[2]) : V(s || 1, s || 1, s || 1));

// Smooth lumpy blob (indexed, so it shades smoothly at any size)
function blob(r, amt, freq, seed, seg, color){
  const n = seg || 28, pos = [], col = [], idx = [], c = colOf(color);
  for(let i = 0; i <= n; i++) for(let j = 0; j < n * 2; j++){
    const th = i / n * Math.PI, ph = j / n * Math.PI, x = Math.sin(th) * Math.cos(ph), y = Math.cos(th), z = Math.sin(th) * Math.sin(ph), d = fbm(x * freq + seed, y * freq + seed * 1.7, z * freq, 3), k = r * (1 + amt * d);
    pos.push(x * k, y * k, z * k); const s = 1 + d * 0.35; col.push(c[0] * s, c[1] * s, c[2] * s);
    if(i < n){ const w = n * 2, a = i * w + j, b = i * w + (j + 1) % w; idx.push(a, b, a + w, b, b + w, a + w); }
  }
  return geo(pos, null, col, idx);
}

/* ---------- geometry cache ---------- */
const cache = {}, sent = new Set();
// '?v=55' from this file's own address, so the worker loads the same version
const VERSION_QUERY = typeof document !== 'undefined' && document.currentScript ? new URL(document.currentScript.src).search : '';
function cached(key, make){
  if(!cache[key]){ cache[key] = make(); cache[key].userData.shared = true; }
  return cache[key]; // disposeObject3D() leaves `shared` geometry alone
}
// Worker side: hand over every shape that is new since the last call
function exportNew(post){
  Object.keys(cache).forEach(key => {
    if(sent.has(key)) return; sent.add(key);
    const g = cache[key], m = { key, pos: g.attributes.position.array.slice(), nor: g.attributes.normal.array.slice(), col: g.attributes.color.array.slice(), idx: g.index.array.slice(), groups: groups(g).slice() };
    post(m, [m.pos.buffer, m.nor.buffer, m.col.buffer, m.idx.buffer, m.groups.buffer]);
  });
}
// Page side: start the worker and fill the cache as shapes arrive
function warm(done){
  if(typeof Worker === 'undefined') return;
  try {
    const w = new Worker('sculpt-worker.js' + VERSION_QUERY);
    w.onmessage = ({ data: m }) => {
      if(m.done){ if(done) done(); return; }
      if(cache[m.key]) return; // the page needed it sooner and built it itself
      const g = new THREE.BufferGeometry();
      [['position', m.pos], ['normal', m.nor], ['color', m.col]].forEach(([n, a]) => g.setAttribute(n, new THREE.BufferAttribute(a, 3)));
      g.setIndex(new THREE.BufferAttribute(m.idx, 1)); g.userData.shared = true; g.userData.groups = m.groups;
      cache[m.key] = g;
    };
    w.onerror = e => { e.preventDefault(); w.terminate(); };
  } catch(e) { /* not allowed here: shapes are built on demand */ }
}

/* ---------- material ----------
   o: color, rough, coat (wet/varnished layer), opacity, side ...
   detail: { h, amp, tint }  fine relief. h is one or two noise terms, such as
           'sF(p*30.)*.6+sC(p*vec3(9.,60.,9.))*.4' (sF grainy, sC cobbled).
           They become numbers fed to ONE shared shader: compiling a separate
           shader per material is slow on small graphics chips.
   glow:   light leaking through thin edges, as in living tissue (0..1)
   glass:  opacity in the middle relative to the rim (see-through bodies) */
const GLSL = `
float sH(vec3 p){ p = fract(p*vec3(.1031,.1030,.0973)); p += dot(p, p.yxz+33.33); return fract((p.x+p.y)*p.z); }
float sN(vec3 p){ vec3 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(mix(sH(i),sH(i+vec3(1,0,0)),f.x),mix(sH(i+vec3(0,1,0)),sH(i+vec3(1,1,0)),f.x),f.y),
             mix(mix(sH(i+vec3(0,0,1)),sH(i+vec3(1,0,1)),f.x),mix(sH(i+vec3(0,1,1)),sH(i+vec3(1,1,1)),f.x),f.y),f.z); }
float sF(vec3 p){ return sN(p)*.6+sN(p*2.1+5.)*.28+sN(p*4.3+9.)*.12; }
vec3 sH3(vec3 p){ p = fract(p*vec3(.1031,.1030,.0973)); p += dot(p, p.yxz+33.33); return fract((p.xxy+p.yxx)*p.zyx); }
float sC(vec3 p){ p-=.5; vec3 i=floor(p), f=fract(p); float d=1.; for(int k=0;k<8;k++){ vec3 g=vec3(k&1,(k>>1)&1,k>>2), o=g+(sH3(i+g)-.5)*.75-f; d=min(d,dot(o,o)); } return 1.-sqrt(d); }
uniform vec4 uA, uB; uniform vec2 uK, uD, uG; // noise scale+weight twice, noise kinds, (depth, tint), (glow, glass)
float sOne(vec3 p, float k){ return k > .5 ? sC(p) : sF(p); }
float sHeight(vec3 p){ float h = sOne(p*uA.xyz, uK.x)*uA.w; if(uB.w > 0.) h += sOne(p*uB.xyz, uK.y)*uB.w; return h; }
`;
function parseDetail(d){
  const t = d ? [...d.h.matchAll(/s([FC])\(p\*(?:vec3\(([^)]*)\)|([\d.]+))\)(?:\*([\d.]+))?/g)].map(m => { const v = m[2] ? m[2].split(',').map(Number) : [+m[3], +m[3], +m[3]]; return { v: new THREE.Vector4(v[0], v[1], v[2], m[4] ? +m[4] : 1), k: m[1] === 'C' ? 1 : 0 }; }) : [];
  const none = { v: new THREE.Vector4(1, 1, 1, 0), k: 0 }, [a, b] = [t[0] || none, t[1] || none];
  return { a: a.v, b: b.v, k: new THREE.Vector2(a.k, b.k), d: d && t.length ? new THREE.Vector2(d.amp || 0, d.tint || 0) : new THREE.Vector2() };
}
function mat(o){
  o = Object.assign({ color: 0xffffff, rough: 0.55 }, o);
  const p = { color: o.color, roughness: o.rough, metalness: 0, vertexColors: o.vertexColors !== false, emissive: 0x000000, emissiveIntensity: 0, transparent: !!(o.glass !== undefined || (o.opacity !== undefined && o.opacity < 1)), opacity: o.opacity === undefined ? 1 : o.opacity, side: o.side || THREE.FrontSide };
  if(o.depthWrite !== undefined) p.depthWrite = o.depthWrite;
  if(o.coat){ p.clearcoat = o.coat; p.clearcoatRoughness = o.coatRough || 0.25; }
  if(o.iris){ p.iridescence = o.iris; p.iridescenceIOR = 1.5; p.iridescenceThicknessRange = [150, 420]; }
  const m = o.coat || o.iris ? new THREE.MeshPhysicalMaterial(p) : new THREE.MeshStandardMaterial(p);
  if(o.env !== undefined) m.envMapIntensity = o.env;
  const q = parseDetail(o.detail), g = new THREE.Vector2(o.glow || 0, o.glass === undefined ? 1 : o.glass), has = q.d.x + q.d.y > 0;
  m.customProgramCacheKey = () => 'sculpt' + has;
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, { uA: { value: q.a }, uB: { value: q.b }, uK: { value: q.k }, uD: { value: q.d }, uG: { value: g } });
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vObj;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvObj = position;');
    let s = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vObj;\n' + GLSL);
    if(has) s = s.replace('#include <color_fragment>', `#include <color_fragment>
        float sh0 = sHeight(vObj); diffuseColor.rgb *= 1. + uD.y * (sh0 - .5) * 2.;`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        { vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition), r1 = cross(sy, normal), r2 = cross(normal, sx); float dt = dot(sx, r1) * faceDirection;
          float hh = sh0 * uD.x; vec2 dh = clamp(vec2(dFdx(hh), dFdy(hh)), -length(sx)*1.2, length(sx)*1.2);
          normal = normalize(abs(dt) * normal - sign(dt) * (dh.x * r1 + dh.y * r2)); }`);
    sh.fragmentShader = s.replace('#include <opaque_fragment>', `{ float rim = 1. - clamp(abs(dot(normalize(normal), normalize(vViewPosition))), 0., 1.);
        outgoingLight += diffuseColor.rgb * uG.x * (rim * rim * .9 + .12); diffuseColor.a *= mix(uG.y, 1., pow(rim, 1.7)); }
        #include <opaque_fragment>`);
  };
  return m;
}

/* ---------- mesh with quick picking ----------
   Sculpted skins have many triangles; testing all of them on every mouse
   move is slow. Triangles are grouped, and groups the pointer misses skipped. */
const has3 = typeof THREE !== 'undefined'; // without it only rng() is usable
const [_ray, _inv, _s, _a, _b, _c, _p] = has3 ? [new THREE.Ray(), new THREE.Matrix4(), new THREE.Sphere(), V(), V(), V(), V()] : [], CH = 192;
function groups(g){ // [x, y, z, radius] for each run of CH indices
  if(g.userData.groups) return g.userData.groups;
  const ix = g.index.array, P = g.attributes.position.array, out = new Float32Array(Math.ceil(ix.length / CH) * 4);
  for(let i = 0, q = 0; i < ix.length; i += CH, q += 4){
    let x0 = 1e9, y0 = 1e9, z0 = 1e9, x1 = -1e9, y1 = -1e9, z1 = -1e9;
    for(let j = i, e = Math.min(ix.length, i + CH); j < e; j++){ const k = ix[j] * 3, x = P[k], y = P[k + 1], z = P[k + 2]; if(x < x0) x0 = x; if(x > x1) x1 = x; if(y < y0) y0 = y; if(y > y1) y1 = y; if(z < z0) z0 = z; if(z > z1) z1 = z; }
    out[q] = (x0 + x1) / 2; out[q + 1] = (y0 + y1) / 2; out[q + 2] = (z0 + z1) / 2; out[q + 3] = Math.hypot(x1 - x0, y1 - y0, z1 - z0) / 2;
  }
  return (g.userData.groups = out);
}
function quickRaycast(rc, hits){
  const g = this.geometry; if(!g.index) return;
  if(!g.boundingSphere) g.computeBoundingSphere();
  _s.copy(g.boundingSphere).applyMatrix4(this.matrixWorld); if(!rc.ray.intersectsSphere(_s)) return;
  _ray.copy(rc.ray).applyMatrix4(_inv.copy(this.matrixWorld).invert());
  const ix = g.index.array, P = g.attributes.position, two = this.material.side === THREE.DoubleSide;
  let best = null, bd = Infinity;
  const G = groups(g), O = _ray.origin, D = _ray.direction;
  for(let q = 0; q < G.length; q += 4){
    const x = G[q] - O.x, y = G[q + 1] - O.y, z = G[q + 2] - O.z, t = x * D.x + y * D.y + z * D.z;
    if(x * x + y * y + z * z - t * t > G[q + 3] * G[q + 3]) continue; // the ray misses this group
    for(let j = q / 4 * CH, e = Math.min(ix.length, j + CH); j < e; j += 3){
      _a.fromBufferAttribute(P, ix[j]); _b.fromBufferAttribute(P, ix[j + 1]); _c.fromBufferAttribute(P, ix[j + 2]);
      if(!_ray.intersectTriangle(_a, _b, _c, !two, _p)) continue;
      const w = _p.clone().applyMatrix4(this.matrixWorld), d = rc.ray.origin.distanceTo(w);
      if(d < bd && d >= rc.near && d <= rc.far){ bd = d; best = w; }
    }
  }
  if(best) hits.push({ distance: bd, point: best, object: this });
}
function add(grp, geometry, material, name, order){
  const m = new THREE.Mesh(geometry, material);
  if(name) m.name = name;
  m.raycast = quickRaycast; m.castShadow = !material.transparent; m.receiveShadow = true;
  if(order) m.renderOrder = order;
  grp.add(m);
  return m;
}

/* ---------- hairs: one draw call. list: { p, d (direction), len, r } ---------- */
function hairGeo(){
  return cached('hair', () => { const pos = [], col = [], idx = [], k = 3, n = 2; for(let i = 0; i <= n; i++) for(let j = 0; j < k; j++){ const t = i / n, a = j / k * 6.2832, r = 1 - t * 0.94; pos.push(Math.cos(a) * r, t, Math.sin(a) * r + 0); col.push(1, 1, 1); if(i < n){ const p = i * k + j, q = i * k + (j + 1) % k; idx.push(p, p + k, q, q, p + k, q + k); } } return geo(pos, null, col, idx); });
}
function hairs(grp, list, color, name, bend){
  const im = new THREE.InstancedMesh(hairGeo(), mat({ color: color === undefined ? 0x1c1008 : color, rough: 0.4 }), list.length), M = new THREE.Matrix4(), q = new THREE.Quaternion(), up = V(0, 1, 0);
  list.forEach((h, i) => { const d = h.d.clone().normalize(); q.setFromUnitVectors(up, d); M.compose(h.p, q, V(h.r, h.len, h.r)); im.setMatrixAt(i, M); });
  im.raycast = () => {}; im.computeBoundingSphere(); im.computeBoundingBox();
  if(name) im.name = name;
  im.castShadow = true;
  grp.add(im);
  return im;
}
// Pick n random points on a geometry's surface: { p, n }
function scatter(g, n, seed, keep){
  const r = rng(seed), P = g.attributes.position, N = g.attributes.normal, out = [];
  for(let t = 0; t < n * 30 && out.length < n; t++){ const i = Math.floor(r() * P.count), p = V().fromBufferAttribute(P, i), m = V().fromBufferAttribute(N, i); if(!keep || keep(p, m)) out.push({ p, n: m, u: r() }); }
  return out;
}

/* ---------- lighting shared by the three 3D tabs ---------- */
function studio(renderer, scene){
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05;
  // reflections: a dark room with soft-boxes
  const room = new THREE.Scene(), box = (c, k, p, s) => { const m = new THREE.Mesh(new THREE.BoxGeometry(s[0], s[1], s[2]), new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(k) })); m.position.set(p[0], p[1], p[2]); room.add(m); return m; };
  const wall = box(0x3a434f, 1, [0, 0, 0], [24, 24, 24]); wall.material.side = THREE.BackSide;
  box(0x2a2420, 1, [0, -11, 0], [24, 1, 24]);
  box(0xfff4e6, 9, [3, 10.5, 3], [9, 0.4, 7]); box(0xdfeaff, 5, [-11, 3, 3], [0.4, 9, 6]); box(0xffffff, 4, [11, 2, -4], [0.4, 8, 4]); box(0xffe9d0, 2.5, [2, 1, 11.4], [5, 7, 0.4]);
  const pm = new THREE.PMREMGenerator(renderer), rt = pm.fromScene(room, 0.03);
  scene.environment = rt.texture; pm.dispose();
  room.traverse(o => { if(o.isMesh){ o.geometry.dispose(); o.material.dispose(); } });
  // backdrop: soft pool of light instead of flat black
  const c = document.createElement('canvas'); c.width = c.height = 512; const x = c.getContext('2d'), g = x.createRadialGradient(256, 235, 20, 256, 256, 370);
  g.addColorStop(0, '#2b3542'); g.addColorStop(0.5, '#151c26'); g.addColorStop(1, '#080c12'); x.fillStyle = g; x.fillRect(0, 0, 512, 512);
  const im = x.getImageData(0, 0, 512, 512), r = rng(4); for(let i = 0; i < im.data.length; i += 4){ const q = (r() - 0.5) * 3; im.data[i] += q; im.data[i + 1] += q; im.data[i + 2] += q; } x.putImageData(im, 0, 0); // hides colour banding
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; scene.background = t;
  const L = (col, k, p) => { const l = new THREE.DirectionalLight(col, k); l.position.set(p[0], p[1], p[2]); scene.add(l); return l; };
  const key = L(0xfff1e0, 2.3, [2.6, 4.6, 3.4]); L(0xbcd4ff, 0.7, [-4, 1, 2.5]); L(0xdfe9ff, 1.1, [-1.5, 2.5, -4]);
  return key;
}
/* ---------- keeps motion smooth on slow graphics chips ----------
   While the model is moving, resolution drops step by step until frames keep
   up; when it stops, one full-sharpness frame is drawn. If a drop doesn't
   help (the screen itself is slow), it is undone. Shared by the 3D tabs. */
const LEVELS = [1, 0.8, 0.63, 0.5];
let level = 0, locked = false, sum = 0, cnt = 0, before = 0, lowered = 0;
function pacer(renderer){
  // The canvas must always fill its box, or a lower resolution would shrink the picture.
  Object.assign(renderer.domElement.style, { display: 'block', width: '100%', height: '100%' });
  let last = 0, ratio = 1;
  // never draw more than ~2.2 million pixels: a 4K screen has 8 million
  const size = new THREE.Vector2(), base = () => { renderer.getSize(size); return Math.min(1, Math.sqrt(2.2e6 / Math.max(1, size.x * size.y))); };
  const set = r => { if(r !== ratio){ ratio = r; renderer.setPixelRatio(r); } };
  return {
    // call right before drawing a moving frame; `goal` = intended ms per frame
    moving(now, goal){
      const dt = now - last; last = now;
      if(dt < 400 && dt > 0){
        sum += dt; cnt++;
        if(cnt >= 14){
          const avg = sum / cnt; sum = cnt = 0;
          if(before && avg > before * 0.92){ level = Math.max(0, level - 1); locked = true; before = 0; }
          else { before = 0; if(!locked && avg > goal * 1.35 && level < LEVELS.length - 1){ before = avg; level++; lowered = now; } }
        }
      } else { // motion starts again; every minute, see if a sharper picture works now
        sum = cnt = 0; before = 0;
        if(now - lowered > 60000){ locked = false; if(level){ level--; lowered = now; } }
      }
      set(base() * LEVELS[level]);
    },
    // true once motion has stopped and a sharp frame is still owed
    settle(now){ const b = base(); if(ratio === b || now - last < 160) return false; set(b); return true; }
  };
}
return { V, clamp, lerp, smooth, bell, rng, noise, fbm, smin, smax, ball, ell, cone, surface, loft, sheet, merge, place, blob, cached, exportNew, warm, pacer, mat, add, hairs, scatter, studio, hex, mix, shade, geo };
})();
