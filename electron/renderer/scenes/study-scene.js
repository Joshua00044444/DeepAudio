/**
 * DeepAudio Study Scene — v3.15 深流自习室（专注台）
 *
 * 远景层：专辑封面 blur 40px + 大幅降饱和（saturation 0.3）+ 压暗 + 深青渐变（#06110f → #0a1a18）
 *        + 主色降饱和 70% 极淡色调叠加；切歌 3s 缓慢渐变
 * 物理层：Aurora（React Bits Aurora 思路的 vanilla WebGL2 移植；青绿 stops、低幅度、speed<0.3、仅上部 1/3）
 *        + 极稀疏浮尘（≤30，speed 0.1，冷白低透明度、无鼠标互动）
 * 加分：画面边缘呼吸光晕（6s：4s 渐亮 / 2s 渐暗，峰值 ≤0.12，可在 HUD 关闭）
 * 氛围两档（近乎静默 / 标准）：控制极光 amplitude 与粒子数量
 * 降级：prefers-reduced-motion / WebGL 不可用 → 静态深青渐变（关闭极光/呼吸光晕/浮尘）
 */
const DPR_MAX = 1.5;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
function hashStr(str) { let h = 2166136261 >>> 0; for (let i = 0; i < String(str).length; i++) { h ^= String(str).charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
function mulberry32(a) { return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function rgbToHsl(r, g, b) { r /= 255; g /= 255; b /= 255; const max = Math.max(r, g, b), min = Math.min(r, g, b); let h = 0, s = 0; const l = (max + min) / 2; const d = max - min; if (d > 0) { s = l > 0.5 ? d / (2 - max - min) : d / (max + min); if (max === r) h = (g - b) / d + (g < b ? 6 : 0); else if (max === g) h = (b - r) / d + 2; else h = (r - g) / d + 4; h *= 60; } return [h, s, l]; }
function hslToRgb(h, s, l) { h = ((h % 360) + 360) % 360 / 360; s = clamp(s, 0, 1); l = clamp(l, 0, 1); if (s === 0) { const c = Math.round(l * 255); return [c, c, c]; } const hue2 = (p, q, t) => { if (t < 0) t += 1; if (t > 1) t -= 1; if (t < 1 / 6) return p + (q - p) * 6 * t; if (t < 1 / 2) return q; if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6; return p; }; const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q; return [Math.round(hue2(p, q, h + 1 / 3) * 255), Math.round(hue2(p, q, h) * 255), Math.round(hue2(p, q, h - 1 / 3) * 255)]; }

const LEVELS = [
  { amp: 0.55, dust: 9, aurora: 0.62, speed: 0.16 },
  { amp: 1.0, dust: 22, aurora: 0.82, speed: 0.24 },
];
const AURORA_VS = `#version 300 es
const vec2 corners[3] = vec2[3](vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0));
void main() { gl_Position = vec4(corners[gl_VertexID], 0.0, 1.0); }`;
const AURORA_FS = `#version 300 es
precision highp float;
uniform vec2 uResolution;
uniform float uTime;
uniform float uAmp;
uniform float uSpeed;
uniform float uOpacity;
out vec4 fragColor;
vec3 permute(vec3 x){ return mod(((x * 34.0) + 1.0) * x, 289.0); }
float snoise(vec2 v){
  const vec4 C = vec4(0.211324865405187, 0.366025403784439, -0.577350269189626, 0.024390243902439);
  vec2 i = floor(v + dot(v, C.yy));
  vec2 x0 = v - i + dot(i, C.xx);
  vec2 i1 = (x0.x > x0.y) ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  vec4 x12 = x0.xyxy + C.xxzz; x12.xy -= i1;
  i = mod(i, 289.0);
  vec3 p = permute(permute(i.y + vec3(0.0, i1.y, 1.0)) + i.x + vec3(0.0, i1.x, 1.0));
  vec3 m = max(0.5 - vec3(dot(x0, x0), dot(x12.xy, x12.xy), dot(x12.zw, x12.zw)), 0.0);
  m = m * m; m = m * m;
  vec3 x = 2.0 * fract(p * C.www) - 1.0;
  vec3 h = abs(x) - 0.5;
  vec3 ox = floor(x + 0.5);
  vec3 a0 = x - ox;
  m *= 1.79284291400159 - 0.85373472095314 * (a0 * a0 + h * h);
  vec3 g;
  g.x = a0.x * x0.x + h.x * x0.y;
  g.yz = a0.yz * x12.xz + h.yz * x12.yw;
  return 130.0 * dot(m, g);
}
float sm5(float a, float b, float x){ float t = clamp((x - a) / (b - a), 0.0, 1.0); return t*t*t*(t*(t*6.0-15.0)+10.0); }
vec3 ramp(float t){
  vec3 a = vec3(0.10, 0.38, 0.33); // 青绿系（比 #0e3b34 略亮以穿过深色玻璃）
  vec3 b = vec3(0.14, 0.56, 0.56); // #14555a 系
  vec3 c = vec3(0.24, 0.78, 0.66); // #1f7a68 系
  t = clamp(t, 0.0, 1.0);
  return t < 0.5 ? mix(a, b, t * 2.0) : mix(b, c, (t - 0.5) * 2.0);
}
void main(){
  vec2 frag = gl_FragCoord.xy;
  float y = 1.0 - frag.y / uResolution.y; // 0 顶部
  float u = frag.x / uResolution.x;
  float aspect = uResolution.x / max(uResolution.y, 1.0);
  float X = (frag.x - uResolution.x * 0.5) / uResolution.y;
  float t = uTime * uSpeed * 4.0;
  vec3 glow = vec3(0.0);
  for (int k = 0; k < 3; k++) {
    float layer = float(k);
    float seed = layer * 13.7;
    float pace = t * (1.0 - layer * 0.18);
    float warp = snoise(vec2(X * 0.58 + pace * 0.16 + seed, pace * 0.35 + seed));
    float wave = snoise(vec2(X * 0.98 + warp * 0.38 - pace * 0.2 + seed, pace * 0.4 - seed)) * 0.72
               + snoise(vec2(X * 2.05 + warp * 0.5 + pace * 0.26 - seed, pace * 0.5 + seed * 0.5)) * 0.28;
    float hem = 0.1 + layer * 0.085 + wave * 0.2 * uAmp;
    float soft = 0.04 + 0.12 * (1.0 + layer * 0.9);
    float rise = hem - y;
    float body = pow(sm5(-soft - 0.16, 0.24 + soft * 0.6, rise), 1.5);
    float lobes = 0.84 + 0.16 * snoise(vec2(X * 0.9 - pace * 0.16 + seed, y * 0.3 + pace * 0.3));
    float alpha = body * lobes * (layer < 0.5 ? 1.0 : 0.42 / layer);
    vec3 tint = ramp(u * 0.9 + 0.08 * sin(pace * 0.45 + layer * 2.3) + layer * 0.11 + max(rise, 0.0) * 0.08);
    glow = 1.0 - (1.0 - glow) * (1.0 - tint * alpha);
  }
  // 只占据画面上部 1/3（向下柔化淡出）
  float topMask = 1.0 - sm5(0.24, 0.45, y);
  vec3 col = glow * topMask * uOpacity;
  float maxc = max(col.r, max(col.g, col.b));
  float alpha = clamp(maxc * 2.1, 0.0, 0.72);
  vec3 straight = maxc > 0.001 ? col / maxc : vec3(0.0);
  // 提亮青绿，避免深色玻璃下过暗
  straight = mix(straight, vec3(0.36, 0.86, 0.72), 0.25);
  fragColor = vec4(straight * alpha, alpha);
}`.replace('ss(0.22, 0.42, y)', 'sm5(0.22, 0.42, y)');

export async function create(api) {
  const { layer } = api;
  const p0 = api.getParams ? api.getParams() : {};
  let atm = clamp(Number(p0.studyAtm) || 0, 0, 1);
  let breath = p0.studyBreath !== false;
  let disposed = false;
  let paused = false;
  let reduced = !!api.getReduced();
  let mode = 'boot';
  let visual = api.getVisual() || null;
  let visualKey = '';
  let fallbackReason = '';

  const root = document.createElement('div');
  root.className = 'study-scene';
  root.innerHTML = `
    <div class="study-bg-layers"></div>
    <div class="study-aurora-fallback" aria-hidden="true"></div>
    <canvas class="study-dust" aria-hidden="true"></canvas>
  `;
  const bgLayers = root.querySelector('.study-bg-layers');
  const auroraCanvas = document.createElement('canvas');
  auroraCanvas.className = 'study-aurora';
  auroraCanvas.setAttribute('aria-hidden', 'true');
  {
    // 插入 DOM 前先定好初始低分辨率尺寸，避免挂载后设置 canvas.width 触发同步重绘
    const vw = Math.max(1, window.innerWidth || 1280), vh = Math.max(1, window.innerHeight || 800);
    const w = Math.min(680, Math.max(360, Math.round(vw * 0.45)));
    auroraCanvas.width = w;
    auroraCanvas.height = Math.max(1, Math.round(w * vh / vw));
  }
  root.insertBefore(auroraCanvas, root.querySelector('.study-aurora-fallback'));
  layer.appendChild(root);
  const dustCanvas = root.querySelector('.study-dust');

  const haloEl = document.createElement('div');
  haloEl.className = 'study-edge-halo';
  haloEl.setAttribute('aria-hidden', 'true');
  document.body.appendChild(haloEl);

  let bgCanvases = [];
  let auroraGl = null;
  let auroraPending = false;
  let dustSprite = null;
  let raf = 0;
  let resizeTimer = 0;
  let lastT = 0;
  let dustParticles = [];
  let degrade = 0;
  let perfFrames = 0, perfStart = 0;

  const vKey = (v) => v ? ((v.fallback ? 'f:' : 'c:') + (v.src || '') + '|' + (v.seed || '')) : 'none';

  // ── 深青封面背景 ──
  function bgSize() {
    const vw = Math.max(320, window.innerWidth || 1280), vh = Math.max(240, window.innerHeight || 800);
    // 背景经过重度模糊：用低分辨率合成后由浏览器放大，切台合成耗时降到约 1/5
    const bw = Math.min(560, Math.max(360, Math.round(vw * 0.4)));
    return { bw, bh: Math.max(200, Math.round(bw * vh / vw)) };
  }
  function faintAccent(v) {
    const p = v && v.palette && v.palette.accent;
    const base = p || [76, 150, 130];
    const [h, s, l] = rgbToHsl(base[0], base[1], base[2]);
    return hslToRgb(h, clamp(s * 0.3, 0.06, 0.24), clamp(l, 0.56, 0.66));
  }
  function composeBackground(v, w, h) {
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const ctx = c.getContext('2d'); if (!ctx) return c;
    const bg = ctx.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#06110F'); bg.addColorStop(0.55, '#081714'); bg.addColorStop(1, '#0A1A18');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h);
    const img = v && v.image;
    if (img) {
      const iw = img.naturalWidth || img.width || 1, ih = img.naturalHeight || img.height || 1;
      const sc = Math.max(w / iw, h / ih) * 1.1;
      const dw = iw * sc, dh = ih * sc, dx = (w - dw) / 2, dy = (h - dh) / 2;
      ctx.save();
      try { ctx.filter = `blur(${Math.max(12, h * 0.045)}px) brightness(.5) saturate(.3)`; } catch {}
      ctx.globalAlpha = 0.55;
      ctx.drawImage(img, dx, dy, dw, dh);
      ctx.restore();
    }
    const teal = ctx.createLinearGradient(0, 0, 0, h);
    teal.addColorStop(0, 'rgba(6, 17, 15, .46)');
    teal.addColorStop(0.5, 'rgba(8, 24, 21, .34)');
    teal.addColorStop(1, 'rgba(10, 26, 24, .6)');
    ctx.fillStyle = teal; ctx.fillRect(0, 0, w, h);
    ctx.save();
    ctx.globalCompositeOperation = 'soft-light';
    const fa = faintAccent(v);
    ctx.fillStyle = `rgba(${fa[0]}, ${fa[1]}, ${fa[2]}, .2)`;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
    const glow = ctx.createRadialGradient(w * 0.28, 0, 0, w * 0.28, 0, h * 0.6);
    glow.addColorStop(0, 'rgba(31, 122, 104, .18)'); glow.addColorStop(1, 'rgba(6, 17, 15, 0)');
    ctx.fillStyle = glow; ctx.fillRect(0, 0, w, h);
    const vig = ctx.createRadialGradient(w * 0.5, h * 0.5, Math.min(w, h) * 0.32, w * 0.5, h * 0.5, Math.max(w, h) * 0.82);
    vig.addColorStop(0, 'rgba(0,0,0,0)'); vig.addColorStop(1, 'rgba(0, 5, 4, .6)');
    ctx.fillStyle = vig; ctx.fillRect(0, 0, w, h);
    return c;
  }
  function paintBackground(v, { initial = false } = {}) {
    const { bw, bh } = bgSize();
    const c = composeBackground(v, bw, bh);
    c.className = 'study-bg-layer';
    if (initial) {
      bgLayers.querySelectorAll('.study-bg-layer').forEach((el) => el.remove());
      bgLayers.appendChild(c);
      requestAnimationFrame(() => c.classList.add('on'));
      bgCanvases = [c];
      return;
    }
    // 切歌 3 秒缓慢渐变（比其他台更慢更无感）
    c.style.opacity = '0';
    bgLayers.appendChild(c);
    requestAnimationFrame(() => { if (!disposed) c.style.opacity = '1'; });
    bgCanvases.push(c);
    bgCanvases = bgCanvases.filter((x) => {
      if (x === c) return true;
      x.classList.add('fading');
      setTimeout(() => { try { x.remove(); } catch {} }, 3150);
      return false;
    });
  }

  // ── Aurora WebGL2 ──
  function compile(gl, type, src) {
    const sh = gl.createShader(type); gl.shaderSource(sh, src); gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) { console.warn('[study] shader:', gl.getShaderInfoLog(sh)); gl.deleteShader(sh); return null; }
    return sh;
  }
  function resizeAurora() {
    if (!auroraGl) return;
    const vw = Math.max(1, window.innerWidth), vh = Math.max(1, window.innerHeight);
    // 极光为柔和大面积渐变：内部按约 0.45x 宽度渲染后放大（每像素 9 次 snoise，降分辨率收益最大）
    const w = Math.min(680, Math.max(360, Math.round(vw * 0.45)));
    const h = Math.max(1, Math.round(w * vh / vw));
    if (auroraCanvas.width !== w || auroraCanvas.height !== h) { auroraCanvas.width = w; auroraCanvas.height = h; }
    auroraGl.gl.viewport(0, 0, w, h);
  }
  function scheduleAurora() {
    if (auroraGl || auroraPending || reduced || disposed) return;
    auroraPending = true;
    requestAnimationFrame(() => setTimeout(() => {
      auroraPending = false;
      if (disposed || paused || reduced || auroraGl) return;
      if (initAurora()) { seedDust(); wake(); }
    }, 0));
  }
  function initAurora() {
    if (auroraGl || reduced) return !!auroraGl;
    try {
      const gl = auroraCanvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false });
      if (!gl) throw new Error('no_webgl2');
      const vs = compile(gl, gl.VERTEX_SHADER, AURORA_VS), fs = compile(gl, gl.FRAGMENT_SHADER, AURORA_FS);
      if (!vs || !fs) throw new Error('shader');
      const prog = gl.createProgram(); gl.attachShader(prog, vs); gl.attachShader(prog, fs); gl.linkProgram(prog);
      gl.deleteShader(vs); gl.deleteShader(fs);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error('link');
      const u = {};
      for (const n of ['uResolution', 'uTime', 'uAmp', 'uSpeed', 'uOpacity']) u[n] = gl.getUniformLocation(prog, n);
      auroraGl = { gl, prog, u, time: 0, destroyed: false };
      resizeAurora();
      mode = 'webgl';
      root.dataset.mode = 'webgl';
      layer.dataset.mode = 'webgl';
      root.classList.remove('is-fallback');
      if (fallbackReason) { delete layer.dataset.fallback; fallbackReason = ''; }
      api.onReady && api.onReady();
      applyHalo();
      if (!paused) wake();
      return true;
    } catch (e) {
      auroraGl = null;
      switchToFallback('webgl');
      return false;
    }
  }
  function destroyAurora() {
    if (!auroraGl) return;
    const g = auroraGl; g.destroyed = true;
    try { g.gl.deleteProgram(g.prog); } catch {}
    try { g.gl.getExtension('WEBGL_lose_context')?.loseContext(); } catch {}
    auroraGl = null;
  }

  // ── 浮尘（极稀疏、无鼠标互动） ──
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
      g.addColorStop(0, 'rgba(222, 244, 238, 1)');
      g.addColorStop(0.5, 'rgba(196, 230, 222, .55)');
      g.addColorStop(1, 'rgba(180, 220, 210, 0)');
      x.fillStyle = g; x.fillRect(0, 0, 64, 64);
    }
    dustSprite = c;
    return c;
  }
  function dustTarget() {
    const base = (LEVELS[atm] || LEVELS[1]).dust;
    if (degrade >= 2) return Math.min(base, 5);
    if (degrade === 1) return Math.min(base, 12);
    return base;
  }
  function seedDust() {
    const n = dustTarget();
    const rnd = mulberry32(1058 + n * 7);
    dustParticles = [];
    for (let i = 0; i < n; i++) {
      dustParticles.push({
        x: rnd(), y: rnd(),
        r: 1.4 + rnd() * 1.9,
        a: 0.12 + rnd() * 0.22,
        ph: rnd() * 6.28,
        sp: 0.5 + rnd() * 0.7,
        vx: (rnd() - 0.5) * 0.006,
        vy: -(0.002 + rnd() * 0.006),
      });
    }
  }
  function drawDust(now, dt) {
    const w = dustCanvas.width, h = dustCanvas.height;
    const ctx = dustCanvas.getContext('2d'); if (!ctx) return;
    ctx.clearRect(0, 0, w, h);
    const t = now / 1000;
    const s = 1;
    for (const p of dustParticles) {
      // speed 0.1：极慢漂移
      p.x += p.vx * 0.1 * 0.12 * dt;
      p.y += (p.vy * 0.1 * 0.12 + Math.sin(t * 0.22 * p.sp + p.ph) * 0.0007) * dt;
      if (p.x < -0.03) p.x += 1.06; if (p.x > 1.03) p.x -= 1.06;
      if (p.y < -0.03) p.y += 1.06; if (p.y > 1.03) p.y -= 1.06;
      const tw = 0.58 + 0.42 * Math.sin(t * 0.45 * p.sp + p.ph);
      const alpha = Math.min(0.6, p.a * 1.28) * tw;
      if (alpha <= 0.008) continue;
      const px = p.x * w, py = p.y * h, rr = p.r * s * 1.1;
      const size = rr * 4.8;
      ctx.globalAlpha = Math.min(0.7, alpha);
      ctx.drawImage(getDustSprite(), px - size / 2, py - size / 2, size, size);
    }
    ctx.globalAlpha = 1;
  }

  // ── 呼吸光晕开关 ──
  function applyHalo() {
    const off = !breath || reduced || mode === 'fallback';
    haloEl.classList.toggle('is-off', off);
  }

  // ── 主循环 ──
  function drawAurora() {
    if (!auroraGl || auroraGl.destroyed) return;
    const lv = LEVELS[atm] || LEVELS[1];
    const g = auroraGl;
    g.gl.useProgram(g.prog);
    g.gl.uniform2f(g.u.uResolution, auroraCanvas.width, auroraCanvas.height);
    g.gl.uniform1f(g.u.uTime, g.time);
    g.gl.uniform1f(g.u.uAmp, lv.amp * (degrade ? 0.85 : 1));
    g.gl.uniform1f(g.u.uSpeed, lv.speed);
    g.gl.uniform1f(g.u.uOpacity, lv.aurora * (degrade >= 2 ? 0.8 : 1));
    g.gl.clearColor(0, 0, 0, 0); g.gl.clear(g.gl.COLOR_BUFFER_BIT);
    g.gl.drawArrays(g.gl.TRIANGLES, 0, 3);
  }
  function frame(now) {
    raf = 0;
    if (disposed || paused || reduced || mode !== 'webgl') return;
    const g = auroraGl;
    if (!g) return;
    const dt = clamp((now - (lastT || now)) / 1000, 0.001, 0.05);
    lastT = now;
    g.time += dt;
    drawAurora();
    drawDust(now, dt);
    perfFrames++;
    if (now - perfStart > 2600) {
      const fps = perfFrames / ((now - perfStart) / 1000);
      perfFrames = 0; perfStart = now;
      if (fps < 45 && degrade < 2) { degrade++; layer.dataset.perf = 'lite' + degrade; seedDust(); }
      else if (degrade === 0) layer.dataset.perf = 'ok';
    }
    raf = requestAnimationFrame(frame);
  }
  function wake() {
    if (raf || disposed || paused || reduced || mode !== 'webgl') return;
    lastT = 0; perfFrames = 0; perfStart = performance.now();
    const ctx = dustCanvas.getContext('2d');
    if (ctx) ctx.clearRect(0, 0, dustCanvas.width, dustCanvas.height);
    raf = requestAnimationFrame(frame);
  }
  function stopLoop() {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
  }

  // ── 降级 ──
  function switchToFallback(reason) {
    if (mode === 'fallback' && fallbackReason === reason) return;
    fallbackReason = reason;
    mode = 'fallback';
    root.dataset.mode = 'fallback';
    layer.dataset.mode = 'fallback';
    root.classList.add('is-fallback');
    stopLoop();
    destroyAurora();
    const ctx = dustCanvas.getContext('2d');
    if (ctx) ctx.clearRect(0, 0, dustCanvas.width, dustCanvas.height);
    applyHalo();
    api.onFallback && api.onFallback(reason);
  }
  function upgradeFromFallback() {
    if (reduced || disposed) return;
    fallbackReason = '';
    mode = 'boot';
    root.classList.remove('is-fallback');
    root.dataset.mode = 'boot';
    layer.dataset.mode = 'boot';
    scheduleAurora();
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
    if (name === 'studyAtm') {
      atm = clamp(Number(value) || 0, 0, 1);
      seedDust();
      drawAurora();
    } else if (name === 'studyBreath') {
      breath = !!value;
      applyHalo();
    }
  }
  function setPaused(next) {
    paused = !!next;
    if (paused) stopLoop();
    else if (mode === 'webgl') wake();
    else if (mode === 'boot') scheduleAurora();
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
      resizeAurora(); resizeDust();
      if (visual) paintBackground(visual, { initial: true });
    }, 180);
  }
  window.addEventListener('resize', onResize);

  paintBackground(visual, { initial: true });
  resizeDust();
  seedDust();
  if (reduced) {
    switchToFallback('reduced');
  } else {
    // 先显示静态深青背景，WebGL 极光延迟到下一帧初始化
    root.dataset.mode = 'boot';
    layer.dataset.mode = 'boot';
    scheduleAurora();
  }
  applyHalo();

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
      destroyAurora();
      try { haloEl.remove(); } catch {}
      try { root.remove(); } catch {}
    },
  };
}
