/* ============================================================
   Builds the 3D shapes in the background, so switching organism or zooming
   deeper doesn't freeze the page. Started by Sculpt.warm() in sculpt.js.
   It runs the normal model builders on a dummy scene and posts back every
   shape that lands in the sculpt cache. If it can't start, the page simply
   builds each shape itself when it is first needed.
   ============================================================ */
var mutantViewActive = false, orgGroup = null, currentOrg = null, currentView = '';
var clearOrgGroup = function(){};
importScripts(...['three.min.js', 'sculpt.js', 'worm-plant.js', 'fly.js', 'cell-models.js', 'deepzoom.js', 'timelapse.js'].map(f => f + self.location.search));

(async () => {
  const G = () => new THREE.Group(), as = type => { currentOrg = { model: { type }, hotspots3d: [] }; };
  const mutant = f => () => { mutantViewActive = true; try { f(); } finally { mutantViewActive = false; } };
  const jobs = [
    () => buildFlyModel(G()), () => buildPlantModel(G()), () => buildFlyBrainModel(G()), () => buildWormModel(G()),
    ...['tissue', 'cell', 'organelle', 'nucleus', 'chromosome', 'dna'].flatMap(t => ['worm', 'plant'].map(k => () => { as(k); DZ_BUILDERS[t](k === 'plant', '#88B040'); })),
    () => { buildFlyEgg(); buildFlyLarva(); buildFlyPupa(); }, () => tlBuildWorm(), () => tlBuildPlant(),
    mutant(() => buildFlyModel(G())), mutant(() => buildPlantModel(G())),
  ];
  for(const job of jobs){
    try { job(); } catch(e) { console.warn('shape worker:', e.message); }
    Sculpt.exportNew((msg, buffers) => postMessage(msg, buffers));
    await new Promise(r => setTimeout(r, 0));
  }
  postMessage({ done: true });
  close(); // frees the worker's memory
})();
