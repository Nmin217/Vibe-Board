/* ============================================================
   ORGANISM DATA LOADER - v13+ RESTORED (Working Version)
   ============================================================ */

const OrganismStore = {
  organisms: {},
  order: [],
  async loadAll(){
    try{
      const manifestRes = await fetch('data/manifest.json', { cache: 'no-cache' });
      const manifest = await manifestRes.json();
      for(const entry of manifest.organisms){
        try{
          const res = await fetch(entry.file, { cache: 'no-cache' });
          const org = await res.json();
          this.organisms[org.id] = org;
          this.order.push(org.id);
        }catch(err){
          console.error('Failed to load organism file:', entry.file, err);
        }
      }
    }catch(err){
      console.error('Failed to load manifest.json', err);
      this.loadFallback();
    }
    return this.organisms;
  },
  loadFallback(){
    const banner = document.createElement('div');
    banner.style.cssText = 'position:fixed;top:0;left:0;right:0;background:#7a2d1c;color:#fff;font-size:13px;padding:10px 20px;z-index:999;text-align:center;font-family:sans-serif';
    banner.innerHTML = '⚠ Could not load organism JSON. Please serve via http.server (python3 -m http.server)';
    document.body.prepend(banner);
  },
  addCustom(id, organism){ this.organisms[id] = organism; this.order.push(id); },
  get(id){ return this.organisms[id]; },
  list(){ return this.order.map(id => this.organisms[id]); }
};

/* ============================================================
   MULTI-SCALE ZOOM TIER SYSTEM
   The imagery viewer starts at the whole-organism view (the
   existing detailed procedural art, unchanged) and, as the user
   zooms in, progressively swaps in freshly-drawn, more-detailed
   content: tissue -> individual cells -> organelles -> nucleus ->
   a single chromosome -> the DNA double helix.

   Each tier owns a zoom range [min, max). Within the "organism"
   tier, canvas scale tracks imgZoomLevel directly (so hotspot
   positions -- which are only meaningful for the whole-organism
   view -- stay exactly aligned, per the dpr/coordinate-space fix).
   Beyond that, hotspots fade out and each tier's art is drawn
   fresh, scaled locally within its own range (so it always enters
   at a natural 1x size and grows within its band, rather than
   inheriting the outer tier's huge accumulated zoom number).
   ============================================================ */
const ZOOM_TIERS = [
  { id: 'organism',   min: 1,   max: 3.2,  label: 'Organism' },
  { id: 'tissue',     min: 3.2, max: 6,    label: 'Tissue' },
  { id: 'cell',       min: 6,   max: 10,   label: 'Cell' },
  { id: 'organelle',  min: 10,  max: 16,   label: 'Organelle' },
  { id: 'nucleus',    min: 16,  max: 24,   label: 'Nucleus' },
  { id: 'chromosome', min: 24,  max: 34,   label: 'Chromosome' },
  { id: 'dna',        min: 34,  max: 9999, label: 'DNA' },
];
const ZOOM_MIN = 1; // never smaller than the viewer: no empty border around the image
const ZOOM_MAX = 50;

function getZoomTier(zoom){
  for(const t of ZOOM_TIERS){ if(zoom < t.max) return t; }
  return ZOOM_TIERS[ZOOM_TIERS.length - 1];
}

// Hotspots for every zoom tier beyond "organism". Each tier's scene in
// microscopy-tiers.js reports where it drew each labelled structure
// (Microscopy.tierAnchors), so a hotspot is only shown when its structure is
// really in the picture, and always lands on it. `org` limits a fact to the
// worm, plant or fly (an organism's model.type; a list means several). Descriptions are "did you know" facts rather
// than textbook copy -- meant to be fun to click through.
const TIER_HOTSPOTS = {
  tissue: [
    { label: 'Kenyon cell bodies', org: 'fly', color: '#5be06a',
      fact: "Each green ring is the cell body of a Kenyon cell, a memory neuron. About 2,000 of them pack in above each mushroom body. The bodies are tiny, only about 3–5 µm across, because almost all of a fly neuron is its wiring." },
    { label: 'Calyx', org: 'fly', color: '#ff7ad9',
      fact: "This is the calyx, where smell signals reach the memory cells. Each round spot is a 'microglomerulus': one big incoming nerve ending, ringed by the claw-like fingers of many Kenyon cells." },
    { label: 'Ommatidium lens', org: 'fly', color: '#ff6a50',
      fact: "Each dome is the lens of one ommatidium, about 16 µm wide. Hexagons pack together with no gaps, which is why honeycombs use the same shape." },
    { label: 'Eye bristle', org: 'fly', color: '#ffcf5c',
      fact: "The hairs between the lenses are touch sensors, each with its own nerve cell. They tell the fly when dust lands on its eye, and it wipes it off with its front legs." },
    { label: 'Eve stripe', org: 'fly', color: '#ff6b4a',
      fact: "Even-skipped is a protein that switches other genes on and off, so it sits inside the nuclei. Embryos with no working copy lose segments. In weaker mutants it is the even-numbered ones, which gave the gene its name." },
    { label: 'Nuclei (DAPI)', org: 'fly', color: '#7f9cff',
      fact: "At first the fly embryo is one giant cell with thousands of nuclei sharing the same fluid. Only at about 3 hours do membranes grow in between them to make about 6,000 separate cells." },
    { label: 'Cell body rind', org: 'fly', color: '#7f9cff',
      fact: "In a fly's brain all the cell bodies sit in a rind on the outside, wrapped by glia. No connections are made here: each cell sends one fibre inward, and all the wiring happens inside." },
    { label: 'Neuropil', org: 'fly', color: '#ffb37a',
      fact: "Neuropil is a dense felt of nerve fibres and synapses. Many of the branches are thinner than a tenth of a micrometre, which is why mapping the brain needed an electron microscope." },
    { label: 'Cell wall', org: 'plant', color: '#ffcf5c',
      fact: "Plant cells build their own rigid armor out of cellulose — the same molecule that makes cotton and paper. Stiffened with lignin in wood, it lets a tree stand 300 feet tall without a skeleton." },
    { label: 'Cell membrane', org: 'worm', color: '#ffcf5c',
      fact: "Unlike a plant cell, this one has no rigid wall — just a flexible membrane. That's exactly why animal cells (and this worm's) can squish, change shape, and even crawl." },
    { label: 'Nucleus', org: 'plant', color: '#7f9cff',
      fact: "Every cell you can see here is carrying a full copy of the genome — the complete instruction manual for building the whole plant, packed into something a few thousandths of a millimeter wide." },
    { label: 'Nucleus', org: 'worm', color: '#7f9cff',
      fact: "These are cells of the worm's intestine — just 20 cells long. Many have two nuclei, and each nucleus copies its genome again and again until it holds about 32 copies: extra DNA for a very busy cell." },
    { label: 'Gut granules', org: 'worm', color: '#ffb37a',
      fact: "These little granules are lysosome-related organelles packed into the worm's intestinal cells. They store things like zinc and glow blue under UV light, so they show up even without any stain." },
    { label: 'Vacuole', org: 'plant', color: '#8ee6c0',
      fact: "Most of a mature plant cell is one big water-filled vacuole — often 80–90% of its volume. Its water pressure (turgor) pushes against the wall and keeps the plant firm; lose it and the plant wilts." },
    { label: 'GFP signal', org: 'plant', color: '#3ddc73',
      fact: "Each green dot is a protein tagged with Green Fluorescent Protein, originally from a jellyfish. Its glow shows exactly where in the living cell that protein goes." },
    { label: 'Lipid droplets', org: 'worm', color: '#d4ff5c',
      fact: "The worm stores fat in droplets inside its intestinal cells. Fat-storage genes found in worms often have counterparts in humans, which is why they're used to study obesity." }
  ],
  cell: [
    { label: 'Nucleus', org: 'fly', color: '#7f9cff',
      fact: "Uncoiled, the DNA of one copy of the fly's genome (about 180 million letters) would stretch about 6 cm, or 12 cm for both copies: far longer than the whole fly." },
    { label: 'Kenyon cell', org: 'fly', color: '#5be06a',
      fact: "The thin green ring is the cell's outer membrane, marked with a GFP that sticks to membranes. In a neuron this small the nucleus takes up most of the cell body." },
    { label: 'Corneal lens', org: 'fly', color: '#ff6a50',
      fact: "This one lens feeds light to eight light-sensing cells underneath. The fly's brain combines signals from neighbouring lenses that look at the same spot, which gives a brighter image in dim light." },
    { label: 'Corneal nipples', org: 'fly', color: '#8ee6c0',
      fact: "The lens is covered in bumps about 200 nm apart, smaller than the wavelength of light. They cut down reflections, and engineers copy the idea for anti-glare coatings." },
    { label: 'Bristle socket', org: 'fly', color: '#ffcf5c',
      fact: "The bristle sits in a flexible socket. Bending it pulls on a nerve cell at its base, which fires almost at once." },
    { label: 'Eve-positive nucleus', org: 'fly', color: '#ff6b4a',
      fact: "This nucleus is making Even-skipped, while its neighbour a few cells away is not. The difference comes from amounts of just a few proteins, some placed in the egg by the mother." },
    { label: 'Synapse (T-bar)', org: 'fly', color: '#ff9dbc',
      fact: "The dark T-shaped spot is a T-bar, where a fly neuron releases its chemical signal. A single fly synapse usually speaks to several partners at once." },
    { label: 'Nucleus', org: 'worm', color: '#7f9cff',
      fact: "Uncoiled, the DNA in a single copy of the worm's genome would stretch about 3 cm (about 7 cm for both sets) — thousands of times wider than the cell. A human nucleus holds about 2 m." },
    { label: 'Nucleus', org: 'plant', color: '#7f9cff',
      fact: "Uncoiled, the DNA in this nucleus (two copies of the 135-million-letter genome) would stretch about 9 cm — thousands of times longer than the cell itself." },
    { label: 'Cell membrane', org: ['worm', 'fly'], color: '#ffcf5c',
      fact: "A cell membrane is only about 5–10 nanometers thick. Stack 10,000 of them and you'd barely match the width of a human hair — yet it precisely controls everything entering or leaving the cell." },
    { label: 'Cell wall', org: 'plant', color: '#ffcf5c',
      fact: "Plant cells build their own rigid armor out of cellulose, giving them that characteristic rectangular, tightly-packed look under a microscope." },
    { label: 'Gut granules', org: 'worm', color: '#ffb37a',
      fact: "Gut granules are the worm's version of lysosomes. They're refractile, so under DIC they look like shiny beads crowding the cytoplasm." },
    { label: 'Vacuole', org: 'plant', color: '#8ee6c0',
      fact: "The vacuole pushes the cytoplasm into a thin layer against the wall. Thin cytoplasmic strands cross it, holding the nucleus in place and carrying streaming organelles." },
    { label: 'Chromocenters', org: 'plant', color: '#8fb3ff',
      fact: "The bright spots inside the nucleus are chromocenters: tightly packed DNA around each chromosome's centromere. Arabidopsis shows up to ten — one per chromosome." }
  ],
  organelle: [
    { label: 'Nucleus', color: '#7f9cff',
      fact: "The nucleus is often called the cell's control center, but it doesn't send instructions out directly — it ships out RNA copies of genes, like sending photocopies instead of the original blueprint." },
    { label: 'Endoplasmic reticulum', color: '#ffb37a',
      fact: "This is rough ER — the dots are ribosomes. About a third of all the kinds of protein a cell makes are threaded into the ER as they're built, to be folded and sent onward." },
    { label: 'Golgi apparatus', color: '#8ee6c0',
      fact: "The Golgi apparatus works like a post office: it takes proteins fresh from the ER, packages them, and addresses each one for delivery to exactly the right destination in (or outside of) the cell." },
    { label: 'Mitochondrion', color: '#ff9dbc',
      fact: "Mitochondria make most of the cell's ATP energy on their folded inner membranes (the cristae). They still carry a small circular DNA of their own — a leftover from their bacterial ancestors." },
    { label: 'Amyloplast', org: 'plant', color: '#d4ff5c',
      fact: "A plastid filled with starch grains (the pale ovals). In the root cap, heavy amyloplasts settle to the bottom of each cell and tell the root which way is down." }
  ],
  nucleus: [
    { label: 'Nuclear envelope', color: '#7f9cff',
      fact: "The nucleus is wrapped in two membranes, not one. The outer membrane is continuous with the endoplasmic reticulum — you can see ER peeling away from it." },
    { label: 'Nuclear pore', color: '#ffcf5c',
      fact: "The gaps in the envelope are nuclear pores — huge gates built from about 30 different proteins, each used many times over. RNA leaves and proteins enter through them." },
    { label: 'Nucleolus', color: '#ffd23c',
      fact: "The nucleolus isn't wrapped in its own membrane at all — it's a dense clump of proteins and RNA that forms around the genes for ribosomal RNA, where the cell builds its ribosomes." },
    { label: 'Heterochromatin', org: ['worm', 'fly'], color: '#8fb3ff',
      fact: "Dark patches along the envelope are heterochromatin: tightly packed DNA, mostly switched-off genes and repeats. Paler euchromatin is where active genes are read." },
    { label: 'Chromocenter', org: 'plant', color: '#8fb3ff',
      fact: "These dark clumps are chromocenters: each chromosome's centromere region, packed tight. Arabidopsis nuclei show up to ten of them." }
  ],
  chromosome: [
    { label: 'Polytene chromosome', org: 'fly', color: '#8fb3ff',
      fact: "A giant chromosome from a larva's salivary gland. It copied its DNA about 10 times without splitting, so roughly 1,000 strands lie side by side in register. The stripes were the first detailed gene maps." },
    { label: 'Metaphase set', org: 'fly', color: '#ff9dbc',
      fact: "The full normal set from a dividing brain cell, at the same scale: 4 pairs (2n = 8). Two pairs are V-shaped, one pair is rods (the X chromosomes; this is a female) and one pair is just dots." },
    { label: 'Puff', org: 'fly', color: '#ffd23c',
      fact: "A 'puff' is a stripe that has loosened because its genes are being read very actively. You can watch puffs come and go when the moulting hormone ecdysone arrives." },
    { label: 'Bivalent', org: 'worm', color: '#ff9dbc',
      fact: "Before an egg cell divides, each pair of matching chromosomes is held together by a crossover. A C. elegans oocyte shows exactly six of these pairs: five autosomes plus the X (2n = 12)." },
    { label: 'Holocentric chromosome', org: 'worm', color: '#8fb3ff',
      fact: "Worm chromosomes have no single centromere. Spindle fibres attach along their whole length — they're 'holocentric', so there's no pinched waist like in plant or human chromosomes." },
    { label: 'Centromere', org: 'plant', color: '#ff9dbc',
      fact: "The pinched waist where the two sister chromatids are held together. Arabidopsis centromeres are made of a 178-letter DNA sequence repeated thousands of times." },
    { label: 'Sister chromatids', org: 'plant', color: '#8fb3ff',
      fact: "Each chromosome copied itself before division, so it has two identical sister chromatids. Arabidopsis has just 10 chromosomes (5 pairs) — they're too tiny for stripy bands, so scientists tell them apart with glowing DNA probes (FISH)." },
    { label: 'Chromocenter', org: 'plant', color: '#ffd23c',
      fact: "In a nucleus that isn't dividing, each chromosome's tightly packed centromere region shows up as a bright spot — a chromocenter. There's one per chromosome, up to ten." }
  ],
  dna: [
    { label: 'Nucleosome', color: '#ffd23c',
      fact: "Each bead is a nucleosome: 147 base pairs of DNA wrapped about 1.7 times around a core of eight histone proteins. This 'beads on a string' is the first level of DNA packing." },
    { label: 'Linker DNA', color: '#ff9dbc',
      fact: "Between nucleosomes runs a short stretch of bare linker DNA, usually a few dozen base pairs. How tightly beads pack here helps decide which genes can be read." },
    { label: 'DNA double helix', color: '#4d9eff',
      fact: "DNA is only about 2 nm wide. Each base pair adds 0.34 nm, and the helix turns once every ~10.5 base pairs. Just 4 letters — A, T, G, C — spell out ~100 million positions in the worm, ~135 million in the plant and ~180 million in the fly." }
  ]
};

// Hotspots for a tier, positioned on the structures the current scene drew.
// `anchors` comes from Microscopy.tierAnchors; without it there are none.
function getTierHotspots(tierId, orgType, anchors){
  const list = TIER_HOTSPOTS[tierId];
  if(!list || !anchors) return null;
  const seen = new Set();
  return list.filter(f => (!f.org || [].concat(f.org).includes(orgType)) && anchors[f.label] && !seen.has(f.label) && seen.add(f.label))
    .map(f => ({ ...f, ...anchors[f.label] }));
}

/* ---------- per-modality color palettes ---------- */
const TIER_STYLE = {
  dic: {
    bg1:'#1a1a2e', bg2:'#16213e',
    wallStroke:'rgba(120,100,80,0.9)', cellFill:'rgba(180,160,130,0.18)',
    nucleusFill:'rgba(120,95,70,0.55)', nucleolusFill:'rgba(70,50,35,0.8)',
    chromatinStroke:'rgba(110,90,65,0.55)', nucleusStroke:'rgba(90,70,50,0.9)',
    mitoFill:'rgba(160,140,110,0.35)', mitoStroke:'rgba(110,90,65,0.8)',
    chromFill:'rgba(150,125,95,0.5)', chromStroke:'rgba(90,70,50,0.9)',
    bandStroke:'rgba(70,55,40,0.6)', centromereFill:'rgba(90,70,50,0.9)',
    helixBackbone:'rgba(150,125,95,0.85)', riboFill:'rgba(120,100,80,0.5)',
    chloroplastFill:'#5c7a4a', vacuoleFill:'rgba(60,45,30,0.35)'
  },
  gfp: {
    bg1:'#050912', bg2:'#0a0f1a',
    wallStroke:'rgba(60,120,90,0.4)', cellFill:'rgba(0,0,0,0)',
    nucleusFill:'rgba(30,90,55,0.35)', nucleolusFill:'rgba(90,255,150,0.5)',
    chromatinStroke:'rgba(60,180,110,0.4)', nucleusStroke:'rgba(70,255,140,0.55)',
    mitoFill:'rgba(0,0,0,0)', mitoStroke:'rgba(80,255,150,0.55)',
    chromFill:'rgba(30,90,55,0.3)', chromStroke:'rgba(80,255,150,0.6)',
    bandStroke:'rgba(120,255,180,0.55)', centromereFill:'rgba(120,255,180,0.8)',
    helixBackbone:'rgba(70,220,140,0.6)', riboFill:'rgba(80,220,140,0.4)',
    chloroplastFill:'#1a5c33', vacuoleFill:'rgba(10,40,25,0.4)',
    glow:true
  },
  bodipy: {
    bg1:'#141414', bg2:'#0f0f0f',
    wallStroke:'rgba(90,80,70,0.35)', cellFill:'rgba(0,0,0,0)',
    nucleusFill:'rgba(40,70,120,0.4)', nucleolusFill:'rgba(120,180,255,0.55)',
    chromatinStroke:'rgba(70,110,180,0.4)', nucleusStroke:'rgba(100,160,255,0.6)',
    mitoFill:'rgba(0,0,0,0)', mitoStroke:'rgba(120,110,100,0.4)',
    chromFill:'rgba(40,70,120,0.3)', chromStroke:'rgba(100,160,255,0.55)',
    bandStroke:'rgba(150,190,255,0.4)', centromereFill:'rgba(150,190,255,0.7)',
    helixBackbone:'rgba(120,140,180,0.45)', riboFill:'rgba(100,90,80,0.35)',
    chloroplastFill:'#3a5c33', vacuoleFill:'rgba(20,25,40,0.4)',
    lipid:true
  },
  em: {
    bg1:'#141414', bg2:'#0e0e0e',
    wallStroke:'#c0c0c0', cellFill:'rgba(90,90,90,0.25)',
    nucleusFill:'rgba(58,58,58,0.9)', nucleolusFill:'rgba(20,20,20,0.95)',
    chromatinStroke:'rgba(150,150,150,0.6)', nucleusStroke:'#a0a0a0',
    mitoFill:'rgba(70,70,70,0.6)', mitoStroke:'#b0b0b0',
    chromFill:'rgba(80,80,80,0.7)', chromStroke:'#c0c0c0',
    bandStroke:'rgba(40,40,40,0.7)', centromereFill:'#e0e0e0',
    helixBackbone:'#b8b8b8', riboFill:'#909090',
    chloroplastFill:'#4a4a4a', vacuoleFill:'rgba(20,20,20,0.85)'
  }
};

// All randomness in the tier art goes through _rand(), which getProceduralCanvas
// re-seeds for every image (keyed on image + tier + organism, NOT on size).
// With plain Math.random() every redraw -- each resize, each organism switch
// and back -- produced a different picture, so hotspots drifted off the
// structures they label.
let _rand = Math.random;
function jitter(v, amt){ return v + (_rand() - 0.5) * amt; }

// Real cells and nuclei are never perfect circles/ellipses -- this draws a closed,
// smoothly-wobbled blob outline instead, which reads as far more organic. Cheap:
// just placing points around a circle with randomized radius, then connecting them
// with quadratic curves through their midpoints (a standard smooth-blob technique).
function organicBlobPath(ctx, cx, cy, rx, ry, wobble, pointCount){
  wobble = wobble === undefined ? 0.12 : wobble;
  pointCount = pointCount || 10;
  const pts = [];
  for(let i = 0; i < pointCount; i++){
    const a = (i / pointCount) * Math.PI * 2;
    const rMod = 1 + (_rand() - 0.5) * wobble * 2;
    pts.push([cx + Math.cos(a) * rx * rMod, cy + Math.sin(a) * ry * rMod]);
  }
  ctx.beginPath();
  const last = pts[pointCount - 1];
  ctx.moveTo((last[0] + pts[0][0]) / 2, (last[1] + pts[0][1]) / 2);
  for(let i = 0; i < pointCount; i++){
    const cur = pts[i], next = pts[(i + 1) % pointCount];
    const mx = (cur[0] + next[0]) / 2, my = (cur[1] + next[1]) / 2;
    ctx.quadraticCurveTo(cur[0], cur[1], mx, my);
  }
  ctx.closePath();
}

function tierFillBG(ctx, w, h, style){
  const g = ctx.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, style.bg1);
  g.addColorStop(1, style.bg2);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
}

/* ---------- shared subcellular drawing primitives ---------- */
function drawMitochondrion(ctx, x, y, size, angle, style){
  ctx.save();
  ctx.translate(x, y); ctx.rotate(angle);
  const w = size, h = size * 0.5;
  ctx.beginPath(); ctx.ellipse(0, 0, w/2, h/2, 0, 0, Math.PI*2);
  ctx.fillStyle = style.mitoFill; ctx.fill();
  ctx.strokeStyle = style.mitoStroke; ctx.lineWidth = Math.max(0.6, size*0.03);
  ctx.stroke();
  const cristaeCount = Math.max(3, Math.floor(size/6));
  ctx.lineWidth = Math.max(0.4, size*0.02);
  for(let i=0; i<cristaeCount; i++){
    const cx = -w/2*0.6 + (i/(cristaeCount-1)) * w*0.6;
    ctx.beginPath(); ctx.moveTo(cx, -h/2*0.6); ctx.lineTo(cx, h/2*0.6); ctx.stroke();
  }
  ctx.restore();
}

function drawGolgi(ctx, x, y, size, angle, style){
  ctx.save();
  ctx.translate(x, y); ctx.rotate(angle);
  ctx.strokeStyle = style.mitoStroke; ctx.lineWidth = Math.max(0.8, size*0.05);
  for(let i=0; i<5; i++){
    const r = size*0.5 - i*size*0.09;
    ctx.beginPath(); ctx.arc(0, i*size*0.08, r, Math.PI*0.15, Math.PI*0.95); ctx.stroke();
  }
  ctx.restore();
}

function drawER(ctx, x, y, size, angle, style, rough){
  ctx.save();
  ctx.translate(x, y); ctx.rotate(angle);
  ctx.strokeStyle = style.mitoStroke; ctx.lineWidth = Math.max(0.6, size*0.025);
  const sheets = 4;
  for(let s=0; s<sheets; s++){
    ctx.beginPath();
    const yOff = -size*0.3 + s*size*0.2;
    for(let px=-size*0.6; px<=size*0.6; px+=size*0.1){
      const py = yOff + Math.sin(px*0.5) * size*0.06;
      if(px === -size*0.6) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.stroke();
    if(rough){
      ctx.fillStyle = style.mitoStroke;
      for(let px=-size*0.55; px<=size*0.55; px+=size*0.12){
        const py = yOff + Math.sin(px*0.5) * size*0.06;
        ctx.beginPath(); ctx.arc(px, py, size*0.02, 0, Math.PI*2); ctx.fill();
      }
    }
  }
  ctx.restore();
}

function drawNucleusShape(ctx, x, y, r, style, withPores){
  ctx.save();
  ctx.translate(x, y);
  organicBlobPath(ctx, 0, 0, r, r * 0.92, 0.06, 12);
  ctx.fillStyle = style.nucleusFill; ctx.fill();
  ctx.strokeStyle = style.nucleusStroke; ctx.lineWidth = Math.max(1, r*0.045);
  ctx.stroke();
  organicBlobPath(ctx, 0, 0, r * 0.9, r * 0.82, 0.05, 12);
  ctx.lineWidth = Math.max(0.6, r*0.02); ctx.stroke();
  organicBlobPath(ctx, r * 0.15, -r * 0.1, r * 0.28, r * 0.24, 0.15, 8);
  ctx.fillStyle = style.nucleolusFill; ctx.fill();
  ctx.strokeStyle = style.chromatinStroke; ctx.lineWidth = Math.max(0.5, r*0.015);
  for(let i=0; i<10; i++){
    ctx.beginPath();
    let px = (_rand()-0.5)*r*1.6, py = (_rand()-0.5)*r*1.5;
    ctx.moveTo(px, py);
    for(let s=0; s<4; s++){
      px += (_rand()-0.5)*r*0.3; py += (_rand()-0.5)*r*0.3;
      ctx.lineTo(px, py);
    }
    ctx.stroke();
  }
  if(withPores){
    ctx.fillStyle = style.bg1;
    const poreCount = 14;
    for(let i=0; i<poreCount; i++){
      const a = (i/poreCount) * Math.PI*2;
      ctx.beginPath(); ctx.arc(Math.cos(a)*r*0.95, Math.sin(a)*r*0.87, r*0.025, 0, Math.PI*2); ctx.fill();
    }
  }
  ctx.restore();
}

function drawChromatidArm(ctx, cx, cy, dx, dy, len, thick, style){
  const nx = -dy, ny = dx;
  const x2 = cx + dx*len, y2 = cy + dy*len;
  ctx.beginPath();
  ctx.moveTo(cx + nx*thick/2, cy + ny*thick/2);
  ctx.lineTo(x2 + nx*thick/2, y2 + ny*thick/2);
  ctx.arc(x2, y2, thick/2, Math.atan2(ny, nx), Math.atan2(-ny, -nx), false);
  ctx.lineTo(cx - nx*thick/2, cy - ny*thick/2);
  ctx.arc(cx, cy, thick/2, Math.atan2(-ny, -nx), Math.atan2(ny, nx), false);
  ctx.closePath();
  ctx.fillStyle = style.chromFill; ctx.fill();
  ctx.strokeStyle = style.chromStroke; ctx.lineWidth = Math.max(1, thick*0.06);
  ctx.stroke();
  ctx.save();
  ctx.beginPath();
  ctx.rect(Math.min(cx,x2)-thick, Math.min(cy,y2)-thick, Math.abs(x2-cx)+thick*2, Math.abs(y2-cy)+thick*2);
  ctx.clip();
  const bandCount = Math.max(2, Math.floor(len / (thick*0.5)));
  ctx.strokeStyle = style.bandStroke; ctx.lineWidth = thick*0.14;
  for(let i=1; i<bandCount; i++){
    if(_rand() > 0.5) continue;
    const t = i/bandCount;
    const px = cx + dx*len*t, py = cy + dy*len*t;
    ctx.beginPath();
    ctx.moveTo(px + nx*thick/2, py + ny*thick/2);
    ctx.lineTo(px - nx*thick/2, py - ny*thick/2);
    ctx.stroke();
  }
  ctx.restore();
}

function drawChromosome(ctx, cx, cy, armLen, thick, angle, style){
  ctx.save();
  ctx.translate(cx, cy); ctx.rotate(angle);
  const dirs = [
    [Math.cos(-2.1), Math.sin(-2.1)], [Math.cos(-1.05), Math.sin(-1.05)],
    [Math.cos(1.05), Math.sin(1.05)], [Math.cos(2.1), Math.sin(2.1)]
  ];
  dirs.forEach(([dx,dy]) => drawChromatidArm(ctx, 0, 0, dx, dy, armLen, thick, style));
  ctx.beginPath(); ctx.ellipse(0, 0, thick*0.42, thick*0.3, 0, 0, Math.PI*2);
  ctx.fillStyle = style.centromereFill; ctx.fill();
  ctx.restore();
}

function drawHelix(ctx, w, h, style){
  const cx = w/2;
  const amplitude = w*0.16;
  const period = h*0.09;
  const rungSpacing = period/2.2;
  const baseColors = { A:'#3ddc73', T:'#ff5c5c', G:'#4d9eff', C:'#ffd23c' };
  const pairs = [['A','T'],['T','A'],['G','C'],['C','G']];
  for(let strand=0; strand<2; strand++){
    ctx.beginPath();
    const phase = strand === 0 ? 0 : Math.PI;
    for(let y=-h*0.6; y<=h*0.6; y+=2){
      const x = cx + Math.sin((y/period)*Math.PI*2 + phase) * amplitude;
      if(y === -h*0.6) ctx.moveTo(x, y+h/2); else ctx.lineTo(x, y+h/2);
    }
    ctx.strokeStyle = style.helixBackbone;
    ctx.lineWidth = Math.max(2, w*0.012);
    ctx.stroke();
  }
  let ry = -h*0.6, i = 0;
  while(ry <= h*0.6){
    const x1 = cx + Math.sin((ry/period)*Math.PI*2) * amplitude;
    const x2 = cx + Math.sin((ry/period)*Math.PI*2 + Math.PI) * amplitude;
    const depth = Math.cos((ry/period)*Math.PI*2);
    const [b1, b2] = pairs[i % pairs.length];
    ctx.globalAlpha = 0.4 + 0.6 * Math.max(0, depth*0.5 + 0.5);
    ctx.lineWidth = Math.max(1.5, w*0.01) * (0.6 + 0.4*Math.abs(depth));
    ctx.strokeStyle = baseColors[b1];
    ctx.beginPath(); ctx.moveTo(x1, ry+h/2); ctx.lineTo(cx, ry+h/2); ctx.stroke();
    ctx.strokeStyle = baseColors[b2];
    ctx.beginPath(); ctx.moveTo(cx, ry+h/2); ctx.lineTo(x2, ry+h/2); ctx.stroke();
    ctx.globalAlpha = 1;
    ry += rungSpacing; i++;
  }
}

function tierGlow(ctx, style, x, y, r){
  if(!style.glow) return;
  ctx.save();
  ctx.shadowColor = '#5bffa0'; ctx.shadowBlur = r*1.4;
  ctx.beginPath(); ctx.arc(x, y, r*0.6, 0, Math.PI*2);
  ctx.fillStyle = 'rgba(120,255,180,0.5)'; ctx.fill();
  ctx.restore();
}

function tierLipidDroplets(ctx, style, x, y, spread, count){
  if(!style.lipid) return;
  for(let i=0; i<count; i++){
    const dx = x + jitter(0, spread), dy = y + jitter(0, spread);
    const dsize = spread*0.09 + _rand()*spread*0.06;
    const g = ctx.createRadialGradient(dx, dy, 0, dx, dy, dsize*2.5);
    g.addColorStop(0, 'rgba(255,255,0,1)'); g.addColorStop(1, 'rgba(255,200,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(dx, dy, dsize*2.5, 0, Math.PI*2); ctx.fill();
  }
}

/* ---------- tier drawers (shared across all 4 modalities) ---------- */
function drawTissueTier(ctx, w, h, mod, isPlant){
  const style = TIER_STYLE[mod];
  tierFillBG(ctx, w, h, style);
  const cols = isPlant ? 6 : 7, rows = isPlant ? 9 : 6;
  const cw = w/cols, ch = h/rows;
  // Two "hero" cells are drawn fully deterministically (zero jitter, guaranteed
  // nucleus) so the tissue-tier hotspots always land exactly on a real visible
  // cell/nucleus. Every other cell keeps its randomized position/nucleus-chance
  // for visual variety -- only the specific cells a hotspot points at need to
  // be reliable.
  const heroMembraneCell = { r: 1, c: 1 };
  const heroNucleusCell = { r: Math.floor(rows/2), c: Math.floor(cols/2) };
  for(let r=0; r<rows; r++){
    for(let c=0; c<cols; c++){
      const isHeroMembrane = r === heroMembraneCell.r && c === heroMembraneCell.c;
      const isHeroNucleus = r === heroNucleusCell.r && c === heroNucleusCell.c;
      const isHero = isHeroMembrane || isHeroNucleus;
      const x = isHero ? c*cw + cw/2 : c*cw + jitter(cw/2, cw*0.15);
      const y = isHero ? r*ch + ch/2 : r*ch + jitter(ch/2, ch*0.15);
      const cellW = cw*0.9, cellH = ch*0.9;
      ctx.beginPath();
      if(isPlant) ctx.rect(x-cellW/2, y-cellH/2, cellW, cellH);
      else organicBlobPath(ctx, x, y, cellW/2, cellH/2, isHero ? 0.05 : 0.13, 9);
      if(style.cellFill){ ctx.fillStyle = style.cellFill; ctx.fill(); }
      ctx.strokeStyle = style.wallStroke; ctx.lineWidth = Math.max(0.8, cw*0.02);
      ctx.stroke();
      if(isHeroNucleus || _rand() > 0.15){
        const nx = isHeroNucleus ? x : x + jitter(0, cw*0.1);
        const ny = isHeroNucleus ? y : y + jitter(0, ch*0.1);
        ctx.beginPath(); ctx.ellipse(nx, ny, cw*0.16, ch*0.16, 0, 0, Math.PI*2);
        ctx.fillStyle = style.nucleusFill; ctx.fill();
        tierGlow(ctx, style, nx, ny, cw*0.16);
      }
      tierLipidDroplets(ctx, style, x, y, cw*0.3, _rand() > 0.6 ? 2 : 0);
    }
  }
}

function drawCellTier(ctx, w, h, mod, isPlant){
  const style = TIER_STYLE[mod];
  tierFillBG(ctx, w, h, style);
  const n = isPlant ? 4 : 3;
  for(let i=0; i<n; i++){
    const p = {
      x: w*(0.22 + (i%2)*0.56) + (i === 0 ? 0 : jitter(0, w*0.05)),
      y: h*(0.28 + Math.floor(i/2)*0.44) + (i === 0 ? 0 : jitter(0, h*0.05)),
      r: Math.min(w,h) * (isPlant ? 0.24 : 0.26)
    };
    ctx.save();
    ctx.beginPath();
    if(isPlant) ctx.rect(p.x-p.r, p.y-p.r*0.9, p.r*2, p.r*1.8);
    else organicBlobPath(ctx, p.x, p.y, p.r, p.r*0.85, 0.09, 11);
    if(style.cellFill && style.cellFill !== 'rgba(0,0,0,0)'){ ctx.fillStyle = style.cellFill; ctx.fill(); }
    ctx.strokeStyle = style.wallStroke; ctx.lineWidth = Math.max(1.5, p.r*0.03);
    ctx.stroke();
    if(isPlant){
      ctx.beginPath(); ctx.ellipse(p.x, p.y, p.r*0.62, p.r*0.55, 0, 0, Math.PI*2);
      ctx.fillStyle = style.vacuoleFill; ctx.fill();
      for(let k=0; k<5; k++){
        const a = (k/5)*Math.PI*2;
        const cx2 = p.x + Math.cos(a)*p.r*0.72, cy2 = p.y + Math.sin(a)*p.r*0.6;
        ctx.beginPath(); ctx.ellipse(cx2, cy2, p.r*0.13, p.r*0.08, a, 0, Math.PI*2);
        ctx.fillStyle = style.chloroplastFill; ctx.fill();
      }
    }
    const nx = p.x + (isPlant ? p.r*0.35 : 0), ny = p.y + (isPlant ? p.r*0.25 : 0);
    drawNucleusShape(ctx, nx, ny, p.r*(isPlant?0.22:0.34), style, false);
    tierGlow(ctx, style, nx, ny, p.r*0.3);
    for(let k=0; k<5; k++){
      const a = _rand()*Math.PI*2, dist = _rand()*p.r*0.65;
      drawMitochondrion(ctx, p.x+Math.cos(a)*dist, p.y+Math.sin(a)*dist, p.r*0.16, _rand()*Math.PI, style);
    }
    tierLipidDroplets(ctx, style, p.x, p.y, p.r*0.6, 6);
    ctx.restore();
  }
}

function drawOrganelleTier(ctx, w, h, mod, isPlant){
  const style = TIER_STYLE[mod];
  tierFillBG(ctx, w, h, style);
  const nucX = w*0.28, nucY = h*0.32, nucR = Math.min(w,h)*0.26;
  drawNucleusShape(ctx, nucX, nucY, nucR, style, true);
  tierGlow(ctx, style, nucX, nucY, nucR*0.5);
  for(let i=0; i<10; i++){
    const x = w*(0.3 + _rand()*0.65), y = h*(0.15 + _rand()*0.8);
    drawMitochondrion(ctx, x, y, Math.min(w,h)*0.09, _rand()*Math.PI, style);
  }
  drawER(ctx, w*0.68, h*0.68, Math.min(w,h)*0.5, -0.3, style, true);
  drawGolgi(ctx, w*0.75, h*0.28, Math.min(w,h)*0.22, 0.4, style);
  ctx.fillStyle = style.riboFill;
  for(let i=0; i<60; i++){
    ctx.beginPath();
    ctx.arc(_rand()*w, _rand()*h, Math.max(1, w*0.003), 0, Math.PI*2);
    ctx.fill();
  }
  if(isPlant){
    ctx.strokeStyle = style.wallStroke; ctx.lineWidth = w*0.02;
    ctx.strokeRect(w*0.02, h*0.02, w*0.96, h*0.96);
    const ccx = w*0.7, ccy = h*0.72, cr = Math.min(w,h)*0.18;
    ctx.beginPath(); ctx.ellipse(ccx, ccy, cr, cr*0.65, 0.3, 0, Math.PI*2);
    ctx.fillStyle = style.chloroplastFill; ctx.fill();
    ctx.strokeStyle = style.wallStroke; ctx.lineWidth = cr*0.05; ctx.stroke();
    for(let i=0; i<6; i++){
      ctx.beginPath();
      ctx.ellipse(ccx, ccy-cr*0.4+i*cr*0.14, cr*0.7, cr*0.06, 0.3, 0, Math.PI*2);
      ctx.fillStyle = 'rgba(255,255,255,0.15)'; ctx.fill();
    }
  }
  tierLipidDroplets(ctx, style, w*0.5, h*0.5, Math.min(w,h)*0.45, 10);
}

function drawNucleusTier(ctx, w, h, mod, isPlant){
  const style = TIER_STYLE[mod];
  tierFillBG(ctx, w, h, style);
  const cx = w/2, cy = h/2, r = Math.min(w,h)*0.46;
  drawNucleusShape(ctx, cx, cy, r, style, true);
  tierGlow(ctx, style, cx, cy, r*0.4);
  for(let i=0; i<3; i++){
    const a = _rand()*Math.PI*2;
    drawChromosome(ctx, cx+Math.cos(a)*r*0.25, cy+Math.sin(a)*r*0.25, r*0.22, r*0.09, _rand()*Math.PI, style);
  }
}

function drawChromosomeTier(ctx, w, h, mod, isPlant){
  const style = TIER_STYLE[mod];
  tierFillBG(ctx, w, h, style);
  ctx.fillStyle = style.chromatinStroke;
  ctx.globalAlpha = 0.05; ctx.fillRect(0, 0, w, h); ctx.globalAlpha = 1;
  for(let i=0; i<2; i++){
    const cx = w*(0.32 + i*0.36), cy = h*0.5;
    drawChromosome(ctx, cx, cy, Math.min(w,h)*0.32, Math.min(w,h)*0.11, i*0.5, style);
    if(style.glow && i === 0) tierGlow(ctx, style, cx, cy - Math.min(w,h)*0.15, Math.min(w,h)*0.08);
  }
}

function drawDnaTier(ctx, w, h, mod, isPlant){
  const style = TIER_STYLE[mod];
  tierFillBG(ctx, w, h, style);
  drawHelix(ctx, w, h, style);
}

/* ---------- tier dispatch: which drawer runs for a given zoom tier ---------- */
function dispatchProceduralTier(ctx, w, h, tier, mod){
  const orgType = (typeof currentOrg !== 'undefined' && currentOrg && currentOrg.model) ? currentOrg.model.type : null;
  const isPlant = orgType === 'plant';
  const tierId = tier ? tier.id : 'organism';

  // Whole-organism images come from the specimen-based microscope simulator
  // (microscopy.js), the deeper tiers from microscopy-tiers.js. The drawing
  // functions in this file are only a fallback for an added organism whose
  // body type has no simulated scenes.
  if(tierId === 'organism'){
    if(typeof Microscopy !== 'undefined' && Microscopy.render(ctx, w, h, orgType, mod)) return;
    tierFillBG(ctx, w, h, TIER_STYLE[mod] || TIER_STYLE.dic); // no scene for this organism type
    return;
  }
  // Deeper tiers: realistic scenes from microscopy-tiers.js, each shown with
  // the technique that can really see that scale.
  if(typeof Microscopy !== 'undefined' && Microscopy.renderTier(ctx, w, h, orgType, mod, tierId)) return;

  // Draw the actual content into an offscreen buffer first, so uniform
  // "microscope look" post-processing (below) can be applied in one place
  // instead of touching every individual shape-drawing function.
  const off = document.createElement('canvas');
  off.width = w; off.height = h;
  const octx = off.getContext('2d');

  {
    switch(tierId){
      case 'tissue':     drawTissueTier(octx, w, h, mod, isPlant); break;
      case 'cell':       drawCellTier(octx, w, h, mod, isPlant); break;
      case 'organelle':  drawOrganelleTier(octx, w, h, mod, isPlant); break;
      case 'nucleus':    drawNucleusTier(octx, w, h, mod, isPlant); break;
      case 'chromosome': drawChromosomeTier(octx, w, h, mod, isPlant); break;
      case 'dna':        drawDnaTier(octx, w, h, mod, isPlant); break;
      default:           tierFillBG(octx, w, h, TIER_STYLE[mod] || TIER_STYLE.dic);
    }
  }

  applyMicroscopyPostFX(ctx, off, w, h, mod);
}

// Cached texture tiles built ONCE ever (keyed by their params) and reused as
// repeating canvas patterns on every subsequent image. This gets much denser,
// more convincing grain than drawing scattered individual dots per image,
// without paying a per-image getImageData/putImageData cost -- the expensive
// pixel-level work happens once total, not once per micrograph.
const _texTileCache = {};
function getNoiseTile(size, density, contrast){
  const key = 'noise_' + size + '_' + density + '_' + contrast;
  if(_texTileCache[key]) return _texTileCache[key];
  const c = document.createElement('canvas');
  c.width = size; c.height = size;
  const tctx = c.getContext('2d');
  const imgData = tctx.createImageData(size, size);
  for(let i = 0; i < imgData.data.length; i += 4){
    const hit = _rand() < density;
    const v = hit ? Math.max(0, Math.min(255, 128 + (_rand() - 0.5) * 255 * contrast)) : 128;
    imgData.data[i] = v; imgData.data[i+1] = v; imgData.data[i+2] = v;
    imgData.data[i+3] = hit ? 255 : 0;
  }
  tctx.putImageData(imgData, 0, 0);
  _texTileCache[key] = c;
  return c;
}
function getHatchTile(size, spacing, lineAlpha){
  const key = 'hatch_' + size + '_' + spacing + '_' + lineAlpha;
  if(_texTileCache[key]) return _texTileCache[key];
  const c = document.createElement('canvas');
  c.width = size; c.height = size;
  const tctx = c.getContext('2d');
  tctx.strokeStyle = `rgba(255,255,255,${lineAlpha})`;
  tctx.lineWidth = 1;
  for(let x = -size; x < size * 2; x += spacing){
    tctx.beginPath();
    tctx.moveTo(x, 0);
    tctx.lineTo(x + size, size);
    tctx.stroke();
  }
  _texTileCache[key] = c;
  return c;
}
function applyPatternOverlay(ctx, w, h, tile, blendMode, alpha){
  ctx.save();
  ctx.globalCompositeOperation = blendMode;
  ctx.globalAlpha = alpha;
  ctx.fillStyle = ctx.createPattern(tile, 'repeat');
  ctx.fillRect(0, 0, w, h);
  ctx.restore();
}

// Uniform "shot through a real microscope" treatment: per-modality color/contrast
// grading, a soft bloom for fluorescence channels, dense grain texture (modality-
// tuned -- EM gets heavy stipple, DIC gets diagonal hatch relief, fluorescence
// gets light grain plus background speckle/autofluorescence), a vignette
// (virtually every real micrograph has some falloff toward the field edge).
// Applied once here rather than duplicated across every tier x modality
// drawing function.
function applyMicroscopyPostFX(ctx, sourceCanvas, w, h, mod){
  let gradeFilter = '';
  if(mod === 'em')          gradeFilter = 'brightness(0.98) saturate(0.85)';
  else if(mod === 'dic')    gradeFilter = 'saturate(0.92)';
  else if(mod === 'gfp')    gradeFilter = 'saturate(1.18)';
  else if(mod === 'bodipy') gradeFilter = 'saturate(1.12)';

  ctx.save();
  ctx.filter = gradeFilter || 'none';
  ctx.drawImage(sourceCanvas, 0, 0);
  ctx.filter = 'none';
  ctx.restore();

  // Soft bloom for fluorescence modalities -- glow bright structures slightly,
  // approximating the point-spread-function halo real fluorescence shows
  if(mod === 'gfp' || mod === 'bodipy'){
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 0.3;
    ctx.filter = `blur(${Math.max(2, w * 0.012)}px) brightness(1.35)`;
    ctx.drawImage(sourceCanvas, 0, 0);
    ctx.filter = 'none';
    ctx.globalAlpha = 1;
    ctx.restore();

    // Background speckle/autofluorescence -- real fluorescence shots are never
    // a clean black field around the signal; scattered dim specks and a few
    // brighter out-of-focus flecks sell "real sensor" over "flat vector fill".
    ctx.save();
    const speckleCount = Math.floor((w * h) / 1800);
    const speckleColor = mod === 'gfp' ? [90, 220, 130] : [230, 190, 90];
    for(let i = 0; i < speckleCount; i++){
      const bright = _rand() < 0.08;
      const r = bright ? 1.4 + _rand() * 1.8 : 0.5 + _rand() * 0.9;
      ctx.globalAlpha = bright ? 0.12 + _rand() * 0.18 : 0.03 + _rand() * 0.06;
      ctx.fillStyle = `rgb(${speckleColor[0]},${speckleColor[1]},${speckleColor[2]})`;
      ctx.beginPath();
      ctx.arc(_rand() * w, _rand() * h, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.restore();

    applyPatternOverlay(ctx, w, h, getNoiseTile(96, 0.5, 0.35), 'source-over', 0.05);
  }

  // DIC pseudo-relief: real DIC optics render a very characteristic diagonal
  // shadow-cast microtexture (structures look embossed, streaked along one
  // consistent axis) -- a full normal-map emboss isn't cheap in 2D canvas, but
  // a directional light/shadow gradient plus fine diagonal hatching at the
  // same angle approximates the same visual read at a fraction of the cost.
  if(mod === 'dic'){
    ctx.save();
    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, 'rgba(255,255,255,0.07)');
    grad.addColorStop(0.5, 'rgba(0,0,0,0)');
    grad.addColorStop(1, 'rgba(0,0,0,0.12)');
    ctx.globalCompositeOperation = 'overlay';
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();

    applyPatternOverlay(ctx, w, h, getHatchTile(48, 2.5, 0.08), 'source-over', 0.22);
    applyPatternOverlay(ctx, w, h, getNoiseTile(128, 0.6, 0.25), 'source-over', 0.09);
  }

  // EM: real TEM/SEM micrographs are essentially built FROM texture -- there
  // is no such thing as a flat-filled region. Heavy, high-contrast stipple
  // grain is the single biggest thing that reads as "real electron
  // micrograph" rather than "flat gray vector shapes".
  if(mod === 'em'){
    applyPatternOverlay(ctx, w, h, getNoiseTile(96, 0.85, 0.55), 'source-over', 0.22);
    applyPatternOverlay(ctx, w, h, getNoiseTile(256, 0.4, 0.4), 'source-over', 0.13);
  }

  // Vignette
  ctx.save();
  const vign = ctx.createRadialGradient(w/2, h/2, Math.min(w,h)*0.35, w/2, h/2, Math.max(w,h)*0.72);
  vign.addColorStop(0, 'rgba(0,0,0,0)');
  vign.addColorStop(1, 'rgba(0,0,0,0.36)');
  ctx.fillStyle = vign;
  ctx.fillRect(0, 0, w, h);
  ctx.restore();

  // Sparse film grain on top of everything -- a final unifying layer so no
  // modality (even ones without a dedicated texture pass above) looks
  // perfectly smooth/synthetic.
  ctx.save();
  const grainCount = Math.floor((w * h) / 900);
  for(let i = 0; i < grainCount; i++){
    const shade = _rand() > 0.5 ? 255 : 0;
    ctx.globalAlpha = _rand() * 0.05;
    ctx.fillStyle = `rgb(${shade},${shade},${shade})`;
    ctx.fillRect(_rand() * w, _rand() * h, 1, 1);
  }
  ctx.globalAlpha = 1;
  ctx.restore();
}

// Image keys that work for any organism; an organism type can add its own by
// registering a scene (see microscopy-fly.js).
const GENERIC_IMAGE_MODS = ['dic', 'gfp', 'bodipy', 'em'];


const ImageCache = {
  _cache: {},
  _maxSize: 70,
  get(key){ return this._cache[key]; },
  set(key, canvas){
    const keys = Object.keys(this._cache);
    if(keys.length >= this._maxSize){
      keys.slice(0, Math.floor(this._maxSize / 2)).forEach(k => delete this._cache[k]);
    }
    this._cache[key] = canvas;
  },
  clear(){ this._cache = {}; }
};

function getProceduralCanvas(key, w, h, tier){
  const tierId = tier ? tier.id : 'organism';
  const orgId = (typeof currentOrg !== 'undefined' && currentOrg) ? currentOrg.id : 'none';
  const ck = key + '_' + w + 'x' + h + '_' + tierId + '_' + orgId;
  if(ImageCache.get(ck)) return ImageCache.get(ck);
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const orgType = (typeof currentOrg !== 'undefined' && currentOrg && currentOrg.model) ? currentOrg.model.type : null;
  let mod = key.split(':').pop();
  const known = GENERIC_IMAGE_MODS.includes(mod) || (typeof Microscopy !== 'undefined' && Microscopy.has(orgType, mod));
  if(!known) mod = 'dic';
  const prevRand = _rand;
  _rand = (typeof Microscopy !== 'undefined') ? Microscopy.makeRng(key + '|' + tierId + '|' + orgId) : Math.random;
  try{ dispatchProceduralTier(c.getContext('2d'), w, h, tier, mod); }
  finally{ _rand = prevRand; }
  ImageCache.set(ck, c);
  return c;
}

function resolveImageSource(field){
  if(typeof field === 'string' && field.startsWith('procedural:')){
    return { kind: 'procedural', key: field };
  }
  return { kind: 'url', url: field };
}
