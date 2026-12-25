/**
 * DeepAudio Workout Scene — v3.15 霓虹脉冲现场（燃动台）
 *
 * 远景层：专辑封面 blur≥30px + 压暗 + 封面主色霓虹雾光（两团大 radial-gradient，色相跟随封面，饱和度/亮度 clamp）
 * 物理层：Background Beams 风格舞台灯束（WebGL2，红/橙）+ 火星余烬（2D canvas overlay，底部上升、1~3px、渐隐）
 * 音频联动：Web Audio AnalyserNode（20–150Hz 低频）→ attack 80ms / release 400ms + 速率限幅（亮度脉冲 ≤2Hz、幅度 ≤±30%）
 *           驱动灯束亮度、面板描边辉光、火星生成速率；暂停时回落到安静基线
 * 安全：无全屏频闪；reduced-motion 完全关闭节拍脉冲（降级为静态光束 + 恒定辉光）
 * 能量三档（热身/燃动/全开）：光束速度、火星密度、脉冲深度
 */
const DPR_MAX = 1.5;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
function hashStr(str) { let h = 2166136261 >>> 0; for (let i = 0; i < String(str).length; i++) { h ^= String(str).charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
function mulberry32(a) { return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function rgbToHsl(r, g, b) { r /= 255; g /= 255; b /= 255; const max = Math.max(r, g, b), min = Math.min(r, g, b); let h = 0, s = 0; const l = (max + min) / 2; const d = max - min; if (d > 0) { s = l > 0.5 ? d / (2 - max - min) : d / (max + min); if (max === r) h = (g - b) / d + (g < b ? 6 : 0); else if (max === g) h = (b - r) / d + 2; else h = (r - g) / d + 4; h *= 60; } return [h, s, l]; }
function hslToRgb(h, s, l) { h = ((h % 360) + 360) % 360 / 360; s = clamp(s, 0, 1); l = clamp(l, 0, 1); if (s === 0) { const c = Math.round(l * 255); return [c, c, c]; } const hue2 = (p, q, t) => { if (t < 0) t += 1; if (t > 1) t -= 1; if (t < 1 / 6) return p + (q - p) * 6 * t; if (t < 1 / 2) return q; if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6; return p; }; const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q; return [Math.round(hue2(p, q, h + 1 / 3) * 255), Math.round(hue2(p, q, h) * 255), Math.round(hue2(p, q, h - 1 / 3) * 255)]; }

const LEVELS = [
  { speed: 0.6, ember: 0.55, pulse: 0.5 },
  { speed: 1.0, ember: 1.0, pulse: 0.8 },
  { speed: 1.5, ember: 1.4, pulse: 1.0 },
];
const BEAM_VS = `#version 300 es
const vec2 corners[3] = vec2[3](vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0));
void main() { gl_Position = vec4(corners[gl_VertexID], 0.0, 1.0); }`;
const BEAM_FS = `#version 300 es
precision highp float;
uniform vec2 uResolution;
uniform float uTime;
uniform float uSpeed;
uniform float uPulse;
uniform float uDensity;
uniform float uOpacity;
out vec4 fragColor;
float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
void main(){
  vec2 uv = vec2(gl_FragCoord.x, uResolution.y - gl_FragCoord.y) / uResolution;
  float aspect = uResolution.x / max(uResolution.y, 1.0);
  float t = uTime * (0.16 + 0.2 * uSpeed);
  // 舞台顶部灯架 → 向下展开的光束扇
  vec2 p = (uv - vec2(0.5, -0.55)) * vec2(aspect, 1.0);
  float a = atan(p.x, p.y);
  float sway = sin(t * 0.75 + a * 2.2) * 0.045;
  float band1 = pow(max(0.0, sin((a + sway) * 9.5 + t * 0.5 + 0.4)), 8.0);
  float band2 = pow(max(0.0, sin((a + sway) * 16.0 - t * 0.38 + 2.1)), 11.0) * uDensity;
  float band3 = pow(max(0.0, sin((a + sway) * 6.2 + t * 0.28 - 1.1)), 6.5) * 0.55;
  float beams = band1 * 0.8 + band2 * 0.72 + band3 * 0.55;
  // 顶部灯源 + 远处烟雾
  float topGlow = exp(-length(vec2((uv.x - 0.5) * aspect, uv.y + 0.05)) * 3.4) * 0.42;
  float fall = smoothstep(0.0, 0.16, uv.y) * exp(-uv.y * 0.75);
  float smoke = 0.75 + 0.25 * sin(uv.x * 9.0 + uv.y * 5.0 - t * 0.6) * sin(uv.x * 4.0 - t * 0.3);
  vec3 red = vec3(1.0, 0.22, 0.09);
  vec3 orange = vec3(1.0, 0.52, 0.20);
  vec3 col = mix(red, orange, clamp(band2 * 0.75 + band3 * 0.5 + 0.18, 0.0, 1.0));
  col = mix(col, vec3(1.0, 0.74, 0.46), smoothstep(0.02, 0.28, uv.y) * 0.22);
  float light = (beams * 0.86 + topGlow) * fall * smoke * uOpacity * uPulse;
  float alpha = clamp(light, 0.0, 0.66);
  fragColor = vec4(col * alpha, alpha);
}`;

export async function create(api) {
  const { layer } = api;
  const params = api.getParams ? api.getParams() : {};
  let energy = clamp(Number(params.workoutEnergy) || 0, 0, 2);
  let disposed = false;
  let paused = false;
  let reduced = !!api.getReduced();
  let mode = 'boot';
  let visual = api.getVisual() || null;
  let visualKey = '';
  let fallbackReason = '';

  const root = document.createElement('div');
  root.className = 'workout-scene';
  root.innerHTML = `
    <div class="workout-bg-layers"></div>
    <div class="workout-fallback-beams" aria-hidden="true"></div>
  `;
  const bgLayers = root.querySelector('.workout-bg-layers');
  const beamsCanvas = document.createElement('canvas');
  beamsCanvas.className = 'workout-beams';
  beamsCanvas.setAttribute('aria-hidden', 'true');
  {
    // 插入 DOM 前先定好初始尺寸，避免挂载后设置 canvas.width 触发整页同步重绘
    const bs = Math.min(window.devicePixelRatio || 1, 1) * 0.75;
    beamsCanvas.width = Math.max(1, Math.round((window.innerWidth || 1280) * bs));
    beamsCanvas.height = Math.max(1, Math.round((window.innerHeight || 800) * bs));
  }
  root.insertBefore(beamsCanvas, root.querySelector('.workout-fallback-beams'));
  layer.appendChild(root);

  const emberOverlay = document.createElement('div');
  emberOverlay.className = 'workout-ember-overlay';
  emberOverlay.setAttribute('aria-hidden', 'true');
  const emberCanvas = document.createElement('canvas');
  emberOverlay.appendChild(emberCanvas);
  document.body.appendChild(emberOverlay);

  let bgCanvases = [];
  let beamsGl = null;
  let beamsPending = false;
  let emberSprites = null;
  let raf = 0;
  let resizeTimer = 0;
  let lastT = 0;
  let env = 0;          // 0..1 平滑低频能量
  let pulseDepth = LEVELS[energy].pulse;
  let analyser = null;
  let freqData = null;
  let audioCtxRef = null;
  let audioTap = null;
  let embers = [];
  let spawnAcc = 0;
  let degrade = 0;
  let perfFrames = 0, perfStart = 0;
  let lastPulseCss = -1;

  const vKey = (v) => v ? ((v.fallback ? 'f:' : 'c:') + (v.src || '') + '|' + (v.seed || '')) : 'none';

  // ── 远景：封面 + 霓虹雾光 ──
  function bgSize() {
    const vw = Math.max(320, window.innerWidth || 1280), vh = Math.max(240, window.innerHeight || 800);
    // 背景经过重度模糊：用低分辨率合成后由浏览器放大，切台合成耗时降到约 1/5
    const bw = Math.min(560, Math.max(360, Math.round(vw * 0.4)));
    return { bw, bh: Math.max(200, Math.round(bw * vh / vw)) };
  }
  function neonAccent(v) {
    const p = v && v.palette && v.palette.accent;
    const base = p || [232, 86, 44];
    const [h, s, l] = rgbToHsl(base[0], base[1], base[2]);
    return hslToRgb(h, clamp(s, 0.62, 0.9), clamp(l, 0.48, 0.58));
  }
  function composeBackground(v, w, h) {
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const ctx = c.getContext('2d'); if (!ctx) return c;
    const bg = ctx.createLinearGradient(0, 0, w * 0.4, h);
    bg.addColorStop(0, '#120909'); bg.addColorStop(0.55, '#0C0707'); bg.addColorStop(1, '#080505');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h);
    const img = v && v.image;
    if (img) {
      const iw = img.naturalWidth || img.width || 1, ih = img.naturalHeight || img.height || 1;
      const sc = Math.max(w / iw, h / ih) * 1.1;
      const dw = iw * sc, dh = ih * sc, dx = (w - dw) / 2, dy = (h - dh) / 2;
      ctx.save();
      try { ctx.filter = `blur(${Math.max(10, h * 0.036)}px) brightness(.52) saturate(1.15)`; } catch {}
      ctx.globalAlpha = 0.6;
      ctx.drawImage(img, dx, dy, dw, dh);
      ctx.restore();
    }
    ctx.fillStyle = 'rgba(8, 4, 4, .55)'; ctx.fillRect(0, 0, w, h);
    // 两团大的封面主色霓虹雾光
    const na = neonAccent(v);
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    const rnd = mulberry32(hashStr((v && v.seed) || 'workout'));
    const fog1 = ctx.createRadialGradient(w * 0.2, h * 0.32, 0, w * 0.2, h * 0.3, Math.max(w, h) * 0.58);
    fog1.addColorStop(0, `rgba(${na[0]}, ${na[1]}, ${na[2]}, .42)`);
    fog1.addColorStop(0.45, `rgba(${na[0]}, ${na[1]}, ${na[2]}, .16)`);
    fog1.addColorStop(1, `rgba(${na[0]}, ${na[1]}, ${na[2]}, 0)`);
    ctx.fillStyle = fog1; ctx.fillRect(0, 0, w, h);
    const na2 = hslToRgb(rgbToHsl(na[0], na[1], na[2])[0] + 18 + rnd() * 14, clamp(rgbToHsl(na[0], na[1], na[2])[1], 0.58, 0.88), clamp(rgbToHsl(na[0], na[1], na[2])[2], 0.46, 0.58));
    const fog2 = ctx.createRadialGradient(w * 0.84, h * 0.74, 0, w * 0.84, h * 0.74, Math.max(w, h) * 0.62);
    fog2.addColorStop(0, `rgba(${na2[0]}, ${na2[1]}, ${na2[2]}, .36)`);
    fog2.addColorStop(0.5, `rgba(${na2[0]}, ${na2[1]}, ${na2[2]}, .13)`);
    fog2.addColorStop(1, `rgba(${na2[0]}, ${na2[1]}, ${na2[2]}, 0)`);
    ctx.fillStyle = fog2; ctx.fillRect(0, 0, w, h);
    ctx.restore();
    const vig = ctx.createRadialGradient(w * 0.5, h * 0.46, Math.min(w, h) * 0.3, w * 0.5, h * 0.5, Math.max(w, h) * 0.8);
    vig.addColorStop(0, 'rgba(0,0,0,0)'); vig.addColorStop(1, 'rgba(0, 0, 0, .62)');
    ctx.fillStyle = vig; ctx.fillRect(0, 0, w, h);
    return c;
  }
  function paintBackground(v, { initial = false } = {}) {
    const { bw, bh } = bgSize();
    const c = composeBackground(v, bw, bh);
    c.className = 'workout-bg-layer';
    if (initial) {
      bgLayers.querySelectorAll('.workout-bg-layer').forEach((el) => el.remove());
      bgLayers.appendChild(c);
      requestAnimationFrame(() => c.classList.add('on'));
      bgCanvases = [c];
      return;
    }
    c.style.opacity = '0';
    bgLayers.appendChild(c);
    requestAnimationFrame(() => { if (!disposed) c.style.opacity = '1'; });
    bgCanvases.push(c);
    bgCanvases = bgCanvases.filter((x) => {
      if (x === c) return true;
      x.classList.add('fading');
      setTimeout(() => { try { x.remove(); } catch {} }, 2150);
      return false;
    });
  }

  // ── 舞台灯束 WebGL2 ──
  function compile(gl, type, src) {
    const sh = gl.createShader(type); gl.shaderSource(sh, src); gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) { console.warn('[workout] shader:', gl.getShaderInfoLog(sh)); gl.deleteShader(sh); return null; }
    return sh;
  }
  function resizeBeams() {
    if (!beamsGl) return;
    const vw = Math.max(1, window.innerWidth), vh = Math.max(1, window.innerHeight);
    // 舞台灯束为柔和光锥：固定 0.75x CSS 内部分辨率（≤ DPR_MAX 上限），高 DPI 下同样轻量
    const s = Math.min(window.devicePixelRatio || 1, 1) * 0.75;
    const w = Math.max(1, Math.round(vw * s)), h = Math.max(1, Math.round(vh * s));
    if (beamsCanvas.width !== w || beamsCanvas.height !== h) { beamsCanvas.width = w; beamsCanvas.height = h; }
    beamsGl.gl.viewport(0, 0, w, h);
  }
  function scheduleBeams() {
    if (beamsGl || beamsPending || reduced || disposed) return;
    beamsPending = true;
    requestAnimationFrame(() => setTimeout(() => {
      beamsPending = false;
      if (disposed || paused || reduced || beamsGl) return;
      if (initBeams()) wake();
    }, 0));
  }
  function initBeams() {
    if (beamsGl || reduced) return !!beamsGl;
    try {
      const gl = beamsCanvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false });
      if (!gl) throw new Error('no_webgl2');
      const vs = compile(gl, gl.VERTEX_SHADER, BEAM_VS), fs = compile(gl, gl.FRAGMENT_SHADER, BEAM_FS);
      if (!vs || !fs) throw new Error('shader');
      const prog = gl.createProgram(); gl.attachShader(prog, vs); gl.attachShader(prog, fs); gl.linkProgram(prog);
      gl.deleteShader(vs); gl.deleteShader(fs);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error('link');
      const u = {};
      for (const n of ['uResolution', 'uTime', 'uSpeed', 'uPulse', 'uDensity', 'uOpacity']) u[n] = gl.getUniformLocation(prog, n);
      beamsGl = { gl, prog, u, time: 0, destroyed: false };
      resizeBeams();
      mode = 'webgl';
      root.dataset.mode = 'webgl';
      layer.dataset.mode = 'webgl';
      root.classList.remove('is-fallback');
      emberOverlay.classList.remove('is-off');
      if (fallbackReason) { delete layer.dataset.fallback; fallbackReason = ''; }
      api.onReady && api.onReady();
      if (!paused) wake();
      return true;
    } catch (e) {
      beamsGl = null;
      switchToFallback('webgl');
      return false;
    }
  }
  function destroyBeams() {
    if (!beamsGl) return;
    const g = beamsGl; g.destroyed = true;
    try { g.gl.deleteProgram(g.prog); } catch {}
    try { g.gl.getExtension('WEBGL_lose_context')?.loseContext(); } catch {}
    beamsGl = null;
  }

  // ── 音频分析（每场景独立 AnalyserNode，销毁时断开） ──
  function releaseAnalyser() {
    if (audioTap && analyser) { try { audioTap.disconnect(analyser); } catch {} }
    analyser = null; freqData = null; audioCtxRef = null; audioTap = null;
  }
  function ensureAnalyser() {
    if (analyser) return true;
    const A = window.DeepAudioAudio;
    if (!A) return false;
    let ctx = null, tap = null;
    try { ctx = A.getContext ? A.getContext() : null; tap = A.getTap ? A.getTap() : null; } catch {}
    if (!ctx || !tap) return false;
    try {
      const an = ctx.createAnalyser();
      an.fftSize = 2048;
      an.smoothingTimeConstant = 0.55;
      tap.connect(an);
      analyser = an;
      freqData = new Uint8Array(an.frequencyBinCount);
      audioCtxRef = ctx;
      audioTap = tap;
      return true;
    } catch { analyser = null; return false; }
  }
  function readBassTarget() {
    const A = window.DeepAudioAudio;
    let playing = false;
    try { playing = !!(A && A.isPlaying && A.isPlaying()); } catch {}
    if (!playing || !ensureAnalyser()) return 0;
    try {
      analyser.getByteFrequencyData(freqData);
      const binHz = audioCtxRef.sampleRate / analyser.fftSize;
      const lo = Math.max(1, Math.floor(20 / binHz));
      const hi = Math.min(freqData.length - 1, Math.max(lo, Math.ceil(150 / binHz)));
      let sum = 0;
      for (let i = lo; i <= hi; i++) sum += freqData[i];
      const avg = sum / Math.max(1, hi - lo + 1);
      const norm = clamp((avg / 170) * 1.25, 0, 1);
      return norm < 0.04 ? 0 : norm;
    } catch { return 0; }
  }

  // ── 火星余烬（2D overlay） ──
  function resizeEmbers() {
    const s = Math.min(window.devicePixelRatio || 1, 1);
    const w = Math.max(1, Math.round((window.innerWidth || 1280) * s));
    const h = Math.max(1, Math.round((window.innerHeight || 800) * s));
    if (emberCanvas.width !== w || emberCanvas.height !== h) { emberCanvas.width = w; emberCanvas.height = h; }
  }
  function getEmberSprite(col) {
    if (!emberSprites) emberSprites = new Map();
    const key = col.join(',');
    let sp = emberSprites.get(key);
    if (sp) return sp;
    sp = document.createElement('canvas'); sp.width = 64; sp.height = 64;
    const x = sp.getContext('2d');
    if (x) {
      const g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
      g.addColorStop(0, 'rgba(255, 218, 158, .9)');
      g.addColorStop(0.3, `rgba(${col[0]}, ${col[1]}, ${col[2]}, .72)`);
      g.addColorStop(0.66, `rgba(${col[0]}, ${col[1]}, ${col[2]}, .2)`);
      g.addColorStop(1, `rgba(${col[0]}, ${col[1]}, ${col[2]}, 0)`);
      x.fillStyle = g; x.fillRect(0, 0, 64, 64);
    }
    emberSprites.set(key, sp);
    return sp;
  }
  function spawnEmber() {
    if (embers.length >= 96) return;
    const rnd = Math.random;
    const hue = rnd();
    embers.push({
      x: rnd(),
      y: 1.02 + rnd() * 0.05,
      vx: (rnd() - 0.5) * 0.016,
      vy: -(0.038 + rnd() * 0.07),
      sway: 0.005 + rnd() * 0.014,
      ph: rnd() * Math.PI * 2,
      size: 1.2 + rnd() * 1.9, // 1.2~3.1px
      life: 0,
      dur: 2.3 + rnd() * 2.3,
      col: hue < 0.5 ? [255, 106, 42] : (hue < 0.82 ? [255, 166, 96] : [255, 62, 30]),
      alpha: 0.7 + rnd() * 0.3,
    });
  }
  function drawEmbers(dt, now) {
    const w = emberCanvas.width, h = emberCanvas.height;
    const ctx = emberCanvas.getContext('2d'); if (!ctx) return;
    ctx.clearRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'lighter';
    const t = now / 1000;
    for (let i = embers.length - 1; i >= 0; i--) {
      const e = embers[i];
      e.life += dt / e.dur;
      if (e.life >= 1 || e.y < -0.06) { embers.splice(i, 1); continue; }
      e.y += e.vy * dt;
      e.x += (e.vx + Math.sin(t * 0.9 + e.ph) * e.sway) * dt;
      const fade = e.life < 0.14 ? e.life / 0.14 : (1 - e.life) / 0.86;
      const alpha = clamp(e.alpha * fade * fade, 0, 1);
      const px = e.x * w, py = e.y * h;
      const rr = Math.max(1, e.size * (1 - e.life * 0.32));
      // 外圈暖色光晕（预渲染精灵，避免逐帧创建 radialGradient）
      const glowR = rr * 3.6;
      ctx.globalAlpha = alpha;
      ctx.drawImage(getEmberSprite(e.col), px - glowR, py - glowR, glowR * 2, glowR * 2);
      // 高亮火星核
      ctx.fillStyle = 'rgba(255, 236, 206, 1)';
      ctx.beginPath(); ctx.arc(px, py, rr, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
  }

  // ── 主循环（灯束 + 节拍 + 火星） ──
  function applyPulseCss(pulseNorm) {
    const p = Math.round(pulseNorm * 100) / 100;
    if (p === lastPulseCss) return;
    lastPulseCss = p;
    const alpha = 0.3 + 0.09 * p; // 基线 .30 → 最大 .39（+30%）
    document.documentElement.style.setProperty('--scene-pulse', p.toFixed(2));
    document.documentElement.style.setProperty('--scene-pulse-alpha', alpha.toFixed(3));
  }
  function resetPulseCss() {
    lastPulseCss = -1;
    applyPulseCss(0);
  }
  function drawBeams() {
    if (!beamsGl || beamsGl.destroyed) return;
    const lv = LEVELS[energy];
    const g = beamsGl;
    const pulse = 1 + env * 0.3 * lv.pulse; // 1.0 → 1.3（≤ +30%）
    g.gl.useProgram(g.prog);
    g.gl.uniform2f(g.u.uResolution, beamsCanvas.width, beamsCanvas.height);
    g.gl.uniform1f(g.u.uTime, g.time);
    g.gl.uniform1f(g.u.uSpeed, lv.speed);
    g.gl.uniform1f(g.u.uPulse, pulse);
    g.gl.uniform1f(g.u.uDensity, degrade >= 2 ? 0.5 : (degrade === 1 ? 0.76 : 1.0));
    g.gl.uniform1f(g.u.uOpacity, 1.1);
    g.gl.clearColor(0, 0, 0, 0); g.gl.clear(g.gl.COLOR_BUFFER_BIT);
    g.gl.drawArrays(g.gl.TRIANGLES, 0, 3);
  }
  function frame(now) {
    raf = 0;
    if (disposed || paused || reduced || mode !== 'webgl') return;
    const rawDt = clamp((now - (lastT || now)) / 1000, 0.001, 0.25);
    const dt = Math.min(rawDt, 0.05);
    lastT = now;
    const lv = LEVELS[energy];
    pulseDepth = lv.pulse;

    // 低频目标 → attack 80ms / release 400ms
    const target = readBassTarget();
    const prevEnv = env;
    if (target > env) env += (target - env) * (1 - Math.exp(-dt / 0.08));
    else env += (target - env) * (1 - Math.exp(-dt / 0.4));
    // 安全限速：限制脉冲上升/下降速率（满幅变化最慢约 0.45s，等效 ≤ ~1Hz，远低于 2Hz 上限）
    const maxStep = 2.2 * dt;
    env = clamp(env, prevEnv - maxStep, prevEnv + maxStep);
    env = clamp(env, 0, 1);
    if (env < 0.001) env = 0;

    // 灯束
    const g = beamsGl;
    if (!g) return;
    g.time += rawDt;
    drawBeams();
    // 面板辉光
    applyPulseCss(env * lv.pulse);
    // 火星（使用真实帧间隔，低帧率设备上火星密度也不缩水；单帧最多补 8 颗防突刺）
    spawnAcc += rawDt * 17 * lv.ember * (0.55 + 0.9 * env);
    const cap = degrade >= 2 ? 48 : (degrade === 1 ? 72 : 96);
    let burst = 0;
    while (spawnAcc >= 1 && burst < 8) { spawnAcc -= 1; burst++; if (embers.length < cap) spawnEmber(1); }
    if (spawnAcc > 4) spawnAcc = 4;
    drawEmbers(rawDt, now);

    // 低帧率自动降密（灯束数量/强度 + 火星密度）
    perfFrames++;
    if (now - perfStart > 2600) {
      const fps = perfFrames / ((now - perfStart) / 1000);
      perfFrames = 0; perfStart = now;
      if (fps < 45 && degrade < 2) { degrade++; layer.dataset.perf = 'lite' + degrade; }
      else if (degrade === 0) layer.dataset.perf = 'ok';
    }
    raf = requestAnimationFrame(frame);
  }
  function wake() {
    if (raf || disposed || paused || reduced || mode !== 'webgl') return;
    lastT = 0; perfFrames = 0; perfStart = performance.now();
    raf = requestAnimationFrame(frame);
  }
  function stopLoop() {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    releaseAnalyser();
  }

  // ── 降级 ──
  function switchToFallback(reason) {
    if (mode === 'fallback' && fallbackReason === reason) return;
    fallbackReason = reason;
    mode = 'fallback';
    root.dataset.mode = 'fallback';
    layer.dataset.mode = 'fallback';
    root.classList.add('is-fallback');
    emberOverlay.classList.add('is-off');
    stopLoop();
    destroyBeams();
    embers.length = 0;
    resetPulseCss();
    api.onFallback && api.onFallback(reason);
  }
  function upgradeFromFallback() {
    if (reduced || disposed) return;
    fallbackReason = '';
    mode = 'boot';
    root.classList.remove('is-fallback');
    root.dataset.mode = 'boot';
    layer.dataset.mode = 'boot';
    scheduleBeams();
  }

  // ── 生命周期接口 ──
  function setVisual(v) {
    if (!v || (v.loading && !v.image)) return;
    const key = vKey(v);
    if (key === visualKey) return;
    visualKey = key; visual = v;
    paintBackground(v);
  }
  function setParam(name, value) {
    if (name === 'workoutEnergy') {
      energy = clamp(Number(value) || 0, 0, 2);
      pulseDepth = LEVELS[energy].pulse;
    }
  }
  function setPaused(next) {
    paused = !!next;
    if (paused) { stopLoop(); }
    else if (mode === 'webgl') { wake(); }
    else if (mode === 'boot') scheduleBeams();
  }
  function setReduced(next) {
    const val = !!next;
    if (val === reduced) return;
    reduced = val;
    if (reduced) switchToFallback('reduced');
    else if (mode === 'fallback') upgradeFromFallback();
  }
  function onResize() {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (disposed) return;
      resizeBeams(); resizeEmbers();
      if (visual) paintBackground(visual, { initial: true });
    }, 180);
  }
  window.addEventListener('resize', onResize);

  paintBackground(visual, { initial: true });
  resizeEmbers();
  resetPulseCss();
  if (reduced) {
    switchToFallback('reduced');
  } else {
    // 先显示静态霓虹背景，WebGL 舞台灯束延迟到下一帧初始化
    root.dataset.mode = 'boot';
    layer.dataset.mode = 'boot';
    scheduleBeams();
  }

  return {
    setVisual,
    setParam,
    setPaused,
    setReduced,
    destroy() {
      if (disposed) return;
      disposed = true;
      clearTimeout(resizeTimer);
      stopLoop();
      window.removeEventListener('resize', onResize);
      destroyBeams();
      releaseAnalyser();
      resetPulseCss();
      try { document.documentElement.style.removeProperty('--scene-pulse'); document.documentElement.style.removeProperty('--scene-pulse-alpha'); } catch {}
      try { emberOverlay.remove(); } catch {}
      try { root.remove(); } catch {}
    },
  };
}
