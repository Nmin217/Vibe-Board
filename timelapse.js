/* ============================================================
   TIME-LAPSE — a continuous, looping growth animation through an
   organism's whole life cycle, synced to the existing stage-card list.

   APPROACH: rather than rebuilding geometry every frame (expensive,
   would jitter), every visual part of the organism (body, pharynx,
   gonad bump, vulva bump, leaves, flower, siliques, ...) is built ONCE
   per organism and cached. Each part carries a small "growth profile"
   function mapping continuous progress (0..1 across the whole life
   cycle) to a {scale, opacity} pair. Every frame just re-evaluates
   those profiles and applies scale/opacity -- identical spirit to how
   Deep Zoom animates tier groups, just with more, smaller parts.

   Stage boundaries are spaced evenly across the 6 stages (equal
   fractions of progress) rather than parsed from the free-text
   "duration" strings in the JSON (e.g. "2-6 weeks") -- those are
   elapsed-time-since-germination ranges, not stage lengths, and
   parsing them reliably into relative weights isn't worth the
   fragility for a stylized illustrative animation.
   ============================================================ */

let tlRenderer, tlScene, tlCamera;
let tlReady = false;
let tlAnimId = null;
let tlProgress = 0;       // 0..1 across the whole life cycle, loops
let tlPlaying = false;
let tlPauseAtStage = true; // default: play until the next stage boundary, then auto-pause there
let tlSpeed = 1;          // cycles 0.5 / 1 / 2
const TL_LOOP_SECONDS = 22; // time for one full life-cycle loop at 1x
let tlLastFrameTime = 0;
let tlLastRenderTime = 0;
let tlOrbitTheta = 0.6;
let tlDragging = false, tlLastX = 0;
let tlCache = {}; // orgId -> { group, parts, stageCount }
let tlLastStageId = null;
let tlCachedRect = null;

const tlDom = {};
function tlCacheDom(){
  tlDom.canvas = document.getElementById('tl-canvas');
  tlDom.wrap = document.getElementById('tl-canvas-wrap');
  tlDom.loadBadge = document.getElementById('tl-load-badge');
  tlDom.stageBadge = document.getElementById('tl-stage-badge');
  tlDom.caption = document.getElementById('tl-caption');
  tlDom.playBtn = document.getElementById('tl-play-btn');
  tlDom.track = document.getElementById('tl-track');
  tlDom.segments = document.getElementById('tl-track-segments');
  tlDom.playhead = document.getElementById('tl-playhead');
  tlDom.speed = document.getElementById('tl-speed');
  tlDom.pauseToggle = document.getElementById('tl-pause-toggle');
}

function tlSmoothstep(e0, e1, x){
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}
function tlLerpKeyframes(keys, t){
  const n = keys.length - 1;
  let seg = Math.floor(t * n);
  if(seg >= n) seg = n - 1;
  if(seg < 0) seg = 0;
  const localT = Math.max(0, Math.min(1, t * n - seg));
  return keys[seg] + (keys[seg + 1] - keys[seg]) * localT;
}

/* ============================================================
   INIT
   ============================================================ */
function initTimelapse(){
  tlCacheDom();
  if(!tlDom.canvas || typeof THREE === 'undefined') return;

  tlRenderer = new THREE.WebGLRenderer({ canvas: tlDom.canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
  tlRenderer.setPixelRatio(1);
  tlRenderer.outputColorSpace = THREE.SRGBColorSpace;

  tlScene = new THREE.Scene();
  tlCamera = new THREE.PerspectiveCamera(38, 1, 0.05, 50);
  tlPace = Sculpt.pacer(tlRenderer);
  Sculpt.studio(tlRenderer, tlScene); // same lights and reflections as the 3D Anatomy tab

  tlWireControls();
  tlBuildTrackSegments();
  tlReady = true;
  tlResize();
}

function tlWireControls(){
  const el = tlDom.canvas;
  function updateCam(){
    const r = 4.6;
    tlCamera.position.set(r * Math.sin(tlOrbitTheta), 0.6, r * Math.cos(tlOrbitTheta));
    tlCamera.lookAt(0, 0.1, 0);
  }
  tlWireControls._updateCam = updateCam;
  updateCam();

  el.addEventListener('mousedown', e => { tlDragging = true; tlLastX = e.clientX; });
  window.addEventListener('mousemove', e => {
    if(!tlDragging) return;
    tlOrbitTheta -= (e.clientX - tlLastX) * 0.008;
    tlLastX = e.clientX;
    tlRequestRender();
  });
  window.addEventListener('mouseup', () => tlDragging = false);
  el.addEventListener('touchstart', e => { if(e.touches.length===1){ tlDragging = true; tlLastX = e.touches[0].clientX; } }, { passive: true });
  el.addEventListener('touchmove', e => {
    if(e.touches.length === 1 && tlDragging){
      tlOrbitTheta -= (e.touches[0].clientX - tlLastX) * 0.008;
      tlLastX = e.touches[0].clientX;
      tlRequestRender();
    }
  }, { passive: true });
  el.addEventListener('touchend', () => tlDragging = false, { passive: true });

  function scrub(clientX){
    const r = tlDom.track.getBoundingClientRect();
    const frac = Math.max(0, Math.min(1, (clientX - r.left) / r.width));
    tlProgress = frac;
    tlPlaying = false;
    if(tlDom.playBtn) tlDom.playBtn.textContent = '▶';
    tlRequestRender();
  }
  tlDom.track.addEventListener('mousedown', e => { scrub(e.clientX); const move = ev => scrub(ev.clientX); const up = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); }; window.addEventListener('mousemove', move); window.addEventListener('mouseup', up); });
  tlDom.track.addEventListener('touchstart', e => scrub(e.touches[0].clientX), { passive: true });
  tlDom.track.addEventListener('touchmove', e => scrub(e.touches[0].clientX), { passive: true });

  window.addEventListener('resize', tlResize);
}

function tlBuildTrackSegments(){
  const org = currentOrg;
  const stages = (org && org.lifecycle) || [];
  if(!tlDom.segments) return;
  tlDom.segments.innerHTML = '';
  if(!stages.length) return;
  stages.forEach(s => {
    const seg = document.createElement('div');
    seg.className = 'tl-track-seg';
    seg.style.background = s.color;
    seg.style.width = (100 / stages.length) + '%';
    tlDom.segments.appendChild(seg);
  });
}

function tlResize(){
  if(!tlReady) return;
  const r = tlDom.wrap.getBoundingClientRect();
  if(r.width < 2 || r.height < 2) return;
  tlRenderer.setSize(r.width, r.height, false);
  tlCamera.aspect = r.width / r.height;
  tlCamera.updateProjectionMatrix();
  tlCachedRect = r;
  tlRequestRender();
}

let tlRenderNeeded = true, tlPace = null;
function tlRequestRender(){ tlRenderNeeded = true; tlEnsureAnimating(); }
function tlEnsureAnimating(){
  if(currentView === 'lifecycle' && tlReady && !tlAnimId) tlAnimId = requestAnimationFrame(tlAnimate);
}

/* ============================================================
   BUILDERS — every visual part built once per organism, cached.
   ============================================================ */
function tlDisposeGroup(group){ disposeObject3D(group); } // also frees textures (see app.js)
function tlClearCache(){
  Object.values(tlCache).forEach(entry => { if(entry.group.parent) tlScene.remove(entry.group); tlDisposeGroup(entry.group); });
  tlCache = {};
}

function tlBuildWorm(){
  const grp = new THREE.Group(), worm = new THREE.Group(), S = Sculpt, V = S.V;
  grp.add(worm);
  // Always the normal worm, whatever the Anatomy tab's mutant switch says
  const saved = mutantViewActive; mutantViewActive = false;
  const at = buildWormModel(worm); mutantViewActive = saved;
  const parts = [{ objs: dzCollectMeshesByName(worm, 'gonad'), grow: p => ({ scale: tlSmoothstep(0.28, 0.6, p) }) }, // spreads out from mid-body
                 { objs: dzCollectMeshesByName(worm, 'vulva'), grow: p => ({ scale: tlSmoothstep(0.5, 0.62, p) }) }];

  // The embryo: a worm folded up in its egg shell. Not to scale: a real egg
  // is 1/20 as long as the adult.
  const shell = () => S.cached('worm-egg', () => S.blob(1, 0.015, 2, 3, 40)), shellMat = () => S.mat({ color: 0xe9e6cf, rough: 0.15, coat: 1, coatRough: 0.08, opacity: 0.85, glass: 0.22, glow: 0.3, depthWrite: false });
  const egg = new THREE.Group(), sh = S.add(egg, shell(), shellMat(), null, 2); sh.scale.set(0.62, 0.38, 0.38);
  S.add(egg, S.cached('worm-embryo', () => { const q = []; for(let i = 0; i <= 60; i++){ const t = i / 60, a = t * 3, f = a % 1, k = Math.floor(a), s = k % 2 ? 1 - f : f; q.push(V((s - 0.5) * 0.86 * (1 - 0.0 * k), (1 - Math.min(k, 2)) * 0.2 + (f > 0.85 ? -(f - 0.85) / 0.15 * 0.1 : 0) + (f < 0.15 && k ? (0.15 - f) / 0.15 * 0.1 : 0), 0.05 * Math.sin(t * 9))); }
    return S.loft(q, t => 0.098 * (1 - 0.55 * S.smooth(0.72, 1, t)) * (1 + 0.03 * Math.sin(t * 260)), { seg: 320, radial: 22, color: t => S.mix(S.hex(0xc9b47c), S.hex(0x9c7a42), S.smooth(0.2, 0.5, t)) }); }), S.mat({ rough: 0.4, coat: 0.4, glow: 0.4, detail: { h: 'sC(p*24.)', amp: 0.01, tint: 0.35 } }));
  grp.add(egg);
  parts.push({ obj: egg, keepOpacity: true, grow: p => ({ scale: 0.9 + 0.1 * tlSmoothstep(0, 0.12, p), opacity: 1 - tlSmoothstep(0.145, 0.175, p) }) });
  parts.push({ obj: worm, keepOpacity: true, grow: p => ({ scale: tlLerpKeyframes([0.26, 0.28, 0.46, 0.64, 0.86, 1, 1], p), opacity: tlSmoothstep(0.15, 0.185, p) }) });

  // Eggs laid by the adult
  const laid = new THREE.Group();
  [[-0.1, -0.2, 0.1, 0.3], [0.02, -0.27, 0.16, 1.2], [0.14, -0.21, 0.06, -0.5], [0.24, -0.3, 0.14, 0.1], [0.05, -0.36, 0.05, -0.2]].forEach(([x, y, z, a]) => {
    const e = new THREE.Group(), o = S.add(e, shell(), shellMat(), null, 3); o.scale.set(0.062, 0.038, 0.038);
    S.add(e, S.cached('worm-egg-cells', () => { const p = []; for(let i = 0; i < 26; i++){ const y = 1 - 2 * (i + 0.5) / 26, r = Math.sqrt(1 - y * y); p.push({ g: S.blob(0.0125, 0.1, 2, i, 7), m: S.place([y * 0.043, Math.cos(i * 2.4) * r * 0.022, Math.sin(i * 2.4) * r * 0.022], 1) }); } return S.merge(p); }), S.mat({ color: 0xc7a868, glow: 0.4 }));
    e.position.set(at.vulva.x + x, at.vulva.y + y, at.vulva.z + z); e.rotation.z = a; laid.add(e);
  });
  grp.add(laid);
  parts.push({ obj: laid, keepOpacity: true, grow: p => ({ scale: 1, opacity: tlSmoothstep(0.68, 0.76, p) }) });

  return {
    group: grp, parts, bodyMat: worm.getObjectByName('body').material,
    stageIds: ['emb', 'l1', 'l2', 'l3', 'adult', 'senesce'],
  };
}

function tlBuildPlant(){
  const grp = new THREE.Group(), S = Sculpt, parts = [];
  const saved = mutantViewActive; mutantViewActive = false;
  buildPlantModel(grp); mutantViewActive = saved;
  grp.scale.setScalar(0.76); grp.position.y = 0.3; // roots to flowers fit the frame

  const seed = S.add(grp, S.cached('plant-seed', () => S.blob(0.06, 0.1, 2, 4, 26, 0x9a5a22)), S.mat({ rough: 0.5, coat: 0.3, detail: { h: 'sC(p*vec3(110.,150.,110.))', amp: 0.004, tint: 0.4 } }));
  seed.scale.set(1.35, 0.85, 0.85); seed.position.set(0.02, PLANT_SOIL + 0.085, 0.03);
  parts.push({ obj: seed, grow: p => ({ scale: 1 - tlSmoothstep(0.17, 0.26, p) }) });

  // Each part grows on its own schedule: seed leaves, then the spiral of
  // rosette leaves, then the flowering stem, its flowers and finally the pods
  dzCollectMeshesByName(grp, 'leaf').forEach((leaf, i) => {
    const from = i < 2 ? 0.15 + i * 0.008 : 0.23 + (i - 2) * 0.019;
    parts.push({ obj: leaf, grow: p => ({ scale: tlSmoothstep(from, from + (i < 2 ? 0.08 : 0.17), p) * (i < 2 ? 1.7 - 0.7 * tlSmoothstep(0.34, 0.48, p) : 1) }) }); // seed leaves drawn large while they are all there is
  });
  parts.push({ obj: grp.getObjectByName('rootsys'), grow: p => ({ scale: 0.04 + 0.96 * Math.pow(tlSmoothstep(0.06, 0.62, p), 0.8) }) });
  parts.push({ obj: grp.getObjectByName('shoot'), grow: p => ({ scale: tlSmoothstep(0.48, 0.72, p) }) });
  parts.push({ objs: dzCollectMeshesByName(grp, 'flower'), grow: p => ({ scale: (0.35 + 0.65 * tlSmoothstep(0.62, 0.74, p)) * (1 - 0.6 * tlSmoothstep(0.88, 1, p)) }) }); // and wither at the end
  parts.push({ objs: dzCollectMeshesByName(grp, 'silique'), grow: p => ({ scale: 0.12 + 0.88 * tlSmoothstep(0.74, 0.9, p) }) });

  // At the end the plant dries out and turns straw-coloured
  const dry = new Set(); ['leaf', 'stem', 'silique'].forEach(n => dzCollectMeshesByName(grp, n).forEach(m => dry.add(m.material)));
  return {
    group: grp, parts, dry: [...dry],
    stageIds: ['seed', 'seedling', 'rosette', 'bolt', 'flower', 'seed_mature'],
  };
}

function tlGetOrBuild(){
  const org = currentOrg;
  if(!org) return null;
  const isPlant = org.model && org.model.type === 'plant';
  const key = org.id + ':' + isPlant;
  if(tlCache[key]) return tlCache[key];
  const built = org.model && org.model.type === 'fly' ? tlBuildFly() : isPlant ? tlBuildPlant() : tlBuildWorm();
  tlScene.add(built.group);
  tlCache[key] = built;
  return built;
}

/* ============================================================
   ORG / VIEW LIFECYCLE
   ============================================================ */
function tlOnOrgChanged(){
  tlClearCache();
  tlProgress = 0;
  tlLastStageId = null;
  tlBuildTrackSegments();
  if(currentView === 'lifecycle') tlRequestRender();
}
let tlAutoStarted = false;
function tlOnEnterView(){
  if(!tlReady) initTimelapse();
  if(!tlReady){
    if(tlDom.loadBadge){
      tlDom.loadBadge.style.display = 'block';
      tlDom.loadBadge.textContent = typeof THREE === 'undefined'
        ? '3D engine not loaded — time-lapse needs the same Three.js library as the other 3D tabs.'
        : 'Initializing time-lapse…';
    }
    return;
  }
  if(tlDom.loadBadge) tlDom.loadBadge.style.display = 'none';
  tlLastFrameTime = 0; // don't count the time spent on other tabs as playback
  tlResize();
  // Auto-play once, the very first time this tab is ever opened, so it's
  // immediately obvious the animation moves rather than requiring a click
  // to discover play exists (early-stage growth is subtle frame-to-frame,
  // which otherwise reads as "stuck" even though it's advancing).
  if(!tlAutoStarted){
    tlAutoStarted = true;
    tlPlaying = true;
    if(tlDom.playBtn) tlDom.playBtn.textContent = '⏸';
  }
  tlRequestRender();
}
function tlOnLeaveView(){
  if(tlAnimId){ cancelAnimationFrame(tlAnimId); tlAnimId = null; }
}

function tlTogglePlay(){
  tlPlaying = !tlPlaying;
  if(tlDom.playBtn) tlDom.playBtn.textContent = tlPlaying ? '⏸' : '▶';
  if(!tlPlaying && tlLastStageId && typeof selectLcStage === 'function'){
    selectLcStage(tlLastStageId); // manual pause -- show the current stage's detail on the right
  }
  tlRequestRender();
}
function tlCycleSpeed(){
  tlSpeed = tlSpeed === 1 ? 2 : (tlSpeed === 2 ? 0.5 : 1);
  if(tlDom.speed) tlDom.speed.textContent = tlSpeed + '×';
}
function tlTogglePauseMode(){
  tlPauseAtStage = !tlPauseAtStage;
  if(tlDom.pauseToggle) tlDom.pauseToggle.classList.toggle('active', tlPauseAtStage);
}

/* Explicit, unambiguous manual navigation -- jump straight to the next/
   previous stage's midpoint (pauses playback, matches "click to jump"
   expectations rather than a subtle scrub). Wraps at either end. */
function tlStepStage(direction){
  const org = currentOrg;
  const stageIds = (org && org.lifecycle) ? org.lifecycle.map(s => s.id) : null;
  const n = stageIds ? stageIds.length : 6;
  let idx = Math.floor(tlProgress * n);
  if(idx >= n) idx = n - 1;
  idx = (idx + direction + n) % n;
  tlProgress = (idx + 0.5) / n; // land mid-stage, clear of the boundary
  tlPlaying = false;
  if(tlDom.playBtn) tlDom.playBtn.textContent = '▶';
  if(stageIds && typeof selectLcStage === 'function') selectLcStage(stageIds[idx]);
  tlRequestRender();
}

/* ============================================================
   RENDER LOOP
   ============================================================ */
function tlUpdate(progress){
  const entry = tlGetOrBuild();
  if(!entry) return;

  // old age: the worm's body dulls, the plant dries to straw
  const old = tlSmoothstep(0.86, 1.0, progress);
  if(entry.bodyMat) entry.bodyMat.color.setRGB(1 - old * 0.35, 1 - old * 0.42, 1 - old * 0.5);
  if(entry.dry) entry.dry.forEach(m => m.color.setRGB(1 + old * 1.1, 1 + old * 0.12, 1 - old * 0.1));

  entry.parts.forEach(part => {
    const g = part.grow(progress);
    const objs = part.objs || [part.obj];
    objs.forEach(obj => {
      if(!obj) return;
      // Multiply onto the part's own designed scale (e.g. leaves are built at
      // 1.0/1.1/1.2) instead of overwriting it, so the grown rosette keeps
      // its natural size variation.
      if(!obj.userData.tlBaseScale) obj.userData.tlBaseScale = obj.scale.clone();
      obj.scale.copy(obj.userData.tlBaseScale).multiplyScalar(Math.max(g.scale, 1e-4));
      obj.visible = g.scale > 0.002 && !(g.opacity <= 0.01);
      if(part.keepOpacity && obj.visible) obj.traverse(o => { // a whole stage model: fade it on top of each material's own see-through level
        const m = o.material; if(!m) return;
        const u = m.userData;
        if(!u.tlBase) u.tlBase = { o: m.opacity, t: m.transparent };
        setSeeThrough(m, u.tlBase.o * g.opacity, u.tlBase.t || g.opacity < 0.999, m.depthWrite); // (app.js)
      });
    });
  });

  // Own dedicated caption under the canvas for continuous playback, PLUS the
  // shared right-side sidebar gets populated with full stage info at each
  // actual pause (not continuously during playback -- that's what caused
  // the earlier "yanks the sidebar away" problem). Safe to touch the
  // sidebar again now that Time-Lapse and Stage List are separate pages
  // (v38) rather than sharing screen space, so there's no longer a
  // scenario where updating it fights with someone reading the stage list.
  const stageIds = entry.stageIds;
  let idx = Math.floor(progress * stageIds.length);
  if(idx >= stageIds.length) idx = stageIds.length - 1;
  const stageId = stageIds[idx];
  if(stageId !== tlLastStageId){
    const isRealTransition = tlLastStageId !== null; // skip the very first sync (that's initialization, not a "crossing")
    tlLastStageId = stageId;
    const stage = (currentOrg.lifecycle || []).find(s => s.id === stageId);
    if(stage){
      if(tlDom.stageBadge) tlDom.stageBadge.textContent = stage.name;
      if(tlDom.caption) tlDom.caption.innerHTML = `<strong>${escapeHtml(stage.name)}</strong> (${escapeHtml(stage.duration)}) — ${escapeHtml(stage.desc)}`;
    } else {
      // e.g. an organism added via "Add organism" has no life-cycle data --
      // don't leave the previous organism's caption on screen.
      if(tlDom.stageBadge) tlDom.stageBadge.textContent = '—';
      if(tlDom.caption) tlDom.caption.textContent = 'No life-cycle data for this organism yet.';
    }
    if(isRealTransition && tlPauseAtStage && tlPlaying){
      tlPlaying = false;
      if(tlDom.playBtn) tlDom.playBtn.textContent = '▶';
    }
    // Landed on a new stage while paused (whether from auto-pause just above,
    // or because a step/scrub interaction already paused it before this tick)
    // -- show that stage's full detail on the right, same as clicking its card.
    if(isRealTransition && !tlPlaying && typeof selectLcStage === 'function'){
      selectLcStage(stageId);
    }
  }
  if(tlDom.playhead) tlDom.playhead.style.left = (progress * 100) + '%';
}

function tlAnimate(now){
  if(currentView !== 'lifecycle'){ tlAnimId = null; return; }
  if(!currentOrg){ tlAnimId = requestAnimationFrame(tlAnimate); return; }

  if(tlPlaying){
    // Clamp the step: after time away from the tab (or a stalled frame) the
    // raw gap could be many seconds, which used to fling progress past 1 and
    // skip whole stages in one jump.
    const dt = tlLastFrameTime ? Math.min(0.1, (now - tlLastFrameTime) / 1000) : 0;
    tlProgress = (tlProgress + (dt * tlSpeed) / TL_LOOP_SECONDS) % 1; // loop
    tlRenderNeeded = true;
  }
  tlLastFrameTime = now;

  // Skip the actual GPU render while the stage-list sub-page is showing
  // instead (tl-panel is display:none then) -- keeps the loop alive and
  // progress math live (cheap) so switching back is instant, without
  // paying for a render nobody can see.
  const lcVisible = (typeof lcSubView === 'undefined' || lcSubView === 'timelapse');
  // Growth plays at ~30fps (it is slow); turning the model by hand gets every frame.
  const active = tlRenderNeeded || tlDragging || tlPlaying, sharpen = !active && tlPace.settle(now);
  if((active || sharpen) && lcVisible && (tlDragging || now - tlLastRenderTime >= 30)){
    if(!sharpen) tlPace.moving(now, tlDragging ? 1000 / 60 : 1000 / 30);
    tlLastRenderTime = now;
    if(tlWireControls._updateCam) tlWireControls._updateCam();
    tlUpdate(tlProgress);
    tlRenderer.render(tlScene, tlCamera);
    tlRenderNeeded = false;
  }
  tlAnimId = requestAnimationFrame(tlAnimate);
}
