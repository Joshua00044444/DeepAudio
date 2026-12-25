/**
 * DeepAudio Rain Scene — v3.14 真实雨窗
 *
 * 远景层：当前专辑封面（/api/cover 同源代理）放大 + 高斯模糊 + 压暗 + 城市夜景 bokeh
 * 物理层：raindrop-fx（WebGL2）水珠挂壁 → 积聚 → 滑落 → 水痕 → 吞并；切歌双实例 2s 交叉淡入
 * 降级：prefers-reduced-motion / WebGL2 不可用 → 静态模糊封面 canvas + CSS 雨丝
 * 性能：DPR ≤ 1.5；document.hidden 停渲染；连续低帧率自动降低雨滴密度
 */
const RAIN_LEVELS = [
  { label: '细雨', spawnInterval: [0.3, 0.62], spawnSize: [50, 96], spawnLimit: 600, slipRate: 0.26, dropletsPerSeconds: 160, motionInterval: [0.2, 0.5] },
  { label: '中雨', spawnInterval: [0.09, 0.2], spawnSize: [58, 118], spawnLimit: 1100, slipRate: 0.46, dropletsPerSeconds: 380, motionInterval: [0.1, 0.34] },
  { label: '大雨', spawnInterval: [0.035, 0.085], spawnSize: [66, 144], spawnLimit: 1700, slipRate: 0.72, dropletsPerSeconds: 760, motionInterval: [0.05, 0.18] },
];
const DPR_MAX = 1.25; // 雨窗 WebGL 体积大：高 DPI 上限 1.25，兼顾清晰度与切台启动速度

function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
function hashStr(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < String(str).length; i++) { h ^= String(str).charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export async function create(api) {
  const { layer } = api;
  const root = document.createElement('div');
  root.className = 'rain-scene';
  root.innerHTML = `
    <div class="rain-fallback" hidden>
      <div class="rain-fallback-layers"></div>
      <div class="rain-streaks" aria-hidden="true"></div>
    </div>
    <div class="rain-gl-stack"></div>
    <div class="rain-lightning" aria-hidden="true"></div>
  `;
  layer.appendChild(root);
  const fallbackEl = root.querySelector('.rain-fallback');
  const fallbackLayers = root.querySelector('.rain-fallback-layers');
  const glStack = root.querySelector('.rain-gl-stack');
  const lightningEl = root.querySelector('.rain-lightning');

  const reducedInit = !!api.getReduced();
  let disposed = false;
  let paused = false;
  let mode = 'boot'; // 'gl' | 'fallback'
  let visual = api.getVisual() || null;
  let rainLevel = clamp(Number(api.getRainLevel()) || 0, 0, 2);
  let degradeLevel = 0;
  let visualSeq = 0;

  let glReady = false;
  let glFailed = false;
  let currentGl = null;
  const activeGls = new Set();
  let fallbackLayersList = [];

  let perfTimer = 0;
  let perfRaf = 0;
  let perfFrames = 0;
  let perfLast = 0;
  let perfWindowStart = 0;

  let lightningTimer = 0;
  let lightningOffTimer = 0;

  const beads = [];

  // ── 合并背景（模糊封面 + 夜色压暗 + bokeh 城市光斑） ──
  function drawCover(ctx, img, w, h, blurPx) {
    const iw = img.naturalWidth || img.width || 1;
    const ih = img.naturalHeight || img.height || 1;
    const scale = Math.max(w / iw, h / ih) * 1.12;
    const dw = iw * scale, dh = ih * scale;
    const dx = (w - dw) / 2, dy = (h - dh) / 2;
    ctx.save();
    // 高斯模糊 ≥30px + 压暗：浅色封面（如 OK Computer）也不会把雨夜冲成灰白
    try { ctx.filter = `blur(${blurPx}px) brightness(.58) saturate(1.2)`; } catch {}
    ctx.drawImage(img, dx, dy, dw, dh);
    ctx.restore();
  }

  function composeBackground(v, w, h) {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d');
    if (!ctx) return c;
    // 深蓝夜色底
    const bg = ctx.createLinearGradient(0, 0, w * 0.3, h);
    bg.addColorStop(0, '#050B15');
    bg.addColorStop(0.55, '#0A1626');
    bg.addColorStop(1, '#07111E');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h);

    const img = v && v.image;
    const palette = v && v.palette;
    if (img) {
      // 远景层：当前专辑封面放大铺满 + 高斯模糊（≥30px）+ 压暗
      ctx.save();
      ctx.globalAlpha = 0.86;
      drawCover(ctx, img, w, h, Math.max(11, h * 0.036));
      ctx.restore();
    } else {
      // 无图时用色相光晕
      const rg = ctx.createRadialGradient(w * 0.35, h * 0.3, 0, w * 0.35, h * 0.3, Math.max(w, h) * 0.8);
      rg.addColorStop(0, 'rgba(86,126,182,.5)');
      rg.addColorStop(1, 'rgba(8,16,30,0)');
      ctx.fillStyle = rg; ctx.fillRect(0, 0, w, h);
    }

    // 封面主色色调叠加
    const accent = palette?.accent || [110, 160, 208];
    ctx.save();
    ctx.globalCompositeOperation = 'soft-light';
    ctx.fillStyle = `rgba(${accent[0]}, ${accent[1]}, ${accent[2]}, .38)`;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
    const shade = ctx.createLinearGradient(0, 0, 0, h);
    shade.addColorStop(0, 'rgba(2, 6, 13, .36)');
    shade.addColorStop(0.45, 'rgba(3, 9, 18, .18)');
    shade.addColorStop(1, 'rgba(1, 5, 12, .58)');
    ctx.fillStyle = shade; ctx.fillRect(0, 0, w, h);

    // bokeh 城市夜景光斑：亮核心 + 柔和光晕（确定性种子，随封面微变色）
    const rnd = mulberry32(hashStr((v && v.seed) || 'deepaudio-rain'));
    const colors = [
      [255, 196, 132], [255, 168, 104], [176, 210, 255], [132, 168, 255],
      [255, 158, 184], [accent[0], accent[1], accent[2]],
    ];
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    // 大光晕（远景灯）
    for (let i = 0; i < 12; i++) {
      const x = rnd() * w;
      const y = h * (0.16 + rnd() * 0.66);
      const r = (0.035 + rnd() * 0.06) * Math.min(w, h);
      const col = colors[Math.floor(rnd() * colors.length)];
      const alpha = 0.16 + rnd() * 0.16;
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, `rgba(${col[0]}, ${col[1]}, ${col[2]}, ${alpha})`);
      g.addColorStop(0.45, `rgba(${col[0]}, ${col[1]}, ${col[2]}, ${alpha * 0.55})`);
      g.addColorStop(1, `rgba(${col[0]}, ${col[1]}, ${col[2]}, 0)`);
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    }
    // 清晰灯点（高对比 → 雨滴折射/玻璃雾化的主要光源）
    for (let i = 0; i < 44; i++) {
      const x = rnd() * w;
      const y = h * (0.14 + rnd() * 0.74);
      const r = (0.007 + rnd() * 0.018) * Math.min(w, h) * (i < 10 ? 1.7 : 1);
      const col = colors[Math.floor(rnd() * colors.length)];
      const alpha = 0.55 + rnd() * 0.4;
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, `rgba(255, 250, 240, ${alpha})`);
      g.addColorStop(0.22, `rgba(${col[0]}, ${col[1]}, ${col[2]}, ${alpha})`);
      g.addColorStop(0.62, `rgba(${col[0]}, ${col[1]}, ${col[2]}, ${alpha * 0.32})`);
      g.addColorStop(1, `rgba(${col[0]}, ${col[1]}, ${col[2]}, 0)`);
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    }
    // 窗上暗角
    const vig = ctx.createRadialGradient(w * 0.5, h * 0.45, Math.min(w, h) * 0.3, w * 0.5, h * 0.5, Math.max(w, h) * 0.8);
    vig.addColorStop(0, 'rgba(0,0,0,0)');
    vig.addColorStop(1, 'rgba(1, 4, 10, .55)');
    ctx.fillStyle = vig; ctx.fillRect(0, 0, w, h);
    ctx.restore();

    // 轻微颗粒，避免大面积渐变断层
    ctx.save();
    ctx.globalAlpha = 0.05;
    for (let i = 0; i < 450; i++) {
      const x = rnd() * w, y = rnd() * h;
      ctx.fillStyle = rnd() > 0.5 ? '#fff' : '#000';
      ctx.fillRect(x, y, 1, 1);
    }
    ctx.restore();
    return c;
  }

  function visualKey(v) {
    if (!v) return '';
    return (v.fallback ? 'f:' : 'c:') + (v.src || '') + '|' + (v.seed || '');
  }

  function bgSizeFor() {
    const vw = Math.max(320, window.innerWidth || 1280);
    const vh = Math.max(240, window.innerHeight || 800);
    // 远景为重度模糊图层，低分辨率合成后由浏览器放大即可（耗时降到约 1/5）
    const bw = Math.min(560, Math.max(360, Math.round(vw * 0.4)));
    const bh = Math.max(200, Math.round(bw * vh / vw));
    return { bw, bh };
  }

  function glSizeFor() {
    const vw = Math.max(320, window.innerWidth || 1280);
    const vh = Math.max(240, window.innerHeight || 800);
    // raindrop-fx 内部会维护多张渲染目标：固定按 CSS 0.85x 渲染后放大（≤ DPR 上限），
    // 高 DPI 屏幕下同样维持轻量帧率与更快的切台初始化
    const s = Math.min(window.devicePixelRatio || 1, 1) * 0.85;
    return { w: Math.max(1, Math.round(vw * s)), h: Math.max(1, Math.round(vh * s)) };
  }

  function fxOptions(level) {
    const L = RAIN_LEVELS[level] || RAIN_LEVELS[1];
    const limit = Math.max(140, Math.round(L.spawnLimit * (degradeLevel ? Math.pow(0.6, degradeLevel) : 1)));
    const dropRate = Math.max(24, Math.round(L.dropletsPerSeconds * (degradeLevel ? Math.pow(0.55, degradeLevel) : 1)));
    const iv = L.spawnInterval.map((x) => x * (degradeLevel ? 1.5 : 1));
    return {
      spawnInterval: iv,
      spawnSize: L.spawnSize,
      spawnLimit: limit,
      slipRate: L.slipRate,
      motionInterval: L.motionInterval,
      dropletsPerSeconds: dropRate,
      backgroundBlurSteps: 2,
      mist: true,
      mistColor: [0.03, 0.05, 0.09, 0.24],
      mistTime: 24,
      mistBlurStep: 3,
      refractBase: 0.45,
      refractScale: 0.85,
      raindropCompose: 'smoother',
      smoothRaindrop: [0.94, 0.995],
      raindropLightPos: [-0.85, 1, 2, 0],
      raindropDiffuseLight: [0.52, 0.58, 0.68],
      raindropShadowOffset: 0.36,
      raindropSpecularLight: [1.0, 1.0, 1.0],
      raindropSpecularShininess: 200,
      raindropEraserSize: [0.86, 0.99],
      raindropLightBump: 1,
      gravity: 2400,
      trailDropDensity: 0.2,
      trailDistance: [20, 32],
      trailDropSize: [0.3, 0.5],
      xShifting: [0, 0.08],
    };
  }

  function applyFxOptions(fx) {
    if (!fx || !fx.options) return;
    const opts = fxOptions(rainLevel);
    try { Object.assign(fx.options, opts); } catch {}
  }

  // ── WebGL 实例管理 ──
  function canvasStyle(canvas) {
    canvas.className = 'rain-fx-canvas';
  }

  function createGlEntry(v) {
    const { w, h } = glSizeFor();
    const { bw, bh } = bgSizeFor();
    const bg = composeBackground(v, bw, bh);
    const canvas = document.createElement('canvas');
    canvasStyle(canvas);
    canvas.width = w; canvas.height = h;
    const opts = { ...fxOptions(rainLevel), canvas, width: w, height: h, background: bg };
    const fx = new window.RaindropFX(opts);
    applyFxOptions(fx);
    const entry = {
      canvas, fx, bg, visual: v, key: visualKey(v),
      running: false, starting: false, destroyed: false, loaded: false,
      paused: false, raf: 0, last: 0,
    };
    // raindrop-fx 的 start() 每次都会重新 loadAssets()（重传纹理/重建材质）；
    // 这里仅在首次加载资源，之后由我们自己的 rAF 驱动 fx.update()，这样暂停/恢复
    // 与切台复用同一上下文都不再重复加载资源，也不会触发 zogra 全局上下文缓存导致的二次实例黑屏。
    const pump = (now) => {
      entry.raf = 0;
      if (entry.destroyed || entry.paused || paused) { entry.running = false; return; }
      if (!entry.last) entry.last = now;
      entry.last = now;
      try { entry.fx.update({ dt: 0.03, total: now / 1000 }); } catch {}
      if (!entry.destroyed && !entry.paused && !paused) entry.raf = requestAnimationFrame(pump);
      else entry.running = false;
    };
    entry.start = async () => {
      if (entry.destroyed || entry.starting || entry.running) return;
      entry.starting = true;
      try {
        if (!entry.loaded) {
          await fx.start();
          try { fx.stop(); } catch {}
          entry.loaded = true;
        }
        entry.starting = false;
        if (entry.destroyed) return;
        entry.paused = false;
        if (paused) return;
        entry.running = true;
        entry.last = 0;
        if (!entry.raf) entry.raf = requestAnimationFrame(pump);
      } catch (e) {
        entry.starting = false;
        entry.running = false;
        throw e;
      }
    };
    entry.resume = () => {
      if (entry.destroyed) return;
      entry.paused = false;
      if (entry.starting || !entry.loaded) return;
      entry.running = true;
      entry.last = 0;
      if (!entry.raf) entry.raf = requestAnimationFrame(pump);
    };
    entry.pause = () => {
      entry.paused = true;
      entry.running = false;
      if (entry.raf) cancelAnimationFrame(entry.raf);
      entry.raf = 0;
    };
    entry.resize = () => {
      if (entry.destroyed) return;
      const s = glSizeFor();
      entry.canvas.width = s.w; entry.canvas.height = s.h;
      try { fx.resize(s.w, s.h); } catch {}
      // 宽高比变化时按当前封面重合成远景背景
      try {
        if (entry.visual) {
          const { bw, bh } = bgSizeFor();
          const nb = composeBackground(entry.visual, bw, bh);
          entry.bg = nb;
          const p = fx.setBackground(nb);
          if (p && typeof p.catch === 'function') p.catch(() => {});
        }
      } catch {}
    };
    return entry;
  }

  function destroyGlEntry(entry) {
    if (!entry || entry.destroyed) return;
    entry.destroyed = true;
    entry.paused = true;
    if (entry.raf) { try { cancelAnimationFrame(entry.raf); } catch {} }
    entry.raf = 0;
    activeGls.delete(entry);
    try { entry.fx && entry.fx.stop && entry.fx.stop(); } catch {}
    try {
      const c = entry.canvas;
      const gl = c && c.getContext('webgl2');
      const lose = gl && gl.getExtension('WEBGL_lose_context');
      if (lose) lose.loseContext();
    } catch {}
    try { entry.canvas && entry.canvas.remove(); } catch {}
  }

  async function mountGl(v, { initial = false } = {}) {
    if (disposed) return null;
    if (!window.RaindropFX) throw new Error('no_raindrop_fx');
    const entry = createGlEntry(v);
    activeGls.add(entry);
    // 先以透明挂载，等首帧真正绘制完成后再淡入（避免慢 GPU 上出现黑屏空窗）
    entry.canvas.style.opacity = '0';
    glStack.appendChild(entry.canvas);
    try { await entry.start(); }
    catch (e) { destroyGlEntry(entry); throw e; }
    if (disposed || entry.destroyed) { destroyGlEntry(entry); return null; }
    if (paused) entry.pause();
    return entry;
  }

  // raindrop-fx / zogra-renderer 使用全局单例 WebGL 上下文：不能同时创建两个 RaindropFX 实例做交叉淡入，
  // 否则旧实例销毁后新实例的纹理失效（出现白/黑楔形花屏）。改为复用同一实例，在 2 秒内分步重载
  // 合成背景纹理（fromBg → toBg），雨滴与雾化状态保持连续。
  let blendCanvas = null;
  async function crossfadeGl(v) {
    const entry = currentGl;
    if (!entry || entry.destroyed) return;
    const key = visualKey(v);
    if (entry.key === key) return;
    const token = ++visualSeq;
    entry.key = key;
    const { bw, bh } = bgSizeFor();
    const fromBg = entry.bg;
    const toBg = composeBackground(v, bw, bh);
    if (!blendCanvas) blendCanvas = document.createElement('canvas');
    blendCanvas.width = bw; blendCanvas.height = bh;
    const bctx = blendCanvas.getContext('2d');
    const steps = 10;
    const intervalMs = 180;
    for (let i = 1; i <= steps; i++) {
      await new Promise((r) => setTimeout(r, intervalMs));
      if (disposed || token !== visualSeq || entry.destroyed) return;
      if (bctx) {
        bctx.globalAlpha = 1;
        bctx.drawImage(fromBg, 0, 0, bw, bh);
        bctx.globalAlpha = i / steps;
        bctx.drawImage(toBg, 0, 0, bw, bh);
        bctx.globalAlpha = 1;
      }
      try { await entry.fx.setBackground(bctx ? blendCanvas : toBg); } catch {}
    }
    if (disposed || token !== visualSeq || entry.destroyed) return;
    entry.bg = toBg;
    entry.visual = v;
    try { await entry.fx.setBackground(toBg); } catch {}
  }

  // ── 降级：静态模糊封面 + CSS 雨丝 ──
  function renderFallbackLayer(v) {
    const { bw, bh } = bgSizeFor();
    const c = composeBackground(v, bw, bh);
    c.className = 'rain-bg-layer';
    return c;
  }

  function paintFallback(v, { initial = false } = {}) {
    const c = renderFallbackLayer(v);
    if (initial) {
      fallbackLayers.appendChild(c);
      requestAnimationFrame(() => c.classList.add('on'));
      fallbackLayersList.push(c);
      return;
    }
    c.style.opacity = '0';
    fallbackLayers.appendChild(c);
    requestAnimationFrame(() => { c.style.opacity = '1'; });
    fallbackLayersList.push(c);
    fallbackLayersList = fallbackLayersList.filter((x) => {
      if (x === c) return true;
      if (!x.classList.contains('fading')) {
        x.classList.add('fading');
        setTimeout(() => { try { x.remove(); } catch {} }, 2100);
      }
      return false;
    });
  }

  function clearFallbackLayers() {
    for (const c of fallbackLayersList) { try { c.remove(); } catch {} }
    fallbackLayersList = [];
    fallbackLayers.innerHTML = '';
  }

  function switchToFallback(reason, cleanGl = false) {
    if (mode === 'fallback' && !cleanGl) return;
    mode = 'fallback';
    api.onFallback && api.onFallback(reason || 'fallback');
    glReady = false;
    glFailed = true;
    // 保留唯一的 RaindropFX 实例与 WebGL 上下文（暂停并隐藏）：
    // zogra-renderer 存在模块级全局 GL 资源，销毁后重建第二个实例会黑屏；
    // 保留单实例也让再次进入雨窗时立即恢复，无需重新编译/加载资源。
    for (const entry of activeGls) entry.pause();
    glStack.hidden = true;
    fallbackEl.hidden = false;
    clearFallbackLayers();
    paintFallback(visual, { initial: true });
    root.dataset.mode = 'fallback';
    layer.dataset.mode = 'fallback';
    stopPerf();
  }

  // 延迟到下一帧之后启动 WebGL：切台瞬间先显示静态模糊封面，UI/交叉淡入不被阻塞；
  // 若场景在初始化前已切走（paused）则跳过，避免无谓的 GPU 初始化。
  let glPending = false;
  let glInFlight = false;
  function scheduleGlInit() {
    if (disposed || api.getReduced() || glPending || glInFlight || currentGl || mode === 'gl') return;
    glPending = true;
    requestAnimationFrame(() => setTimeout(() => {
      glPending = false;
      if (disposed || api.getReduced() || paused || glInFlight || currentGl || mode === 'gl') return;
      initGl();
    }, 0));
  }
  function waitFrames(entry, count) {
    return new Promise((resolve) => {
      let n = 0;
      const tick = () => {
        if (disposed || glFailed || (currentGl && currentGl !== entry)) return resolve();
        if (++n >= count) return resolve();
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
  }

  async function initGl() {
    if (glInFlight) return;
    glInFlight = true;
    try {
      const reduced = !!api.getReduced();
      if (reduced) { switchToFallback('reduced'); return; }
      if (!window.RaindropFX) {
        try { await api.loadScript('/vendor/raindrop-fx.js'); }
        catch { glFailed = true; }
      }
      if (disposed || paused) return;
      if (!window.RaindropFX) { switchToFallback('no_raindrop_fx'); return; }
      try {
        const entry = await mountGl(visual, { initial: true });
        if (disposed || glFailed) { if (entry) destroyGlEntry(entry); return; }
        if (!entry) { switchToFallback('gl_init_failed'); return; }
        if (api.getReduced()) { destroyGlEntry(entry); switchToFallback('reduced', true); return; }
        currentGl = entry;
        // 等 raindrop-fx 至少绘制 3 帧后再淡入 GL 画布；期间静态模糊雨窗背景持续可见
        await waitFrames(entry, 3);
        if (disposed || glFailed || currentGl !== entry || entry.destroyed) return;
        if (api.getReduced()) { destroyGlEntry(entry); currentGl = null; switchToFallback('reduced', true); return; }
        entry.canvas.style.opacity = '1';
        await new Promise((r) => setTimeout(r, 960));
        if (disposed || glFailed || currentGl !== entry || entry.destroyed) return;
        if (api.getReduced()) { destroyGlEntry(entry); currentGl = null; switchToFallback('reduced', true); return; }
        glReady = true;
        mode = 'gl';
        fallbackEl.hidden = true;
        clearFallbackLayers();
        glStack.hidden = false;
        root.dataset.mode = 'gl';
        layer.dataset.mode = 'gl';
        api.onReady && api.onReady();
        if (paused) entry.pause(); else entry.resume();
        startPerf();
        // 启动期间如果曲目发生变化，首帧淡入完成后补一次背景过渡
        if (visual && entry.key !== visualKey(visual)) crossfadeGl(visual);
      } catch (e) {
        switchToFallback('gl_unavailable');
      }
    } finally {
      glInFlight = false;
    }
  }

  // ── 性能监听与自动降密 ──
  function stopPerf() {
    if (perfRaf) cancelAnimationFrame(perfRaf);
    perfRaf = 0; perfFrames = 0; perfLast = 0; perfWindowStart = 0;
  }
  function perfTick(now) {
    if (disposed || paused || mode !== 'gl') { perfRaf = 0; return; }
    if (!perfLast) { perfLast = now; perfWindowStart = now; perfFrames = 0; }
    else {
      perfFrames++;
      const elapsed = now - perfWindowStart;
      if (elapsed >= 2600) {
        const fps = perfFrames / (elapsed / 1000);
        perfFrames = 0; perfWindowStart = now;
        if (fps < 45 && degradeLevel < 2) {
          degradeLevel++;
          layer.dataset.perf = 'lite' + degradeLevel;
          for (const entry of activeGls) applyFxOptions(entry.fx);
        } else if (fps >= 45 && degradeLevel === 0) {
          layer.dataset.perf = 'ok';
        }
      }
    }
    perfLast = now;
    perfRaf = requestAnimationFrame(perfTick);
  }
  function startPerf() {
    if (perfRaf || disposed || paused) return;
    perfLast = 0; perfWindowStart = 0; perfFrames = 0;
    perfRaf = requestAnimationFrame(perfTick);
  }

  // ── 闪电（可选加分项：20–40s 随机一次，120ms 微闪） ──
  function scheduleLightning() {
    clearTimeout(lightningTimer);
    if (disposed) return;
    const delay = 20000 + Math.random() * 20000;
    lightningTimer = setTimeout(() => {
      if (disposed) return;
      if (!paused && !api.getReduced()) {
        root.classList.remove('is-lightning');
        void root.offsetWidth;
        root.classList.add('is-lightning');
        clearTimeout(lightningOffTimer);
        lightningOffTimer = setTimeout(() => root.classList.remove('is-lightning'), 150);
      }
      scheduleLightning();
    }, delay);
  }

  // ── 雨量 ──
  function setRainLevel(level) {
    const next = clamp(Number(level) || 0, 0, 2);
    if (next === rainLevel) return;
    rainLevel = next;
    root.dataset.rain = String(rainLevel);
    for (const entry of activeGls) applyFxOptions(entry.fx);
  }

  // ── 视觉更新（切歌背景 2s 交叉过渡） ──
  function setVisual(v) {
    if (!v || (v.loading && !v.image)) {
      if (visual && visual.image && v && v.loading) return; // 保留旧画面等待新封面
      visual = v || visual;
      return;
    }
    if (visual && !visual.loading && visualKey(visual) === visualKey(v)) return; // 同一封面重复通知不重挂 WebGL
    visual = v;
    // 场景未激活（暂停/隐藏）时只记录最新封面，恢复时再统一做背景过渡，避免隐藏层后台跑动画
    if (paused) return;
    if (mode === 'gl') crossfadeGl(v);
    else if (mode === 'fallback') paintFallback(v);
  }

  // ── 暂停/恢复（document.hidden） ──
  function setPaused(next) {
    paused = !!next;
    if (paused) {
      for (const entry of activeGls) entry.pause();
      stopPerf();
    } else {
      if (mode === 'gl') {
        for (const entry of activeGls) entry.resume();
        startPerf();
        if (currentGl && !currentGl.destroyed && visual && currentGl.key !== visualKey(visual)) crossfadeGl(visual);
      } else if (mode === 'boot') {
        scheduleGlInit();
      }
    }
  }

  // ── 降低动效切换 ──
  function setReduced(reduced) {
    const apiReduced = !!reduced;
    if (apiReduced) {
      if (mode === 'gl' || currentGl || activeGls.size) {
        for (const entry of activeGls) entry.pause();
        glReady = false;
        switchToFallback('reduced', true);
      }
    } else if (mode === 'fallback' && glFailed && root.dataset.mode === 'fallback') {
      // 从 reduced/降级恢复：已有常驻实例则直接恢复，否则首次创建
      glFailed = false;
      fallbackEl.hidden = true;
      clearFallbackLayers();
      visualSeq++;
      if (currentGl && !currentGl.destroyed) {
        try { currentGl.resize(); } catch {}
        glStack.hidden = false;
        mode = 'gl';
        glReady = true;
        root.dataset.mode = 'gl';
        layer.dataset.mode = 'gl';
        api.onReady && api.onReady();
        if (!paused) { currentGl.resume(); startPerf(); }
        if (visual && currentGl.key !== visualKey(visual)) crossfadeGl(visual);
      } else {
        mode = 'boot';
        scheduleGlInit();
      }
    }
  }

  // ── 玻璃面板顶部小水珠（CSS 动画，随场景销毁） ──
  function addBeads() {
    const hosts = [document.querySelector('.console'), document.querySelector('.main')];
    hosts.forEach((host, idx) => {
      if (!host || host.querySelector(':scope > .glass-bead')) return;
      const b = document.createElement('span');
      b.className = 'glass-bead glass-bead-' + (idx + 1);
      b.setAttribute('aria-hidden', 'true');
      host.appendChild(b);
      beads.push(b);
    });
  }
  function removeBeads() {
    for (const b of beads) { try { b.remove(); } catch {} }
    beads.length = 0;
  }

  // ── 窗口尺寸变化 ──
  let resizeTimer = 0;
  function onResize() {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (disposed) return;
      if (mode === 'gl') {
        for (const entry of activeGls) entry.resize();
      } else if (mode === 'fallback') {
        clearFallbackLayers();
        paintFallback(visual, { initial: true });
      }
    }, 180);
  }
  window.addEventListener('resize', onResize);

  // ── 启动 ──
  addBeads();
  root.dataset.rain = String(rainLevel);
  layer.dataset.fallback = '';
  if (reducedInit) {
    switchToFallback('reduced');
  } else {
    // 先用静态模糊封面占位淡入，WebGL 就绪后无缝替换；避免首屏黑块
    mode = 'boot';
    fallbackEl.hidden = false;
    paintFallback(visual, { initial: true });
    root.dataset.mode = 'boot';
    layer.dataset.mode = 'boot';
    scheduleGlInit();
  }
  scheduleLightning();

  return {
    setVisual,
    setRainLevel,
    setPaused,
    setReduced,
    destroy() {
      if (disposed) return;
      disposed = true;
      visualSeq++;
      clearTimeout(lightningTimer);
      clearTimeout(lightningOffTimer);
      clearTimeout(resizeTimer);
      stopPerf();
      window.removeEventListener('resize', onResize);
      for (const entry of [...activeGls]) destroyGlEntry(entry);
      currentGl = null;
      clearFallbackLayers();
      removeBeads();
      try { root.remove(); } catch {}
    },
  };
}
