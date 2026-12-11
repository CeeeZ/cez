(() => {
  const hero = document.getElementById('hero');
  const canvas = document.getElementById('morphCanvas');
  const ctx = canvas.getContext('2d', { alpha: true });

  const shatterCanvas = document.getElementById('shatterCanvas');
  const sCtx = shatterCanvas.getContext('2d', { alpha: true });

  const figureStage = document.getElementById('figureStage');
  const figureAura = document.getElementById('figureAura');
  const headlineBack = document.getElementById('headlineBack');
  const headlineFront = document.getElementById('headlineFront');
  const glowCyan = document.getElementById('glowCyan');
  const glowWarm = document.getElementById('glowWarm');

  const cursorReticle = document.getElementById('cursorReticle');
  const coordsReadout = document.getElementById('coordsReadout');
  const morphPercent = document.getElementById('morphPercent');
  const morphFill = document.getElementById('morphFill');
  const telemetryHint = document.getElementById('telemetryHint');
  const telemetryLabel = document.querySelector('.telemetry-card .telemetry-label');
  const modeButtons = Array.from(document.querySelectorAll('.mode-btn'));

  const menuToggle = document.getElementById('menuToggle');
  const mobileDrawer = document.getElementById('mobileDrawer');
  const manifestBtn = document.getElementById('manifestBtn');
  const accessBtn = document.getElementById('accessBtn');
  const exploreBtn = document.getElementById('exploreBtn');
  const manifestModal = document.getElementById('manifestModal');
  const modalClose = document.getElementById('modalClose');
  const modalAction = document.getElementById('modalAction');

  // Offscreen buffers for compositing masked human layer
  const humanLayer = document.createElement('canvas');
  const humanCtx = humanLayer.getContext('2d', { alpha: true });

  const maskCanvas = document.createElement('canvas');
  const maskCtx = maskCanvas.getContext('2d', { alpha: true });

  // Snapshot buffer of the live composited figure at the moment of shatter
  const snapCanvas = document.createElement('canvas');
  const snapCtx = snapCanvas.getContext('2d', { willReadFrequently: true });

  const robotImg = new Image();
  const humanImg = new Image();
  let imagesReady = 0;

  let canvasW = 0;
  let canvasH = 0;
  let viewW = window.innerWidth;
  let viewH = window.innerHeight;
  let dpr = Math.min(window.devicePixelRatio || 1, 2);

  // Interactive Morph State
  let mode = 'lens'; // 'lens' | 'split' | 'full'
  let pointerInside = false;
  let pointerOnFigure = false;
  let hasUserInteracted = false;

  const pointer = {
    tx: window.innerWidth * 0.5,
    ty: window.innerHeight * 0.45,
    x: window.innerWidth * 0.5,
    y: window.innerHeight * 0.45,
    vx: 0,
    vy: 0,
  };

  const trail = [];
  const MAX_TRAIL = 14;

  let lensRadius = 0;
  let targetLensRadius = 0;
  let fullMorphProgress = 0;
  let targetFullMorph = 0;
  let splitRatio = 0.5;
  let targetSplitRatio = 0.5;
  let ambientPhase = 0;

  // ============================================
  // 3D GLASS SHATTER ENGINE STATE
  // ============================================
  const FOCAL_LENGTH = 860;
  let shatterState = 'intact'; // 'intact' | 'exploding' | 'reassembling'
  let shards = [];
  let glassDust = [];
  let shockwave = null;
  let shatterElapsed = 0;
  let reassembleTimer = null;
  let screenRecoil = { x: 0, y: 0, vx: 0, vy: 0 };
  let lastFrameTime = performance.now();
  let shatterFigRect = null;

  // Normalized 3D studio light directions
  const LIGHT_KEY = normalize3(-0.55, -0.62, 0.56);
  const LIGHT_RIM = normalize3(0.68, -0.25, 0.69);
  const HALF_KEY = normalize3(LIGHT_KEY.x, LIGHT_KEY.y, LIGHT_KEY.z + 1);
  const HALF_RIM = normalize3(LIGHT_RIM.x, LIGHT_RIM.y, LIGHT_RIM.z + 1);

  const modeHints = {
    lens: 'Najedź na postać · kliknij, aby rozbić jak szkło',
    split: 'Przesuwaj kursor w poziomie · kliknij, aby rozbić postać',
    full: 'Pełna transformacja · kliknij postać, aby ją rozbić',
  };

  function normalize3(x, y, z) {
    const len = Math.hypot(x, y, z) || 1;
    return { x: x / len, y: y / len, z: z / len };
  }

  function onImageLoad() {
    imagesReady += 1;
    if (imagesReady === 2) {
      resizeCanvas();
      canvas.classList.add('is-ready');
      lastFrameTime = performance.now();
      requestAnimationFrame(render);
    }
  }

  robotImg.onload = onImageLoad;
  humanImg.onload = onImageLoad;
  robotImg.src = 'assets/robot.png?v=2';
  humanImg.src = 'assets/human.png?v=2';

  function resizeCanvas() {
    const rect = canvas.getBoundingClientRect();
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvasW = Math.max(1, Math.round(rect.width * dpr));
    canvasH = Math.max(1, Math.round(rect.height * dpr));

    canvas.width = canvasW;
    canvas.height = canvasH;
    humanLayer.width = canvasW;
    humanLayer.height = canvasH;
    maskCanvas.width = canvasW;
    maskCanvas.height = canvasH;
    snapCanvas.width = canvasW;
    snapCanvas.height = canvasH;

    viewW = window.innerWidth;
    viewH = window.innerHeight;
    shatterCanvas.width = Math.round(viewW * dpr);
    shatterCanvas.height = Math.round(viewH * dpr);

    if (shatterState !== 'intact') {
      finishReassemble();
    }
  }

  window.addEventListener('resize', resizeCanvas);

  function isPointOnOpaqueFigure(clientX, clientY) {
    const figRect = canvas.getBoundingClientRect();
    if (
      clientX < figRect.left ||
      clientX > figRect.right ||
      clientY < figRect.top ||
      clientY > figRect.bottom
    ) {
      return false;
    }
    const px = Math.floor(((clientX - figRect.left) / figRect.width) * canvasW);
    const py = Math.floor(((clientY - figRect.top) / figRect.height) * canvasH);
    try {
      const sample = ctx.getImageData(
        Math.max(0, Math.min(canvasW - 1, px)),
        Math.max(0, Math.min(canvasH - 1, py)),
        1,
        1
      ).data;
      return sample[3] > 24;
    } catch {
      return true;
    }
  }

  // ============================================
  // MULTI-SCALE VORONOI GLASS FRACTURE GENERATOR
  // ============================================
  // Clips a convex polygon against half-plane (p - mid) · dir <= 0
  function clipPolygonHalfPlane(poly, mx, my, dx, dy) {
    if (poly.length < 3) return [];
    const out = [];
    let prev = poly[poly.length - 1];
    let prevDot = (prev.x - mx) * dx + (prev.y - my) * dy;

    for (let i = 0; i < poly.length; i++) {
      const cur = poly[i];
      const curDot = (cur.x - mx) * dx + (cur.y - my) * dy;

      if (curDot <= 0) {
        if (prevDot > 0) {
          const t = prevDot / (prevDot - curDot);
          out.push({
            x: prev.x + (cur.x - prev.x) * t,
            y: prev.y + (cur.y - prev.y) * t,
          });
        }
        out.push(cur);
      } else if (prevDot <= 0) {
        const t = prevDot / (prevDot - curDot);
        out.push({
          x: prev.x + (cur.x - prev.x) * t,
          y: prev.y + (cur.y - prev.y) * t,
        });
      }
      prev = cur;
      prevDot = curDot;
    }
    return out;
  }

  function polygonAreaAndCentroid(poly) {
    let area2 = 0;
    let cx = 0;
    let cy = 0;
    for (let i = 0; i < poly.length; i++) {
      const p1 = poly[i];
      const p2 = poly[(i + 1) % poly.length];
      const cross = p1.x * p2.y - p2.x * p1.y;
      area2 += cross;
      cx += (p1.x + p2.x) * cross;
      cy += (p1.y + p2.y) * cross;
    }
    const area = Math.abs(area2) * 0.5;
    if (Math.abs(area2) < 1e-6) {
      let sx = 0;
      let sy = 0;
      for (const p of poly) {
        sx += p.x;
        sy += p.y;
      }
      return { area: 0, cx: sx / poly.length, cy: sy / poly.length };
    }
    return { area, cx: cx / (3 * area2), cy: cy / (3 * area2) };
  }

  function generateVoronoiGlassPolys(width, height, impactX, impactY) {
    // Generate multi-scale seeds: dense tiny splinters at impact, medium angular chunks mid-range, large heavy glass slabs outside
    const seeds = [];
    const maxR = Math.hypot(width, height);

    // 1. Impact core: tiny sharp glass splinters (28 seeds)
    for (let i = 0; i < 28; i++) {
      const a = (i / 28) * Math.PI * 2 + (Math.random() - 0.5) * 0.28;
      const r = (0.015 + Math.pow(Math.random(), 1.35) * 0.13) * maxR;
      const x = impactX + Math.cos(a) * r;
      const y = impactY + Math.sin(a) * r;
      if (x > 2 && x < width - 2 && y > 2 && y < height - 2) {
        seeds.push({ x, y });
      }
    }

    // 2. Mid fracture zone: varied medium shards (38 seeds)
    for (let i = 0; i < 38; i++) {
      const a = (i / 38) * Math.PI * 2 + (Math.random() - 0.5) * 0.35;
      const r = (0.12 + Math.random() * 0.29) * maxR;
      const x = impactX + Math.cos(a) * r;
      const y = impactY + Math.sin(a) * r;
      if (x > 2 && x < width - 2 && y > 2 && y < height - 2) {
        seeds.push({ x, y });
      }
    }

    // 3. Outer body zone: sparse LARGE dramatic glass plates (26 seeds)
    for (let i = 0; i < 26; i++) {
      const x = (0.04 + Math.random() * 0.92) * width;
      const y = (0.04 + Math.random() * 0.92) * height;
      // Keep outer seeds spaced apart so they form big bold glass panes
      const distImpact = Math.hypot(x - impactX, y - impactY);
      if (distImpact > maxR * 0.22) {
        seeds.push({ x, y });
      }
    }

    // Compute exact Voronoi cell for each seed
    const baseBox = [
      { x: 0, y: 0 },
      { x: width, y: 0 },
      { x: width, y: height },
      { x: 0, y: height },
    ];

    const rawPolys = [];
    for (let i = 0; i < seeds.length; i++) {
      const si = seeds[i];
      let poly = baseBox;

      // Sort neighbors by distance so early clips shrink the polygon fast
      const neighbors = [];
      for (let j = 0; j < seeds.length; j++) {
        if (i === j) continue;
        const dx = seeds[j].x - si.x;
        const dy = seeds[j].y - si.y;
        neighbors.push({ idx: j, d2: dx * dx + dy * dy, dx, dy });
      }
      neighbors.sort((a, b) => a.d2 - b.d2);

      for (let k = 0; k < neighbors.length; k++) {
        const nb = neighbors[k];
        const sj = seeds[nb.idx];
        const mx = (si.x + sj.x) * 0.5;
        const my = (si.y + sj.y) * 0.5;
        poly = clipPolygonHalfPlane(poly, mx, my, nb.dx, nb.dy);
        if (poly.length < 3) break;
      }

      if (poly.length >= 3) {
        const { area, cx, cy } = polygonAreaAndCentroid(poly);
        const distFromImpact = Math.hypot(cx - impactX, cy - impactY);

        // Split ~30% of mid-sized/inner polygons diagonally into sharp dagger-like glass shards for extra jagged variety
        if (poly.length >= 4 && area > 650 && distFromImpact < maxR * 0.42 && Math.random() < 0.34) {
          const splitA = Math.floor(Math.random() * poly.length);
          const splitB = (splitA + Math.floor(poly.length / 2)) % poly.length;
          const pA = [];
          const pB = [];
          let idx = splitA;
          while (true) {
            pA.push(poly[idx]);
            if (idx === splitB) break;
            idx = (idx + 1) % poly.length;
          }
          idx = splitB;
          while (true) {
            pB.push(poly[idx]);
            if (idx === splitA) break;
            idx = (idx + 1) % poly.length;
          }
          if (pA.length >= 3) rawPolys.push(pA);
          if (pB.length >= 3) rawPolys.push(pB);
        } else {
          rawPolys.push(poly);
        }
      }
    }

    return rawPolys;
  }

  // Pick 3 well-spread vertices from a polygon for stable affine texture mapping
  function pickBasisIndices(pts) {
    let bestArea = -1;
    let best = [0, 1, 2];
    const n = pts.length;
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        for (let k = j + 1; k < n; k++) {
          const area = Math.abs(
            (pts[j].x - pts[i].x) * (pts[k].y - pts[i].y) -
              (pts[k].x - pts[i].x) * (pts[j].y - pts[i].y)
          );
          if (area > bestArea) {
            bestArea = area;
            best = [i, j, k];
          }
        }
      }
    }
    return best;
  }

  // ============================================
  // TRIGGER 3D GLASS SHATTER FROM CLICK IMPACT
  // ============================================
  function triggerShatter(clientX, clientY) {
    if (imagesReady < 2) return;

    const figRect = canvas.getBoundingClientRect();
    shatterFigRect = figRect;

    const impactX = Math.max(figRect.left, Math.min(figRect.right, clientX));
    const impactY = Math.max(figRect.top, Math.min(figRect.bottom, clientY));
    const impactLocalX = impactX - figRect.left;
    const impactLocalY = impactY - figRect.top;

    // 1. Snapshot exact live composited robot+human frame
    snapCtx.clearRect(0, 0, canvasW, canvasH);
    snapCtx.drawImage(canvas, 0, 0);
    const imgData = snapCtx.getImageData(0, 0, canvasW, canvasH).data;

    const alphaAtLocal = (lx, ly) => {
      const px = Math.max(0, Math.min(canvasW - 1, Math.floor((lx / figRect.width) * canvasW)));
      const py = Math.max(0, Math.min(canvasH - 1, Math.floor((ly / figRect.height) * canvasH)));
      return imgData[(py * canvasW + px) * 4 + 3];
    };

    // 2. Build varied-size Voronoi glass polygons
    const polys = generateVoronoiGlassPolys(
      figRect.width,
      figRect.height,
      impactLocalX,
      impactLocalY
    );

    shards = [];
    const maxRadius = Math.hypot(figRect.width, figRect.height);

    for (let i = 0; i < polys.length; i++) {
      const poly = polys[i];
      const { area, cx, cy } = polygonAreaAndCentroid(poly);
      if (area < 28) continue;

      // Check opacity across centroid and edge midpoints to skip fully empty background cells
      let maxAlpha = alphaAtLocal(cx, cy);
      for (let v = 0; v < poly.length; v++) {
        const mx = (poly[v].x + cx) * 0.5;
        const my = (poly[v].y + cy) * 0.5;
        const a = alphaAtLocal(mx, my);
        if (a > maxAlpha) maxAlpha = a;
      }
      if (maxAlpha < 32) continue;

      const originX = figRect.left + cx;
      const originY = figRect.top + cy;

      // Local polygon coords (in CSS px relative to centroid) + exact texture coords in snapCanvas px
      const localPts = poly.map((p) => ({
        x: p.x - cx,
        y: p.y - cy,
        u: (p.x / figRect.width) * canvasW,
        v: (p.y / figRect.height) * canvasH,
      }));

      // Normalize shard size metric (0 = tiny splinter, 1 = huge heavy glass slab)
      const sizeNorm = Math.min(1, Math.sqrt(area) / 96);

      // Chunky 3D glass thickness scales naturally with shard size (5px tiny splinters -> 15px heavy glass panes)
      const thickness = 5.0 + sizeNorm * 10.0;

      // Outward 3D blast vector from click impact
      const dx = originX - impactX;
      const dy = originY - impactY;
      const dist = Math.max(12, Math.hypot(dx, dy));
      const dirX = dx / dist;
      const dirY = dy / dist;
      const proximity = Math.max(0, 1 - dist / (maxRadius * 0.65));

      // Controlled bullet-time burst: shards erupt cleanly into a dramatic suspended 3D cloud across the hero
      // Small splinters near impact pop faster & forward (+Z); large outer glass slabs peel off slower & heavier
      const massFactor = 1.42 - sizeNorm * 0.78;
      const blastSpeed = (125 + proximity * 255) * massFactor * (0.68 + Math.random() * 0.64);
      const tangSwirl = (Math.random() - 0.5) * 90 * massFactor;

      // Rich 3D Z-depth spread without flinging shards off-camera
      const vz =
        proximity > 0.42
          ? (130 + Math.random() * 270) * massFactor
          : ((Math.random() - 0.44) * 340) * massFactor;

      // Smooth 3D slow-motion tumble velocities so light glints dance across the glass
      const spinScale = (1.6 + proximity * 2.8) * massFactor;
      const vrx = (Math.random() - 0.5) * spinScale * 2.0;
      const vry = (Math.random() - 0.5) * spinScale * 2.1;
      const vrz = (Math.random() - 0.5) * spinScale * 1.25;

      // Slight radial shockwave crack propagation delay (0..70ms)
      const delay = Math.min(0.07, dist * 0.00012);

      // Basis vertex indices for exact 2D affine texture warp onto 3D projected polygon
      const basis = pickBasisIndices(localPts);

      // Precompute 2D outward edge normals (in local XY plane) for 3D glass bevel lighting
      const edgeNormals = [];
      for (let e = 0; e < localPts.length; e++) {
        const p1 = localPts[e];
        const p2 = localPts[(e + 1) % localPts.length];
        const ex = p2.x - p1.x;
        const ey = p2.y - p1.y;
        // Polygon is CCW in math / CW in screen Y-down; ensure normal points outward from centroid (0,0)
        let nx = ey;
        let ny = -ex;
        const midX = (p1.x + p2.x) * 0.5;
        const midY = (p1.y + p2.y) * 0.5;
        if (nx * midX + ny * midY < 0) {
          nx = -nx;
          ny = -ny;
        }
        const nLen = Math.hypot(nx, ny) || 1;
        edgeNormals.push({ x: nx / nLen, y: ny / nLen });
      }

      shards.push({
        originX,
        originY,
        x: originX,
        y: originY,
        z: 0,
        vx: dirX * blastSpeed - dirY * tangSwirl * 0.3,
        vy: dirY * blastSpeed + dirX * tangSwirl * 0.3 - (45 + Math.random() * 85) * massFactor,
        vz,
        rx: 0,
        ry: 0,
        rz: 0,
        vrx,
        vry,
        vrz,
        thickness,
        sizeNorm,
        massFactor,
        delay,
        localPts,
        edgeNormals,
        basis,
        tintShift: Math.random(),
      });
    }

    // 3. Emit 72 tiny 3D diamond glass-dust splinters for authentic shattered crystal sparkle
    glassDust = [];
    for (let i = 0; i < 72; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 160 + Math.random() * 760;
      const spread = Math.random() * 48;
      glassDust.push({
        x: impactX + Math.cos(a) * spread,
        y: impactY + Math.sin(a) * spread,
        z: (Math.random() - 0.25) * 140,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd - 65,
        vz: (Math.random() - 0.3) * 620,
        rot: Math.random() * Math.PI * 2,
        vRot: (Math.random() - 0.5) * 14,
        size: 1.8 + Math.random() * 5.2,
        aspect: 0.32 + Math.random() * 0.45,
        life: 1,
        decay: 0.28 + Math.random() * 0.55,
        twinklePhase: Math.random() * Math.PI * 2,
        hue: Math.random() > 0.35 ? 'cyan' : Math.random() > 0.5 ? 'white' : 'warm',
      });
    }

    // 4. Crisp glass-fracture shockwave ring
    shockwave = {
      x: impactX,
      y: impactY,
      r: 6,
      maxR: Math.max(figRect.width, figRect.height) * 0.92,
      alpha: 0.92,
    };

    // Tactile camera impact recoil
    screenRecoil.vx = (Math.random() - 0.5) * 12;
    screenRecoil.vy = 8.5;

    shatterState = 'exploding';
    shatterElapsed = 0;
    canvas.classList.add('is-shattered');
    cursorReticle.classList.add('is-shattered');
    cursorReticle.classList.remove('is-on-figure');

    if (telemetryLabel) telemetryLabel.textContent = 'DEFRAGMENTACJA 3D';
    telemetryHint.textContent = 'Szkło rozbite · poruszaj kursorem lub kliknij, by scalić';

    clearTimeout(reassembleTimer);
    reassembleTimer = setTimeout(() => {
      if (shatterState === 'exploding') {
        triggerReassemble();
      }
    }, 5600);
  }

  function triggerReassemble() {
    if (shatterState !== 'exploding') return;
    clearTimeout(reassembleTimer);
    shatterState = 'reassembling';
    if (telemetryLabel) telemetryLabel.textContent = 'REKONSTRUKCJA';
    telemetryHint.textContent = 'Scalanie szklanych fragmentów...';
  }

  function finishReassemble() {
    clearTimeout(reassembleTimer);
    shatterState = 'intact';
    shards = [];
    glassDust = [];
    shockwave = null;
    sCtx.clearRect(0, 0, shatterCanvas.width, shatterCanvas.height);
    canvas.classList.remove('is-shattered');
    cursorReticle.classList.remove('is-shattered');
    if (telemetryLabel) telemetryLabel.textContent = 'SYNCHRONIZACJA';
    telemetryHint.textContent = modeHints[mode];
  }

  // ============================================
  // POINTER & CLICK TRACKING
  // ============================================
  function updatePointer(clientX, clientY) {
    hasUserInteracted = true;
    pointerInside = true;
    pointer.tx = clientX;
    pointer.ty = clientY;

    const heroRect = hero.getBoundingClientRect();
    const nx = Math.max(0, Math.min(1, (clientX - heroRect.left) / heroRect.width));
    const ny = Math.max(0, Math.min(1, (clientY - heroRect.top) / heroRect.height));

    coordsReadout.textContent = `X ${String(Math.round(nx * 100)).padStart(3, '0')} · Y ${String(Math.round(ny * 100)).padStart(3, '0')}`;

    const figRect = canvas.getBoundingClientRect();
    const padX = figRect.width * 0.08;
    const padY = figRect.height * 0.05;
    pointerOnFigure =
      clientX >= figRect.left - padX &&
      clientX <= figRect.right + padX &&
      clientY >= figRect.top - padY &&
      clientY <= figRect.bottom + padY;

    if (mode === 'split') {
      targetSplitRatio = Math.max(0, Math.min(1, (clientX - figRect.left) / figRect.width));
    }

    cursorReticle.classList.add('is-visible');
    cursorReticle.classList.toggle(
      'is-on-figure',
      pointerOnFigure && mode === 'lens' && shatterState === 'intact'
    );
  }

  hero.addEventListener('pointermove', (e) => {
    updatePointer(e.clientX, e.clientY);
  });

  hero.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button, a, .telemetry-card, .navbar, .modal-panel, .mobile-drawer')) {
      return;
    }
    updatePointer(e.clientX, e.clientY);
    cursorReticle.classList.add('is-pressed');

    if (shatterState === 'exploding') {
      triggerReassemble();
    } else if (shatterState === 'intact') {
      if (isPointOnOpaqueFigure(e.clientX, e.clientY) || pointerOnFigure) {
        triggerShatter(e.clientX, e.clientY);
      }
    }
  });

  window.addEventListener('pointerup', () => {
    cursorReticle.classList.remove('is-pressed');
  });

  hero.addEventListener('pointerleave', () => {
    pointerInside = false;
    pointerOnFigure = false;
    cursorReticle.classList.remove('is-visible', 'is-on-figure', 'is-pressed');
  });

  // Mode Switching
  modeButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      if (shatterState === 'exploding') triggerReassemble();
      mode = btn.dataset.mode;
      modeButtons.forEach((b) => {
        const active = b === btn;
        b.classList.toggle('is-active', active);
        b.setAttribute('aria-selected', String(active));
      });
      if (shatterState === 'intact') {
        telemetryHint.textContent = modeHints[mode];
      }
      targetFullMorph = mode === 'full' ? 1 : 0;
      if (mode !== 'lens') {
        cursorReticle.classList.remove('is-on-figure');
      }
    });
  });

  // Mobile Menu Drawer
  menuToggle.addEventListener('click', () => {
    const open = menuToggle.classList.toggle('is-open');
    mobileDrawer.classList.toggle('is-open', open);
    menuToggle.setAttribute('aria-expanded', String(open));
    mobileDrawer.setAttribute('aria-hidden', String(!open));
  });

  mobileDrawer.querySelectorAll('a, button').forEach((el) => {
    el.addEventListener('click', () => {
      menuToggle.classList.remove('is-open');
      mobileDrawer.classList.remove('is-open');
      menuToggle.setAttribute('aria-expanded', 'false');
      mobileDrawer.setAttribute('aria-hidden', 'true');
    });
  });

  // Manifest Modal & Demo Buttons
  function openModal() {
    manifestModal.classList.add('is-open');
    manifestModal.setAttribute('aria-hidden', 'false');
  }

  function closeModal() {
    manifestModal.classList.remove('is-open');
    manifestModal.setAttribute('aria-hidden', 'true');
  }

  manifestBtn.addEventListener('click', openModal);
  accessBtn.addEventListener('click', openModal);
  modalClose.addEventListener('click', closeModal);
  modalAction.addEventListener('click', closeModal);
  manifestModal.addEventListener('click', (e) => {
    if (e.target === manifestModal) closeModal();
  });

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeModal();
  });

  exploreBtn.addEventListener('click', () => {
    if (shatterState === 'exploding') {
      triggerReassemble();
      return;
    }
    const fullBtn = modeButtons.find((b) => b.dataset.mode === 'full');
    const lensBtn = modeButtons.find((b) => b.dataset.mode === 'lens');
    if (mode === 'full') {
      lensBtn.click();
    } else {
      fullBtn.click();
    }
  });

  document.querySelectorAll('.nav-link').forEach((link) => {
    link.addEventListener('click', (e) => {
      e.preventDefault();
      document.querySelectorAll('.nav-link').forEach((l) => l.classList.remove('is-active'));
      link.classList.add('is-active');
    });
  });

  // ============================================
  // 3D MATH & GLASS SHARD RENDERER (60FPS)
  // ============================================
  function buildRotationMatrix(rx, ry, rz) {
    const cx = Math.cos(rx), sx = Math.sin(rx);
    const cy = Math.cos(ry), sy = Math.sin(ry);
    const cz = Math.cos(rz), sz = Math.sin(rz);

    // R = Rz * Ry * Rx
    return [
      cz * cy,  cz * sy * sx - sz * cx,  cz * sy * cx + sz * sx,
      sz * cy,  sz * sy * sx + cz * cx,  sz * sy * cx - cz * sx,
      -sy,      cy * sx,                 cy * cx,
    ];
  }

  function projectPoint(wx, wy, wz, camCx, camCy) {
    const denom = Math.max(120, FOCAL_LENGTH - wz);
    const scale = FOCAL_LENGTH / denom;
    return {
      x: camCx + (wx - camCx) * scale,
      y: camCy + (wy - camCy) * scale,
      scale,
    };
  }

  // Solve 2D affine matrix mapping 3 texture coords (u,v) -> 3 projected screen coords (x,y)
  function computeAffineTransform(u0, v0, u1, v1, u2, v2, x0, y0, x1, y1, x2, y2) {
    const du1 = u1 - u0, dv1 = v1 - v0;
    const du2 = u2 - u0, dv2 = v2 - v0;
    const det = du1 * dv2 - du2 * dv1;
    if (Math.abs(det) < 1e-5) return null;

    const invDet = 1 / det;
    const dx1 = x1 - x0, dy1 = y1 - y0;
    const dx2 = x2 - x0, dy2 = y2 - y0;

    const a = (dx1 * dv2 - dx2 * dv1) * invDet;
    const c = (du1 * dx2 - du2 * dx1) * invDet;
    const b = (dy1 * dv2 - dy2 * dv1) * invDet;
    const d = (du1 * dy2 - du2 * dy1) * invDet;
    const e = x0 - a * u0 - c * v0;
    const f = y0 - b * u0 - d * v0;
    return [a, b, c, d, e, f];
  }

  function tracePoly(context, pts) {
    context.beginPath();
    context.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) {
      context.lineTo(pts[i].x, pts[i].y);
    }
    context.closePath();
  }

  function renderShatter(dt) {
    sCtx.save();
    sCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    sCtx.clearRect(0, 0, viewW, viewH);

    shatterElapsed += dt;
    const camCx = viewW * 0.5;
    const camCy = viewH * 0.48;

    // 1. Expanding Glass Shockwave Ring
    if (shockwave) {
      shockwave.r += (shockwave.maxR - shockwave.r) * Math.min(1, dt * 8.2);
      shockwave.alpha -= dt * 1.8;
      if (shockwave.alpha > 0.01) {
        const g = sCtx.createRadialGradient(
          shockwave.x,
          shockwave.y,
          Math.max(0, shockwave.r - 32),
          shockwave.x,
          shockwave.y,
          shockwave.r
        );
        g.addColorStop(0, 'rgba(180, 245, 255, 0)');
        g.addColorStop(0.65, `rgba(110, 232, 242, ${shockwave.alpha * 0.42})`);
        g.addColorStop(0.9, `rgba(255, 255, 255, ${shockwave.alpha * 0.72})`);
        g.addColorStop(1, 'rgba(255, 255, 255, 0)');

        sCtx.strokeStyle = g;
        sCtx.lineWidth = 20 * shockwave.alpha + 1.5;
        sCtx.beginPath();
        sCtx.arc(shockwave.x, shockwave.y, shockwave.r, 0, Math.PI * 2);
        sCtx.stroke();
      } else {
        shockwave = null;
      }
    }

    // 2. Step 3D Shard Physics
    let allSettled = true;
    const isReassembling = shatterState === 'reassembling';

    for (let i = 0; i < shards.length; i++) {
      const sh = shards[i];

      if (!isReassembling) {
        if (shatterElapsed >= sh.delay) {
          // Strong bullet-time air drag snaps shards into a floating 3D crystal cloud
          const drag = Math.pow(0.09, dt);
          sh.vx *= drag;
          sh.vy *= drag;
          sh.vz *= Math.pow(0.11, dt);

          // Near-zero gravity + whisper-light zero-G suspension drift
          sh.vy += (6 + sh.sizeNorm * 7) * dt;
          const floatDrift = Math.sin(shatterElapsed * 1.6 + sh.tintShift * 6.28) * 9 * dt;

          // 3D magnetic cursor swirl & tilt while glass floats
          if (pointerInside) {
            const projCenter = projectPoint(sh.x, sh.y, sh.z, camCx, camCy);
            const mdx = projCenter.x - pointer.x;
            const mdy = projCenter.y - pointer.y;
            const mDist = Math.hypot(mdx, mdy);
            if (mDist < 190 && mDist > 1) {
              const force = (1 - mDist / 190) * 380 * sh.massFactor * dt;
              sh.vx += (mdx / mDist) * force;
              sh.vy += (mdy / mDist) * force;
              sh.vz += (Math.random() - 0.4) * force * 0.35;
              sh.vrx += (mdy / mDist) * 1.6 * dt;
              sh.vry -= (mdx / mDist) * 1.6 * dt;
            }
          }

          sh.x += sh.vx * dt;
          sh.y += sh.vy * dt + floatDrift;
          sh.z = Math.max(-320, Math.min(340, sh.z + sh.vz * dt));

          sh.rx += sh.vrx * dt;
          sh.ry += sh.vry * dt;
          sh.rz += sh.vrz * dt;

          // Keep gentle slow-motion 3D spin alive so glass glints keep shimmering
          const rotDrag = Math.pow(0.58, dt);
          sh.vrx *= rotDrag;
          sh.vry *= rotDrag;
          sh.vrz *= rotDrag;
        }
      } else {
        // Magnetic 3D reassembly spring pull
        const pull = 1 - Math.pow(0.00045, dt);
        sh.x += (sh.originX - sh.x) * pull;
        sh.y += (sh.originY - sh.y) * pull;
        sh.z += (0 - sh.z) * pull;
        sh.rx += (0 - sh.rx) * pull;
        sh.ry += (0 - sh.ry) * pull;
        sh.rz += (0 - sh.rz) * pull;

        const distHome =
          Math.hypot(sh.originX - sh.x, sh.originY - sh.y, sh.z * 0.6) +
          (Math.abs(sh.rx) + Math.abs(sh.ry) + Math.abs(sh.rz)) * 32;
        if (distHome > 0.9) {
          allSettled = false;
        }
      }
    }

    // 3. Depth-Sort Shards Back-to-Front (Painter's Algorithm for true 3D overlap!)
    const sorted = shards.slice().sort((a, b) => a.z - b.z);

    // 4. Draw Each 3D Extruded Glass Shard
    for (let i = 0; i < sorted.length; i++) {
      const sh = sorted[i];
      const m = buildRotationMatrix(sh.rx, sh.ry, sh.rz);

      // Rotated front face normal (local 0, 0, 1)
      const fnx = m[2];
      const fny = m[5];
      const fnz = m[8];

      // Determine which face points toward the camera
      const showingFront = fnz >= 0;
      const halfT = sh.thickness * 0.5;
      const nearZ = showingFront ? halfT : -halfT;
      const farZ = -nearZ;

      const pts = sh.localPts;
      const n = pts.length;
      const nearProj = new Array(n);
      const farProj = new Array(n);

      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;

      for (let k = 0; k < n; k++) {
        const lx = pts[k].x;
        const ly = pts[k].y;

        // Near (visible) face vertex in 3D world space
        const wxN = sh.x + m[0] * lx + m[1] * ly + m[2] * nearZ;
        const wyN = sh.y + m[3] * lx + m[4] * ly + m[5] * nearZ;
        const wzN = sh.z + m[6] * lx + m[7] * ly + m[8] * nearZ;
        const pN = projectPoint(wxN, wyN, wzN, camCx, camCy);
        nearProj[k] = pN;

        // Far (extruded back) face vertex in 3D world space
        const wxF = sh.x + m[0] * lx + m[1] * ly + m[2] * farZ;
        const wyF = sh.y + m[3] * lx + m[4] * ly + m[5] * farZ;
        const wzF = sh.z + m[6] * lx + m[7] * ly + m[8] * farZ;
        farProj[k] = projectPoint(wxF, wyF, wzF, camCx, camCy);

        if (pN.x < minX) minX = pN.x;
        if (pN.x > maxX) maxX = pN.x;
        if (pN.y < minY) minY = pN.y;
        if (pN.y > maxY) maxY = pN.y;
      }

      // Skip shards that flew far offscreen
      if (maxX < -120 || minX > viewW + 120 || maxY < -120 || minY > viewH + 120) continue;

      // Subtle atmospheric depth dimming for shards receding deep into background
      const depthAlpha = Math.max(0.45, Math.min(1, 0.88 + sh.z / 750));
      const tiltMag = Math.min(1, Math.hypot(fnx, fny)); // 0 = flat facing cam, 1 = edge-on

      // A. Draw 3D Extruded Thick Glass Side-Walls (Bevels) first
      // Only show thickness once shard has rotated or moved off the flat plane
      const showThickness =
        !isReassembling || Math.hypot(sh.originX - sh.x, sh.originY - sh.y, sh.z) > 2;

      if (showThickness) {
        for (let k = 0; k < n; k++) {
          const next = (k + 1) % n;
          const en = sh.edgeNormals[k];

          // Rotate outward edge normal into 3D world space
          const enx = m[0] * en.x + m[1] * en.y;
          const eny = m[3] * en.x + m[4] * en.y;
          const enz = m[6] * en.x + m[7] * en.y;

          // Back-face cull bevel walls facing away from camera
          if (enz < -0.08) continue;

          // Real 3D specular & diffuse lighting on the thick glass bevel edge
          const diffKey = Math.max(0, enx * LIGHT_KEY.x + eny * LIGHT_KEY.y + enz * LIGHT_KEY.z);
          const diffRim = Math.max(0, enx * LIGHT_RIM.x + eny * LIGHT_RIM.y + enz * LIGHT_RIM.z);
          const specEdge = Math.pow(
            Math.max(0, enx * HALF_KEY.x + eny * HALF_KEY.y + enz * HALF_KEY.z),
            10
          );

          // Tempered thick glass edge color: cool ice-cyan/emerald glass core + crisp white specular catchlight
          const rCol = Math.round(92 + diffKey * 90 + diffRim * 72 + specEdge * 90);
          const gCol = Math.round(168 + diffKey * 62 + diffRim * 45 + specEdge * 75);
          const bCol = Math.round(188 + diffKey * 55 + diffRim * 35 + specEdge * 65);
          const bevelAlpha = Math.min(0.95, (0.38 + diffKey * 0.32 + specEdge * 0.45) * depthAlpha);

          sCtx.beginPath();
          sCtx.moveTo(nearProj[k].x, nearProj[k].y);
          sCtx.lineTo(nearProj[next].x, nearProj[next].y);
          sCtx.lineTo(farProj[next].x, farProj[next].y);
          sCtx.lineTo(farProj[k].x, farProj[k].y);
          sCtx.closePath();

          sCtx.fillStyle = `rgba(${Math.min(255, rCol)}, ${Math.min(255, gCol)}, ${Math.min(255, bCol)}, ${bevelAlpha})`;
          sCtx.fill();

          // Sharp crystal ridge hairline along back edge
          sCtx.strokeStyle = `rgba(215, 248, 255, ${0.28 * depthAlpha})`;
          sCtx.lineWidth = 0.65;
          sCtx.stroke();
        }
      }

      // B. Draw Textured 3D Glass Front/Back Face using exact affine projection
      const [i0, i1, i2] = sh.basis;
      const affine = computeAffineTransform(
        pts[i0].u, pts[i0].v,
        pts[i1].u, pts[i1].v,
        pts[i2].u, pts[i2].v,
        nearProj[i0].x, nearProj[i0].y,
        nearProj[i1].x, nearProj[i1].y,
        nearProj[i2].x, nearProj[i2].y
      );

      sCtx.save();
      tracePoly(sCtx, nearProj);
      sCtx.clip();

      if (affine) {
        sCtx.save();
        // Slight translucent glass feel as shards spin in 3D, solid when intact/reassembling
        const glassOpacity = (showingFront ? 0.92 : 0.72) * depthAlpha;
        sCtx.globalAlpha = glassOpacity;
        sCtx.transform(affine[0], affine[1], affine[2], affine[3], affine[4], affine[5]);
        sCtx.drawImage(snapCanvas, 0, 0);
        sCtx.restore();
      }

      // C. Real 3D Glass Surface Optics: glossy moving reflection sweep + Fresnel tint
      const vnx = showingFront ? fnx : -fnx;
      const vny = showingFront ? fny : -fny;
      const vnz = Math.abs(fnz);

      const specKey = Math.pow(
        Math.max(0, vnx * HALF_KEY.x + vny * HALF_KEY.y + vnz * HALF_KEY.z),
        8
      );
      const specRim = Math.pow(
        Math.max(0, vnx * HALF_RIM.x + vny * HALF_RIM.y + vnz * HALF_RIM.z),
        10
      );
      const fresnel = Math.pow(1 - vnz, 2.2); // Stronger glass reflection at grazing angles!

      // Subtle cool crystal glass body tint + diagonal specular sheen band
      const spanX = Math.max(12, maxX - minX);
      const spanY = Math.max(12, maxY - minY);
      const sheenShift = (vnx * 0.65 + vny * 0.45) * 0.35;
      const gSheen = sCtx.createLinearGradient(minX, minY, maxX, maxY);

      const bandCenter = Math.max(0.08, Math.min(0.92, 0.48 + sheenShift));
      const bandPeak = Math.min(0.72, (0.08 + specKey * 0.46 + fresnel * 0.28) * depthAlpha);
      const tintEdge = Math.min(0.32, (0.05 + fresnel * 0.24) * depthAlpha);

      gSheen.addColorStop(0, `rgba(150, 236, 248, ${tintEdge})`);
      gSheen.addColorStop(Math.max(0.02, bandCenter - 0.18), 'rgba(255, 255, 255, 0)');
      gSheen.addColorStop(bandCenter, `rgba(242, 252, 255, ${bandPeak})`);
      gSheen.addColorStop(Math.min(0.98, bandCenter + 0.16), 'rgba(255, 255, 255, 0)');
      gSheen.addColorStop(
        1,
        `rgba(248, 212, 178, ${Math.min(0.28, (0.03 + specRim * 0.28) * depthAlpha)})`
      );

      sCtx.fillStyle = gSheen;
      sCtx.fillRect(minX - 2, minY - 2, spanX + 4, spanY + 4);

      // Subtle internal refraction caustic line across larger tilted panes
      if (sh.sizeNorm > 0.35 && tiltMag > 0.18) {
        sCtx.strokeStyle = `rgba(255, 255, 255, ${Math.min(0.34, tiltMag * 0.32 * depthAlpha)})`;
        sCtx.lineWidth = 1.1;
        sCtx.beginPath();
        sCtx.moveTo(minX + spanX * 0.15, minY + spanY * (0.2 + sh.tintShift * 0.3));
        sCtx.lineTo(maxX - spanX * 0.12, maxY - spanY * (0.2 + (1 - sh.tintShift) * 0.3));
        sCtx.stroke();
      }

      sCtx.restore();

      // D. Crisp Prismatic Crystal Rim + Subtle Chromatic Refraction Edge
      const edgeStrength = isReassembling
        ? Math.min(0.8, Math.hypot(sh.originX - sh.x, sh.originY - sh.y, sh.z) * 0.014)
        : Math.min(0.92, (0.45 + fresnel * 0.42 + specKey * 0.35) * depthAlpha);

      if (edgeStrength > 0.03) {
        // Subtle 1px chromatic prism offset on closer/tilted glass shards
        if (sh.z > 40 && !isReassembling) {
          sCtx.save();
          sCtx.translate(1.2, 0.5);
          tracePoly(sCtx, nearProj);
          sCtx.strokeStyle = `rgba(92, 232, 245, ${edgeStrength * 0.36})`;
          sCtx.lineWidth = 1.0;
          sCtx.stroke();
          sCtx.restore();

          sCtx.save();
          sCtx.translate(-1.1, -0.5);
          tracePoly(sCtx, nearProj);
          sCtx.strokeStyle = `rgba(255, 198, 158, ${edgeStrength * 0.28})`;
          sCtx.lineWidth = 0.9;
          sCtx.stroke();
          sCtx.restore();
        }

        // Razor-sharp bright glass edge highlight
        tracePoly(sCtx, nearProj);
        sCtx.strokeStyle = `rgba(232, 250, 255, ${edgeStrength})`;
        sCtx.lineWidth = 0.85 + sh.sizeNorm * 0.45;
        sCtx.stroke();
      }
    }

    // 5. Render 3D Glinting Glass-Dust Diamond Splinters
    for (let i = glassDust.length - 1; i >= 0; i--) {
      const sp = glassDust[i];
      const drag = Math.pow(0.26, dt);
      sp.vx *= drag;
      sp.vy *= drag;
      sp.vz *= drag;
      sp.vy += 58 * dt;

      sp.x += sp.vx * dt;
      sp.y += sp.vy * dt;
      sp.z += sp.vz * dt;
      sp.rot += sp.vRot * dt;
      sp.life -= sp.decay * dt;

      if (sp.life <= 0) {
        glassDust.splice(i, 1);
        continue;
      }

      const p = projectPoint(sp.x, sp.y, sp.z, camCx, camCy);
      const twinkle = 0.55 + 0.45 * Math.sin(shatterElapsed * 14 + sp.twinklePhase);
      const r = sp.size * p.scale * (0.45 + sp.life * 0.55);

      sCtx.save();
      sCtx.translate(p.x, p.y);
      sCtx.rotate(sp.rot);
      sCtx.globalAlpha = Math.max(0, sp.life * twinkle);

      sCtx.beginPath();
      sCtx.moveTo(0, -r);
      sCtx.lineTo(r * sp.aspect, 0);
      sCtx.lineTo(0, r);
      sCtx.lineTo(-r * sp.aspect, 0);
      sCtx.closePath();

      sCtx.fillStyle =
        sp.hue === 'white'
          ? '#ffffff'
          : sp.hue === 'cyan'
          ? '#9ef2f7'
          : '#ffe0c4';
      sCtx.fill();
      sCtx.restore();
    }

    sCtx.restore();

    if (isReassembling && allSettled) {
      finishReassemble();
    }
  }

  // ============================================
  // MAIN 60FPS RENDER LOOP
  // ============================================
  function render(now) {
    const dt = Math.min(0.05, Math.max(0.001, (now - lastFrameTime) / 1000));
    lastFrameTime = now;
    ambientPhase = now * 0.001;

    // Smooth pointer inertia
    const prevX = pointer.x;
    const prevY = pointer.y;
    pointer.x += (pointer.tx - pointer.x) * 0.14;
    pointer.y += (pointer.ty - pointer.y) * 0.14;
    pointer.vx = pointer.x - prevX;
    pointer.vy = pointer.y - prevY;
    const speed = Math.hypot(pointer.vx, pointer.vy);

    cursorReticle.style.transform = `translate3d(${pointer.x}px, ${pointer.y}px, 0)`;

    // Damped spring recoil on click impact
    screenRecoil.vx += -screenRecoil.x * 180 * dt;
    screenRecoil.vy += -screenRecoil.y * 180 * dt;
    screenRecoil.vx *= Math.pow(0.004, dt);
    screenRecoil.vy *= Math.pow(0.004, dt);
    screenRecoil.x += screenRecoil.vx * dt;
    screenRecoil.y += screenRecoil.vy * dt;

    // Subtle 3D editorial parallax
    const heroRect = hero.getBoundingClientRect();
    const relX = ((pointer.x - heroRect.left) / Math.max(1, heroRect.width) - 0.5) * 2;
    const relY = ((pointer.y - heroRect.top) / Math.max(1, heroRect.height) - 0.5) * 2;

    const headShiftX = -relX * 14 + screenRecoil.x * 0.6;
    const headShiftY = -relY * 8 + screenRecoil.y * 0.6;
    const figShiftX = relX * 9 + screenRecoil.x;
    const figShiftY = relY * 4 + screenRecoil.y;

    headlineBack.style.transform = `translate3d(${headShiftX}px, calc(-50% + ${headShiftY}px), 0)`;
    headlineFront.style.transform = `translate3d(${headShiftX}px, calc(-50% + ${headShiftY}px), 0)`;
    figureStage.style.transform = `translate3d(calc(-50% + ${figShiftX}px), ${figShiftY}px, 0)`;

    glowCyan.style.transform = `translate3d(${relX * 26}px, ${relY * 18}px, 0)`;
    glowWarm.style.transform = `translate3d(${-relX * 32}px, ${-relY * 22}px, 0)`;

    // Render live morph canvas when intact
    if (shatterState === 'intact') {
      const figRect = canvas.getBoundingClientRect();
      const cx = ((pointer.x - figRect.left) / Math.max(1, figRect.width)) * canvasW;
      const cy = ((pointer.y - figRect.top) / Math.max(1, figRect.height)) * canvasH;

      const baseLens = Math.min(canvasW, canvasH) * 0.31;
      if (mode === 'lens') {
        if (pointerOnFigure) {
          const breathe = Math.sin(ambientPhase * 2.4) * (baseLens * 0.045);
          const velBoost = Math.min(baseLens * 0.22, speed * dpr * 1.4);
          targetLensRadius = baseLens + breathe + velBoost;
        } else if (!hasUserInteracted) {
          targetLensRadius = baseLens * 0.72;
        } else {
          targetLensRadius = 0;
        }
      } else {
        targetLensRadius = 0;
      }

      lensRadius += (targetLensRadius - lensRadius) * 0.12;
      fullMorphProgress += ((mode === 'full' ? 1 : 0) - fullMorphProgress) * 0.065;
      splitRatio += (targetSplitRatio - splitRatio) * 0.12;

      if (mode === 'lens' && pointerOnFigure) {
        if (
          trail.length === 0 ||
          Math.hypot(cx - trail[0].x, cy - trail[0].y) > 8 * dpr
        ) {
          trail.unshift({
            x: cx,
            y: cy,
            r: Math.max(lensRadius * 0.85, baseLens * 0.65),
            life: 1.0,
          });
          if (trail.length > MAX_TRAIL) trail.pop();
        }
      }

      for (let i = trail.length - 1; i >= 0; i--) {
        trail[i].life -= pointerOnFigure ? 0.032 : 0.055;
        trail[i].r *= 0.988;
        if (trail[i].life <= 0.01) trail.splice(i, 1);
      }

      ctx.clearRect(0, 0, canvasW, canvasH);
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
      ctx.drawImage(robotImg, 0, 0, canvasW, canvasH);

      maskCtx.clearRect(0, 0, canvasW, canvasH);
      let telemetryMorph = 0;

      if (mode === 'lens') {
        const activeX = hasUserInteracted
          ? cx
          : canvasW * (0.5 + Math.sin(ambientPhase * 0.65) * 0.17);
        const activeY = hasUserInteracted
          ? cy
          : canvasH * (0.37 + Math.cos(ambientPhase * 0.9) * 0.07);

        for (let i = trail.length - 1; i >= 0; i--) {
          const p = trail[i];
          const r = Math.max(1, p.r * (0.55 + p.life * 0.45));
          const g = maskCtx.createRadialGradient(p.x, p.y, r * 0.12, p.x, p.y, r);
          const alpha = Math.min(1, p.life * 0.88);
          g.addColorStop(0, `rgba(255,255,255,${alpha})`);
          g.addColorStop(0.52, `rgba(255,255,255,${alpha * 0.65})`);
          g.addColorStop(0.82, `rgba(255,255,255,${alpha * 0.18})`);
          g.addColorStop(1, 'rgba(255,255,255,0)');
          maskCtx.fillStyle = g;
          maskCtx.beginPath();
          maskCtx.arc(p.x, p.y, r, 0, Math.PI * 2);
          maskCtx.fill();
        }

        if (lensRadius > 2) {
          const gMain = maskCtx.createRadialGradient(
            activeX,
            activeY,
            lensRadius * 0.24,
            activeX,
            activeY,
            lensRadius
          );
          gMain.addColorStop(0, 'rgba(255,255,255,1)');
          gMain.addColorStop(0.58, 'rgba(255,255,255,1)');
          gMain.addColorStop(0.82, 'rgba(255,255,255,0.36)');
          gMain.addColorStop(1, 'rgba(255,255,255,0)');
          maskCtx.fillStyle = gMain;
          maskCtx.beginPath();
          maskCtx.arc(activeX, activeY, lensRadius, 0, Math.PI * 2);
          maskCtx.fill();
        }

        if (pointerOnFigure) {
          const distNorm = Math.hypot((cx / canvasW - 0.5) * 1.4, (cy / canvasH - 0.45) * 1.2);
          telemetryMorph = Math.round(Math.max(18, Math.min(84, (1 - distNorm * 0.72) * 78)));
        } else if (!hasUserInteracted) {
          telemetryMorph = Math.round(28 + Math.sin(ambientPhase * 1.3) * 8);
        } else {
          telemetryMorph = 0;
        }
      } else if (mode === 'split') {
        const splitX = splitRatio * canvasW;
        const feather = canvasW * 0.14;
        const grad = maskCtx.createLinearGradient(splitX - feather, 0, splitX + feather, 0);
        grad.addColorStop(0, 'rgba(255,255,255,1)');
        grad.addColorStop(0.5, 'rgba(255,255,255,0.5)');
        grad.addColorStop(1, 'rgba(255,255,255,0)');
        maskCtx.fillStyle = grad;
        maskCtx.fillRect(0, 0, canvasW, canvasH);
        telemetryMorph = Math.round(splitRatio * 100);
      } else if (mode === 'full') {
        maskCtx.fillStyle = `rgba(255,255,255,${fullMorphProgress})`;
        maskCtx.fillRect(0, 0, canvasW, canvasH);
        telemetryMorph = Math.round(fullMorphProgress * 100);
      }

      humanCtx.clearRect(0, 0, canvasW, canvasH);
      humanCtx.globalCompositeOperation = 'source-over';
      humanCtx.drawImage(humanImg, 0, 0, canvasW, canvasH);
      humanCtx.globalCompositeOperation = 'destination-in';
      humanCtx.drawImage(maskCanvas, 0, 0);

      ctx.globalCompositeOperation = 'source-over';
      ctx.drawImage(humanLayer, 0, 0);

      if (mode === 'lens' && lensRadius > 8) {
        const activeX = hasUserInteracted
          ? cx
          : canvasW * (0.5 + Math.sin(ambientPhase * 0.65) * 0.17);
        const activeY = hasUserInteracted
          ? cy
          : canvasH * (0.37 + Math.cos(ambientPhase * 0.9) * 0.07);

        ctx.save();
        ctx.globalCompositeOperation = 'source-atop';
        const rimGrad = ctx.createRadialGradient(
          activeX,
          activeY,
          lensRadius * 0.56,
          activeX,
          activeY,
          lensRadius * 0.96
        );
        rimGrad.addColorStop(0, 'rgba(242, 190, 146, 0)');
        rimGrad.addColorStop(0.55, 'rgba(92, 225, 230, 0.18)');
        rimGrad.addColorStop(0.78, 'rgba(242, 190, 146, 0.14)');
        rimGrad.addColorStop(1, 'rgba(92, 225, 230, 0)');
        ctx.fillStyle = rimGrad;
        ctx.beginPath();
        ctx.arc(activeX, activeY, lensRadius, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      } else if (mode === 'split') {
        const splitX = splitRatio * canvasW;
        ctx.save();
        ctx.globalCompositeOperation = 'source-atop';
        const lineGrad = ctx.createLinearGradient(splitX - 24 * dpr, 0, splitX + 24 * dpr, 0);
        lineGrad.addColorStop(0, 'rgba(92,225,230,0)');
        lineGrad.addColorStop(0.5, 'rgba(92,225,230,0.28)');
        lineGrad.addColorStop(1, 'rgba(242,190,146,0)');
        ctx.fillStyle = lineGrad;
        ctx.fillRect(splitX - 24 * dpr, 0, 48 * dpr, canvasH);
        ctx.restore();
      }

      morphPercent.textContent = `${telemetryMorph}%`;
      morphFill.style.width = `${telemetryMorph}%`;

      const warmOpacity = 0.35 + (telemetryMorph / 100) * 0.55;
      glowWarm.style.opacity = warmOpacity.toFixed(2);
      figureAura.style.opacity = (0.75 + (telemetryMorph / 100) * 0.25).toFixed(2);
    } else {
      renderShatter(dt);
    }

    requestAnimationFrame(render);
  }
})();
