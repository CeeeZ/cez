(() => {
  const hero = document.getElementById('hero');
  const canvas = document.getElementById('morphCanvas');
  const ctx = canvas.getContext('2d', { alpha: true });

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
  const modeButtons = Array.from(document.querySelectorAll('.mode-btn'));

  const menuToggle = document.getElementById('menuToggle');
  const mobileDrawer = document.getElementById('mobileDrawer');
  const manifestBtn = document.getElementById('manifestBtn');
  const accessBtn = document.getElementById('accessBtn');
  const exploreBtn = document.getElementById('exploreBtn');
  const manifestModal = document.getElementById('manifestModal');
  const modalClose = document.getElementById('modalClose');
  const modalAction = document.getElementById('modalAction');

  // Offscreen buffer for compositing masked human layer cleanly
  const humanLayer = document.createElement('canvas');
  const humanCtx = humanLayer.getContext('2d', { alpha: true });

  // Offscreen mask buffer for feathered organic blobs / curtain
  const maskCanvas = document.createElement('canvas');
  const maskCtx = maskCanvas.getContext('2d', { alpha: true });

  const robotImg = new Image();
  const humanImg = new Image();
  let imagesReady = 0;

  let canvasW = 0;
  let canvasH = 0;
  let dpr = Math.min(window.devicePixelRatio || 1, 2);

  // Interactive State
  let mode = 'lens'; // 'lens' | 'split' | 'full'
  let pointerInside = false;
  let pointerOnFigure = false;
  let isPressed = false;
  let hasUserInteracted = false;

  // Screen-space pointer targets (px) and smoothed current values
  const pointer = {
    tx: window.innerWidth * 0.5,
    ty: window.innerHeight * 0.45,
    x: window.innerWidth * 0.5,
    y: window.innerHeight * 0.45,
    vx: 0,
    vy: 0,
  };

  // Organic fluid trail of reveal points inside canvas coordinate space
  const trail = [];
  const MAX_TRAIL = 14;

  // Continuous morph animation parameters
  let lensRadius = 0;
  let targetLensRadius = 0;
  let fullMorphProgress = 0; // 0 = robot, 1 = human
  let targetFullMorph = 0;
  let splitRatio = 0.5;
  let targetSplitRatio = 0.5;
  let ambientPhase = 0;

  // Load both matched cutouts
  function onImageLoad() {
    imagesReady += 1;
    if (imagesReady === 2) {
      resizeCanvas();
      canvas.classList.add('is-ready');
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
  }

  window.addEventListener('resize', resizeCanvas);

  // Pointer & Touch Tracking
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
    cursorReticle.classList.toggle('is-on-figure', pointerOnFigure && mode === 'lens');
  }

  hero.addEventListener('pointermove', (e) => {
    updatePointer(e.clientX, e.clientY);
  });

  hero.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button, a, .telemetry-card, .navbar, .modal-panel')) return;
    isPressed = true;
    updatePointer(e.clientX, e.clientY);
    cursorReticle.classList.add('is-pressed');
  });

  window.addEventListener('pointerup', () => {
    isPressed = false;
    cursorReticle.classList.remove('is-pressed');
  });

  hero.addEventListener('pointerleave', () => {
    pointerInside = false;
    pointerOnFigure = false;
    isPressed = false;
    cursorReticle.classList.remove('is-visible', 'is-on-figure', 'is-pressed');
  });

  // Mode Switching
  const modeHints = {
    lens: 'Najedź na postać · przytrzymaj kliknięcie, by odsłonić w pełni',
    split: 'Przesuwaj kursor w poziomie, aby płynnie rozdzielać dwa światy',
    full: 'Płynna transformacja całej postaci · kliknij tryb, by wrócić',
  };

  modeButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      mode = btn.dataset.mode;
      modeButtons.forEach((b) => {
        const active = b === btn;
        b.classList.toggle('is-active', active);
        b.setAttribute('aria-selected', String(active));
      });
      telemetryHint.textContent = modeHints[mode];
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

  // Manifest Modal & Interactive Demo Buttons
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

  // Explore button triggers a smooth cinematic full-body reveal wave
  exploreBtn.addEventListener('click', () => {
    const fullBtn = modeButtons.find((b) => b.dataset.mode === 'full');
    const lensBtn = modeButtons.find((b) => b.dataset.mode === 'lens');
    if (mode === 'full') {
      lensBtn.click();
    } else {
      fullBtn.click();
    }
  });

  // Nav link active highlight (purely interactive header preview)
  document.querySelectorAll('.nav-link').forEach((link) => {
    link.addEventListener('click', (e) => {
      e.preventDefault();
      document.querySelectorAll('.nav-link').forEach((l) => l.classList.remove('is-active'));
      link.classList.add('is-active');
    });
  });

  // Main 60fps Fluid Render Loop
  function render(now) {
    ambientPhase = now * 0.001;

    // Smooth pointer physics (silky inertia)
    const prevX = pointer.x;
    const prevY = pointer.y;
    pointer.x += (pointer.tx - pointer.x) * 0.14;
    pointer.y += (pointer.ty - pointer.y) * 0.14;
    pointer.vx = pointer.x - prevX;
    pointer.vy = pointer.y - prevY;
    const speed = Math.hypot(pointer.vx, pointer.vy);

    // Update custom reticle position
    cursorReticle.style.transform = `translate3d(${pointer.x}px, ${pointer.y}px, 0)`;

    // Subtle 3D editorial parallax on headline & figure
    const heroRect = hero.getBoundingClientRect();
    const relX = ((pointer.x - heroRect.left) / Math.max(1, heroRect.width) - 0.5) * 2;
    const relY = ((pointer.y - heroRect.top) / Math.max(1, heroRect.height) - 0.5) * 2;

    const headShiftX = -relX * 14;
    const headShiftY = -relY * 8;
    const figShiftX = relX * 9;
    const figShiftY = relY * 4;

    headlineBack.style.transform = `translate3d(${headShiftX}px, calc(-50% + ${headShiftY}px), 0)`;
    headlineFront.style.transform = `translate3d(${headShiftX}px, calc(-50% + ${headShiftY}px), 0)`;
    figureStage.style.transform = `translate3d(calc(-50% + ${figShiftX}px), ${figShiftY}px, 0)`;

    glowCyan.style.transform = `translate3d(${relX * 26}px, ${relY * 18}px, 0)`;
    glowWarm.style.transform = `translate3d(${-relX * 32}px, ${-relY * 22}px, 0)`;

    // Convert current smoothed pointer to canvas coordinates
    const figRect = canvas.getBoundingClientRect();
    const cx = ((pointer.x - figRect.left) / Math.max(1, figRect.width)) * canvasW;
    const cy = ((pointer.y - figRect.top) / Math.max(1, figRect.height)) * canvasH;

    // Determine target reveal intensity & organic lens radius
    const baseLens = Math.min(canvasW, canvasH) * 0.27;
    if (mode === 'lens') {
      if (isPressed) {
        targetLensRadius = Math.max(canvasW, canvasH) * 1.15;
      } else if (pointerOnFigure) {
        // Gentle velocity expansion + organic breathing
        const breathe = Math.sin(ambientPhase * 2.4) * (baseLens * 0.045);
        const velBoost = Math.min(baseLens * 0.22, speed * dpr * 1.4);
        targetLensRadius = baseLens + breathe + velBoost;
      } else if (!hasUserInteracted) {
        // Gentle inviting ambient scan across the face on first load before pointer moves
        targetLensRadius = baseLens * 0.72;
      } else {
        targetLensRadius = 0;
      }
    } else {
      targetLensRadius = 0;
    }

    const radiusEase = isPressed ? 0.08 : 0.12;
    lensRadius += (targetLensRadius - lensRadius) * radiusEase;

    // Full morph interpolation
    const desiredFull = mode === 'full' ? 1 : isPressed && mode === 'lens' ? 0.92 : 0;
    fullMorphProgress += (desiredFull - fullMorphProgress) * 0.065;

    // Split curtain interpolation
    splitRatio += (targetSplitRatio - splitRatio) * 0.12;

    // Maintain organic fluid trail in lens mode
    if (mode === 'lens' && (pointerOnFigure || isPressed)) {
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

    // Age & decay fluid trail blobs smoothly
    for (let i = trail.length - 1; i >= 0; i--) {
      trail[i].life -= pointerOnFigure ? 0.032 : 0.055;
      trail[i].r *= 0.988;
      if (trail[i].life <= 0.01) {
        trail.splice(i, 1);
      }
    }

    // ============================================
    // COMPOSITE ROBOT BASE + SMOOTHLY MASKED HUMAN
    // ============================================
    ctx.clearRect(0, 0, canvasW, canvasH);

    // 1. Base layer: Robot
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.drawImage(robotImg, 0, 0, canvasW, canvasH);

    // 2. Build feathered alpha mask on maskCanvas
    maskCtx.clearRect(0, 0, canvasW, canvasH);
    let telemetryMorph = 0;

    if (mode === 'lens') {
      // Primary cursor lens (or gentle ambient demo wave before user interacts)
      let activeX = cx;
      let activeY = cy;
      if (!hasUserInteracted) {
        activeX = canvasW * (0.5 + Math.sin(ambientPhase * 0.65) * 0.17);
        activeY = canvasH * (0.37 + Math.cos(ambientPhase * 0.9) * 0.07);
      }

      // Draw fluid wake trail first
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

      // Draw main soft feathered lens under cursor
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

      // Also blend full reveal when user holds mouse button down
      if (fullMorphProgress > 0.01) {
        maskCtx.fillStyle = `rgba(255,255,255,${fullMorphProgress})`;
        maskCtx.fillRect(0, 0, canvasW, canvasH);
      }

      if (isPressed) {
        telemetryMorph = Math.round(Math.min(100, 40 + fullMorphProgress * 65));
      } else if (pointerOnFigure) {
        // Compute proximity to center face/torso for reactive telemetry readout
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

    // 3. Mask the Human cutout on humanLayer using destination-in
    humanCtx.clearRect(0, 0, canvasW, canvasH);
    humanCtx.globalCompositeOperation = 'source-over';
    humanCtx.drawImage(humanImg, 0, 0, canvasW, canvasH);
    humanCtx.globalCompositeOperation = 'destination-in';
    humanCtx.drawImage(maskCanvas, 0, 0);

    // 4. Composite masked Human seamlessly over Robot
    ctx.globalCompositeOperation = 'source-over';
    ctx.drawImage(humanLayer, 0, 0);

    // 5. Subtle iridescent bioluminescent transition sheen along active lens edge
    if (mode === 'lens' && lensRadius > 8 && !isPressed) {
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

    // 6. Reactive telemetry bar & warm/cool ambient lighting balance
    morphPercent.textContent = `${telemetryMorph}%`;
    morphFill.style.width = `${telemetryMorph}%`;

    const warmOpacity = 0.35 + (telemetryMorph / 100) * 0.55;
    glowWarm.style.opacity = warmOpacity.toFixed(2);
    figureAura.style.opacity = (0.75 + (telemetryMorph / 100) * 0.25).toFixed(2);

    requestAnimationFrame(render);
  }
})();
