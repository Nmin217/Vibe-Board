/* ============================================================
   DEEP ZOOM — continuous 3D LOD, organism → tissue → cell →
   organelle → nucleus → chromosome → DNA

   HOW THE "CONTINUOUS" ZOOM WORKS
   A literal single camera flying through nested real-world scale
   (mm organism -> nm DNA, an 8-order-of-magnitude range) isn't
   meaningful to render or navigate. Instead, each tier is built as
   its own small Three.js group sized to roughly fill the frame at
   "rest". The camera never moves. A continuous zoom value (dzZoom)
   drives two things every frame: (1) each visible group's scale,
   which grows smoothly as the user zooms deeper into that tier's
   band, and (2) near each tier boundary, a blend window where the
   *current* tier keeps growing/fading out while the *next* tier's
   group fades in already mid-grow. That simultaneous grow+crossfade
   is what sells "diving through" one scale into the next as one
   continuous gesture rather than a discrete swap -- the same trick
   nested/cosmic-zoom visualizations use. It reuses the tier-band
   concept (ZOOM_TIERS/getZoomTier) proven out in organisms.js.

   SPEED
   The shapes come from cell-models.js and are cached, so a tier is built
   once (usually ahead of time, by sculpt-worker.js). Rendering only happens
   on demand, at a resolution that adapts while moving, and only the 1-2 tiers on screen at a given zoom are ever updated.
   ============================================================ */

/* ---------- tier bands ----------
   Mirrors the *shape* of organisms.js's ZOOM_TIERS (7 named bands,
   same ids/labels) but with a finite top end, since each band here
   also needs a numeric span to drive continuous scale-growth math. */
const DZ_TIERS = [
  { id:'organism',   min:1,  max:5,  label:'Organism',   icon:'🧫' },
  { id:'tissue',     min:5,  max:11, label:'Tissue',     icon:'🧱' },
  { id:'cell',       min:11, max:18, label:'Cell',       icon:'🔵' },
  { id:'organelle',  min:18, max:26, label:'Organelle',  icon:'🟠' },
  { id:'nucleus',    min:26, max:34, label:'Nucleus',    icon:'🟣' },
  { id:'chromosome', min:34, max:42, label:'Chromosome', icon:'🧬' },
  { id:'dna',        min:42, max:50, label:'DNA',        icon:'🔗' },
];
const DZ_ZOOM_MIN = 1, DZ_ZOOM_MAX = 50;
const DZ_CAMERA_RADIUS = 4.3; // fixed camera distance -- comfortably beyond the largest
                               // tier's bounding radius (~2) even at max DZ_GROWTH scale
const DZ_BLEND = 0.28;      // fraction of a tier's band spent crossfading into the next
const DZ_GROWTH = 2.0;      // how many x a tier's group grows across its own band -- kept
                             // modest relative to DZ_CAMERA_RADIUS below so scaled geometry
                             // never reaches (let alone clips through) the fixed camera

/* ---------- state ---------- */
let dzRenderer, dzScene, dzCamera;
let dzReady = false;
let dzAnimId = null;
let dzZoom = DZ_ZOOM_MIN;
let dzOrbit = { theta: 0.5, phi: 1.2 };   // simple fixed-radius orbit, no dolly
let dzDragging = false, dzLastX = 0, dzLastY = 0, dzPinchDist = 0;
let dzTierCache = {};        // key: `${orgId}:${isPlant}:${tierId}` -> { group, hotspots:[{id,label,color,localPos,fact}] }
let dzActiveHsKey = null;
let dzPace = null; // see Sculpt.pacer

const dzDom = {};
function dzCacheDom(){
  dzDom.canvas = document.getElementById('dz-canvas');
  dzDom.wrap = document.getElementById('dz-canvas-wrap');
  dzDom.badge = document.getElementById('dz-tier-badge');
  dzDom.strip = document.getElementById('dz-tier-strip');
  dzDom.loadBadge = document.getElementById('dz-load-badge');
  dzDom.sidTitle = document.getElementById('sid-title-dz');
  dzDom.sidSub = document.getElementById('sid-sub-dz');
  dzDom.sidBody = document.getElementById('sid-body-dz');
  dzDom.partsList = document.getElementById('dz-parts-list');
}

/* ---------- small color helper (no texture generation needed here) ---------- */
function dzShade(hex, amt){
  hex = (hex || '#888888').replace('#', '');
  if(hex.length === 3) hex = hex.split('').map(c => c + c).join('');
  const num = parseInt(hex, 16);
  let r = (num >> 16) + amt, g = ((num >> 8) & 0xff) + amt, b = (num & 0xff) + amt;
  r = Math.max(0, Math.min(255, r)); g = Math.max(0, Math.min(255, g)); b = Math.max(0, Math.min(255, b));
  return (r << 16) | (g << 8) | b;
}

/* ============================================================
   INIT
   ============================================================ */
function initDeepZoom(){
  dzCacheDom();
  if(!dzDom.canvas || typeof THREE === 'undefined') return;

  dzRenderer = new THREE.WebGLRenderer({ canvas: dzDom.canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
  dzRenderer.setPixelRatio(1); // same CPU lever as the main 3D view
  dzRenderer.outputColorSpace = THREE.SRGBColorSpace;

  dzScene = new THREE.Scene();
  dzCamera = new THREE.PerspectiveCamera(40, 1, 0.05, 50);
  dzPace = Sculpt.pacer(dzRenderer);
  Sculpt.studio(dzRenderer, dzScene); // same lights and reflections as the 3D Anatomy tab

  dzWireControls();
  dzBuildTierStrip();
  dzReady = true;
  dzResize();
}

function dzBuildTierStrip(){
  if(!dzDom.strip || dzDom.strip.childElementCount) return;
  DZ_TIERS.forEach(t => {
    const chip = document.createElement('div');
    chip.className = 'dz-tier-chip';
    chip.dataset.tier = t.id;
    chip.textContent = t.icon + ' ' + t.label;
    chip.onclick = () => dzSetZoom(t.min + (t.max - t.min) * 0.15);
    dzDom.strip.appendChild(chip);
  });
}

function dzWireControls(){
  const el = dzDom.canvas;

  function updateCam(){
    const r = DZ_CAMERA_RADIUS;
    const sinPhi = Math.sin(dzOrbit.phi);
    dzCamera.position.set(
      r * sinPhi * Math.sin(dzOrbit.theta),
      r * Math.cos(dzOrbit.phi),
      r * sinPhi * Math.cos(dzOrbit.theta)
    );
    dzCamera.lookAt(0, 0, 0);
  }
  dzCamera && updateCam();
  dzWireControls._updateCam = updateCam;

  el.addEventListener('mousedown', e => { dzDragging = true; dzLastX = e.clientX; dzLastY = e.clientY; });
  window.addEventListener('mousemove', e => {
    if(!dzDragging) return;
    dzOrbit.theta -= (e.clientX - dzLastX) * 0.006;
    dzOrbit.phi = Math.max(0.3, Math.min(Math.PI - 0.3, dzOrbit.phi - (e.clientY - dzLastY) * 0.006));
    dzLastX = e.clientX; dzLastY = e.clientY;
    dzRequestRender();
  });
  window.addEventListener('mouseup', () => dzDragging = false);

  el.addEventListener('wheel', e => {
    e.preventDefault();
    dzSetZoom(dzZoom + (e.deltaY < 0 ? 1.4 : -1.4));
  }, { passive: false });

  el.addEventListener('touchstart', e => {
    if(e.touches.length === 1){ dzDragging = true; dzLastX = e.touches[0].clientX; dzLastY = e.touches[0].clientY; }
    else if(e.touches.length === 2){
      dzDragging = false; // second finger down: it's a pinch now, stop orbiting
      const dx = e.touches[0].clientX - e.touches[1].clientX, dy = e.touches[0].clientY - e.touches[1].clientY;
      dzPinchDist = Math.sqrt(dx*dx + dy*dy);
    }
  }, { passive: true });
  el.addEventListener('touchmove', e => {
    if(e.touches.length === 2){
      const dx = e.touches[0].clientX - e.touches[1].clientX, dy = e.touches[0].clientY - e.touches[1].clientY;
      const d = Math.sqrt(dx*dx + dy*dy);
      dzSetZoom(dzZoom + (d - dzPinchDist) * 0.05);
      dzPinchDist = d;
      return;
    }
    if(e.touches.length === 1 && dzDragging){
      dzOrbit.theta -= (e.touches[0].clientX - dzLastX) * 0.006;
      dzOrbit.phi = Math.max(0.3, Math.min(Math.PI - 0.3, dzOrbit.phi - (e.touches[0].clientY - dzLastY) * 0.006));
      dzLastX = e.touches[0].clientX; dzLastY = e.touches[0].clientY;
      dzRequestRender();
    }
  }, { passive: true });
  // When one finger of a pinch lifts, hand orbiting straight to the finger
  // that's still down (previously orbit stayed off until every finger lifted
  // and the visitor touched again).
  el.addEventListener('touchend', e => {
    if(e.touches.length === 1){ dzDragging = true; dzLastX = e.touches[0].clientX; dzLastY = e.touches[0].clientY; }
    else dzDragging = false;
  }, { passive: true });

  // Tap/click (not a drag) selects whatever is under the pointer.
  let downX = 0, downY = 0, downPointers = 0, multiTouch = false;
  el.addEventListener('pointerdown', e => {
    downPointers++;
    if(downPointers > 1) multiTouch = true;
    if(downPointers === 1){ downX = e.clientX; downY = e.clientY; multiTouch = false; }
  });
  el.addEventListener('pointerup', e => {
    downPointers = Math.max(0, downPointers - 1);
    if(multiTouch || Math.hypot(e.clientX - downX, e.clientY - downY) > 6) return;
    const pick = dzHotspotAt(e.clientX, e.clientY);
    if(pick) dzSelectHotspot(pick.tierId, pick.hs.id);
  });
  el.addEventListener('pointercancel', () => { downPointers = 0; });
  // Pointer cursor over anything selectable (throttled; mouse only).
  let hoverT = 0;
  el.addEventListener('pointermove', e => {
    if(e.pointerType !== 'mouse' || dzDragging || dzRenderNeeded) return;
    const now = performance.now();
    if(now - hoverT < 80) return;
    hoverT = now;
    el.style.cursor = dzHotspotAt(e.clientX, e.clientY, true) ? 'pointer' : '';
  });

  window.addEventListener('resize', dzResize);
}

function dzResize(){
  if(!dzReady) return;
  const r = dzDom.wrap.getBoundingClientRect();
  if(r.width < 2 || r.height < 2) return;
  dzRenderer.setSize(r.width, r.height, false);
  dzCamera.aspect = r.width / r.height;
  dzCamera.updateProjectionMatrix();
  dzRequestRender();
}

let dzRenderNeeded = true;
function dzRequestRender(){ dzRenderNeeded = true; dzEnsureAnimating(); }
function dzEnsureAnimating(){
  if(currentView === 'deepzoom' && dzReady && !dzAnimId){
    dzAnimId = requestAnimationFrame(dzAnimate);
  }
}

/* ============================================================
   GEOMETRY BUILDERS — one THREE.Group per tier, built once per
   (organism, isPlant, tier) and cached.
   ============================================================ */
function dzDisposeGroup(group){ disposeObject3D(group); } // also frees textures (see app.js)
function dzClearCache(){
  Object.values(dzTierCache).forEach(entry => { if(entry.group.parent) dzScene.remove(entry.group); dzDisposeGroup(entry.group); });
  dzTierCache = {};
}

/* Adds a sculpted shape to a tier. Living tissue look by default. */
function dzPut(group, geometry, opts, pos, scale, rot, order){
  const m = Sculpt.add(group, geometry, Sculpt.mat(Object.assign({ rough: 0.45, coat: 0.4, coatRough: 0.3, glow: 0.3, detail: { h: 'sF(p*40.)', amp: 0.004, tint: 0.2 } }, opts)), null, order);
  if(pos) m.position.set(pos[0], pos[1], pos[2]);
  if(scale) Array.isArray(scale) ? m.scale.set(scale[0], scale[1], scale[2]) : m.scale.setScalar(scale);
  if(rot) m.rotation.set(rot[0], rot[1], rot[2]);
  return m;
}

/* Click-to-glow highlighting, same idea as the 3D Anatomy tab's
   highlight3dStructure(): boost the selected structure's emissive, and
   restore every mesh's own authored baseline (not just 0) on deselect. */
let dzHighlightedMeshes = [];
function dzClearHighlight(){
  dzHighlightedMeshes.forEach(mesh => {
    const m = mesh && mesh.material;
    if(!m || !m.emissive) return;
    m.emissive.setHex(m.userData.baseEmissiveHex || 0);
    m.emissiveIntensity = m.userData.baseEmissiveIntensity || 0;
  });
  dzHighlightedMeshes = [];
}
function dzApplyHighlight(target){
  dzClearHighlight();
  const meshes = Array.isArray(target) ? target : [target];
  meshes.forEach(mesh => {
    if(!mesh || !mesh.material || !mesh.material.emissive) return;
    mesh.material.emissive.setHex(0xffe14d);
    mesh.material.emissiveIntensity = 0.42; // glow, but keep the surface visible
    dzHighlightedMeshes.push(mesh);
  });
  dzRequestRender();
}

/* ---- Tier 0: Organism (simplified silhouette, cheaper than the Anatomy tab's) ---- */
/* Collects every mesh in a subtree whose .name matches (buildWormModel /
   buildPlantModel name several meshes identically, e.g. all 8 leaves are
   named 'leaf' -- for click-to-glow we want ALL of them, not just the first
   .getObjectByName() match). */
function dzCollectMeshesByName(root, name){
  const out = [];
  root.traverse(obj => { if(obj.isMesh && obj.name === name) out.push(obj); });
  return out;
}

/* Remember how each material was built, so the fade between tiers, the
   click glow and the see-through skin can all return to it. */
function dzNormalizeReusedMaterials(root){
  root.traverse(obj => {
    if(!obj.isMesh || !obj.material) return;
    const m = obj.material, u = m.userData;
    if(u.baseOpacity !== undefined) return;
    u.baseOpacity = m.opacity; u.baseTransparent = m.transparent;
    u.baseEmissiveHex = m.emissive ? m.emissive.getHex() : 0; u.baseEmissiveIntensity = m.emissiveIntensity || 0;
    u._see = { o: m.opacity, t: m.transparent, d: m.depthWrite }; // used by revealPart() in app.js
  });
}

/* ---- Tier 0: Organism — the same models as the 3D Anatomy tab, including
   its mutant switch (they read the same `mutantViewActive` flag). ---- */
function dzBuildOrganismTier(isPlant, color){
  const grp = new THREE.Group();
  const positions = isPlant ? buildPlantModel(grp) : currentOrg.model.type === 'fly' ? buildFlyModel(grp) : buildWormModel(grp);

  const hotspots = (currentOrg.hotspots3d || []).map(hs => {
    const pos = positions && positions[hs.id] ? positions[hs.id] : { x: hs.pos[0], y: hs.pos[1], z: hs.pos[2] };
    const anatomyDesc = currentOrg.data && currentOrg.data[hs.id] && currentOrg.data[hs.id].anatomy
      ? currentOrg.data[hs.id].anatomy.desc
      : (hs.sub || hs.name);
    return {
      id: hs.id, label: hs.name, color: hs.color,
      localPos: [pos.x, pos.y, pos.z],
      mesh: dzCollectMeshesByName(grp, hs.id),
      fact: anatomyDesc,
    };
  });

  // The real models are built at the 3D Anatomy tab's own scale (worm ~4
  // units long) rather than this tier's original ~2.6-unit stand-in, so
  // this tier gets its own rest scale instead of the shared default of 1 --
  // otherwise it would grow past the fixed Deep Zoom camera (see
  // DZ_CAMERA_RADIUS) during the tier's own grow/blend animation.
  return { group: grp, hotspots, restScale: 0.6 };
}

/* ---- Tier 1: Tissue — a patch of cells, angular (plant) or rounded (animal) ---- */
function dzBuildTissueTier(isPlant, color){
  const group = new THREE.Group(), C = CellShapes;
  const nuclei = dzPut(group, C.tissuePart(isPlant, 'nuclei'), { color: 0x6f86e0, glow: 0.5, detail: { h: 'sF(p*50.)', amp: 0.004, tint: 0.35 } });
  dzPut(group, C.tissuePart(isPlant, 'specks'), isPlant ? { color: 0x3f8a2c, detail: { h: 'sC(p*90.)', amp: 0.003, tint: 0.4 } } : { glow: 0.4 });
  const cells = dzPut(group, C.tissuePart(isPlant, 'cells'), { color: dzShade(color, isPlant ? 55 : 45), rough: 0.25, coat: 0.8, coatRough: 0.15, opacity: 0.92, glass: isPlant ? 0.26 : 0.3, glow: 0.35, depthWrite: false, detail: { h: 'sF(p*24.)', amp: 0.006, tint: 0.2 } }, null, null, null, 2);
  const hotspots = [
    { id:'wall', label: isPlant ? 'Cell wall' : 'Cell membrane', color:'#ffcf5c', localPos:[-0.2, 0.22, 0.15], mesh: cells, // one mesh, so every cell lights up
      fact: isPlant
        ? "Plant cells build their own rigid armor out of cellulose — the same molecule that makes cotton and paper. Stiffened with lignin in wood, it lets a tree stand 300 feet tall without a skeleton."
        : "Unlike a plant cell, this one has no rigid wall — just a flexible membrane. That's exactly why animal cells can squish, change shape, and even crawl." },
    { id:'nucleus', label:'Nucleus', color:'#7f9cff', localPos:[0.1, -0.1, 0.08], mesh: nuclei,
      fact:"Every cell you can see here is carrying a full copy of the genome — the complete instruction manual for building the whole organism, packed into something a few thousandths of a millimeter wide." }
  ];
  return { group, hotspots };
}

/* ---- Tier 2: single Cell ---- */
function dzBuildCellTier(isPlant, color){
  const group = new THREE.Group(), C = CellShapes, r = Sculpt.rng(isPlant ? 4 : 9);
  const NU = isPlant ? [-0.5, -0.38, 0.02] : [0.05, -0.02, 0.05], NR = isPlant ? 0.42 : 0.62; // nucleus: where, how big
  const chloroplasts = [], mitochondria = [];
  let membrane;
  if(isPlant){
    membrane = dzPut(group, C.plantWall(), { rough: 0.7, coat: 0.15, glow: 0.25, detail: { h: 'sF(p*vec3(12.,60.,30.))*.6+sF(p*vec3(60.,12.,30.))*.4', amp: 0.008, tint: 0.3 } });
    dzPut(group, C.vacuole(), { color: 0x9fd0e6, rough: 0.12, coat: 1, coatRough: 0.06, opacity: 0.75, glass: 0.16, depthWrite: false, glow: 0.3, detail: undefined }, null, null, null, 3); // the big water store
    [[-0.66, 0.5], [-0.36, 0.58], [0.0, 0.57], [0.36, 0.58], [0.66, 0.46], [0.7, 0.1], [0.67, -0.26], [0.46, -0.55], [0.1, -0.57], [-0.7, 0.1]].forEach(([x, y], i) => {
      chloroplasts.push(dzPut(group, C.chloroplast(), { glow: 0.4, detail: { h: 'sF(p*60.)', amp: 0.003, tint: 0.25 } }, [x, y, 0.1 + 0.05 * (i % 2)], 0.72 + 0.1 * r(), [0, 0, Math.abs(x) > 0.6 ? 1.45 : 0.15 * (r() - 0.5)]));
    });
  } else {
    dzPut(group, C.fibres(), { color: 0x9fc2b0, opacity: 0.5, detail: undefined });
    membrane = dzPut(group, C.animalCell(), { color: dzShade(color, 45), rough: 0.22, coat: 0.9, coatRough: 0.12, opacity: 0.9, glass: 0.16, glow: 0.35, depthWrite: false, detail: { h: 'sF(p*16.)*.6+sC(p*40.)*.4', amp: 0.008, tint: 0.25 } }, null, null, null, 4);
    dzPut(group, C.er(), { detail: { h: 'sC(p*70.)', amp: 0.004, tint: 0.3 } }, NU, NR);
    dzPut(group, C.golgi(), {}, [-0.44, -0.34, 0.16], 0.72, [0.5, 0.2, 0.8]);
  }
  (isPlant ? [[-0.2, -0.6, 0.12, 0.2], [-0.72, -0.12, 0.14, 1.4], [0.3, -0.6, 0.02, 0.1], [0.72, 0.28, 0.0, 1.5]]
           : [[-0.5, 0.32, 0.12, 0.9], [-0.1, 0.56, 0.1, -0.2], [-0.62, 0.0, -0.05, 1.5], [0.16, -0.58, 0.14, 0.3], [0.5, -0.48, 0.0, -0.7], [-0.2, 0.42, -0.3, 0.4], [0.34, 0.56, -0.1, -0.5]]).forEach(([x, y, z, a], i) => {
    mitochondria.push(dzPut(group, i % 2 ? C.mito() : C.mitoOpen(), {}, [x, y, z], isPlant ? 0.42 : 0.56, [0, i % 2 ? 0.4 : 0, a]));
  });
  dzPut(group, C.crowd(isPlant ? 'plant' : 'animal', isPlant ? 90 : 170, (x, y, z) => { const d = Math.hypot(x - NU[0], y - NU[1], z - NU[2]), s = isPlant ? C.plantShape(x, y, z) : C.animalShape(x, y, z); return d > NR * 0.56 && (isPlant ? s < -0.09 && s > -0.18 : s < -0.09); }, [0.9, 0.85, isPlant ? 0.24 : 0.6]), { glow: 0.45 });
  // nucleus: see-through enough to show the nucleolus inside
  const nucleus = dzPut(group, C.nucleus(), { opacity: 0.95, glass: 0.5, depthWrite: false, detail: { h: 'sF(p*30.)', amp: 0.006, tint: 0.25 } }, NU, NR, null, 1);
  const nucleolus = dzPut(group, C.nucleolus(), { glow: 0.6 }, [NU[0] + 0.08 * NR, NU[1] + 0.06 * NR, NU[2] + 0.1 * NR], NR * 0.62);
  const hotspots = [
    { id:'nucleus', label:'Nucleus', color:'#7f9cff', localPos:[NU[0], NU[1], NU[2] + NR * 0.5], mesh: nucleus,
      fact: isPlant
        ? "Uncoiled, the DNA in this nucleus (two copies of the 135-million-letter genome) would stretch about 9 cm — thousands of times longer than the cell itself."
        : currentOrg.model.type === 'fly'
        ? "Uncoiled, the DNA of one copy of the fly's genome (about 180 million letters) would stretch about 6 cm, or 12 cm for both copies: far longer than the whole fly. A human nucleus holds about 2 m."
        : "Uncoiled, the DNA in a single copy of the worm's genome would stretch about 3 cm (about 7 cm for both sets) — thousands of times wider than the cell. A human nucleus holds about 2 m." },
    { id:'membrane', label: isPlant ? 'Cell wall' : 'Cell membrane', color:'#ffcf5c', localPos:[0.62, 0.52, 0.2], mesh: membrane,
      fact: isPlant
        ? "Plant cells build their own rigid armor out of cellulose, giving them that characteristic rectangular, tightly-packed look under a microscope."
        : "A cell membrane is only about 5–10 nanometers thick. Stack 10,000 of them and you'd barely match the width of a human hair — yet it precisely controls everything entering or leaving the cell." },
    { id:'mitochondria', label:'Mitochondria', color:'#e8a830', localPos: mitochondria[0].position.toArray(), mesh: mitochondria,
      fact:"Mitochondria are the cell's power plants — they convert nutrients into ATP, the energy currency nearly every process in the cell runs on." },
    { id:'nucleolus', label:'Nucleolus', color:'#ffd23c', localPos: nucleolus.position.toArray(), mesh: nucleolus, inside: 'nucleus',
      fact:"The nucleolus is where ribosomes get built — it's the busiest-looking spot inside the nucleus because a growing cell needs a constant supply of fresh ribosomes to keep making proteins." }
  ];
  if(isPlant && chloroplasts.length){
    const c0 = chloroplasts[0];
    hotspots.push({ id:'chloroplast', label:'Chloroplast', color:'#2f7a3a', localPos:[c0.position.x, c0.position.y, c0.position.z + 0.2], mesh: chloroplasts,
      fact:"Chloroplasts have their own DNA too, just like mitochondria — another leftover from an ancient free-living bacterium that a plant cell's ancestor absorbed and kept around for its photosynthesis." });
  }
  return { group, hotspots };
}

/* ---- Tier 3: Organelles — nucleus, ER, Golgi, mitochondria ---- */
function dzBuildOrganelleTier(){
  const group = new THREE.Group(), C = CellShapes, NU = [-0.42, 0.2, 0];
  const nucleus = dzPut(group, C.nucleus(), { detail: { h: 'sF(p*30.)', amp: 0.006, tint: 0.25 } }, NU);
  const er = dzPut(group, C.er(), { detail: { h: 'sC(p*70.)', amp: 0.003, tint: 0.25 } }, NU);
  const ribosomes = dzPut(group, C.ribosomes(), { color: 0x6b3a5c, detail: undefined }, NU); // the dots that make it "rough"
  const golgi = dzPut(group, C.golgi(), {}, [0.62, -0.5, 0.2], 1.15, [0.55, 0.1, -0.5]);
  const mitochondria = [[-0.75, -0.55, 0.15, 0.35, 1], [-0.1, -0.72, 0.1, -0.15, 0], [0.78, 0.42, 0.1, 1.2, 1], [0.95, -0.02, -0.15, 1.7, 0], [0.25, 0.86, 0, -0.25, 1], [-1.02, 0.12, -0.1, 1.45, 0]]
    .map(([x, y, z, a, open]) => dzPut(group, open ? C.mitoOpen() : C.mito(), {}, [x, y, z], 1.05, [0, open ? 0 : 0.5, a]));
  dzPut(group, C.crowd('organelle', 150, (x, y, z) => Math.hypot(x - NU[0], y - NU[1], z) > 0.95 && Math.hypot(x - 0.62, y + 0.5, z - 0.2) > 0.36, [1.25, 1, 0.35]), { glow: 0.45 });

  const hotspots = [
    { id:'nucleus', label:'Nucleus', color:'#7f9cff', localPos:[NU[0], NU[1], 0.5], mesh: nucleus,
      fact:"The nucleus is often called the cell's control center, but it doesn't send instructions out directly — it ships out RNA copies of genes, like sending photocopies instead of the original blueprint." },
    { id:'er', label:'Endoplasmic reticulum', color:'#ffb37a', localPos:[0.32, 0.12, 0.2], mesh: [er, ribosomes],
      fact:"The ER is the cell's factory floor — about a third of all the kinds of protein a cell makes are threaded into it as they're built, to be folded and sent onward." },
    { id:'golgi', label:'Golgi apparatus', color:'#8ee6c0', localPos: golgi.position.toArray(), mesh: golgi,
      fact:"The Golgi apparatus works like a post office: it takes proteins fresh from the ER, packages them, and addresses each one for delivery to exactly the right destination in (or outside of) the cell." },
    { id:'mitochondria', label:'Mitochondria', color:'#e8a830', localPos: mitochondria[0].position.toArray(), mesh: mitochondria,
      fact:"Mitochondria have their own small DNA, separate from the nucleus — a leftover from billions of years ago when they were free-living bacteria that got absorbed into what became complex cells." }
  ];
  return { group, hotspots };
}

/* ---- Tier 4: Nucleus — envelope with pores, nucleolus, chromatin ---- */
function dzBuildNucleusTier(){
  const group = new THREE.Group(), C = CellShapes;
  const envelope = dzPut(group, C.envelope(), { side: THREE.DoubleSide, detail: { h: 'sF(p*36.)', amp: 0.004, tint: 0.25 } }); // cut open toward the viewer
  const nucleolus = dzPut(group, C.nucleolus(), { glow: 0.45, detail: { h: 'sC(p*46.)', amp: 0.008, tint: 0.4 } }, [0.14, -0.12, 0.1]);
  const chromatin = dzPut(group, C.chromatin(), { glow: 0.45, detail: undefined });
  const hotspots = [
    { id:'envelope', label:'Nuclear envelope', color:'#7f9cff', localPos:[-0.7, 0.45, 0], mesh: envelope,
      fact:"The nuclear envelope is dotted with hundreds to thousands of tiny pores — wide enough to let RNA and small proteins pass through, but tight enough to keep the DNA safely locked inside." },
    { id:'nucleolus', label:'Nucleolus', color:'#ffd23c', localPos:[0.14, -0.12, 0.38], mesh: nucleolus,
      fact:"The nucleolus isn't wrapped in its own membrane at all — it's a dense clump of proteins and RNA that forms around the genes for ribosomal RNA, where the cell builds its ribosomes." },
    { id:'chromatin', label:'Chromatin', color:'#c0a8f0', localPos: new THREE.Vector3().fromBufferAttribute(chromatin.geometry.attributes.position, chromatin.geometry.attributes.position.count >> 4).toArray(), mesh: chromatin,
      fact:"Chromatin is DNA in its everyday, loosely-spooled working form. It only coils up tight into the classic X-shaped chromosome you'd recognize right before a cell divides." }
  ];
  return { group, hotspots };
}

/* ---- Tier 5: a single Chromosome — X-shaped, 4 chromatid arms + centromere ---- */
function dzBuildChromosomeTier(){
  const group = new THREE.Group();
  const arms = dzPut(group, CellShapes.chromosome(), { rough: 0.55, detail: { h: 'sC(p*48.)*.6+sF(p*90.)*.4', amp: 0.009, tint: 0.35 } });
  const centromere = dzPut(group, CellShapes.centromere(), { rough: 0.5, detail: { h: 'sC(p*48.)', amp: 0.008, tint: 0.35 } }, null, [1.22, 1.35, 1.45]);
  // Worm chromosomes are holocentric (no single centromere), so the worm gets
  // its own facts for the same textbook X-shaped model.
  const isPlant = typeof currentOrg !== 'undefined' && currentOrg && currentOrg.model && currentOrg.model.type === 'plant';
  const isFly = currentOrg.model.type === 'fly';
  const hotspots = [
    { id:'centromere', label: isPlant || isFly ? 'Centromere' : 'Sister chromatids', color:'#ff9dbc', localPos:[0, 0, 0.1], mesh: centromere,
      fact: isFly
        ? "The two copies of a chromosome stay joined here until the cell divides. Fruit flies have just 4 pairs of chromosomes (2n = 8), which made them ideal for early genetics."
        : isPlant
        ? "Right before a cell divides, each chromosome's two identical copies stay zipped together at the centromere — then get yanked apart to opposite ends of the cell in a matter of minutes. Arabidopsis has 10 chromosomes (2n = 10)."
        : "This is the textbook X shape. Real worm chromosomes have no single centromere: spindle fibres grab them along their whole length (they're 'holocentric'). The worm has 12 chromosomes (2n = 12)." },
    { id:'band', label:'Chromosome arms', color:'#8a4f86', localPos:[-0.2, 0.45, 0.08], mesh: arms,
      fact: isFly
        ? "In the larva's salivary glands, chromosomes copy themselves about 10 times without separating. These giant 'polytene' chromosomes have stripes you can see with a simple microscope, and gave us the first detailed maps of where genes sit."
        : "Human chromosomes are told apart by stripy stained bands, but worm and Arabidopsis chromosomes are too tiny — scientists identify them with glowing DNA probes (FISH) instead." }
  ];
  return { group, hotspots };
}

/* ---- Tier 6: DNA — the double helix, atom by atom ---- */
function dzBuildDnaTier(){
  const group = new THREE.Group();
  const look = { rough: 0.35, coat: 0.6, coatRough: 0.2, glow: 0.25, detail: undefined };
  const bases = dzPut(group, CellShapes.dnaPart('bases'), look), rail = dzPut(group, CellShapes.dnaPart('rail'), look);
  const hotspots = [
    { id:'basepair', label:'Base pair', color:'#3ddc73', localPos:[0, 0.06, 0], mesh: bases,
      fact:"There are only 4 letters in the DNA alphabet — A, T, G, and C — yet their order across ~100 million positions (worm), ~135 million (Arabidopsis) or ~180 million (fruit fly) spells out an entire organism." },
    { id:'backbone', label:'Sugar-phosphate backbone', color:'#4d9eff', localPos:[0.34, 0.5, 0], mesh: rail,
      fact:"The twisting 'rails' of the double helix are made of alternating sugar and phosphate molecules. The helix completes one full twist roughly every 10.5 base pairs." }
  ];
  return { group, hotspots };
}

const DZ_BUILDERS = {
  organism:   (isPlant, color) => dzBuildOrganismTier(isPlant, color),
  tissue:     (isPlant, color) => dzBuildTissueTier(isPlant, color),
  cell:       (isPlant, color) => dzBuildCellTier(isPlant, color),
  organelle:  (isPlant, color) => dzBuildOrganelleTier(),
  nucleus:    (isPlant, color) => dzBuildNucleusTier(),
  chromosome: (isPlant, color) => dzBuildChromosomeTier(),
  dna:        (isPlant, color) => dzBuildDnaTier(),
};

const dzTierKey = id => `${currentOrg.id}:${!!currentOrg.model && currentOrg.model.type === 'plant'}:${id}`;
function dzGetOrBuildTier(tierId){
  const org = currentOrg;
  if(!org) return null;
  const isPlant = org.model && org.model.type === 'plant';
  const key = dzTierKey(tierId);
  if(dzTierCache[key]) return dzTierCache[key];
  const built = DZ_BUILDERS[tierId](isPlant, org.color || '#888888');
  dzNormalizeReusedMaterials(built.group);
  built.group.visible = false;
  dzScene.add(built.group);
  dzTierCache[key] = built;
  if(dzWireMode) dzSetGroupWireframe(built.group, true);
  return built;
}

/* ---- Transparent/wireframe toggle, same idea as the 3D Anatomy tab's
   toggleWire() -- lets you see internal structures at any tier. Applies
   to every cached tier (not just the currently visible one) so the mode
   persists as you continue zooming through the model. ---- */
let dzWireMode = false;
function dzSetGroupWireframe(group, on){
  group.traverse(obj => {
    if(!obj.isMesh || !obj.material) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    mats.forEach(m => { if('wireframe' in m) m.wireframe = on; });
  });
}
function dzToggleWire(){
  dzWireMode = !dzWireMode;
  const btn = document.getElementById('dz-wire-btn');
  if(btn) btn.classList.toggle('active', dzWireMode);
  Object.values(dzTierCache).forEach(entry => dzSetGroupWireframe(entry.group, dzWireMode));
  dzRequestRender();
}

/* ============================================================
   ORG SWITCH / VIEW ENTER-LEAVE
   ============================================================ */
function dzOnOrgChanged(){
  dzClearCache();
  dzHighlightedMeshes = []; // old meshes are about to be disposed -- drop refs, don't try to restore them
  dzActiveHsKey = null;
  dzPartsListTierId = null; // force rebuild -- same tier id, but a different organism's hotspots
  if(dzDom.partsList) dzDom.partsList.innerHTML = '';
  // Clear the previous organism's fact from the sidebar.
  const t = document.getElementById('sid-title-dz'), sub = document.getElementById('sid-sub-dz'), b = document.getElementById('sid-body-dz');
  if(t) t.textContent = 'Select a structure';
  if(sub) sub.textContent = 'Zoom in, then tap any part';
  if(b) b.innerHTML = '<div class="sid-empty"><div class="big-icon">🌀</div>Scroll, pinch, or use the ＋/－ buttons to dive from the whole organism down to DNA. Tap any part of the model along the way, or pick one from the list above.</div>';
  if(typeof dzRequestRender === 'function') dzRequestRender();
}

function dzOnEnterView(){
  if(!dzReady) initDeepZoom();
  if(!dzReady){
    if(dzDom.loadBadge){
      dzDom.loadBadge.style.display = 'block';
      dzDom.loadBadge.textContent = typeof THREE === 'undefined'
        ? '3D engine not loaded — Deep Zoom needs the same Three.js library as the Anatomy tab.'
        : 'Initializing deep zoom…';
    }
    return;
  }
  if(dzDom.loadBadge) dzDom.loadBadge.style.display = 'none';
  dzResize();
  dzRequestRender();
}
function dzOnLeaveView(){
  if(dzAnimId){ cancelAnimationFrame(dzAnimId); dzAnimId = null; }
}

/* ============================================================
   SELECTION -- by clicking the model or the sidebar parts list
   ============================================================ */
function dzSelectHotspot(tierId, hsId){
  dzActiveHsKey = tierId + ':' + hsId;
  if(dzDom.partsList && tierId === dzPartsListTierId) markActivePart(dzDom.partsList, hsId);
  const entry = dzGetOrBuildTier(tierId);
  const hs = entry.hotspots.find(h => h.id === hsId);
  if(!hs) return;
  dzDom.sidTitle.textContent = hs.label;
  dzDom.sidSub.textContent = DZ_TIERS.find(t => t.id === tierId).label + ' tier';
  dzDom.sidBody.innerHTML = `<div class="fact"><div class="fact-lbl">Did you know</div><div class="fact-val">${hs.fact}</div></div>`;
  if(tierId === 'organism'){ // make the skin see-through when the part is inside it
    revealPart(entry.group, hsId, currentOrg.model.type);
    entry.group.traverse(o => { const m = o.material; if(o.isMesh && m){ m.userData.baseOpacity = m.opacity; m.userData.baseTransparent = m.transparent; } });
  }
  if(hs.mesh) dzApplyHighlight(hs.mesh);
}

/* ---- Click anywhere on the model to select what's under the cursor ----
   Uses pickPartAt() (app.js) on the tier on screen, mapping meshes back to
   that tier's hotspots. Enclosing shells (cell membrane/wall, nuclear
   envelope) cover everything inside them, so a hit on something inside
   wins over the shell around it. A click on an unlabelled part of the
   model (e.g. the worm's body wall) picks the nearest label instead. */
const DZ_ENCLOSING = new Set(['wall', 'membrane', 'envelope']);
function dzPickTierId(){
  const st = dzGetTierState(dzZoom);
  return (st.next && st.blend >= 0.5) ? st.next.id : st.tier.id;
}
function dzMeshMap(entry){
  if(entry._meshMap) return entry._meshMap;
  const map = new Map();
  entry.hotspots.forEach(hs => {
    (Array.isArray(hs.mesh) ? hs.mesh : [hs.mesh]).forEach(m => { if(m && !map.has(m)) map.set(m, hs); });
  });
  return (entry._meshMap = map);
}
function dzHotspotAt(clientX, clientY, quick){
  if(!dzReady || !currentOrg) return null;
  const tierId = dzPickTierId();
  const entry = dzGetOrBuildTier(tierId);
  if(!entry) return null;
  const map = dzMeshMap(entry);
  const hs = pickPartAt(clientX, clientY, {
    canvas: dzDom.canvas, camera: dzCamera, group: entry.group, parts: entry.hotspots, reach: 110, quick,
    partOf: mesh => map.get(mesh) || null,
    posOf: h => entry.group.localToWorld(new THREE.Vector3(h.localPos[0], h.localPos[1], h.localPos[2])),
    isShell: h => DZ_ENCLOSING.has(h.id) && [].concat(h.mesh)[0].material.depthWrite === false // see-through ones only
  });
  return hs ? { tierId, hs } : null;
}

/* Sidebar list of every part in the CURRENT tier. Uses the same
   dzSelectHotspot() as clicking the model, so both light up the same meshes
   and show the same fact. It is also the keyboard route to every part. */
let dzPartsListTierId = null;
function dzUpdatePartsList(tierId){
  if(!dzDom.partsList || tierId === dzPartsListTierId) return;
  dzPartsListTierId = tierId;
  const entry = dzGetOrBuildTier(tierId);
  if(!entry) return;
  renderPartsList(dzDom.partsList, entry.hotspots.map(h => ({ key: h.id, label: h.label, color: h.color })),
    dzActiveHsKey && dzActiveHsKey.startsWith(tierId + ':') ? dzActiveHsKey.slice(tierId.length + 1) : null,
    id => dzSelectHotspot(tierId, id));
}

/* ============================================================
   PER-FRAME TIER BLEND STATE
   ============================================================ */
function dzGetTierState(zoom){
  zoom = Math.max(DZ_ZOOM_MIN, Math.min(DZ_ZOOM_MAX, zoom));
  let idx = DZ_TIERS.findIndex(t => zoom < t.max);
  if(idx === -1) idx = DZ_TIERS.length - 1;
  const tier = DZ_TIERS[idx];
  const span = tier.max - tier.min;
  const t = Math.max(0, Math.min(1, (zoom - tier.min) / span));
  const hasNext = idx < DZ_TIERS.length - 1;
  let blend = 0;
  if(hasNext && t > (1 - DZ_BLEND)) blend = (t - (1 - DZ_BLEND)) / DZ_BLEND;
  return { idx, tier, t, blend, next: hasNext ? DZ_TIERS[idx + 1] : null };
}

function dzApplyTierVisibility(state){
  // Hide the previously-active tiers that are no longer relevant (cheap: only
  // ever 1-2 groups are visible, so there's nothing expensive to sweep here).
  DZ_TIERS.forEach(t => {
    if(t.id !== state.tier.id && !(state.next && t.id === state.next.id)){
      const key = dzTierKey(t.id);
      if(dzTierCache[key]) dzTierCache[key].group.visible = false;
    }
  });

  const curEntry = dzGetOrBuildTier(state.tier.id);
  curEntry.group.visible = true;
  const curRest = curEntry.restScale || 1;
  const curScale = curRest * (1 + state.t * (DZ_GROWTH - 1));
  curEntry.group.scale.setScalar(curScale);
  const curOpacity = state.blend > 0 ? (1 - state.blend) : 1;
  dzSetGroupOpacity(curEntry.group, curOpacity);

  if(state.next){
    const nextEntry = dzGetOrBuildTier(state.next.id);
    if(state.blend > 0){
      nextEntry.group.visible = true;
      const nextRest = nextEntry.restScale || 1;
      const nextScale = nextRest * (0.18 + state.blend * 0.82);
      nextEntry.group.scale.setScalar(nextScale);
      dzSetGroupOpacity(nextEntry.group, state.blend);
    } else {
      nextEntry.group.visible = false;
    }
  }

  // Badge + tier strip
  if(dzDom.badge) dzDom.badge.textContent = `${state.tier.icon} ${state.tier.label} · ${dzZoom.toFixed(1)}×`;
  if(dzDom.strip){
    Array.from(dzDom.strip.children).forEach(chip => {
      chip.classList.toggle('active', chip.dataset.tier === state.tier.id);
    });
  }
  dzUpdatePartsList(state.tier.id);
}

function dzSetGroupOpacity(group, fade){
  group.traverse(obj => {
    const m = obj.isMesh && obj.material;
    if(!m || m.opacity === undefined) return;
    const u = m.userData;
    setSeeThrough(m, (u.baseOpacity === undefined ? 1 : u.baseOpacity) * fade, u.baseTransparent || fade < 0.999, m.depthWrite); // (app.js)
  });
}

/* ============================================================
   ZOOM CONTROL
   ============================================================ */
function dzSetZoom(v){
  dzZoom = Math.max(DZ_ZOOM_MIN, Math.min(DZ_ZOOM_MAX, v));
  dzRequestRender();
}
function dzZoomStep(delta){ dzSetZoom(dzZoom + delta); }
function dzResetView(){
  dzZoom = DZ_ZOOM_MIN;
  dzOrbit = { theta: 0.5, phi: 1.2 };
  dzRequestRender();
}

/* ============================================================
   RENDER LOOP (demand-based, ~30fps cap, matches main 3D view)
   ============================================================ */
// While nothing moves, get the levels above and below ready (build + shaders)
let dzIdleSince = 0;
function dzPrepareNeighbours(){
  const i = dzGetTierState(dzZoom).idx, t = [DZ_TIERS[i + 1], DZ_TIERS[i - 1]].find(t => t && !dzTierCache[dzTierKey(t.id)]);
  if(!t || dzDragging) return;
  const e = dzGetOrBuildTier(t.id); e.group.visible = true; dzSetGroupOpacity(e.group, 0.5); // shaders for the fade
  dzRenderer.compileAsync(e.group, dzCamera, dzScene).catch(() => {});
  e.group.visible = false; dzIdleSince = performance.now();
}
function dzAnimate(now){
  if(currentView !== 'deepzoom'){ dzAnimId = null; return; }
  if(!currentOrg){ dzAnimId = requestAnimationFrame(dzAnimate); return; }

  const sharpen = !dzRenderNeeded && dzPace.settle(now);
  if(dzRenderNeeded || sharpen){
    if(!sharpen) dzPace.moving(now, 1000 / 60);
    dzRenderNeeded = false; dzIdleSince = now;
    wireControlsUpdateCam();
    dzApplyTierVisibility(dzGetTierState(dzZoom));
    dzRenderer.render(dzScene, dzCamera);
  } else if(dzIdleSince && now - dzIdleSince > 350){ dzIdleSince = 0; dzPrepareNeighbours(); }
  dzAnimId = requestAnimationFrame(dzAnimate);
}
function wireControlsUpdateCam(){
  if(dzWireControls._updateCam) dzWireControls._updateCam();
}
