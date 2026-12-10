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
  // SHATTER ENGINE STATE
  // ============================================
  let shatterState = 'intact'; // 'intact' | 'exploding' | 'reassembling'
  let shards = [];
  let sparks = [];
  let shockwave = null;
  let shatterElapsed = 0;
  let reassembleTimer = null;
  let screenRecoil = { x: 0, y: 0, vx: 0, vy: 0 };
  let lastFrameTime = performance.now();

  const modeHints = {
    lens: 'Najedź na postać · kliknij, aby rozbić ją na kawałki',
    split: 'Przesuwaj kursor w poziomie · kliknij, aby rozbić postać',
    full: 'Pełna transformacja · kliknij postać, aby ją rozbić',
  };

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
  robotImg.src = 'assets/robot.png';
  humanImg.src = 'assets/human.png';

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

    // If resized mid-shatter, cleanly reset to intact so origin coords stay exact
    if (shatterState !== 'intact') {
      finishReassemble();
    }
  }

  window.addEventListener('resize', resizeCanvas);

  // Check if a screen point hits an opaque pixel on the figure canvas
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
  // TRIGGER SHATTER FROM CLICK IMPACT POINT
  // ============================================
  function triggerShatter(clientX, clientY) {
    if (imagesReady < 2) return;

    const figRect = canvas.getBoundingClientRect();

    // Clamp impact point within figure bounds if user clicked nearby
    const impactX = Math.max(figRect.left, Math.min(figRect.right, clientX));
    const impactY = Math.max(figRect.top, Math.min(figRect.bottom, clientY));
    const impactNormX = (impactX - figRect.left) / figRect.width;
    const impactNormY = (impactY - figRect.top) / figRect.height;

    // 1. Snapshot exact live composited robot+human frame
    snapCtx.clearRect(0, 0, canvasW, canvasH);
    snapCtx.drawImage(canvas, 0, 0);
    const imgData = snapCtx.getImageData(0, 0, canvasW, canvasH).data;

    const alphaAt = (nx, ny) => {
      const px = Math.max(0, Math.min(canvasW - 1, Math.floor(nx * canvasW)));
      const py = Math.max(0, Math.min(canvasH - 1, Math.floor(ny * canvasH)));
      return imgData[(py * canvasW + px) * 4 + 3];
    };

    // 2. Build jittered crystalline triangulation mesh (finer near impact)
    const cols = 12;
    const rows = 16;
    const grid = [];

    for (let r = 0; r <= rows; r++) {
      const rowPts = [];
      for (let c = 0; c <= cols; c++) {
        let nx = c / cols;
        let ny = r / rows;

        if (c > 0 && c < cols) {
          nx += (Math.random() - 0.5) * (0.72 / cols);
        }
        if (r > 0 && r < rows) {
          ny += (Math.random() - 0.5) * (0.72 / rows);
        }

        // Gently draw vertices closer toward impact point for denser inner shards
        const dx = nx - impactNormX;
        const dy = ny - impactNormY;
        const d = Math.hypot(dx, dy);
        if (c > 0 && c < cols && r > 0 && r < rows && d > 0.02 && d < 0.36) {
          const pull = (1 - d / 0.36) * 0.14;
          nx -= dx * pull;
          ny -= dy * pull;
        }

        rowPts.push({
          nx: Math.max(0, Math.min(1, nx)),
          ny: Math.max(0, Math.min(1, ny)),
        });
      }
      grid.push(rowPts);
    }

    shards = [];

    const addTri = (p1, p2, p3) => {
      const cxN = (p1.nx + p2.nx + p3.nx) / 3;
      const cyN = (p1.ny + p2.ny + p3.ny) / 3;

      // Sample centroid + midpoints to discard empty transparent triangles
      const aC = alphaAt(cxN, cyN);
      const a1 = alphaAt((p1.nx + cxN) * 0.5, (p1.ny + cyN) * 0.5);
      const a2 = alphaAt((p2.nx + cxN) * 0.5, (p2.ny + cyN) * 0.5);
      const a3 = alphaAt((p3.nx + cxN) * 0.5, (p3.ny + cyN) * 0.5);
      if (Math.max(aC, a1, a2, a3) < 28) return;

      // Convert normalized triangle coords to screen pixels (CSS px)
      const pts = [p1, p2, p3].map((p) => ({
        sx: figRect.left + p.nx * figRect.width,
        sy: figRect.top + p.ny * figRect.height,
        ux: p.nx * canvasW,
        uy: p.ny * canvasH,
      }));

      const originX = (pts[0].sx + pts[1].sx + pts[2].sx) / 3;
      const originY = (pts[0].sy + pts[1].sy + pts[2].sy) / 3;

      // Local polygon offsets relative to centroid
      const localPts = pts.map((p) => ({
        x: p.sx - originX,
        y: p.sy - originY,
      }));

      // Bounding box in snapCanvas pixels for fast sub-rect rendering
      const minU = Math.max(0, Math.floor(Math.min(pts[0].ux, pts[1].ux, pts[2].ux)) - 1);
      const minV = Math.max(0, Math.floor(Math.min(pts[0].uy, pts[1].uy, pts[2].uy)) - 1);
      const maxU = Math.min(canvasW, Math.ceil(Math.max(pts[0].ux, pts[1].ux, pts[2].ux)) + 1);
      const maxV = Math.min(canvasH, Math.ceil(Math.max(pts[0].uy, pts[1].uy, pts[2].uy)) + 1);

      const bw = Math.max(1, maxU - minU);
      const bh = Math.max(1, maxV - minV);

      // Compute outward radial blast vector from impact point
      const dx = originX - impactX;
      const dy = originY - impactY;
      const dist = Math.max(18, Math.hypot(dx, dy));
      const dirX = dx / dist;
      const dirY = dy / dist;

      // Inverse-distance explosive impulse + organic variance
      const blastPower = (520 / (1 + dist * 0.0052)) * (0.72 + Math.random() * 0.65);
      const swirl = (Math.random() - 0.5) * 180;

      // Distance-based micro delay (shockwave travels outward in ~70ms)
      const delay = Math.min(0.08, dist * 0.00014);

      shards.push({
        originX,
        originY,
        x: originX,
        y: originY,
        vx: dirX * blastPower - dirY * swirl * 0.25,
        vy: dirY * blastPower + dirX * swirl * 0.25 - (35 + Math.random() * 75),
        rot: 0,
        vRot: (Math.random() - 0.5) * (5.8 + 380 / (dist + 60)),
        flipAngle: 0,
        vFlip: (Math.random() - 0.5) * 4.4,
        flipAxis: Math.random() > 0.5 ? 'x' : 'y',
        zScale: 1,
        vZ: (Math.random() - 0.35) * 0.55,
        delay,
        localPts,
        // Offset from centroid to sub-rect top-left in CSS px
        drawOx: (minU / canvasW) * figRect.width - (originX - figRect.left),
        drawOy: (minV / canvasH) * figRect.height - (originY - figRect.top),
        drawW: (bw / canvasW) * figRect.width,
        drawH: (bh / canvasH) * figRect.height,
        srcX: minU,
        srcY: minV,
        srcW: bw,
        srcH: bh,
        edgeTint: Math.random() > 0.45 ? 'cyan' : 'warm',
        glintPhase: Math.random() * Math.PI * 2,
      });
    };

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const tl = grid[r][c];
        const tr = grid[r][c + 1];
        const br = grid[r + 1][c + 1];
        const bl = grid[r + 1][c];
        if (Math.random() > 0.5) {
          addTri(tl, tr, br);
          addTri(tl, br, bl);
        } else {
          addTri(tl, tr, bl);
          addTri(tr, br, bl);
        }
      }
    }

    // 3. Emit luminous crystalline micro-sparks from impact point
    sparks = [];
    for (let i = 0; i < 44; i++) {
      const angle = Math.random() * Math.PI * 2;
      const spd = 120 + Math.random() * 580;
      sparks.push({
        x: impactX + (Math.random() - 0.5) * 26,
        y: impactY + (Math.random() - 0.5) * 26,
        vx: Math.cos(angle) * spd,
        vy: Math.sin(angle) * spd - 40,
        size: 1.2 + Math.random() * 2.8,
        life: 1,
        decay: 0.55 + Math.random() * 0.85,
        color: Math.random() > 0.42 ? '#5ce1e6' : '#f2be92',
      });
    }

    // 4. Emit expanding shockwave ring
    shockwave = {
      x: impactX,
      y: impactY,
      r: 8,
      maxR: Math.max(figRect.width, figRect.height) * 0.85,
      alpha: 0.85,
    };

    // Subtle tactile screen recoil
    screenRecoil.vx = (Math.random() - 0.5) * 10;
    screenRecoil.vy = 7;

    shatterState = 'exploding';
    shatterElapsed = 0;
    canvas.classList.add('is-shattered');
    cursorReticle.classList.add('is-shattered');
    cursorReticle.classList.remove('is-on-figure');

    if (telemetryLabel) telemetryLabel.textContent = 'DEFRAGMENTACJA';
    telemetryHint.textContent = 'Postać rozbita · kliknij ponownie, aby scalić';

    clearTimeout(reassembleTimer);
    reassembleTimer = setTimeout(() => {
      if (shatterState === 'exploding') {
        triggerReassemble();
      }
    }, 5500);
  }

  function triggerReassemble() {
    if (shatterState !== 'exploding') return;
    clearTimeout(reassembleTimer);
    shatterState = 'reassembling';
    if (telemetryLabel) telemetryLabel.textContent = 'REKONSTRUKCJA';
    telemetryHint.textContent = 'Scalanie fragmentów postaci...';
  }

  function finishReassemble() {
    clearTimeout(reassembleTimer);
    shatterState = 'intact';
    shards = [];
    sparks = [];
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
  // UPDATE & DRAW SHATTER SHARDS (60FPS)
  // ============================================
  function renderShatter(dt) {
    sCtx.save();
    sCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    sCtx.clearRect(0, 0, viewW, viewH);

    shatterElapsed += dt;

    // 1. Shockwave Ring
    if (shockwave) {
      shockwave.r += (shockwave.maxR - shockwave.r) * Math.min(1, dt * 7.5);
      shockwave.alpha -= dt * 1.65;
      if (shockwave.alpha > 0.01) {
        const g = sCtx.createRadialGradient(
          shockwave.x,
          shockwave.y,
          Math.max(0, shockwave.r - 28),
          shockwave.x,
          shockwave.y,
          shockwave.r
        );
        g.addColorStop(0, 'rgba(92, 225, 230, 0)');
        g.addColorStop(0.7, `rgba(92, 225, 230, ${shockwave.alpha * 0.45})`);
        g.addColorStop(0.92, `rgba(242, 190, 146, ${shockwave.alpha * 0.65})`);
        g.addColorStop(1, 'rgba(255, 255, 255, 0)');

        sCtx.strokeStyle = g;
        sCtx.lineWidth = 22 * shockwave.alpha + 2;
        sCtx.beginPath();
        sCtx.arc(shockwave.x, shockwave.y, shockwave.r, 0, Math.PI * 2);
        sCtx.stroke();
      } else {
        shockwave = null;
      }
    }

    // 2. Shards Kinematics
    let allSettled = true;
    const isReassembling = shatterState === 'reassembling';

    for (let i = 0; i < shards.length; i++) {
      const sh = shards[i];

      if (!isReassembling) {
        if (shatterElapsed >= sh.delay) {
          // Exponential air drag for dramatic cinematic slow-motion suspension
          const drag = Math.pow(0.24, dt);
          sh.vx *= drag;
          sh.vy *= drag;
          // Subtle low-gravity drift
          sh.vy += 42 * dt;

          // Subtle magnetic cursor swirl while floating in zero-G
          if (pointerInside) {
            const mdx = sh.x - pointer.x;
            const mdy = sh.y - pointer.y;
            const mDist = Math.hypot(mdx, mdy);
            if (mDist < 170 && mDist > 1) {
              const push = (1 - mDist / 170) * 520 * dt;
              sh.vx += (mdx / mDist) * push;
              sh.vy += (mdy / mDist) * push;
              sh.vRot += (Math.random() - 0.5) * 0.25;
            }
          }

          sh.x += sh.vx * dt;
          sh.y += sh.vy * dt;
          sh.rot += sh.vRot * dt;
          sh.vRot *= Math.pow(0.45, dt);
          sh.flipAngle += sh.vFlip * dt;
          sh.vFlip *= Math.pow(0.52, dt);
          sh.zScale = Math.max(0.72, Math.min(1.26, sh.zScale + sh.vZ * dt));
          sh.vZ *= Math.pow(0.25, dt);
        }
      } else {
        // Magnetic spring pull smoothly back to exact origin
        const pull = 1 - Math.pow(0.0005, dt);
        sh.x += (sh.originX - sh.x) * pull;
        sh.y += (sh.originY - sh.y) * pull;
        sh.rot += (0 - sh.rot) * pull;
        sh.flipAngle += (0 - sh.flipAngle) * pull;
        sh.zScale += (1 - sh.zScale) * pull;

        const distHome =
          Math.hypot(sh.originX - sh.x, sh.originY - sh.y) +
          Math.abs(sh.rot) * 28 +
          Math.abs(sh.flipAngle) * 22;
        if (distHome > 0.85) {
          allSettled = false;
        }
      }

      // Draw clipped crystalline shard
      const flipCos = Math.cos(sh.flipAngle);
      const scaleFlip = Math.sign(flipCos || 1) * Math.max(0.18, Math.abs(flipCos));
      const sx = sh.flipAxis === 'x' ? scaleFlip * sh.zScale : sh.zScale;
      const sy = sh.flipAxis === 'y' ? scaleFlip * sh.zScale : sh.zScale;

      sCtx.save();
      sCtx.translate(sh.x, sh.y);
      sCtx.rotate(sh.rot);
      sCtx.scale(sx, sy);

      // Triangle clip path
      sCtx.beginPath();
      sCtx.moveTo(sh.localPts[0].x, sh.localPts[0].y);
      sCtx.lineTo(sh.localPts[1].x, sh.localPts[1].y);
      sCtx.lineTo(sh.localPts[2].x, sh.localPts[2].y);
      sCtx.closePath();

      sCtx.save();
      sCtx.clip();
      sCtx.drawImage(
        snapCanvas,
        sh.srcX,
        sh.srcY,
        sh.srcW,
        sh.srcH,
        sh.drawOx,
        sh.drawOy,
        sh.drawW,
        sh.drawH
      );

      // Subtle dynamic specular sheen when shard tilts in 3D
      const glint = Math.max(0, Math.sin(sh.flipAngle * 1.8 + sh.glintPhase)) * 0.22;
      if (glint > 0.02) {
        sCtx.fillStyle =
          sh.edgeTint === 'cyan'
            ? `rgba(140, 238, 245, ${glint})`
            : `rgba(255, 224, 196, ${glint})`;
        sCtx.fill();
      }
      sCtx.restore();

      // Razor-thin luminous crystal fracture edge highlight
      const edgeFade = isReassembling
        ? Math.min(0.55, Math.hypot(sh.originX - sh.x, sh.originY - sh.y) * 0.015)
        : Math.max(0.18, 0.72 - shatterElapsed * 0.16);

      if (edgeFade > 0.03) {
        sCtx.strokeStyle =
          sh.edgeTint === 'cyan'
            ? `rgba(92, 225, 230, ${edgeFade})`
            : `rgba(242, 190, 146, ${edgeFade * 0.85})`;
        sCtx.lineWidth = 0.9;
        sCtx.stroke();
      }

      sCtx.restore();
    }

    // 3. Micro-sparks
    for (let i = sparks.length - 1; i >= 0; i--) {
      const sp = sparks[i];
      sp.vx *= Math.pow(0.28, dt);
      sp.vy *= Math.pow(0.28, dt);
      sp.vy += 65 * dt;
      sp.x += sp.vx * dt;
      sp.y += sp.vy * dt;
      sp.life -= sp.decay * dt;

      if (sp.life <= 0) {
        sparks.splice(i, 1);
        continue;
      }

      sCtx.save();
      sCtx.globalAlpha = Math.max(0, sp.life);
      sCtx.fillStyle = sp.color;
      sCtx.shadowColor = sp.color;
      sCtx.shadowBlur = 10;
      sCtx.beginPath();
      sCtx.arc(sp.x, sp.y, sp.size * sp.life, 0, Math.PI * 2);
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

      const baseLens = Math.min(canvasW, canvasH) * 0.27;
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
            lensRadius * 0.18,
            activeX,
            activeY,
            lensRadius
          );
          gMain.addColorStop(0, 'rgba(255,255,255,1)');
          gMain.addColorStop(0.48, 'rgba(255,255,255,0.92)');
          gMain.addColorStop(0.76, 'rgba(255,255,255,0.34)');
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
      // Shatter / Reassemble physics pass
      renderShatter(dt);
    }

    requestAnimationFrame(render);
  }
})();
