/**
 * DeepAudio Commute Scene — v3.15 晨光车窗（通勤台）
 *
 * 远景层：当前专辑封面 blur≥30px + 晨光提亮偏暖 + 暖色偏移主色 + bokeh 横向漂移（右→左）
 * 物理层：Light Rays（React Bits Light Rays 思路的 vanilla WebGL2 移植，右上角暖金光束，30s+ 缓慢摆动）
 *        + 光尘粒子（60~90，暖白，小速度，仅光束锥形区域内可见）
 * 交互：车速三档（慢行/巡航/疾驰）联动 bokeh 漂移速度、光带扫过频率（环境音音量/音调由 SceneRenderer 处理）
 * 降级：prefers-reduced-motion / WebGL 不可用 → 静态暖光渐变 + CSS 光束/光带
 */
const DPR_MAX = 1.5;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
function hashStr(str) { let h = 2166136261 >>> 0; for (let i = 0; i < String(str).length; i++) { h ^= String(str).charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
function mulberry32(a) { return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function rgbToHsl(r, g, b) { r /= 255; g /= 255; b /= 255; const max = Math.max(r, g, b), min = Math.min(r, g, b); let h = 0, s = 0; const l = (max + min) / 2; const d = max - min; if (d > 0) { s = l > 0.5 ? d / (2 - max - min) : d / (max + min); if (max === r) h = (g - b) / d + (g < b ? 6 : 0); else if (max === g) h = (b - r) / d + 2; else h = (r - g) / d + 4; h *= 60; } return [h, s, l]; }
function hslToRgb(h, s, l) { h = ((h % 360) + 360) % 360 / 360; s = clamp(s, 0, 1); l = clamp(l, 0, 1); if (s === 0) { const c = Math.round(l * 255); return [c, c, c]; } const hue2 = (p, q, t) => { if (t < 0) t += 1; if (t > 1) t -= 1; if (t < 1 / 6) return p + (q - p) * 6 * t; if (t < 1 / 2) return q; if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6; return p; }; const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q; return [Math.round(hue2(p, q, h + 1 / 3) * 255), Math.round(hue2(p, q, h) * 255), Math.round(hue2(p, q, h - 1 / 3) * 255)]; }

const DRIFT_DUR = ['34s', '22s', '14s'];
const SWEEP_MIN = [25000, 18000, 15000];
const SWEEP_SPAN = [5000, 5000, 2500];
const RAY_ANGLE = 2.42; // 从右上角指向左下
const DUST_SPEED = 0.14;

const RAY_VS = `#version 300 es
const vec2 corners[3] = vec2[3](vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0));
void main() { gl_Position = vec4(corners[gl_VertexID], 0.0, 1.0); }`;
const RAY_FS = `#version 300 es
precision highp float;
uniform vec2 uResolution;
uniform float uTime;
uniform float uAngle;
uniform float uIntensity;
uniform float uDensity;
uniform float uBokeh;
out vec4 fragColor;
float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vnoise(vec2 p){ vec2 i=floor(p), f=p-i; vec2 w=f*f*f*(f*(f*6.0-15.0)+10.0); return mix(mix(hash(i),hash(i+vec2(1.0,0.0)),w.x), mix(hash(i+vec2(0.0,1.0)),hash(i+vec2(1.0,1.0)),w.x), w.y); }
void main(){
  vec2 uv = vec2(gl_FragCoord.x, uResolution.y - gl_FragCoord.y) / uResolution;
  float aspect = uResolution.x / max(uResolution.y, 1.0);
  vec2 origin = vec2(0.94, -0.08);
  vec2 p = (uv - origin) * vec2(aspect, 1.0);
  float dist = length(p);
  float ang = atan(p.y, p.x);
  float a = ang - uAngle;
  float cone = smoothstep(0.82, 0.06, abs(a));
  // 多条柔和光束（细微角度摆动 + 时间流动）
  float s1 = sin(a * 27.0 + 0.5 * sin(a * 9.0 + uTime * 0.22) + uTime * 0.16);
  float s2 = sin(a * 13.5 - 0.6 * sin(a * 4.0 - uTime * 0.12) + 1.7);
  float s3 = sin(a * 41.0 + uTime * 0.09 + 2.6);
  float b1 = pow(max(0.0, s1 * 0.5 + 0.5), 3.0);
  float b2 = pow(max(0.0, s2 * 0.5 + 0.5), 3.6);
  float b3 = pow(max(0.0, s3 * 0.5 + 0.5), 5.0) * 0.45;
  float beams = b1 * 0.62 + b2 * 0.62 + b3 * mix(0.0, 1.0, uDensity);
  float haze = mix(1.0, 0.45 + 0.85 * vnoise(vec2(a * 4.6 + uTime * 0.035, dist * 3.2 - uTime * 0.06)), 0.72);
  // 覆盖全屏的柔和衰减（近光源明亮、远处保留光束）
  float falloff = smoothstep(2.3, 0.05, dist) * (0.34 + 0.66 * exp(-dist * 0.58));
  float glow = exp(-dist * 3.2) * 0.5;
  float light = (beams * cone * 1.6 + glow * smoothstep(1.05, 0.0, abs(a))) * falloff * haze * uIntensity;
  vec3 warm = mix(vec3(1.0, 0.84, 0.6), vec3(1.0, 0.68, 0.34), 0.68);
  float alpha = clamp(light, 0.0, 0.64);
  // 晨光城市散景：4 个柔和暖光斑缓慢向左漂移（在光束 shader 内完成，替代全屏 DOM 渐变动画）
  float bok = 0.0;
  for (int i = 0; i < 4; i++) {
    float fi = float(i);
    vec2 c = vec2(fract(0.22 + fi * 0.27 - uTime * uBokeh * (0.65 + fi * 0.18)), 0.27 + fract(fi * 0.37 + 0.11) * 0.5);
    vec2 d = (uv - c) * vec2(aspect, 1.0);
    float rr = 0.026 + fract(fi * 0.61 + 0.2) * 0.032;
    float g = smoothstep(rr * 2.6, rr * 0.12, length(d));
    bok += g * g * (0.82 + 0.18 * sin(uTime * 0.5 + fi * 1.7));
  }
  float bokA = clamp(bok * 0.17, 0.0, 0.5);
  vec3 bokCol = vec3(1.0, 0.85, 0.6) * bokA;
  float outA = alpha + bokA * (1.0 - alpha);
  vec3 outC = warm * alpha + bokCol * (1.0 - alpha);
  fragColor = vec4(outC, outA);
}`;

export async function create(api) {
  const { layer } = api;
  const params = api.getParams ? api.getParams() : {};
  let speed = clamp(Number(params.commuteSpeed) || 0, 0, 2);
  let internalSpeed = speed;
  let disposed = false;
  let paused = false;
  let reduced = !!api.getReduced();
  let mode = 'boot';
  let visual = api.getVisual() || null;
  let visualKey = '';
  let fallbackReason = '';

  const root = document.createElement('div');
  root.className = 'commute-scene';
  root.innerHTML = `
    <div class="commute-bg-layers"></div>
    <div class="commute-bokeh" aria-hidden="true"></div>
    <div class="commute-fallback-rays" aria-hidden="true"></div>
    <div class="commute-sweep" aria-hidden="true"></div>
  `;
  layer.appendChild(root);
  const bgLayers = root.querySelector('.commute-bg-layers');
  const sweepEl = root.querySelector('.commute-sweep');
  // 光束位于 UI 之上的透明覆盖层：面板保持 blur(20px) 晨间玻璃，金色光束仍清晰可见
  const raysOverlay = document.createElement('div');
  raysOverlay.className = 'commute-rays-overlay';
  raysOverlay.setAttribute('aria-hidden', 'true');
  const raysCanvas = document.createElement('canvas');
  raysCanvas.className = 'commute-rays';
  {
    // 在插入 DOM 前完成初次尺寸设置，避免挂载后改 canvas.width 触发整页重排/重绘
    const s = Math.min(window.devicePixelRatio || 1, 1) * 0.75;
    raysCanvas.width = Math.max(1, Math.round((window.innerWidth || 1280) * s));
    raysCanvas.height = Math.max(1, Math.round((window.innerHeight || 800) * s));
  }
  raysOverlay.appendChild(raysCanvas);
  document.body.appendChild(raysOverlay);

  const dustOverlay = document.createElement('div');
  dustOverlay.className = 'commute-dust-overlay';
  dustOverlay.setAttribute('aria-hidden', 'true');
  const dustCanvas = document.createElement('canvas');
  dustOverlay.appendChild(dustCanvas);
  document.body.appendChild(dustOverlay);

  let bgCanvases = [];
  let bgTimer = 0;
  let raysGl = null;
  let raysRaf = 0;
  let raysPending = false;
  let dustSprite = null;
  let dustRaf = 0;
  let sweepTimer = 0;
  let sweepOffTimer = 0;
  let resizeTimer = 0;
  let dustParticles = [];
  let degrade = 0;
  let perfFrames = 0, perfStart = 0;
  const DUST_BASE = 78;

  const vKey = (v) => v ? ((v.fallback ? 'f:' : 'c:') + (v.src || '') + '|' + (v.seed || '')) : 'none';

  // ── 晨光封面背景 ──
  function bgSize() {
    const vw = Math.max(320, window.innerWidth || 1280), vh = Math.max(240, window.innerHeight || 800);
    // 背景经过重度模糊：用低分辨率合成后由浏览器放大，切台合成耗时降到约 1/5
    const bw = Math.min(560, Math.max(360, Math.round(vw * 0.4)));
    return { bw, bh: Math.max(200, Math.round(bw * vh / vw)) };
  }
  function warmAccent(v) {
    const p = v && v.palette && v.palette.accent;
    const base = p || [188, 158, 122];
    const [h, s, l] = rgbToHsl(base[0], base[1], base[2]);
    const diff = ((h - 36 + 540) % 360) - 180;
    return hslToRgb(36 + diff * 0.22, clamp(s * 0.9 + 0.2, 0.45, 0.72), clamp(l, 0.62, 0.74));
  }
  function composeBackground(v, w, h) {
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const ctx = c.getContext('2d'); if (!ctx) return c;
    const bg = ctx.createLinearGradient(0, 0, w * 0.8, h);
    bg.addColorStop(0, '#FBE9CE'); bg.addColorStop(0.5, '#F0D2A6'); bg.addColorStop(1, '#E2BB86');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h);
    const img = v && v.image;
    if (img) {
      const iw = img.naturalWidth || img.width || 1, ih = img.naturalHeight || img.height || 1;
      const sc = Math.max(w / iw, h / ih) * 1.1;
      const dw = iw * sc, dh = ih * sc, dx = (w - dw) / 2, dy = (h - dh) / 2;
      ctx.save();
      // 晨光滤镜：偏暖、提亮（浅色/冷色封面也会被染成清晨金色）
      try { ctx.filter = `blur(${Math.max(11, h * 0.04)}px) brightness(1.1) saturate(1.28) sepia(.38) hue-rotate(-14deg)`; } catch {}
      ctx.globalAlpha = 0.9;
      ctx.drawImage(img, dx, dy, dw, dh);
      ctx.restore();
    } else {
      const rg = ctx.createRadialGradient(w * 0.25, h * 0.25, 0, w * 0.25, h * 0.25, w * 0.7);
      rg.addColorStop(0, 'rgba(255, 236, 200, .9)'); rg.addColorStop(1, 'rgba(230, 195, 145, 0)');
      ctx.fillStyle = rg; ctx.fillRect(0, 0, w, h);
    }
    // 暖金晨光罩染
    ctx.fillStyle = 'rgba(255, 190, 112, .16)'; ctx.fillRect(0, 0, w, h);
    // 晨光滤镜：从右上角洒入的暖光
    const sun = ctx.createRadialGradient(w * 0.94, h * 0.02, 0, w * 0.94, h * 0.02, Math.max(w, h) * 0.98);
    sun.addColorStop(0, 'rgba(255, 232, 176, .88)');
    sun.addColorStop(0.34, 'rgba(255, 208, 138, .46)');
    sun.addColorStop(1, 'rgba(255, 216, 160, 0)');
    ctx.fillStyle = sun; ctx.fillRect(0, 0, w, h);
    ctx.save();
    ctx.globalCompositeOperation = 'soft-light';
    const wa = warmAccent(v);
    ctx.fillStyle = `rgba(${wa[0]}, ${wa[1]}, ${wa[2]}, .42)`;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
    const warmSheen = ctx.createLinearGradient(0, 0, 0, h);
    warmSheen.addColorStop(0, 'rgba(255, 242, 214, .28)');
    warmSheen.addColorStop(0.5, 'rgba(255, 224, 184, .06)');
    warmSheen.addColorStop(1, 'rgba(120, 78, 34, .2)');
    ctx.fillStyle = warmSheen; ctx.fillRect(0, 0, w, h);
    const vig = ctx.createRadialGradient(w * 0.5, h * 0.46, Math.min(w, h) * 0.3, w * 0.5, h * 0.5, Math.max(w, h) * 0.8);
    vig.addColorStop(0, 'rgba(0,0,0,0)'); vig.addColorStop(1, 'rgba(96, 62, 24, .28)');
    ctx.fillStyle = vig; ctx.fillRect(0, 0, w, h);
    return c;
  }
  function paintBackground(v, { initial = false } = {}) {
    const { bw, bh } = bgSize();
    const c = composeBackground(v, bw, bh);
    c.className = 'commute-bg-layer';
    if (initial) {
      bgLayers.querySelectorAll('.commute-bg-layer').forEach((el) => el.remove());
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
  function clearBackgrounds() {
    clearTimeout(bgTimer);
    bgLayers.innerHTML = '';
    bgCanvases = [];
  }

  // ── Light Rays (WebGL2) ──
  function compile(gl, type, src) {
    const sh = gl.createShader(type); gl.shaderSource(sh, src); gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) { console.warn('[commute] shader:', gl.getShaderInfoLog(sh)); gl.deleteShader(sh); return null; }
    return sh;
  }
  function initRays() {
    if (raysGl || reduced) return !!raysGl;
    try {
      const gl = raysCanvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false });
      if (!gl) throw new Error('no_webgl2');
      const vs = compile(gl, gl.VERTEX_SHADER, RAY_VS);
      const fs = compile(gl, gl.FRAGMENT_SHADER, RAY_FS);
      if (!vs || !fs) throw new Error('shader_compile');
      const prog = gl.createProgram(); gl.attachShader(prog, vs); gl.attachShader(prog, fs); gl.linkProgram(prog);
      gl.deleteShader(vs); gl.deleteShader(fs);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error('link');
      const u = {};
      for (const name of ['uResolution', 'uTime', 'uAngle', 'uIntensity', 'uDensity', 'uBokeh']) u[name] = gl.getUniformLocation(prog, name);
      raysGl = { gl, prog, u, time: 0, last: 0, running: false, starting: false };
      resizeRays();
      mode = 'webgl';
      root.dataset.mode = 'webgl';
      layer.dataset.mode = 'webgl';
      root.classList.remove('is-fallback');
      raysOverlay.classList.remove('is-off');
      if (fallbackReason) { delete layer.dataset.fallback; fallbackReason = ''; }
      api.onReady && api.onReady();
      if (!paused) resumeRays();
      dustOverlay.classList.toggle('is-off', false);
      return true;
    } catch (e) {
      raysGl = null;
      switchToFallback('webgl');
      return false;
    }
  }
  function scheduleRays() {
    if (raysGl || raysPending || reduced || disposed) return;
    raysPending = true;
    requestAnimationFrame(() => setTimeout(() => {
      raysPending = false;
      if (disposed || paused || reduced || raysGl) return;
      initRays();
    }, 0));
  }
  function resizeRays() {
    if (!raysGl) return;
    const vw = Math.max(1, window.innerWidth), vh = Math.max(1, window.innerHeight);
    // 光束柔和，内部固定按 CSS 尺寸 0.75x 渲染后放大（≤ DPR_MAX 上限，高 DPI 下同样轻量）
    const s = Math.min(window.devicePixelRatio || 1, 1) * 0.75;
    const w = Math.max(1, Math.round(vw * s)), h = Math.max(1, Math.round(vh * s));
    if (raysCanvas.width !== w || raysCanvas.height !== h) { raysCanvas.width = w; raysCanvas.height = h; }
    raysGl.gl.viewport(0, 0, w, h);
    drawRays();
  }
  function drawRays() {
    if (!raysGl || raysGl.destroyed) return;
    const g = raysGl;
    g.gl.useProgram(g.prog);
    g.gl.uniform2f(g.u.uResolution, raysCanvas.width, raysCanvas.height);
    g.gl.uniform1f(g.u.uTime, g.time);
    g.gl.uniform1f(g.u.uAngle, RAY_ANGLE + Math.sin((g.time * Math.PI * 2) / 34) * 0.075);
    g.gl.uniform1f(g.u.uIntensity, 1.06 * (1 - degrade * 0.15));
    g.gl.uniform1f(g.u.uDensity, degrade >= 1 ? 0.55 : 1.0);
    g.gl.uniform1f(g.u.uBokeh, [0.014, 0.022, 0.032][speed] * (degrade >= 2 ? 0.5 : 1));
    g.gl.clearColor(0, 0, 0, 0); g.gl.clear(g.gl.COLOR_BUFFER_BIT);
    g.gl.drawArrays(g.gl.TRIANGLES, 0, 3);
  }
  function raysFrame(now) {
    if (!raysGl || disposed || paused || reduced) { if (raysGl) raysGl.running = false; raysRaf = 0; dustRaf = 0; return; }
    const g = raysGl;
    if (!g.last) g.last = now;
    const dt = clamp((now - g.last) / 1000, 0.001, 0.05);
    g.last = now;
    g.time += dt;
    drawRays();
    // 低帧率自动降密
    perfFrames++;
    if (now - perfStart > 2600) {
      const fps = perfFrames / ((now - perfStart) / 1000);
      perfFrames = 0; perfStart = now;
      if (fps < 45 && degrade < 2) { degrade++; layer.dataset.perf = 'lite' + degrade; trimDust(); }
      else if (degrade === 0) layer.dataset.perf = 'ok';
    }
    raysRaf = requestAnimationFrame(raysFrame);
  }
  function resumeRays() {
    if (!raysGl || disposed || paused) return;
    raysGl.running = true; raysGl.last = 0;
    if (!raysRaf) { perfFrames = 0; perfStart = performance.now(); raysRaf = requestAnimationFrame(raysFrame); }
    resumeDust();
  }
  function pauseRays() {
    if (raysRaf) cancelAnimationFrame(raysRaf);
    if (dustRaf) cancelAnimationFrame(dustRaf);
    raysRaf = 0; dustRaf = 0;
    if (raysGl) raysGl.running = false;
  }
  function destroyRays() {
    pauseRays();
    if (!raysGl) return;
    const g = raysGl; g.destroyed = true;
    try { g.gl.deleteProgram(g.prog); } catch {}
    try { g.gl.getExtension('WEBGL_lose_context')?.loseContext(); } catch {}
    raysGl = null;
  }

  // ── 光尘粒子（2D canvas overlay，仅光束区域内可见） ──
  function resizeDust() {
    const s = Math.min(window.devicePixelRatio || 1, 1);
    const w = Math.max(1, Math.round((window.innerWidth || 1280) * s));
    const h = Math.max(1, Math.round((window.innerHeight || 800) * s));
    if (dustCanvas.width !== w || dustCanvas.height !== h) { dustCanvas.width = w; dustCanvas.height = h; }
  }
  function getDustSprite() {
    if (dustSprite) return dustSprite;
    const c = document.createElement('canvas'); c.width = 64; c.height = 64;
    const x = c.getContext('2d');
    if (x) {
      const g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
      g.addColorStop(0, 'rgba(255, 248, 226, 1)');
      g.addColorStop(0.32, 'rgba(255, 228, 178, .78)');
      g.addColorStop(0.68, 'rgba(255, 216, 156, .24)');
      g.addColorStop(1, 'rgba(255, 214, 150, 0)');
      x.fillStyle = g; x.fillRect(0, 0, 64, 64);
    }
    dustSprite = c;
    return c;
  }
  function dustTarget() {
    const base = [78, 66, 54][speed] || 78;
    return degrade ? Math.max(22, Math.round(base * (degrade === 1 ? 0.66 : 0.42))) : base;
  }
  function seedDust(n) {
    const rnd = mulberry32(8801 + n);
    dustParticles = [];
    for (let i = 0; i < n; i++) {
      dustParticles.push({
        x: rnd(), y: rnd(),
        r: 1.3 + rnd() * 2.1,
        a: 0.3 + rnd() * 0.55,
        ph: rnd() * Math.PI * 2,
        sp: 0.6 + rnd() * 0.8,
        vx: -(2 + rnd() * 6),
        vy: -(1 + rnd() * 3),
        wob: 0.4 + rnd() * 1.1,
      });
    }
  }
  function trimDust() {
    const target = dustTarget();
    while (dustParticles.length > target) dustParticles.pop();
    while (dustParticles.length < target) {
      const rnd = Math.random;
      dustParticles.push({ x: rnd(), y: rnd(), r: 1.0 + rnd() * 1.9, a: 0.22 + rnd() * 0.5, ph: rnd() * 6.28, sp: 0.6 + rnd() * 0.8, vx: -(2 + rnd() * 6), vy: -(1 + rnd() * 3), wob: 0.4 + rnd() * 1.1 });
    }
  }
  function dustMask(nx, ny, aspect) {
    // 与光束一致的右上角锥形遮罩（屏幕坐标 y 向下）
    const px = (nx - 0.94) * aspect, py = ny + 0.08;
    const ang = Math.atan2(py, px);
    let diff = Math.abs(ang - RAY_ANGLE);
    if (diff > Math.PI) diff = Math.PI * 2 - diff;
    return clamp(1 - (diff - 0.12) / 0.52, 0, 1);
  }
  function dustTick(now) {
    dustRaf = 0;
    if (disposed || paused || reduced || mode !== 'webgl') return;
    const w = dustCanvas.width, h = dustCanvas.height;
    const ctx = dustCanvas.getContext('2d');
    if (!ctx) return;
    const dt = clamp((now - (dustTick._last || now)) / 1000, 0.001, 0.05);
    dustTick._last = now;
    ctx.clearRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'lighter';
    const aspect = w / Math.max(h, 1);
    const t = now / 1000;
    for (const p of dustParticles) {
      // 极慢漂浮（远低于 0.2 的速度上限）
      p.x += p.vx * p.sp * DUST_SPEED * 0.02 * dt;
      p.y += (p.vy * p.sp * DUST_SPEED * 0.02 + Math.sin(t * 0.35 * p.sp + p.ph) * 0.0025) * dt;
      if (p.x < -0.05) p.x += 1.1; if (p.x > 1.05) p.x -= 1.1;
      if (p.y < -0.05) p.y += 1.1; if (p.y > 1.05) p.y -= 1.1;
      const mask = dustMask(p.x, p.y, aspect);
      if (mask <= 0.02) continue;
      const tw = 0.62 + 0.38 * Math.sin(t * p.sp * 1.1 + p.ph);
      const alpha = p.a * mask * tw;
      if (alpha <= 0.01) continue;
      const px = p.x * w, py = p.y * h;
      const radius = p.r * 1.2;
      const size = radius * 5.6;
      ctx.globalAlpha = Math.min(1, alpha * 1.25);
      ctx.drawImage(getDustSprite(), px - size / 2, py - size / 2, size, size);
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    dustRaf = requestAnimationFrame(dustTick);
  }
  function resumeDust() {
    if (disposed || paused || reduced || mode !== 'webgl') return;
    if (!dustRaf) { dustTick._last = 0; dustRaf = requestAnimationFrame(dustTick); }
  }

  // ── 光带扫过（15–30s 一条，≤400ms，峰值透明度 ≤0.25） ──
  function scheduleSweep() {
    clearTimeout(sweepTimer);
    if (disposed) return;
    const delay = SWEEP_MIN[speed] + Math.random() * SWEEP_SPAN[speed];
    sweepTimer = setTimeout(() => {
      if (!disposed && !paused && !reduced) {
        sweepEl.classList.remove('is-sweeping');
        void sweepEl.offsetWidth;
        sweepEl.classList.add('is-sweeping');
        clearTimeout(sweepOffTimer);
        sweepOffTimer = setTimeout(() => sweepEl.classList.remove('is-sweeping'), 460);
      }
      scheduleSweep();
    }, delay);
  }
  function applySpeed() {
    root.style.setProperty('--commute-drift-dur', DRIFT_DUR[speed] || DRIFT_DUR[1]);
    trimDust();
  }

  // ── 降级 ──
  function switchToFallback(reason) {
    if (mode === 'fallback' && fallbackReason === reason) return;
    fallbackReason = reason;
    mode = 'fallback';
    root.dataset.mode = 'fallback';
    layer.dataset.mode = 'fallback';
    root.classList.add('is-fallback');
    raysOverlay.classList.add('is-off');
    dustOverlay.classList.add('is-off');
    destroyRays();
    pauseDust();
    api.onFallback && api.onFallback(reason);
  }
  function pauseDust() { if (dustRaf) cancelAnimationFrame(dustRaf); dustRaf = 0; }
  function upgradeFromFallback() {
    if (reduced || disposed) return;
    fallbackReason = '';
    mode = 'boot';
    root.classList.remove('is-fallback');
    root.dataset.mode = 'boot';
    layer.dataset.mode = 'boot';
    raysOverlay.classList.remove('is-off');
    scheduleRays();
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
    if (name === 'commuteSpeed') {
      const next = clamp(Number(value) || 0, 0, 2);
      if (next === speed) return;
      speed = next;
      if (reduced) applySpeed(); else applySpeed();
      scheduleSweep();
    }
  }
  function setPaused(next) {
    paused = !!next;
    if (paused) { pauseRays(); pauseDust(); }
    else if (mode === 'webgl') resumeRays();
    else if (mode === 'boot') scheduleRays();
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
      resizeRays(); resizeDust();
      if (visual) paintBackground(visual, { initial: true });
    }, 180);
  }
  window.addEventListener('resize', onResize);

  // ── 初始化 ──
  applySpeed();
  paintBackground(visual, { initial: true });
  resizeDust();
  if (reduced) {
    switchToFallback('reduced');
  } else {
    // 先显示静态晨光背景，WebGL 光束/光尘延迟到下一帧初始化，切台瞬间不阻塞
    root.dataset.mode = 'boot';
    layer.dataset.mode = 'boot';
    seedDust(dustTarget());
    scheduleRays();
  }
  scheduleSweep();

  return {
    setVisual,
    setParam,
    setPaused,
    setReduced,
    destroy() {
      if (disposed) return;
      disposed = true;
      clearTimeout(sweepTimer); clearTimeout(sweepOffTimer); clearTimeout(resizeTimer);
      pauseRays(); pauseDust();
      window.removeEventListener('resize', onResize);
      destroyRays();
      clearBackgrounds();
      try { dustOverlay.remove(); } catch {}
      try { raysOverlay.remove(); } catch {}
      try { root.remove(); } catch {}
    },
  };
}
