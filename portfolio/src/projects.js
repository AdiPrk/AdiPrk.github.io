// ===============================
// PROJECTS.JS (page-projects ONLY)
// ===============================

(() => {
  const canvas = document.getElementById("bg-canvas");
  if (!canvas) return;

  const THREE = window.THREE;
  if (!THREE) {
    console.warn("[projects.js] THREE not found. Ensure three.min.js loads before projects.js");
    return;
  }

  const isIOS =
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

  // -------------------------------
  // Config
  // -------------------------------
  const CONFIG = {
    DENSITY_DIVISOR: 500,
    MIN_PARTICLES: 1000,
    MAX_PARTICLES: 4000,

    DEPTH: 800,

    // Pattern displacement magnitude (px in world-space)
    DISP_PX: 26,
    DISP_PX_NEAR: 34,

    // Global rotation
    ROT_SPEED: 0.035,
    ROT_WOBBLE: 0.25,

    // Visual
    MIN_POINT_PX: 0.9,
    BASE_ALPHA: 0.16,
    Z_ALPHA_VARIATION: 0.22,
    Z_SIZE_VARIATION: 0.26,
    BLENDING: "additive",

    // Mouse (SCREEN SPACE target + lerp)
    MOUSE_RADIUS_PX: 180,
    MOUSE_PUSH_PX: 60,
    MOUSE_PUSH_TANGENTIAL: 0.14,
    MOUSE_FOLLOW_SPEED: 20.0,
    MOUSE_RETURN_SPEED: 14.0,

    // Single pattern selection (0..6), and tuning
    PATTERN_ID: 2,
    PATTERN_SEED: 1337,
  };

  const prefersReducedMotion =
    window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false;

  if (prefersReducedMotion) {
    CONFIG.MOUSE_PUSH_PX *= 0.55;
    CONFIG.MOUSE_FOLLOW_SPEED *= 0.65;
    CONFIG.MOUSE_RETURN_SPEED *= 0.75;
  }

  // -------------------------------
  // Helpers
  // -------------------------------
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const TAU = Math.PI * 2;
  const lerpFactor = (speedPerSec, dt) => 1.0 - Math.exp(-speedPerSec * dt);

  // Fast trig LUT
  const SIN_LUT_BITS = 12;
  const SIN_LUT_SIZE = 1 << SIN_LUT_BITS;
  const SIN_LUT_MASK = SIN_LUT_SIZE - 1;
  const SIN_LUT = new Float32Array(SIN_LUT_SIZE);
  for (let i = 0; i < SIN_LUT_SIZE; i++) SIN_LUT[i] = Math.sin((i / SIN_LUT_SIZE) * TAU);

  function fastSin(x) {
    x %= TAU;
    if (x < 0) x += TAU;
    const f = x * (SIN_LUT_SIZE / TAU);
    const i0 = f | 0;
    const t = f - i0;
    const i1 = (i0 + 1) & SIN_LUT_MASK;
    return SIN_LUT[i0 & SIN_LUT_MASK] * (1 - t) + SIN_LUT[i1] * t;
  }
  const fastCos = (x) => fastSin(x + Math.PI * 0.5);

  function makeRNG(seed) {
    let s = seed >>> 0;
    return () => {
      s ^= s << 13;
      s ^= s >>> 17;
      s ^= s << 5;
      return (s >>> 0) / 4294967296;
    };
  }

  function hash32(a, b, c) {
    let x = (a * 73856093) ^ (b * 19349663) ^ (c * 83492791);
    x >>>= 0;
    x = (x ^ (x >>> 16)) >>> 0;
    x = (x * 2246822507) >>> 0;
    x = (x ^ (x >>> 13)) >>> 0;
    x = (x * 3266489909) >>> 0;
    x = (x ^ (x >>> 16)) >>> 0;
    return x >>> 0;
  }

  // -------------------------------
  // No-allocation math helpers
  // -------------------------------
  function rotate2Out(x, y, ang, out, o = 0) {
    const c = fastCos(ang);
    const s = fastSin(ang);
    out[o + 0] = x * c - y * s;
    out[o + 1] = x * s + y * c;
  }

  function evalPatternOut(x, y, t, p, out) {
    const a = fastSin((x * p.freq + y * (p.freq * 0.77) + t * p.speed) * TAU);
    const b = fastSin((x * p.freq2 - y * (p.freq2 * 0.91) - t * p.speed2) * TAU);
    const c = fastCos((x * (p.freq * 0.63) + y * (p.freq2 * 0.58) + t * (p.speed * 0.7)) * TAU);

    const dx = a * 0.14 + c * 0.09;
    const dy = b * 0.14 - c * 0.09;

    const band = clamp(0.5 + 0.5 * (a * 0.45 + b * 0.45 + c * 0.3), 0, 1);
    const s0 = clamp(0.5 + 0.5 * a, 0, 1);
    const s1 = clamp(0.5 + 0.5 * b, 0, 1);

    out[0] = dx * p.amp;
    out[1] = dy * p.amp2;
    out[2] = band;
    out[3] = s0;
    out[4] = s1;
  }

  function evalSingleOut(nx, ny, t, out5, tmp4) {
    const p = patternParams;

    rotate2Out(nx, ny, p.rot0, tmp4, 0);
    rotate2Out(nx, ny, p.rot1, tmp4, 2);

    const x = lerp(tmp4[0], tmp4[2], 0.42);
    const y = lerp(tmp4[1], tmp4[3], 0.42);

    evalPatternOut(x, y, t, p, out5);
  }

  function projectToScreenOut(x, y, z, out3) {
    const distToCam = Math.max(1e-3, camDist - z);
    const persp = pointScale / distToCam;
    out3[0] = camCenterX + (x - camCenterX) * persp;
    out3[1] = camCenterY + (y - camCenterY) * persp;
    out3[2] = persp;
  }

  function paletteOut(h, band, s0, s1, out3) {
    const t = clamp((h - 0.45) / 0.22, 0, 1);

    const bright = 0.68 + 0.58 * band;
    const modR = 0.9 + 0.14 * (s0 - 0.5);
    const modG = 0.9 + 0.14 * (s1 - 0.5);

    out3[0] = clamp(lerp(0.56, 0.97, t) * bright * modR, 0, 1);
    out3[1] = clamp(lerp(0.93, 0.56, t) * bright * modG, 0, 1);
    out3[2] = clamp(lerp(1.0, 1.0, t) * (0.9 + 0.14 * bright), 0, 1);
  }

  // -------------------------------
  // THREE.js state
  // -------------------------------
  let renderer, camera, scene, geom, mat, points;
  let positions, colors, sizes;

  let particleCount = 0;

  // =======================================================
  // Debug HUD
  // =======================================================
  const DBG = {
    root: null,
    fpsEl: null,
    msEl: null,
    particlesEl: null,
    dprEl: null,

    acc: 0,
    frames: 0,
    fpsSmooth: 0,
    msSmooth: 0,
    updateEvery: 0.25,
  };

  function setupDebugHUD() {
    DBG.root = document.getElementById("debug-hud");
    if (!DBG.root) return;

    DBG.fpsEl = document.getElementById("dbg-fps");
    DBG.msEl = document.getElementById("dbg-ms");
    DBG.particlesEl = document.getElementById("dbg-particles");
    DBG.dprEl = document.getElementById("dbg-dpr");

    if (DBG.particlesEl) DBG.particlesEl.textContent = `${particleCount.toLocaleString()}`;
    if (DBG.dprEl) DBG.dprEl.textContent = `${(renderer ? renderer.getPixelRatio() : (window.devicePixelRatio || 1)).toFixed(2)}`;
  }

  function updateDebugHUD(dt, particleCount) {
    if (!DBG.root) return;

    DBG.acc += dt;
    DBG.frames++;

    const ms = dt * 1000;
    DBG.msSmooth = DBG.msSmooth ? (DBG.msSmooth * 0.9 + ms * 0.1) : ms;

    if (DBG.acc >= DBG.updateEvery) {
      const fps = DBG.frames / DBG.acc;
      DBG.fpsSmooth = DBG.fpsSmooth ? (DBG.fpsSmooth * 0.85 + fps * 0.15) : fps;

      if (DBG.fpsEl) DBG.fpsEl.textContent = `${DBG.fpsSmooth.toFixed(1)}`;
      if (DBG.msEl) DBG.msEl.textContent = `${DBG.msSmooth.toFixed(1)} ms`;
      if (DBG.particlesEl) DBG.particlesEl.textContent = `${particleCount.toLocaleString()}`;

      DBG.frames = 0;
      DBG.acc = 0;
    }
  }

  // base uniform grid (world space pixels, y = screen-down)
  let baseX = new Float32Array(0);
  let baseY = new Float32Array(0);
  let baseZ = new Float32Array(0);
  let pSize = new Float32Array(0);
  let pSeed = new Float32Array(0);
  let pHue = new Float32Array(0);

  // mouse offsets stored in WORLD space pixels
  let mOX = new Float32Array(0);
  let mOY = new Float32Array(0);

  // cached camera constants for projection math
  let camCenterX = 0;
  let camCenterY = 0;
  let camDist = 1;
  let pointScale = 1;

  // reusable temporaries (avoid allocations in the hot loop)
  const tmpRot = new Float32Array(4);
  const tmpEval = new Float32Array(5);
  const tmpProj = new Float32Array(3);
  const tmpRGB = new Float32Array(3);

  function setupCanvasStyleFallback() {
    const cs = getComputedStyle(canvas);
    const w = parseFloat(cs.width);
    const h = parseFloat(cs.height);
    if (w && h) return;

    canvas.style.position = "fixed";
    canvas.style.inset = "0";
    canvas.style.width = "100%";
    canvas.style.height = "100%";
    canvas.style.display = "block";
    canvas.style.pointerEvents = "none";
    canvas.style.zIndex = "-1";
  }

  function setupThree() {
    setupCanvasStyleFallback();

    renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      alpha: true,
      powerPreference: "high-performance",
    });

    const DPR_CAP = isIOS ? 1.0 : 2.0;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, DPR_CAP));
    renderer.setClearAlpha(0);

    camera = new THREE.PerspectiveCamera(54, 1, 0.1, 14000);
    scene = new THREE.Scene();
  }

  function buildPoints() {
    if (points) scene.remove(points);
    if (geom) geom.dispose();
    if (mat) mat.dispose();

    geom = new THREE.BufferGeometry();

    positions = new Float32Array(particleCount * 3);
    colors = new Float32Array(particleCount * 4);
    sizes = new Float32Array(particleCount);

    const posAttr = new THREE.BufferAttribute(positions, 3);
    const colAttr = new THREE.BufferAttribute(colors, 4);
    const sizAttr = new THREE.BufferAttribute(sizes, 1);

    posAttr.setUsage(THREE.DynamicDrawUsage);
    colAttr.setUsage(THREE.DynamicDrawUsage);
    sizAttr.setUsage(THREE.DynamicDrawUsage);

    geom.setAttribute("position", posAttr);
    geom.setAttribute("color", colAttr);
    geom.setAttribute("size", sizAttr);

    const vertexShader = `
      attribute float size;
      attribute vec4 color;

      varying vec4 vColor;
      varying float vDepth01;

      uniform float uPixelRatio;
      uniform float uDepth;
      uniform float uPointScale;
      uniform float uMinDist;
      uniform float uMinPointPx;
      uniform float uMaxPointPx;

      void main() {
        vColor = color;
        vDepth01 = (position.z / uDepth) * 0.5 + 0.5;

        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;

        float dist = max(uMinDist, -mv.z);
        float persp = uPointScale / dist;

        float px = size * 2.05 * uPixelRatio * persp;
        float minPx = uMinPointPx * uPixelRatio;
        float maxPx = uMaxPointPx * uPixelRatio;

        gl_PointSize = clamp(px, minPx, maxPx);
      }
    `;

    const fragmentShaderFull = `
      varying vec4 vColor;
      varying float vDepth01;
      uniform float uDepthAlpha;

      void main() {
        vec2 p = gl_PointCoord - vec2(0.5);
        float r2 = dot(p,p);

        float core = smoothstep(0.12, 0.0, r2);
        float mid  = smoothstep(0.34, 0.0, r2) * 0.58;
        float halo = smoothstep(0.98, 0.0, r2) * 0.16;
        float mask = clamp(core + mid + halo, 0.0, 1.0);

        float depthFade = mix(1.0 - uDepthAlpha, 1.0 + uDepthAlpha, vDepth01);

        vec3 rgb = pow(vColor.rgb, vec3(0.93));
        gl_FragColor = vec4(rgb, vColor.a * mask * depthFade);
      }
    `;

    const fragmentShaderIOS = `
      varying vec4 vColor;
      varying float vDepth01;
      uniform float uDepthAlpha;

      void main() {
        vec2 p = gl_PointCoord - vec2(0.5);
        float r2 = dot(p,p);

        float mask = smoothstep(0.25, 0.0, r2);
        float depthFade = mix(1.0 - uDepthAlpha, 1.0 + uDepthAlpha, vDepth01);

        gl_FragColor = vec4(vColor.rgb, vColor.a * mask * depthFade);
      }
    `;

    mat = new THREE.ShaderMaterial({
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: CONFIG.BLENDING === "normal" ? THREE.NormalBlending : THREE.AdditiveBlending,
      vertexShader,
      fragmentShader: isIOS ? fragmentShaderIOS : fragmentShaderFull,
      uniforms: {
        uPixelRatio: { value: renderer.getPixelRatio() },
        uDepth: { value: CONFIG.DEPTH },
        uDepthAlpha: { value: CONFIG.Z_ALPHA_VARIATION },
        uPointScale: { value: 1.0 },
        uMinDist: { value: 240.0 },
        uMinPointPx: { value: CONFIG.MIN_POINT_PX },
        uMaxPointPx: { value: isIOS ? 28.0 : 64.0 },
      },
    });

    points = new THREE.Points(geom, mat);
    scene.add(points);
  }

  function syncCameraToPixels() {
    const w = window.innerWidth;
    const h = window.innerHeight;

    camera.aspect = w / h;

    const fovRad = (camera.fov * Math.PI) / 180;
    const dist = (h * 0.5) / Math.tan(fovRad * 0.5);

    camera.position.set(w * 0.5, -h * 0.5, dist);
    camera.lookAt(w * 0.5, -h * 0.5, 0);
    camera.updateProjectionMatrix();

    pointScale = (h * 0.5) / Math.tan(fovRad * 0.5);
    camDist = dist;
    camCenterX = w * 0.5;
    camCenterY = h * 0.5;

    if (mat) mat.uniforms.uPointScale.value = pointScale;
  }

  function resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;

    renderer.setSize(w, h, true);
    syncCameraToPixels();

    if (mat) {
      mat.uniforms.uPixelRatio.value = renderer.getPixelRatio();
      mat.uniforms.uDepth.value = CONFIG.DEPTH;
      mat.uniforms.uDepthAlpha.value = CONFIG.Z_ALPHA_VARIATION;
      mat.uniforms.uMinPointPx.value = CONFIG.MIN_POINT_PX;
      mat.uniforms.uMaxPointPx.value = isIOS ? 28.0 : 64.0;
    }

    if (DBG.dprEl) DBG.dprEl.textContent = `${renderer.getPixelRatio().toFixed(2)}`;
  }

  // -------------------------------
  // Particles init: jittered grid
  // -------------------------------
  function computeParticleCount() {
    const w = window.innerWidth;
    const h = window.innerHeight;

    const dpr = renderer ? renderer.getPixelRatio() : (window.devicePixelRatio || 1);
    const dprScale = 1 / (dpr * dpr);

    let n = Math.floor((w * h) / CONFIG.DENSITY_DIVISOR * dprScale);

    if (isIOS) n = Math.floor(n * 0.75);

    return clamp(n, CONFIG.MIN_PARTICLES, CONFIG.MAX_PARTICLES);
  }

  function initParticles() {
    const w = window.innerWidth;
    const h = window.innerHeight;

    const target = computeParticleCount();
    const aspect = w / Math.max(1, h);

    let cols = Math.floor(Math.sqrt(target * aspect));
    cols = clamp(cols, 40, 1400) | 0;

    let rows = Math.floor(target / Math.max(1, cols));
    rows = Math.max(1, rows) | 0;

    particleCount = cols * rows;

    baseX = new Float32Array(particleCount);
    baseY = new Float32Array(particleCount);
    baseZ = new Float32Array(particleCount);
    pSize = new Float32Array(particleCount);
    pSeed = new Float32Array(particleCount);
    pHue = new Float32Array(particleCount);

    mOX = new Float32Array(particleCount);
    mOY = new Float32Array(particleCount);

    const depth = CONFIG.DEPTH;

    const seed = hash32(w | 0, h | 0, (Date.now() / 1000) | 0);
    const rng = makeRNG(seed);

    const cellW = w / cols;
    const cellH = h / rows;

    let idx = 0;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const jx = (rng() - 0.5) * cellW * 0.55;
        const jy = (rng() - 0.5) * cellH * 0.55;

        baseX[idx] = (c + 0.5) * cellW + jx;
        baseY[idx] = (r + 0.5) * cellH + jy;
        baseZ[idx] = (rng() * 2 - 1) * depth;

        const s = rng();
        pSeed[idx] = s;
        pSize[idx] = 0.55 + Math.pow(s, 1.6) * 1.15 + (s > 0.992 ? 1.1 : 0.0);
        pHue[idx] = 0.52 + (s - 0.5) * 0.12;

        mOX[idx] = 0;
        mOY[idx] = 0;

        idx++;
      }
    }

    buildPoints();
    syncCameraToPixels();

    if (DBG.particlesEl) DBG.particlesEl.textContent = `${particleCount.toLocaleString()}`;
  }

  // -------------------------------
  // Single pattern (cleaned)
  // -------------------------------
  const PATTERN_COUNT = 7;

  function makePatternParams() {
    const w = window.innerWidth | 0;
    const h = window.innerHeight | 0;
    const seed = hash32(w || 1, h || 1, (CONFIG.PATTERN_SEED | 0) || 1);
    const rng = makeRNG(seed);

    return {
      rot0: (rng() * 2 - 1) * Math.PI,
      rot1: (rng() * 2 - 1) * Math.PI,
      freq: 1.4 + rng() * 2.6,
      freq2: 1.4 + rng() * 2.9,
      speed: 0.06 + rng() * 0.18,
      speed2: 0.05 + rng() * 0.2,
      amp: 0.45 + rng() * 0.85,
      amp2: 0.35 + rng() * 0.95,
    };
  }

  let patternParams = makePatternParams();

  // -------------------------------
  // Mouse input (SCREEN coordinates)
  // -------------------------------
  const mouse = { x: 0, y: 0, has: false };

  window.addEventListener(
    "pointermove",
    (e) => {
      mouse.x = e.clientX;
      mouse.y = e.clientY;
      mouse.has = true;
    },
    { passive: true }
  );
  window.addEventListener("pointerleave", () => (mouse.has = false), { passive: true });

  // -------------------------------
  // Animation
  // -------------------------------
  let lastTime = 0;
  let running = true;

  function animate(ts) {
    if (!running) return;

    if (!lastTime) lastTime = ts;
    let dt = (ts - lastTime) / 1000;
    lastTime = ts;
    dt = Math.min(dt, 0.05);

    updateDebugHUD(dt, particleCount);

    const w = window.innerWidth;
    const h = window.innerHeight;

    const invW = 1 / Math.max(1, w);
    const invH = 1 / Math.max(1, h);

    const depth = CONFIG.DEPTH;
    const invDepth = 1 / depth;

    const time = ts / 1000;

    const rot = time * CONFIG.ROT_SPEED + CONFIG.ROT_WOBBLE * fastSin(time * 0.12);

    const dispBase = prefersReducedMotion ? CONFIG.DISP_PX * 0.55 : CONFIG.DISP_PX;
    const dispNear = prefersReducedMotion ? CONFIG.DISP_PX_NEAR * 0.55 : CONFIG.DISP_PX_NEAR;

    const baseA = prefersReducedMotion ? CONFIG.BASE_ALPHA * 0.7 : CONFIG.BASE_ALPHA;
    const depthAlphaVar = CONFIG.Z_ALPHA_VARIATION;

    const tFollow = lerpFactor(CONFIG.MOUSE_FOLLOW_SPEED, dt);
    const tReturn = lerpFactor(CONFIG.MOUSE_RETURN_SPEED, dt);

    const mouseHas = mouse.has;
    const mx = mouse.x;
    const my = mouse.y;

    const R = CONFIG.MOUSE_RADIUS_PX;
    const R2 = R * R;
    const pushMaxScreen = CONFIG.MOUSE_PUSH_PX;
    const swirlK = CONFIG.MOUSE_PUSH_TANGENTIAL;

    for (let i = 0; i < particleCount; i++) {
      const bx = baseX[i];
      const by = baseY[i];
      let z = baseZ[i];

      const nx0 = (bx * invW) * 2 - 1;
      const ny0 = (by * invH) * 2 - 1;

      rotate2Out(nx0, ny0, rot, tmpRot, 0);
      evalSingleOut(tmpRot[0], tmpRot[1], time, tmpEval, tmpRot);

      const dxN = tmpEval[0];
      const dyN = tmpEval[1];
      const band = tmpEval[2];
      const s0 = tmpEval[3];
      const s1 = tmpEval[4];

      const seed = pSeed[i];
      z += (seed - 0.5) * 18.0 * fastSin(time * 0.25 + seed * 6.0);

      const z01 = (z * invDepth) * 0.5 + 0.5;

      const ampPx = lerp(dispBase, dispNear, 1.0 - z01);
      const basePathX = bx + dxN * ampPx;
      const basePathY = by + dyN * ampPx;

      const worldX = basePathX + mOX[i];
      const worldY = basePathY + mOY[i];
      projectToScreenOut(worldX, worldY, z, tmpProj);

      const sx = tmpProj[0];
      const sy = tmpProj[1];
      const persp = tmpProj[2];

      let targetOX = 0;
      let targetOY = 0;

      if (mouseHas) {
        const dxm = sx - mx;
        const dym = sy - my;
        const d2 = dxm * dxm + dym * dym;

        if (d2 < R2) {
          const d = Math.sqrt(d2) + 1e-6;
          const ux = dxm / d;
          const uy = dym / d;

          const f = 1.0 - d / R;
          const fall = f * f * (3 - 2 * f);

          const pushS = pushMaxScreen * fall;

          let offSX = ux * pushS;
          let offSY = uy * pushS;

          if (swirlK) {
            offSX += -uy * (pushS * swirlK);
            offSY += ux * (pushS * swirlK);
          }

          const invPersp = 1.0 / Math.max(1e-6, persp);
          targetOX = offSX * invPersp;
          targetOY = offSY * invPersp;
        }
      }

      const hasTarget = targetOX !== 0 || targetOY !== 0;
      const t = mouseHas && hasTarget ? tFollow : tReturn;

      mOX[i] = lerp(mOX[i], mouseHas && hasTarget ? targetOX : 0, t);
      mOY[i] = lerp(mOY[i], mouseHas && hasTarget ? targetOY : 0, t);

      const x = basePathX + mOX[i];
      const y = basePathY + mOY[i];

      const i3 = i * 3;
      positions[i3 + 0] = x;
      positions[i3 + 1] = -y;
      positions[i3 + 2] = z;

      paletteOut(pHue[i], band, s0, s1, tmpRGB);
      const rr = tmpRGB[0];
      const gg = tmpRGB[1];
      const bb = tmpRGB[2];

      const depthFade = lerp(1.0 - depthAlphaVar, 1.0 + depthAlphaVar, z01);
      const sparkle = 0.86 + 0.22 * (0.5 + 0.5 * fastSin(time * 0.3 + seed * 10.0));

      const i4 = i * 4;
      colors[i4 + 0] = rr;
      colors[i4 + 1] = gg;
      colors[i4 + 2] = bb;
      colors[i4 + 3] = clamp(baseA * depthFade * sparkle, 0, 1);

      const depthSize = lerp(1.0 - CONFIG.Z_SIZE_VARIATION, 1.0 + CONFIG.Z_SIZE_VARIATION, z01);
      const bandSize = 0.92 + 0.45 * band;
      sizes[i] = pSize[i] * depthSize * bandSize;
    }

    geom.attributes.position.needsUpdate = true;
    geom.attributes.color.needsUpdate = true;
    geom.attributes.size.needsUpdate = true;

    renderer.render(scene, camera);
    requestAnimationFrame(animate);
  }

  document.addEventListener("visibilitychange", () => {
    running = !document.hidden;
    if (running) {
      lastTime = 0;
      requestAnimationFrame(animate);
    }
  });

  window.addEventListener(
    "resize",
    () => {
      resize();
      patternParams = makePatternParams();
      initParticles();
      lastTime = 0;
    },
    { passive: true }
  );

  // -------------------------------
  // Start (deduped)
  // -------------------------------
  setupThree();
  resize();
  initParticles();
  setupDebugHUD();
  requestAnimationFrame(animate);
})();

function setDebugHUDVisible(on) {
  const el = document.getElementById("debug-hud");
  if (!el) return;
  el.style.display = on ? "block" : "none";
}

setDebugHUDVisible(true);

window.addEventListener("keydown", (e) => {
  const k = e.key.toLowerCase();
  if (k === "`") {
    const el = document.getElementById("debug-hud");
    if (el) el.style.display = (el.style.display === "none") ? "block" : "none";
  }
});